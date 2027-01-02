const { getLatestPaymentDate } = require("./paymentDateSummary");

/**
 * Build a compare-and-swap update for an invoice's payment history.
 *
 * Match the invoice revision and due balance before replacing its embedded
 * payment array. Using updatedAt for current records avoids fragile exact BSON
 * array equality while still preventing a stale edit from removing a concurrent
 * payment. Older records without a timestamp retain the legacy array guard.
 */
function buildPaymentArrayMutationOperation({
  orderId,
  createdBy,
  expectedDueAmount,
  expectedPayments,
  expectedUpdatedAt,
  nextPayments,
  paymentHistoryEvent
}) {
  if (!orderId || createdBy === undefined || createdBy === null) {
    throw new TypeError("Invoice ID and business ownership are required.");
  }
  if (expectedDueAmount !== undefined && expectedDueAmount !== null &&
      (!Number.isFinite(Number(expectedDueAmount)) || Number(expectedDueAmount) < 0)) {
    throw new TypeError("Expected invoice balance must be a valid non-negative number.");
  }
  if (expectedPayments !== undefined && !Array.isArray(expectedPayments) && expectedPayments !== null) {
    throw new TypeError("Expected payment history must be an array or null.");
  }
  if (!Array.isArray(nextPayments)) {
    throw new TypeError("Updated payment history must be an array.");
  }
  const filter = {
    _id: orderId,
    createdBy,
    dueAmount: expectedDueAmount === undefined
      ? { $exists: false }
      : expectedDueAmount
  };
  const hasUpdatedAt = expectedUpdatedAt instanceof Date
    && !Number.isNaN(expectedUpdatedAt.getTime());

  if (hasUpdatedAt) {
    filter.updatedAt = expectedUpdatedAt;
  } else {
    // Legacy documents may not have timestamps. Retain the original history
    // guard for those records rather than making the update unguarded.
    filter.payments = expectedPayments === undefined
      ? { $exists: false }
      : expectedPayments;
  }

  const update = {
    $set: {
      payments: nextPayments,
      lastPaymentDate: getLatestPaymentDate(nextPayments)
    }
  };
  if (paymentHistoryEvent) update.$push = { paymentHistory: paymentHistoryEvent };

  return {
    filter,
    update,
    options: { new: true, runValidators: true }
  };
}

function round2(value) {
  const amount = Number(value || 0);
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

function paymentAuditSnapshot(payment = {}) {
  const customFields = payment.customFields instanceof Map
    ? Object.fromEntries(payment.customFields.entries())
    : payment.customFields && typeof payment.customFields === "object" && !Array.isArray(payment.customFields)
      ? { ...payment.customFields }
      : {};
  return {
    amount: round2(payment.amount),
    paymentDate: payment.paymentDate ? new Date(payment.paymentDate) : null,
    method: payment.method || "Cash",
    amountReference: String(payment.amountReference || ""),
    processedBy: payment.processedBy || null,
    ...(Object.keys(customFields).length ? { customFields } : {})
  };
}

module.exports = { buildPaymentArrayMutationOperation, paymentAuditSnapshot };
