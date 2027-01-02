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

function buildQuotationExportData(quotations = []) {
  const source = Array.isArray(quotations) ? quotations : [];
  const summaries = [];
  const lineItems = [];

  for (const quote of source) {
    const customer = quote?.customerSnapshot || {};
    const business = quote?.businessSnapshot || {};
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
      Shipping_Address: textValue(customer.shippingAddress),
      Subject: textValue(quote?.subject),
      Reference_Number: textValue(quote?.referenceNumber),
      Project_Reference: textValue(quote?.projectReference),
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
      Converted_Invoice_ID: textValue(quote?.convertedOrderId),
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

export { buildQuotationExportData };
