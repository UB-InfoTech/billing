const test = require("node:test");
const assert = require("node:assert/strict");
const { sanitizeQuotationInput } = require("../utils/quotationInput");

test("quotation input discards client-supplied identity, lifecycle, totals and payment fields", () => {
  const result = sanitizeQuotationInput({
    quoteNumber: "FAKE-1",
    status: "Accepted",
    createdBy: "someone-else",
    grandTotal: 1,
    paidAmount: 1,
    payments: [{ amount: 1 }],
    creditBalance: 100,
    clientId: "507f1f77bcf86cd799439011",
    subject: "Supply proposal",
    items: [{ name: "Material", quantity: 2, unitPrice: 10, amount: 1, stockMovement: true }]
  });

  assert.equal(result.quoteNumber, undefined);
  assert.equal(result.status, undefined);
  assert.equal(result.createdBy, undefined);
  assert.equal(result.grandTotal, undefined);
  assert.equal(result.paidAmount, undefined);
  assert.equal(result.payments, undefined);
  assert.equal(result.creditBalance, undefined);
  assert.equal(result.items[0].amount, undefined);
  assert.equal(result.items[0].stockMovement, undefined);
  assert.equal(result.subject, "Supply proposal");
});

test("quotation input accepts customer-facing notes and signatory fields but not business snapshots", () => {
  const result = sanitizeQuotationInput({
    customerNotes: "Delivery in two weeks.",
    showSignature: true,
    signatureLabel: "Sales Director",
    businessSnapshot: { contactPerson: "Forged profile name" }
  });
  assert.equal(result.customerNotes, "Delivery in two weeks.");
  assert.equal(result.showSignature, true);
  assert.equal(result.signatureLabel, "Sales Director");
  assert.equal(result.businessSnapshot, undefined,
    "business contact details must be sourced from the saved business profile");
});

test("quotation input normalizes terms and custom fields", () => {
  const result = sanitizeQuotationInput({
    customFields: { source: "website" },
    termsAndConditions: ["Payment within 15 days", "", null],
    items: [{ name: "Custom service", customFields: { category: "service" } }]
  });

  assert.deepEqual(result.customFields, { source: "website" });
  assert.deepEqual(result.termsAndConditions, ["Payment within 15 days"]);
  assert.deepEqual(result.items[0].customFields, { category: "service" });
});

test("quotation input accepts payment terms but ignores conversion metadata", () => {
  const result = sanitizeQuotationInput({
    paymentTerms: "60",
    sourceQuotationId: "507f1f77bcf86cd799439011",
    convertedOrderId: "507f1f77bcf86cd799439012",
    revisionNumber: 99,
    isCurrentRevision: false
  });
  assert.equal(result.paymentTerms, "60");
  assert.equal(result.sourceQuotationId, undefined);
  assert.equal(result.convertedOrderId, undefined);
  assert.equal(result.revisionNumber, undefined);
  assert.equal(result.isCurrentRevision, undefined);
});
