import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildQuotationRevisionComparison } from "./quotationRevisionDiff.js";

const quotationPage = readFileSync(new URL("../pages/Quotations.jsx", import.meta.url), "utf8");
const quotationRoutes = readFileSync(new URL("../../../backend/routes/quotationRoutes.js", import.meta.url), "utf8");

const previous = {
  subject: "Fabric supply",
  referenceNumber: "ENQ-001",
  projectReference: "PROJECT-RED",
  enquiryReference: "CALL-21",
  quoteDate: "2026-12-01T00:00:00.000Z",
  expiryDate: "2026-12-15T00:00:00.000Z",
  paymentTerms: "30",
  currency: "INR",
  customerSnapshot: {
    displayName: "Old Customer Name",
    contactName: "Old Contact",
    billingAddress: "Old Road, Surat",
    shippingAddress: "Old Delivery Road",
    gstNumber: "24AAAAA1111A1Z1"
  },
  items: [
    { name: "Cotton fabric", sku: "FAB-01", description: "Blue", quantity: 10, qtyUnit: "MTR", unitPrice: 100, amount: 1000 }
  ],
  taxPercentage: 5,
  discountRate: 0,
  subTotal: 1000,
  discountAmount: 0,
  taxAmount: 50,
  shippingCharges: 50,
  otherCharges: 0,
  roundOff: 0,
  grandTotal: 1100,
  termsAndConditions: ["Payment within 30 days"],
  pageSize: "A4",
  orientation: "portrait",
  customerNotes: "Delivery in December",
  internalNotes: "Private staff margin discussion."
};

const current = {
  ...previous,
  subject: "Fabric supply - revised",
  paymentTerms: "60",
  customerSnapshot: {
    ...previous.customerSnapshot,
    displayName: "New Customer Name",
    shippingAddress: "New Delivery Road"
  },
  items: [
    { name: "Cotton fabric", sku: "FAB-01", description: "Blue", quantity: 12, qtyUnit: "MTR", unitPrice: 110, amount: 1320 },
    { name: "Dyeing service", sku: "SRV-02", description: "Custom dye", quantity: 1, qtyUnit: "JOB", unitPrice: 200, amount: 200 }
  ],
  taxPercentage: 18,
  discountRate: 5,
  subTotal: 1520,
  discountAmount: 76,
  taxAmount: 259.92,
  shippingCharges: 75,
  otherCharges: 25,
  roundOff: 0.08,
  grandTotal: 1804,
  termsAndConditions: ["Payment within 60 days", "Delivery after approval"],
  pageSize: "A5",
  orientation: "landscape",
  customerNotes: "Delivery in January",
  internalNotes: "Different private margin discussion."
};

test("revision comparison highlights customer, item, tax, charges, terms and document changes", () => {
  const rows = buildQuotationRevisionComparison(previous, current);
  const labels = rows.map(row => row.label);
  for (const label of [
    "Customer", "Subject", "Payment terms", "Item 1", "Item 2",
    "Tax rate", "Discount rate", "Subtotal", "Discount", "Tax",
    "Shipping charges", "Other charges", "Round-off", "Quotation total",
    "Terms and conditions", "Page layout", "Customer-facing notes"
  ]) assert.ok(labels.includes(label), label);
  const amount = rows.find(row => row.label === "Quotation total");
  assert.match(amount.before, /1,100\.00/);
  assert.match(amount.after, /1,804\.00/);
});

test("comparison omits fields that did not change and never exposes internal notes", () => {
  const rows = buildQuotationRevisionComparison(previous, {
    ...previous,
    internalNotes: "A changed private note that must never appear in comparisons."
  });
  assert.deepEqual(rows, []);
  assert.ok(!JSON.stringify(rows).includes("internalNotes"));
  assert.ok(!JSON.stringify(rows).includes("Private staff margin"));
});

test("comparison handles removed items and missing revision inputs", () => {
  const rows = buildQuotationRevisionComparison(previous, {
    ...previous,
    items: []
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, "Item 1");
  assert.notEqual(rows[0].before, "—");
  assert.equal(rows[0].after, "—");
  assert.deepEqual(buildQuotationRevisionComparison(null, previous), []);
  assert.deepEqual(buildQuotationRevisionComparison(previous, null), []);
});

test("comparison formats each version using the currency saved on that version", () => {
  const rows = buildQuotationRevisionComparison(
    { ...previous, currency: "INR" },
    { ...previous, currency: "USD", grandTotal: 1250 }
  );
  const total = rows.find(row => row.label === "Quotation total");
  assert.match(total.before, /₹/);
  assert.match(total.after, /\$/);
  assert.ok(rows.some(row => row.label === "Currency"));
});

test("the quotation workspace provides a field-level previous-version comparison", () => {
  assert.ok(quotationPage.includes("buildQuotationRevisionComparison"));
  assert.ok(quotationPage.includes("Compare with previous"));
  assert.ok(quotationPage.includes("What changed?"));
  assert.ok(quotationPage.includes("Previous version"));
  assert.ok(quotationPage.includes("Current version"));
  assert.ok(quotationPage.includes("revisionComparisonRows"));
  assert.ok(quotationPage.includes("Open previous version"));
  assert.ok(quotationRoutes.includes('"customerSnapshot.displayName"'));
  assert.ok(quotationRoutes.includes('"items.unitPrice"'));
  const revisionsRoute = quotationRoutes.slice(
    quotationRoutes.indexOf('router.get("/:id/revisions"'),
    quotationRoutes.indexOf('router.post("/:id/revisions"')
  );
  assert.ok(!revisionsRoute.includes("internalNotes"));
});

test("comparison reports only meaningful numeric changes rounded to paise", () => {
  const rows = buildQuotationRevisionComparison(
    { ...previous, grandTotal: 100.001 },
    { ...previous, grandTotal: 100.004 }
  );
  assert.deepEqual(rows, []);
});
