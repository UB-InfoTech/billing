const express = require("express");
const mongoose = require("mongoose");
const auth = require("../middleware/auth");
const FinancialRecoveryIssue = require("../models/FinancialRecoveryIssue");
const CreditNote = require("../models/CreditNote");
const Order = require("../models/Order2");
const Client = require("../models/Client");
const Product = require("../models/Product");
const StockMovement = require("../models/StockMovement");
const PaymentLog = require("../models/PaymentLog2");
const PaymentReference = require("../models/PaymentReference");
const { syncClientData } = require("../utils/syncClientData");
const { reconcilePendingStockMovements } = require("../utils/stockMovement");
const { buildPaymentArrayMutationOperation, paymentAuditSnapshot } = require("../utils/paymentArrayMutation");
const {
  isValidBulkPaymentRecoveryAllocation,
  hasUniqueBulkPaymentRecoveryAllocations,
  matchesBulkPaymentRecoveryAllocation
} = require("../utils/bulkPaymentRecoverySafety");
const { annotateCreditNoteRecoveryIssues } = require("../utils/creditNoteRecoveryDisplay");

const router = express.Router();
const ownerId = req => req.user?._id || req.user?.id || req.user?.userId;

function hasCompleteBulkPaymentRecoveryData(issue = {}) {
  const paymentReference = String(issue.paymentReference || "").trim();
  const allocations = Array.isArray(issue.paymentAllocations) ? issue.paymentAllocations : [];
  return Boolean(
    paymentReference
    && mongoose.isValidObjectId(issue.paymentLogId)
    && mongoose.isValidObjectId(issue.paymentReferenceId)
    && hasUniqueBulkPaymentRecoveryAllocations(allocations)
    && allocations.every(allocation =>
      mongoose.isValidObjectId(allocation.invoiceId)
      && mongoose.isValidObjectId(allocation.paymentId)
      && isValidBulkPaymentRecoveryAllocation(allocation)
      && String(allocation.paymentSnapshot.amountReference || "") === paymentReference
    )
  );
}

