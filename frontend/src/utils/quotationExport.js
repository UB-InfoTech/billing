import * as XLSX from "xlsx";

const numeric = value => {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount : 0;
};

const textValue = value => String(value ?? "").replace(/\s+/g, " ").trim();

const dateValue = value => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : "";
};

function validateQuotationExportPage(payload, expected = {}) {
  const page = Math.max(1, Math.floor(Number(expected.page) || 1));
  const limit = Math.max(1, Math.floor(Number(expected.limit) || 1));
  const total = Math.max(0, Math.floor(Number(expected.total) || 0));
  const pages = Math.max(1, Math.floor(Number(expected.pages) || 1));
  const calculatedPages = Math.max(1, Math.ceil(total / limit));
  const receivedRows = payload?.quotations;

  if (!Array.isArray(receivedRows)) {
    throw new Error("The quotation export response did not contain a valid record page.");
  }
  if (pages !== calculatedPages) {
    throw new Error("The quotation export page count is inconsistent. Refresh the list and export again.");
  }
  if (
    Number(payload?.page) !== page ||
    Number(payload?.limit) !== limit ||
    Number(payload?.total) !== total ||
    Number(payload?.pages) !== pages
  ) {
    throw new Error("The quotation list changed during export. Refresh the list and export again.");
  }

  const expectedRowCount = Math.max(0, Math.min(limit, total - ((page - 1) * limit)));
  if (receivedRows.length !== expectedRowCount) {
    throw new Error("The quotation list changed while an export page was being read. Refresh and export again.");
  }

  const seen = new Set();
  for (const quote of receivedRows) {
    const id = textValue(quote?._id);
    if (!id) {
      throw new Error("A quotation is missing its record identifier. Refresh the list before exporting.");
    }
    if (seen.has(id)) {
      throw new Error("The same quotation appeared more than once during export. Refresh and try again.");
    }
    seen.add(id);
  }

  return receivedRows;
}

