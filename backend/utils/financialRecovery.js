const mongoose = require("mongoose");
const FinancialRecoveryIssue = require("../models/FinancialRecoveryIssue");

function safeMessage(value) {
  const message = value && typeof value === "object"
    ? (value.message || String(value))
    : String(value || "Unknown error");
  return message.slice(0, 1000);
}

function validIds(values) {
  const source = Array.isArray(values) ? values : [];
  const unique = new Set(source.map(value => String(value || "")).filter(mongoose.isValidObjectId));
  return [...unique].map(value => new mongoose.Types.ObjectId(value));
}

/**
 * Store a durable, tenant-owned recovery alert when financial compensation fails.
 * This helper intentionally never masks the original transaction error if the
 * recovery log itself cannot be written; that second failure is emitted as a
 * structured error for centralized application-log monitoring.
 */
async function recordFinancialRecoveryIssue(input = {}) {
  const createdBy = input.createdBy;
  const operation = String(input.operation || "");
  const summary = String(input.summary || "Automatic financial recovery was incomplete.").slice(0, 500);
  const originalError = safeMessage(input.originalError);
  const issueId = new mongoose.Types.ObjectId();
  const now = new Date();

  let record;
  try {
    if (!mongoose.isValidObjectId(createdBy)) {
      throw new TypeError("A valid business owner is required to record a financial recovery issue.");
    }

    const failures = (Array.isArray(input.recoveryFailures) ? input.recoveryFailures : [])
      .slice(0, 50)
      .map(failure => ({
        step: String(failure?.step || "unknown-step").slice(0, 100),
        entityType: String(failure?.entityType || "").slice(0, 50),
        entityId: String(failure?.entityId || "").slice(0, 100),
        message: safeMessage(failure?.message)
      }));

    const document = new FinancialRecoveryIssue({
      _id: issueId,
      createdBy,
      operation,
      requestId: String(input.requestId || "").trim().slice(0, 100) || undefined,
      summary,
      originalError,
      invoiceIds: validIds(input.invoiceIds),
      paymentReference: String(input.paymentReference || "").trim().slice(0, 100),
      paymentLogId: mongoose.isValidObjectId(input.paymentLogId) ? input.paymentLogId : null,
      paymentReferenceId: mongoose.isValidObjectId(input.paymentReferenceId) ? input.paymentReferenceId : null,
      paymentAllocations: (Array.isArray(input.paymentAllocations) ? input.paymentAllocations : [])
        .filter(item => mongoose.isValidObjectId(item?.invoiceId) && mongoose.isValidObjectId(item?.paymentId))
        .slice(0, 1000)
        .map(item => ({
          invoiceId: item.invoiceId,
          paymentId: item.paymentId,
          appliedAmount: Math.round((Number(item.appliedAmount) + Number.EPSILON) * 100) / 100,
          paymentSnapshot: item.paymentSnapshot && typeof item.paymentSnapshot === "object" && !Array.isArray(item.paymentSnapshot)
            ? item.paymentSnapshot
            : null
        }))
        .filter(item => Number.isFinite(item.appliedAmount) && item.appliedAmount > 0),
      creditNoteId: mongoose.isValidObjectId(input.creditNoteId) ? input.creditNoteId : null,
      clientIds: validIds(input.clientIds),
      productIds: validIds(input.productIds),
      recoveryFailures: failures,
      status: "Open",
      createdAt: now,
      updatedAt: now
    });
    await document.validate();
    record = document.toObject({ depopulate: true });
    record.createdAt = now;
    record.updatedAt = now;
  } catch (validationError) {
    console.error("[FINANCIAL_RECOVERY_RECORD_VALIDATION_FAILED]", JSON.stringify({
      operation,
      createdBy: String(createdBy || ""),
      summary,
      originalError,
      loggingError: safeMessage(validationError)
    }));
    return null;
  }

  try {
    return await FinancialRecoveryIssue.create(record);
  } catch (primaryWriteError) {
    // Reuse the same _id so an acknowledgement lost after a successful write
    // can be safely recognized instead of creating a second recovery issue.
    try {
      await FinancialRecoveryIssue.collection.insertOne(record);
      console.error("[FINANCIAL_RECOVERY_PRIMARY_WRITE_FAILED_FALLBACK_SUCCEEDED]", JSON.stringify({
        operation,
        issueId: String(issueId),
        createdBy: String(createdBy),
        primaryWriteError: safeMessage(primaryWriteError)
      }));
      return FinancialRecoveryIssue.hydrate(record);
    } catch (fallbackWriteError) {
      // A duplicate _id can mean the first write committed but its acknowledgement
      // was lost. Confirm that exact record before reporting failure.
      try {
        const existing = await FinancialRecoveryIssue.collection.findOne({ _id: issueId, createdBy });
        if (existing) {
          console.error("[FINANCIAL_RECOVERY_PRIMARY_WRITE_ACKNOWLEDGEMENT_RECOVERED]", JSON.stringify({
            operation,
            issueId: String(issueId),
            createdBy: String(createdBy)
          }));
          return FinancialRecoveryIssue.hydrate(existing);
        }
      } catch (verificationError) {
        console.error("[FINANCIAL_RECOVERY_FALLBACK_VERIFICATION_FAILED]", JSON.stringify({
          operation,
          issueId: String(issueId),
          createdBy: String(createdBy),
          verificationError: safeMessage(verificationError)
        }));
      }

      console.error("[FINANCIAL_RECOVERY_RECORD_WRITE_FAILED]", JSON.stringify({
        operation,
        issueId: String(issueId),
        createdBy: String(createdBy),
        summary,
        originalError,
        recoveryFailureCount: Array.isArray(input.recoveryFailures) ? input.recoveryFailures.length : 0,
        primaryWriteError: safeMessage(primaryWriteError),
        fallbackWriteError: safeMessage(fallbackWriteError)
      }));
      return null;
    }
  }
}

module.exports = { recordFinancialRecoveryIssue };
