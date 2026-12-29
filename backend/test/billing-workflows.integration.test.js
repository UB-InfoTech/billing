const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET ||= "billing-integration-tests-only-secret";
const app = require("../server");

const Order = require("../models/Order2");
const Client = require("../models/Client");
const Product = require("../models/Product");
const Profile = require("../models/Profile");
const CreditNote = require("../models/CreditNote");
const PaymentReference = require("../models/PaymentReference");
const PaymentLog = require("../models/PaymentLog2");
const CreditNoteCounter = require("../models/CreditNoteCounter");
const FinancialRecoveryIssue = require("../models/FinancialRecoveryIssue");
const StockMovement = require("../models/StockMovement");
const {recordStockMovement,reconcilePendingStockMovements}=require("../utils/stockMovement");
const {recordFinancialRecoveryIssue} = require("../utils/financialRecovery");
const {syncClientData}=require("../utils/syncClientData");
const {applyCustomerCreditChange}=require("../utils/applyCustomerCreditChange");
const CustomerWalletMutation=require("../models/CustomerWalletMutation");
const {archiveClientWalletMutationHistory,backfillLegacyCustomerWalletMutations}=require("../utils/customerWalletMutationLedger");

const mongoUri = process.env.MONGO_URI;
const round2 = value => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

