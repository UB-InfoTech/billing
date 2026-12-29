const { paymentAuditSnapshot } = require("./paymentArrayMutation");

function moneyToCents(value) {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) {
    return null;
  }
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  const cents = Math.round((amount + Number.EPSILON) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function isValidBulkPaymentRecoveryAllocation(allocation = {}) {
  const appliedCents = moneyToCents(allocation.appliedAmount);
  const snapshot = allocation.paymentSnapshot;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;

  const snapshotCents = moneyToCents(snapshot.amount);
  const paymentDate = snapshot.paymentDate instanceof Date
    ? snapshot.paymentDate
    : new Date(snapshot.paymentDate);
  return appliedCents !== null
    && appliedCents > 0
    && snapshotCents === appliedCents
    && !Number.isNaN(paymentDate.getTime())
    && Boolean(String(snapshot.method || "").trim())
    && Boolean(String(snapshot.amountReference || "").trim());
}

function hasUniqueBulkPaymentRecoveryAllocations(allocations) {
  if (!Array.isArray(allocations) || allocations.length === 0) return false;
  const paymentIds = new Set();
  for (const allocation of allocations) {
    const paymentId = String(allocation?.paymentId || "");
    if (!paymentId || paymentIds.has(paymentId)) return false;
    paymentIds.add(paymentId);
  }
  return true;
}

function normalizeSnapshotValue(value, propertyName = "") {
  if (value === null || value === undefined) return null;
  if (propertyName === "processedBy" && value) {
    return { $objectId: String(value) };
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "__invalid_date__" : { $date: value.toISOString() };
  }
  if (value && typeof value.toHexString === "function") {
    return { $objectId: value.toHexString() };
  }
  if (Buffer.isBuffer(value)) return { $buffer: value.toString("base64") };
  if (value instanceof Map) {
    return normalizeSnapshotValue(Object.fromEntries(value.entries()));
  }
  if (Array.isArray(value)) return value.map(item => normalizeSnapshotValue(item));
  if (typeof value === "object") {
    return Object.keys(value).sort().reduce((result, key) => {
      result[key] = normalizeSnapshotValue(value[key], key);
      return result;
    }, {});
  }
  return value;
}

function paymentSnapshotKey(payment) {
  return JSON.stringify(normalizeSnapshotValue(paymentAuditSnapshot(payment)));
}

function matchesBulkPaymentRecoveryAllocation(payment, allocation, paymentReference) {
  if (!payment || !isValidBulkPaymentRecoveryAllocation(allocation)) return false;
  if (String(payment._id || "") !== String(allocation.paymentId || "")) return false;

  const expectedReference = String(allocation.paymentSnapshot.amountReference || "");
  if (!expectedReference || expectedReference !== String(paymentReference || "")) return false;

  try {
    return paymentSnapshotKey(payment) === paymentSnapshotKey(allocation.paymentSnapshot);
  } catch {
    return false;
  }
}

module.exports = {
  moneyToCents,
  isValidBulkPaymentRecoveryAllocation,
  hasUniqueBulkPaymentRecoveryAllocations,
  matchesBulkPaymentRecoveryAllocation
};