function getQuotationExportIds(quotations = []) {
  const seen = new Set();
  const ids = [];
  for (const quote of Array.isArray(quotations) ? quotations : []) {
    const id = textValue(quote?._id);
    if (!id) throw new Error("A quotation is missing its record identifier. Refresh the list before exporting.");
    if (seen.has(id)) throw new Error("The same quotation appeared more than once during export. Refresh and try again.");
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function buildQuotationExportFingerprint(quotations = []) {
  return JSON.stringify(buildQuotationExportData(quotations));
}

async function collectConsistentQuotationExport({
  fetchPage,
  limit = 100,
  maximumRecords = 20000,
  concurrency = 8,
  onProgress = () => {}
} = {}) {
  if (typeof fetchPage !== "function") {
    throw new Error("A quotation page loader is required to export quotations.");
  }

  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 100)));
  const safeMaximum = Math.max(1, Math.floor(Number(maximumRecords) || 20000));
  const batchSize = Math.max(1, Math.min(8, Math.floor(Number(concurrency) || 8)));
  const notify = (phase, collected, total, percent) => {
    onProgress({
      phase,
      collected,
      total,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      message: phase === "collecting"
        ? "Collecting " + collected.toLocaleString("en-IN") + " of " + total.toLocaleString("en-IN") + " quotations…"
        : phase === "verifying"
          ? "Verifying " + collected.toLocaleString("en-IN") + " of " + total.toLocaleString("en-IN") + " quotations…"
          : phase === "ready"
            ? "Quotation data verified. Preparing the Excel workbook…"
            : "Preparing your filtered quotation export…"
    });
  };

  const firstPayload = await fetchPage(1);
  const expectedTotal = Number(firstPayload?.total);
  const totalPages = Number(firstPayload?.pages);
  if (!Number.isSafeInteger(expectedTotal) || expectedTotal < 0) {
    throw new Error("The quotation export returned an invalid total record count.");
  }
  if (expectedTotal > safeMaximum) {
    throw new Error(
      "There are " + expectedTotal.toLocaleString("en-IN") +
      " matching quotations. Narrow the filters to " + safeMaximum.toLocaleString("en-IN") +
      " or fewer records before exporting."
    );
  }

  const calculatedPages = Math.max(1, Math.ceil(expectedTotal / safeLimit));
  if (!Number.isSafeInteger(totalPages) || totalPages !== calculatedPages) {
    throw new Error("The quotation export page count is inconsistent. Refresh the list and export again.");
  }
  const firstPage = validateQuotationExportPage(firstPayload, {
    page: 1,
    limit: safeLimit,
    total: expectedTotal,
    pages: totalPages
  });
  if (expectedTotal === 0) {
    notify("ready", 0, 0, 95);
    return { quotations: [], total: 0, pages: 1 };
  }

  const collected = [...firstPage];
  const seenIds = new Set(getQuotationExportIds(firstPage));
  notify("collecting", collected.length, expectedTotal, (collected.length / expectedTotal) * 50);

  const fetchBatch = async pages => {
    const responses = await Promise.all(pages.map(page => fetchPage(page)));
    return responses.map((payload, index) => validateQuotationExportPage(payload, {
      page: pages[index],
      limit: safeLimit,
      total: expectedTotal,
      pages: totalPages
    }));
  };

  for (let batchStart = 2; batchStart <= totalPages; batchStart += batchSize) {
    const pages = Array.from(
      { length: Math.min(batchSize, totalPages - batchStart + 1) },
      (_, index) => batchStart + index
    );
    const batches = await fetchBatch(pages);
    batches.forEach(rows => {
      for (const id of getQuotationExportIds(rows)) {
        if (seenIds.has(id)) {
          throw new Error("The quotation list changed during export and returned a duplicate record. Refresh and try again.");
        }
        seenIds.add(id);
      }
      collected.push(...rows);
    });
    notify("collecting", collected.length, expectedTotal, (collected.length / expectedTotal) * 50);
  }

  if (collected.length !== expectedTotal || seenIds.size !== expectedTotal) {
    throw new Error("The quotation list changed during export. Refresh the list and export again so no records are missed.");
  }

  const originalIds = getQuotationExportIds(collected);
  const originalFingerprint = buildQuotationExportFingerprint(collected);
  const verified = [];

  for (let batchStart = 1; batchStart <= totalPages; batchStart += batchSize) {
    const pages = Array.from(
      { length: Math.min(batchSize, totalPages - batchStart + 1) },
      (_, index) => batchStart + index
    );
    const batches = await fetchBatch(pages);
    batches.forEach(rows => verified.push(...rows));
    notify("verifying", verified.length, expectedTotal, 50 + (verified.length / expectedTotal) * 45);
  }

  const verifiedIds = getQuotationExportIds(verified);
  if (
    verifiedIds.length !== originalIds.length ||
    verifiedIds.some((id, index) => id !== originalIds[index]) ||
    buildQuotationExportFingerprint(verified) !== originalFingerprint
  ) {
    throw new Error("Quotation data changed while the export was being prepared. No workbook was created; refresh and export again.");
  }

  notify("ready", expectedTotal, expectedTotal, 95);
  return { quotations: collected, total: expectedTotal, pages: totalPages };
}

