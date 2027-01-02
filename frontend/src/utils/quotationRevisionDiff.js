import { getQuotationTemplatePreset } from "./quotationTemplateLibrary.js";
const numberValue = value => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const normalizedText = value => String(value ?? "").replace(/\s+/g, " ").trim();

function formattedMoney(value, currency = "INR") {
  const amount = numberValue(value);
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: String(currency || "INR").toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(amount);
  } catch {
    return amount.toFixed(2) + " " + String(currency || "INR").toUpperCase();
  }
}

function formattedDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata"
  }).format(date);
}

function moneyComparisonKey(value, currency) {
  const paise = Math.round((numberValue(value) + Number.EPSILON) * 100);
  return String(currency || "INR").toUpperCase() + ":" + paise;
}

function itemSummary(item, currency) {
  if (!item) return "—";
  const name = normalizedText(item.name) || "Unnamed item";
  const sku = normalizedText(item.sku);
  const description = normalizedText(item.description);
  const hsn = normalizedText(item.hsnSac);
  const quantity = numberValue(item.quantity);
  const unit = normalizedText(item.qtyUnit) || "PCS";
  const cut = numberValue(item.cut);
  const metres = numberValue(item.MTR);
  const shortPcs = numberValue(item.shortPcs);
  const rate = formattedMoney(item.unitPrice, currency);
  const amount = formattedMoney(item.amount ?? quantity * numberValue(item.unitPrice), currency);
  const discount = numberValue(item.discountAmount);
  const detail = quantity + " " + unit + " × " + rate + " = " + amount;
  return [
    name + (sku ? " (" + sku + ")" : ""),
    description,
    hsn ? "HSN/SAC " + hsn : "",
    unit.toUpperCase() === "MTR" && metres > 0 ? "Metres " + metres : "",
    cut > 0 ? "Cut " + cut : "",
    shortPcs > 0 ? "Short pieces " + shortPcs : "",
    detail,
    discount > 0 ? "Line discount " + formattedMoney(discount, currency) : "",
    numberValue(item.taxableAmount) > 0 ? "Line taxable value " + formattedMoney(item.taxableAmount, currency) : ""
  ].filter(Boolean).join(" · ");
}

