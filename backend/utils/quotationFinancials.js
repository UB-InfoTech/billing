const { buildInvoiceLineFinancials } = require("./orderLineFinancials");
const { getInvoiceTaxBreakdown } = require("./invoiceTaxBreakdown");

function numberOrZero(value) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function clampRate(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(100, Math.max(0, number)) : fallback;
}

function round2(value) {
  return Math.round((numberOrZero(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Quote values use the same paise-safe line allocation as invoices, but remain
 * commercial snapshots. This function never writes to invoices, stock or ledgers.
 */
function calculateQuotationFinancials(input = {}, profile = {}) {
  const sourceItems = Array.isArray(input.items) ? input.items : [];
  const discountRate = clampRate(input.discountRate, 0);
  const taxPercentage = clampRate(input.taxPercentage, 5);
  const shippingCharges = Math.max(0, round2(input.shippingCharges));
  const otherCharges = Math.max(0, round2(input.otherCharges));
  const lines = buildInvoiceLineFinancials(sourceItems, discountRate);
  const taxAmount = round2(lines.taxableTotal * taxPercentage / 100);
  const taxBreakdown = getInvoiceTaxBreakdown({
    State: input.state || input.customerSnapshot?.state || "",
    stateCode: input.stateCode || input.customerSnapshot?.stateCode || "",
    taxPercentage,
    taxAmount
  }, profile);
  const beforeRoundOff = round2(lines.taxableTotal + taxAmount + shippingCharges + otherCharges);
  const grandTotal = Math.max(0, Math.round(beforeRoundOff));
  const roundOff = round2(grandTotal - beforeRoundOff);
  const items = lines.lines.map(line => ({
    ...line.item,
    amount: line.amount,
    discountAmount: line.discountAmount,
    taxableAmount: line.taxableAmount
  }));

  return {
    items,
    discountRate,
    taxPercentage,
    subTotal: lines.subtotal,
    discountAmount: lines.discountAmount,
    taxableValue: lines.taxableTotal,
    taxAmount,
    cgstAmount: taxBreakdown.orderTaxAmount,
    sgstAmount: taxBreakdown.orderSgstTaxAmount,
    igstAmount: taxBreakdown.orderIgstTaxAmount,
    isInterStateSupply: taxBreakdown.isInterStateSupply,
    shippingCharges,
    otherCharges,
    roundOff,
    grandTotal
  };
}

module.exports = { calculateQuotationFinancials, round2 };