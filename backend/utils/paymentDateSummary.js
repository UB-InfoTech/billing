function toValidDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Return the latest effective payment date, independent of array insertion
 * order. Legacy payments without a valid paymentDate fall back to createdAt.
 */
function getLatestPaymentDate(payments = []) {
  let latest = null;
  for (const payment of Array.isArray(payments) ? payments : []) {
    const date = toValidDate(payment?.paymentDate) || toValidDate(payment?.createdAt);
    if (date && (!latest || date.getTime() > latest.getTime())) latest = date;
  }
  return latest;
}

module.exports = { getLatestPaymentDate };
