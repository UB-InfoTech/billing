const Client = require("../models/Client");
const CreditNote = require("../models/CreditNote");
const { buildClientCreditBalanceMutation } = require("./clientCreditBalance");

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
  session = null
}) {
  if (!clientId) throw new Error("Customer credit requires a customer.");
  if (!Client.schema.path("creditBalance")) throw new Error(missingBalanceMessage);

  const clientQuery = Client.findOne({ _id: clientId, createdBy: userId })
    .select("creditBalance creditBalanceAdjustment creditBalanceApplied createdBy +financialSummaryVersion");
  if (session) clientQuery.session(session);
  const client = await clientQuery.lean();
  if (!client) throw new Error(notFoundMessage);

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

  const mutation = buildClientCreditBalanceMutation({
    client,
    creditNotes: postedNotes,
    amount,
    adjustmentDelta,
    appliedDelta,
    minimumBalance,
    insufficientBalanceMessage
  });
  const options = { new: true, runValidators: true };
  if (session) options.session = session;
  const updated = await Client.findOneAndUpdate(mutation.filter, mutation.update, options);
  if (!updated) {
    const conflict = new Error("The customer balance changed while this operation was being processed. Refresh and try again.");
    conflict.status = 409;
    throw conflict;
  }
  return updated;
}

module.exports = { applyCustomerCreditChange };
