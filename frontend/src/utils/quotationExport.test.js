import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import {
  buildQuotationExportData,
  buildQuotationExportFingerprint,
  buildQuotationWorkbook,
  collectConsistentQuotationExport,
  getQuotationExportIds,
  validateQuotationExportPage
} from "./quotationExport.js";

const quotationPage = readFileSync(new URL("../pages/Quotations.jsx", import.meta.url), "utf8");
const quotationExportUtility = readFileSync(new URL("./quotationExport.js", import.meta.url), "utf8");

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
    convertedOrderId: "private-invoice-id",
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
  for (const secret of ["Private staff note", "secret-send-token", "secret-public-token", "secret@example.test", "private-user", "private-client", "private-product", "private-invoice-id"]) {
    assert.ok(!serialized.includes(secret), secret);
  }
  assert.equal(result.summaries[0].Quotation_Number, "QT-PRIVATE");
  assert.equal(result.lineItems[0].Item, "Item");
});

test("quotation export validates page metadata, page sizes and unique record identifiers", () => {
  const page = {
    quotations: [
      { _id: "quote-1", quoteNumber: "QT-1", grandTotal: 100 },
      { _id: "quote-2", quoteNumber: "QT-2", grandTotal: 200 }
    ],
    page: 1,
    limit: 2,
    total: 3,
    pages: 2
  };
  assert.deepEqual(
    validateQuotationExportPage(page, { page: 1, limit: 2, total: 3, pages: 2 }),
    page.quotations
  );

  assert.throws(
    () => validateQuotationExportPage({ ...page, total: 4 }, { page: 1, limit: 2, total: 3, pages: 2 }),
    /changed during export/
  );
  assert.throws(
    () => validateQuotationExportPage(page, { page: 1, limit: 2, total: 3, pages: 1 }),
    /page count is inconsistent/
  );
  assert.throws(
    () => validateQuotationExportPage({ ...page, quotations: [page.quotations[0]] }, { page: 1, limit: 2, total: 3, pages: 2 }),
    /page was being read/
  );
  assert.throws(
    () => validateQuotationExportPage({ ...page, quotations: [{ quoteNumber: "QT-MISSING-ID" }, page.quotations[1]] }, { page: 1, limit: 2, total: 3, pages: 2 }),
    /missing its record identifier/
  );
  assert.throws(
    () => validateQuotationExportPage({ ...page, quotations: [page.quotations[0], page.quotations[0]] }, { page: 1, limit: 2, total: 3, pages: 2 }),
    /more than once/
  );
});

test("quotation export IDs and fingerprint detect duplicate, reordered or edited records", () => {
  const original = [
    {
      _id: "quote-1",
      quoteNumber: "QT-1",
      status: "Draft",
      grandTotal: 100,
      internalNotes: "Private note one"
    },
    {
      _id: "quote-2",
      quoteNumber: "QT-2",
      status: "Sent",
      grandTotal: 200,
      internalNotes: "Private note two"
    }
  ];
  const ids = getQuotationExportIds(original);
  assert.deepEqual(ids, ["quote-1", "quote-2"]);
  assert.throws(() => getQuotationExportIds([original[0], original[0]]), /more than once/);
  assert.notEqual(
    buildQuotationExportFingerprint(original),
    buildQuotationExportFingerprint([...original].reverse())
  );
  assert.notEqual(
    buildQuotationExportFingerprint(original),
    buildQuotationExportFingerprint([{ ...original[0], grandTotal: 125 }, original[1]])
  );
  assert.equal(
    buildQuotationExportFingerprint(original),
    buildQuotationExportFingerprint(original.map(item => ({ ...item, internalNotes: "A changed internal note" }))),
    "changes to staff-only notes do not affect customer-facing workbook data"
  );
});