function buildQuotationWorkbook(quotations = []) {
  const { summaries, lineItems } = buildQuotationExportData(quotations);
  if (!summaries.length) {
    throw new Error("There are no quotations to include in this workbook.");
  }
  if (lineItems.length > 1048575) {
    throw new Error("This export contains more than one million line items. Narrow the filters and export a smaller set.");
  }

  const workbook = XLSX.utils.book_new();
  const summarySheet = XLSX.utils.json_to_sheet(summaries);
  const itemSheet = XLSX.utils.json_to_sheet(lineItems);
  const summaryWidths = {
    Quotation_Number: 18, Version: 10, Status: 14, Quotation_Date: 15, Valid_Until: 15,
    Customer: 28, Customer_Company: 28, Contact_Person: 22, Customer_Email: 30,
    Customer_Phone: 16, Customer_GSTIN: 20, Billing_Address: 34, Billing_City: 18,
    Billing_State: 18, PIN_Code: 12, Shipping_Address: 34,
    Subject: 30, Reference_Number: 20, Project_Reference: 20, Enquiry_Reference: 20, Currency: 12,
    Item_Count: 12, Amount_In_Words: 44, Payment_Terms: 16
  };
  const itemWidths = {
    Quotation_Number: 18, Version: 10, Status: 14, Customer: 28, Currency: 12,
    Line_Number: 10, Item: 30, SKU: 18, Description: 38, HSN_SAC: 14,
    Quantity: 12, Unit: 12, Cut: 12, Metres: 12, Short_Pieces: 14,
    Rate: 16, Line_Discount: 16, Taxable_Value: 16, Line_Amount: 16
  };
  summarySheet["!cols"] = Object.keys(summaries[0] || {}).map(key => ({ wch: summaryWidths[key] || 16 }));
  itemSheet["!cols"] = Object.keys(lineItems[0] || {}).map(key => ({ wch: itemWidths[key] || 16 }));

  const applyNumberFormat = (sheet, fields, format) => {
    if (!sheet["!ref"]) return;
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    for (let column = range.s.c; column <= range.e.c; column += 1) {
      const headerCell = sheet[XLSX.utils.encode_cell({ r: range.s.r, c: column })];
      if (!headerCell || !fields[headerCell.v]) continue;
      for (let row = range.s.r + 1; row <= range.e.r; row += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
        if (cell && typeof cell.v === "number") cell.z = format;
      }
    }
  };

  const summaryCurrencyFields = {
    Subtotal: true, Discount_Amount: true, Taxable_Value: true, CGST: true, SGST: true,
    IGST: true, Shipping_Charges: true, Other_Charges: true, Round_Off: true, Quotation_Total: true
  };
  const itemCurrencyFields = {
    Rate: true, Line_Discount: true, Taxable_Value: true, Line_Amount: true
  };
  applyNumberFormat(summarySheet, summaryCurrencyFields, "#,##0.00;[Red](#,##0.00)");
  applyNumberFormat(itemSheet, itemCurrencyFields, "#,##0.00;[Red](#,##0.00)");
  applyNumberFormat(summarySheet, {
    Discount_Rate_Percent: true,
    Tax_Rate_Percent: true
  }, '0.00"%"');

  for (const field of ["Quotation_Date", "Valid_Until", "Created_At", "Updated_At"]) {
    const column = Object.keys(summaries[0] || {}).indexOf(field);
    if (column < 0) continue;
    const range = summarySheet["!ref"]
      ? XLSX.utils.decode_range(summarySheet["!ref"])
      : { e: { r: 0 } };
    for (let row = 1; row <= range.e.r; row += 1) {
      const cell = summarySheet[XLSX.utils.encode_cell({ r: row, c: column })];
      if (cell && (cell.t === "d" || cell.t === "n")) cell.z = "dd-mmm-yyyy";
    }
  }

  summarySheet["!autofilter"] = { ref: summarySheet["!ref"] || "A1" };
  itemSheet["!autofilter"] = { ref: itemSheet["!ref"] || "A1" };
  XLSX.utils.book_append_sheet(workbook, summarySheet, "Quotations");
  XLSX.utils.book_append_sheet(workbook, itemSheet, "Line Items");

  return {
    workbook,
    summaryCount: summaries.length,
    lineItemCount: lineItems.length
  };
}

