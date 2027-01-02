import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildQuotationExportData } from "./quotationExport.js";

const quotationPage = readFileSync(new URL("../pages/Quotations.jsx", import.meta.url), "utf8");

test("quotation export creates one summary row and one row per item", () => {
  const result = buildQuotationExportData([{
    quoteNumber: "QT-00001",
    revisionNumber: 1,
    status: "Accepted",
    quoteDate: "2027-01-01T00:00:00.000Z",
    expiryDate: "2027-01-15T00:00:00.000Z",
    currency: "INR",
    subject: "Fabric supply",
    customerSnapshot: {
      displayName: "Customer & Sons",
      companyName: "Customer Private Limited",
      contactName: "Purchase Manager",
      email: "buyer@example.test",
      phone: "9876543210",
      gstNumber: "24ABCDE1234F1Z5",
      billingAddress: "Surat",
      shippingAddress: "Vadodara"
    },
    items: [
      { name: "Blue cotton", sku: "FAB-01", hsnSac: "5208", quantity: 2.5, qtyUnit: "MTR", cut: 0.5, MTR: 1.25, shortPcs: 0.25, unitPrice: 100, discountAmount: 10, taxableAmount: 240, amount: 240 },
      { name: "Dyeing", sku: "SRV-01", quantity: 1, qtyUnit: "JOB", unitPrice: 200, amount: 200 }
    ],
    subTotal: 450,
    discountRate: 2,
    discountAmount: 9,
    taxableValue: 441,
    taxPercentage: 18,
    isInterStateSupply: false,
    cgstAmount: 39.69,
    sgstAmount: 39.69,
    igstAmount: 0,
    shippingCharges: 10,
    otherCharges: 5,
    roundOff: 0.62,
    grandTotal: 535,
    amountInWords: "Five Hundred Thirty Five Rupees Only",
    paymentTerms: "30",
    convertedOrderId: "invoice-123",
    createdAt: "2027-01-01T01:00:00.000Z",
    updatedAt: "2027-01-02T01:00:00.000Z"
  }]);

  assert.equal(result.summaries.length, 1);
  assert.equal(result.summaries[0].Quotation_Number, "QT-00001");
  assert.equal(result.summaries[0].Version, "V2");
  assert.equal(result.summaries[0].Customer, "Customer & Sons");
  assert.equal(result.summaries[0].Tax_Method, "CGST + SGST");
  assert.equal(result.summaries[0].Quotation_Total, 535);
  assert.ok(result.summaries[0].Quotation_Date instanceof Date);
  assert.equal(result.lineItems.length, 2);
  assert.equal(result.lineItems[0].Quantity, 2.5);
  assert.equal(result.lineItems[0].Metres, 1.25);
  assert.equal(result.lineItems[0].Rate, 100);
  assert.equal(result.lineItems[1].Line_Amount, 200);
});

test("inter-state quotation export reports IGST and preserves currency", () => {
  const result = buildQuotationExportData([{
    quoteNumber: "QT-IGST",
    status: "Sent",
    currency: "USD",
    isInterStateSupply: true,
    taxPercentage: 18,
    cgstAmount: 0,
    sgstAmount: 0,
    igstAmount: 180,
    grandTotal: 1180
  }]);
  assert.equal(result.summaries[0].Currency, "USD");
  assert.equal(result.summaries[0].Tax_Method, "IGST");
  assert.equal(result.summaries[0].IGST, 180);
  assert.equal(result.summaries[0].Quotation_Total, 1180);
});

test("quotation export is allow-listed and never exports private fields or identifiers", () => {
  const result = buildQuotationExportData([{
    quoteNumber: "QT-PRIVATE",
    internalNotes: "Private staff note",
    emailSendingToken: "secret-send-token",
    publicAccessTokenHash: "secret-public-token",
    sharingHistory: [{ recipient: "secret@example.test" }],
    createdBy: "private-user",
    clientId: "private-client",
    customerSnapshot: { displayName: "Customer" },
    items: [{
      productId: "private-product",
      name: "Item",
      unitPrice: 10,
      quantity: 1,
      amount: 10
    }]
  }]);

  const serialized = JSON.stringify(result);
  for (const secret of ["Private staff note", "secret-send-token", "secret-public-token", "secret@example.test", "private-user", "private-client", "private-product"]) {
    assert.ok(!serialized.includes(secret), secret);
  }
  assert.equal(result.summaries[0].Quotation_Number, "QT-PRIVATE");
  assert.equal(result.lineItems[0].Item, "Item");
});

test("quotation export downloads all filtered pages into separate summary and line-item sheets", () => {
  assert.ok(quotationPage.includes('import * as XLSX from "xlsx"'));
  assert.ok(quotationPage.includes("const exportQuotations = useCallback(async"));
  assert.ok(quotationPage.includes('limit: String(limit)'));
  assert.ok(quotationPage.includes("currentPage <= totalPagesToRead"));
  assert.ok(quotationPage.includes('params.set("search", search.trim())'));
  assert.ok(quotationPage.includes('params.set("status", status)'));
  assert.ok(quotationPage.includes('params.set("clientId", clientFilter)'));
  assert.ok(quotationPage.includes('params.set("from", dateFrom)'));
  assert.ok(quotationPage.includes('params.set("to", dateTo)'));
  assert.ok(quotationPage.includes('book_append_sheet(workbook, summarySheet, "Quotations")'));
  assert.ok(quotationPage.includes('book_append_sheet(workbook, itemSheet, "Line Items")'));
  assert.ok(quotationPage.includes('disabled={loading || exporting}'));
});

test("quotation export has a clear safety limit for oversized workbooks and concurrent changes", () => {
  assert.ok(quotationPage.includes("maximumExportRecords = 20000"));
  assert.ok(quotationPage.includes("lineItems.length > 1048575"));
  assert.ok(quotationPage.includes("The quotation list changed during export"));
  assert.ok(quotationPage.includes("quotation export could not be created"));
});

test("quotation export handles empty, missing and invalid records safely", () => {
  assert.deepEqual(buildQuotationExportData(), { summaries: [], lineItems: [] });
  const result = buildQuotationExportData([null, {}, {
    quoteNumber: "QT-BAD-NUMBER",
    grandTotal: "not-a-number",
    items: [{ name: "Item", quantity: "bad", unitPrice: 20 }]
  }]);
  assert.equal(result.summaries.length, 3);
  assert.equal(result.summaries[2].Quotation_Total, 0);
  assert.equal(result.lineItems[0].Quantity, 0);
  assert.equal(result.lineItems[0].Line_Amount, 0);
});