test("quotation workbook builds separate formatted sheets with safe text and numeric cells", () => {
  const result = buildQuotationWorkbook([{
    _id: "private-record-id",
    quoteNumber: '=HYPERLINK("https://unsafe.example","QT-001")',
    revisionNumber: 0,
    status: "Accepted",
    quoteDate: "2027-01-01T00:00:00.000Z",
    expiryDate: "2027-01-15T00:00:00.000Z",
    customerSnapshot: {
      displayName: '=HYPERLINK("https://unsafe.example","Customer")',
      email: "buyer@example.test",
      city: "Surat",
      state: "Gujarat",
      pinCode: "395001"
    },
    enquiryReference: "ENQ-2027-01",
    items: [{
      name: '=HYPERLINK("https://unsafe.example","Item")',
      sku: "SKU-1",
      quantity: 2,
      qtyUnit: "PCS",
      unitPrice: 50,
      amount: 100
    }],
    discountRate: 5,
    taxPercentage: 18,
    subTotal: 100,
    discountAmount: 5,
    taxableValue: 95,
    taxAmount: 17.1,
    cgstAmount: 8.55,
    sgstAmount: 8.55,
    shippingCharges: 10,
    grandTotal: 122.1,
    currency: "INR"
  }]);

  const { workbook, summaryCount, lineItemCount } = result;
  assert.deepEqual(workbook.SheetNames, ["Quotations", "Line Items"]);
  assert.equal(summaryCount, 1);
  assert.equal(lineItemCount, 1);

  const summary = workbook.Sheets.Quotations;
  const lines = workbook.Sheets["Line Items"];
  const column = (sheet, field) => {
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    for (let index = range.s.c; index <= range.e.c; index += 1) {
      if (sheet[XLSX.utils.encode_cell({ r: 0, c: index })]?.v === field) return index;
    }
    return -1;
  };
  const summaryCell = field => summary[XLSX.utils.encode_cell({ r: 1, c: column(summary, field) })];
  const lineCell = field => lines[XLSX.utils.encode_cell({ r: 1, c: column(lines, field) })];

  assert.equal(summaryCell("Quotation_Number").t, "s");
  assert.equal(summaryCell("Quotation_Number").v, '=HYPERLINK("https://unsafe.example","QT-001")');
  assert.equal(summaryCell("Quotation_Number").f, undefined);
  assert.equal(summaryCell("Enquiry_Reference").v, "ENQ-2027-01");
  assert.equal(summaryCell("Billing_City").v, "Surat");
  assert.equal(summaryCell("Billing_State").v, "Gujarat");
  assert.equal(summaryCell("PIN_Code").v, "395001");
  assert.equal(summaryCell("Customer").t, "s");
  assert.equal(summaryCell("Customer").f, undefined);
  assert.equal(lineCell("Item").t, "s");
  assert.equal(lineCell("Item").f, undefined);

  assert.equal(summaryCell("Quotation_Total").t, "n");
  assert.equal(summaryCell("Quotation_Total").v, 122.1);
  assert.equal(summaryCell("Quotation_Total").z, "#,##0.00;[Red](#,##0.00)");
  assert.equal(summaryCell("Discount_Rate_Percent").z, '0.00"%"');
  assert.equal(summaryCell("Tax_Rate_Percent").z, '0.00"%"');
  assert.equal(summaryCell("Quotation_Date").z, "dd-mmm-yyyy");
  assert.equal(lineCell("Rate").t, "n");
  assert.equal(lineCell("Rate").z, "#,##0.00;[Red](#,##0.00)");
  assert.ok(summary["!autofilter"]?.ref);
  assert.ok(lines["!autofilter"]?.ref);
  assert.ok(summary["!cols"][column(summary, "Customer_Email")].wch >= 30);
  assert.equal(column(summary, "Converted_Invoice_ID"), -1);
});

test("quotation export collector reads and verifies every matching page", async () => {
  const records = [
    { _id: "quote-1", quoteNumber: "QT-1", status: "Draft", grandTotal: 100 },
    { _id: "quote-2", quoteNumber: "QT-2", status: "Sent", grandTotal: 200 },
    { _id: "quote-3", quoteNumber: "QT-3", status: "Accepted", grandTotal: 300 }
  ];
  const calls = [];
  const progress = [];
  const fetchPage = async page => {
    calls.push(page);
    const rows = page === 1 ? records.slice(0, 2) : records.slice(2);
    return {
      quotations: rows,
      page,
      limit: 2,
      total: 3,
      pages: 2
    };
  };

  const result = await collectConsistentQuotationExport({
    fetchPage,
    limit: 2,
    concurrency: 2,
    onProgress: value => progress.push(value)
  });

  assert.deepEqual(result.quotations.map(item => item._id), ["quote-1", "quote-2", "quote-3"]);
  assert.equal(result.total, 3);
  assert.equal(result.pages, 2);
  assert.deepEqual(calls, [1, 2, 1, 2]);
  assert.ok(progress.some(value => value.phase === "collecting"));
  assert.ok(progress.some(value => value.phase === "verifying"));
  assert.equal(progress.at(-1).phase, "ready");
  assert.equal(progress.at(-1).percent, 95);
});

test("quotation export collector rejects changes made while pages are being collected", async () => {
  let firstPageCalls = 0;
  const original = [
    { _id: "quote-1", quoteNumber: "QT-1", grandTotal: 100 },
    { _id: "quote-2", quoteNumber: "QT-2", grandTotal: 200 },
    { _id: "quote-3", quoteNumber: "QT-3", grandTotal: 300 }
  ];
  const fetchPage = async page => {
    if (page === 1) {
      firstPageCalls += 1;
      const rows = firstPageCalls === 1
        ? original.slice(0, 2)
        : [{ ...original[0], grandTotal: 125 }, original[1]];
      return { quotations: rows, page, limit: 2, total: 3, pages: 2 };
    }
    return { quotations: original.slice(2), page, limit: 2, total: 3, pages: 2 };
  };

  await assert.rejects(
    () => collectConsistentQuotationExport({ fetchPage, limit: 2 }),
    /data changed while the export was being prepared/
  );
});