router.get("/", auth, async (req, res) => {
  try {
    const createdBy = ownerId(req);
    if (!mongoose.isValidObjectId(createdBy)) {
      return res.status(401).json({ message: "Authentication required." });
    }

    const requestedStatus = String(req.query.status || "Open");
    if (!["Open", "Resolved", "All"].includes(requestedStatus)) {
      return res.status(400).json({ message: "Status must be Open, Resolved, or All." });
    }

    const page = Math.max(1, Math.floor(Number(req.query.page || 1)) || 1);
    const limit = Math.min(50, Math.max(1, Math.floor(Number(req.query.limit || 25)) || 25));
    const filter = { createdBy };
    if (requestedStatus !== "All") filter.status = requestedStatus;

    const [issues, total] = await Promise.all([
      FinancialRecoveryIssue.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      FinancialRecoveryIssue.countDocuments(filter)
    ]);

    const creditNoteIds = [...new Set(issues
      .map(issue => String(issue.creditNoteId || ""))
      .filter(mongoose.isValidObjectId))];
    const savedCreditNotes = creditNoteIds.length
      ? await CreditNote.find({ _id: { $in: creditNoteIds }, createdBy }).select("_id").lean()
      : [];
    const issuesWithCreditNoteStatus = annotateCreditNoteRecoveryIssues(issues, savedCreditNotes);

    return res.json({
      issues: issuesWithCreditNoteStatus.map(issue => ({
        ...issue,
        canRetryBulkPayment: issue.operation === "bulk-payment" && hasCompleteBulkPaymentRecoveryData(issue)
      })),
      pagination: {
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (error) {
    console.error("Financial recovery issue list error:", error);
    return res.status(500).json({ message: "Unable to load financial recovery issues." });
  }
});


router.post("/:id/retry-customer-sync", auth, async (req, res) => {
  try {
    const createdBy = ownerId(req);
    if (!mongoose.isValidObjectId(createdBy)) {
      return res.status(401).json({ message: "Authentication required." });
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid recovery issue ID." });
    }

    const issue = await FinancialRecoveryIssue.findOne({
      _id: req.params.id,
      createdBy,
      status: "Open",
      operation: "customer-summary-sync"
    }).lean();

    if (!issue) {
      const existing = await FinancialRecoveryIssue.findOne({ _id: req.params.id, createdBy })
        .select("status operation")
        .lean();
      if (!existing) return res.status(404).json({ message: "Recovery issue not found." });
      if (existing.operation !== "customer-summary-sync") {
        return res.status(409).json({ message: "This recovery issue does not support an automatic customer totals refresh." });
      }
      if (existing.status === "Resolved") {
        return res.status(409).json({ message: "This customer totals issue has already been resolved." });
      }
      return res.status(409).json({ message: "This customer totals issue is no longer available for refresh." });
    }

    const clientIds = [...new Set((issue.clientIds || []).map(id => String(id)))]
      .filter(mongoose.isValidObjectId);
    if (!clientIds.length) {
      return res.status(409).json({ message: "This issue has no valid customer reference. Keep it open for manual review." });
    }

    const clients = await Client.find({ _id: { $in: clientIds }, createdBy }).select("_id").lean();
    if (clients.length !== clientIds.length) {
      return res.status(409).json({ message: "One or more linked customers are unavailable in this business account. Keep this issue open for manual review." });
    }

    let failedClientId = "";
    try {
      for (const client of clients) {
        failedClientId = String(client._id);
        const refreshed = await syncClientData(client._id, createdBy);
        if (!refreshed) throw new Error("The customer record could not be refreshed.");
      }
    } catch (refreshError) {
      const message = String(refreshError?.message || "Customer totals refresh failed.").slice(0, 1000);
      try {
        await FinancialRecoveryIssue.updateOne(
          { _id: issue._id, createdBy, status: "Open" },
          {
            $set: {
              originalError: message,
              recoveryFailures: [{
                step: "refresh-customer-financial-summary",
                entityType: "client",
                entityId: failedClientId,
                message
              }]
            }
          }
        );
      } catch (recordError) {
        console.error("Unable to update customer-summary recovery attempt:", recordError);
      }
      console.error("Customer totals recovery retry failed:", refreshError);
      return res.status(503).json({
        message: "Customer totals could not be refreshed yet. The issue remains open, and no saved invoice or payment was changed."
      });
    }

    const resolutionNote = "Customer financial totals were successfully rebuilt from the saved invoices and posted Credit Notes.";
    const resolvedIssue = await FinancialRecoveryIssue.findOneAndUpdate(
      { _id: issue._id, createdBy, status: "Open", operation: "customer-summary-sync" },
      {
        $set: {
          status: "Resolved",
          resolutionNote,
          resolvedAt: new Date(),
          resolvedBy: createdBy
        }
      },
      { new: true, runValidators: true }
    ).lean();

    if (resolvedIssue) {
      return res.json({ message: "Customer totals refreshed and the recovery issue was resolved.", issue: resolvedIssue });
    }

    const currentIssue = await FinancialRecoveryIssue.findOne({ _id: issue._id, createdBy }).lean();
    if (currentIssue?.status === "Resolved") {
      return res.json({ message: "Customer totals were refreshed; this issue is already resolved.", issue: currentIssue });
    }
    return res.status(409).json({ message: "The recovery issue changed while customer totals were being refreshed. Review it again." });
  } catch (error) {
    console.error("Customer totals recovery retry error:", error);
    return res.status(500).json({ message: "Unable to refresh customer totals right now." });
  }
});

router.post("/:id/retry-stock-movement", auth, async (req, res) => {
  try {
    const createdBy = ownerId(req);
    if (!mongoose.isValidObjectId(createdBy)) {
      return res.status(401).json({ message: "Authentication required." });
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid recovery issue ID." });
    }

    const issue = await FinancialRecoveryIssue.findOne({
      _id: req.params.id,
      createdBy,
      status: "Open",
      operation: "stock-movement"
    }).lean();

    if (!issue) {
      const existing = await FinancialRecoveryIssue.findOne({ _id: req.params.id, createdBy })
        .select("status operation")
        .lean();
      if (!existing) return res.status(404).json({ message: "Recovery issue not found." });
      if (existing.operation !== "stock-movement") {
        return res.status(409).json({ message: "This recovery issue does not support automatic stock history restoration." });
      }
      if (existing.status === "Resolved") {
        return res.status(409).json({ message: "This stock recovery issue has already been resolved." });
      }
      return res.status(409).json({ message: "This stock recovery issue is no longer available for retry." });
    }

    const operationId = String(issue.requestId || "").trim();
    const productIds = [...new Set((issue.productIds || []).map(id => String(id)))]
      .filter(mongoose.isValidObjectId);
    if (!operationId || !productIds.length) {
      return res.status(409).json({ message: "This issue is missing its exact stock operation reference. Keep it open for manual review." });
    }

    const products = await Product.find({
      _id: { $in: productIds },
      createdBy
    }).select("_id").lean();
    if (products.length !== productIds.length) {
      return res.status(409).json({ message: "One or more affected products are unavailable in this business account. Keep this issue open for manual review." });
    }

    const pendingProducts = await Product.find({
      _id: { $in: productIds },
      createdBy,
      "pendingStockMutations.operationId": operationId
    }).select("_id +pendingStockMutations").lean();
    if (!pendingProducts.some(product =>
      (product.pendingStockMutations || []).some(entry => entry.operationId === operationId)
    )) {
      const currentIssue = await FinancialRecoveryIssue.findOne({ _id: issue._id, createdBy }).lean();
      if (currentIssue?.status === "Resolved") {
        return res.json({ message: "The stock movement has already been restored and this issue is resolved.", issue: currentIssue });
      }

      // The ledger insert and pending-marker cleanup are separate writes. If
      // the process stopped after saving the movement but before resolving
      // the issue, verify the exact operation ID before changing only the alert.
      const savedMovement = await StockMovement.findOne({
        createdBy,
        productId: { $in: productIds },
        operationId
      }).lean();
      if (savedMovement) {
        const resolvedIssue = await FinancialRecoveryIssue.findOneAndUpdate(
          {
            _id: issue._id,
            createdBy,
            status: "Open",
            operation: "stock-movement",
            requestId: operationId
          },
          {
            $set: {
              status: "Resolved",
              resolutionNote: "The matching stock movement was already saved. The recovery issue was closed without changing product quantity.",
              resolvedAt: new Date(),
              resolvedBy: createdBy
            }
          },
          { new: true, runValidators: true }
        ).lean();
        if (resolvedIssue) {
          return res.json({
            message: "The matching stock history was already saved. Product quantity was not changed again.",
            issue: resolvedIssue
          });
        }
      }
      return res.status(409).json({
        message: "The exact pending stock operation and its matching ledger entry were not found. No stock quantity was changed; keep this issue open for manual review."
      });
    }

    const result = await reconcilePendingStockMovements({
      createdBy,
      productIds,
      operationIds: [operationId]
    });
    const refreshedIssue = await FinancialRecoveryIssue.findOne({ _id: issue._id, createdBy }).lean();
    if (refreshedIssue?.status === "Resolved") {
      return res.json({
        message: "The stock history was restored. Product quantity was not changed again.",
        issue: refreshedIssue,
        reconciliation: result
      });
    }

    const remainingProduct = await Product.findOne({
      _id: { $in: productIds },
      createdBy,
      "pendingStockMutations.operationId": operationId
    }).select("_id +pendingStockMutations").lean();
    return res.status(503).json({
      message: remainingProduct
        ? "The stock history could not be restored yet. The issue remains open, and the saved product quantity was not changed again."
        : "The pending operation was cleared but the recovery issue remains open. Review the product stock history before resolving it.",
      issue: refreshedIssue || issue,
      reconciliation: result
    });
  } catch (error) {
    console.error("Stock movement recovery retry error:", error);
    return res.status(500).json({ message: "Unable to restore stock history right now." });
  }
});

router.post("/:id/retry-bulk-payment", auth, async (req, res) => {
  try {
    const createdBy = ownerId(req);
    if (!mongoose.isValidObjectId(createdBy)) {
      return res.status(401).json({ message: "Authentication required." });
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid recovery issue ID." });
    }

    const issue = await FinancialRecoveryIssue.findOne({
      _id: req.params.id,
      createdBy,
      status: "Open",
      operation: "bulk-payment"
    }).lean();

    if (!issue) {
      const existing = await FinancialRecoveryIssue.findOne({ _id: req.params.id, createdBy })
        .select("status operation")
        .lean();
      if (!existing) return res.status(404).json({ message: "Recovery issue not found." });
      if (existing.operation !== "bulk-payment") {
        return res.status(409).json({ message: "This recovery issue does not support bulk payment cleanup." });
      }
      if (existing.status === "Resolved") {
        return res.status(409).json({ message: "This bulk payment recovery issue has already been resolved." });
      }
      return res.status(409).json({ message: "This bulk payment recovery issue is no longer available for retry." });
    }

    const paymentReference = String(issue.paymentReference || "").trim();
    const paymentLogId = issue.paymentLogId;
    const paymentReferenceId = issue.paymentReferenceId;
    const allocations = Array.isArray(issue.paymentAllocations) ? issue.paymentAllocations : [];
    if (!hasCompleteBulkPaymentRecoveryData(issue)) {
      return res.status(409).json({
        message: "This recovery issue does not contain a complete original payment snapshot for every batch allocation. Review the affected invoices and payment history manually; no further payment was removed."
      });
    }

    const invoiceIds = [...new Set(allocations.map(item => String(item.invoiceId)))];
    const availableInvoices = await Order.find({
      _id: { $in: invoiceIds },
      createdBy
    }).select("_id clientId").lean();
    const availableInvoiceIds = new Set(availableInvoices.map(item => String(item._id)));
    const failures = [];

    for (const allocation of allocations) {
      const invoiceId = String(allocation.invoiceId);
      const paymentId = String(allocation.paymentId);
      if (!availableInvoiceIds.has(invoiceId)) {
        failures.push({
          step: "remove-invoice-payment",
          entityType: "invoice",
          entityId: invoiceId,
          message: "The affected invoice is unavailable in this business account. No other invoice was changed."
        });
        continue;
      }

      let removed = false;
      let lastError = null;
      const paymentFilter = {
        _id: allocation.invoiceId,
        createdBy,
        payments: { $elemMatch: { _id: allocation.paymentId, amountReference: paymentReference } }
      };

      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const current = await Order.findOne(paymentFilter)
            .select("dueAmount payments updatedAt")
            .lean();
          if (!current) {
            const conflictingPayment = await Order.exists({
              _id: allocation.invoiceId,
              createdBy,
              "payments._id": allocation.paymentId
            });
            if (conflictingPayment) {
              throw new Error("The saved payment ID exists, but its reference does not match this recovery batch.");
            }
            removed = true;
            break;
          }

          const paymentToRemove = (current.payments || []).find(payment =>
            String(payment._id) === paymentId
            && String(payment.amountReference || "") === paymentReference
          );
          if (!paymentToRemove) continue;
          if (!matchesBulkPaymentRecoveryAllocation(paymentToRemove, allocation, paymentReference)) {
            lastError = new Error("The saved payment details no longer match the original batch entry. This payment was left unchanged for manual review.");
            break;
          }

          const remainingPayments = (current.payments || []).filter(
            payment => String(payment._id) !== paymentId
          );
          const recordedAt = new Date();
          const paymentHistoryEvent = {
            action: "deleted",
            paymentId: paymentToRemove._id,
            effectiveAt: recordedAt,
            recordedAt,
            actor: createdBy,
            before: paymentAuditSnapshot(paymentToRemove)
          };
          const paymentOperation = buildPaymentArrayMutationOperation({
            orderId: current._id,
            createdBy,
            expectedDueAmount: current.dueAmount,
            expectedPayments: current.payments,
            expectedUpdatedAt: current.updatedAt,
            nextPayments: remainingPayments,
            paymentHistoryEvent
          });
          const restored = await Order.findOneAndUpdate(
            paymentOperation.filter,
            paymentOperation.update,
            paymentOperation.options
          );
          if (restored) {
            removed = true;
            break;
          }
        } catch (rollbackError) {
          lastError = rollbackError;
          try {
            const stillPresent = await Order.exists(paymentFilter);
            if (!stillPresent) {
              const conflictingPayment = await Order.exists({
                _id: allocation.invoiceId,
                createdBy,
                "payments._id": allocation.paymentId
              });
              if (!conflictingPayment) {
                removed = true;
                break;
              }
            }
          } catch (verificationError) {
            lastError = verificationError;
          }
        }
      }

      if (!removed) {
        failures.push({
          step: "remove-invoice-payment",
          entityType: "invoice",
          entityId: invoiceId,
          message: String(lastError?.message || "The exact batch payment could not be removed after repeated balance checks.")
        });
      }
    }

    if (!failures.length) {
      const lingeringBatchPayment = await Order.exists({
        createdBy,
        "payments.amountReference": paymentReference
      });
      if (lingeringBatchPayment) {
        failures.push({
          step: "verify-bulk-payment-allocations",
          entityType: "payment",
          entityId: paymentReference,
          message: "One or more invoice payment entries still use this batch reference."
        });
      }
    }

    if (!failures.length) {
      const clientIds = [...new Set(
        availableInvoices
          .map(invoice => invoice.clientId)
          .filter(mongoose.isValidObjectId)
          .map(clientId => String(clientId))
      )];

      for (const clientId of clientIds) {
        try {
          const refreshed = await syncClientData(clientId, createdBy);
          if (!refreshed) throw new Error("The linked customer record could not be refreshed.");
        } catch (refreshError) {
          failures.push({
            step: "refresh-customer-financial-summary",
            entityType: "client",
            entityId: clientId,
            message: String(refreshError?.message || "Customer financial totals could not be refreshed.").slice(0, 1000)
          });
        }
      }
    }

    if (!failures.length) {
      try {
        await PaymentLog.deleteOne({
          _id: paymentLogId,
          userId: createdBy,
          reference: paymentReference
        });
      } catch (deleteError) {
        const stillExists = await PaymentLog.exists({
          _id: paymentLogId,
          userId: createdBy,
          reference: paymentReference
        });
        if (stillExists) {
          failures.push({
            step: "remove-bulk-payment-log",
            entityType: "paymentLog",
            entityId: String(paymentLogId),
            message: String(deleteError?.message || deleteError)
          });
        }
      }
    }

    if (!failures.length) {
      const otherBatchLog = await PaymentLog.findOne({
        userId: createdBy,
        reference: paymentReference
      }).select("_id").lean();
      if (otherBatchLog) {
        failures.push({
          step: "verify-bulk-payment-log",
          entityType: "paymentLog",
          entityId: String(otherBatchLog._id),
          message: "A payment log with this reference still exists; the reference will remain reserved."
        });
      }
    }

    if (!failures.length) {
      const referenceFilter = {
        _id: paymentReferenceId,
        createdBy,
        reference: paymentReference
      };
      const existingReservation = await PaymentReference.findOne({
        createdBy,
        reference: paymentReference
      }).select("_id").lean();
      if (existingReservation && String(existingReservation._id) !== String(paymentReferenceId)) {
        failures.push({
          step: "verify-payment-reference-release",
          entityType: "paymentReference",
          entityId: String(existingReservation._id),
          message: "A different reservation now owns this reference. It was not removed."
        });
      } else {
        try {
          await PaymentReference.deleteOne(referenceFilter);
        } catch (deleteError) {
          const stillExists = await PaymentReference.exists(referenceFilter);
          if (stillExists) {
            failures.push({
              step: "release-payment-reference",
              entityType: "paymentReference",
              entityId: String(paymentReferenceId),
              message: String(deleteError?.message || deleteError)
            });
          }
        }
        if (!failures.length) {
          const originalReservationStillExists = await PaymentReference.exists(referenceFilter);
          if (originalReservationStillExists) {
            failures.push({
              step: "verify-payment-reference-release",
              entityType: "paymentReference",
              entityId: String(paymentReferenceId),
              message: "The original payment reference reservation is still present."
            });
          }
        }
      }
    }

    if (failures.length) {
      const failureMessage = "Some cleanup steps for the original bulk payment are still incomplete.";
      await FinancialRecoveryIssue.updateOne(
        { _id: issue._id, createdBy, status: "Open", requestId: issue.requestId },
        {
          $set: {
            originalError: failureMessage,
            recoveryFailures: failures
          }
        }
      );
      return res.status(503).json({
        message: "The batch cleanup is not complete. The issue remains open; no new payment was processed.",
        issueId: String(issue._id),
        failures
      });
    }

    const resolutionNote = "Removed the exact incomplete invoice payment entries, batch log and reserved reference. No payment was reprocessed.";
    const resolvedIssue = await FinancialRecoveryIssue.findOneAndUpdate(
      { _id: issue._id, createdBy, status: "Open", operation: "bulk-payment", requestId: issue.requestId },
      {
        $set: {
          status: "Resolved",
          resolutionNote,
          resolvedAt: new Date(),
          resolvedBy: createdBy,
          recoveryFailures: []
        }
      },
      { new: true, runValidators: true }
    ).lean();

    if (resolvedIssue) {
      return res.json({
        message: "The incomplete batch was cleaned up. No new payment was processed.",
        issue: resolvedIssue
      });
    }

    const currentIssue = await FinancialRecoveryIssue.findOne({ _id: issue._id, createdBy }).lean();
    if (currentIssue?.status === "Resolved") {
      return res.json({ message: "This bulk payment batch was already cleaned up.", issue: currentIssue });
    }
    return res.status(409).json({ message: "The recovery issue changed while cleanup was running. Review it again." });
  } catch (error) {
    console.error("Bulk payment recovery retry error:", error);
    return res.status(500).json({ message: "Unable to clean up the failed bulk payment right now." });
  }
});

router.patch("/:id/resolve", auth, async (req, res) => {
  try {
    const createdBy = ownerId(req);
    if (!mongoose.isValidObjectId(createdBy)) {
      return res.status(401).json({ message: "Authentication required." });
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid recovery issue ID." });
    }

    const resolutionNote = String(req.body?.resolutionNote || "").trim();
    if (resolutionNote.length < 10 || resolutionNote.length > 1000) {
      return res.status(400).json({ message: "Describe the reconciliation completed (10–1000 characters)." });
    }

    const openIssue = await FinancialRecoveryIssue.findOne({ _id: req.params.id, createdBy, status: "Open" })
      .select("operation productIds requestId paymentAllocations paymentReference paymentLogId paymentReferenceId")
      .lean();
    if (openIssue?.operation === "customer-summary-sync") {
      return res.status(409).json({ message: "Use Refresh customer totals to rebuild this summary before closing the issue." });
    }
    if (openIssue?.operation === "bulk-payment" && hasCompleteBulkPaymentRecoveryData(openIssue)) {
      return res.status(409).json({
        message: "Use Retry bulk payment cleanup to remove the exact incomplete payment entries before closing this issue."
      });
    }
    if (openIssue?.operation === "stock-movement" && openIssue.requestId) {
      const productIds = [...new Set((openIssue.productIds || []).map(id => String(id)))]
        .filter(mongoose.isValidObjectId);
      const pendingStockOperation = productIds.length
        ? await Product.exists({
          _id: { $in: productIds },
          createdBy,
          "pendingStockMutations.operationId": openIssue.requestId
        })
        : null;
      if (pendingStockOperation) {
        return res.status(409).json({
          message: "Use Retry stock recovery to restore this exact stock history entry before closing the issue."
        });
      }
    }

    const issue = await FinancialRecoveryIssue.findOneAndUpdate(
      { _id: req.params.id, createdBy, status: "Open", operation: { $ne: "customer-summary-sync" } },
      {
        $set: {
          status: "Resolved",
          resolutionNote,
          resolvedAt: new Date(),
          resolvedBy: createdBy
        }
      },
      { new: true, runValidators: true }
    ).lean();

    if (issue) return res.json({ message: "Recovery issue marked resolved.", issue });

    const existing = await FinancialRecoveryIssue.findOne({ _id: req.params.id, createdBy })
      .select("status")
      .lean();
    if (!existing) return res.status(404).json({ message: "Recovery issue not found." });
    return res.status(409).json({ message: "This recovery issue has already been resolved." });
  } catch (error) {
    console.error("Financial recovery issue resolution error:", error);
    return res.status(500).json({ message: "Unable to resolve the financial recovery issue." });
  }
});

module.exports = router;