test("invoice, payment, customer credit and Credit Note lifecycle stay consistent in MongoDB", {
  skip: !mongoUri ? "Set MONGO_URI to run MongoDB integration tests." : false
}, async () => {
  let server;
  let ownerId;
  let otherOwnerId;
  let clientId;
  let orderId;
  let creditNoteId;
  let paymentReference;
  let ownerToken;
  let otherOwnerToken;
  let baseUrl;

  try {
    await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10000 });
    await Promise.all([
      Order.init(),
      Client.init(),
      Product.init(),
      Profile.init(),
      CreditNote.init(),
      PaymentReference.init(),
      PaymentLog.init(),
      CreditNoteCounter.init(),
      FinancialRecoveryIssue.init(),
      StockMovement.init(),
      CustomerWalletMutation.init()
    ]);
    const walletLedgerOperationIndex=(await CustomerWalletMutation.collection.indexes()).find(
      index=>index.name==="unique_customer_wallet_ledger_operation_per_business"
    );
    const walletLedgerCompensationIndex=(await CustomerWalletMutation.collection.indexes()).find(
      index=>index.name==="unique_customer_wallet_ledger_compensation_per_operation"
    );
    assert.ok(walletLedgerOperationIndex?.unique,"Permanent customer wallet operation IDs must be unique per business.");
    assert.ok(walletLedgerCompensationIndex?.unique,"A customer wallet operation can have only one compensation.");
    const walletRequestIndex=(await Order.collection.indexes()).find(
      index=>index.name==="unique_customer_wallet_request_per_business"
    );
    assert.ok(walletRequestIndex?.unique,"MongoDB must enforce business-scoped wallet request ID uniqueness.");
    assert.deepEqual(walletRequestIndex.key,{
      createdBy:1,
      "customerCreditHistory.requestId":1
    });
    const invoiceWalletOperationIndex=(await Order.collection.indexes()).find(
      index=>index.name==="unique_customer_wallet_operation_per_business"
    );
    const clientWalletOperationIndex=(await Client.collection.indexes()).find(
      index=>index.name==="unique_customer_wallet_operation_per_business"
    );
    assert.ok(invoiceWalletOperationIndex?.unique,"Invoice wallet operation IDs must be unique per business.");
    assert.ok(clientWalletOperationIndex?.unique,"Customer wallet operation IDs must be unique per business.");

    ownerId = new mongoose.Types.ObjectId();
    otherOwnerId = new mongoose.Types.ObjectId();
    ownerToken = jwt.sign({ user: { id: String(ownerId) } }, process.env.JWT_SECRET);
    otherOwnerToken = jwt.sign({ user: { id: String(otherOwnerId) } }, process.env.JWT_SECRET);

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;

    async function request(path, { method = "GET", body, token = ownerToken } = {}) {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          "x-auth-token": token,
          ...(body === undefined ? {} : { "content-type": "application/json" })
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
      const text = await response.text();
      let payload;
      try { payload = text ? JSON.parse(text) : null; }
      catch { payload = text; }
      return { response, payload };
    }

    async function withStandaloneFallback(operation) {
      const originalGetClient = mongoose.connection.getClient;
      mongoose.connection.getClient = () => ({
        topology: {
          description: {
            servers: { simulatedStandalone: { type: "Standalone" } }
          }
        }
      });
      try {
        return await operation();
      } finally {
        mongoose.connection.getClient = originalGetClient;
      }
    }

    // A Mongoose-level save failure must still leave a durable recovery item
    // through the raw collection fallback, using the same preallocated ID.
    const originalRecoveryCreate = FinancialRecoveryIssue.create;
    let primaryRecoveryWriteFailed = false;
    let fallbackRecoveryIssue;
    FinancialRecoveryIssue.create = function () {
      primaryRecoveryWriteFailed = true;
      return Promise.reject(new Error("Injected Mongoose recovery issue create failure."));
    };
    try {
      fallbackRecoveryIssue = await recordFinancialRecoveryIssue({
        createdBy: ownerId,
        operation: "bulk-payment",
        summary: "Verify durable fallback recovery logging.",
        originalError: "Injected primary write failure.",
        invoiceIds: [],
        recoveryFailures: [{
          step: "remove-invoice-payment",
          entityType: "invoice",
          entityId: "000000000000000000000001",
          message: "Fallback persistence test."
        }]
      });
    } finally {
      FinancialRecoveryIssue.create = originalRecoveryCreate;
    }
    assert.equal(primaryRecoveryWriteFailed, true);
    assert.ok(fallbackRecoveryIssue?._id, "The fallback writer must return the durable recovery issue.");
    const persistedFallbackRecoveryIssue = await FinancialRecoveryIssue.findOne({
      _id: fallbackRecoveryIssue._id,
      createdBy: ownerId
    }).lean();
    assert.ok(persistedFallbackRecoveryIssue, "The fallback issue must be readable from MongoDB.");
    assert.equal(persistedFallbackRecoveryIssue.status, "Open");
    assert.equal(persistedFallbackRecoveryIssue.recoveryFailures[0].step, "remove-invoice-payment");

    // If MongoDB commits the issue but the acknowledgement is lost, the
    // fallback insert hits the same _id and must recover that one saved record.
    const originalRecoveryCreateAfterCommit = FinancialRecoveryIssue.create;
    let ambiguousRecoveryIssue;
    FinancialRecoveryIssue.create = async function (...args) {
      await originalRecoveryCreate.apply(this, args);
      throw new Error("Injected lost acknowledgement after MongoDB committed the recovery issue.");
    };
    try {
      ambiguousRecoveryIssue = await recordFinancialRecoveryIssue({
        createdBy: ownerId,
        operation: "credit-note-edit",
        summary: "Verify recovery logging after an ambiguous write acknowledgement.",
        originalError: "Injected lost acknowledgement.",
        invoiceIds: [],
        recoveryFailures: [{
          step: "restore-credit-note",
          entityType: "credit-note",
          entityId: "000000000000000000000002",
          message: "Acknowledgement recovery test."
        }]
      });
    } finally {
      FinancialRecoveryIssue.create = originalRecoveryCreateAfterCommit;
    }
    assert.ok(ambiguousRecoveryIssue?._id, "An already-committed issue must be recognized after an ambiguous acknowledgement.");
    assert.equal(await FinancialRecoveryIssue.countDocuments({
      _id: ambiguousRecoveryIssue._id,
      createdBy: ownerId
    }), 1, "Ambiguous acknowledgement handling must not duplicate the recovery issue.");

    const suffix = crypto.randomBytes(5).toString("hex").toUpperCase();
    paymentReference = `ITPAY-${suffix}`;
    const createdClient = await request("/clients", {
      method: "POST",
      body: {
        name: `Integration Customer ${suffix}`,
        companyName: `Integration Business ${suffix}`,
        phone: "9999999999"
      }
    });
    assert.equal(createdClient.response.status, 201, JSON.stringify(createdClient.payload));
    clientId = createdClient.payload._id;
    assert.ok(clientId);

    const createdInvoice = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-01T10:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 10,
        discountRate: 0,
        subOrders: [{
          orderName: "Integration fabric",
          designNumber: "IT-DESIGN",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 100
        }]
      }
    });
    assert.equal(createdInvoice.response.status, 201, JSON.stringify(createdInvoice.payload));
    orderId = createdInvoice.payload.order._id;
    assert.equal(round2(createdInvoice.payload.order.roundOffFinalRevenue), 220);
    assert.equal(round2(createdInvoice.payload.order.paidAmount), 0);
    assert.equal(round2(createdInvoice.payload.order.dueAmount), 220);
    assert.equal(createdInvoice.payload.order.paymentStatus, "Unpaid");

    // The append-only wallet ledger must retain more history than the 100-event
    // customer cache, and repeated startup backfills must be idempotent.
    const archiveCreditNoteId = new mongoose.Types.ObjectId();
    const legacyWalletEvents = Array.from({ length: 125 }, (_, index) => ({
      operationId: "legacy-wallet-" + suffix + "-" + index,
      requestId: "legacy-request-" + suffix + "-" + index,
      invoiceId: orderId,
      creditNoteId: archiveCreditNoteId,
      action: "apply",
      status: "applied",
      amount: 1,
      walletDelta: 1,
      appliedDelta: 0,
      balanceBefore: index,
      balanceAfter: index + 1,
      reason: "Credit Note CNARCH-" + suffix + " legacy wallet event " + index,
      actor: ownerId,
      effectiveAt: new Date(Date.UTC(2026, 1, 1, 0, index))
    }));
    await Client.updateOne(
      { _id: clientId, createdBy: ownerId },
      { $set: { creditBalanceMutationHistory: legacyWalletEvents } }
    );
    const firstWalletLedgerBackfill = await backfillLegacyCustomerWalletMutations();
    const archivedWalletEventCount = await CustomerWalletMutation.countDocuments({
      createdBy: ownerId, clientId, creditNoteId: archiveCreditNoteId
    });
    assert.equal(archivedWalletEventCount, 125);
    assert.ok(firstWalletLedgerBackfill.eventsArchived >= 125);
    await Client.updateOne(
      { _id: clientId, createdBy: ownerId },
      { $set: { creditBalanceMutationHistory: legacyWalletEvents.slice(-100) } }
    );
    await backfillLegacyCustomerWalletMutations();
    assert.equal(await CustomerWalletMutation.countDocuments({
      createdBy: ownerId, clientId, creditNoteId: archiveCreditNoteId
    }), 125, "Backfill must not duplicate archived wallet operations.");

    const archivedTimelineResponse = await request("/clients/" + clientId + "/activities?limit=500");
    assert.equal(archivedTimelineResponse.response.status, 200, JSON.stringify(archivedTimelineResponse.payload));
    const archivedTimelineEvents = archivedTimelineResponse.payload.activities.filter(activity =>
      activity.source === "customer_wallet" && activity.reference === "CNARCH-" + suffix
    );
    assert.equal(archivedTimelineEvents.length, 125,
      "The customer activity feed must load the complete durable ledger, not only the latest 100 cached events.");

    const hiddenInvoice = await request(`/order/orders/${orderId}`, { token: otherOwnerToken });
    assert.equal(hiddenInvoice.response.status, 404, "Invoices must be isolated by business owner.");

    // A saved payment must remain successful when the derived customer totals
    // cannot be refreshed. The issue stays open until a real refresh succeeds.
    const summaryRecoveryCustomerResponse = await request("/clients", {
      method: "POST",
      body: {
        name: "Summary Recovery Customer " + suffix,
        companyName: "Summary Recovery Business " + suffix,
        phone: "9999999997"
      }
    });
    assert.equal(summaryRecoveryCustomerResponse.response.status, 201, JSON.stringify(summaryRecoveryCustomerResponse.payload));
    const summaryRecoveryClientId = summaryRecoveryCustomerResponse.payload._id;

    const summaryRecoveryInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: summaryRecoveryClientId,
        orderDate: "2026-10-01T11:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{
          orderName: "Summary recovery item",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 10
        }]
      }
    });
    assert.equal(summaryRecoveryInvoiceResponse.response.status, 201, JSON.stringify(summaryRecoveryInvoiceResponse.payload));
    const summaryRecoveryInvoiceId = summaryRecoveryInvoiceResponse.payload.order._id;

    const originalSummaryClientFindOneAndUpdate = Client.findOneAndUpdate;
    let failedSummaryWrites = 0;
    Client.findOneAndUpdate = function (filter, update, options) {
      if (
        String(filter?._id || "") === String(summaryRecoveryClientId)
        && update?.$set
        && Object.prototype.hasOwnProperty.call(update.$set, "financialSummaryVersion")
      ) {
        failedSummaryWrites += 1;
        return { lean: () => Promise.resolve(null) };
      }
      return originalSummaryClientFindOneAndUpdate.apply(this, arguments);
    };

    let summaryRecoveryPayment;
    let summaryRecoveryIssue;
    try {
      summaryRecoveryPayment = await request("/order/orders/" + summaryRecoveryInvoiceId + "/pay", {
        method: "POST",
        body: {
          amount: 5,
          method: "UPI",
          amountReference: "ITSUMMARY-" + suffix,
          paymentDate: "2026-10-01T12:00:00.000Z"
        }
      });
      assert.equal(summaryRecoveryPayment.response.status, 200, JSON.stringify(summaryRecoveryPayment.payload));
      assert.equal(round2(summaryRecoveryPayment.payload.order.paidAmount), 5);
      assert.ok(failedSummaryWrites >= 2, "The customer summary write must be forced to fail through the automatic retries.");

      const openSummaryIssues = await request("/financial-recovery-issues?status=Open");
      assert.equal(openSummaryIssues.response.status, 200, JSON.stringify(openSummaryIssues.payload));
      summaryRecoveryIssue = openSummaryIssues.payload.issues.find(issue =>
        issue.operation === "customer-summary-sync"
        && (issue.clientIds || []).some(id => String(id) === String(summaryRecoveryClientId))
      );
      assert.ok(summaryRecoveryIssue, "A failed customer summary refresh must create a durable recovery issue.");
      assert.equal(summaryRecoveryIssue.status, "Open");

      const hiddenSummaryIssue = await request("/financial-recovery-issues?status=All", { token: otherOwnerToken });
      assert.equal(hiddenSummaryIssue.response.status, 200);
      assert.equal(hiddenSummaryIssue.payload.issues.some(issue => String(issue._id) === String(summaryRecoveryIssue._id)), false);

      const unsafeManualResolve = await request("/financial-recovery-issues/" + summaryRecoveryIssue._id + "/resolve", {
        method: "PATCH",
        body: { resolutionNote: "The payment itself was recorded successfully." }
      });
      assert.equal(unsafeManualResolve.response.status, 409, "A customer-summary issue must not be closed by a manual note alone.");

      const hiddenSummaryRetry = await request("/financial-recovery-issues/" + summaryRecoveryIssue._id + "/retry-customer-sync", {
        method: "POST",
        token: otherOwnerToken
      });
      assert.equal(hiddenSummaryRetry.response.status, 404, "Customer summary recovery must be owner-scoped.");

      const failedSummaryRetry = await request("/financial-recovery-issues/" + summaryRecoveryIssue._id + "/retry-customer-sync", {
        method: "POST"
      });
      assert.equal(failedSummaryRetry.response.status, 503, JSON.stringify(failedSummaryRetry.payload));
      const stillOpenSummaryIssue = await FinancialRecoveryIssue.findOne({ _id: summaryRecoveryIssue._id, createdBy: ownerId }).lean();
      assert.equal(stillOpenSummaryIssue.status, "Open", "A failed retry must leave the recovery issue open.");
    } finally {
      Client.findOneAndUpdate = originalSummaryClientFindOneAndUpdate;
    }

    const successfulSummaryRetry = await request("/financial-recovery-issues/" + summaryRecoveryIssue._id + "/retry-customer-sync", {
      method: "POST"
    });
    assert.equal(successfulSummaryRetry.response.status, 200, JSON.stringify(successfulSummaryRetry.payload));
    assert.equal(successfulSummaryRetry.payload.issue.status, "Resolved");
    assert.ok(successfulSummaryRetry.payload.issue.resolutionNote.includes("successfully rebuilt"));

    const recoveredCustomer = await Client.findOne({ _id: summaryRecoveryClientId, createdBy: ownerId }).lean();
    assert.equal(round2(recoveredCustomer.totalPaid), 5);
    assert.equal(round2(recoveredCustomer.pendingPayments), 15);
    assert.equal(round2(recoveredCustomer.outstanding_balance), 15);
    assert.equal(recoveredCustomer.paymentHistory.length, 1);
    assert.ok(recoveredCustomer.payments.some(id => String(id) === String(summaryRecoveryInvoiceId)));

    // Force two independent customer-credit mutations to read the same summary
    // revision. Exactly one may commit against that revision; the other must get
    // a retryable conflict, and persisted credit must match the winning writes.
    const competingClientResponse = await request("/clients", {
      method: "POST",
      body: {
        name: `Concurrent Credit Customer ${suffix}`,
        companyName: `Concurrent Credit Business ${suffix}`,
        phone: "9999999998"
      }
    });
    assert.equal(competingClientResponse.response.status, 201, JSON.stringify(competingClientResponse.payload));
    const competingClientId = competingClientResponse.payload._id;

    const competingInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: competingClientId,
        orderDate: "2026-10-06T10:30:00.000Z",
        paymentTerms: "30",
        taxPercentage: 10,
        discountRate: 0,
        subOrders: [{
          orderName: "Concurrent credit item",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 10
        }]
      }
    });
    assert.equal(competingInvoiceResponse.response.status, 201, JSON.stringify(competingInvoiceResponse.payload));
    const competingInvoiceId = competingInvoiceResponse.payload.order._id;
    assert.equal(round2(competingInvoiceResponse.payload.order.roundOffFinalRevenue), 22);

    const competingCreditNoteNumber = `RC${suffix}`;
    const originalClientFindOneAndUpdate = Client.findOneAndUpdate;
    let competingClientMutationCalls = 0;
    let releaseCompetingClientMutations;
    const competingClientMutationBarrier = new Promise(resolve => {
      releaseCompetingClientMutations = resolve;
    });
    const barrierFailsafe = setTimeout(() => releaseCompetingClientMutations(), 3000);
    barrierFailsafe.unref?.();

    Client.findOneAndUpdate = function (filter, update) {
      const model = this;
      const args = arguments;
      const isTargetMutation =
        String(filter?._id || "") === String(competingClientId)
        && Number.isFinite(Number(filter?.financialSummaryVersion))
        && competingClientMutationCalls < 2;

      if (!isTargetMutation) return originalClientFindOneAndUpdate.apply(model, args);

      competingClientMutationCalls += 1;
      if (competingClientMutationCalls === 2) releaseCompetingClientMutations();
      return competingClientMutationBarrier.then(() => originalClientFindOneAndUpdate.apply(model, args));
    };

    let competingCreditResults;
    try {
      competingCreditResults = await Promise.all([
        request("/credit-notes", {
          method: "POST",
          body: {
            creditNoteNumber: competingCreditNoteNumber,
            creditNoteDate: "2026-10-06T11:00:00.000Z",
            reason: "Other",
            creditMode: "AMOUNT",
            originalOrderId: competingInvoiceId,
            manualCredit: { taxableAmount: 20, taxRate: 10 },
            settlement: {
              adjustmentType: "Outstanding",
              adjustmentAmount: 0,
              refundAmount: 0,
              customerCreditAmount: 22
            }
          }
        }),
        request(`/clients/${competingClientId}/credit`, {
          method: "PUT",
          body: { amount: 13 }
        })
      ]);
    } finally {
      clearTimeout(barrierFailsafe);
      releaseCompetingClientMutations();
      Client.findOneAndUpdate = originalClientFindOneAndUpdate;
    }

    assert.equal(competingClientMutationCalls, 2, "Both customer-credit mutations must reach the compare-and-set write before either proceeds.");
    const [competingCreditNoteResult, competingManualCreditResult] = competingCreditResults;
    assert.ok(
      [201, 409].includes(competingCreditNoteResult.response.status),
      `Concurrent Credit Note status should be 201 or 409, received ${competingCreditNoteResult.response.status}: ${JSON.stringify(competingCreditNoteResult.payload)}`
    );
    assert.ok(
      [200, 409].includes(competingManualCreditResult.response.status),
      `Concurrent manual credit status should be 200 or 409, received ${competingManualCreditResult.response.status}: ${JSON.stringify(competingManualCreditResult.payload)}`
    );

    const competingNoteSucceeded = competingCreditNoteResult.response.status === 201;
    const competingAdjustmentSucceeded = competingManualCreditResult.response.status === 200;
    assert.ok(competingNoteSucceeded || competingAdjustmentSucceeded, "At least one concurrent credit operation must commit.");

    const [competingClientAfter, competingNotesAfter] = await Promise.all([
      Client.findOne({ _id: competingClientId, createdBy: ownerId })
        .select("creditBalance creditBalanceAdjustment +financialSummaryVersion")
        .lean(),
      CreditNote.find({
        createdBy: ownerId,
        originalOrderId: competingInvoiceId
      }).lean()
    ]);
    const expectedCompetingBalance = (competingNoteSucceeded ? 22 : 0) + (competingAdjustmentSucceeded ? 13 : 0);
    assert.equal(round2(competingClientAfter.creditBalance), expectedCompetingBalance);
    assert.equal(round2(competingClientAfter.creditBalanceAdjustment), competingAdjustmentSucceeded ? 13 : 0);
    assert.equal(competingNotesAfter.length, competingNoteSucceeded ? 1 : 0, "A rejected concurrent Credit Note must not leave an orphan record.");
    if (!competingNoteSucceeded) {
      assert.equal(competingCreditNoteResult.response.status, 409);
    }
    if (!competingAdjustmentSucceeded) {
      assert.equal(competingManualCreditResult.response.status, 409);
    }

    // Two cancellation requests for the same posted Credit Note must not reverse
    // the same customer credit or invoice summary twice.
    const cancellationRaceInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: competingClientId,
        orderDate: "2026-10-06T12:30:00.000Z",
        paymentTerms: "30",
        taxPercentage: 10,
        discountRate: 0,
        subOrders: [{
          orderName: "Concurrent cancellation item",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 10
        }]
      }
    });
    assert.equal(cancellationRaceInvoiceResponse.response.status, 201, JSON.stringify(cancellationRaceInvoiceResponse.payload));
    const cancellationRaceInvoiceId = cancellationRaceInvoiceResponse.payload.order._id;

    const cancellationRaceNoteResponse = await request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber: `CC${suffix}`,
        creditNoteDate: "2026-10-06T13:00:00.000Z",
        reason: "Other",
        creditMode: "AMOUNT",
        originalOrderId: cancellationRaceInvoiceId,
        manualCredit: { taxableAmount: 20, taxRate: 10 },
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 0,
          refundAmount: 0,
          customerCreditAmount: 22
        }
      }
    });
    assert.equal(cancellationRaceNoteResponse.response.status, 201, JSON.stringify(cancellationRaceNoteResponse.payload));
    const cancellationRaceNoteId = cancellationRaceNoteResponse.payload.creditNote._id;

    const originalCancellationFindOneAndUpdate = Client.findOneAndUpdate;
    let cancellationMutationCalls = 0;
    let releaseCancellationMutations;
    const cancellationMutationBarrier = new Promise(resolve => {
      releaseCancellationMutations = resolve;
    });
    const cancellationBarrierFailsafe = setTimeout(() => releaseCancellationMutations(), 3000);
    cancellationBarrierFailsafe.unref?.();

    Client.findOneAndUpdate = function (filter, update) {
      const model = this;
      const args = arguments;
      const isTargetMutation =
        String(filter?._id || "") === String(competingClientId)
        && Number.isFinite(Number(filter?.financialSummaryVersion))
        && cancellationMutationCalls < 2;

      if (!isTargetMutation) return originalCancellationFindOneAndUpdate.apply(model, args);

      cancellationMutationCalls += 1;
      if (cancellationMutationCalls === 2) releaseCancellationMutations();
      return cancellationMutationBarrier.then(() => originalCancellationFindOneAndUpdate.apply(model, args));
    };

    let cancellationRaceResults;
    try {
      cancellationRaceResults = await Promise.all([
        request(`/credit-notes/${cancellationRaceNoteId}/cancel`, {
          method: "POST",
          body: { reason: "Concurrent cancellation attempt A" }
        }),
        request(`/credit-notes/${cancellationRaceNoteId}/cancel`, {
          method: "POST",
          body: { reason: "Concurrent cancellation attempt B" }
        })
      ]);
    } finally {
      clearTimeout(cancellationBarrierFailsafe);
      releaseCancellationMutations();
      Client.findOneAndUpdate = originalCancellationFindOneAndUpdate;
    }

    assert.equal(cancellationMutationCalls, 2, "Both cancellations must reach the credit-balance compare-and-set write.");
    const successfulCancellations = cancellationRaceResults.filter(result => result.response.status === 200);
    assert.equal(successfulCancellations.length, 1, `Exactly one cancellation may succeed; received statuses ${cancellationRaceResults.map(result => result.response.status).join(", ")}.`);
    const rejectedCancellation = cancellationRaceResults.find(result => result.response.status !== 200);
    assert.equal(rejectedCancellation.response.status, 409, JSON.stringify(rejectedCancellation.payload));

    const [cancelledRaceNote, cancellationRaceInvoice, clientAfterCancellationRace] = await Promise.all([
      CreditNote.findOne({ _id: cancellationRaceNoteId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: cancellationRaceInvoiceId, createdBy: ownerId }).lean(),
      Client.findOne({ _id: competingClientId, createdBy: ownerId })
        .select("creditBalance creditBalanceAdjustment +financialSummaryVersion")
        .lean()
    ]);
    assert.equal(cancelledRaceNote.status, "Cancelled");
    assert.equal(cancellationRaceInvoice.creditNoteCount || 0, 0, "The invoice Credit Note count must be reversed only once.");
    assert.equal(round2(clientAfterCancellationRace.creditBalance), expectedCompetingBalance, "The customer credit must be reversed only once.");
    assert.equal(round2(clientAfterCancellationRace.creditBalanceAdjustment), competingAdjustmentSucceeded ? 13 : 0, "Cancellation must not change the independent manual adjustment.");

    // Pause a stale invoice edit immediately before save, post a payment, then
    // release the save. It must conflict rather than overwrite the due calculated
    // from the pre-payment snapshot.
    const staleEditInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-06T14:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{
          orderName: "Invoice edit and payment race",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 100
        }]
      }
    });
    assert.equal(staleEditInvoiceResponse.response.status, 201, JSON.stringify(staleEditInvoiceResponse.payload));
    const staleEditInvoiceId = staleEditInvoiceResponse.payload.order._id;

    const originalOrderSave = Order.prototype.save;
    let invoiceEditSavePaused = false;
    let signalInvoiceEditSaveReached;
    const invoiceEditSaveReached = new Promise(resolve => {
      signalInvoiceEditSaveReached = resolve;
    });
    let releaseInvoiceEditSave;
    const invoiceEditSaveGate = new Promise(resolve => {
      releaseInvoiceEditSave = resolve;
    });
    const invoiceEditSaveFailsafe = setTimeout(() => {
      releaseInvoiceEditSave();
      signalInvoiceEditSaveReached();
    }, 3000);
    invoiceEditSaveFailsafe.unref?.();

    Order.prototype.save = function (...args) {
      if (
        !invoiceEditSavePaused
        && String(this._id || "") === String(staleEditInvoiceId)
        && !this.isNew
      ) {
        invoiceEditSavePaused = true;
        signalInvoiceEditSaveReached();
        return invoiceEditSaveGate.then(() => originalOrderSave.apply(this, args));
      }
      return originalOrderSave.apply(this, args);
    };

    let staleInvoiceEditResult;
    let paymentDuringInvoiceEdit;
    try {
      const staleInvoiceEditPromise = request(`/order/orders/${staleEditInvoiceId}/update`, {
        method: "PUT",
        body: {
          subOrders: [{
            orderName: "Invoice edit and payment race",
            qtyUnit: "PCS",
            quantity: 2,
            unitPrice: 80
          }]
        }
      });
      await invoiceEditSaveReached;
      paymentDuringInvoiceEdit = await request(`/order/orders/${staleEditInvoiceId}/pay`, {
        method: "POST",
        body: {
          amount: 100,
          method: "UPI",
          amountReference: `ITEDITPAY-${suffix}`,
          paymentDate: "2026-10-06T14:30:00.000Z"
        }
      });
      releaseInvoiceEditSave();
      staleInvoiceEditResult = await staleInvoiceEditPromise;
    } finally {
      clearTimeout(invoiceEditSaveFailsafe);
      releaseInvoiceEditSave();
      Order.prototype.save = originalOrderSave;
    }

    assert.equal(invoiceEditSavePaused, true, "The invoice edit must pause after reading the stale invoice and before saving.");
    assert.equal(paymentDuringInvoiceEdit.response.status, 200, JSON.stringify(paymentDuringInvoiceEdit.payload));
    assert.equal(round2(paymentDuringInvoiceEdit.payload.order.dueAmount), 100);
    assert.equal(staleInvoiceEditResult.response.status, 409, JSON.stringify(staleInvoiceEditResult.payload));

    const staleEditInvoiceAfterRace = await Order.findOne({
      _id: staleEditInvoiceId,
      createdBy: ownerId
    }).lean();
    assert.equal(round2(staleEditInvoiceAfterRace.roundOffFinalRevenue), 200, "The rejected edit must not persist its revised invoice total.");
    assert.equal(round2(staleEditInvoiceAfterRace.paidAmount), 100);
    assert.equal(round2(staleEditInvoiceAfterRace.dueAmount), 100, "The due must still equal invoice total minus posted payments.");
    assert.equal(staleEditInvoiceAfterRace.payments.length, 1);
    assert.equal(staleEditInvoiceAfterRace.paymentStatus, "Partial");
    
    // Race an invoice's non-financial edit against Credit Note posting. Even
    // when the edit does not alter invoice totals, its stale save must not erase
    // the newer invoice revision that records the posted Credit Note.
    const creditRaceClientResponse = await request("/clients", {
      method: "POST",
      body: {
        name: "Invoice Edit Race Customer " + suffix,
        companyName: "Invoice Edit Race Business " + suffix,
        phone: "9999999997"
      }
    });
    assert.equal(creditRaceClientResponse.response.status, 201, JSON.stringify(creditRaceClientResponse.payload));
    const creditRaceClientId = creditRaceClientResponse.payload._id;

    const staleCreditNoteInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: creditRaceClientId,
        orderDate: "2026-10-06T15:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{
          orderName: "Invoice edit and Credit Note race",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 100
        }]
      }
    });
    assert.equal(staleCreditNoteInvoiceResponse.response.status, 201, JSON.stringify(staleCreditNoteInvoiceResponse.payload));
    const staleCreditNoteInvoiceId = staleCreditNoteInvoiceResponse.payload.order._id;
    const staleCreditNoteNumber = "CE" + suffix;

    const originalCreditRaceSave = Order.prototype.save;
    let creditRaceEditPaused = false;
    let signalCreditRaceSaveReached;
    const creditRaceSaveReached = new Promise(resolve => { signalCreditRaceSaveReached = resolve; });
    let releaseCreditRaceSave;
    const creditRaceSaveGate = new Promise(resolve => { releaseCreditRaceSave = resolve; });
    const creditRaceFailsafe = setTimeout(() => {
      releaseCreditRaceSave();
      signalCreditRaceSaveReached();
    }, 3000);
    creditRaceFailsafe.unref?.();

    Order.prototype.save = function (...args) {
      if (!creditRaceEditPaused && String(this._id || "") === String(staleCreditNoteInvoiceId) && !this.isNew) {
        creditRaceEditPaused = true;
        signalCreditRaceSaveReached();
        return creditRaceSaveGate.then(() => originalCreditRaceSave.apply(this, args));
      }
      return originalCreditRaceSave.apply(this, args);
    };

    let staleCreditNoteEditResult;
    let creditNotePostedDuringStaleEdit;
    try {
      const staleCreditNoteEditPromise = request("/order/orders/" + staleCreditNoteInvoiceId + "/update", {
        method: "PUT",
        body: { note: "Stale edit must not replace the invoice version." }
      });
      await creditRaceSaveReached;
      creditNotePostedDuringStaleEdit = await request("/credit-notes", {
        method: "POST",
        body: {
          creditNoteNumber: staleCreditNoteNumber,
          creditNoteDate: "2026-10-06T15:30:00.000Z",
          reason: "Other",
          creditMode: "AMOUNT",
          originalOrderId: staleCreditNoteInvoiceId,
          manualCredit: { taxableAmount: 20, taxRate: 10 },
          settlement: {
            adjustmentType: "Outstanding",
            adjustmentAmount: 0,
            refundAmount: 0,
            customerCreditAmount: 22
          }
        }
      });
      releaseCreditRaceSave();
      staleCreditNoteEditResult = await staleCreditNoteEditPromise;
    } finally {
      clearTimeout(creditRaceFailsafe);
      releaseCreditRaceSave();
      Order.prototype.save = originalCreditRaceSave;
    }

    assert.equal(creditRaceEditPaused, true, "The invoice edit must pause before the competing Credit Note is posted.");
    assert.equal(creditNotePostedDuringStaleEdit.response.status, 201, JSON.stringify(creditNotePostedDuringStaleEdit.payload));
    assert.equal(staleCreditNoteEditResult.response.status, 409, JSON.stringify(staleCreditNoteEditResult.payload));

    const [invoiceAfterCreditNoteRace, clientAfterCreditNoteRace, noteAfterCreditNoteRace] = await Promise.all([
      Order.findOne({ _id: staleCreditNoteInvoiceId, createdBy: ownerId }).lean(),
      Client.findOne({ _id: creditRaceClientId, createdBy: ownerId }).lean(),
      CreditNote.findOne({ creditNoteNumber: staleCreditNoteNumber, createdBy: ownerId }).lean()
    ]);
    assert.equal(round2(invoiceAfterCreditNoteRace.roundOffFinalRevenue), 200);
    assert.equal(invoiceAfterCreditNoteRace.creditNoteCount, 1, "The posted Credit Note must remain attached to the invoice.");
    assert.equal(round2(invoiceAfterCreditNoteRace.creditAppliedAmount || 0), 0);
    assert.equal(round2(invoiceAfterCreditNoteRace.dueAmount), 200);
    assert.equal(invoiceAfterCreditNoteRace.note, "", "The rejected stale edit must not persist its note.");
    assert.equal(noteAfterCreditNoteRace.status, "Posted");
    assert.equal(round2(noteAfterCreditNoteRace.totals.grandTotal), 22);
    assert.equal(round2(clientAfterCreditNoteRace.creditBalance), 22, "The posted Credit Note must remain reflected in its isolated customer credit balance.");



    // Two overlapping payment requests must not spend the same observed due balance.
    const concurrentInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-06T10:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{
          orderName: "Concurrent payment item",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 100
        }]
      }
    });
    assert.equal(concurrentInvoiceResponse.response.status, 201, JSON.stringify(concurrentInvoiceResponse.payload));
    const concurrentOrderId = concurrentInvoiceResponse.payload.order._id;
    assert.equal(round2(concurrentInvoiceResponse.payload.order.dueAmount), 200);

    const concurrentReferences = [`ITRACEA-${suffix}`, `ITRACEB-${suffix}`];
    const concurrentAttempts = await Promise.all(concurrentReferences.map(reference =>
      request(`/order/orders/${concurrentOrderId}/pay`, {
        method: "POST",
        body: {
          amount: 150,
          method: "UPI",
          amountReference: reference,
          paymentDate: "2026-10-06T11:00:00.000Z"
        }
      })
    ));
    const acceptedAttempts = concurrentAttempts.filter(result => result.response.status === 200);
    assert.equal(
      acceptedAttempts.length,
      1,
      `Exactly one concurrent payment may be accepted; received statuses ${concurrentAttempts.map(result => result.response.status).join(", ")}.`
    );

    const failedAttemptIndex = concurrentAttempts.findIndex(result => result.response.status !== 200);
    assert.notEqual(failedAttemptIndex, -1);
    const persistedConcurrentOrder = await Order.findOne({
      _id: concurrentOrderId,
      createdBy: ownerId
    }).lean();
    assert.equal(persistedConcurrentOrder.payments.length, 1);
    assert.equal(round2(persistedConcurrentOrder.paidAmount), 150);
    assert.equal(round2(persistedConcurrentOrder.dueAmount), 50);
    assert.equal(persistedConcurrentOrder.paymentStatus, "Partial");
    assert.equal(
      await PaymentReference.countDocuments({
        createdBy: ownerId,
        reference: concurrentReferences[failedAttemptIndex]
      }),
      0,
      "A failed concurrent payment must not leave a reserved payment reference."
    );

    const clientBeforePayment = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    assert.ok(clientBeforePayment, "The integration customer must exist before recording a payment.");
    const totalPaidBeforePayment = round2(clientBeforePayment.totalPaid);
    const outstandingBeforePayment = round2(clientBeforePayment.outstanding_balance);
    const paymentHistoryCountBeforePayment = clientBeforePayment.paymentHistory.length;

    const payment = await request(`/order/orders/${orderId}/pay`, {
      method: "POST",
      body: {
        amount: 60,
        method: "UPI",
        amountReference: paymentReference,
        paymentDate: "2026-10-02T10:00:00.000Z"
      }
    });
    assert.equal(payment.response.status, 200, JSON.stringify(payment.payload));
    assert.equal(round2(payment.payload.order.paidAmount), 60);
    assert.equal(round2(payment.payload.order.dueAmount), 160);
    assert.equal(payment.payload.order.paymentStatus, "Partial");
    assert.equal(payment.payload.order.payments.length, 1);
    assert.equal(payment.payload.order.financialHistory[0].eventType, "created");
    assert.equal(payment.payload.order.paymentHistory.length, 1);
    assert.equal(payment.payload.order.paymentHistory[0].action, "added");

    const overpayment = await request(`/order/orders/${orderId}/pay`, {
      method: "POST",
      body: { amount: 161, method: "Cash" }
    });
    assert.equal(overpayment.response.status, 400, "Payments above the current due must be rejected.");

    const duplicatePayment = await request(`/order/orders/${orderId}/pay`, {
      method: "POST",
      body: { amount: 1, method: "UPI", amountReference: paymentReference }
    });
    assert.equal(duplicatePayment.response.status, 409, "Payment references must not be reused.");

    const paymentId = payment.payload.order.payments[0]._id;
    const clientAfterPayment = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    assert.equal(round2(clientAfterPayment.totalPaid), round2(totalPaidBeforePayment + 60), "Customer paid total must increase by the posted payment.");
    assert.equal(round2(clientAfterPayment.pendingPayments), round2(outstandingBeforePayment - 60), "Customer pending payments must decrease by the payment amount.");
    assert.equal(round2(clientAfterPayment.outstanding_balance), round2(outstandingBeforePayment - 60), "Customer outstanding balance must decrease by the payment amount.");
    assert.equal(clientAfterPayment.paymentHistory.length, paymentHistoryCountBeforePayment + 1, "Customer payment history must include the new payment.");
    assert.ok(clientAfterPayment.payments.some(id => String(id) === String(orderId)), "Customer invoice links must remain available.");

    // The customer billing tab and activity timeline must expose the exact
    // payment that was just recorded, including its receipt identity.
    const customerBillingHistory = await request(`/clients/${clientId}/transactions`);
    assert.equal(customerBillingHistory.response.status, 200, JSON.stringify(customerBillingHistory.payload));
    const customerPaymentRow = customerBillingHistory.payload.find(transaction =>
      transaction.type === "Payment" && String(transaction.paymentId) === String(paymentId)
    );
    assert.ok(customerPaymentRow, "Customer billing history must include the recorded payment.");
    assert.equal(String(customerPaymentRow.orderId), String(orderId));
    assert.equal(round2(customerPaymentRow.amount), 60);

    const customerActivityTimeline = await request(`/clients/${clientId}/activities`);
    assert.equal(customerActivityTimeline.response.status, 200, JSON.stringify(customerActivityTimeline.payload));
    assert.ok(customerActivityTimeline.payload.activities.some(activity =>
      activity.source === "payment"
      && String(activity.sourceId) === String(orderId)
      && activity.type === "payment_added"
      && round2(activity.amount) === 60
    ), "The customer timeline must include the payment audit event.");

    const paymentReceipt = await request(`/order/${orderId}/payments/${paymentId}/invoice`);
    assert.equal(paymentReceipt.response.status, 200, String(paymentReceipt.payload).slice(0, 500));
    assert.ok(paymentReceipt.payload.includes("60.00"), "Receipt must show the recorded payment amount.");
    assert.ok(paymentReceipt.payload.includes("220.00"), "Receipt must show the invoice total.");
    assert.ok(paymentReceipt.payload.includes("160.00"), "Receipt must show the remaining balance after payment.");

    const hiddenPaymentReceipt = await request(
      `/order/${orderId}/payments/${paymentId}/invoice`,
      { token: otherOwnerToken }
    );
    assert.equal(hiddenPaymentReceipt.response.status, 404, "Payment receipts must be isolated by business owner.");

    const editedPaymentReference = `ITPAYEDIT-${suffix}`;
    const editedPayment = await request(`/order/orders/${orderId}/payments/${paymentId}`, {
      method: "PUT",
      body: {
        amount: 70,
        method: "Bank Transfer",
        amountReference: editedPaymentReference,
        paymentDate: "2026-10-02T11:00:00.000Z"
      }
    });
    assert.equal(editedPayment.response.status, 200, JSON.stringify(editedPayment.payload));
    assert.equal(round2(editedPayment.payload.order.paidAmount), 70);
    assert.equal(round2(editedPayment.payload.order.dueAmount), 150);
    assert.equal(editedPayment.payload.order.paymentHistory.length, 2);
    assert.equal(editedPayment.payload.order.paymentHistory[1].action, "edited");
    assert.equal(round2(editedPayment.payload.order.paymentHistory[1].before.amount), 60);
    assert.equal(round2(editedPayment.payload.order.paymentHistory[1].after.amount), 70);
    const clientAfterPaymentEdit = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    assert.equal(round2(clientAfterPaymentEdit.totalPaid), round2(totalPaidBeforePayment + 70), "Editing a payment must refresh the customer paid total.");
    assert.equal(round2(clientAfterPaymentEdit.pendingPayments), round2(outstandingBeforePayment - 70));
    assert.equal(round2(clientAfterPaymentEdit.outstanding_balance), round2(outstandingBeforePayment - 70));
    assert.equal(clientAfterPaymentEdit.paymentHistory.length, paymentHistoryCountBeforePayment + 1);
    const editedPaymentReceipt = await request(`/order/${orderId}/payments/${paymentId}/invoice`);
    assert.equal(editedPaymentReceipt.response.status, 200);
    assert.ok(editedPaymentReceipt.payload.includes("60.00"), "Reissued receipt must retain the originally recorded payment amount.");
    assert.ok(editedPaymentReceipt.payload.includes("220.00"), "Reissued receipt must retain the invoice total at the payment date.");
    assert.ok(editedPaymentReceipt.payload.includes("160.00"), "Reissued receipt must retain the balance immediately after the original payment.");
    assert.ok(!editedPaymentReceipt.payload.includes("70.00"), "A later payment edit must not overwrite the original receipt amount.");

    const deletedPayment = await request(`/order/orders/${orderId}/payments/${paymentId}`, {
      method: "DELETE"
    });
    assert.equal(deletedPayment.response.status, 200, JSON.stringify(deletedPayment.payload));
    assert.equal(round2(deletedPayment.payload.order.paidAmount), 0);
    assert.equal(round2(deletedPayment.payload.order.dueAmount), 220);
    assert.equal(deletedPayment.payload.order.paymentStatus, "Unpaid");
    assert.equal(deletedPayment.payload.order.payments.length, 0);
    assert.equal(deletedPayment.payload.order.paymentHistory.length, 3);
    assert.equal(deletedPayment.payload.order.paymentHistory[2].action, "deleted");
    assert.equal(round2(deletedPayment.payload.order.paymentHistory[2].before.amount), 70);
    const clientAfterPaymentDelete = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    assert.equal(round2(clientAfterPaymentDelete.totalPaid), totalPaidBeforePayment, "Deleting a payment must restore the customer's prior paid total.");
    assert.equal(round2(clientAfterPaymentDelete.pendingPayments), outstandingBeforePayment);
    assert.equal(round2(clientAfterPaymentDelete.outstanding_balance), outstandingBeforePayment);
    assert.equal(clientAfterPaymentDelete.paymentHistory.length, paymentHistoryCountBeforePayment, "Deleting a payment must restore the prior customer payment history.");
    const deletedPaymentReceipt = await request(`/order/${orderId}/payments/${paymentId}/invoice`);
    assert.equal(deletedPaymentReceipt.response.status, 404, "A deleted payment must not remain printable as a receipt.");

    const replacementPayment = await request(`/order/orders/${orderId}/pay`, {
      method: "POST",
      body: {
        amount: 60,
        method: "Cash",
        amountReference: `ITPAYFINAL-${suffix}`,
        paymentDate: "2026-10-02T12:00:00.000Z"
      }
    });
    assert.equal(replacementPayment.response.status, 200, JSON.stringify(replacementPayment.payload));
    assert.equal(round2(replacementPayment.payload.order.dueAmount), 160);
    const clientAfterReplacementPayment = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    assert.equal(round2(clientAfterReplacementPayment.totalPaid), round2(totalPaidBeforePayment + 60));
    assert.equal(round2(clientAfterReplacementPayment.pendingPayments), round2(outstandingBeforePayment - 60));
    assert.equal(round2(clientAfterReplacementPayment.outstanding_balance), round2(outstandingBeforePayment - 60));
    assert.equal(clientAfterReplacementPayment.paymentHistory.length, paymentHistoryCountBeforePayment + 1);

    const secondInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-04T10:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 10,
        discountRate: 0,
        subOrders: [{
          orderName: "Second integration item",
          qtyUnit: "PCS",
          quantity: 1,
          unitPrice: 100
        }]
      }
    });
    assert.equal(secondInvoiceResponse.response.status, 201, JSON.stringify(secondInvoiceResponse.payload));
    const secondOrderId = secondInvoiceResponse.payload.order._id;
    assert.equal(round2(secondInvoiceResponse.payload.order.dueAmount), 110);

    const bulkPaymentReference = `ITBULK-${suffix}`;
    const bulkPayment = await request("/order/orders/payments/bulk", {
      method: "PUT",
      body: {
        method: "UPI",
        amount: 100,
        amountReference: bulkPaymentReference,
        splitType: "custom",
        paymentDate: "2026-10-05T10:00:00.000Z",
        updates: [
          { orderId, amount: 50 },
          { orderId: secondOrderId, amount: 50 }
        ]
      }
    });
    assert.equal(bulkPayment.response.status, 200, JSON.stringify(bulkPayment.payload));

    const overLimitBulkReference="ITBULKLIMIT-"+suffix;
    const overLimitBulkPayment=await request("/order/orders/payments/bulk",{
      method:"PUT",
      body:{
        method:"UPI",
        amount:1001,
        amountReference:overLimitBulkReference,
        splitType:"custom",
        paymentDate:"2026-10-05T10:30:00.000Z",
        updates:Array.from({length:1001},()=>({
          orderId:new mongoose.Types.ObjectId().toString(),
          amount:1
        }))
      }
    });
    assert.equal(overLimitBulkPayment.response.status,400,JSON.stringify(overLimitBulkPayment.payload));
    assert.match(overLimitBulkPayment.payload.message,/at most 1,000 invoices/i);
    assert.equal(await PaymentReference.exists({createdBy:ownerId,reference:overLimitBulkReference}),null);
    assert.equal(await PaymentLog.exists({userId:ownerId,reference:overLimitBulkReference}),null);

    // The legacy payments URL forwards PUT and its JSON body to the canonical
    // endpoint so older callers keep the same validation and recovery behavior.
    const legacyBulkPaymentAlias=await request("/payments/orders/payments/bulk",{
      method:"PUT",
      body:{}
    });
    assert.equal(legacyBulkPaymentAlias.response.status,400,JSON.stringify(legacyBulkPaymentAlias.payload));
    assert.match(legacyBulkPaymentAlias.payload.message,/Payment reference is required/i);
    assert.ok(
      legacyBulkPaymentAlias.response.url.endsWith("/api/order/orders/payments/bulk"),
      "The legacy URL must redirect to the canonical bulk payment implementation."
    );

    const bulkOrderOne = await Order.findOne({ _id: orderId, createdBy: ownerId }).lean();
    const bulkOrderTwo = await Order.findOne({ _id: secondOrderId, createdBy: ownerId }).lean();
    assert.equal(round2(bulkOrderOne.paidAmount), 110);
    assert.equal(round2(bulkOrderOne.dueAmount), 110);
    assert.equal(round2(bulkOrderTwo.paidAmount), 50);
    assert.equal(round2(bulkOrderTwo.dueAmount), 60);
    assert.ok(bulkOrderOne.payments.some(item => item.amountReference === bulkPaymentReference));
    assert.ok(bulkOrderTwo.payments.some(item => item.amountReference === bulkPaymentReference));

    const duplicateBulkPayment = await request("/order/orders/payments/bulk", {
      method: "PUT",
      body: {
        method: "UPI",
        amount: 100,
        amountReference: bulkPaymentReference,
        splitType: "custom",
        paymentDate: "2026-10-05T10:00:00.000Z",
        updates: [
          { orderId, amount: 50 },
          { orderId: secondOrderId, amount: 50 }
        ]
      }
    });
    assert.equal(duplicateBulkPayment.response.status, 409, "Bulk payment references must not be reused.");


    // Simulate standalone MongoDB and fail the PaymentLog write after all invoice allocations.
    const fallbackInvoiceOneResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-08T10:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{ orderName: "Bulk rollback one", qtyUnit: "PCS", quantity: 1, unitPrice: 100 }]
      }
    });
    assert.equal(fallbackInvoiceOneResponse.response.status, 201, JSON.stringify(fallbackInvoiceOneResponse.payload));
    const fallbackInvoiceOneId = fallbackInvoiceOneResponse.payload.order._id;

    const fallbackInvoiceTwoResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-08T11:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{ orderName: "Bulk rollback two", qtyUnit: "PCS", quantity: 1, unitPrice: 100 }]
      }
    });
    assert.equal(fallbackInvoiceTwoResponse.response.status, 201, JSON.stringify(fallbackInvoiceTwoResponse.payload));
    const fallbackInvoiceTwoId = fallbackInvoiceTwoResponse.payload.order._id;
    const injectedBulkReference = `ITBULKFAIL-${suffix}`;
    const originalPaymentLogSave = PaymentLog.prototype.save;
    let injectedFailureOccurred = false;
    PaymentLog.prototype.save = function (...args) {
      if (this.reference === injectedBulkReference) {
        injectedFailureOccurred = true;
        return Promise.reject(new Error("Injected PaymentLog persistence failure after invoice writes."));
      }
      return originalPaymentLogSave.apply(this, args);
    };

    let failedBulkPayment;
    try {
      failedBulkPayment = await withStandaloneFallback(() => request("/order/orders/payments/bulk", {
        method: "PUT",
        body: {
          method: "UPI",
          amount: 100,
          amountReference: injectedBulkReference,
          splitType: "custom",
          paymentDate: "2026-10-08T12:00:00.000Z",
          updates: [
            { orderId: fallbackInvoiceOneId, amount: 50 },
            { orderId: fallbackInvoiceTwoId, amount: 50 }
          ]
        }
      }));
    } finally {
      PaymentLog.prototype.save = originalPaymentLogSave;
    }

    assert.equal(injectedFailureOccurred, true, "The test must fail after invoice allocations have been written.");
    assert.equal(failedBulkPayment.response.status, 400, JSON.stringify(failedBulkPayment.payload));
    const [fallbackOrderOne, fallbackOrderTwo, orphanBatchLog, failedReservation] = await Promise.all([
      Order.findOne({ _id: fallbackInvoiceOneId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: fallbackInvoiceTwoId, createdBy: ownerId }).lean(),
      PaymentLog.findOne({ userId: ownerId, reference: injectedBulkReference }).lean(),
      PaymentReference.findOne({ createdBy: ownerId, reference: injectedBulkReference }).lean()
    ]);
    for (const order of [fallbackOrderOne, fallbackOrderTwo]) {
      assert.equal(order.payments.length, 0, "Standalone compensation must remove each partial allocation.");
      assert.equal((order.paymentHistory||[]).length, 0, "Compensated payments must not leave audit events.");
      assert.equal(round2(order.paidAmount), 0);
      assert.equal(round2(order.dueAmount), 100);
      assert.equal(order.paymentStatus, "Unpaid");
    }
    assert.equal(orphanBatchLog, null, "Failed bulk payment must not leave a batch log.");
    assert.equal(failedReservation, null, "Successful compensation must release the payment reference.");

    // The same reference should be reusable after the failed batch was fully compensated.
    const retriedBulkPayment = await withStandaloneFallback(() => request("/order/orders/payments/bulk", {
      method: "PUT",
      body: {
        method: "UPI",
        amount: 100,
        amountReference: injectedBulkReference,
        splitType: "custom",
        paymentDate: "2026-10-08T12:05:00.000Z",
        updates: [
          { orderId: fallbackInvoiceOneId, amount: 50 },
          { orderId: fallbackInvoiceTwoId, amount: 50 }
        ]
      }
    }));
    assert.equal(retriedBulkPayment.response.status, 200, JSON.stringify(retriedBulkPayment.payload));
    const [retriedOrderOne, retriedOrderTwo] = await Promise.all([
      Order.findOne({ _id: fallbackInvoiceOneId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: fallbackInvoiceTwoId, createdBy: ownerId }).lean()
    ]);
    for (const order of [retriedOrderOne, retriedOrderTwo]) {
      assert.equal(order.payments.length, 1);
      assert.equal(round2(order.paidAmount), 50);
      assert.equal(round2(order.dueAmount), 50);
    }

    const creditNoteNumber = `IT${suffix}`;
    const posted = await request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber,
        creditNoteDate: "2026-10-03T10:00:00.000Z",
        reason: "Other",
        creditMode: "AMOUNT",
        originalOrderId: orderId,
        manualCredit: { taxableAmount: 50, taxRate: 10 },
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 0,
          refundAmount: 0,
          customerCreditAmount: 55
        }
      }
    });
    assert.equal(posted.response.status, 201, JSON.stringify(posted.payload));
    creditNoteId = posted.payload.creditNote._id;
    assert.equal(round2(posted.payload.creditNote.totals.grandTotal), 55);
    assert.equal(round2(posted.payload.creditNote.settlement.customerCreditAmount), 55);

    let storedClient = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    let storedOrder = await Order.findOne({ _id: orderId, createdBy: ownerId }).lean();
    assert.equal(round2(storedClient.creditBalance), 55);
    assert.equal(storedOrder.creditNoteCount, 1);
    assert.equal(round2(storedOrder.dueAmount), 110, "Customer-credit settlement must not be mistaken for an invoice-due adjustment.");

    const initialCustomerTransactions = await request("/clients/" + clientId + "/transactions");
    assert.equal(initialCustomerTransactions.response.status, 200, JSON.stringify(initialCustomerTransactions.payload));
    const initialCreditRow = initialCustomerTransactions.payload.find(transaction =>
      transaction.type === "Credit Note" && String(transaction.creditNoteId) === String(creditNoteId)
    );
    assert.ok(initialCreditRow, "The customer transaction feed must include its Credit Notes.");
    assert.equal(round2(initialCreditRow.customerCreditAmount), 55);
    assert.equal(round2(initialCreditRow.amount), 55);
    assert.equal(initialCreditRow.status, "Posted");
    assert.ok(Array.isArray(initialCreditRow.settlementHistory));
    assert.equal(initialCreditRow.settlementHistory.length, 1);

    const edited = await request(`/credit-notes/${creditNoteId}`, {
      method: "PUT",
      body: {
        creditNoteNumber,
        creditNoteDate: "2026-10-03T10:00:00.000Z",
        reason: "Other",
        creditMode: "AMOUNT",
        manualCredit: { taxableAmount: 60, taxRate: 10 },
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 0,
          refundAmount: 0,
          customerCreditAmount: 66
        }
      }
    });
    assert.equal(edited.response.status, 200, JSON.stringify(edited.payload));
    assert.equal(round2(edited.payload.creditNote.settlement.customerCreditAmount), 66);

    storedClient = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    storedOrder = await Order.findOne({ _id: orderId, createdBy: ownerId }).lean();
    assert.equal(round2(storedClient.creditBalance), 66);
    assert.equal(storedOrder.creditNoteCount, 1);
    const creditNoteWalletMarkersAfterEdit = (storedClient.creditBalanceMutationHistory || []).filter(event =>
      String(event.invoiceId) === String(orderId)
    );
    assert.ok(creditNoteWalletMarkersAfterEdit.some(event =>
      String(event.creditNoteId) === String(creditNoteId)
      && event.action === "apply" && round2(event.amount) === 55
      && event.balanceBefore !== null && event.balanceAfter !== null
    ), "Posting a Credit Note must record the wallet movement, source note and resulting balance.");
    assert.ok(creditNoteWalletMarkersAfterEdit.some(event =>
      String(event.creditNoteId) === String(creditNoteId)
      && event.action === "apply" && round2(event.amount) === 11
    ), "Editing a Credit Note settlement must record its net wallet movement against the same note.");

    const manualAdjustment = await request(`/clients/${clientId}/credit`, {
      method: "PUT",
      body: { amount: 10, reason: "Customer relationship adjustment" }
    });
    assert.equal(manualAdjustment.response.status, 200, JSON.stringify(manualAdjustment.payload));
    assert.equal(round2(manualAdjustment.payload.creditBalance), 76);
    assert.equal(round2(manualAdjustment.payload.creditBalanceAdjustment), 10);
    assert.equal(manualAdjustment.payload.creditBalanceHistory.length, 1);
    assert.equal(round2(manualAdjustment.payload.creditBalanceHistory[0].amount), 10);
    assert.equal(round2(manualAdjustment.payload.creditBalanceHistory[0].balanceAfter), 76);
    assert.equal(manualAdjustment.payload.creditBalanceHistory[0].reason, "Customer relationship adjustment");

    const secondCreditNoteNumber = `S${suffix}`;
    const secondPosted = await request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber: secondCreditNoteNumber,
        creditNoteDate: "2026-10-03T13:00:00.000Z",
        reason: "Other",
        creditMode: "AMOUNT",
        originalOrderId: orderId,
        manualCredit: { taxableAmount: 10, taxRate: 0 },
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 0,
          refundAmount: 10,
          refundMethod: "Cash",
          customerCreditAmount: 0
        }
      }
    });
    assert.equal(secondPosted.response.status, 201, JSON.stringify(secondPosted.payload));
    const secondCreditNoteId = secondPosted.payload.creditNote._id;

    // Editing another posted note to a number already in use must fail without changing any financial records.
    const duplicateEdit = await request(`/credit-notes/${secondCreditNoteId}`, {
      method: "PUT",
      body: {
        creditNoteNumber,
        creditNoteDate: "2026-10-03T13:00:00.000Z",
        reason: "Other",
        creditMode: "AMOUNT",
        manualCredit: { taxableAmount: 10, taxRate: 0 },
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 0,
          refundAmount: 10,
          refundMethod: "Cash",
          customerCreditAmount: 0
        }
      }
    });
    assert.equal(duplicateEdit.response.status, 409, JSON.stringify(duplicateEdit.payload));

    let [secondNoteAfterEdit, orderAfterDuplicateEdit, clientAfterDuplicateEdit] = await Promise.all([
      CreditNote.findOne({ _id: secondCreditNoteId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: orderId, createdBy: ownerId }).lean(),
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean()
    ]);
    assert.equal(secondNoteAfterEdit.creditNoteNumber, secondCreditNoteNumber);
    assert.equal(secondNoteAfterEdit.status, "Posted");
    assert.equal(round2(secondNoteAfterEdit.totals.grandTotal), 10);
    assert.equal(orderAfterDuplicateEdit.creditNoteCount, 2);
    assert.equal(round2(clientAfterDuplicateEdit.creditBalance), 76);

    // A Credit Note may only be cancelled while the wallet can still
    // cover the credit it originally added. A recorded balance reduction must
    // not let cancellation create a negative balance or erase used customer credit.
    const reducedWallet = await request(`/clients/${clientId}/credit`, {
      method:"PUT",
      body:{amount:-20,reason:"Recorded customer-credit balance reduction"}
    });
    assert.equal(reducedWallet.response.status,200,JSON.stringify(reducedWallet.payload));
    assert.equal(round2(reducedWallet.payload.creditBalance),56);
    assert.equal(round2(reducedWallet.payload.creditBalanceAdjustment),-10);

    const blockedCreditCancellation = await request(`/credit-notes/${creditNoteId}/cancel`, {
      method:"POST",
      body:{reason:"Must not reverse credit that is no longer available"}
    });
    assert.equal(blockedCreditCancellation.response.status,400,JSON.stringify(blockedCreditCancellation.payload));
    assert.match(blockedCreditCancellation.payload.message,/some of its customer credit has already been used/i);
    const [noteAfterBlockedCancellation,clientAfterBlockedCancellation,invoiceAfterBlockedCancellation] = await Promise.all([
      CreditNote.findOne({_id:creditNoteId,createdBy:ownerId}).lean(),
      Client.findOne({_id:clientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:orderId,createdBy:ownerId}).lean()
    ]);
    assert.equal(noteAfterBlockedCancellation.status,"Posted");
    assert.equal(noteAfterBlockedCancellation.settlementHistory.length,2,
      "A rejected cancellation must not append a cancellation event.");
    assert.equal(round2(clientAfterBlockedCancellation.creditBalance),56);
    assert.equal(round2(clientAfterBlockedCancellation.creditBalanceAdjustment),-10);
    assert.equal(invoiceAfterBlockedCancellation.creditNoteCount,2);

    const restoredWallet = await request(`/clients/${clientId}/credit`, {
      method:"PUT",
      body:{amount:20,reason:"Restore customer credit before Credit Note cancellation"}
    });
    assert.equal(restoredWallet.response.status,200,JSON.stringify(restoredWallet.payload));
    assert.equal(round2(restoredWallet.payload.creditBalance),76);
    assert.equal(round2(restoredWallet.payload.creditBalanceAdjustment),10);

    const cancelled = await request(`/credit-notes/${creditNoteId}/cancel`, {
      method: "POST",
      body: { reason: "Integration test cleanup" }
    });
    assert.equal(cancelled.response.status, 200, JSON.stringify(cancelled.payload));
    assert.equal(cancelled.payload.creditNote.status, "Cancelled");

    storedClient = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    storedOrder = await Order.findOne({ _id: orderId, createdBy: ownerId }).lean();
    assert.equal(round2(storedClient.creditBalance), 10, "Cancellation must preserve the independent manual adjustment.");
    assert.equal(round2(storedClient.creditBalanceAdjustment), 10);
    assert.equal(storedOrder.creditNoteCount, 1);
    assert.ok((storedClient.creditBalanceMutationHistory || []).some(event =>
      String(event.invoiceId) === String(orderId)
      && String(event.creditNoteId) === String(creditNoteId)
      && event.action === "reverse"
      && round2(event.amount) === 66
    ), "Credit Note cancellation must retain its wallet reversal event against the same note.");
    assert.ok((storedClient.creditBalanceMutationHistory || []).some(event =>
      String(event.invoiceId) === String(orderId)
      && event.action === "compensate"
      && event.compensatesOperationId
    ) === false, "A successful Credit Note lifecycle must not invent a compensation event.");
    assert.equal(round2(storedOrder.paidAmount), 110);
    assert.equal(round2(storedOrder.dueAmount), 110);

    // Repeated cancellation must be rejected and must not reverse customer credit twice.
    const repeatedCancellation = await request(`/credit-notes/${creditNoteId}/cancel`, {
      method: "POST",
      body: { reason: "Repeated cancellation regression" }
    });
    assert.equal(repeatedCancellation.response.status, 400, JSON.stringify(repeatedCancellation.payload));

    const [clientAfterRepeatedCancel, orderAfterRepeatedCancel, noteAfterRepeatedCancel] = await Promise.all([
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: orderId, createdBy: ownerId }).lean(),
      CreditNote.findOne({ _id: creditNoteId, createdBy: ownerId }).lean()
    ]);
    assert.equal(round2(clientAfterRepeatedCancel.creditBalance), 10);
    assert.equal(round2(clientAfterRepeatedCancel.creditBalanceAdjustment), 10);
    assert.equal(orderAfterRepeatedCancel.creditNoteCount, 1);
    assert.equal(noteAfterRepeatedCancel.status, "Cancelled");

    const cancelledSecond = await request(`/credit-notes/${secondCreditNoteId}/cancel`, {
      method: "POST",
      body: { reason: "Integration test cleanup" }
    });
    assert.equal(cancelledSecond.response.status, 200, JSON.stringify(cancelledSecond.payload));

    storedClient = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    storedOrder = await Order.findOne({ _id: orderId, createdBy: ownerId }).lean();
    assert.equal(round2(storedClient.creditBalance), 10);
    assert.equal(round2(storedClient.creditBalanceAdjustment), 10);
    assert.equal(storedOrder.creditNoteCount, 0);
    assert.equal(round2(storedOrder.paidAmount), 110);
    assert.equal(round2(storedOrder.dueAmount), 110);

    const statementEndDate=new Date().toISOString().slice(0,10);
    const customerStatement = await request("/clients/" + clientId + "/statement?from=2026-10-01&to="+statementEndDate);
    assert.equal(customerStatement.response.status, 200, JSON.stringify(customerStatement.payload));
    assert.equal(customerStatement.payload.statement.receivables.currentOutstanding, round2(storedClient.outstanding_balance));
    assert.equal(customerStatement.payload.statement.receivables.reconcilesWithCustomerSummary, true);
    assert.equal(customerStatement.payload.statement.customerCredit.currentBalance, 10);
    assert.equal(customerStatement.payload.statement.customerCredit.closingBalance, 10);
    assert.equal(customerStatement.payload.statement.customerCredit.additions, 96,
      "Wallet additions must include both Credit Note credit snapshots and manual positive adjustments.");
    assert.equal(customerStatement.payload.statement.customerCredit.deductions, 86,
      "Wallet deductions must include Credit Note cancellation and manual negative adjustments.");
    assert.deepEqual(
      customerStatement.payload.statement.customerCredit.transactions.map(row=>row.balanceAfter),
      [55,66,76,56,76,10],
      "Every dated wallet movement must reconcile to the balance after that movement."
    );
    const hiddenCustomerStatement = await request("/clients/" + clientId + "/statement", { token: otherOwnerToken });
    assert.equal(hiddenCustomerStatement.response.status, 404, "Customer statements must be isolated by business owner.");

    // Applying customer wallet credit to a later invoice reduces both the
    // customer's available wallet and invoice due. Summary refreshes must not
    // restore spent credit. Reversal must restore both sides and be required
    // before invoice cancellation.
    const walletApplicationClientResponse=await request("/clients",{
      method:"POST",
      body:{
        name:"Wallet Application Customer "+suffix,
        companyName:"Wallet Application Business "+suffix,
        phone:"9999999993"
      }
    });
    assert.equal(walletApplicationClientResponse.response.status,201,JSON.stringify(walletApplicationClientResponse.payload));
    const walletApplicationClientId=walletApplicationClientResponse.payload._id;
    const walletOpeningCredit=await request("/clients/"+walletApplicationClientId+"/credit",{
      method:"PUT",
      body:{amount:100,reason:"Advance customer wallet credit"}
    });
    assert.equal(walletOpeningCredit.response.status,200,JSON.stringify(walletOpeningCredit.payload));
    assert.equal(round2(walletOpeningCredit.payload.creditBalance),100);

    const walletApplicationInvoiceResponse=await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:walletApplicationClientId,
        orderDate:"2026-10-14T09:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Wallet allocation item",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(walletApplicationInvoiceResponse.response.status,201,JSON.stringify(walletApplicationInvoiceResponse.payload));
    const walletApplicationInvoiceId=walletApplicationInvoiceResponse.payload.order._id;

    // If the durable ledger is unavailable immediately after a committed wallet
    // update, the recent customer cache must retain the event until a later
    // mutation can archive it before another cache entry is evicted.
    const deferredArchiveOperationId=new mongoose.Types.ObjectId().toString();
    const deferredArchiveRequestId="wallet-archive-retry-"+suffix;
    const originalWalletLedgerBulkWrite=CustomerWalletMutation.bulkWrite;
    let deferredArchiveWriteFailed=false;
    CustomerWalletMutation.bulkWrite=function(operations,options){
      const containsDeferredEvent=(operations||[]).some(operation =>
        String(operation.updateOne?.filter?.operationId||"")===deferredArchiveOperationId
      );
      if(containsDeferredEvent&&!deferredArchiveWriteFailed){
        deferredArchiveWriteFailed=true;
        return Promise.reject(new Error("Injected temporary wallet ledger archival failure."));
      }
      return originalWalletLedgerBulkWrite.apply(this,arguments);
    };
    try{
      await applyCustomerCreditChange({
        clientId:walletApplicationClientId,
        userId:ownerId,
        amount:1,
        mutationEvent:{
          operationId:deferredArchiveOperationId,
          requestId:deferredArchiveRequestId,
          invoiceId:walletApplicationInvoiceId,
          action:"apply",
          amount:1,
          walletDelta:1,
          appliedDelta:0,
          reason:"Verify deferred customer wallet audit archival",
          actor:ownerId,
          effectiveAt:new Date()
        }
      });
    }finally{
      CustomerWalletMutation.bulkWrite=originalWalletLedgerBulkWrite;
    }
    assert.equal(deferredArchiveWriteFailed,true,"The test must fail only the committed event's archive write.");
    assert.equal(await CustomerWalletMutation.countDocuments({
      createdBy:ownerId,operationId:deferredArchiveOperationId
    }),0,"The injected failure must leave the new event in the bounded customer cache, not half-write the ledger.");
    assert.equal(round2((await Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean()).creditBalance),101);

    const deferredArchiveRecoveryOperationId=new mongoose.Types.ObjectId().toString();
    await applyCustomerCreditChange({
      clientId:walletApplicationClientId,
      userId:ownerId,
      amount:-1,
      mutationEvent:{
        operationId:deferredArchiveRecoveryOperationId,
        requestId:"wallet-archive-recovery-"+suffix,
        invoiceId:walletApplicationInvoiceId,
        action:"reverse",
        amount:1,
        walletDelta:-1,
        appliedDelta:0,
        reason:"Restore deferred customer wallet audit test balance",
        actor:ownerId,
        effectiveAt:new Date()
      }
    });
    const [deferredArchiveEvent,deferredArchiveRecoveryEvent,deferredArchiveClient]=await Promise.all([
      CustomerWalletMutation.findOne({createdBy:ownerId,operationId:deferredArchiveOperationId}).lean(),
      CustomerWalletMutation.findOne({createdBy:ownerId,operationId:deferredArchiveRecoveryOperationId}).lean(),
      Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean()
    ]);
    assert.equal(deferredArchiveEvent.status,"applied");
    assert.equal(deferredArchiveRecoveryEvent.status,"applied");
    assert.equal(round2(deferredArchiveClient.creditBalance),100,
      "The follow-up reversal must restore the wallet while retaining the previously deferred ledger event.");

    // A wallet write may commit while its acknowledgement is lost. The
    // operation marker must let the route verify the debit and compensate it
    // without leaving an invoice allocation behind.
    const walletAckRequestId="wallet-marker-ack-"+suffix;
    const originalClientUpdateForWalletAck=Client.findOneAndUpdate;
    let walletWriteAcknowledgementLost=false;
    Client.findOneAndUpdate=function(filter,update,options){
      if(
        !walletWriteAcknowledgementLost
        &&String(filter?._id||"")===String(walletApplicationClientId)
        &&update?.$push?.creditBalanceMutationHistory?.$each?.[0]?.requestId===walletAckRequestId
      ){
        walletWriteAcknowledgementLost=true;
        return originalClientUpdateForWalletAck.apply(this,arguments).then(()=>{
          const ackError=new Error("Injected customer wallet write acknowledgement loss.");
          ackError.status=409;
          throw ackError;
        });
      }
      return originalClientUpdateForWalletAck.apply(this,arguments);
    };
    let walletWriteAckResponse;
    try{
      walletWriteAckResponse=await withStandaloneFallback(()=>request(
        "/order/orders/"+walletApplicationInvoiceId+"/customer-credit",
        {method:"POST",body:{action:"apply",amount:10,reason:"Verify wallet acknowledgement recovery",requestId:walletAckRequestId}}
      ));
    }finally{
      Client.findOneAndUpdate=originalClientUpdateForWalletAck;
    }
    assert.equal(walletWriteAcknowledgementLost,true,"The customer wallet update must commit before its acknowledgement is lost.");
    assert.equal(walletWriteAckResponse.response.status,409,JSON.stringify(walletWriteAckResponse.payload));
    const [walletAfterLostAcknowledgement,invoiceAfterLostWalletAcknowledgement]=await Promise.all([
      Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:walletApplicationInvoiceId,createdBy:ownerId}).lean()
    ]);
    assert.equal(round2(walletAfterLostAcknowledgement.creditBalance),100,
      "A committed but unacknowledged wallet debit must be compensated.");
    assert.equal(round2(walletAfterLostAcknowledgement.creditBalanceApplied),0);
    assert.equal(round2(invoiceAfterLostWalletAcknowledgement.customerCreditAppliedAmount),0);
    assert.equal(invoiceAfterLostWalletAcknowledgement.customerCreditHistory.length,0);
    const failedWalletTimeline=await request("/clients/"+walletApplicationClientId+"/activities?limit=500");
    assert.equal(failedWalletTimeline.response.status,200,JSON.stringify(failedWalletTimeline.payload));
    const failedWalletTimelineRows=failedWalletTimeline.payload.activities.filter(activity=>
      activity.source==="customer_wallet"
      && activity.relatedOrderId===walletApplicationInvoiceId
      && activity.description.includes("Verify wallet acknowledgement recovery")
      && ["customer_wallet_mutation_reduced","customer_wallet_mutation_compensated"].includes(activity.type)
    );
    assert.deepEqual(failedWalletTimelineRows.map(activity=>activity.type),[
      "customer_wallet_mutation_compensated",
      "customer_wallet_mutation_reduced"
    ],"A failed invoice-wallet allocation must remain visible in customer activity even when its invoice-side event was never written.");
    assert.deepEqual(failedWalletTimelineRows.map(activity=>round2(activity.amount)),[10,10]);
    assert.ok(walletAfterLostAcknowledgement.creditBalanceMutationHistory.some(event=>
      event.requestId===walletAckRequestId&&event.action==="apply"
    ),"Keep the original wallet operation marker for auditability.");
    assert.ok(walletAfterLostAcknowledgement.creditBalanceMutationHistory.some(event=>
      event.action==="compensate"&&event.compensatesOperationId
    ),"Record the compensating wallet operation explicitly.");
    const mismatchedWalletAmountRetry=await request(
      "/order/orders/"+walletApplicationInvoiceId+"/customer-credit",
      {method:"POST",body:{
        action:"apply",amount:9,reason:"Verify wallet acknowledgement recovery",requestId:walletAckRequestId
      }}
    );
    assert.equal(mismatchedWalletAmountRetry.response.status,409,JSON.stringify(mismatchedWalletAmountRetry.payload));
    assert.match(mismatchedWalletAmountRetry.payload.message,/different invoice operation/i);
    const mismatchedWalletReasonRetry=await request(
      "/order/orders/"+walletApplicationInvoiceId+"/customer-credit",
      {method:"POST",body:{
        action:"apply",amount:10,reason:"Reuse this key for a different reason",requestId:walletAckRequestId
      }}
    );
    assert.equal(mismatchedWalletReasonRetry.response.status,409,JSON.stringify(mismatchedWalletReasonRetry.payload));
    const walletAfterMismatchedRetries=await Client.findOne({
      _id:walletApplicationClientId,createdBy:ownerId
    }).lean();
    assert.equal(round2(walletAfterMismatchedRetries.creditBalance),100,
      "A compensated request ID must not be reused with a different amount or reason.");
    assert.equal(round2(walletAfterMismatchedRetries.creditBalanceApplied),0);
    const walletBeforeCrossCustomerRequestReuse=await Client.findOne({
      _id:clientId,createdBy:ownerId
    }).lean();
    await assert.rejects(() => applyCustomerCreditChange({
      clientId,
      userId: ownerId,
      amount: 10,
      mutationEvent: {
        operationId: new mongoose.Types.ObjectId().toString(),
        requestId: walletAckRequestId,
        invoiceId: walletApplicationInvoiceId,
        action: "apply",
        amount: 10,
        walletDelta: 10,
        appliedDelta: 0,
        reason: "Verify wallet acknowledgement recovery",
        actor: ownerId,
        effectiveAt: new Date()
      }
    }), error => error.status === 409 && /different invoice operation/i.test(error.message));
    const walletAfterCrossCustomerRequestReuse=await Client.findOne({
      _id:clientId,createdBy:ownerId
    }).lean();
    assert.equal(round2(walletAfterCrossCustomerRequestReuse.creditBalance),round2(walletBeforeCrossCustomerRequestReuse.creditBalance),
      "A wallet request ID must not move a different customer's opening balance.");

    const retrySameWalletRequest=await request(
      "/order/orders/"+walletApplicationInvoiceId+"/customer-credit",
      {method:"POST",body:{
        action:"apply",amount:10,reason:"Verify wallet acknowledgement recovery",requestId:walletAckRequestId
      }}
    );
    assert.equal(retrySameWalletRequest.response.status,200,JSON.stringify(retrySameWalletRequest.payload));
    assert.equal(round2(retrySameWalletRequest.payload.customerCreditAppliedAmount),10);
    assert.equal(round2(retrySameWalletRequest.payload.customerCreditBalance),90,
      "The same request ID must be reusable after its earlier attempt was fully compensated.");
    const reverseWalletAckRetry=await request(
      "/order/orders/"+walletApplicationInvoiceId+"/customer-credit",
      {method:"POST",body:{
        action:"reverse",amount:10,reason:"Restore the wallet acknowledgement test balance",
        requestId:"wallet-marker-ack-reverse-"+suffix
      }}
    );
    assert.equal(reverseWalletAckRetry.response.status,200,JSON.stringify(reverseWalletAckRetry.payload));
    assert.equal(round2(reverseWalletAckRetry.payload.customerCreditAppliedAmount),0);
    assert.equal(round2(reverseWalletAckRetry.payload.customerCreditBalance),100);

    // Verify the standalone deployment compensation path. The first write
    // deducts wallet credit, then the invoice compare-and-set is forced to
    // fail. It must not add a new invoice audit row or change the existing
    // wallet apply/reversal history from the acknowledgement tests above.
    const invoiceHistoryBeforeCompensation=(await Order.findOne({
      _id:walletApplicationInvoiceId,createdBy:ownerId
    }).select("customerCreditHistory").lean()).customerCreditHistory.length;
    const originalOrderFindOneAndUpdate=Order.findOneAndUpdate;
    let failWalletInvoiceWrite=true;
    Order.findOneAndUpdate=function(filter,update,options){
      if(
        failWalletInvoiceWrite
        && String(filter?._id||"")===String(walletApplicationInvoiceId)
        && update?.$push?.customerCreditHistory
      ){
        failWalletInvoiceWrite=false;
        return Promise.resolve(null);
      }
      return originalOrderFindOneAndUpdate.call(this,filter,update,options);
    };
    let compensatedWalletApplication;
    try{
      compensatedWalletApplication=await withStandaloneFallback(()=>request(
        "/order/orders/"+walletApplicationInvoiceId+"/customer-credit",
        {method:"POST",body:{action:"apply",amount:10,reason:"Verify standalone compensation"}}
      ));
    }finally{
      Order.findOneAndUpdate=originalOrderFindOneAndUpdate;
    }
    assert.equal(compensatedWalletApplication.response.status,409,JSON.stringify(compensatedWalletApplication.payload));
    const [walletAfterCompensation,invoiceAfterCompensation]=await Promise.all([
      Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:walletApplicationInvoiceId,createdBy:ownerId}).lean()
    ]);
    assert.equal(round2(walletAfterCompensation.creditBalance),100);
    assert.equal(round2(walletAfterCompensation.creditBalanceApplied),0);
    assert.equal(round2(invoiceAfterCompensation.customerCreditAppliedAmount),0);
    assert.equal(
      invoiceAfterCompensation.customerCreditHistory.length,
      invoiceHistoryBeforeCompensation,
      "Failed wallet compensation must not append a new invoice event."
    );

    // If the invoice allocation commits but its acknowledgement is lost, the
    // invoice operation marker must prevent the route from refunding the wallet.
    const invoiceAckRequestId="wallet-invoice-ack-"+suffix;
    const originalOrderUpdateForWalletInvoiceAck=Order.findOneAndUpdate;
    let invoiceWriteAcknowledgementLost=false;
    Order.findOneAndUpdate=function(filter,update,options){
      if(
        !invoiceWriteAcknowledgementLost
        &&String(filter?._id||"")===String(walletApplicationInvoiceId)
        &&update?.$push?.customerCreditHistory?.operationId
      ){
        invoiceWriteAcknowledgementLost=true;
        return originalOrderUpdateForWalletInvoiceAck.apply(this,arguments).then(()=>{
          const ackError=new Error("Injected invoice wallet allocation acknowledgement loss.");
          ackError.status=409;
          throw ackError;
        });
      }
      return originalOrderUpdateForWalletInvoiceAck.apply(this,arguments);
    };
    let invoiceWriteAckResponse;
    try{
      invoiceWriteAckResponse=await withStandaloneFallback(()=>request(
        "/order/orders/"+walletApplicationInvoiceId+"/customer-credit",
        {method:"POST",body:{action:"apply",amount:10,reason:"Verify invoice acknowledgement recovery",requestId:invoiceAckRequestId}}
      ));
    }finally{
      Order.findOneAndUpdate=originalOrderUpdateForWalletInvoiceAck;
    }
    assert.equal(invoiceWriteAcknowledgementLost,true,"The invoice wallet allocation must commit before its acknowledgement is lost.");
    assert.equal(invoiceWriteAckResponse.response.status,200,JSON.stringify(invoiceWriteAckResponse.payload));
    assert.equal(invoiceWriteAckResponse.payload.idempotentReplay,true);
    assert.equal(round2(invoiceWriteAckResponse.payload.order.customerCreditAppliedAmount),10);
    assert.equal(round2(invoiceWriteAckResponse.payload.customerCreditBalance),90);
    const invoiceAfterLostInvoiceAcknowledgement=await Order.findOne({
      _id:walletApplicationInvoiceId,createdBy:ownerId
    }).lean();
    assert.equal(
      invoiceAfterLostInvoiceAcknowledgement.customerCreditHistory.filter(event=>event.requestId===invoiceAckRequestId).length,
      1,
      "An ambiguous acknowledgement must not duplicate the invoice wallet history."
    );
    const reverseInvoiceAckTest=await request(
      "/order/orders/"+walletApplicationInvoiceId+"/customer-credit",
      {method:"POST",body:{
        action:"reverse",amount:10,reason:"Restore the wallet test balance",
        requestId:"wallet-invoice-ack-reverse-"+suffix
      }}
    );
    assert.equal(reverseInvoiceAckTest.response.status,200,JSON.stringify(reverseInvoiceAckTest.payload));
    assert.equal(round2(reverseInvoiceAckTest.payload.customerCreditAppliedAmount),0);
    assert.equal(round2(reverseInvoiceAckTest.payload.customerCreditBalance),100);

    const blockedRecoveryRequestId="wallet-recovery-"+suffix;
    const walletHistoryBeforeBlockedRecovery=(await Order.findOne({
      _id:walletApplicationInvoiceId,createdBy:ownerId
    }).select("customerCreditHistory").lean()).customerCreditHistory.length;
    await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"customer-wallet-application",
      requestId:blockedRecoveryRequestId,
      summary:"Simulated incomplete compensation must not be replayed.",
      invoiceIds:[walletApplicationInvoiceId],
      clientIds:[walletApplicationClientId],
      recoveryFailures:[{
        step:"restore-customer-wallet-balance",
        entityType:"client",
        entityId:String(walletApplicationClientId),
        message:"Simulated recovery failure."
      }]
    });
    const blockedRecoveryReplay=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",
      body:{action:"apply",amount:5,reason:"Retry incomplete operation",requestId:blockedRecoveryRequestId}
    });
    assert.equal(blockedRecoveryReplay.response.status,409,JSON.stringify(blockedRecoveryReplay.payload));
    assert.match(blockedRecoveryReplay.payload.message,/financial recovery item/i);
    const [walletAfterBlockedRecovery,invoiceAfterBlockedRecovery]=await Promise.all([
      Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:walletApplicationInvoiceId,createdBy:ownerId}).lean()
    ]);
    assert.equal(round2(walletAfterBlockedRecovery.creditBalance),100);
    assert.equal(round2(walletAfterBlockedRecovery.creditBalanceApplied),0);
    assert.equal(round2(invoiceAfterBlockedRecovery.customerCreditAppliedAmount),0);
    assert.equal(
      invoiceAfterBlockedRecovery.customerCreditHistory.length,
      walletHistoryBeforeBlockedRecovery,
      "A blocked replay must not append another invoice wallet event."
    );

    const walletApplyRequestId="wallet-apply-"+suffix;
    const applyWalletCredit=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",
      body:{action:"apply",amount:60,reason:"Use customer advance credit",requestId:walletApplyRequestId}
    });
    assert.equal(applyWalletCredit.response.status,200,JSON.stringify(applyWalletCredit.payload));
    assert.equal(round2(applyWalletCredit.payload.order.customerCreditAppliedAmount),60);
    assert.equal(round2(applyWalletCredit.payload.order.dueAmount),40);
    assert.equal(round2(applyWalletCredit.payload.customerCreditBalance),40);

    const secondWalletInvoiceResponse=await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:walletApplicationClientId,
        orderDate:"2026-10-15T09:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Second wallet invoice",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(secondWalletInvoiceResponse.response.status,201,JSON.stringify(secondWalletInvoiceResponse.payload));
    const secondWalletInvoiceId=secondWalletInvoiceResponse.payload.order._id;
    const crossInvoiceWalletReplay=await request("/order/orders/"+secondWalletInvoiceId+"/customer-credit",{
      method:"POST",
      body:{action:"apply",amount:60,reason:"Use customer advance credit",requestId:walletApplyRequestId}
    });
    assert.equal(crossInvoiceWalletReplay.response.status,409,JSON.stringify(crossInvoiceWalletReplay.payload));
    assert.match(crossInvoiceWalletReplay.payload.message,/another invoice/i);
    const blockedCrossInvoiceRecoveryReplay=await request("/order/orders/"+secondWalletInvoiceId+"/customer-credit",{
      method:"POST",
      body:{action:"apply",amount:5,reason:"Retry unresolved recovery",requestId:blockedRecoveryRequestId}
    });
    assert.equal(blockedCrossInvoiceRecoveryReplay.response.status,409,JSON.stringify(blockedCrossInvoiceRecoveryReplay.payload));
    assert.match(blockedCrossInvoiceRecoveryReplay.payload.message,/financial recovery item/i);
    const [walletAfterCrossInvoiceReplay,secondInvoiceAfterReplay]=await Promise.all([
      Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:secondWalletInvoiceId,createdBy:ownerId}).lean()
    ]);
    assert.equal(round2(walletAfterCrossInvoiceReplay.creditBalance),40);
    assert.equal(round2(walletAfterCrossInvoiceReplay.creditBalanceApplied),60);
    assert.equal(round2(secondInvoiceAfterReplay.customerCreditAppliedAmount),0);
    assert.equal(secondInvoiceAfterReplay.customerCreditHistory.length,0);

    const otherWalletCustomerResponse=await request("/clients",{
      method:"POST",
      body:{name:"Different wallet owner "+suffix,companyName:"Different wallet owner business "+suffix,phone:"9999999994"}
    });
    assert.equal(otherWalletCustomerResponse.response.status,201,JSON.stringify(otherWalletCustomerResponse.payload));
    const otherWalletCustomerId=otherWalletCustomerResponse.payload._id;
    const blockedWalletInvoiceTransfer=await request("/order/orders/"+walletApplicationInvoiceId+"/update",{
      method:"PUT",
      body:{clientId:otherWalletCustomerId}
    });
    assert.equal(blockedWalletInvoiceTransfer.response.status,409,JSON.stringify(blockedWalletInvoiceTransfer.payload));
    assert.match(blockedWalletInvoiceTransfer.payload.message,/before changing its customer/i);
    const invoiceAfterBlockedWalletTransfer=await Order.findOne({_id:walletApplicationInvoiceId,createdBy:ownerId}).lean();
    assert.equal(String(invoiceAfterBlockedWalletTransfer.clientId),String(walletApplicationClientId));
    assert.equal(round2(invoiceAfterBlockedWalletTransfer.customerCreditAppliedAmount),60);

    const duplicateWalletApply=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",
      body:{action:"apply",amount:60,reason:"Use customer advance credit",requestId:walletApplyRequestId}
    });
    assert.equal(duplicateWalletApply.response.status,200,JSON.stringify(duplicateWalletApply.payload));
    assert.equal(duplicateWalletApply.payload.idempotentReplay,true);
    assert.equal(round2(duplicateWalletApply.payload.order.customerCreditAppliedAmount),60);
    assert.equal(round2(duplicateWalletApply.payload.customerCreditBalance),40);

    const conflictingWalletReplay=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",
      body:{action:"reverse",amount:10,reason:"Reuse key for another operation",requestId:walletApplyRequestId}
    });
    assert.equal(conflictingWalletReplay.response.status,409,JSON.stringify(conflictingWalletReplay.payload));
    const invoiceAfterWalletReplay=await Order.findOne({_id:walletApplicationInvoiceId,createdBy:ownerId}).lean();
    assert.equal(invoiceAfterWalletReplay.customerCreditHistory.filter(event=>event.requestId===walletApplyRequestId).length,1);
    assert.equal(round2(invoiceAfterWalletReplay.customerCreditAppliedAmount),60);

    const excessiveWalletApply=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",
      body:{action:"apply",amount:50,reason:"Must exceed remaining due"}
    });
    assert.equal(excessiveWalletApply.response.status,400);
    let [walletClientAfterApply,walletInvoiceAfterApply]=await Promise.all([
      Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:walletApplicationInvoiceId,createdBy:ownerId}).lean()
    ]);
    assert.equal(round2(walletClientAfterApply.creditBalance),40);
    assert.equal(round2(walletClientAfterApply.creditBalanceApplied),60);
    assert.equal(round2(walletInvoiceAfterApply.customerCreditAppliedAmount),60);
    assert.equal(round2(walletInvoiceAfterApply.dueAmount),40);

    // A normal customer summary refresh must preserve the already allocated ₹60.
    await syncClientData(walletApplicationClientId,String(ownerId));
    walletClientAfterApply=await Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean();
    assert.equal(round2(walletClientAfterApply.creditBalance),40);
    assert.equal(round2(walletClientAfterApply.creditBalanceApplied),60);

    const walletInvoiceLedger=await request("/order/orders/"+walletApplicationInvoiceId+"/ledger");
    assert.equal(walletInvoiceLedger.response.status,200,JSON.stringify(walletInvoiceLedger.payload));
    assert.equal(round2(walletInvoiceLedger.payload.ledger.summary.customerCreditAppliedAmount),60);
    assert.equal(round2(walletInvoiceLedger.payload.ledger.summary.ledgerBalance),40);
    assert.equal(walletInvoiceLedger.payload.ledger.summary.reconcilesWithSavedDue,true);
    assert.equal(walletInvoiceLedger.payload.ledger.transactions.some(row=>
      row.type==="Customer credit application"&&round2(row.credit)===60
    ),true);

    const walletCustomerStatement=await request("/clients/"+walletApplicationClientId+"/statement?from=2026-10-01&to="+new Date().toISOString().slice(0,10));
    assert.equal(walletCustomerStatement.response.status,200,JSON.stringify(walletCustomerStatement.payload));
    // The second invoice adds its own ₹100 outstanding balance to the customer statement.
    assert.equal(round2(walletCustomerStatement.payload.statement.receivables.closingBalance),140);
    assert.equal(walletCustomerStatement.payload.statement.receivables.reconcilesWithCustomerSummary,true);
    assert.equal(round2(walletCustomerStatement.payload.statement.customerCredit.currentBalance),40);
    assert.equal(round2(walletCustomerStatement.payload.statement.customerCredit.closingBalance),40);
    assert.deepEqual(
      walletCustomerStatement.payload.statement.customerCredit.transactions.map(row=>row.balanceAfter),
      [100,90,100,90,100,40],
      "The statement must retain both acknowledgement-recovery reversals and the later invoice allocation."
    );
    assert.equal(walletCustomerStatement.payload.statement.customerCredit.transactions.some(row=>
      row.type==="Customer credit applied to invoice"&&round2(row.debit)===60
    ),true);

    const blockedWalletInvoiceCancellation=await request("/order/orders/"+walletApplicationInvoiceId+"/upd",{
      method:"PATCH",body:{status:"Cancelled"}
    });
    assert.equal(blockedWalletInvoiceCancellation.response.status,409,JSON.stringify(blockedWalletInvoiceCancellation.payload));
    assert.match(blockedWalletInvoiceCancellation.payload.message,/reverse the customer wallet credit/i);

    const reversePartialWalletCredit=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",body:{action:"reverse",amount:20,reason:"Return unused advance credit"}
    });
    assert.equal(reversePartialWalletCredit.response.status,200,JSON.stringify(reversePartialWalletCredit.payload));
    assert.equal(round2(reversePartialWalletCredit.payload.order.customerCreditAppliedAmount),40);
    assert.equal(round2(reversePartialWalletCredit.payload.order.dueAmount),60);
    assert.equal(round2(reversePartialWalletCredit.payload.customerCreditBalance),60);

    const reverseRemainingWalletCredit=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",body:{action:"reverse",amount:40,reason:"Return remaining advance credit"}
    });
    assert.equal(reverseRemainingWalletCredit.response.status,200,JSON.stringify(reverseRemainingWalletCredit.payload));
    assert.equal(round2(reverseRemainingWalletCredit.payload.order.customerCreditAppliedAmount),0);
    assert.equal(round2(reverseRemainingWalletCredit.payload.order.dueAmount),100);
    assert.equal(round2(reverseRemainingWalletCredit.payload.customerCreditBalance),100);

    const returnedWalletInvoiceTransfer=await request("/order/orders/"+walletApplicationInvoiceId+"/update",{
      method:"PUT",
      body:{clientId:otherWalletCustomerId}
    });
    assert.equal(returnedWalletInvoiceTransfer.response.status,200,JSON.stringify(returnedWalletInvoiceTransfer.payload));
    assert.equal(String(returnedWalletInvoiceTransfer.payload.order.clientId),String(otherWalletCustomerId));

    const replayWalletApplyAfterTransfer=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",
      body:{action:"apply",amount:60,reason:"Use customer advance credit",requestId:walletApplyRequestId}
    });
    assert.equal(replayWalletApplyAfterTransfer.response.status,200,JSON.stringify(replayWalletApplyAfterTransfer.payload));
    assert.equal(replayWalletApplyAfterTransfer.payload.idempotentReplay,true);
    assert.equal(round2(replayWalletApplyAfterTransfer.payload.customerCreditBalance),100,
      "A replay must report the wallet balance belonging to the customer who originally funded the allocation.");

    const reverseExcessWalletCredit=await request("/order/orders/"+walletApplicationInvoiceId+"/customer-credit",{
      method:"POST",body:{action:"reverse",amount:1,reason:"Must exceed applied credit"}
    });
    assert.equal(reverseExcessWalletCredit.response.status,400);
    const cancelledWalletInvoice=await request("/order/orders/"+walletApplicationInvoiceId+"/upd",{
      method:"PATCH",body:{status:"Cancelled"}
    });
    assert.equal(cancelledWalletInvoice.response.status,200,JSON.stringify(cancelledWalletInvoice.payload));

    const finalWalletCustomer=await Client.findOne({_id:walletApplicationClientId,createdBy:ownerId}).lean();
    const finalWalletInvoice=await Order.findOne({_id:walletApplicationInvoiceId,createdBy:ownerId}).lean();
    assert.equal(round2(finalWalletCustomer.creditBalance),100);
    assert.equal(round2(finalWalletCustomer.creditBalanceApplied),0);
    assert.equal(round2(finalWalletInvoice.customerCreditAppliedAmount),0);
    const finalWalletStatement=await request("/clients/"+walletApplicationClientId+"/statement?from=2026-10-01&to="+new Date().toISOString().slice(0,10));
    assert.equal(finalWalletStatement.response.status,200,JSON.stringify(finalWalletStatement.payload));
    // The second invoice remains open after the first invoice is cancelled.
    assert.equal(round2(finalWalletStatement.payload.statement.receivables.closingBalance),100);
    assert.equal(round2(finalWalletStatement.payload.statement.customerCredit.closingBalance),100);
    assert.deepEqual(
      finalWalletStatement.payload.statement.customerCredit.transactions.map(row=>row.balanceAfter),
      [100,90,100,90,100,40,60,100],
      "The final wallet statement must retain all compensated, applied, reversed and cancelled invoice movements."
    );
    const finalWalletActivity=await request("/clients/"+walletApplicationClientId+"/activities?limit=100");
    assert.equal(finalWalletActivity.response.status,200,JSON.stringify(finalWalletActivity.payload));
    const walletActivityRows=finalWalletActivity.payload.activities.filter(item=>
      item.source==="customer_wallet"
      && ["customer_credit_applied","customer_credit_reversed"].includes(item.type)
    );
    assert.equal(walletActivityRows.length,7);
    assert.deepEqual(walletActivityRows.map(item=>item.type),[
      "customer_credit_reversed",
      "customer_credit_reversed",
      "customer_credit_applied",
      "customer_credit_reversed",
      "customer_credit_applied",
      "customer_credit_reversed",
      "customer_credit_applied"
    ]);
    assert.deepEqual(walletActivityRows.map(item=>round2(item.amount)),[40,20,60,10,10,10,10]);
    assert.ok(walletActivityRows.every(item=>item.reference===walletApplicationInvoiceResponse.payload.order.orderNumber));

    // A Credit Note posted after a payment must not rewrite the earlier receipt.
    // A later payment sees the credit; cancellation only affects payments after cancellation.
    const timelineClientResponse = await request("/clients", {
      method: "POST",
      body: {
        name: "Credit Timeline Customer " + suffix,
        companyName: "Credit Timeline Business " + suffix,
        phone: "9999999996"
      }
    });
    assert.equal(timelineClientResponse.response.status, 201, JSON.stringify(timelineClientResponse.payload));
    const timelineClientId = timelineClientResponse.payload._id;

    const timelineInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: timelineClientId,
        orderDate: "2026-10-14T09:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{
          orderName: "Credit timeline item",
          qtyUnit: "PCS",
          quantity: 1,
          unitPrice: 100
        }]
      }
    });
    assert.equal(timelineInvoiceResponse.response.status, 201, JSON.stringify(timelineInvoiceResponse.payload));
    const timelineInvoiceId = timelineInvoiceResponse.payload.order._id;

    const timelinePaymentOne = await request("/order/orders/" + timelineInvoiceId + "/pay", {
      method: "POST",
      body: {
        amount: 60,
        method: "UPI",
        amountReference: "ITTL1-" + suffix,
        paymentDate: "2026-10-15T09:00:00.000Z"
      }
    });
    assert.equal(timelinePaymentOne.response.status, 200, JSON.stringify(timelinePaymentOne.payload));
    const timelinePaymentOneId = timelinePaymentOne.payload.order.payments[0]._id;

    const timelineCreditNoteResponse = await request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber: "TL" + suffix,
        creditNoteDate: "2026-10-16T09:00:00.000Z",
        reason: "Post Sale Discount",
        creditMode: "AMOUNT",
        originalOrderId: timelineInvoiceId,
        manualCredit: { taxableAmount: 20, taxRate: 0 },
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 20,
          refundAmount: 0,
          customerCreditAmount: 0
        }
      }
    });
    assert.equal(timelineCreditNoteResponse.response.status, 201, JSON.stringify(timelineCreditNoteResponse.payload));
    const timelineCreditNoteId = timelineCreditNoteResponse.payload.creditNote._id;
    assert.equal(round2(timelineCreditNoteResponse.payload.creditNote.originalOrderId.dueAmount), 20);

    const timelineReceiptOne = await request(
      "/order/" + timelineInvoiceId + "/payments/" + timelinePaymentOneId + "/invoice"
    );
    assert.equal(timelineReceiptOne.response.status, 200);
    assert.ok(timelineReceiptOne.payload.includes("100.00"), "The earlier receipt must show the full due before the payment.");
    assert.ok(timelineReceiptOne.payload.includes("40.00"), "The later Credit Note must not reduce the earlier receipt balance.");
    assert.equal(timelineReceiptOne.payload.includes("estimates"), false, "New Credit Notes must have reliable settlement history.");

    const timelinePaymentTwo = await request("/order/orders/" + timelineInvoiceId + "/pay", {
      method: "POST",
      body: {
        amount: 10,
        method: "UPI",
        amountReference: "ITTL2-" + suffix,
        paymentDate: "2026-10-17T09:00:00.000Z"
      }
    });
    assert.equal(timelinePaymentTwo.response.status, 200, JSON.stringify(timelinePaymentTwo.payload));
    const timelinePaymentTwoId = timelinePaymentTwo.payload.order.payments[1]._id;

    const timelineReceiptTwo = await request(
      "/order/" + timelineInvoiceId + "/payments/" + timelinePaymentTwoId + "/invoice"
    );
    assert.equal(timelineReceiptTwo.response.status, 200);
    assert.ok(timelineReceiptTwo.payload.includes("20.00"), "The later receipt must include the earlier Credit Note adjustment.");
    assert.ok(timelineReceiptTwo.payload.includes("10.00"), "The later receipt must show the correct remaining due.");

    const editedTimelineCreditNote = await request("/credit-notes/" + timelineCreditNoteId, {
      method: "PUT",
      body: {
        creditNoteNumber: "TL" + suffix,
        creditNoteDate: "2026-10-16T09:00:00.000Z",
        reason: "Post Sale Discount",
        creditMode: "AMOUNT",
        manualCredit: { taxableAmount: 20, taxRate: 0 },
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 10,
          refundAmount: 10,
          refundMethod: "Cash",
          customerCreditAmount: 0
        }
      }
    });
    assert.equal(editedTimelineCreditNote.response.status, 200, JSON.stringify(editedTimelineCreditNote.payload));
    const editedTimelineHistory = editedTimelineCreditNote.payload.creditNote.settlementHistory;
    assert.equal(editedTimelineHistory.length, 2, "Editing a posted Credit Note must append a dated settlement snapshot.");
    assert.equal(editedTimelineHistory[0].eventType, "posted");
    assert.equal(editedTimelineHistory[1].eventType, "edited");

    const timelineReceiptTwoAfterEdit = await request(
      "/order/" + timelineInvoiceId + "/payments/" + timelinePaymentTwoId + "/invoice"
    );
    assert.equal(timelineReceiptTwoAfterEdit.response.status, 200);
    assert.ok(timelineReceiptTwoAfterEdit.payload.includes("20.00"), "Editing a Credit Note later must preserve its earlier applied amount on an existing receipt.");
    assert.ok(timelineReceiptTwoAfterEdit.payload.includes("10.00"));

    const timelineCreditNoteCancellation = await request("/credit-notes/" + timelineCreditNoteId + "/cancel", {
      method: "POST",
      body: { reason: "Timeline cancellation test" }
    });
    assert.equal(timelineCreditNoteCancellation.response.status, 200, JSON.stringify(timelineCreditNoteCancellation.payload));

    const timelineReceiptTwoAfterCancellation = await request(
      "/order/" + timelineInvoiceId + "/payments/" + timelinePaymentTwoId + "/invoice"
    );
    assert.equal(timelineReceiptTwoAfterCancellation.response.status, 200);
    assert.ok(timelineReceiptTwoAfterCancellation.payload.includes("20.00"), "A cancellation after payment must not rewrite that earlier receipt.");
    assert.ok(timelineReceiptTwoAfterCancellation.payload.includes("10.00"));

    const timelinePaymentThree = await request("/order/orders/" + timelineInvoiceId + "/pay", {
      method: "POST",
      body: {
        amount: 10,
        method: "UPI",
        amountReference: "ITTL3-" + suffix,
        paymentDate: new Date().toISOString()
      }
    });
    assert.equal(timelinePaymentThree.response.status, 200, JSON.stringify(timelinePaymentThree.payload));
    const timelinePaymentThreeId = timelinePaymentThree.payload.order.payments[2]._id;

    const timelineReceiptThree = await request(
      "/order/" + timelineInvoiceId + "/payments/" + timelinePaymentThreeId + "/invoice"
    );
    assert.equal(timelineReceiptThree.response.status, 200);
    assert.ok(timelineReceiptThree.payload.includes("30.00"), "A payment after cancellation must use the restored invoice due.");
    assert.ok(timelineReceiptThree.payload.includes("20.00"), "The post-cancellation receipt must show the remaining due.");

    const timelineTransactions = await request("/clients/" + timelineClientId + "/transactions");
    assert.equal(timelineTransactions.response.status, 200);

    const cancelledTimelineNote = timelineTransactions.payload.find(transaction =>
      transaction.type === "Credit Note" && String(transaction.creditNoteId) === String(timelineCreditNoteId)
    );
    assert.ok(cancelledTimelineNote, "The customer feed must retain the cancelled Credit Note.");
    assert.equal(cancelledTimelineNote.status, "Cancelled");
    assert.equal(round2(cancelledTimelineNote.adjustmentAmount), 10);
    assert.equal(round2(cancelledTimelineNote.refundAmount), 10);
    assert.ok(cancelledTimelineNote.cancelledAt, "The customer feed must show the cancellation date.");
    assert.equal(cancelledTimelineNote.settlementHistory.length, 3);
    assert.equal(cancelledTimelineNote.settlementHistory[1].eventType, "edited");
    assert.equal(cancelledTimelineNote.settlementHistory[2].eventType, "cancelled");

    const timelineStatement = await request("/clients/" + timelineClientId + "/statement?from=2026-10-14&to="+statementEndDate);
    assert.equal(timelineStatement.response.status, 200, JSON.stringify(timelineStatement.payload));
    assert.equal(timelineStatement.payload.statement.receivables.openingBalance, 0);
    assert.equal(timelineStatement.payload.statement.receivables.totalDebits, 120);
    assert.equal(timelineStatement.payload.statement.receivables.totalCredits, 100);
    assert.equal(timelineStatement.payload.statement.receivables.closingBalance, 20);
    assert.equal(timelineStatement.payload.statement.receivables.currentOutstanding, 20);
    assert.equal(timelineStatement.payload.statement.receivables.reconcilesWithCustomerSummary, true);
    assert.equal(timelineStatement.payload.statement.customerCredit.currentBalance, 0);
    assert.equal(timelineStatement.payload.statement.refunds.recorded, 10,
      "The statement must retain the Credit Note refund amount introduced by the later settlement edit.");
    assert.equal(timelineStatement.payload.statement.refunds.reversals, 10,
      "Cancelling the Credit Note must reverse its recorded refund in the separate refund ledger.");
    assert.equal(timelineStatement.payload.statement.refunds.closingBalance, 0);
    assert.equal(timelineStatement.payload.statement.refunds.currentNetRecorded, 0);
    assert.deepEqual(
      timelineStatement.payload.statement.refunds.transactions.map(row=>row.balanceAfter),
      [10,0]
    );
    assert.deepEqual(
      timelineStatement.payload.statement.refunds.transactions.map(row=>row.refundMethod),
      ["Cash","Cash"]
    );

    // Deleting an earlier payment later must not rewrite the receipt already
    // issued for the next payment. The ledger retains the deleted payment and
    // records its reversal at the deletion date.
    const deleteEarlierTimelinePayment = await request(
      "/order/orders/" + timelineInvoiceId + "/payments/" + timelinePaymentOneId,
      {method:"DELETE"}
    );
    assert.equal(deleteEarlierTimelinePayment.response.status,200,JSON.stringify(deleteEarlierTimelinePayment.payload));
    const timelineReceiptTwoAfterEarlierPaymentDeletion = await request(
      "/order/" + timelineInvoiceId + "/payments/" + timelinePaymentTwoId + "/invoice"
    );
    assert.equal(timelineReceiptTwoAfterEarlierPaymentDeletion.response.status,200);
    assert.match(
      timelineReceiptTwoAfterEarlierPaymentDeletion.payload,
      /Previous Due<\/span><strong>₹ 20\.00<\/strong>/,
      "The old receipt must retain the due balance immediately before its payment."
    );
    assert.match(
      timelineReceiptTwoAfterEarlierPaymentDeletion.payload,
      /Balance After Payment<\/span><strong>₹ 10\.00<\/strong>/,
      "The old receipt must retain the balance immediately after its payment."
    );

    const editTimelinePaymentTwo = await request(
      "/order/orders/" + timelineInvoiceId + "/payments/" + timelinePaymentTwoId,
      {
        method:"PUT",
        body:{
          amount:15,
          method:"Cash",
          amountReference:"ITTL2-EDITED-" + suffix,
          paymentDate:"2026-10-18T09:00:00.000Z"
        }
      }
    );
    assert.equal(editTimelinePaymentTwo.response.status,200,JSON.stringify(editTimelinePaymentTwo.payload));
    const timelineReceiptAfterOwnPaymentEdit=await request(
      "/order/" + timelineInvoiceId + "/payments/" + timelinePaymentTwoId + "/invoice"
    );
    assert.equal(timelineReceiptAfterOwnPaymentEdit.response.status,200);
    assert.match(timelineReceiptAfterOwnPaymentEdit.payload,/Total Payment Received<\/div>\s*<div class="amount">₹ 10\.00<\/div>/);
    assert.match(timelineReceiptAfterOwnPaymentEdit.payload,/Previous Due<\/span><strong>₹ 20\.00<\/strong>/);
    assert.match(timelineReceiptAfterOwnPaymentEdit.payload,/Balance After Payment<\/span><strong>₹ 10\.00<\/strong>/);
    assert.match(timelineReceiptAfterOwnPaymentEdit.payload,/Payment Mode<\/span><strong>UPI<\/strong>/);
    assert.ok(timelineReceiptAfterOwnPaymentEdit.payload.includes("ITTL2-" + suffix));
    assert.ok(!timelineReceiptAfterOwnPaymentEdit.payload.includes("ITTL2-EDITED-" + suffix));
    assert.ok(timelineReceiptAfterOwnPaymentEdit.payload.includes("17/10/2026"),
      "Reprinted receipt must retain the original payment date.");

    // A cancelled invoice must remain visible in a statement whose period
    // ended before cancellation, while today's receivables correctly return
    // to zero. This verifies the API selects and replays statusHistory.
    const cancellationStatementClient = await request("/clients", {
      method: "POST",
      body: {
        name: "Historical Cancellation Customer " + suffix,
        companyName: "Historical Cancellation Business " + suffix,
        phone: "9999999995"
      }
    });
    assert.equal(cancellationStatementClient.response.status, 201, JSON.stringify(cancellationStatementClient.payload));
    const cancellationStatementClientId = cancellationStatementClient.payload._id;
    const cancellationStatementInvoice = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: cancellationStatementClientId,
        orderDate: "2026-10-14T09:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{
          orderName: "Historical cancellation item",
          qtyUnit: "PCS",
          quantity: 1,
          unitPrice: 100
        }]
      }
    });
    assert.equal(cancellationStatementInvoice.response.status, 201, JSON.stringify(cancellationStatementInvoice.payload));
    const cancellationStatementInvoiceId = cancellationStatementInvoice.payload.order._id;
    const cancellationStatementPayment = await request(
      "/order/orders/" + cancellationStatementInvoiceId + "/pay",
      {
        method: "POST",
        body: {
          amount: 40,
          method: "UPI",
          amountReference: "ITHISTCANCEL-" + suffix,
          paymentDate: "2026-10-14T10:00:00.000Z"
        }
      }
    );
    assert.equal(cancellationStatementPayment.response.status, 200, JSON.stringify(cancellationStatementPayment.payload));
    assert.equal(round2(cancellationStatementPayment.payload.order.dueAmount), 60);

    const cancellationStatementStatus = await request(
      "/order/orders/" + cancellationStatementInvoiceId + "/upd",
      { method: "PATCH", body: { status: "Cancelled" } }
    );
    assert.equal(cancellationStatementStatus.response.status, 200, JSON.stringify(cancellationStatementStatus.payload));
    assert.ok(cancellationStatementStatus.payload.order.statusHistory.some(entry=>
      entry.status === "Cancelled" && entry.timestamp
    ));

    const beforeCancellationStatement = await request(
      "/clients/" + cancellationStatementClientId + "/statement?from=2026-10-14&to=2026-10-14"
    );
    assert.equal(beforeCancellationStatement.response.status, 200, JSON.stringify(beforeCancellationStatement.payload));
    assert.equal(beforeCancellationStatement.payload.statement.receivables.closingBalance, 60,
      "A statement ending before cancellation must retain the invoice's then-outstanding balance.");
    assert.equal(beforeCancellationStatement.payload.statement.receivables.currentOutstanding, 0,
      "The same response must still report today's zero outstanding balance after cancellation.");
    assert.equal(beforeCancellationStatement.payload.statement.receivables.reconcilesWithCustomerSummary, true);

    const afterCancellationStatement = await request(
      "/clients/" + cancellationStatementClientId + "/statement?from=2026-10-14&to=" + statementEndDate
    );
    assert.equal(afterCancellationStatement.response.status, 200, JSON.stringify(afterCancellationStatement.payload));
    assert.equal(afterCancellationStatement.payload.statement.receivables.closingBalance, 0,
      "A statement including the cancellation must post the remaining balance out of receivables.");
    assert.equal(afterCancellationStatement.payload.statement.receivables.currentOutstanding, 0);
    assert.equal(afterCancellationStatement.payload.statement.receivables.reconcilesWithCustomerSummary, true);

    const reactivatedInvoiceResponse = await request(
      "/order/orders/" + cancellationStatementInvoiceId + "/upd",
      { method: "PATCH", body: { status: "Pending" } }
    );
    assert.equal(reactivatedInvoiceResponse.response.status, 200, JSON.stringify(reactivatedInvoiceResponse.payload));
    assert.equal(round2(reactivatedInvoiceResponse.payload.order.dueAmount), 60,
      "Reactivating an invoice must restore its unpaid amount, not its original gross total.");
    const afterReactivationStatement = await request(
      "/clients/" + cancellationStatementClientId + "/statement?from=2026-10-14&to=" + statementEndDate
    );
    assert.equal(afterReactivationStatement.response.status, 200, JSON.stringify(afterReactivationStatement.payload));
    assert.equal(afterReactivationStatement.payload.statement.receivables.closingBalance, 60);
    assert.equal(afterReactivationStatement.payload.statement.receivables.currentOutstanding, 60);
    assert.equal(afterReactivationStatement.payload.statement.receivables.reconcilesWithCustomerSummary, true);
    assert.equal(afterReactivationStatement.payload.statement.receivables.transactions.at(-1).description,
      "Invoice reactivated; outstanding balance restored");

    // lastPaymentDate must reflect the greatest effective payment date, not
    // the array position or the order in which backdated payments were saved.
    const lastPaymentDateClient = await request("/clients", {
      method:"POST",
      body:{
        name:"Payment Date Customer " + suffix,
        companyName:"Payment Date Business " + suffix,
        phone:"9999999994"
      }
    });
    assert.equal(lastPaymentDateClient.response.status,201,JSON.stringify(lastPaymentDateClient.payload));
    const lastPaymentDateInvoice = await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:lastPaymentDateClient.payload._id,
        orderDate:"2026-10-14T09:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Payment date item",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(lastPaymentDateInvoice.response.status,201,JSON.stringify(lastPaymentDateInvoice.payload));
    const lastPaymentDateInvoiceId=lastPaymentDateInvoice.payload.order._id;
    const newestPaymentDate="2026-10-20T10:00:00.000Z";
    const newestPayment=await request("/order/orders/"+lastPaymentDateInvoiceId+"/pay",{
      method:"POST",
      body:{amount:40,method:"UPI",amountReference:"ITLASTDATE1-"+suffix,paymentDate:newestPaymentDate}
    });
    assert.equal(newestPayment.response.status,200,JSON.stringify(newestPayment.payload));
    const newestPaymentStoredOrder=await Order.findOne({_id:lastPaymentDateInvoiceId,createdBy:ownerId}).lean();
    assert.equal(new Date(newestPaymentStoredOrder.lastPaymentDate).toISOString(),newestPaymentDate);
    assert.equal(newestPaymentStoredOrder.payments.length,1);
    const firstPaymentId=String(newestPaymentStoredOrder.payments[0]._id);
    const backdatedPayment=await request("/order/orders/"+lastPaymentDateInvoiceId+"/pay",{
      method:"POST",
      body:{amount:20,method:"UPI",amountReference:"ITLASTDATE2-"+suffix,paymentDate:"2026-10-10T10:00:00.000Z"}
    });
    assert.equal(backdatedPayment.response.status,200,JSON.stringify(backdatedPayment.payload));
    const backdatedPaymentStoredOrder=await Order.findOne({_id:lastPaymentDateInvoiceId,createdBy:ownerId}).lean();
    assert.equal(backdatedPaymentStoredOrder.payments.length,2);
    const backdatedPaymentId=String(backdatedPaymentStoredOrder.payments[1]._id);
    assert.equal(new Date(backdatedPaymentStoredOrder.lastPaymentDate).toISOString(),newestPaymentDate,
      "Adding an older effective payment must not move the latest payment date backwards.");

    const firstPaymentReceiptAfterBackdatedEntry=await request(
      "/order/"+lastPaymentDateInvoiceId+"/payments/"+firstPaymentId+"/invoice"
    );
    assert.equal(firstPaymentReceiptAfterBackdatedEntry.response.status,200);
    assert.match(firstPaymentReceiptAfterBackdatedEntry.payload,/Previous Due<\/span><strong>₹ 100\.00<\/strong>/,
      "A later-entered backdated payment must not rewrite the first payment's recorded previous due.");
    assert.match(firstPaymentReceiptAfterBackdatedEntry.payload,/Balance After Payment<\/span><strong>₹ 60\.00<\/strong>/,
      "The first payment receipt must retain the balance saved at the time it was received.");

    const movePaymentForward=await request(
      "/order/orders/"+lastPaymentDateInvoiceId+"/payments/"+backdatedPaymentId,
      {method:"PUT",body:{amount:20,method:"UPI",amountReference:"ITLASTDATE2-"+suffix,paymentDate:"2026-10-25T10:00:00.000Z"}}
    );
    assert.equal(movePaymentForward.response.status,200,JSON.stringify(movePaymentForward.payload));
    assert.equal(new Date(movePaymentForward.payload.order.lastPaymentDate).toISOString(),"2026-10-25T10:00:00.000Z",
      "Editing any payment to a newer date must update the invoice latest-payment date.");

    const movePaymentBack=await request(
      "/order/orders/"+lastPaymentDateInvoiceId+"/payments/"+backdatedPaymentId,
      {method:"PUT",body:{amount:20,method:"UPI",amountReference:"ITLASTDATE2-"+suffix,paymentDate:"2026-10-05T10:00:00.000Z"}}
    );
    assert.equal(movePaymentBack.response.status,200,JSON.stringify(movePaymentBack.payload));
    assert.equal(new Date(movePaymentBack.payload.order.lastPaymentDate).toISOString(),newestPaymentDate,
      "Editing the newest payment to an earlier date must fall back to the next latest payment.");

    const deleteNewestDatedPayment=await request(
      "/order/orders/"+lastPaymentDateInvoiceId+"/payments/"+firstPaymentId,
      {method:"DELETE"}
    );
    assert.equal(deleteNewestDatedPayment.response.status,200,JSON.stringify(deleteNewestDatedPayment.payload));
    assert.equal(new Date(deleteNewestDatedPayment.payload.order.lastPaymentDate).toISOString(),"2026-10-05T10:00:00.000Z",
      "Deleting a non-last array entry that had the newest effective date must recalculate the date.");

    const deleteRemainingPayment=await request(
      "/order/orders/"+lastPaymentDateInvoiceId+"/payments/"+backdatedPaymentId,
      {method:"DELETE"}
    );
    assert.equal(deleteRemainingPayment.response.status,200,JSON.stringify(deleteRemainingPayment.payload));
    assert.equal(deleteRemainingPayment.payload.order.lastPaymentDate,null,
      "Deleting the final payment must clear the invoice latest-payment date.");

    const stockProduct = await Product.create({
      productName: `Rollback Product ${suffix}`,
      productCode: `ITROLLBACK-${suffix}`,
      rate: 10,
      quantity: 20,
      createdBy: ownerId
    });
    const stockInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-07T10:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{
          productId: String(stockProduct._id),
          orderName: "Stock rollback item",
          designNumber: "IT-ROLLBACK",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 10
        }]
      }
    });
    assert.equal(stockInvoiceResponse.response.status, 201, JSON.stringify(stockInvoiceResponse.payload));
    const stockInvoiceId = stockInvoiceResponse.payload.order._id;
    const stockSubOrderId = stockInvoiceResponse.payload.order.subOrders[0]._id;
    const stockBeforeFailure = await Product.findOne({ _id: stockProduct._id, createdBy: ownerId }).lean();
    assert.equal(stockBeforeFailure.quantity, 20);

    const duplicateCreditNote = await request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber,
        creditNoteDate: "2026-10-07T12:00:00.000Z",
        reason: "Sales Return",
        creditMode: "ITEM",
        originalOrderId: stockInvoiceId,
        stockAffecting: true,
        items: [{ sourceSubOrderId: stockSubOrderId, quantity: 1 }],
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 0,
          refundAmount: 10,
          refundMethod: "Cash",
          customerCreditAmount: 0
        }
      }
    });
    assert.equal(duplicateCreditNote.response.status, 409, JSON.stringify(duplicateCreditNote.payload));


    // Exercise the standalone compensation branch for a failure after the stock increment.
    const standaloneDuplicateCreditNote = await withStandaloneFallback(() => request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber,
        creditNoteDate: "2026-10-07T13:00:00.000Z",
        reason: "Sales Return",
        creditMode: "ITEM",
        originalOrderId: stockInvoiceId,
        stockAffecting: true,
        items: [{ sourceSubOrderId: stockSubOrderId, quantity: 1 }],
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 0,
          refundAmount: 10,
          refundMethod: "Cash",
          customerCreditAmount: 0
        }
      }
    }));
    assert.equal(standaloneDuplicateCreditNote.response.status, 409, JSON.stringify(standaloneDuplicateCreditNote.payload));

    const [stockAfterFailure, orderAfterFailure, failedNotes, clientAfterFailure] = await Promise.all([
      Product.findOne({ _id: stockProduct._id, createdBy: ownerId }).lean(),
      Order.findOne({ _id: stockInvoiceId, createdBy: ownerId }).lean(),
      CreditNote.find({ originalOrderId: stockInvoiceId, createdBy: ownerId }).lean(),
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean()
    ]);
    assert.equal(stockAfterFailure.quantity, stockBeforeFailure.quantity, "Stock must roll back when the Credit Note is rejected.");
    assert.equal(orderAfterFailure.creditNoteCount || 0, 0);
    assert.equal(round2(orderAfterFailure.creditAppliedAmount || 0), 0);
    assert.equal(round2(orderAfterFailure.dueAmount), 20);
    assert.equal(failedNotes.length, 0, "Failed Credit Note creation must not leave an orphan record.");
    assert.equal(round2(clientAfterFailure.creditBalance), 10, "A failed stock-return Credit Note must not change customer credit.");


    // Inject a late Credit Note edit failure in standalone mode after stock, customer credit,
    // and invoice summary writes have occurred; compensation must restore all persisted state.
    const standalonePostedNumber = `ST${suffix}`;
    const standalonePosted = await request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber: standalonePostedNumber,
        creditNoteDate: "2026-10-07T14:00:00.000Z",
        reason: "Sales Return",
        creditMode: "ITEM",
        originalOrderId: stockInvoiceId,
        stockAffecting: true,
        items: [{ sourceSubOrderId: stockSubOrderId, quantity: 1 }],
        settlement: {
          adjustmentType: "Outstanding",
          adjustmentAmount: 0,
          refundAmount: 0,
          customerCreditAmount: 10
        },
        note: "Original note value"
      }
    });
    assert.equal(standalonePosted.response.status, 201, JSON.stringify(standalonePosted.payload));
    const standalonePostedId = standalonePosted.payload.creditNote._id;

    let editFailureInjected = false;
    const originalCreditNoteFindOneAndUpdate = CreditNote.findOneAndUpdate;
    CreditNote.findOneAndUpdate = function (filter, update, options) {
      if (
        !editFailureInjected &&
        String(filter?._id) === String(standalonePostedId) &&
        update?.$set?.note === "Injected edit failure"
      ) {
        editFailureInjected = true;
        return Promise.resolve(null);
      }
      return originalCreditNoteFindOneAndUpdate.apply(this, arguments);
    };

    let failedCreditNoteEdit;
    try {
      failedCreditNoteEdit = await withStandaloneFallback(() => request(`/credit-notes/${standalonePostedId}`, {
        method: "PUT",
        body: {
          creditNoteNumber: standalonePostedNumber,
          creditNoteDate: "2026-10-07T15:00:00.000Z",
          reason: "Sales Return",
          creditMode: "ITEM",
          stockAffecting: true,
          items: [{ sourceSubOrderId: stockSubOrderId, quantity: 2 }],
          settlement: {
            adjustmentType: "Outstanding",
            adjustmentAmount: 0,
            refundAmount: 0,
            customerCreditAmount: 20
          },
          note: "Injected edit failure"
        }
      }));
    } finally {
      CreditNote.findOneAndUpdate = originalCreditNoteFindOneAndUpdate;
    }

    assert.equal(editFailureInjected, true, "The edit must fail after earlier financial writes.");
    assert.equal(failedCreditNoteEdit.response.status, 409, JSON.stringify(failedCreditNoteEdit.payload));
    let [noteAfterEditFailure, orderAfterEditFailure, productAfterEditFailure, clientAfterEditFailure] = await Promise.all([
      CreditNote.findOne({ _id: standalonePostedId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: stockInvoiceId, createdBy: ownerId }).lean(),
      Product.findOne({ _id: stockProduct._id, createdBy: ownerId }).lean(),
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean()
    ]);
    assert.equal(noteAfterEditFailure.status, "Posted");
    assert.equal(noteAfterEditFailure.note, "Original note value");
    assert.equal(round2(noteAfterEditFailure.totals.grandTotal), 10);
    assert.equal(orderAfterEditFailure.creditNoteCount, 1);
    assert.equal(round2(orderAfterEditFailure.creditAppliedAmount || 0), 0);
    assert.equal(round2(orderAfterEditFailure.dueAmount), 20);
    assert.equal(productAfterEditFailure.quantity, 21);
    assert.equal(round2(clientAfterEditFailure.creditBalance), 20);
    assert.equal(round2(clientAfterEditFailure.creditBalanceAdjustment), 10);
    assert.ok((clientAfterEditFailure.creditBalanceMutationHistory || []).some(event =>
      event.action === "apply" && String(event.creditNoteId) === String(standalonePostedId) && round2(event.amount) === 10
    ), "The failed edit must first record the additional wallet credit.");
    assert.ok((clientAfterEditFailure.creditBalanceMutationHistory || []).some(event =>
      event.action === "compensate"
      && String(event.creditNoteId) === String(standalonePostedId)
      && event.compensatesOperationId
      && round2(event.walletDelta) === -10
    ), "A failed Credit Note edit must be restored through a linked inverse movement.");

    // A Credit Note update may commit before its acknowledgement is lost.
    const originalNoteUpdateForAmbiguousEdit = CreditNote.findOneAndUpdate;
    let ambiguousEditAcknowledgementLost = false;
    CreditNote.findOneAndUpdate = function (filter, update, options) {
      if (
        !ambiguousEditAcknowledgementLost
        && String(filter?._id || "") === String(standalonePostedId)
        && update?.$set?.note === "Lost edit acknowledgement"
      ) {
        ambiguousEditAcknowledgementLost = true;
        return originalNoteUpdateForAmbiguousEdit.apply(this, arguments).then(() => {
          throw new Error("Injected Credit Note edit acknowledgement loss.");
        });
      }
      return originalNoteUpdateForAmbiguousEdit.apply(this, arguments);
    };

    let ambiguousEditResponse;
    try {
      ambiguousEditResponse = await withStandaloneFallback(() => request(`/credit-notes/${standalonePostedId}`, {
        method: "PUT",
        body: {
          creditNoteNumber: standalonePostedNumber,
          creditNoteDate: "2026-10-07T15:30:00.000Z",
          reason: "Sales Return",
          creditMode: "ITEM",
          stockAffecting: true,
          items: [{ sourceSubOrderId: stockSubOrderId, quantity: 1 }],
          settlement: {
            adjustmentType: "Outstanding",
            adjustmentAmount: 0,
            refundAmount: 0,
            customerCreditAmount: 10
          },
          note: "Lost edit acknowledgement"
        }
      }));
    } finally {
      CreditNote.findOneAndUpdate = originalNoteUpdateForAmbiguousEdit;
    }

    assert.equal(ambiguousEditAcknowledgementLost, true, "The Credit Note edit must commit before its acknowledgement is lost.");
    assert.equal(ambiguousEditResponse.response.status, 400, JSON.stringify(ambiguousEditResponse.payload));
    const [noteAfterAmbiguousEdit, orderAfterAmbiguousEdit, productAfterAmbiguousEdit, clientAfterAmbiguousEdit] = await Promise.all([
      CreditNote.findOne({ _id: standalonePostedId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: stockInvoiceId, createdBy: ownerId }).lean(),
      Product.findOne({ _id: stockProduct._id, createdBy: ownerId }).lean(),
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean()
    ]);
    assert.equal(noteAfterAmbiguousEdit.status, "Posted");
    assert.equal(noteAfterAmbiguousEdit.note, "Original note value", "The committed edit must be reversed after its acknowledgement is lost.");
    assert.equal(orderAfterAmbiguousEdit.creditNoteCount, 1);
    assert.equal(round2(orderAfterAmbiguousEdit.creditAppliedAmount || 0), 0);
    assert.equal(round2(orderAfterAmbiguousEdit.dueAmount), 20);
    assert.equal(productAfterAmbiguousEdit.quantity, 21);
    assert.equal(round2(clientAfterAmbiguousEdit.creditBalance), 20);

    // A cancellation invoice update can also commit before its acknowledgement is lost.
    const originalOrderUpdateForCancelAck = Order.findOneAndUpdate;
    let cancelInvoiceAcknowledgementLost = false;
    Order.findOneAndUpdate = function (filter, update, options) {
      if (
        !cancelInvoiceAcknowledgementLost
        && String(filter?._id || "") === String(stockInvoiceId)
        && update?.$set?.creditNoteCount !== undefined
      ) {
        cancelInvoiceAcknowledgementLost = true;
        return originalOrderUpdateForCancelAck.apply(this, arguments).then(() => {
          throw new Error("Injected Credit Note cancellation invoice acknowledgement loss.");
        });
      }
      return originalOrderUpdateForCancelAck.apply(this, arguments);
    };

    let cancelInvoiceAckResponse;
    try {
      cancelInvoiceAckResponse = await withStandaloneFallback(() => request(`/credit-notes/${standalonePostedId}/cancel`, {
        method: "POST",
        body: { reason: "Lost invoice acknowledgement" }
      }));
    } finally {
      Order.findOneAndUpdate = originalOrderUpdateForCancelAck;
    }

    assert.equal(cancelInvoiceAcknowledgementLost, true, "The cancellation invoice update must commit before its acknowledgement is lost.");
    assert.equal(cancelInvoiceAckResponse.response.status, 400, JSON.stringify(cancelInvoiceAckResponse.payload));
    const [noteAfterCancelInvoiceAck, orderAfterCancelInvoiceAck, clientAfterCancelInvoiceAck] = await Promise.all([
      CreditNote.findOne({ _id: standalonePostedId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: stockInvoiceId, createdBy: ownerId }).lean(),
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean()
    ]);
    assert.equal(noteAfterCancelInvoiceAck.status, "Posted");
    assert.equal(orderAfterCancelInvoiceAck.creditNoteCount, 1);
    assert.equal(round2(orderAfterCancelInvoiceAck.creditAppliedAmount || 0), 0);
    assert.equal(round2(orderAfterCancelInvoiceAck.dueAmount), 20);
    assert.equal(round2(clientAfterCancelInvoiceAck.creditBalance), 20);
    assert.ok((clientAfterCancelInvoiceAck.creditBalanceMutationHistory || []).some(event =>
      event.action === "reverse" && String(event.creditNoteId) === String(standalonePostedId)
    ), "Cancellation must record its wallet reversal before the invoice acknowledgement can be lost.");
    assert.ok((clientAfterCancelInvoiceAck.creditBalanceMutationHistory || []).some(event =>
      event.action === "compensate" && String(event.creditNoteId) === String(standalonePostedId)
    ), "A rolled-back cancellation must restore the wallet through a linked compensation marker.");

    // A cancellation status write may commit before its acknowledgement is lost.
    const originalNoteUpdateForCancelAck = CreditNote.findOneAndUpdate;
    let cancelNoteAcknowledgementLost = false;
    CreditNote.findOneAndUpdate = function (filter, update, options) {
      if (
        !cancelNoteAcknowledgementLost
        && String(filter?._id || "") === String(standalonePostedId)
        && update?.$set?.status === "Cancelled"
      ) {
        cancelNoteAcknowledgementLost = true;
        return originalNoteUpdateForCancelAck.apply(this, arguments).then(() => {
          throw new Error("Injected Credit Note cancellation acknowledgement loss.");
        });
      }
      return originalNoteUpdateForCancelAck.apply(this, arguments);
    };

    let cancelNoteAckResponse;
    try {
      cancelNoteAckResponse = await withStandaloneFallback(() => request(`/credit-notes/${standalonePostedId}/cancel`, {
        method: "POST",
        body: { reason: "Lost Credit Note acknowledgement" }
      }));
    } finally {
      CreditNote.findOneAndUpdate = originalNoteUpdateForCancelAck;
    }

    assert.equal(cancelNoteAcknowledgementLost, true, "The cancellation status update must commit before its acknowledgement is lost.");
    assert.equal(cancelNoteAckResponse.response.status, 400, JSON.stringify(cancelNoteAckResponse.payload));
    const [noteAfterCancelNoteAck, orderAfterCancelNoteAck, productAfterCancelNoteAck, clientAfterCancelNoteAck] = await Promise.all([
      CreditNote.findOne({ _id: standalonePostedId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: stockInvoiceId, createdBy: ownerId }).lean(),
      Product.findOne({ _id: stockProduct._id, createdBy: ownerId }).lean(),
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean()
    ]);
    assert.equal(noteAfterCancelNoteAck.status, "Posted");
    assert.equal(orderAfterCancelNoteAck.creditNoteCount, 1);
    assert.equal(round2(orderAfterCancelNoteAck.creditAppliedAmount || 0), 0);
    assert.equal(round2(orderAfterCancelNoteAck.dueAmount), 20);
    assert.equal(productAfterCancelNoteAck.quantity, 21);
    assert.equal(round2(clientAfterCancelNoteAck.creditBalance), 20);

    // Inject a cancellation write failure after the stock, customer credit, and invoice writes.
    let cancellationFailureInjected = false;
    let customerCreditCompensationFailureInjected = false;
    const originalClientFindOneAndUpdateForCancellation = Client.findOneAndUpdate;
    Client.findOneAndUpdate = function (filter, update, options) {
      if (
        cancellationFailureInjected
        && String(filter?._id || "") === String(clientId)
        && Number(update?.$inc?.creditBalance) > 0
      ) {
        customerCreditCompensationFailureInjected = true;
        return Promise.resolve(null);
      }
      return originalClientFindOneAndUpdateForCancellation.apply(this, arguments);
    };

    CreditNote.findOneAndUpdate = function (filter, update, options) {
      if (
        !cancellationFailureInjected &&
        String(filter?._id) === String(standalonePostedId) &&
        update?.$set?.status === "Cancelled"
      ) {
        cancellationFailureInjected = true;
        return Promise.resolve(null);
      }
      return originalCreditNoteFindOneAndUpdate.apply(this, arguments);
    };

    let failedCreditNoteCancellation;
    try {
      failedCreditNoteCancellation = await withStandaloneFallback(() => request(`/credit-notes/${standalonePostedId}/cancel`, {
        method: "POST",
        body: { reason: "Injected cancellation failure" }
      }));
    } finally {
      CreditNote.findOneAndUpdate = originalCreditNoteFindOneAndUpdate;
      Client.findOneAndUpdate = originalClientFindOneAndUpdateForCancellation;
    }

    assert.equal(cancellationFailureInjected, true, "The cancellation must fail after earlier financial writes.");
    assert.equal(customerCreditCompensationFailureInjected, true, "A missing customer-credit restoration must be detected after the cancellation fails.");
    assert.equal(failedCreditNoteCancellation.payload.recoveryActionRequired, true);
    assert.equal(failedCreditNoteCancellation.payload.recoveryLogged, true);
    assert.ok(failedCreditNoteCancellation.payload.recoveryIssueId);
    assert.equal(failedCreditNoteCancellation.response.status, 409, JSON.stringify(failedCreditNoteCancellation.payload));
    const [noteAfterCancelFailure, orderAfterCancelFailure, productAfterCancelFailure, clientAfterCancelFailure] = await Promise.all([
      CreditNote.findOne({ _id: standalonePostedId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: stockInvoiceId, createdBy: ownerId }).lean(),
      Product.findOne({ _id: stockProduct._id, createdBy: ownerId }).lean(),
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean()
    ]);
    assert.equal(noteAfterCancelFailure.status, "Posted");
    assert.equal(noteAfterCancelFailure.note, "Original note value");
    assert.equal(orderAfterCancelFailure.creditNoteCount, 1);
    assert.equal(round2(orderAfterCancelFailure.creditAppliedAmount || 0), 0);
    assert.equal(round2(orderAfterCancelFailure.dueAmount), 20);
    assert.equal(productAfterCancelFailure.quantity, 21);
    assert.equal(round2(clientAfterCancelFailure.creditBalance), 10, "The deliberately failed compensation must leave the known customer-credit discrepancy.");
    assert.equal(round2(clientAfterCancelFailure.creditBalanceAdjustment), 10);

    const cancellationRecoveryIssues = await request("/financial-recovery-issues?status=Open");
    assert.equal(cancellationRecoveryIssues.response.status, 200, JSON.stringify(cancellationRecoveryIssues.payload));
    const cancellationRecoveryIssue = cancellationRecoveryIssues.payload.issues.find(issue =>
      issue.operation === "credit-note-cancel"
      && String(issue.creditNoteId) === String(standalonePostedId)
    );
    assert.ok(cancellationRecoveryIssue, "A null customer-credit compensation result must create a recovery issue.");
    assert.equal(String(cancellationRecoveryIssue._id), failedCreditNoteCancellation.payload.recoveryIssueId);
    assert.ok((cancellationRecoveryIssue.recoveryFailures || []).some(failure =>
      failure.step === "restore-customer-credit" && String(failure.entityId) === String(clientId)
    ));

    const availableCredit = await request(`/credit-notes/available/${orderId}`);
    assert.equal(availableCredit.response.status, 200, JSON.stringify(availableCredit.payload));
    assert.equal(round2(availableCredit.payload.order.previouslyCreditedTotal), 0);

    // A failed compensation must create a durable, owner-scoped recovery issue.
    // A Credit Note's issued wallet credit must not be withdrawn from the customer's
    // unrelated pre-existing balance after that issued credit has been spent.
    const walletFloorClientResponse = await request("/clients", {
      method: "POST",
      body: { name: "Credit Note wallet floor " + suffix, phone: "FLOOR" + suffix }
    });
    assert.ok([200, 201].includes(walletFloorClientResponse.response.status), JSON.stringify(walletFloorClientResponse.payload));
    const walletFloorClientId = walletFloorClientResponse.payload.client?._id || walletFloorClientResponse.payload._id;
    assert.ok(walletFloorClientId);
    const walletFloorManualCredit = await request("/clients/" + walletFloorClientId + "/credit", {
      method: "PUT", body: { amount: 100, reason: "Pre-existing customer wallet funds" }
    });
    assert.equal(walletFloorManualCredit.response.status, 200, JSON.stringify(walletFloorManualCredit.payload));

    const walletFloorSourceInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: walletFloorClientId, orderDate: "2026-10-08T15:40:00.000Z",
        paymentTerms: "30", taxPercentage: 0, discountRate: 0,
        subOrders: [{ orderName: "Credit Note wallet floor source", qtyUnit: "PCS", quantity: 1, unitPrice: 20 }]
      }
    });
    assert.equal(walletFloorSourceInvoiceResponse.response.status, 201, JSON.stringify(walletFloorSourceInvoiceResponse.payload));
    const walletFloorSourceInvoiceId = walletFloorSourceInvoiceResponse.payload.order._id;

    const walletFloorSpendInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: walletFloorClientId, orderDate: "2026-10-08T15:41:00.000Z",
        paymentTerms: "30", taxPercentage: 0, discountRate: 0,
        subOrders: [{ orderName: "Wallet credit spend invoice", qtyUnit: "PCS", quantity: 1, unitPrice: 100 }]
      }
    });
    assert.equal(walletFloorSpendInvoiceResponse.response.status, 201, JSON.stringify(walletFloorSpendInvoiceResponse.payload));
    const walletFloorSpendInvoiceId = walletFloorSpendInvoiceResponse.payload.order._id;

    const walletFloorCreditNoteResponse = await request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber: "ITFLOOR-" + suffix, creditNoteDate: "2026-10-08T15:42:00.000Z",
        reason: "Other", creditMode: "AMOUNT", originalOrderId: walletFloorSourceInvoiceId,
        manualCredit: { taxableAmount: 20, taxRate: 0 },
        settlement: { adjustmentType: "Outstanding", adjustmentAmount: 0, refundAmount: 0, customerCreditAmount: 20 }
      }
    });
    assert.equal(walletFloorCreditNoteResponse.response.status, 201, JSON.stringify(walletFloorCreditNoteResponse.payload));
    const walletFloorCreditNoteId = walletFloorCreditNoteResponse.payload.creditNote._id;
    const walletAfterIssue = await Client.findOne({ _id: walletFloorClientId, createdBy: ownerId }).lean();
    assert.equal(round2(walletAfterIssue.creditBalance), 120);

    const walletFloorSpendResponse = await request("/order/orders/" + walletFloorSpendInvoiceId + "/customer-credit", {
      method: "POST",
      body: { action: "apply", amount: 20, requestId: "credit-note-floor-spend-" + suffix }
    });
    assert.equal(walletFloorSpendResponse.response.status, 200, JSON.stringify(walletFloorSpendResponse.payload));
    const walletAfterSpend = await Client.findOne({ _id: walletFloorClientId, createdBy: ownerId }).lean();
    assert.equal(round2(walletAfterSpend.creditBalance), 100);

    const blockedSpentCreditCancellation = await request("/credit-notes/" + walletFloorCreditNoteId + "/cancel", {
      method: "POST", body: { reason: "Do not consume pre-existing wallet funds" }
    });
    assert.equal(blockedSpentCreditCancellation.response.status, 400, JSON.stringify(blockedSpentCreditCancellation.payload));
    assert.match(blockedSpentCreditCancellation.payload.message, /some of its customer credit has already been used/i);
    const [walletAfterBlockedSpentCancel, noteAfterBlockedSpentCancel] = await Promise.all([
      Client.findOne({ _id: walletFloorClientId, createdBy: ownerId }).lean(),
      CreditNote.findOne({ _id: walletFloorCreditNoteId, createdBy: ownerId }).lean()
    ]);
    assert.equal(round2(walletAfterBlockedSpentCancel.creditBalance), 100,
      "Cancelling a spent Credit Note must not reduce unrelated pre-existing wallet funds.");
    assert.equal(noteAfterBlockedSpentCancel.status, "Posted");

    const walletFloorRestore = await request("/clients/" + walletFloorClientId + "/credit", {
      method: "PUT", body: { amount: 20, reason: "Restore wallet credit for Credit Note cancellation" }
    });
    assert.equal(walletFloorRestore.response.status, 200, JSON.stringify(walletFloorRestore.payload));
    const walletFloorCancellation = await request("/credit-notes/" + walletFloorCreditNoteId + "/cancel", {
      method: "POST", body: { reason: "Credit Note wallet floor test cleanup" }
    });
    assert.equal(walletFloorCancellation.response.status, 200, JSON.stringify(walletFloorCancellation.payload));
    const walletFloorClientAfterCleanup = await Client.findOne({ _id: walletFloorClientId, createdBy: ownerId }).lean();
    assert.equal(round2(walletFloorClientAfterCleanup.creditBalance), 100,
      "The Credit Note reversal must leave the independent pre-existing wallet funds intact.");

    // An edit/cancel wallet write whose acknowledgement is lost must be verified
    // by its marker and allowed to complete exactly once.
    const creditNoteAckClientResponse = await request("/clients", {
      method: "POST", body: { name: "Credit Note acknowledgement " + suffix, phone: "ACK" + suffix }
    });
    assert.equal(creditNoteAckClientResponse.response.status, 201, JSON.stringify(creditNoteAckClientResponse.payload));
    const creditNoteAckClientId = creditNoteAckClientResponse.payload._id;
    const creditNoteAckInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId: creditNoteAckClientId, orderDate: "2026-10-08T15:45:00.000Z",
        paymentTerms: "30", taxPercentage: 0, discountRate: 0,
        subOrders: [{ orderName: "Credit Note acknowledgement item", qtyUnit: "PCS", quantity: 1, unitPrice: 20 }]
      }
    });
    assert.equal(creditNoteAckInvoiceResponse.response.status, 201, JSON.stringify(creditNoteAckInvoiceResponse.payload));
    const creditNoteAckInvoiceId = creditNoteAckInvoiceResponse.payload.order._id;
    const creditNoteAckNumber = "CN" + suffix;
    const creditNoteAckPosted = await request("/credit-notes", {
      method: "POST",
      body: {
        creditNoteNumber: creditNoteAckNumber, creditNoteDate: "2026-10-08T15:46:00.000Z",
        reason: "Other", creditMode: "AMOUNT", originalOrderId: creditNoteAckInvoiceId,
        manualCredit: { taxableAmount: 10, taxRate: 0 },
        settlement: { adjustmentType: "Outstanding", adjustmentAmount: 0, refundAmount: 0, customerCreditAmount: 10 }
      }
    });
    assert.equal(creditNoteAckPosted.response.status, 201, JSON.stringify(creditNoteAckPosted.payload));
    const creditNoteAckId = creditNoteAckPosted.payload.creditNote._id;
    assert.equal(String(creditNoteAckPosted.payload.creditNote.clientId), String(creditNoteAckClientId));
    const walletBeforeInvalidCreditNoteCompensation = await Client.findOne({
      _id: creditNoteAckClientId, createdBy: ownerId
    }).lean();
    const originalCreditNoteWalletEvent = walletBeforeInvalidCreditNoteCompensation.creditBalanceMutationHistory.find(event =>
      String(event.creditNoteId) === String(creditNoteAckId) && event.action === "apply"
    );
    assert.ok(originalCreditNoteWalletEvent);
    await assert.rejects(() => applyCustomerCreditChange({
      clientId: creditNoteAckClientId,
      userId: ownerId,
      amount: -9,
      mutationEvent: {
        operationId: new mongoose.Types.ObjectId().toString(),
        requestId: "invalid-credit-note-compensation-" + suffix,
        invoiceId: creditNoteAckInvoiceId,
        creditNoteId: creditNoteAckId,
        action: "compensate",
        amount: 9,
        walletDelta: -9,
        appliedDelta: 0,
        reason: "Attempt an incomplete compensation",
        actor: ownerId,
        compensatesOperationId: originalCreditNoteWalletEvent.operationId,
        effectiveAt: new Date()
      }
    }), error => error.status === 409 && /exactly reverse/i.test(error.message));
    const walletAfterInvalidCreditNoteCompensation = await Client.findOne({
      _id: creditNoteAckClientId, createdBy: ownerId
    }).lean();
    assert.equal(round2(walletAfterInvalidCreditNoteCompensation.creditBalance), 10,
      "A compensation with a different amount must not change the customer wallet.");
    assert.equal(round2(creditNoteAckPosted.payload.creditNote.settlement.customerCreditAmount), 10);
    const creditNoteAckBalanceBeforeEdit = await Client.findOne({
      _id: creditNoteAckClientId, createdBy: ownerId
    }).lean();
    assert.equal(round2(creditNoteAckBalanceBeforeEdit.creditBalance), 10);

    const originalClientUpdateForCreditNoteEditAck = Client.findOneAndUpdate;
    let creditNoteEditWalletAcknowledgementLost = false;
    let creditNoteEditWalletMarkerSeen = null;
    Client.findOneAndUpdate = function (filter, update, options) {
      const markerUpdate = update?.$push?.creditBalanceMutationHistory;
      const marker = markerUpdate?.$each?.[0] || (Array.isArray(markerUpdate) ? markerUpdate.at(-1) : null);
      if (
        !creditNoteEditWalletAcknowledgementLost
        && String(filter?._id || "") === String(creditNoteAckClientId)
        && marker
        && String(marker.creditNoteId || "") === String(creditNoteAckId)
        && marker.action === "apply"
        && Number(marker.walletDelta) > 0
      ) {
        creditNoteEditWalletAcknowledgementLost = true;
        creditNoteEditWalletMarkerSeen = marker;
        return Promise.resolve(originalClientUpdateForCreditNoteEditAck.apply(this, arguments)).then(() => {
          throw new Error("Injected Credit Note edit wallet acknowledgement loss.");
        });
      }
      return originalClientUpdateForCreditNoteEditAck.apply(this, arguments);
    };

    let creditNoteEditWalletAckResponse;
    try {
      creditNoteEditWalletAckResponse = await withStandaloneFallback(() => request("/credit-notes/" + creditNoteAckId, {
        method: "PUT",
        body: {
          creditNoteNumber: creditNoteAckNumber, creditNoteDate: "2026-10-08T15:46:00.000Z",
          reason: "Other", creditMode: "AMOUNT",
          manualCredit: { taxableAmount: 12, taxRate: 0 },
          settlement: { adjustmentType: "Outstanding", adjustmentAmount: 0, refundAmount: 0, customerCreditAmount: 12 }
        }
      }));
    } finally {
      Client.findOneAndUpdate = originalClientUpdateForCreditNoteEditAck;
    }
    assert.equal(
      creditNoteEditWalletAcknowledgementLost,
      true,
      "The Credit Note edit wallet update must commit before its acknowledgement is lost. " +
        "Response: " + JSON.stringify(creditNoteEditWalletAckResponse?.payload) +
        "; marker: " + JSON.stringify(creditNoteEditWalletMarkerSeen)
    );
    assert.equal(creditNoteEditWalletAckResponse.response.status, 200, JSON.stringify(creditNoteEditWalletAckResponse.payload));
    assert.equal(round2((await Client.findOne({ _id: creditNoteAckClientId, createdBy: ownerId }).lean()).creditBalance), 12);

    const originalClientUpdateForCreditNoteCancelAck = Client.findOneAndUpdate;
    let creditNoteCancelWalletAcknowledgementLost = false;
    Client.findOneAndUpdate = function (filter, update, options) {
      const marker = update?.$push?.creditBalanceMutationHistory?.$each?.[0];
      if (
        !creditNoteCancelWalletAcknowledgementLost
        && String(filter?._id || "") === String(creditNoteAckClientId)
        && String(marker?.requestId || "").startsWith("credit-note-cancel-")
        && marker?.action === "reverse"
      ) {
        creditNoteCancelWalletAcknowledgementLost = true;
        return originalClientUpdateForCreditNoteCancelAck.apply(this, arguments).then(() => {
          throw new Error("Injected Credit Note cancel wallet acknowledgement loss.");
        });
      }
      return originalClientUpdateForCreditNoteCancelAck.apply(this, arguments);
    };

    let creditNoteCancelWalletAckResponse;
    try {
      creditNoteCancelWalletAckResponse = await withStandaloneFallback(() => request("/credit-notes/" + creditNoteAckId + "/cancel", {
        method: "POST", body: { reason: "Test verified Credit Note wallet cancellation" }
      }));
    } finally {
      Client.findOneAndUpdate = originalClientUpdateForCreditNoteCancelAck;
    }
    assert.equal(creditNoteCancelWalletAcknowledgementLost, true, "The Credit Note cancellation wallet update must commit before its acknowledgement is lost.");
    assert.equal(creditNoteCancelWalletAckResponse.response.status, 200, JSON.stringify(creditNoteCancelWalletAckResponse.payload));
    const [creditNoteAckClientAfter, creditNoteAckNoteAfter] = await Promise.all([
      Client.findOne({ _id: creditNoteAckClientId, createdBy: ownerId }).lean(),
      CreditNote.findOne({ _id: creditNoteAckId, createdBy: ownerId }).lean()
    ]);
    assert.equal(round2(creditNoteAckClientAfter.creditBalance), 0);
    assert.equal(creditNoteAckNoteAfter.status, "Cancelled");
    assert.ok((creditNoteAckClientAfter.creditBalanceMutationHistory || []).some(event =>
      event.action === "apply" && String(event.creditNoteId) === String(creditNoteAckId) && round2(event.amount) === 2
    ), "A committed edit wallet movement must be present exactly once.");
    assert.ok((creditNoteAckClientAfter.creditBalanceMutationHistory || []).some(event =>
      event.action === "reverse" && String(event.creditNoteId) === String(creditNoteAckId) && round2(event.amount) === 12
    ), "A committed cancellation wallet movement must be present exactly once.");
    const creditNoteAckTimeline = await request("/clients/" + creditNoteAckClientId + "/activities?limit=100");
    assert.equal(creditNoteAckTimeline.response.status, 200, JSON.stringify(creditNoteAckTimeline.payload));
    const creditNoteWalletTimelineRows = creditNoteAckTimeline.payload.activities.filter(activity =>
      activity.source === "customer_wallet" && activity.reference === creditNoteAckNumber
    );
    assert.deepEqual(creditNoteWalletTimelineRows.map(activity => activity.type), [
      "credit_note_wallet_reduced",
      "credit_note_wallet_added",
      "credit_note_wallet_added"
    ], "The customer timeline must show the Credit Note's issue, edit and cancellation wallet movements.");
    assert.deepEqual(creditNoteWalletTimelineRows.map(activity => round2(activity.amount)), [12, 2, 10]);
    assert.ok(creditNoteWalletTimelineRows.every(activity =>
      String(activity.relatedCreditNoteId) === String(creditNoteAckId)
    ));

    const recoveryProduct = await Product.create({
      productName: "Recovery Product " + suffix,
      productCode: "ITREC-" + suffix,
      rate: 10,
      quantity: 10,
      createdBy: ownerId
    });
    // A Credit Note customer-credit settlement must verify and compensate a wallet
    // mutation that commits before its standalone MongoDB acknowledgement is lost.
    const creditNoteWalletAckInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-08T15:55:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{ orderName: "Credit Note wallet acknowledgement item", qtyUnit: "PCS", quantity: 1, unitPrice: 100 }]
      }
    });
    assert.equal(creditNoteWalletAckInvoiceResponse.response.status, 201, JSON.stringify(creditNoteWalletAckInvoiceResponse.payload));
    const creditNoteWalletAckInvoiceId = creditNoteWalletAckInvoiceResponse.payload.order._id;
    const creditNoteWalletAckNumber = "ITCNWALLETACK-" + suffix;
    const creditNoteWalletAckRequestIdPrefix = "credit-note-create-";
    const walletBeforeCreditNoteAck = await Client.findOne({ _id: clientId, createdBy: ownerId }).lean();
    const originalClientUpdateForCreditNoteWalletAck = Client.findOneAndUpdate;
    let creditNoteWalletAcknowledgementLost = false;
    let creditNoteWalletOperationId = "";
    Client.findOneAndUpdate = function (filter, update, options) {
      const marker = update?.$push?.creditBalanceMutationHistory?.$each?.[0];
      if (
        !creditNoteWalletAcknowledgementLost
        && String(filter?._id || "") === String(clientId)
        && String(marker?.requestId || "").startsWith(creditNoteWalletAckRequestIdPrefix)
        && marker?.action === "apply"
      ) {
        creditNoteWalletAcknowledgementLost = true;
        creditNoteWalletOperationId = marker.operationId;
        return originalClientUpdateForCreditNoteWalletAck.apply(this, arguments).then(() => {
          throw new Error("Injected Credit Note customer-credit wallet acknowledgement loss.");
        });
      }
      return originalClientUpdateForCreditNoteWalletAck.apply(this, arguments);
    };

    let creditNoteWalletAckResponse;
    try {
      creditNoteWalletAckResponse = await withStandaloneFallback(() => request("/credit-notes", {
        method: "POST",
        body: {
          creditNoteNumber: creditNoteWalletAckNumber,
          creditNoteDate: "2026-10-08T15:56:00.000Z",
          reason: "Other",
          creditMode: "AMOUNT",
          originalOrderId: creditNoteWalletAckInvoiceId,
          stockAffecting: false,
          manualCredit: { taxableAmount: 10, taxRate: 0 },
          settlement: {
            adjustmentType: "Outstanding",
            adjustmentAmount: 0,
            refundAmount: 0,
            customerCreditAmount: 10
          }
        }
      }));
    } finally {
      Client.findOneAndUpdate = originalClientUpdateForCreditNoteWalletAck;
    }

    assert.equal(creditNoteWalletAcknowledgementLost, true, "The Credit Note customer wallet mutation must commit before acknowledgement is lost.");
    assert.equal(creditNoteWalletAckResponse.response.status, 500, JSON.stringify(creditNoteWalletAckResponse.payload));
    const [walletAfterCreditNoteAck, invoiceAfterCreditNoteAck, noteAfterCreditNoteAck] = await Promise.all([
      Client.findOne({ _id: clientId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: creditNoteWalletAckInvoiceId, createdBy: ownerId }).lean(),
      CreditNote.findOne({ createdBy: ownerId, creditNoteNumber: creditNoteWalletAckNumber }).lean()
    ]);
    assert.equal(round2(walletAfterCreditNoteAck.creditBalance), round2(walletBeforeCreditNoteAck.creditBalance),
      "A committed Credit Note wallet mutation with a lost acknowledgement must be compensated.");
    assert.ok(walletAfterCreditNoteAck.creditBalanceMutationHistory.some(event =>
      String(event.operationId) === String(creditNoteWalletOperationId) && event.action === "apply"
    ), "Retain the original Credit Note wallet operation in the customer audit trail.");
    assert.ok(walletAfterCreditNoteAck.creditBalanceMutationHistory.some(event =>
      event.action === "compensate" && String(event.compensatesOperationId) === String(creditNoteWalletOperationId)
    ), "Record the inverse of the Credit Note wallet operation explicitly.");
    const archivedCompensatedCreditNoteWalletOperation = await CustomerWalletMutation.findOne({
      createdBy: ownerId,
      clientId,
      operationId: creditNoteWalletOperationId
    }).lean();
    assert.equal(archivedCompensatedCreditNoteWalletOperation.status, "compensated",
      "The permanent ledger must retain the original operation's compensation status.");
    const originalCreditNoteWalletMarker = walletAfterCreditNoteAck.creditBalanceMutationHistory.find(event =>
      String(event.operationId) === String(creditNoteWalletOperationId)
    );
    await assert.rejects(() => applyCustomerCreditChange({
      clientId,
      userId: ownerId,
      amount: Number(originalCreditNoteWalletMarker.walletDelta),
      mutationEvent: {
        operationId: new mongoose.Types.ObjectId().toString(),
        requestId: originalCreditNoteWalletMarker.requestId,
        invoiceId: originalCreditNoteWalletMarker.invoiceId,
        creditNoteId: new mongoose.Types.ObjectId(),
        action: originalCreditNoteWalletMarker.action,
        amount: originalCreditNoteWalletMarker.amount,
        walletDelta: originalCreditNoteWalletMarker.walletDelta,
        appliedDelta: originalCreditNoteWalletMarker.appliedDelta,
        reason: originalCreditNoteWalletMarker.reason,
        actor: ownerId,
        effectiveAt: new Date()
      }
    }), error => error.status === 409 && /different invoice operation/i.test(error.message));
    const walletAfterWrongCreditNoteRequestReuse = await Client.findOne({
      _id: clientId, createdBy: ownerId
    }).lean();
    assert.equal(round2(walletAfterWrongCreditNoteRequestReuse.creditBalance), round2(walletBeforeCreditNoteAck.creditBalance),
      "A compensated request ID must not be reused for a different Credit Note.");
    assert.equal(invoiceAfterCreditNoteAck.creditNoteCount || 0, 0);
    assert.equal(round2(invoiceAfterCreditNoteAck.creditAppliedAmount || 0), 0);
    assert.equal(noteAfterCreditNoteAck, null, "The failed Credit Note must not remain posted.");
    const failedCreditNoteWalletTimeline = await request("/clients/" + clientId + "/activities?limit=500");
    assert.equal(failedCreditNoteWalletTimeline.response.status, 200, JSON.stringify(failedCreditNoteWalletTimeline.payload));
    const failedCreditNoteWalletRows = failedCreditNoteWalletTimeline.payload.activities.filter(activity =>
      activity.source === "customer_wallet"
      && activity.description.includes(creditNoteWalletAckNumber)
    );
    assert.deepEqual(failedCreditNoteWalletRows.map(activity => activity.type), [
      "credit_note_wallet_compensated",
      "credit_note_wallet_added"
    ], "A failed Credit Note posting must remain visible as both its original wallet movement and compensation.");
    assert.deepEqual(failedCreditNoteWalletRows.map(activity => round2(activity.amount)), [10, 10]);
    
    const recoveryInvoiceResponse = await request("/order/orders/create", {
      method: "POST",
      body: {
        clientId,
        orderDate: "2026-10-08T16:00:00.000Z",
        paymentTerms: "30",
        taxPercentage: 0,
        discountRate: 0,
        subOrders: [{
          productId: String(recoveryProduct._id),
          orderName: "Recovery log item",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 10
        }]
      }
    });
    assert.equal(recoveryInvoiceResponse.response.status, 201, JSON.stringify(recoveryInvoiceResponse.payload));
    const recoveryInvoiceId = recoveryInvoiceResponse.payload.order._id;
    const recoverySubOrderId = recoveryInvoiceResponse.payload.order.subOrders[0]._id;

    // The invoice credit write can commit before the create route receives its acknowledgement.
    const ambiguousCreateInvoiceNumber = "ITACKORDER-" + suffix;
    const ambiguousCreateInvoiceBefore = await Order.findOne({ _id: recoveryInvoiceId, createdBy: ownerId }).lean();
    const originalOrderUpdateForAmbiguousCreate = Order.findOneAndUpdate;
    let ambiguousCreateInvoiceAcknowledgementLost = false;
    Order.findOneAndUpdate = function (filter, update, options) {
      if (
        !ambiguousCreateInvoiceAcknowledgementLost
        && String(filter?._id || "") === String(recoveryInvoiceId)
        && Number(update?.$inc?.creditNoteCount) === 1
      ) {
        ambiguousCreateInvoiceAcknowledgementLost = true;
        return originalOrderUpdateForAmbiguousCreate.apply(this, arguments).then(() => {
          throw new Error("Injected Credit Note create invoice acknowledgement loss.");
        });
      }
      return originalOrderUpdateForAmbiguousCreate.apply(this, arguments);
    };

    let ambiguousCreateInvoiceResponse;
    try {
      ambiguousCreateInvoiceResponse = await withStandaloneFallback(() => request("/credit-notes", {
        method: "POST",
        body: {
          creditNoteNumber: ambiguousCreateInvoiceNumber,
          creditNoteDate: "2026-10-08T16:10:00.000Z",
          reason: "Sales Return",
          creditMode: "ITEM",
          originalOrderId: recoveryInvoiceId,
          stockAffecting: false,
          items: [{ sourceSubOrderId: recoverySubOrderId, quantity: 1 }],
          settlement: {
            adjustmentType: "Outstanding",
            adjustmentAmount: 0,
            refundAmount: 10,
            refundMethod: "Cash",
            customerCreditAmount: 0
          }
        }
      }));
    } finally {
      Order.findOneAndUpdate = originalOrderUpdateForAmbiguousCreate;
    }

    assert.equal(ambiguousCreateInvoiceAcknowledgementLost, true, "The invoice credit update must commit before its acknowledgement is lost.");
    assert.equal(ambiguousCreateInvoiceResponse.response.status, 500, JSON.stringify(ambiguousCreateInvoiceResponse.payload));
    const [ambiguousCreateInvoiceAfter, ambiguousCreateNoteAfter] = await Promise.all([
      Order.findOne({ _id: recoveryInvoiceId, createdBy: ownerId }).lean(),
      CreditNote.findOne({ createdBy: ownerId, creditNoteNumber: ambiguousCreateInvoiceNumber }).lean()
    ]);
    assert.equal(ambiguousCreateNoteAfter, null, "A Credit Note must not be created after its invoice update reports an ambiguous failure.");
    assert.equal(ambiguousCreateInvoiceAfter.creditNoteCount || 0, ambiguousCreateInvoiceBefore.creditNoteCount || 0);
    assert.equal(round2(ambiguousCreateInvoiceAfter.creditAppliedAmount || 0), round2(ambiguousCreateInvoiceBefore.creditAppliedAmount || 0));
    assert.equal(round2(ambiguousCreateInvoiceAfter.dueAmount), round2(ambiguousCreateInvoiceBefore.dueAmount));

    // Simulate a committed Credit Note insert followed by a lost write acknowledgement.
    // Standalone compensation must remove the inserted note even though save() rejects.
    const ambiguousCreditNoteNumber = "ITACKCN-" + suffix;
    const ambiguousCreditNoteOrderBefore = await Order.findOne({ _id: recoveryInvoiceId, createdBy: ownerId }).lean();
    const originalCreditNoteSaveForAmbiguousAck = CreditNote.prototype.save;
    let ambiguousCreditNoteAcknowledgementLost = false;
    CreditNote.prototype.save = function (...args) {
      if (!ambiguousCreditNoteAcknowledgementLost && this.creditNoteNumber === ambiguousCreditNoteNumber) {
        ambiguousCreditNoteAcknowledgementLost = true;
        return originalCreditNoteSaveForAmbiguousAck.apply(this, args).then(() => {
          throw new Error("Injected Credit Note insert acknowledgement loss.");
        });
      }
      return originalCreditNoteSaveForAmbiguousAck.apply(this, args);
    };

    let ambiguousCreditNoteResponse;
    try {
      ambiguousCreditNoteResponse = await withStandaloneFallback(() => request("/credit-notes", {
        method: "POST",
        body: {
          creditNoteNumber: ambiguousCreditNoteNumber,
          creditNoteDate: "2026-10-08T16:15:00.000Z",
          reason: "Sales Return",
          creditMode: "ITEM",
          originalOrderId: recoveryInvoiceId,
          stockAffecting: false,
          items: [{ sourceSubOrderId: recoverySubOrderId, quantity: 1 }],
          settlement: {
            adjustmentType: "Outstanding",
            adjustmentAmount: 0,
            refundAmount: 10,
            refundMethod: "Cash",
            customerCreditAmount: 0
          }
        }
      }));
    } finally {
      CreditNote.prototype.save = originalCreditNoteSaveForAmbiguousAck;
    }

    assert.equal(ambiguousCreditNoteAcknowledgementLost, true, "The Credit Note insert must commit before its acknowledgement is lost.");
    assert.equal(ambiguousCreditNoteResponse.response.status, 500, JSON.stringify(ambiguousCreditNoteResponse.payload));
    const [ambiguousCreditNoteAfter, ambiguousCreditNoteOrderAfter] = await Promise.all([
      CreditNote.findOne({ createdBy: ownerId, creditNoteNumber: ambiguousCreditNoteNumber }).lean(),
      Order.findOne({ _id: recoveryInvoiceId, createdBy: ownerId }).lean()
    ]);
    assert.equal(ambiguousCreditNoteAfter, null, "The ambiguous insert must be removed by standalone compensation.");
    assert.equal(ambiguousCreditNoteOrderAfter.creditNoteCount || 0, ambiguousCreditNoteOrderBefore.creditNoteCount || 0);
    assert.equal(round2(ambiguousCreditNoteOrderAfter.creditAppliedAmount || 0), round2(ambiguousCreditNoteOrderBefore.creditAppliedAmount || 0));
    assert.equal(round2(ambiguousCreditNoteOrderAfter.dueAmount), round2(ambiguousCreditNoteOrderBefore.dueAmount));

    const originalRecoveryProductUpdate = Product.findOneAndUpdate;
    let stockCompensationFailureInjected = false;
    Product.findOneAndUpdate = function (filter, update, options) {
      if (
        !stockCompensationFailureInjected
        && String(filter?._id || "") === String(recoveryProduct._id)
        && Number(update?.$inc?.quantity) < 0
      ) {
        stockCompensationFailureInjected = true;
        return Promise.reject(new Error("Injected stock compensation failure for recovery logging."));
      }
      return originalRecoveryProductUpdate.apply(this, arguments);
    };

    let failedRecoveryCreditNote;
    try {
      failedRecoveryCreditNote = await withStandaloneFallback(() => request("/credit-notes", {
        method: "POST",
        body: {
          creditNoteNumber,
          creditNoteDate: "2026-10-08T16:30:00.000Z",
          reason: "Sales Return",
          creditMode: "ITEM",
          originalOrderId: recoveryInvoiceId,
          stockAffecting: true,
          items: [{ sourceSubOrderId: recoverySubOrderId, quantity: 1 }],
          settlement: {
            adjustmentType: "Outstanding",
            adjustmentAmount: 0,
            refundAmount: 10,
            refundMethod: "Cash",
            customerCreditAmount: 0
          }
        }
      }));
    } finally {
      Product.findOneAndUpdate = originalRecoveryProductUpdate;
    }

    assert.equal(stockCompensationFailureInjected, true, "The stock rollback failure must be injected after the Credit Note write fails.");
    assert.equal(failedRecoveryCreditNote.response.status, 409, JSON.stringify(failedRecoveryCreditNote.payload));
    assert.equal(failedRecoveryCreditNote.payload.recoveryActionRequired, true);
    assert.equal(failedRecoveryCreditNote.payload.recoveryLogged, true);
    assert.match(failedRecoveryCreditNote.payload.message, /recovery item has been recorded/i);
    assert.ok(failedRecoveryCreditNote.payload.recoveryIssueId, "The response must identify the saved recovery issue.");
    const recoveryProductAfterFailure = await Product.findOne({ _id: recoveryProduct._id, createdBy: ownerId }).lean();
    assert.equal(recoveryProductAfterFailure.quantity, 11, "The injected failed compensation should leave the known stock discrepancy for investigation.");

    const ownerRecoveryIssuesResponse = await request("/financial-recovery-issues?status=Open");
    assert.equal(ownerRecoveryIssuesResponse.response.status, 200, JSON.stringify(ownerRecoveryIssuesResponse.payload));
    const recoveryIssue = ownerRecoveryIssuesResponse.payload.issues.find(issue =>
      issue.operation === "credit-note-create"
      && (issue.invoiceIds || []).some(id => String(id) === String(recoveryInvoiceId))
    );
    assert.ok(recoveryIssue, "The failed compensation must persist an open recovery issue for the affected invoice.");
    assert.equal(recoveryIssue.status, "Open");
    assert.equal(String(recoveryIssue._id), failedRecoveryCreditNote.payload.recoveryIssueId);
    assert.ok((recoveryIssue.productIds || []).some(id => String(id) === String(recoveryProduct._id)));
    assert.ok((recoveryIssue.recoveryFailures || []).some(failure =>
      failure.step === "restore-stock" && failure.message.includes("Injected stock compensation failure")
    ));

    // Recovery display must distinguish a saved Credit Note from an attempted
    // ID that was generated for a create operation but never persisted.
    const savedCreditNoteForRecoveryLookup = await CreditNote.findOne({
      createdBy: ownerId
    }).sort({ createdAt: -1 }).select("_id").lean();
    assert.ok(savedCreditNoteForRecoveryLookup, "A saved Credit Note must exist for the recovery lookup test.");
    const unsavedCreditNoteIdForRecoveryLookup = new mongoose.Types.ObjectId();
    const [savedCreditNoteRecoveryIssue, unsavedCreditNoteRecoveryIssue] = await FinancialRecoveryIssue.create([
      {
        createdBy: ownerId,
        operation: "credit-note-create",
        summary: "Recovery lookup test for a saved Credit Note.",
        creditNoteId: savedCreditNoteForRecoveryLookup._id
      },
      {
        createdBy: ownerId,
        operation: "credit-note-create",
        summary: "Recovery lookup test for an unsaved Credit Note reference.",
        creditNoteId: unsavedCreditNoteIdForRecoveryLookup
      }
    ]);
    const recoveryDisplayLookupResponse = await request("/financial-recovery-issues?status=Open&limit=50");
    assert.equal(recoveryDisplayLookupResponse.response.status, 200, JSON.stringify(recoveryDisplayLookupResponse.payload));
    const recoveryDisplayById = new Map(
      recoveryDisplayLookupResponse.payload.issues.map(issue => [String(issue._id), issue])
    );
    assert.equal(
      recoveryDisplayById.get(String(savedCreditNoteRecoveryIssue._id))?.creditNoteExists,
      true,
      "The API must identify a saved Credit Note inside this business account."
    );
    assert.equal(
      recoveryDisplayById.get(String(unsavedCreditNoteRecoveryIssue._id))?.creditNoteExists,
      false,
      "The API must identify a generated Credit Note reference that was never saved."
    );

    // A product quantity update with a lost acknowledgement is verified by its
    // pending operation token; the stock ledger is then written exactly once.
    const ambiguousProductStock = await Product.create({
      productName: "Ambiguous Product Stock " + suffix,
      productCode: "ITSTOCKACK-" + suffix,
      rate: 10,
      quantity: 10,
      stockUnit: "PCS",
      trackInventory: false,
      createdBy: ownerId
    });
    const productStockReference = "ITSTOCKACK-" + suffix;
    const originalProductUpdateForStockAck = Product.findOneAndUpdate;
    let productStockAcknowledgementLost = false;
    Product.findOneAndUpdate = function (filter, update, options) {
      if (
        !productStockAcknowledgementLost
        && String(filter?._id || "") === String(ambiguousProductStock._id)
        && Number(update?.$inc?.quantity) === 2
        && update?.$push?.pendingStockMutations?.operationId
      ) {
        productStockAcknowledgementLost = true;
        const operationId=update?.$push?.pendingStockMutations?.operationId;
        return originalProductUpdateForStockAck.apply(this, arguments).then(async () => {
          const concurrentReconciliation=await reconcilePendingStockMovements({
            createdBy:ownerId,
            productIds:[ambiguousProductStock._id],
            operationIds:[operationId]
          });
          assert.equal(concurrentReconciliation.movementsRebuilt,1,"A second app instance should rebuild the movement before this write acknowledgement is lost.");
          throw new Error("Injected product stock update acknowledgement loss after concurrent reconciliation.");
        });
      }
      return originalProductUpdateForStockAck.apply(this, arguments);
    };

    let productStockMovementResult;
    try {
      productStockMovementResult = await recordStockMovement({
        createdBy:ownerId,
        productId:ambiguousProductStock._id,
        quantityChange:2,
        unit:"PCS",
        sourceType:"manual",
        movementType:"manual_adjustment",
        reference:productStockReference,
        note:"Ambiguous stock update test"
      });
    } finally {
      Product.findOneAndUpdate = originalProductUpdateForStockAck;
    }

    assert.equal(productStockAcknowledgementLost, true, "The product quantity increment must commit before its acknowledgement is lost.");
    assert.equal(productStockMovementResult.movement.quantityBefore, 10);
    assert.equal(productStockMovementResult.movement.quantityAfter, 12);
    const [productStockAfterAck, productStockLedgerAfterAck] = await Promise.all([
      Product.findOne({ _id: ambiguousProductStock._id, createdBy: ownerId }).lean(),
      StockMovement.find({ productId: ambiguousProductStock._id, createdBy: ownerId }).lean()
    ]);
    assert.equal(productStockAfterAck.quantity, 12);
    assert.equal(productStockLedgerAfterAck.length, 1);
    assert.equal(productStockLedgerAfterAck[0].reference, productStockReference);

    // Creating a product with opening stock must create its first stock ledger
    // entry instead of silently writing a positive quantity without history.
    const openingStockReference="ITOPENING-"+suffix;
    const createdWithOpeningStock=await request("/products",{
      method:"POST",
      body:{
        productName:"Opening Stock Product "+suffix,
        productCode:openingStockReference,
        rate:25,
        quantity:6,
        stockUnit:"PCS",
        purchasePrice:15,
        minStock:1
      }
    });
    assert.equal(createdWithOpeningStock.response.status,201,JSON.stringify(createdWithOpeningStock.payload));
    assert.equal(createdWithOpeningStock.payload.product.quantity,6);
    assert.equal(createdWithOpeningStock.payload.openingStockRecorded,true);
    const openingStockLedger=await StockMovement.find({
      createdBy:ownerId,
      productId:createdWithOpeningStock.payload.product._id
    }).lean();
    assert.equal(openingStockLedger.length,1);
    assert.equal(openingStockLedger[0].quantityChange,6);
    assert.equal(openingStockLedger[0].quantityBefore,0);
    assert.equal(openingStockLedger[0].quantityAfter,6);
    assert.equal(openingStockLedger[0].reference,openingStockReference);

    // Even if inventory tracking was not toggled on, once a product has stock
    // ledger entries its quantity and unit must be changed through Stock history.
    const ledgerProtectedProduct=await Product.create({
      productName:"Ledger Protected Product "+suffix,
      productCode:"ITLEGERLOCK-"+suffix,
      rate:10,
      quantity:10,
      purchasePrice:8,
      minStock:0,
      stockUnit:"PCS",
      trackInventory:false,
      createdBy:ownerId
    });
    const ledgerProtectedMovement=await recordStockMovement({
      createdBy:ownerId,
      productId:ledgerProtectedProduct._id,
      quantityChange:2,
      unit:"PCS",
      sourceType:"manual",
      movementType:"manual_adjustment",
      reference:"ITLEGERLOCK-"+suffix,
      note:"Initial stock history for product edit protection"
    });
    assert.ok(ledgerProtectedMovement.movement);
    const ledgerProtectedList=await request("/products?search="+encodeURIComponent("ITLEGERLOCK-"+suffix));
    assert.equal(ledgerProtectedList.response.status,200,JSON.stringify(ledgerProtectedList.payload));
    const ledgerProtectedListItem=ledgerProtectedList.payload.products.find(item=>String(item._id)===String(ledgerProtectedProduct._id));
    assert.equal(ledgerProtectedListItem?.hasStockHistory,true);
    const ledgerProtectedDetail=await request(`/products/${ledgerProtectedProduct._id}`);
    assert.equal(ledgerProtectedDetail.response.status,200);
    assert.equal(ledgerProtectedDetail.payload.hasStockHistory,true);
    assert.equal(ledgerProtectedDetail.payload.hasPendingStockOperations,false);
    const directQuantityEdit=await request(`/products/${ledgerProtectedProduct._id}`,{
      method:"PUT",
      body:{quantity:99}
    });
    assert.equal(directQuantityEdit.response.status,409,JSON.stringify(directQuantityEdit.payload));
    assert.match(directQuantityEdit.payload.message,/already has stock history/i);
    const directStockUnitEdit=await request(`/products/${ledgerProtectedProduct._id}`,{
      method:"PUT",
      body:{stockUnit:"MTR"}
    });
    assert.equal(directStockUnitEdit.response.status,409,JSON.stringify(directStockUnitEdit.payload));
    const ledgerProtectedAfterEdits=await Product.findOne({_id:ledgerProtectedProduct._id,createdBy:ownerId}).lean();
    assert.equal(ledgerProtectedAfterEdits.quantity,12);
    assert.equal(ledgerProtectedAfterEdits.stockUnit,"PCS");
    assert.equal(ledgerProtectedAfterEdits.trackInventory,false);

    // A product with a pending stock operation but no saved ledger row is also
    // protected from direct quantity/unit edits and deletion.
    const pendingOnlyProduct=await Product.create({
      productName:"Pending Only Stock Product "+suffix,
      productCode:"ITPENDINGONLY-"+suffix,
      rate:10,
      quantity:5,
      stockUnit:"PCS",
      trackInventory:false,
      createdBy:ownerId
    });
    const pendingOnlyOperationId=new mongoose.Types.ObjectId().toString();
    await Product.collection.updateOne(
      {_id:pendingOnlyProduct._id,createdBy:ownerId},
      {$push:{pendingStockMutations:{
        operationId:pendingOnlyOperationId,
        movementId:new mongoose.Types.ObjectId(),
        quantityChange:1,
        quantityBefore:4,
        quantityAfter:5,
        activateTracking:false,
        previousTrackInventory:false,
        previousStockUnit:"PCS",
        previousTrackInventoryStartedAt:null,
        previousLastStockMutationId:"",
        productName:pendingOnlyProduct.productName,
        productCode:pendingOnlyProduct.productCode,
        movementType:"manual_adjustment",
        sourceType:"manual",
        sourceId:null,
        sourceItemId:null,
        reference:"ITPENDINGONLY-"+suffix,
        unit:"PCS",
        note:"Pending stock recovery edit/delete guard",
        recordedAt:new Date()
      }}}
    );
    assert.equal(await StockMovement.exists({productId:pendingOnlyProduct._id,createdBy:ownerId}),null);
    const pendingOnlyDetail=await request(`/products/${pendingOnlyProduct._id}`);
    assert.equal(pendingOnlyDetail.response.status,200);
    assert.equal(pendingOnlyDetail.payload.hasStockHistory,false);
    assert.equal(pendingOnlyDetail.payload.hasPendingStockOperations,true);
    const pendingOnlyQuantityEdit=await request(`/products/${pendingOnlyProduct._id}`,{
      method:"PUT",
      body:{quantity:99}
    });
    assert.equal(pendingOnlyQuantityEdit.response.status,409,JSON.stringify(pendingOnlyQuantityEdit.payload));
    const pendingOnlyUnitEdit=await request(`/products/${pendingOnlyProduct._id}`,{
      method:"PUT",
      body:{stockUnit:"MTR"}
    });
    assert.equal(pendingOnlyUnitEdit.response.status,409,JSON.stringify(pendingOnlyUnitEdit.payload));
    const pendingOnlyDelete=await request(`/products/${pendingOnlyProduct._id}`,{method:"DELETE"});
    assert.equal(pendingOnlyDelete.response.status,409,JSON.stringify(pendingOnlyDelete.payload));
    assert.ok(await Product.exists({_id:pendingOnlyProduct._id,createdBy:ownerId}));

    // A successful stock movement with a lost save acknowledgement must be
    // treated as committed rather than reversing the quantity and leaving an orphan ledger row.
    const ambiguousMovementAckProduct = await Product.create({
      productName: "Ambiguous Stock Ledger " + suffix,
      productCode: "ITSTOCKLOG-" + suffix,
      rate: 10,
      quantity: 5,
      stockUnit: "PCS",
      createdBy: ownerId
    });
    const ambiguousMovementAckReference = "ITSTOCKLOG-" + suffix;
    const originalStockMovementSave = StockMovement.prototype.save;
    let stockMovementAcknowledgementLost = false;
    StockMovement.prototype.save = function (...args) {
      if (!stockMovementAcknowledgementLost && this.reference === ambiguousMovementAckReference) {
        stockMovementAcknowledgementLost = true;
        return originalStockMovementSave.apply(this, args).then(() => {
          throw new Error("Injected stock movement save acknowledgement loss.");
        });
      }
      return originalStockMovementSave.apply(this, args);
    };

    let ambiguousStockLedgerResult;
    try {
      ambiguousStockLedgerResult = await recordStockMovement({
        createdBy:ownerId,
        productId:ambiguousMovementAckProduct._id,
        quantityChange:3,
        unit:"PCS",
        sourceType:"manual",
        movementType:"manual_adjustment",
        reference:ambiguousMovementAckReference,
        note:"Ambiguous stock ledger save test"
      });
    } finally {
      StockMovement.prototype.save = originalStockMovementSave;
    }

    assert.equal(stockMovementAcknowledgementLost, true, "The stock ledger insert must commit before its acknowledgement is lost.");
    assert.equal(ambiguousStockLedgerResult.movement.quantityBefore, 5);
    assert.equal(ambiguousStockLedgerResult.movement.quantityAfter, 8);
    const [ambiguousMovementProductAfter, ambiguousMovementLedgerAfter, pendingMovementProductAfter] = await Promise.all([
      Product.findOne({ _id: ambiguousMovementAckProduct._id, createdBy: ownerId }).lean(),
      StockMovement.find({ productId: ambiguousMovementAckProduct._id, createdBy: ownerId }).lean(),
      Product.findOne({ _id: ambiguousMovementAckProduct._id, createdBy: ownerId }).select("+pendingStockMutations").lean()
    ]);
    assert.equal(ambiguousMovementProductAfter.quantity, 8);
    assert.equal(ambiguousMovementLedgerAfter.length, 1);
    assert.equal(pendingMovementProductAfter.pendingStockMutations.length, 0);

    // Exercise the real stock-recovery alert path: both the Mongoose save and
    // raw insert fallback fail, then the exact product compensation is rejected.
    // The recovery issue must retain the pending operation ID for safe retry.
    const failedStockRecoveryProduct = await Product.create({
      productName:"Failed Stock Ledger Recovery "+suffix,
      productCode:"ITSTOCKRECOVERY-"+suffix,
      rate:10,
      quantity:7,
      stockUnit:"PCS",
      createdBy:ownerId
    });
    const failedStockRecoveryReference="ITSTOCKRECOVERY-"+suffix;
    const originalStockSaveForRecovery=StockMovement.prototype.save;
    const originalStockInsertForRecovery=StockMovement.collection.insertOne;
    const originalProductUpdateForRecovery=Product.findOneAndUpdate;
    let stockSaveFailureInjected=false;
    let rawStockInsertFailureInjected=false;
    let stockQuantityRollbackFailureInjected=false;
    StockMovement.prototype.save=function(...args){
      if(this.reference===failedStockRecoveryReference){
        stockSaveFailureInjected=true;
        return Promise.reject(new Error("Injected stock movement model save failure."));
      }
      return originalStockSaveForRecovery.apply(this,args);
    };
    StockMovement.collection.insertOne=function(document,...args){
      if(document?.reference===failedStockRecoveryReference){
        rawStockInsertFailureInjected=true;
        return Promise.reject(new Error("Injected raw stock movement insert failure."));
      }
      return originalStockInsertForRecovery.apply(this,[document,...args]);
    };
    Product.findOneAndUpdate=function(filter,update,options){
      if(
        String(filter?._id||"")===String(failedStockRecoveryProduct._id)
        && filter?.["pendingStockMutations.operationId"]
        && Number(update?.$inc?.quantity)<0
        && update?.$pull?.pendingStockMutations
      ){
        stockQuantityRollbackFailureInjected=true;
        return Promise.resolve(null);
      }
      return originalProductUpdateForRecovery.apply(this,arguments);
    };

    let failedStockRecoveryError=null;
    try{
      await recordStockMovement({
        createdBy:ownerId,
        productId:failedStockRecoveryProduct._id,
        quantityChange:1,
        unit:"PCS",
        sourceType:"manual",
        movementType:"manual_adjustment",
        reference:failedStockRecoveryReference,
        note:"Force stock recovery issue creation"
      });
    }catch(error){
      failedStockRecoveryError=error;
    }finally{
      StockMovement.prototype.save=originalStockSaveForRecovery;
      StockMovement.collection.insertOne=originalStockInsertForRecovery;
      Product.findOneAndUpdate=originalProductUpdateForRecovery;
    }

    assert.equal(stockSaveFailureInjected,true);
    assert.equal(rawStockInsertFailureInjected,true);
    assert.equal(stockQuantityRollbackFailureInjected,true);
    assert.equal(failedStockRecoveryError?.recoveryActionRequired,true);
    assert.equal(failedStockRecoveryError?.recoveryLogged,true);
    assert.ok(failedStockRecoveryError?.recoveryIssueId);
    const [failedStockRecoveryIssue,failedStockRecoveryProductAfter] = await Promise.all([
      FinancialRecoveryIssue.findOne({_id:failedStockRecoveryError.recoveryIssueId,createdBy:ownerId}).lean(),
      Product.findOne({_id:failedStockRecoveryProduct._id,createdBy:ownerId}).select("+pendingStockMutations").lean()
    ]);
    assert.ok(failedStockRecoveryIssue,"A failed stock quantity rollback must create a recovery issue.");
    assert.equal(failedStockRecoveryIssue.operation,"stock-movement");
    assert.ok(failedStockRecoveryIssue.requestId,"The stock issue must preserve its exact operation ID.");
    assert.equal(failedStockRecoveryProductAfter.quantity,8,"The deliberately failed inverse write leaves the recorded quantity for reconciliation.");
    assert.equal(failedStockRecoveryProductAfter.pendingStockMutations.length,1);
    assert.equal(failedStockRecoveryProductAfter.pendingStockMutations[0].operationId,failedStockRecoveryIssue.requestId);

    const failedStockRetryResponse=await request(
      `/financial-recovery-issues/${failedStockRecoveryIssue._id}/retry-stock-movement`,
      {method:"POST"}
    );
    assert.equal(failedStockRetryResponse.response.status,200,JSON.stringify(failedStockRetryResponse.payload));
    const [failedStockRecoveryProductAfterRetry,failedStockRecoveryLedgerAfterRetry,failedStockRecoveryIssueAfterRetry]=await Promise.all([
      Product.findOne({_id:failedStockRecoveryProduct._id,createdBy:ownerId}).select("+pendingStockMutations").lean(),
      StockMovement.find({productId:failedStockRecoveryProduct._id,createdBy:ownerId}).lean(),
      FinancialRecoveryIssue.findOne({_id:failedStockRecoveryIssue._id,createdBy:ownerId}).lean()
    ]);
    assert.equal(failedStockRecoveryProductAfterRetry.quantity,8,"Retry must not add or remove stock a second time.");
    assert.equal(failedStockRecoveryProductAfterRetry.pendingStockMutations.length,0);
    assert.equal(failedStockRecoveryLedgerAfterRetry.length,1);
    assert.equal(failedStockRecoveryLedgerAfterRetry[0].reference,failedStockRecoveryReference);
    assert.equal(failedStockRecoveryLedgerAfterRetry[0].operationId,failedStockRecoveryIssue.requestId);
    assert.equal(failedStockRecoveryIssueAfterRetry.status,"Resolved");

    // A duplicate response without a matching ledger row must not be treated
    // as proof that the stock movement was saved.
    const duplicateStockProduct=await Product.create({
      productName:"Duplicate Stock Ledger Verification "+suffix,
      productCode:"ITSTOCKDUPVERIFY-"+suffix,
      rate:10,
      quantity:4,
      stockUnit:"PCS",
      createdBy:ownerId
    });
    const duplicateStockReference="ITSTOCKDUPVERIFY-"+suffix;
    const originalDuplicateStockSave=StockMovement.prototype.save;
    const originalDuplicateStockInsert=StockMovement.collection.insertOne;
    let duplicateStockSaveInjected=false;
    let duplicateStockInsertInjected=false;
    StockMovement.prototype.save=function(...args){
      if(this.reference===duplicateStockReference){
        duplicateStockSaveInjected=true;
        return Promise.reject(new Error("Injected stock ledger save failure before persistence."));
      }
      return originalDuplicateStockSave.apply(this,args);
    };
    StockMovement.collection.insertOne=function(document,...args){
      if(document?.reference===duplicateStockReference){
        duplicateStockInsertInjected=true;
        const duplicateError=new Error("Injected duplicate-key response without a matching stock row.");
        duplicateError.code=11000;
        return Promise.reject(duplicateError);
      }
      return originalDuplicateStockInsert.apply(this,[document,...args]);
    };
    let duplicateStockRecoveryError=null;
    try{
      await recordStockMovement({
        createdBy:ownerId,
        productId:duplicateStockProduct._id,
        quantityChange:1,
        unit:"PCS",
        sourceType:"manual",
        movementType:"manual_adjustment",
        reference:duplicateStockReference,
        note:"Unverified duplicate stock ledger test"
      });
    }catch(error){
      duplicateStockRecoveryError=error;
    }finally{
      StockMovement.prototype.save=originalDuplicateStockSave;
      StockMovement.collection.insertOne=originalDuplicateStockInsert;
    }
    assert.equal(duplicateStockSaveInjected,true);
    assert.equal(duplicateStockInsertInjected,true);
    assert.equal(duplicateStockRecoveryError?.recoveryActionRequired,true);
    assert.equal(duplicateStockRecoveryError?.recoveryLogged,true);
    const duplicateStockRecoveryIssue=await FinancialRecoveryIssue.findOne({
      _id:duplicateStockRecoveryError.recoveryIssueId,
      createdBy:ownerId
    }).lean();
    assert.ok(duplicateStockRecoveryIssue);
    assert.equal(duplicateStockRecoveryIssue.operation,"stock-movement");
    assert.ok(duplicateStockRecoveryIssue.requestId);
    const duplicateStockPending=await Product.findOne({
      _id:duplicateStockProduct._id,
      createdBy:ownerId
    }).select("+pendingStockMutations").lean();
    assert.equal(duplicateStockPending.quantity,5);
    assert.equal(duplicateStockPending.pendingStockMutations.length,1);
    assert.equal(duplicateStockPending.pendingStockMutations[0].operationId,duplicateStockRecoveryIssue.requestId);
    assert.equal(await StockMovement.exists({productId:duplicateStockProduct._id,createdBy:ownerId}),null);

    const duplicateStockRetry=await request(
      `/financial-recovery-issues/${duplicateStockRecoveryIssue._id}/retry-stock-movement`,
      {method:"POST"}
    );
    assert.equal(duplicateStockRetry.response.status,200,JSON.stringify(duplicateStockRetry.payload));
    const [duplicateStockProductAfter,duplicateStockLedgerAfter]=await Promise.all([
      Product.findOne({_id:duplicateStockProduct._id,createdBy:ownerId}).lean(),
      StockMovement.find({productId:duplicateStockProduct._id,createdBy:ownerId}).lean()
    ]);
    assert.equal(duplicateStockProductAfter.quantity,5,"Retry must not apply the stock quantity a second time.");
    assert.equal(duplicateStockLedgerAfter.length,1);
    assert.equal(duplicateStockLedgerAfter[0].operationId,duplicateStockRecoveryIssue.requestId);

    // A process may stop after the product quantity update but before writing
    // StockMovement. Reconciliation rebuilds that ledger row from the durable
    // pending marker and then removes the marker.
    const interruptedStockProduct = await Product.create({
      productName:"Interrupted Stock Reconciliation "+suffix,
      productCode:"ITSTOCKREBUILD-"+suffix,
      rate:10,
      quantity:14,
      stockUnit:"PCS",
      createdBy:ownerId
    });
    const interruptedStockOperationId=new mongoose.Types.ObjectId().toString();
    const interruptedStockMovementId=new mongoose.Types.ObjectId();
    const secondInterruptedStockOperationId=new mongoose.Types.ObjectId().toString();
    const secondInterruptedStockMovementId=new mongoose.Types.ObjectId();
    const interruptedStockRecordedAt=new Date("2026-10-08T19:00:00.000Z");
    const interruptedStockRecoveryIssue=await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"stock-movement",
      requestId:interruptedStockOperationId,
      summary:"An interrupted stock operation needs its ledger restored.",
      productIds:[interruptedStockProduct._id],
      recoveryFailures:[{
        step:"restore-stock-quantity",
        entityType:"product",
        entityId:String(interruptedStockProduct._id),
        message:"Stock movement was not written before the process stopped."
      }]
    });
    const secondInterruptedStockRecoveryIssue=await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"stock-movement",
      requestId:secondInterruptedStockOperationId,
      summary:"A second interrupted stock operation needs its ledger restored.",
      productIds:[interruptedStockProduct._id],
      recoveryFailures:[{
        step:"restore-stock-quantity",
        entityType:"product",
        entityId:String(interruptedStockProduct._id),
        message:"Second stock movement was not written before the process stopped."
      }]
    });
    await Product.collection.updateOne(
      {_id:interruptedStockProduct._id,createdBy:ownerId},
      {$push:{pendingStockMutations:{$each:[
        {
          operationId:interruptedStockOperationId,
          movementId:interruptedStockMovementId,
          quantityChange:2,
          quantityBefore:10,
          quantityAfter:12,
          activateTracking:false,
          previousTrackInventory:false,
          previousStockUnit:"PCS",
          previousTrackInventoryStartedAt:null,
          previousLastStockMutationId:"",
          productName:interruptedStockProduct.productName,
          productCode:interruptedStockProduct.productCode,
          movementType:"manual_adjustment",
          sourceType:"manual",
          sourceId:null,
          sourceItemId:null,
          reference:"ITSTOCKREBUILD-"+suffix,
          unit:"PCS",
          note:"Simulated process interruption after product update",
          recordedAt:interruptedStockRecordedAt
        },
        {
          operationId:secondInterruptedStockOperationId,
          movementId:secondInterruptedStockMovementId,
          quantityChange:2,
          quantityBefore:12,
          quantityAfter:14,
          activateTracking:false,
          previousTrackInventory:false,
          previousStockUnit:"PCS",
          previousTrackInventoryStartedAt:null,
          previousLastStockMutationId:interruptedStockOperationId,
          productName:interruptedStockProduct.productName,
          productCode:interruptedStockProduct.productCode,
          movementType:"manual_adjustment",
          sourceType:"manual",
          sourceId:null,
          sourceItemId:null,
          reference:"ITSTOCKREBUILD2-"+suffix,
          unit:"PCS",
          note:"Second simulated process interruption after product update",
          recordedAt:interruptedStockRecordedAt
        }
      ]}}}
    );

    const manualStockResolveBeforeRetry=await request(
      `/financial-recovery-issues/${interruptedStockRecoveryIssue._id}/resolve`,
      {
        method:"PATCH",
        body:{resolutionNote:"Checked stock levels and history before closure."}
      }
    );
    assert.equal(manualStockResolveBeforeRetry.response.status,409,"A pending stock marker must be reconciled before manual resolution.");
    assert.match(manualStockResolveBeforeRetry.payload.message,/Retry stock recovery/i);

    const stockRetryResponse=await request(
      `/financial-recovery-issues/${interruptedStockRecoveryIssue._id}/retry-stock-movement`,
      {method:"POST"}
    );
    assert.equal(stockRetryResponse.response.status,200,JSON.stringify(stockRetryResponse.payload));
    assert.match(stockRetryResponse.payload.message,/product quantity was not changed again/i);
    assert.ok(stockRetryResponse.payload.reconciliation.movementsRebuilt>=1);
    const [rebuiltStockMovement,interruptedStockAfterFirstRetry,firstIssueAfterRetry,secondIssueBeforeRetry] = await Promise.all([
      StockMovement.findOne({_id:interruptedStockMovementId,createdBy:ownerId}).lean(),
      Product.findOne({_id:interruptedStockProduct._id,createdBy:ownerId}).select("+pendingStockMutations").lean(),
      FinancialRecoveryIssue.findOne({_id:interruptedStockRecoveryIssue._id}).lean(),
      FinancialRecoveryIssue.findOne({_id:secondInterruptedStockRecoveryIssue._id}).lean()
    ]);
    assert.ok(rebuiltStockMovement,"Stock recovery must recreate the missing ledger entry.");
    assert.equal(rebuiltStockMovement.quantityBefore,10);
    assert.equal(rebuiltStockMovement.quantityAfter,12);
    assert.equal(interruptedStockAfterFirstRetry.quantity,14,"Recovery must not apply the quantity change a second time.");
    assert.equal(interruptedStockAfterFirstRetry.pendingStockMutations.length,1,"A different pending operation on the same product must remain untouched.");
    assert.equal(firstIssueAfterRetry.status,"Resolved","The exact recovered stock operation should resolve independently.");
    assert.equal(secondIssueBeforeRetry.status,"Open","The unrelated pending operation must remain open.");

    const secondStockRetryResponse=await request(
      `/financial-recovery-issues/${secondInterruptedStockRecoveryIssue._id}/retry-stock-movement`,
      {method:"POST"}
    );
    assert.equal(secondStockRetryResponse.response.status,200,JSON.stringify(secondStockRetryResponse.payload));
    const [secondRebuiltStockMovement,interruptedStockAfterSecondRetry] = await Promise.all([
      StockMovement.findOne({_id:secondInterruptedStockMovementId,createdBy:ownerId}).lean(),
      Product.findOne({_id:interruptedStockProduct._id,createdBy:ownerId}).select("+pendingStockMutations").lean()
    ]);
    assert.ok(secondRebuiltStockMovement,"The second stock operation must be rebuilt independently.");
    assert.equal(secondRebuiltStockMovement.quantityBefore,12);
    assert.equal(secondRebuiltStockMovement.quantityAfter,14);
    assert.equal(interruptedStockAfterSecondRetry.quantity,14);
    assert.equal(interruptedStockAfterSecondRetry.pendingStockMutations.length,0);
    const ledgerSavedButIssueOpen = await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"stock-movement",
      requestId:interruptedStockOperationId,
      summary:"A ledger entry exists but the recovery issue was not closed.",
      productIds:[interruptedStockProduct._id],
      recoveryFailures:[{
        step:"reconcile-pending-stock-movement",
        entityType:"product",
        entityId:String(interruptedStockProduct._id),
        message:"The process stopped before the issue status update."
      }]
    });
    const finishLedgerAcknowledgement=await request(
      `/financial-recovery-issues/${ledgerSavedButIssueOpen._id}/retry-stock-movement`,
      {method:"POST"}
    );
    assert.equal(finishLedgerAcknowledgement.response.status,200,JSON.stringify(finishLedgerAcknowledgement.payload));
    assert.match(finishLedgerAcknowledgement.payload.message,/already saved/i);
    assert.equal((await FinancialRecoveryIssue.findOne({_id:ledgerSavedButIssueOpen._id}).lean()).status,"Resolved");

    const otherOwnerStockRetry=await request(
      `/financial-recovery-issues/${interruptedStockRecoveryIssue._id}/retry-stock-movement`,
      {method:"POST",token:otherOwnerToken}
    );
    assert.equal(otherOwnerStockRetry.response.status,404,"Another business must not retry a stock operation it does not own.");
    const [resolvedStockRecoveryIssue,resolvedSecondStockRecoveryIssue]=await Promise.all([
      FinancialRecoveryIssue.findOne({_id:interruptedStockRecoveryIssue._id}).lean(),
      FinancialRecoveryIssue.findOne({_id:secondInterruptedStockRecoveryIssue._id}).lean()
    ]);
    assert.equal(resolvedStockRecoveryIssue.status,"Resolved");
    assert.equal(resolvedSecondStockRecoveryIssue.status,"Resolved");
    assert.match(resolvedStockRecoveryIssue.resolutionNote,/movement history was restored/i);
    assert.equal((await StockMovement.findOne({_id:secondInterruptedStockMovementId,createdBy:ownerId}).lean()).operationId,secondInterruptedStockOperationId);
    assert.match(resolvedSecondStockRecoveryIssue.resolutionNote,/movement history was restored/i);

    const otherOwnerRecoveryIssues = await request("/financial-recovery-issues?status=All", { token: otherOwnerToken });
    assert.equal(otherOwnerRecoveryIssues.response.status, 200, JSON.stringify(otherOwnerRecoveryIssues.payload));
    assert.equal(
      otherOwnerRecoveryIssues.payload.issues.some(issue => String(issue._id) === String(recoveryIssue._id)),
      false,
      "Recovery issues must not leak across business owners."
    );

    const shortResolutionNote = await request("/financial-recovery-issues/" + recoveryIssue._id + "/resolve", {
      method: "PATCH",
      body: { resolutionNote: "fixed" }
    });
    assert.equal(shortResolutionNote.response.status, 400, "Resolution requires a meaningful reconciliation note.");

    const correctedRecoveryProduct = await Product.findOneAndUpdate(
      { _id: recoveryProduct._id, createdBy: ownerId },
      { $set: { quantity: 10 } },
      { new: true }
    );
    assert.equal(correctedRecoveryProduct.quantity, 10, "Correct the deliberately introduced stock discrepancy before resolving its alert.");

    const resolvedRecoveryIssue = await request("/financial-recovery-issues/" + recoveryIssue._id + "/resolve", {
      method: "PATCH",
      body: { resolutionNote: "Physical stock discrepancy was investigated and corrected." }
    });
    assert.equal(resolvedRecoveryIssue.response.status, 200, JSON.stringify(resolvedRecoveryIssue.payload));
    assert.equal(resolvedRecoveryIssue.payload.issue.status, "Resolved");
    assert.equal(resolvedRecoveryIssue.payload.issue.resolvedBy, String(ownerId));

    const openRecoveryIssuesAfterResolve = await request("/financial-recovery-issues?status=Open");
    assert.equal(openRecoveryIssuesAfterResolve.response.status, 200);
    assert.equal(
      openRecoveryIssuesAfterResolve.payload.issues.some(issue => String(issue._id) === String(recoveryIssue._id)),
      false,
      "A reconciled issue must no longer appear in the open queue."
    );

    // Bulk-payment recovery also needs a durable issue if one invoice cannot be
    // compensated after a later batch write fails.
    const bulkRecoveryReference = "ITBULKREC-" + suffix;
    const originalPaymentLogSaveForRecovery = PaymentLog.prototype.save;
    const originalPaymentLogDeleteForRecovery = PaymentLog.deleteOne;
    const originalOrderUpdateForRecovery = Order.findOneAndUpdate;
    let recoveryPaymentLogFailureInjected = false;
    let bulkLogCleanupFailureInjected = false;
    let bulkCompensationFailureInjected = false;

    PaymentLog.prototype.save = function (...args) {
      if (this.reference === bulkRecoveryReference) {
        recoveryPaymentLogFailureInjected = true;
        return originalPaymentLogSaveForRecovery.apply(this, args).then(() => {
          throw new Error("Injected bulk PaymentLog insert acknowledgement loss.");
        });
      }
      return originalPaymentLogSaveForRecovery.apply(this, args);
    };

    PaymentLog.deleteOne = function (filter, ...args) {
      if (!bulkLogCleanupFailureInjected && filter?.userId && String(filter.userId) === String(ownerId)) {
        bulkLogCleanupFailureInjected = true;
        return Promise.reject(new Error("Injected bulk PaymentLog compensation failure."));
      }
      return originalPaymentLogDeleteForRecovery.apply(this, [filter, ...args]);
    };

    Order.findOneAndUpdate = function (filter, update, options) {
      if (
        String(filter?._id || "") === String(fallbackInvoiceOneId)
        && filter?.["payments._id"]
        && update?.$pull?.payments
      ) {
        bulkCompensationFailureInjected = true;
        return Promise.resolve(null);
      }
      return originalOrderUpdateForRecovery.apply(this, arguments);
    };

    let failedBulkRecovery;
    try {
      failedBulkRecovery = await withStandaloneFallback(() => request("/order/orders/payments/bulk", {
        method: "PUT",
        body: {
          method: "UPI",
          amount: 20,
          amountReference: bulkRecoveryReference,
          splitType: "custom",
          paymentDate: "2026-10-08T17:00:00.000Z",
          updates: [
            { orderId: fallbackInvoiceOneId, amount: 10 },
            { orderId: fallbackInvoiceTwoId, amount: 10 }
          ]
        }
      }));
    } finally {
      PaymentLog.prototype.save = originalPaymentLogSaveForRecovery;
      PaymentLog.deleteOne = originalPaymentLogDeleteForRecovery;
      Order.findOneAndUpdate = originalOrderUpdateForRecovery;
    }

    assert.equal(recoveryPaymentLogFailureInjected, true, "The bulk batch log write must commit before its acknowledgement is lost.");
    assert.equal(bulkLogCleanupFailureInjected, true, "The committed batch log compensation must fail.");
    assert.equal(bulkCompensationFailureInjected, true, "One invoice allocation's compensation must fail.");
    assert.equal(failedBulkRecovery.response.status, 500, JSON.stringify(failedBulkRecovery.payload));
    assert.equal(failedBulkRecovery.payload.recoveryActionRequired, true);
    assert.equal(failedBulkRecovery.payload.recoveryLogged, true);
    assert.match(failedBulkRecovery.payload.message, /do not repeat this payment/i);
    assert.ok(failedBulkRecovery.payload.recoveryIssueId);

    const [bulkRecoveryOrderOne, bulkRecoveryOrderTwo, missingBulkLog, reservedRecoveryReference] = await Promise.all([
      Order.findOne({ _id: fallbackInvoiceOneId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: fallbackInvoiceTwoId, createdBy: ownerId }).lean(),
      PaymentLog.findOne({ userId: ownerId, reference: bulkRecoveryReference }).lean(),
      PaymentReference.findOne({ createdBy: ownerId, reference: bulkRecoveryReference }).lean()
    ]);
    assert.equal(round2(bulkRecoveryOrderOne.paidAmount), 60, "The unresolved allocation must remain visible for reconciliation.");
    assert.equal(round2(bulkRecoveryOrderOne.dueAmount), 40);
    assert.equal(bulkRecoveryOrderOne.payments.length, 2);
    assert.equal(round2(bulkRecoveryOrderTwo.paidAmount), 50, "The other invoice's successful compensation must be complete.");
    assert.equal(round2(bulkRecoveryOrderTwo.dueAmount), 50);
    assert.equal(bulkRecoveryOrderTwo.payments.length, 1);
    assert.ok(missingBulkLog, "The committed-but-unacknowledged batch log must remain visible when its compensation fails.");
    assert.ok(reservedRecoveryReference, "Keep the reference reserved when rollback is incomplete to prevent unsafe reuse.");

    const bulkRecoveryIssuesResponse = await request("/financial-recovery-issues?status=Open");
    assert.equal(bulkRecoveryIssuesResponse.response.status, 200);
    const bulkRecoveryIssue = bulkRecoveryIssuesResponse.payload.issues.find(issue =>
      issue.operation === "bulk-payment"
      && (issue.invoiceIds || []).some(id => String(id) === String(fallbackInvoiceOneId))
    );
    assert.ok(bulkRecoveryIssue, "An incomplete bulk rollback must produce an open recovery issue.");
    assert.equal(String(bulkRecoveryIssue._id), failedBulkRecovery.payload.recoveryIssueId);
    assert.ok((bulkRecoveryIssue.recoveryFailures || []).some(failure =>
      failure.step === "remove-invoice-payment"
      && String(failure.entityId) === String(fallbackInvoiceOneId)
    ));
    assert.equal(bulkRecoveryIssue.paymentAllocations.length, 2);
    assert.ok(bulkRecoveryIssue.paymentLogId);
    assert.ok(bulkRecoveryIssue.paymentReferenceId);
    assert.equal(bulkRecoveryIssue.paymentReference, bulkRecoveryReference);
    assert.equal(String(bulkRecoveryIssue.paymentLogId), String(missingBulkLog._id));

    const manualBulkResolveBeforeRetry=await request(
      `/financial-recovery-issues/${bulkRecoveryIssue._id}/resolve`,
      {method:"PATCH",body:{resolutionNote:"Checked payment allocations and invoice balances."}}
    );
    assert.equal(manualBulkResolveBeforeRetry.response.status,409);
    assert.match(manualBulkResolveBeforeRetry.payload.message,/Retry bulk payment cleanup/i);

    // A retry that still cannot remove the exact invoice payment must keep the
    // batch log, reference reservation and recovery issue intact for another attempt.
    const originalOrderUpdateForBlockedBulkRetry=Order.findOneAndUpdate;
    let blockedBulkRetryAttempted=false;
    Order.findOneAndUpdate=function(filter,update,options){
      if(
        String(filter?._id||"")===String(fallbackInvoiceOneId)
        && (
          (filter?.payments?.$elemMatch?.amountReference===bulkRecoveryReference && update?.$pull?.payments)
          || (update?.$push?.paymentHistory?.action==="deleted" && Array.isArray(update?.$set?.payments))
        )
      ){
        blockedBulkRetryAttempted=true;
        return Promise.resolve(null);
      }
      return originalOrderUpdateForBlockedBulkRetry.apply(this,arguments);
    };
    let blockedBulkRetry;
    try{
      blockedBulkRetry=await request(
        `/financial-recovery-issues/${bulkRecoveryIssue._id}/retry-bulk-payment`,
        {method:"POST"}
      );
    }finally{
      Order.findOneAndUpdate=originalOrderUpdateForBlockedBulkRetry;
    }
    assert.equal(blockedBulkRetryAttempted,true);
    assert.equal(blockedBulkRetry.response.status,503,JSON.stringify(blockedBulkRetry.payload));
    const [issueAfterBlockedRetry,logAfterBlockedRetry,referenceAfterBlockedRetry,paymentAfterBlockedRetry]=await Promise.all([
      FinancialRecoveryIssue.findOne({_id:bulkRecoveryIssue._id,createdBy:ownerId}).lean(),
      PaymentLog.findOne({_id:bulkRecoveryIssue.paymentLogId,userId:ownerId}).lean(),
      PaymentReference.findOne({_id:bulkRecoveryIssue.paymentReferenceId,createdBy:ownerId}).lean(),
      Order.exists({_id:fallbackInvoiceOneId,createdBy:ownerId,"payments.amountReference":bulkRecoveryReference})
    ]);
    assert.equal(issueAfterBlockedRetry.status,"Open");
    assert.ok(logAfterBlockedRetry,"Do not delete the batch log while any exact invoice payment remains.");
    assert.ok(referenceAfterBlockedRetry,"Keep the original reference reserved until the batch is fully compensated.");
    assert.ok(paymentAfterBlockedRetry,"A failed retry must leave the outstanding payment visible.");

    // Make stale customer totals visible: successful recovery must rebuild them
    // from the saved invoices before it removes the recovery log and reservation.
    await Client.updateOne(
      {_id:clientId,createdBy:ownerId},
      {$set:{totalPaid:99999,pendingPayments:99999,outstanding_balance:99999}}
    );

    const originalOrderUpdateForBulkRetryAck=Order.findOneAndUpdate;
    const originalPaymentLogDeleteForBulkRetryAck=PaymentLog.deleteOne;
    const originalPaymentReferenceDeleteForBulkRetryAck=PaymentReference.deleteOne;
    const recoveryAllocationOne=bulkRecoveryIssue.paymentAllocations.find(
      item=>String(item.invoiceId)===String(fallbackInvoiceOneId)
    );
    assert.ok(recoveryAllocationOne,"The recovery issue must retain the exact first invoice allocation.");
    let bulkRetryRevisionConflictInjected=false;
    let bulkRetryInvoiceAcknowledgementLost=false;
    let bulkRetryLogAcknowledgementLost=false;
    let bulkRetryReferenceAcknowledgementLost=false;
    Order.findOneAndUpdate=async function(filter,update,options){
      const isRecoveryPaymentRemoval=
        String(filter?._id||"")===String(fallbackInvoiceOneId)
        && update?.$push?.paymentHistory?.action==="deleted"
        && Array.isArray(update?.$set?.payments);
      const isLegacyRecoveryPaymentRemoval=
        String(filter?._id||"")===String(fallbackInvoiceOneId)
        && filter?.payments?.$elemMatch?.amountReference===bulkRecoveryReference
        && update?.$pull?.payments;
      if(isRecoveryPaymentRemoval&&!bulkRetryRevisionConflictInjected){
        bulkRetryRevisionConflictInjected=true;
        const invoiceBeforeConcurrentEdit=await Order.findOne({
          _id:fallbackInvoiceOneId,createdBy:ownerId
        }).lean();
        const retainedPayment=(invoiceBeforeConcurrentEdit.payments||[]).find(
          payment=>String(payment._id)!==String(recoveryAllocationOne.paymentId)
        );
        assert.ok(retainedPayment,"The invoice must retain its original payment while the batch allocation is recovered.");
        const concurrentPaymentDate=new Date("2026-12-31T23:59:00.000Z");
        const revisedRetainedPayment={
          ...retainedPayment,
          paymentDate:concurrentPaymentDate
        };
        const concurrentEdit=await originalOrderUpdateForBulkRetryAck.call(
          this,
          {
            _id:fallbackInvoiceOneId,
            createdBy:ownerId,
            updatedAt:invoiceBeforeConcurrentEdit.updatedAt,
            dueAmount:invoiceBeforeConcurrentEdit.dueAmount
          },
          {
            $set:{
              payments:(invoiceBeforeConcurrentEdit.payments||[]).map(payment=>
                String(payment._id)===String(retainedPayment._id)
                  ?revisedRetainedPayment
                  :payment
              ),
              lastPaymentDate:concurrentPaymentDate
            },
            $push:{
              paymentHistory:{
                action:"edited",
                paymentId:retainedPayment._id,
                effectiveAt:concurrentPaymentDate,
                recordedAt:concurrentPaymentDate,
                actor:ownerId,
                before:{
                  amount:retainedPayment.amount,
                  paymentDate:retainedPayment.paymentDate,
                  method:retainedPayment.method,
                  amountReference:retainedPayment.amountReference,
                  processedBy:retainedPayment.processedBy||null
                },
                after:{
                  amount:revisedRetainedPayment.amount,
                  paymentDate:revisedRetainedPayment.paymentDate,
                  method:revisedRetainedPayment.method,
                  amountReference:revisedRetainedPayment.amountReference,
                  processedBy:revisedRetainedPayment.processedBy||null
                }
              }
            }
          },
          {new:true}
        );
        assert.ok(concurrentEdit,"The simulated concurrent payment edit must commit.");
        assert.notEqual(
          new Date(concurrentEdit.updatedAt).getTime(),
          new Date(invoiceBeforeConcurrentEdit.updatedAt).getTime(),
          "A concurrent invoice edit must advance the revision used by recovery."
        );
        // The stale recovery write must now fail its updatedAt compare-and-swap.
        return originalOrderUpdateForBulkRetryAck.apply(this,arguments);
      }
      if((isRecoveryPaymentRemoval||isLegacyRecoveryPaymentRemoval)&&!bulkRetryInvoiceAcknowledgementLost){
        bulkRetryInvoiceAcknowledgementLost=true;
        return originalOrderUpdateForBulkRetryAck.apply(this,arguments).then(()=>{
          throw new Error("Injected bulk retry invoice cleanup acknowledgement loss.");
        });
      }
      return originalOrderUpdateForBulkRetryAck.apply(this,arguments);
    };
    PaymentLog.deleteOne=function(filter,...args){
      if(!bulkRetryLogAcknowledgementLost&&String(filter?._id||"")===String(bulkRecoveryIssue.paymentLogId)){
        bulkRetryLogAcknowledgementLost=true;
        return originalPaymentLogDeleteForBulkRetryAck.apply(this,[filter,...args]).then(()=>{
          throw new Error("Injected bulk retry log deletion acknowledgement loss.");
        });
      }
      return originalPaymentLogDeleteForBulkRetryAck.apply(this,[filter,...args]);
    };
    PaymentReference.deleteOne=function(filter,...args){
      if(!bulkRetryReferenceAcknowledgementLost&&String(filter?._id||"")===String(bulkRecoveryIssue.paymentReferenceId)){
        bulkRetryReferenceAcknowledgementLost=true;
        return originalPaymentReferenceDeleteForBulkRetryAck.apply(this,[filter,...args]).then(()=>{
          throw new Error("Injected bulk retry reference deletion acknowledgement loss.");
        });
      }
      return originalPaymentReferenceDeleteForBulkRetryAck.apply(this,[filter,...args]);
    };

    let bulkPaymentRetry;
    try{
      bulkPaymentRetry=await request(
        `/financial-recovery-issues/${bulkRecoveryIssue._id}/retry-bulk-payment`,
        {method:"POST"}
      );
    }finally{
      Order.findOneAndUpdate=originalOrderUpdateForBulkRetryAck;
      PaymentLog.deleteOne=originalPaymentLogDeleteForBulkRetryAck;
      PaymentReference.deleteOne=originalPaymentReferenceDeleteForBulkRetryAck;
    }
    assert.equal(bulkRetryRevisionConflictInjected,true,"Recovery must retry after a concurrent invoice revision invalidates its stale write.");
    assert.equal(bulkRetryInvoiceAcknowledgementLost,true,"The exact invoice payment must be removed before its acknowledgement is lost.");
    assert.equal(bulkRetryLogAcknowledgementLost,true,"The batch log must be removed before its acknowledgement is lost.");
    assert.equal(bulkRetryReferenceAcknowledgementLost,true,"The reference reservation must be removed before its acknowledgement is lost.");
    assert.equal(bulkPaymentRetry.response.status,200,JSON.stringify(bulkPaymentRetry.payload));
    assert.match(bulkPaymentRetry.payload.message,/No new payment was processed/i);
    const [bulkOrderOneAfterRetry,bulkOrderTwoAfterRetry,bulkLogAfterRetry,bulkReferenceAfterRetry,bulkIssueAfterRetry,bulkClientAfterRetry,bulkClientInvoicesAfterRetry]=await Promise.all([
      Order.findOne({_id:fallbackInvoiceOneId,createdBy:ownerId}).lean(),
      Order.findOne({_id:fallbackInvoiceTwoId,createdBy:ownerId}).lean(),
      PaymentLog.findOne({_id:bulkRecoveryIssue.paymentLogId,userId:ownerId}).lean(),
      PaymentReference.findOne({_id:bulkRecoveryIssue.paymentReferenceId,createdBy:ownerId}).lean(),
      FinancialRecoveryIssue.findOne({_id:bulkRecoveryIssue._id,createdBy:ownerId}).lean(),
      Client.findOne({_id:clientId,createdBy:ownerId}).lean(),
      Order.find({clientId,createdBy:ownerId,status:{$ne:"Cancelled"}}).select("dueAmount paidAmount").lean()
    ]);
    assert.equal(round2(bulkOrderOneAfterRetry.paidAmount),50);
    assert.equal(round2(bulkOrderOneAfterRetry.dueAmount),50);
    assert.equal(bulkOrderOneAfterRetry.payments.length,1);
    if(bulkRetryRevisionConflictInjected){
      assert.equal(
        bulkOrderOneAfterRetry.lastPaymentDate?.toISOString(),
        "2026-12-31T23:59:00.000Z",
        "A concurrent edit to the retained payment must survive recovery's retry."
      );
      const recoveredPaymentHistory=(bulkOrderOneAfterRetry.paymentHistory||[]).filter(
        event=>String(event.paymentId)===String(recoveryAllocationOne.paymentId)
      );
      assert.ok(recoveredPaymentHistory.some(event=>event.action==="added"),
        "Keep the original payment event in the invoice audit trail.");
      assert.ok(recoveredPaymentHistory.some(event=>event.action==="deleted"),
        "Record a compensating deletion instead of erasing the payment audit trail.");
    }
    const remainingBulkPaymentDates=(bulkOrderOneAfterRetry.payments||[])
      .map(payment=>new Date(payment.paymentDate||payment.createdAt))
      .filter(date=>!Number.isNaN(date.getTime()));
    const expectedBulkPaymentDate=remainingBulkPaymentDates.length
      ?new Date(Math.max(...remainingBulkPaymentDates.map(date=>date.getTime())))
      :null;
    assert.equal(
      bulkOrderOneAfterRetry.lastPaymentDate?.toISOString()||null,
      expectedBulkPaymentDate?.toISOString()||null,
      "Bulk recovery must recompute lastPaymentDate from the remaining invoice payments."
    );
    assert.equal(round2(bulkOrderTwoAfterRetry.paidAmount),50);
    assert.equal(round2(bulkOrderTwoAfterRetry.dueAmount),50);
    assert.equal(bulkOrderTwoAfterRetry.payments.length,1);
    const expectedCustomerOutstanding=round2(
      bulkClientInvoicesAfterRetry.reduce((sum,invoice)=>sum+Math.max(0,Number(invoice.dueAmount||0)),0)
    );
    const expectedCustomerPaid=round2(
      bulkClientInvoicesAfterRetry.reduce((sum,invoice)=>sum+Number(invoice.paidAmount||0),0)
    );
    assert.equal(round2(bulkClientAfterRetry.outstanding_balance),expectedCustomerOutstanding,
      "Recovery must rebuild the linked customer's outstanding balance from saved invoices.");
    assert.equal(round2(bulkClientAfterRetry.pendingPayments),expectedCustomerOutstanding,
      "The customer pending-payment total must match the rebuilt outstanding balance.");
    assert.equal(round2(bulkClientAfterRetry.totalPaid),expectedCustomerPaid,
      "The customer received-payment total must match the rebuilt invoice payments.");
    assert.notEqual(bulkClientAfterRetry.outstanding_balance,99999,
      "Recovery must not resolve while stale customer financial totals remain.");
    assert.equal(bulkLogAfterRetry,null);
    assert.equal(bulkReferenceAfterRetry,null);
    assert.equal(bulkIssueAfterRetry.status,"Resolved");

    const otherOwnerBulkRetry=await request(
      `/financial-recovery-issues/${bulkRecoveryIssue._id}/retry-bulk-payment`,
      {method:"POST",token:otherOwnerToken}
    );
    assert.equal(otherOwnerBulkRetry.response.status,404,"Another business must not retry this bulk payment recovery.");

    // Simulate an ambiguous acknowledgement: MongoDB applies the first invoice
    // allocation, then the driver reports a lost acknowledgement to the route.
    // The route must still know the preallocated payment ID and compensate it.
    const ambiguousAppendReference = "ITBULKACK-" + suffix;
    const ambiguousAppendBefore = await Order.findOne({ _id: fallbackInvoiceOneId, createdBy: ownerId }).lean();
    const originalOrderUpdateForAmbiguousAppend = Order.findOneAndUpdate;
    let ambiguousAppendAcknowledgementLost = false;
    Order.findOneAndUpdate = function (filter, update, options) {
      if (
        !ambiguousAppendAcknowledgementLost
        && String(filter?._id || "") === String(fallbackInvoiceOneId)
        && update?.$push?.payments
      ) {
        ambiguousAppendAcknowledgementLost = true;
        return originalOrderUpdateForAmbiguousAppend.apply(this, arguments).then(() => {
          throw new Error("Injected bulk invoice allocation acknowledgement loss.");
        });
      }
      return originalOrderUpdateForAmbiguousAppend.apply(this, arguments);
    };

    let ambiguousAppendResponse;
    try {
      ambiguousAppendResponse = await withStandaloneFallback(() => request("/order/orders/payments/bulk", {
        method: "PUT",
        body: {
          method: "UPI",
          amount: 1,
          amountReference: ambiguousAppendReference,
          splitType: "custom",
          paymentDate: "2026-10-08T18:00:00.000Z",
          updates: [{ orderId: fallbackInvoiceOneId, amount: 1 }]
        }
      }));
    } finally {
      Order.findOneAndUpdate = originalOrderUpdateForAmbiguousAppend;
    }

    assert.equal(ambiguousAppendAcknowledgementLost, true, "The invoice allocation must commit before the acknowledgement is lost.");
    assert.equal(ambiguousAppendResponse.response.status, 400, JSON.stringify(ambiguousAppendResponse.payload));
    const [ambiguousAppendAfter, ambiguousAppendLog, releasedAmbiguousReference, lingeringAmbiguousPayment] = await Promise.all([
      Order.findOne({ _id: fallbackInvoiceOneId, createdBy: ownerId }).lean(),
      PaymentLog.findOne({ userId: ownerId, reference: ambiguousAppendReference }).lean(),
      PaymentReference.findOne({ createdBy: ownerId, reference: ambiguousAppendReference }).lean(),
      Order.exists({ _id: fallbackInvoiceOneId, createdBy: ownerId, "payments.amountReference": ambiguousAppendReference })
    ]);
    assert.equal(ambiguousAppendAfter.payments.length, ambiguousAppendBefore.payments.length, "The acknowledged-lost allocation must be compensated.");
    assert.equal(round2(ambiguousAppendAfter.paidAmount), round2(ambiguousAppendBefore.paidAmount));
    assert.equal(round2(ambiguousAppendAfter.dueAmount), round2(ambiguousAppendBefore.dueAmount));
    assert.equal(ambiguousAppendLog, null, "An ambiguous failed batch must not leave a PaymentLog.");
    assert.equal(releasedAmbiguousReference, null, "Release the reserved payment reference only after successful compensation.");
    assert.equal(lingeringAmbiguousPayment, null, "Do not leave an unlogged invoice allocation behind.");

    // Simulate a bulk PaymentLog insert that commits but loses its acknowledgement.
    const ambiguousLogReference = "ITBULKLOGACK-" + suffix;
    const ambiguousLogBefore = await Order.findOne({ _id: fallbackInvoiceTwoId, createdBy: ownerId }).lean();
    const originalPaymentLogSaveForAmbiguousAck = PaymentLog.prototype.save;
    let ambiguousLogAcknowledgementLost = false;
    PaymentLog.prototype.save = function (...args) {
      if (!ambiguousLogAcknowledgementLost && this.reference === ambiguousLogReference) {
        ambiguousLogAcknowledgementLost = true;
        return originalPaymentLogSaveForAmbiguousAck.apply(this, args).then(() => {
          throw new Error("Injected bulk PaymentLog insert acknowledgement loss.");
        });
      }
      return originalPaymentLogSaveForAmbiguousAck.apply(this, args);
    };

    let ambiguousLogResponse;
    try {
      ambiguousLogResponse = await withStandaloneFallback(() => request("/order/orders/payments/bulk", {
        method: "PUT",
        body: {
          method: "UPI",
          amount: 1,
          amountReference: ambiguousLogReference,
          splitType: "custom",
          paymentDate: "2026-10-08T18:30:00.000Z",
          updates: [{ orderId: fallbackInvoiceTwoId, amount: 1 }]
        }
      }));
    } finally {
      PaymentLog.prototype.save = originalPaymentLogSaveForAmbiguousAck;
    }

    assert.equal(ambiguousLogAcknowledgementLost, true, "The batch log must commit before its acknowledgement is lost.");
    assert.equal(ambiguousLogResponse.response.status, 400, JSON.stringify(ambiguousLogResponse.payload));
    const [ambiguousLogOrderAfter, ambiguousLogAfter, ambiguousLogReferenceAfter, ambiguousLogPaymentAfter] = await Promise.all([
      Order.findOne({ _id: fallbackInvoiceTwoId, createdBy: ownerId }).lean(),
      PaymentLog.findOne({ userId: ownerId, reference: ambiguousLogReference }).lean(),
      PaymentReference.findOne({ createdBy: ownerId, reference: ambiguousLogReference }).lean(),
      Order.exists({ _id: fallbackInvoiceTwoId, createdBy: ownerId, "payments.amountReference": ambiguousLogReference })
    ]);
    assert.equal(ambiguousLogOrderAfter.payments.length, ambiguousLogBefore.payments.length);
    assert.equal(round2(ambiguousLogOrderAfter.paidAmount), round2(ambiguousLogBefore.paidAmount));
    assert.equal(round2(ambiguousLogOrderAfter.dueAmount), round2(ambiguousLogBefore.dueAmount));
    assert.equal(ambiguousLogAfter, null, "An ambiguous failed batch must not leave a completed PaymentLog.");
    assert.equal(ambiguousLogReferenceAfter, null, "The reserved reference can be released after the orphan log is removed.");
    assert.equal(ambiguousLogPaymentAfter, null, "The invoice allocation must be removed with its orphan batch log.");


    // Two invoice requests can arrive together before either invoice has saved
    // its request marker. The customer's compare-and-set and tenant-scoped
    // unique request index must still make the shared key single-use.
    const concurrentWalletClientResponse=await request("/clients",{
      method:"POST",
      body:{
        name:"Concurrent Wallet Customer "+suffix,
        companyName:"Concurrent Wallet Business "+suffix,
        phone:"9999999992"
      }
    });
    assert.equal(concurrentWalletClientResponse.response.status,201,JSON.stringify(concurrentWalletClientResponse.payload));
    const concurrentWalletClientId=concurrentWalletClientResponse.payload._id;
    const concurrentWalletOpeningCredit=await request("/clients/"+concurrentWalletClientId+"/credit",{
      method:"PUT",
      body:{amount:25,reason:"Concurrent wallet regression opening balance"}
    });
    assert.equal(concurrentWalletOpeningCredit.response.status,200,JSON.stringify(concurrentWalletOpeningCredit.payload));

    const createConcurrentWalletInvoice=async orderName=>{
      const response=await request("/order/orders/create",{
        method:"POST",
        body:{
          clientId:concurrentWalletClientId,
          orderDate:"2026-10-16T09:00:00.000Z",
          paymentTerms:"30",
          taxPercentage:0,
          discountRate:0,
          subOrders:[{orderName,qtyUnit:"PCS",quantity:1,unitPrice:100}]
        }
      });
      assert.equal(response.response.status,201,JSON.stringify(response.payload));
      return response.payload.order._id;
    };
    const [concurrentInvoiceOneId,concurrentInvoiceTwoId]=await Promise.all([
      createConcurrentWalletInvoice("Concurrent wallet invoice one"),
      createConcurrentWalletInvoice("Concurrent wallet invoice two")
    ]);
    const concurrentWalletRequestId="wallet-race-"+suffix;
    const concurrentWalletRequestBody={
      action:"apply",
      amount:5,
      reason:"Concurrent wallet request regression",
      requestId:concurrentWalletRequestId
    };
    const concurrentWalletResponses=await Promise.all([
      request("/order/orders/"+concurrentInvoiceOneId+"/customer-credit",{
        method:"POST",body:concurrentWalletRequestBody
      }),
      request("/order/orders/"+concurrentInvoiceTwoId+"/customer-credit",{
        method:"POST",body:concurrentWalletRequestBody
      })
    ]);
    assert.equal(
      concurrentWalletResponses.filter(result=>result.response.status===200).length,
      1,
      "Only one invoice may accept a shared wallet request ID."
    );
    assert.equal(
      concurrentWalletResponses.filter(result=>result.response.status===409).length,
      1,
      "The competing invoice must receive a conflict, not a second wallet allocation."
    );
    const [concurrentWalletClientAfter,concurrentInvoiceOneAfter,concurrentInvoiceTwoAfter,concurrentWalletLedgerCount]=await Promise.all([
      Client.findOne({_id:concurrentWalletClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:concurrentInvoiceOneId,createdBy:ownerId}).lean(),
      Order.findOne({_id:concurrentInvoiceTwoId,createdBy:ownerId}).lean(),
      CustomerWalletMutation.countDocuments({createdBy:ownerId,requestId:concurrentWalletRequestId})
    ]);
    const concurrentInvoiceEvents=[
      ...(concurrentInvoiceOneAfter.customerCreditHistory||[]),
      ...(concurrentInvoiceTwoAfter.customerCreditHistory||[])
    ].filter(event=>String(event.requestId||"")===concurrentWalletRequestId);
    assert.equal(concurrentInvoiceEvents.length,1,"The request ID must be recorded on exactly one invoice.");
    assert.equal(concurrentWalletLedgerCount,1,"The permanent wallet ledger must contain exactly one request event.");
    assert.equal(round2(concurrentWalletClientAfter.creditBalance),20);
    assert.equal(round2(concurrentWalletClientAfter.creditBalanceApplied),5);
    assert.equal(
      round2(concurrentInvoiceOneAfter.customerCreditAppliedAmount)+round2(concurrentInvoiceTwoAfter.customerCreditAppliedAmount),
      5,
      "The two invoices together must reflect exactly one wallet allocation."
    );


    // A Credit Note can be written successfully while its save acknowledgement
    // is lost. If the subsequent wallet compensation also commits but loses its
    // acknowledgement, verify the exact compensation event and avoid a false
    // Financial Recovery alert or a duplicate balance adjustment.
    const walletAckCustomerResponse=await request("/clients",{
      method:"POST",
      body:{
        name:"Credit Note Wallet Acknowledgement Customer "+suffix,
        companyName:"Credit Note Wallet Acknowledgement Business "+suffix,
        phone:"9999999911"
      }
    });
    assert.equal(walletAckCustomerResponse.response.status,201,JSON.stringify(walletAckCustomerResponse.payload));
    const walletAckClientId=walletAckCustomerResponse.payload._id;
    const walletAckInvoiceResponse=await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:walletAckClientId,
        orderDate:"2026-10-17T09:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Credit Note wallet acknowledgement item",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(walletAckInvoiceResponse.response.status,201,JSON.stringify(walletAckInvoiceResponse.payload));
    const walletAckInvoiceId=walletAckInvoiceResponse.payload.order._id;
    const walletAckCreditNoteNumber="WACK"+suffix;
    const originalCreditNoteSaveForAck=CreditNote.prototype.save;
    const originalClientFindOneAndUpdateForCompensationAck=Client.findOneAndUpdate;
    let creditNoteInsertAcknowledgementLost=false;
    let walletCompensationAcknowledgementLost=false;
    CreditNote.prototype.save=function(...args){
      if(!creditNoteInsertAcknowledgementLost&&String(this.creditNoteNumber||"")===walletAckCreditNoteNumber){
        creditNoteInsertAcknowledgementLost=true;
        return originalCreditNoteSaveForAck.apply(this,args).then(saved=>{
          throw new Error("Injected Credit Note insert acknowledgement loss after commit.");
        });
      }
      return originalCreditNoteSaveForAck.apply(this,args);
    };
    Client.findOneAndUpdate=function(filter,update){
      const event=update?.$push?.creditBalanceMutationHistory?.$each?.[0];
      if(
        !walletCompensationAcknowledgementLost
        &&String(filter?._id||"")===String(walletAckClientId)
        &&event?.action==="compensate"
        &&String(event.compensatesOperationId||"")
      ){
        walletCompensationAcknowledgementLost=true;
        return originalClientFindOneAndUpdateForCompensationAck.apply(this,arguments).then(saved=>{
          throw new Error("Injected Credit Note wallet compensation acknowledgement loss after commit.");
        });
      }
      return originalClientFindOneAndUpdateForCompensationAck.apply(this,arguments);
    };
    let walletAckCreditNoteFailure;
    try{
      walletAckCreditNoteFailure=await request("/credit-notes",{
        method:"POST",
        body:{
          creditNoteNumber:walletAckCreditNoteNumber,
          creditNoteDate:"2026-10-17T10:00:00.000Z",
          reason:"Other",
          creditMode:"AMOUNT",
          originalOrderId:walletAckInvoiceId,
          manualCredit:{taxableAmount:10,taxRate:0},
          settlement:{
            adjustmentType:"Outstanding",
            adjustmentAmount:0,
            refundAmount:0,
            customerCreditAmount:10
          }
        }
      });
    }finally{
      CreditNote.prototype.save=originalCreditNoteSaveForAck;
      Client.findOneAndUpdate=originalClientFindOneAndUpdateForCompensationAck;
    }
    assert.equal(creditNoteInsertAcknowledgementLost,true,"The Credit Note record must commit before its acknowledgement is lost.");
    assert.equal(walletCompensationAcknowledgementLost,true,"The wallet compensation must commit before its acknowledgement is lost.");
    assert.equal(walletAckCreditNoteFailure.response.status,500,JSON.stringify(walletAckCreditNoteFailure.payload));
    const [walletAckClientAfter,walletAckInvoiceAfter,walletAckSavedNote,walletAckRecoveryIssues]=await Promise.all([
      Client.findOne({_id:walletAckClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:walletAckInvoiceId,createdBy:ownerId}).lean(),
      CreditNote.findOne({createdBy:ownerId,creditNoteNumber:walletAckCreditNoteNumber}).lean(),
      FinancialRecoveryIssue.find({createdBy:ownerId,operation:"credit-note-create",invoiceIds:walletAckInvoiceId}).lean()
    ]);
    assert.equal(round2(walletAckClientAfter.creditBalance),0,"The acknowledged-lost wallet compensation must restore the opening balance.");
    assert.equal(round2(walletAckInvoiceAfter.creditAppliedAmount),0,"Invoice Credit Note adjustments must be restored.");
    assert.equal(round2(walletAckInvoiceAfter.creditNoteCount),0,"The failed Credit Note must not remain counted on its invoice.");
    assert.equal(walletAckSavedNote,null,"A failed Credit Note insert must be removed.");
    assert.equal(walletAckRecoveryIssues.length,0,"A verified compensation must not create a false recovery issue.");
    const walletAckEvents=(walletAckClientAfter.creditBalanceMutationHistory||[]).filter(event=>
      String(event.invoiceId)===String(walletAckInvoiceId)
    );
    const walletAckOriginalEvent=walletAckEvents.find(event=>event.action==="apply");
    const walletAckCompensationEvent=walletAckEvents.find(event=>event.action==="compensate");
    assert.ok(walletAckOriginalEvent,"The original Credit Note wallet credit must remain auditable.");
    assert.ok(walletAckCompensationEvent,"The wallet compensation must remain auditable.");
    assert.equal(walletAckCompensationEvent.compensatesOperationId,walletAckOriginalEvent.operationId);
    await archiveClientWalletMutationHistory(walletAckClientAfter);
    const walletAckLedgerRows=await CustomerWalletMutation.find({
      createdBy:ownerId,
      clientId:walletAckClientId,
      invoiceId:walletAckInvoiceId
    }).lean();
    const walletAckOriginalLedgerRow=walletAckLedgerRows.find(row=>row.operationId===walletAckOriginalEvent.operationId);
    const walletAckCompensationLedgerRow=walletAckLedgerRows.find(row=>row.operationId===walletAckCompensationEvent.operationId);
    assert.equal(walletAckOriginalLedgerRow?.status,"compensated","The permanent ledger must mark the original wallet credit as compensated.");
    assert.equal(walletAckCompensationLedgerRow?.status,"compensated","The permanent ledger must retain the compensation event.");
    
    // When compensation itself fails before committing, the create handler
    // must still return a durable Financial Recovery issue rather than escaping
    // from its rollback block without recording the unresolved wallet balance.
    const failedWalletAckCustomerResponse=await request("/clients",{
      method:"POST",
      body:{
        name:"Failed Credit Note Wallet Compensation Customer "+suffix,
        companyName:"Failed Credit Note Wallet Compensation Business "+suffix,
        phone:"9999999912"
      }
    });
    assert.equal(failedWalletAckCustomerResponse.response.status,201,JSON.stringify(failedWalletAckCustomerResponse.payload));
    const failedWalletAckClientId=failedWalletAckCustomerResponse.payload._id;
    const failedWalletAckInvoiceResponse=await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:failedWalletAckClientId,
        orderDate:"2026-10-18T09:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Unrecovered Credit Note wallet item",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(failedWalletAckInvoiceResponse.response.status,201,JSON.stringify(failedWalletAckInvoiceResponse.payload));
    const failedWalletAckInvoiceId=failedWalletAckInvoiceResponse.payload.order._id;
    const failedWalletAckCreditNoteNumber="WFAIL"+suffix;
    const originalCreditNoteSaveForFailedCompensation=CreditNote.prototype.save;
    const originalClientFindOneAndUpdateForFailedCompensation=Client.findOneAndUpdate;
    let failedCompensationCreditNoteSaveAcknowledgementLost=false;
    let walletCompensationWriteFailed=false;
    CreditNote.prototype.save=function(...args){
      if(!failedCompensationCreditNoteSaveAcknowledgementLost&&String(this.creditNoteNumber||"")===failedWalletAckCreditNoteNumber){
        failedCompensationCreditNoteSaveAcknowledgementLost=true;
        return originalCreditNoteSaveForFailedCompensation.apply(this,args).then(saved=>{
          throw new Error("Injected Credit Note insert acknowledgement loss before recovery.");
        });
      }
      return originalCreditNoteSaveForFailedCompensation.apply(this,args);
    };
    Client.findOneAndUpdate=function(filter,update){
      const event=update?.$push?.creditBalanceMutationHistory?.$each?.[0];
      if(
        !walletCompensationWriteFailed
        &&String(filter?._id||"")===String(failedWalletAckClientId)
        &&event?.action==="compensate"
      ){
        walletCompensationWriteFailed=true;
        return Promise.reject(new Error("Injected wallet compensation write failure before commit."));
      }
      return originalClientFindOneAndUpdateForFailedCompensation.apply(this,arguments);
    };
    let failedWalletCompensationResponse;
    try{
      failedWalletCompensationResponse=await request("/credit-notes",{
        method:"POST",
        body:{
          creditNoteNumber:failedWalletAckCreditNoteNumber,
          creditNoteDate:"2026-10-18T10:00:00.000Z",
          reason:"Other",
          creditMode:"AMOUNT",
          originalOrderId:failedWalletAckInvoiceId,
          manualCredit:{taxableAmount:12,taxRate:0},
          settlement:{
            adjustmentType:"Outstanding",
            adjustmentAmount:0,
            refundAmount:0,
            customerCreditAmount:12
          }
        }
      });
    }finally{
      CreditNote.prototype.save=originalCreditNoteSaveForFailedCompensation;
      Client.findOneAndUpdate=originalClientFindOneAndUpdateForFailedCompensation;
    }
    assert.equal(failedCompensationCreditNoteSaveAcknowledgementLost,true);
    assert.equal(walletCompensationWriteFailed,true,"The test must stop the compensation before its database write.");
    assert.equal(failedWalletCompensationResponse.response.status,500,JSON.stringify(failedWalletCompensationResponse.payload));
    assert.equal(failedWalletCompensationResponse.payload.recoveryActionRequired,true);
    assert.equal(failedWalletCompensationResponse.payload.recoveryLogged,true);
    assert.ok(failedWalletCompensationResponse.payload.recoveryIssueId);
    const [failedWalletAckClientAfter,failedWalletAckInvoiceAfter,failedWalletAckSavedNote,failedWalletAckIssues]=await Promise.all([
      Client.findOne({_id:failedWalletAckClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:failedWalletAckInvoiceId,createdBy:ownerId}).lean(),
      CreditNote.findOne({createdBy:ownerId,creditNoteNumber:failedWalletAckCreditNoteNumber}).lean(),
      FinancialRecoveryIssue.find({
        _id:failedWalletCompensationResponse.payload.recoveryIssueId,
        createdBy:ownerId,
        operation:"credit-note-create",
        status:"Open",
        invoiceIds:failedWalletAckInvoiceId,
        clientIds:failedWalletAckClientId
      }).lean()
    ]);
    assert.equal(round2(failedWalletAckClientAfter.creditBalance),12,"The failed inverse must not be treated as if the wallet were restored.");
    assert.equal(round2(failedWalletAckInvoiceAfter.creditAppliedAmount),0,"The invoice rollback should still complete independently.");
    assert.equal(round2(failedWalletAckInvoiceAfter.creditNoteCount),0);
    assert.equal(failedWalletAckSavedNote,null);
    assert.equal(failedWalletAckIssues.length,1,"An unresolved wallet compensation must create exactly one open recovery issue.");
    assert.ok(
      failedWalletAckIssues[0].recoveryFailures.some(failure=>
        failure.step==="restore-customer-credit"&&failure.entityType==="client"
      ),
      "The recovery record must identify the unresolved customer-wallet compensation."
    );
    
    // A tenant-wide unique request ID also protects different customer wallets.
    // Both customer balances may be debited before the competing invoice-history
    // insert reaches the unique index; the losing write must be compensated.
    const crossCustomerWalletClients=await Promise.all([
      request("/clients",{
        method:"POST",
        body:{name:"Cross Customer Wallet A "+suffix,companyName:"Cross Customer Wallet A "+suffix,phone:"9999999913"}
      }),
      request("/clients",{
        method:"POST",
        body:{name:"Cross Customer Wallet B "+suffix,companyName:"Cross Customer Wallet B "+suffix,phone:"9999999914"}
      })
    ]);
    assert.ok(crossCustomerWalletClients.every(result=>result.response.status===201),
      JSON.stringify(crossCustomerWalletClients.map(result=>result.payload)));
    const crossCustomerWalletClientIds=crossCustomerWalletClients.map(result=>result.payload._id);
    const crossCustomerWalletOpening=await Promise.all(crossCustomerWalletClientIds.map(clientId=>
      request("/clients/"+clientId+"/credit",{
        method:"PUT",body:{amount:25,reason:"Cross-customer request race opening credit"}
      })
    ));
    assert.ok(crossCustomerWalletOpening.every(result=>result.response.status===200),
      JSON.stringify(crossCustomerWalletOpening.map(result=>result.payload)));
    const createCrossCustomerWalletInvoice=async(clientId,label)=>{
      const response=await request("/order/orders/create",{
        method:"POST",
        body:{
          clientId,
          orderDate:"2026-10-19T09:00:00.000Z",
          paymentTerms:"30",
          taxPercentage:0,
          discountRate:0,
          subOrders:[{orderName:label,qtyUnit:"PCS",quantity:1,unitPrice:100}]
        }
      });
      assert.equal(response.response.status,201,JSON.stringify(response.payload));
      return response.payload.order._id;
    };
    const crossCustomerWalletInvoiceIds=await Promise.all([
      createCrossCustomerWalletInvoice(crossCustomerWalletClientIds[0],"Cross customer wallet invoice A"),
      createCrossCustomerWalletInvoice(crossCustomerWalletClientIds[1],"Cross customer wallet invoice B")
    ]);
    const crossCustomerWalletRequestId="wallet-cross-customer-"+suffix;
    const crossCustomerWalletBody={
      action:"apply",
      amount:5,
      reason:"Cross-customer concurrent wallet request",
      requestId:crossCustomerWalletRequestId
    };
    const originalClientFindOneAndUpdateForCrossCustomerRace=Client.findOneAndUpdate;
    let crossCustomerWalletMutationCalls=0;
    let releaseCrossCustomerWalletMutations;
    const crossCustomerWalletMutationBarrier=new Promise(resolve=>{
      releaseCrossCustomerWalletMutations=resolve;
    });
    const crossCustomerWalletBarrierFailsafe=setTimeout(()=>releaseCrossCustomerWalletMutations(),3000);
    crossCustomerWalletBarrierFailsafe.unref?.();
    Client.findOneAndUpdate=function(filter,update){
      const event=update?.$push?.creditBalanceMutationHistory?.$each?.[0];
      const targetClient=crossCustomerWalletClientIds.some(clientId=>String(clientId)===String(filter?._id||""));
      if(
        targetClient
        &&crossCustomerWalletMutationCalls<2
        &&event?.action==="apply"
        &&event.requestId===crossCustomerWalletRequestId
      ){
        crossCustomerWalletMutationCalls+=1;
        if(crossCustomerWalletMutationCalls===2)releaseCrossCustomerWalletMutations();
        return crossCustomerWalletMutationBarrier.then(()=>
          originalClientFindOneAndUpdateForCrossCustomerRace.apply(this,arguments)
        );
      }
      return originalClientFindOneAndUpdateForCrossCustomerRace.apply(this,arguments);
    };
    let crossCustomerWalletResults;
    try{
      crossCustomerWalletResults=await Promise.all(crossCustomerWalletInvoiceIds.map(invoiceId=>
        request("/order/orders/"+invoiceId+"/customer-credit",{
          method:"POST",body:crossCustomerWalletBody
        })
      ));
    }finally{
      clearTimeout(crossCustomerWalletBarrierFailsafe);
      releaseCrossCustomerWalletMutations();
      Client.findOneAndUpdate=originalClientFindOneAndUpdateForCrossCustomerRace;
    }
    assert.equal(crossCustomerWalletMutationCalls,2,
      "Both customer wallet debits must pass request validation before either invoice wins the unique-index race.");
    const crossCustomerSuccessIndex=crossCustomerWalletResults.findIndex(result=>result.response.status===200);
    const crossCustomerConflictIndex=crossCustomerWalletResults.findIndex(result=>result.response.status===409);
    assert.notEqual(crossCustomerSuccessIndex,-1,"One invoice must accept the shared request ID.");
    assert.notEqual(crossCustomerConflictIndex,-1,"The second invoice must lose the unique request-ID race.");
    assert.equal(crossCustomerWalletResults.filter(result=>result.response.status===200).length,1);
    assert.equal(crossCustomerWalletResults.filter(result=>result.response.status===409).length,1);
    assert.match(crossCustomerWalletResults[crossCustomerConflictIndex].payload.message,/another invoice/i);
    assert.doesNotMatch(crossCustomerWalletResults[crossCustomerConflictIndex].payload.message,/E11000|MongoServerError|duplicate key/i);
    const [crossCustomerWalletClientAfter,crossCustomerWalletInvoicesAfter,crossCustomerRequestLedger,crossCustomerRecoveryIssues]=await Promise.all([
      Client.find({_id:{$in:crossCustomerWalletClientIds},createdBy:ownerId}).lean(),
      Order.find({_id:{$in:crossCustomerWalletInvoiceIds},createdBy:ownerId}).lean(),
      CustomerWalletMutation.find({createdBy:ownerId,requestId:crossCustomerWalletRequestId}).lean(),
      FinancialRecoveryIssue.find({createdBy:ownerId,operation:"customer-wallet-application",requestId:crossCustomerWalletRequestId}).lean()
    ]);
    const crossCustomerWinnerClientId=crossCustomerWalletClientIds[crossCustomerSuccessIndex];
    const crossCustomerLoserClientId=crossCustomerWalletClientIds[crossCustomerConflictIndex];
    const crossCustomerWinnerClient=crossCustomerWalletClientAfter.find(client=>String(client._id)===String(crossCustomerWinnerClientId));
    const crossCustomerLoserClient=crossCustomerWalletClientAfter.find(client=>String(client._id)===String(crossCustomerLoserClientId));
    const crossCustomerWinnerInvoice=crossCustomerWalletInvoicesAfter.find(invoice=>String(invoice._id)===String(crossCustomerWalletInvoiceIds[crossCustomerSuccessIndex]));
    const crossCustomerLoserInvoice=crossCustomerWalletInvoicesAfter.find(invoice=>String(invoice._id)===String(crossCustomerWalletInvoiceIds[crossCustomerConflictIndex]));
    assert.equal(round2(crossCustomerWinnerClient.creditBalance),20);
    assert.equal(round2(crossCustomerWinnerClient.creditBalanceApplied),5);
    assert.equal(round2(crossCustomerLoserClient.creditBalance),25,"The losing wallet debit must be fully compensated.");
    assert.equal(round2(crossCustomerLoserClient.creditBalanceApplied),0);
    assert.equal(round2(crossCustomerWinnerInvoice.customerCreditAppliedAmount),5);
    assert.equal(round2(crossCustomerLoserInvoice.customerCreditAppliedAmount),0);
    assert.equal((crossCustomerWinnerInvoice.customerCreditHistory||[]).filter(event=>event.requestId===crossCustomerWalletRequestId).length,1);
    assert.equal((crossCustomerLoserInvoice.customerCreditHistory||[]).filter(event=>event.requestId===crossCustomerWalletRequestId).length,0);
    assert.equal(crossCustomerRequestLedger.length,2,"Both original attempts must remain auditable in the permanent wallet ledger.");
    assert.equal(crossCustomerRequestLedger.filter(row=>row.status==="applied").length,1);
    assert.equal(crossCustomerRequestLedger.filter(row=>row.status==="compensated").length,1);
    assert.equal(crossCustomerRecoveryIssues.length,0,"A confirmed compensation must not leave an unnecessary recovery alert.");





    // Wallet recovery verifies the exact permanent ledger event against the
    // invoice. If the invoice write never happened, it applies one exact inverse
    // and closes the alert only after customer totals are refreshed.
    const walletRecoveryClientResponse=await request("/clients",{
      method:"POST",
      body:{
        name:"Wallet Recovery Customer "+suffix,
        companyName:"Wallet Recovery Business "+suffix,
        phone:"9999999908"
      }
    });
    assert.equal(walletRecoveryClientResponse.response.status,201,JSON.stringify(walletRecoveryClientResponse.payload));
    const walletRecoveryClientId=walletRecoveryClientResponse.payload._id;
    const walletRecoveryOpening=await request("/clients/"+walletRecoveryClientId+"/credit",{
      method:"PUT",body:{amount:50,reason:"Wallet recovery opening balance"}
    });
    assert.equal(walletRecoveryOpening.response.status,200,JSON.stringify(walletRecoveryOpening.payload));
    const walletRecoveryInvoiceResponse=await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:walletRecoveryClientId,
        orderDate:"2026-10-20T09:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Wallet recovery invoice",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(walletRecoveryInvoiceResponse.response.status,201,JSON.stringify(walletRecoveryInvoiceResponse.payload));
    const walletRecoveryInvoiceId=walletRecoveryInvoiceResponse.payload.order._id;
    const walletRecoveryRequestId="wallet-recovery-failed-"+suffix;
    const walletRecoveryOperationId=new mongoose.Types.ObjectId().toString();
    await applyCustomerCreditChange({
      clientId:walletRecoveryClientId,
      userId:ownerId,
      amount:-15,
      adjustmentDelta:0,
      appliedDelta:15,
      mutationEvent:{
        operationId:walletRecoveryOperationId,
        requestId:walletRecoveryRequestId,
        invoiceId:walletRecoveryInvoiceId,
        action:"apply",
        amount:15,
        walletDelta:-15,
        appliedDelta:15,
        reason:"Simulated wallet debit before a failed invoice write",
        actor:ownerId,
        effectiveAt:new Date()
      }
    });
    const walletRecoveryIssue=await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"customer-wallet-application",
      requestId:walletRecoveryRequestId,
      summary:"Customer wallet allocation could not be completed automatically.",
      originalError:"Injected failure after wallet debit.",
      invoiceIds:[walletRecoveryInvoiceId],
      clientIds:[walletRecoveryClientId],
      recoveryFailures:[{
        step:"restore-customer-wallet-balance",
        entityType:"client",
        entityId:String(walletRecoveryClientId),
        message:"The original invoice update was not saved."
      }]
    });
    const walletRecoveryManualResolve=await request("/financial-recovery-issues/"+walletRecoveryIssue._id+"/resolve",{
      method:"PATCH",
      body:{resolutionNote:"I checked the customer and invoice records."}
    });

    const walletRecoveryIssueList=await request("/financial-recovery-issues?status=Open");
    assert.equal(walletRecoveryIssueList.response.status,200,JSON.stringify(walletRecoveryIssueList.payload));
    const walletRecoveryListedIssue=walletRecoveryIssueList.payload.issues.find(issue=>String(issue._id)===String(walletRecoveryIssue._id));
    assert.equal(walletRecoveryListedIssue?.canRetryCustomerWallet,true,
      "The issue list should offer automatic reconciliation when exact invoice, customer and request references are present.");
    const incompleteWalletRecoveryIssue=await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"customer-wallet-application",
      summary:"Wallet recovery alert with incomplete references.",
      invoiceIds:[walletRecoveryInvoiceId],
      clientIds:[]
    });
    const incompleteWalletRecoveryList=await request("/financial-recovery-issues?status=Open");
    const incompleteWalletRecoveryListedIssue=incompleteWalletRecoveryList.payload.issues.find(issue=>String(issue._id)===String(incompleteWalletRecoveryIssue._id));
    assert.equal(incompleteWalletRecoveryListedIssue?.canRetryCustomerWallet,false,
      "An issue missing its exact customer and request must not advertise automatic reconciliation.");

    assert.equal(walletRecoveryManualResolve.response.status,409,
      "A wallet recovery issue must not be closed with a note alone.");
    const hiddenWalletRecoveryRetry=await request(
      "/financial-recovery-issues/"+walletRecoveryIssue._id+"/retry-customer-wallet",
      {method:"POST",token:otherOwnerToken}
    );
    assert.equal(hiddenWalletRecoveryRetry.response.status,404,
      "A different business must not reconcile another customer's wallet.");
    const walletRecoveryResult=await request(
      "/financial-recovery-issues/"+walletRecoveryIssue._id+"/retry-customer-wallet",
      {method:"POST"}
    );
    assert.equal(walletRecoveryResult.response.status,200,JSON.stringify(walletRecoveryResult.payload));
    assert.equal(walletRecoveryResult.payload.issue.status,"Resolved");
    const [walletRecoveryClientAfter,walletRecoveryInvoiceAfter,walletRecoveryOriginalLedger,walletRecoveryCompensationLedger]=await Promise.all([
      Client.findOne({_id:walletRecoveryClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:walletRecoveryInvoiceId,createdBy:ownerId}).lean(),
      CustomerWalletMutation.findOne({createdBy:ownerId,operationId:walletRecoveryOperationId}).lean(),
      CustomerWalletMutation.findOne({createdBy:ownerId,compensatesOperationId:walletRecoveryOperationId}).lean()
    ]);
    assert.equal(round2(walletRecoveryClientAfter.creditBalance),50,
      "The missing invoice allocation must be returned to the customer's wallet.");
    assert.equal(round2(walletRecoveryClientAfter.creditBalanceApplied),0,
      "The unmatched applied-wallet amount must be undone.");
    assert.equal(round2(walletRecoveryInvoiceAfter.customerCreditAppliedAmount),0);
    assert.equal(walletRecoveryInvoiceAfter.customerCreditHistory.some(event=>event.requestId===walletRecoveryRequestId),false);
    assert.equal(walletRecoveryOriginalLedger.status,"compensated");
    assert.ok(walletRecoveryCompensationLedger);
    assert.equal(walletRecoveryCompensationLedger.action,"compensate");
    assert.equal(walletRecoveryCompensationLedger.compensatesOperationId,walletRecoveryOperationId);
    const duplicateWalletRecoveryRetry=await request(
      "/financial-recovery-issues/"+walletRecoveryIssue._id+"/retry-customer-wallet",
      {method:"POST"}
    );
    assert.equal(duplicateWalletRecoveryRetry.response.status,200,
      "Repeating reconciliation must not apply a second wallet movement.");


    // A wallet operation that already appears exactly on the invoice must be
    // verified as complete, not compensated a second time during recovery.
    const walletConfirmedClientResponse=await request("/clients",{
      method:"POST",
      body:{
        name:"Wallet Confirmed Customer "+suffix,
        companyName:"Wallet Confirmed Business "+suffix,
        phone:"9999999906"
      }
    });
    assert.equal(walletConfirmedClientResponse.response.status,201,JSON.stringify(walletConfirmedClientResponse.payload));
    const walletConfirmedClientId=walletConfirmedClientResponse.payload._id;
    const walletConfirmedOpening=await request("/clients/"+walletConfirmedClientId+"/credit",{
      method:"PUT",body:{amount:30,reason:"Confirmed wallet opening balance"}
    });
    assert.equal(walletConfirmedOpening.response.status,200,JSON.stringify(walletConfirmedOpening.payload));
    const walletConfirmedInvoiceResponse=await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:walletConfirmedClientId,
        orderDate:"2026-10-20T11:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Confirmed wallet invoice",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(walletConfirmedInvoiceResponse.response.status,201,JSON.stringify(walletConfirmedInvoiceResponse.payload));
    const walletConfirmedInvoiceId=walletConfirmedInvoiceResponse.payload.order._id;
    const walletConfirmedRequestId="wallet-confirmed-"+suffix;
    const walletConfirmedApply=await request("/order/orders/"+walletConfirmedInvoiceId+"/customer-credit",{
      method:"POST",
      body:{
        action:"apply",
        amount:8,
        reason:"Confirmed customer wallet allocation",
        requestId:walletConfirmedRequestId
      }
    });
    assert.equal(walletConfirmedApply.response.status,200,JSON.stringify(walletConfirmedApply.payload));
    const walletConfirmedIssue=await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"customer-wallet-application",
      requestId:walletConfirmedRequestId,
      summary:"The saved wallet and invoice operation needs acknowledgement verification.",
      invoiceIds:[walletConfirmedInvoiceId],
      clientIds:[walletConfirmedClientId]
    });
    const confirmedWalletRetry=await request(
      "/financial-recovery-issues/"+walletConfirmedIssue._id+"/retry-customer-wallet",
      {method:"POST"}
    );
    assert.equal(confirmedWalletRetry.response.status,200,JSON.stringify(confirmedWalletRetry.payload));
    assert.equal(confirmedWalletRetry.payload.issue.status,"Resolved");
    const [walletConfirmedClientAfter,walletConfirmedInvoiceAfter,walletConfirmedOriginalLedger,walletConfirmedCompensation]=await Promise.all([
      Client.findOne({_id:walletConfirmedClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:walletConfirmedInvoiceId,createdBy:ownerId}).lean(),
      CustomerWalletMutation.findOne({createdBy:ownerId,requestId:walletConfirmedRequestId}).lean(),
    ]);
    assert.equal(round2(walletConfirmedClientAfter.creditBalance),22,
      "A confirmed wallet allocation must not return money to the customer twice.");
    assert.equal(round2(walletConfirmedClientAfter.creditBalanceApplied),8);
    assert.equal(round2(walletConfirmedInvoiceAfter.customerCreditAppliedAmount),8);
    assert.equal(walletConfirmedInvoiceAfter.customerCreditHistory.filter(event=>event.requestId===walletConfirmedRequestId).length,1);
    assert.equal(walletConfirmedOriginalLedger.status,"applied");
    assert.equal(
      await CustomerWalletMutation.countDocuments({
        createdBy:ownerId,
        clientId:walletConfirmedClientId,
        compensatesOperationId:walletConfirmedOriginalLedger.operationId
      }),
      0,
      "A confirmed invoice allocation must not create a compensation."
    );


    // A failed reversal must not be undone from unrelated customer funds after
    // the restored wallet amount has been spent or reduced in the meantime.
    const walletInsufficientClientResponse=await request("/clients",{
      method:"POST",
      body:{
        name:"Wallet Recovery Minimum Customer "+suffix,
        companyName:"Wallet Recovery Minimum Business "+suffix,
        phone:"9999999905"
      }
    });
    assert.equal(walletInsufficientClientResponse.response.status,201,JSON.stringify(walletInsufficientClientResponse.payload));
    const walletInsufficientClientId=walletInsufficientClientResponse.payload._id;
    const walletInsufficientOpening=await request("/clients/"+walletInsufficientClientId+"/credit",{
      method:"PUT",body:{amount:20,reason:"Wallet reversal recovery opening balance"}
    });
    assert.equal(walletInsufficientOpening.response.status,200,JSON.stringify(walletInsufficientOpening.payload));
    const walletInsufficientInvoiceResponse=await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:walletInsufficientClientId,
        orderDate:"2026-10-20T12:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Wallet reversal recovery invoice",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(walletInsufficientInvoiceResponse.response.status,201,JSON.stringify(walletInsufficientInvoiceResponse.payload));
    const walletInsufficientInvoiceId=walletInsufficientInvoiceResponse.payload.order._id;
    const walletInsufficientInitialApply=await request(
      "/order/orders/"+walletInsufficientInvoiceId+"/customer-credit",
      {method:"POST",body:{
        action:"apply",
        amount:5,
        reason:"Initial wallet credit allocation",
        requestId:"wallet-minimum-initial-"+suffix
      }}
    );
    assert.equal(walletInsufficientInitialApply.response.status,200,JSON.stringify(walletInsufficientInitialApply.payload));
    const walletInsufficientRequestId="wallet-minimum-reverse-"+suffix;
    const walletInsufficientOperationId=new mongoose.Types.ObjectId().toString();
    await applyCustomerCreditChange({
      clientId:walletInsufficientClientId,
      userId:ownerId,
      amount:5,
      adjustmentDelta:0,
      appliedDelta:-5,
      mutationEvent:{
        operationId:walletInsufficientOperationId,
        requestId:walletInsufficientRequestId,
        invoiceId:walletInsufficientInvoiceId,
        action:"reverse",
        amount:5,
        walletDelta:5,
        appliedDelta:-5,
        reason:"Simulated wallet return before a failed invoice write",
        actor:ownerId,
        effectiveAt:new Date()
      }
    });
    const walletInsufficientReduction=await request("/clients/"+walletInsufficientClientId+"/credit",{
      method:"PUT",
      body:{amount:-10,reason:"Customer used part of the returned wallet credit"}
    });
    assert.equal(walletInsufficientReduction.response.status,200,JSON.stringify(walletInsufficientReduction.payload));
    assert.equal(round2(walletInsufficientReduction.payload.creditBalance),10);
    const walletInsufficientIssue=await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"customer-wallet-application",
      requestId:walletInsufficientRequestId,
      summary:"A customer wallet reversal did not finish on its invoice.",
      invoiceIds:[walletInsufficientInvoiceId],
      clientIds:[walletInsufficientClientId],
      recoveryFailures:[{
        step:"restore-customer-wallet-balance",
        entityType:"client",
        entityId:String(walletInsufficientClientId),
        message:"The invoice reversal was not saved."
      }]
    });
    const walletInsufficientRetry=await request(
      "/financial-recovery-issues/"+walletInsufficientIssue._id+"/retry-customer-wallet",
      {method:"POST"}
    );
    assert.equal(walletInsufficientRetry.response.status,503,JSON.stringify(walletInsufficientRetry.payload));
    const [walletInsufficientClientAfter,walletInsufficientInvoiceAfter,walletInsufficientIssueAfter,walletInsufficientCompensation]=await Promise.all([
      Client.findOne({_id:walletInsufficientClientId,createdBy:ownerId}).lean(),
      Order.findOne({_id:walletInsufficientInvoiceId,createdBy:ownerId}).lean(),
      FinancialRecoveryIssue.findOne({_id:walletInsufficientIssue._id,createdBy:ownerId}).lean(),
      CustomerWalletMutation.findOne({createdBy:ownerId,compensatesOperationId:walletInsufficientOperationId}).lean()
    ]);
    assert.equal(round2(walletInsufficientClientAfter.creditBalance),10,
      "A failed inverse must not take funds below the original post-reversal checkpoint.");
    assert.equal(round2(walletInsufficientClientAfter.creditBalanceApplied),0);
    assert.equal(round2(walletInsufficientInvoiceAfter.customerCreditAppliedAmount),5);
    assert.equal(walletInsufficientIssueAfter.status,"Open",
      "A wallet recovery that would use unrelated customer funds must remain open.");
    assert.equal(walletInsufficientCompensation,null,
      "A rejected minimum-balance compensation must not create a misleading ledger event.");

    // If an invoice contains a request marker that does not exactly match the
    // permanent wallet operation, leave the alert open and never compensate.
    const walletMismatchClientResponse=await request("/clients",{
      method:"POST",
      body:{
        name:"Wallet Mismatch Customer "+suffix,
        companyName:"Wallet Mismatch Business "+suffix,
        phone:"9999999907"
      }
    });
    assert.equal(walletMismatchClientResponse.response.status,201,JSON.stringify(walletMismatchClientResponse.payload));
    const walletMismatchClientId=walletMismatchClientResponse.payload._id;
    const walletMismatchOpening=await request("/clients/"+walletMismatchClientId+"/credit",{
      method:"PUT",body:{amount:40,reason:"Wallet mismatch opening balance"}
    });
    assert.equal(walletMismatchOpening.response.status,200,JSON.stringify(walletMismatchOpening.payload));
    const walletMismatchInvoiceResponse=await request("/order/orders/create",{
      method:"POST",
      body:{
        clientId:walletMismatchClientId,
        orderDate:"2026-10-20T10:00:00.000Z",
        paymentTerms:"30",
        taxPercentage:0,
        discountRate:0,
        subOrders:[{orderName:"Wallet mismatch invoice",qtyUnit:"PCS",quantity:1,unitPrice:100}]
      }
    });
    assert.equal(walletMismatchInvoiceResponse.response.status,201,JSON.stringify(walletMismatchInvoiceResponse.payload));
    const walletMismatchInvoiceId=walletMismatchInvoiceResponse.payload.order._id;
    const walletMismatchRequestId="wallet-mismatch-"+suffix;
    const walletMismatchOperationId=new mongoose.Types.ObjectId().toString();
    await applyCustomerCreditChange({
      clientId:walletMismatchClientId,
      userId:ownerId,
      amount:-5,
      adjustmentDelta:0,
      appliedDelta:5,
      mutationEvent:{
        operationId:walletMismatchOperationId,
        requestId:walletMismatchRequestId,
        invoiceId:walletMismatchInvoiceId,
        action:"apply",
        amount:5,
        walletDelta:-5,
        appliedDelta:5,
        reason:"Original customer wallet request",
        actor:ownerId,
        effectiveAt:new Date()
      }
    });
    await Order.updateOne(
      {_id:walletMismatchInvoiceId,createdBy:ownerId},
      {$push:{customerCreditHistory:{
        action:"applied",
        amount:6,
        requestId:walletMismatchRequestId,
        operationId:walletMismatchOperationId,
        clientId:walletMismatchClientId,
        reason:"Different amount than wallet ledger"
      }}}
    );
    const walletMismatchIssue=await FinancialRecoveryIssue.create({
      createdBy:ownerId,
      operation:"customer-wallet-application",
      requestId:walletMismatchRequestId,
      summary:"Customer wallet and invoice records need reconciliation.",
      invoiceIds:[walletMismatchInvoiceId],
      clientIds:[walletMismatchClientId]
    });
    const walletMismatchRetry=await request(
      "/financial-recovery-issues/"+walletMismatchIssue._id+"/retry-customer-wallet",
      {method:"POST"}
    );
    assert.equal(walletMismatchRetry.response.status,409,JSON.stringify(walletMismatchRetry.payload));
    const [walletMismatchClientAfter,walletMismatchIssueAfter]=await Promise.all([
      Client.findOne({_id:walletMismatchClientId,createdBy:ownerId}).lean(),
      FinancialRecoveryIssue.findOne({_id:walletMismatchIssue._id,createdBy:ownerId}).lean()
    ]);
    assert.equal(round2(walletMismatchClientAfter.creditBalance),35,
      "A mismatched invoice marker must not trigger an automatic customer-wallet inverse.");
    assert.equal(round2(walletMismatchClientAfter.creditBalanceApplied),5);
    assert.equal(walletMismatchIssueAfter.status,"Open",
      "Mismatched financial records must remain available for manual review.");



  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1 && ownerId) {
      await Promise.all([
        CreditNote.deleteMany({ createdBy: ownerId }),
        Order.deleteMany({ createdBy: ownerId }),
        Client.deleteMany({ createdBy: ownerId }),
        Product.deleteMany({ createdBy: ownerId }),
        Profile.deleteMany({ createdBy: String(ownerId) }),

        FinancialRecoveryIssue.deleteMany({ createdBy: ownerId }),
        CustomerWalletMutation.deleteMany({ createdBy: ownerId }),
        PaymentReference.deleteMany({ createdBy: ownerId }),
        PaymentLog.deleteMany({ userId: ownerId })
      ]);
    }
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  }
});