test("quotation export collector rejects duplicates across pages and does not create a partial result", async () => {
  const fetchPage = async page => ({
    quotations: page === 1
      ? [{ _id: "quote-1" }, { _id: "quote-2" }]
      : [{ _id: "quote-2" }],
    page,
    limit: 2,
    total: 3,
    pages: 2
  });

  await assert.rejects(
    () => collectConsistentQuotationExport({ fetchPage, limit: 2 }),
    /duplicate record/
  );
});

test("quotation export collector keeps page reads bounded and rejects oversized workbooks early", async () => {
  let active = 0;
  let maximumActive = 0;
  const records = Array.from({ length: 9 }, (_, index) => ({
    _id: "quote-" + (index + 1),
    quoteNumber: "QT-" + (index + 1),
    grandTotal: index * 100
  }));
  const fetchPage = async page => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active -= 1;
    return {
      quotations: [records[page - 1]],
      page,
      limit: 1,
      total: records.length,
      pages: records.length
    };
  };

  const result = await collectConsistentQuotationExport({
    fetchPage,
    limit: 1,
    concurrency: 3
  });
  assert.equal(result.quotations.length, 9);
  assert.ok(maximumActive > 1);
  assert.ok(maximumActive <= 3);

  let calls = 0;
  await assert.rejects(
    () => collectConsistentQuotationExport({
      fetchPage: async () => {
        calls += 1;
        return { quotations: [], page: 1, limit: 2, total: 21, pages: 11 };
      },
      limit: 2,
      maximumRecords: 20
    }),
    /Narrow the filters to 20 or fewer/
  );
  assert.equal(calls, 1, "oversized exports are rejected before any later page is downloaded");
});

test("quotation export collector handles an empty filtered result without a second pass", async () => {
  const calls = [];
  const result = await collectConsistentQuotationExport({
    fetchPage: async page => {
      calls.push(page);
      return { quotations: [], page: 1, limit: 100, total: 0, pages: 1 };
    }
  });
  assert.deepEqual(result, { quotations: [], total: 0, pages: 1 });
  assert.deepEqual(calls, [1]);
});

test("quotation export downloads all filtered pages into separate summary and line-item sheets", () => {
  assert.ok(quotationPage.includes('import * as XLSX from "xlsx"'));
  assert.ok(quotationPage.includes("const exportQuotations = useCallback(async"));
  assert.ok(quotationPage.includes('limit: String(limit)'));
  assert.ok(quotationPage.includes("collectConsistentQuotationExport({"));
  assert.ok(quotationPage.includes("maximumRecords: 20000"));
  assert.ok(quotationPage.includes("concurrency: 8"));
  assert.ok(quotationPage.includes("fetchPage: async currentPage"));
  assert.ok(quotationPage.includes("onProgress: progress =>"));
  assert.ok(quotationPage.includes("setExportProgressPercent"));
  assert.ok(quotationPage.includes('aria-label="Quotation export progress"'));
  assert.ok(quotationExportUtility.includes("validateQuotationExportPage"));
  assert.ok(quotationExportUtility.includes("buildQuotationExportFingerprint"));
  assert.ok(quotationExportUtility.includes("seenIds.has(id)"));
  assert.ok(quotationPage.includes('params.set("search", search.trim())'));
  assert.ok(quotationPage.includes('params.set("status", status)'));
  assert.ok(quotationPage.includes('params.set("clientId", clientFilter)'));
  assert.ok(quotationPage.includes('params.set("from", dateFrom)'));
  assert.ok(quotationPage.includes('params.set("to", dateTo)'));
  assert.ok(quotationExportUtility.includes('book_append_sheet(workbook, summarySheet, "Quotations")'));
  assert.ok(quotationExportUtility.includes('book_append_sheet(workbook, itemSheet, "Line Items")'));
  assert.ok(quotationExportUtility.includes('Discount_Rate_Percent: true'));
  assert.ok(quotationExportUtility.includes("Tax_Rate_Percent: true"));
  assert.ok(quotationPage.includes("buildQuotationWorkbook(allMatchingQuotations)"));
  assert.ok(quotationPage.includes('disabled={loading || exporting}'));
});

test("quotation export has a clear safety limit for oversized workbooks and concurrent changes", () => {
  assert.ok(quotationPage.includes("maximumRecords: 20000"));
  assert.ok(quotationExportUtility.includes("lineItems.length > 1048575"));
  assert.ok(quotationExportUtility.includes("The quotation list changed during export"));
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
