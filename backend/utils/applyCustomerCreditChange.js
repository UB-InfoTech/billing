const Client = require("../models/Client");
const CreditNote = require("../models/CreditNote");
const { buildClientCreditBalanceMutation } = require("./clientCreditBalance");
const CustomerWalletMutation = require("../models/CustomerWalletMutation");
const { archiveClientWalletMutationHistory } = require("./customerWalletMutationLedger");

/**
 * Change a customer's available wallet balance using a tenant-scoped
 * compare-and-set write. Invoice wallet allocations advance creditBalanceApplied
 * so customer-summary refreshes do not recreate credit that has already been used.
 */
async function applyCustomerCreditChange({
  clientId,
  userId,
  amount,
  adjustmentDelta = 0,
  appliedDelta = 0,
  minimumBalance = 0,
  insufficientBalanceMessage,
  notFoundMessage = "Customer for this financial operation was not found in your account.",
  missingBalanceMessage = "Client.creditBalance is required for customer credit operations.",
  mutationEvent = null,
  session = null
}) {
  if (!clientId) throw new Error("Customer credit requires a customer.");
  if (!Client.schema.path("creditBalance")) throw new Error(missingBalanceMessage);

  const clientQuery = Client.findOne({ _id: clientId, createdBy: userId })
    .select("creditBalance creditBalanceAdjustment creditBalanceApplied createdBy creditBalanceMutationHistory creditBalanceCompensatedOperationIds +financialSummaryVersion");
  if (session) clientQuery.session(session);
  const client = await clientQuery.lean();
  if (!client) throw new Error(notFoundMessage);

  // Archive the surviving cache before a new append can evict its oldest event.
  // Failure here blocks the balance mutation, so history is never rolled off
  // while the durable ledger is unavailable.
  await archiveClientWalletMutationHistory(client, { session });

  let postedNotes = [];
  const hasStoredAdjustment = client.creditBalanceAdjustment !== undefined
    && client.creditBalanceAdjustment !== null
    && Number.isFinite(Number(client.creditBalanceAdjustment));
  if (!hasStoredAdjustment) {
    const notesQuery = CreditNote.find({
      clientId: client._id,
      createdBy: userId,
      status: "Posted"
    }).select("settlement.customerCreditAmount");
    if (session) notesQuery.session(session);
    postedNotes = await notesQuery.lean();
  }

  let effectiveMinimumBalance = Number(minimumBalance || 0);
  if (mutationEvent?.action === "compensate") {
    const originalOperationId = String(mutationEvent.compensatesOperationId || "").trim();
    const originalMutationQuery = CustomerWalletMutation.findOne({
      createdBy: userId,
      clientId: client._id,
      operationId: originalOperationId
    });
    if (session) originalMutationQuery.session(session);
    const originalMutation = await originalMutationQuery.lean();
    // Never fund the reversal of a newly issued Credit Note credit from the
    // customer's pre-existing wallet funds if that issued credit was already spent.
    if (
      Number(originalMutation?.walletDelta) > 0
      && Number.isFinite(Number(originalMutation?.balanceAfter))
    ) {
      effectiveMinimumBalance = Math.max(
        effectiveMinimumBalance,
        Number(originalMutation.balanceAfter)
      );
    }
  }
  if (mutationEvent?.action === "reverse" && mutationEvent.creditNoteId) {
    const latestCreditNoteMutation = [...(client.creditBalanceMutationHistory || [])]
      .reverse()
      .find(event => String(event.creditNoteId || "") === String(mutationEvent.creditNoteId));
    // Cancellation must leave at least the wallet balance recorded after the
    // Credit Note's latest settlement change; never borrow unrelated customer funds.
    if (Number.isFinite(Number(latestCreditNoteMutation?.balanceAfter))) {
      effectiveMinimumBalance = Math.max(
        effectiveMinimumBalance,
        Number(latestCreditNoteMutation.balanceAfter)
      );
    }
  }

  const mutation = buildClientCreditBalanceMutation({
    client,
    creditNotes: postedNotes,
    amount,
    adjustmentDelta,
    appliedDelta,
    minimumBalance: effectiveMinimumBalance,
    insufficientBalanceMessage
  });
  const filter = { ...mutation.filter };
  const update = {
    ...mutation.update,
    $push: { ...(mutation.update.$push || {}) }
  };

  if (mutationEvent) {
    const operationId = String(mutationEvent.operationId || "").trim();
    const requestId = String(mutationEvent.requestId || "").trim();
    if (!operationId || operationId.length > 64 || !requestId || requestId.length > 100) {
      throw new TypeError("A valid wallet operation and request ID are required for the audit marker.");
    }
    const previousMutationQuery = CustomerWalletMutation.findOne({
      createdBy: userId,
      requestId
    }).sort({ createdAt: -1, _id: -1 });
    if (session) previousMutationQuery.session(session);
    const previousMutation = await previousMutationQuery.lean();
    const compensatedOperationIds = client.creditBalanceCompensatedOperationIds || [];
    const previousMutationWasCompensated = Boolean(previousMutation)
      && (previousMutation.status === "compensated"
        || compensatedOperationIds.includes(String(previousMutation.operationId || "")));
    if (previousMutation && !previousMutationWasCompensated) {
      const conflict = new Error("This wallet request ID has already been recorded. Review its invoice history before retrying.");
      conflict.status = 409;
      throw conflict;
    }
    if (previousMutation && previousMutationWasCompensated) {
      const sameMinorAmount = (left, right) => (
        Number.isFinite(Number(left))
        && Number.isFinite(Number(right))
        && Math.round(Number(left) * 100) === Math.round(Number(right) * 100)
      );
      const matchesCompensatedRequest = mutationEvent.action !== "compensate"
        && String(previousMutation.clientId || "") === String(client._id)
        && String(previousMutation.invoiceId || "") === String(mutationEvent.invoiceId || "")
        && String(previousMutation.creditNoteId || "") === String(mutationEvent.creditNoteId || "")
        && String(previousMutation.action || "") === String(mutationEvent.action || "")
        && sameMinorAmount(previousMutation.amount, mutationEvent.amount)
        && sameMinorAmount(previousMutation.walletDelta, mutationEvent.walletDelta)
        && sameMinorAmount(previousMutation.appliedDelta, mutationEvent.appliedDelta)
        && String(previousMutation.reason || "").trim() === String(mutationEvent.reason || "").trim();
      if (!matchesCompensatedRequest) {
        const conflict = new Error("This wallet request ID was already used for a different invoice operation. Use a new request ID for different financial details.");
        conflict.status = 409;
        throw conflict;
      }
    }
    if (mutationEvent.action === "compensate") {
      const originalOperationId = String(mutationEvent.compensatesOperationId || "").trim();
      const originalMutationQuery = CustomerWalletMutation.findOne({
        createdBy: userId,
        clientId: client._id,
        operationId: originalOperationId
      });
      if (session) originalMutationQuery.session(session);
      const originalMutation = await originalMutationQuery.lean();
      const existingCompensationQuery = CustomerWalletMutation.findOne({
        createdBy: userId,
        compensatesOperationId: originalOperationId
      });
      if (session) existingCompensationQuery.session(session);
      const existingCompensation = await existingCompensationQuery.select("_id").lean();
      const compensationInRecentCache = (client.creditBalanceMutationHistory || []).some(event =>
        String(event.compensatesOperationId || "") === originalOperationId
      );
      if (!originalMutation || originalMutation.status === "compensated"
        || compensatedOperationIds.includes(originalOperationId)
        || existingCompensation || compensationInRecentCache) {
        const conflict = new Error("The original wallet operation is not available for compensation.");
        conflict.status = 409;
        throw conflict;
      }
      const toMinorUnits = value => (
        Number.isFinite(Number(value))
          ? Math.round(Number(value) * 100)
          : null
      );
      const sameWalletDocument = String(originalMutation.invoiceId || "") === String(mutationEvent.invoiceId || "")
        && String(originalMutation.creditNoteId || "") === String(mutationEvent.creditNoteId || "");
      const exactInverse = originalMutation.action !== "compensate"
        && String(originalMutation.clientId || "") === String(client._id)
        && toMinorUnits(mutationEvent.amount) === toMinorUnits(originalMutation.amount)
        && toMinorUnits(mutationEvent.walletDelta) === -toMinorUnits(originalMutation.walletDelta)
        && toMinorUnits(mutationEvent.appliedDelta) === -toMinorUnits(originalMutation.appliedDelta)
        && sameWalletDocument;
      if (!exactInverse) {
        const conflict = new Error("A wallet compensation must exactly reverse the original operation on the same invoice and Credit Note.");
        conflict.status = 409;
        throw conflict;
      }
      filter["creditBalanceMutationHistory.compensatesOperationId"] = { $ne: originalOperationId };
    } else if (!previousMutation) {
      filter["creditBalanceMutationHistory.requestId"] = { $ne: requestId };
    }
    update.$push.creditBalanceMutationHistory = {
      $each: [{
        ...mutationEvent,
        operationId,
        requestId,
        balanceBefore: mutation.currentBalance,
        balanceAfter: mutation.nextBalance,
        status: mutationEvent.action === "compensate" ? "compensated" : "applied"
      }],
      $slice: -100
    };
  } else {
    delete update.$push;
  }

  const options = { new: true, runValidators: true };
  if (session) options.session = session;
  const updated = await Client.findOneAndUpdate(filter, update, options);
  if (!updated) {
    const conflict = new Error("The customer balance changed while this operation was being processed. Refresh and try again.");
    conflict.status = 409;
    throw conflict;
  }
  if (mutationEvent) {
    try {
      await archiveClientWalletMutationHistory(updated, { session });
    } catch (archiveError) {
      if (session) throw archiveError;
      console.error("Customer wallet ledger archival is pending; the committed cache marker is retained:", archiveError);
    }
  }
  return updated;
}

module.exports = { applyCustomerCreditChange };