function buildQuotationRevisionComparison(previous, current) {
  if (!previous || !current) return [];
  const oldCustomer = previous.customerSnapshot || {};
  const newCustomer = current.customerSnapshot || {};
  const previousCurrency = previous.currency || "INR";
  const currentCurrency = current.currency || previous.currency || "INR";
  const rows = [];

  const add = (group, label, before, after, compareBefore = before, compareAfter = after) => {
    const normalizeValue = value => typeof value === "number"
      ? (Math.round((value + Number.EPSILON) * 100) / 100).toFixed(2)
      : normalizedText(value);
    if (normalizeValue(compareBefore) === normalizeValue(compareAfter)) return;
    rows.push({
      group,
      label,
      before: before === null || before === undefined || before === "" ? "—" : String(before),
      after: after === null || after === undefined || after === "" ? "—" : String(after)
    });
  };

  add("Customer", "Customer", oldCustomer.displayName, newCustomer.displayName);
  add("Customer", "Company name", oldCustomer.companyName, newCustomer.companyName);
  add("Customer", "Contact person", oldCustomer.contactName, newCustomer.contactName);
  add("Customer", "Email", oldCustomer.email, newCustomer.email);
  add("Customer", "Phone", oldCustomer.phone, newCustomer.phone);
  add("Customer", "Billing address", oldCustomer.billingAddress, newCustomer.billingAddress);
  add("Customer", "Delivery address", oldCustomer.shippingAddress, newCustomer.shippingAddress);
  add("Customer", "Customer location", [oldCustomer.city, oldCustomer.state, oldCustomer.pinCode].filter(Boolean).join(", "), [newCustomer.city, newCustomer.state, newCustomer.pinCode].filter(Boolean).join(", "));
  add("Customer", "Customer GSTIN", oldCustomer.gstNumber, newCustomer.gstNumber);

  const oldBusiness = previous.businessSnapshot || {};
  const newBusiness = current.businessSnapshot || {};
  add("Supplier details", "Business name", oldBusiness.companyName, newBusiness.companyName);
  add("Supplier details", "Legal name", oldBusiness.legalName, newBusiness.legalName);
  add("Supplier details", "Supplier GSTIN", oldBusiness.gstin, newBusiness.gstin);
  add("Supplier details", "Business address", oldBusiness.address, newBusiness.address);
  add("Supplier details", "Business location", [oldBusiness.city, oldBusiness.state, oldBusiness.stateCode].filter(Boolean).join(", "), [newBusiness.city, newBusiness.state, newBusiness.stateCode].filter(Boolean).join(", "));
  add("Supplier details", "Business contact", [oldBusiness.phone, oldBusiness.email].filter(Boolean).join(" · "), [newBusiness.phone, newBusiness.email].filter(Boolean).join(" · "));
  add("Supplier banking", "Bank name", oldBusiness.bankName, newBusiness.bankName);
  add("Supplier banking", "Account number", oldBusiness.accountNo, newBusiness.accountNo);
  add("Supplier banking", "Bank branch", oldBusiness.branchName, newBusiness.branchName);
  add("Supplier banking", "IFSC", oldBusiness.ifsc, newBusiness.ifsc);
  add("Quotation details", "Subject", previous.subject, current.subject);
  add("Quotation details", "Reference number", previous.referenceNumber, current.referenceNumber);
  add("Quotation details", "Project reference", previous.projectReference, current.projectReference);
  add("Quotation details", "Enquiry reference", previous.enquiryReference, current.enquiryReference);
  add("Quotation details", "Quotation date", formattedDate(previous.quoteDate), formattedDate(current.quoteDate));
  add("Quotation details", "Valid until", formattedDate(previous.expiryDate), formattedDate(current.expiryDate));
  add("Quotation details", "Payment terms", previous.paymentTerms, current.paymentTerms);
  add("Quotation details", "Currency", previous.currency || "INR", current.currency || "INR");

  const oldItems = Array.isArray(previous.items) ? previous.items : [];
  const newItems = Array.isArray(current.items) ? current.items : [];
  const itemCount = Math.max(oldItems.length, newItems.length);
  for (let index = 0; index < itemCount; index += 1) {
    const before = itemSummary(oldItems[index], previousCurrency);
    const after = itemSummary(newItems[index], currentCurrency);
    add("Items", "Item " + (index + 1), before, after);
  }

  const oldTaxMode = previous.isInterStateSupply ? "IGST" : "CGST + SGST";
  const newTaxMode = current.isInterStateSupply ? "IGST" : "CGST + SGST";
  add("Pricing and taxes", "Tax method", oldTaxMode, newTaxMode);
  add("Pricing and taxes", "Tax rate", numberValue(previous.taxPercentage) + "%", numberValue(current.taxPercentage) + "%", numberValue(previous.taxPercentage), numberValue(current.taxPercentage));
  add("Pricing and taxes", "Discount rate", numberValue(previous.discountRate) + "%", numberValue(current.discountRate) + "%", numberValue(previous.discountRate), numberValue(current.discountRate));
  add("Pricing and taxes", "Subtotal", formattedMoney(previous.subTotal, previousCurrency), formattedMoney(current.subTotal, currentCurrency), moneyComparisonKey(previous.subTotal, previousCurrency), moneyComparisonKey(current.subTotal, currentCurrency));
  add("Pricing and taxes", "Discount", formattedMoney(previous.discountAmount, previousCurrency), formattedMoney(current.discountAmount, currentCurrency), moneyComparisonKey(previous.discountAmount, previousCurrency), moneyComparisonKey(current.discountAmount, currentCurrency));
  add("Pricing and taxes", "Taxable value", formattedMoney(previous.taxableValue, previousCurrency), formattedMoney(current.taxableValue, currentCurrency), moneyComparisonKey(previous.taxableValue, previousCurrency), moneyComparisonKey(current.taxableValue, currentCurrency));
  add("Pricing and taxes", "Tax", formattedMoney(previous.taxAmount, previousCurrency), formattedMoney(current.taxAmount, currentCurrency), moneyComparisonKey(previous.taxAmount, previousCurrency), moneyComparisonKey(current.taxAmount, currentCurrency));
  add("Pricing and taxes", "CGST", formattedMoney(previous.cgstAmount, previousCurrency), formattedMoney(current.cgstAmount, currentCurrency), moneyComparisonKey(previous.cgstAmount, previousCurrency), moneyComparisonKey(current.cgstAmount, currentCurrency));
  add("Pricing and taxes", "SGST", formattedMoney(previous.sgstAmount, previousCurrency), formattedMoney(current.sgstAmount, currentCurrency), moneyComparisonKey(previous.sgstAmount, previousCurrency), moneyComparisonKey(current.sgstAmount, currentCurrency));
  add("Pricing and taxes", "IGST", formattedMoney(previous.igstAmount, previousCurrency), formattedMoney(current.igstAmount, currentCurrency), moneyComparisonKey(previous.igstAmount, previousCurrency), moneyComparisonKey(current.igstAmount, currentCurrency));
  add("Pricing and taxes", "Shipping charges", formattedMoney(previous.shippingCharges, previousCurrency), formattedMoney(current.shippingCharges, currentCurrency), moneyComparisonKey(previous.shippingCharges, previousCurrency), moneyComparisonKey(current.shippingCharges, currentCurrency));
  add("Pricing and taxes", "Other charges", formattedMoney(previous.otherCharges, previousCurrency), formattedMoney(current.otherCharges, currentCurrency), moneyComparisonKey(previous.otherCharges, previousCurrency), moneyComparisonKey(current.otherCharges, currentCurrency));
  add("Pricing and taxes", "Round-off", formattedMoney(previous.roundOff, previousCurrency), formattedMoney(current.roundOff, currentCurrency), moneyComparisonKey(previous.roundOff, previousCurrency), moneyComparisonKey(current.roundOff, currentCurrency));
  add("Pricing and taxes", "Quotation total", formattedMoney(previous.grandTotal, previousCurrency), formattedMoney(current.grandTotal, currentCurrency), moneyComparisonKey(previous.grandTotal, previousCurrency), moneyComparisonKey(current.grandTotal, currentCurrency));

  const oldTerms = (Array.isArray(previous.termsAndConditions) ? previous.termsAndConditions : []).map(normalizedText).filter(Boolean);
  const newTerms = (Array.isArray(current.termsAndConditions) ? current.termsAndConditions : []).map(normalizedText).filter(Boolean);
  add("Terms and document", "Terms and conditions", oldTerms.join("\n"), newTerms.join("\n"));
  const oldTemplate = getQuotationTemplatePreset(previous.documentTemplate);
  const newTemplate = getQuotationTemplatePreset(current.documentTemplate);
  add("Terms and document", "Document design", oldTemplate.name, newTemplate.name, previous.documentTemplate || "modern-business", current.documentTemplate || "modern-business");
  add("Terms and document", "Page layout", (previous.pageSize || "A4") + " " + (previous.orientation || "portrait"), (current.pageSize || "A4") + " " + (current.orientation || "portrait"));
  add("Terms and document", "Customer-facing notes", previous.customerNotes, current.customerNotes);

  const previousDesign=previous.documentDesign??null;
  const currentDesign=current.documentDesign??null;
  const previousDesignJson=JSON.stringify(previousDesign);
  const currentDesignJson=JSON.stringify(currentDesign);
  if(previousDesignJson!==currentDesignJson){
    const describeDesign=design=>{
      if(!design||typeof design!=="object")return "Standard quotation layout";
      const templates=Array.isArray(design.templates)?design.templates:[];
      const activeTemplate=templates.find(template=>template.id===design.activeTemplateId)||templates[0]||{};
      if(design.enabled!==true)return "Standard quotation layout";
      const templateName=normalizedText(activeTemplate.name)||"Custom quotation layout";
      const pageSize=normalizedText(activeTemplate.pageSize)||"A4";
      const orientation=normalizedText(activeTemplate.orientation)||"portrait";
      const elementCount=Array.isArray(activeTemplate.blocks)?activeTemplate.blocks.length:0;
      return templateName+" · "+pageSize+" "+orientation+" · "+elementCount+" "+(elementCount===1?"element":"elements");
    };
    let before=describeDesign(previousDesign);
    let after=describeDesign(currentDesign);
    if(before===after){
      before+=" (previous layout)";
      after+=" (updated layout)";
    }
    add("Terms and document","Custom print layout",before,after,previousDesignJson,currentDesignJson);
  }

  return rows;
}

export { buildQuotationRevisionComparison };
