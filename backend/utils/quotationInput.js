const QUOTATION_FIELDS = Object.freeze([
  "quoteDate", "expiryDate", "validityDays", "subject", "referenceNumber",
  "referenceDate", "projectReference", "enquiryReference", "clientId",
  "companyName", "customerName", "contactName", "email", "phone", "gstNumber",
  "billingAddress", "shippingAddress", "state", "city", "pinCode", "stateCode",
  "taxPercentage", "discountRate", "shippingCharges", "otherCharges", "paymentTerms", "items",
  "internalNotes", "customerNotes", "showSignature", "signatureLabel", "termsAndConditions", "customFields",
  "documentTemplate", "pageSize", "orientation", "documentDesign"
]);

const ITEM_FIELDS = Object.freeze([
  "productId", "sku", "name", "orderName", "description", "hsnSac", "hsnCode",
  "qtyUnit", "unit", "quantity", "cut", "MTR", "shortPcs", "unitPrice", "customFields"
]);

const CUSTOMER_FIELDS = Object.freeze([
  "companyName", "customerName", "contactName", "email", "phone", "gstNumber",
  "billingAddress", "shippingAddress", "state", "city", "pinCode", "stateCode"
]);

function cleanCustomFields(value) {
  if (value instanceof Map || value?.$isMongooseMap === true ||
    (typeof value?.entries === "function" && typeof value?.get === "function")) {
    return Object.fromEntries([...value.entries()].slice(0, 100).map(([key, item]) => [
      String(key).slice(0, 100), item
    ]));
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [
    String(key).slice(0, 100), item
  ]));
}

function pickFields(source, fields) {
  const result = {};
  fields.forEach(key => {
    if (source[key] !== undefined) result[key] = source[key];
  });
  return result;
}

function sanitizeQuotationItem(item) {
  const source = item && typeof item === "object" && !Array.isArray(item) ? item : {};
  const clean = pickFields(source, ITEM_FIELDS);
  clean.customFields = cleanCustomFields(clean.customFields);
  return clean;
}

/**
 * Keep client-supplied totals, status, number, ownership, payments and stock
 * fields out of quotation writes. Values are recalculated by the server.
 */
function sanitizeQuotationInput(input) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const clean = pickFields(source, QUOTATION_FIELDS);
  if (source.customer && typeof source.customer === "object" && !Array.isArray(source.customer)) {
    Object.assign(clean, pickFields(source.customer, CUSTOMER_FIELDS));
  }
  if (Array.isArray(clean.items)) {
    clean.items = clean.items.slice(0, 200).map(sanitizeQuotationItem);
  }
  if (Array.isArray(clean.termsAndConditions)) {
    clean.termsAndConditions = clean.termsAndConditions.slice(0, 50)
      .map(value => String(value ?? "").trim().slice(0, 1000))
      .filter(Boolean);
  }
  clean.customFields = cleanCustomFields(clean.customFields);
  return clean;
}

module.exports = {
  QUOTATION_FIELDS,
  ITEM_FIELDS,
  sanitizeQuotationItem,
  sanitizeQuotationInput,
  cleanCustomFields
};