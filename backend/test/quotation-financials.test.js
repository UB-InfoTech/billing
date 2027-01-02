const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateQuotationFinancials } = require("../utils/quotationFinancials");

test("quotation calculations reuse paise-safe invoice line discounts and local GST", () => {
  const result = calculateQuotationFinancials({
    items: [{ name: "Item A", quantity: 2, unitPrice: 100, qtyUnit: "PCS" }],
    discountRate: 10,
    taxPercentage: 18,
    state: "Gujarat",
    stateCode: "24"
  }, { state: "Gujarat", stateCode: 24 });

  assert.equal(result.subTotal, 200);
  assert.equal(result.discountAmount, 20);
  assert.equal(result.taxableValue, 180);
  assert.equal(result.taxAmount, 32.4);
  assert.equal(result.cgstAmount, 16.2);
  assert.equal(result.sgstAmount, 16.2);
  assert.equal(result.igstAmount, 0);
  assert.equal(result.grandTotal, 212);
  assert.equal(result.roundOff, -0.4);
  assert.equal(result.items[0].taxableAmount, 180);
});

test("inter-state quotation tax is represented as IGST", () => {
  const result = calculateQuotationFinancials({
    items: [{ name: "Service", quantity: 1, unitPrice: 100, qtyUnit: "PCS" }],
    taxPercentage: 18,
    state: "Maharashtra",
    stateCode: "27"
  }, { state: "Gujarat", stateCode: 24 });

  assert.equal(result.taxableValue, 100);
  assert.equal(result.cgstAmount, 0);
  assert.equal(result.sgstAmount, 0);
  assert.equal(result.igstAmount, 18);
  assert.equal(result.grandTotal, 118);
});

test("additional commercial charges are included without payment or inventory values", () => {
  const result = calculateQuotationFinancials({
    items: [{ name: "Item", quantity: 1, unitPrice: 100 }],
    taxPercentage: 0,
    shippingCharges: 10,
    otherCharges: 5,
    payments: [{ amount: 99 }],
    creditAppliedAmount: 50
  }, {});

  assert.equal(result.grandTotal, 115);
  assert.equal(Object.hasOwn(result, "payments"), false);
  assert.equal(Object.hasOwn(result, "creditAppliedAmount"), false);
  assert.equal(Object.hasOwn(result, "dueAmount"), false);
});

test("metre-based quotation lines use the invoice billable-metre convention", () => {
  const result = calculateQuotationFinancials({
    items: [{ name: "Fabric", qtyUnit: "MTR", quantity: 2, MTR: 2, unitPrice: 12 }],
    taxPercentage: 0
  }, {});

  assert.equal(result.subTotal, 24);
  assert.equal(result.items[0].amount, 24);
  assert.equal(result.grandTotal, 24);
});