function buildQuotationExportData(quotations = []) {
  const source = Array.isArray(quotations) ? quotations : [];
  const summaries = [];
  const lineItems = [];

  for (const quote of source) {
    const customer = quote?.customerSnapshot || {};
    const currency = textValue(quote?.currency || "INR").toUpperCase() || "INR";
    const quoteNumber = textValue(quote?.quoteNumber);
    const revisionNumber = Math.max(0, Math.floor(numeric(quote?.revisionNumber)));
    const version = "V" + (revisionNumber + 1);
    const itemList = Array.isArray(quote?.items) ? quote.items : [];
    const quoteTotal = numeric(quote?.grandTotal);
    const isInterStateSupply = Boolean(quote?.isInterStateSupply);

    summaries.push({
      Quotation_Number: quoteNumber,
      Version: version,
      Status: textValue(quote?.status),
      Quotation_Date: dateValue(quote?.quoteDate),
      Valid_Until: dateValue(quote?.expiryDate),
      Customer: textValue(customer.displayName),
      Customer_Company: textValue(customer.companyName),
      Contact_Person: textValue(customer.contactName),
      Customer_Email: textValue(customer.email),
      Customer_Phone: textValue(customer.phone),
      Customer_GSTIN: textValue(customer.gstNumber),
      Billing_Address: textValue(customer.billingAddress),
      Billing_City: textValue(customer.city),
      Billing_State: textValue(customer.state),
      PIN_Code: textValue(customer.pinCode),
      Shipping_Address: textValue(customer.shippingAddress),
      Subject: textValue(quote?.subject),
      Reference_Number: textValue(quote?.referenceNumber),
      Project_Reference: textValue(quote?.projectReference),
      Enquiry_Reference: textValue(quote?.enquiryReference),
      Currency: currency,
      Item_Count: itemList.length,
      Subtotal: numeric(quote?.subTotal),
      Discount_Rate_Percent: numeric(quote?.discountRate),
      Discount_Amount: numeric(quote?.discountAmount),
      Taxable_Value: numeric(quote?.taxableValue),
      Tax_Rate_Percent: numeric(quote?.taxPercentage),
      Tax_Method: isInterStateSupply ? "IGST" : "CGST + SGST",
      CGST: numeric(quote?.cgstAmount),
      SGST: numeric(quote?.sgstAmount),
      IGST: numeric(quote?.igstAmount),
      Shipping_Charges: numeric(quote?.shippingCharges),
      Other_Charges: numeric(quote?.otherCharges),
      Round_Off: numeric(quote?.roundOff),
      Quotation_Total: quoteTotal,
      Amount_In_Words: textValue(quote?.amountInWords),
      Payment_Terms: textValue(quote?.paymentTerms),
      Created_At: dateValue(quote?.createdAt),
      Updated_At: dateValue(quote?.updatedAt)
    });

    itemList.forEach((item, index) => {
      const quantity = numeric(item?.quantity);
      const unitPrice = numeric(item?.unitPrice);
      lineItems.push({
        Quotation_Number: quoteNumber,
        Version: version,
        Status: textValue(quote?.status),
        Customer: textValue(customer.displayName),
        Currency: currency,
        Line_Number: index + 1,
        Item: textValue(item?.name),
        SKU: textValue(item?.sku),
        Description: textValue(item?.description),
        HSN_SAC: textValue(item?.hsnSac),
        Quantity: quantity,
        Unit: textValue(item?.qtyUnit || "PCS"),
        Cut: numeric(item?.cut),
        Metres: numeric(item?.MTR),
        Short_Pieces: numeric(item?.shortPcs),
        Rate: unitPrice,
        Line_Discount: numeric(item?.discountAmount),
        Taxable_Value: numeric(item?.taxableAmount),
        Line_Amount: numeric(item?.amount ?? quantity * unitPrice)
      });
    });
  }

  return { summaries, lineItems };
}

export {
  buildQuotationExportData,
  buildQuotationExportFingerprint,
  buildQuotationWorkbook,
  collectConsistentQuotationExport,
  getQuotationExportIds,
  validateQuotationExportPage
};
