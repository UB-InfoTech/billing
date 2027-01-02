const crypto = require("node:crypto");
const { getPublicOrganizationLogoUrl } = require("./organizationLogo");

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function createPublicQuotationToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString("base64url");
}

function hashPublicQuotationToken(token) {
  return crypto.createHash("sha256").update(String(token || ""), "utf8").digest("hex");
}

function isValidPublicQuotationToken(token) {
  return typeof token === "string" && TOKEN_PATTERN.test(token);
}

function getPublicAppBaseUrl() {
  const configured = String(process.env.PUBLIC_APP_URL || "").trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (process.env.NODE_ENV === "production" && url.protocol !== "https:") return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function buildPublicQuotationUrl(token) {
  if (!isValidPublicQuotationToken(token)) return null;
  const baseUrl = getPublicAppBaseUrl();
  return baseUrl ? baseUrl + "/quotation/" + token : null;
}

function createPublicQuotationTokenRecord() {
  const token = createPublicQuotationToken();
  return {
    token,
    tokenHash: hashPublicQuotationToken(token),
    url: buildPublicQuotationUrl(token)
  };
}

function maskCustomerEmail(value) {
  const email = String(value || "").trim();
  const match = email.match(/^([^@]+)@(.+)$/);
  if (!match) return "";
  const local = match[1];
  const visible = local.slice(0, local.length <= 2 ? 1 : 2);
  return visible + "•••@" + match[2];
}

function publicQuotationPayload(quote) {
  if (!quote) return null;
  const customer = quote.customerSnapshot || {};
  const business = quote.businessSnapshot || {};
  const items = Array.isArray(quote.items) ? quote.items : [];
  return {
    quoteNumber: String(quote.quoteNumber || ""),
    quoteDate: quote.quoteDate || null,
    expiryDate: quote.expiryDate || null,
    validityDays: Number(quote.validityDays || 0),
    subject: String(quote.subject || ""),
    referenceNumber: String(quote.referenceNumber || ""),
    projectReference: String(quote.projectReference || ""),
    status: String(quote.status || ""),
    revisionNumber: Number(quote.revisionNumber || 0),
    hasCustomPrintDesign: quote.documentDesign?.enabled===true,
    showSignature: quote.showSignature === true,
    signatureLabel: String(quote.signatureLabel || "Authorized Signatory"),
    requiresEmailVerification: quote.requireEmailVerification === true,
    customerEmailHint: quote.requireEmailVerification === true ? maskCustomerEmail(customer.email) : "",
    currency: String(quote.currency || "INR"),
    business: {
      companyName: String(business.companyName || "Supplier"),
      contactPerson: String(business.contactPerson || ""),
      legalName: String(business.legalName || ""),
      gstin: String(business.gstin || ""),
      address: String(business.address || ""),
      city: String(business.city || ""),
      state: String(business.state || ""),
      phone: String(business.phone || ""),
      email: String(business.email || ""),
      logoUrl: getPublicOrganizationLogoUrl(business.logoUrl, quote.createdBy)
    },
    customer: {
      displayName: String(customer.displayName || "Customer"),
      contactName: String(customer.contactName || ""),
      companyName: String(customer.companyName || ""),
      billingAddress: String(customer.billingAddress || ""),
      shippingAddress: String(customer.shippingAddress || ""),
      state: String(customer.state || ""),
      city: String(customer.city || ""),
      pinCode: String(customer.pinCode || ""),
      gstNumber: String(customer.gstNumber || "")
    },
    items: items.map(item => ({
      name: String(item.name || ""),
      description: String(item.description || ""),
      sku: String(item.sku || ""),
      hsnSac: String(item.hsnSac || ""),
      qtyUnit: String(item.qtyUnit || "PCS"),
      quantity: Number(item.quantity || 0),
      unitPrice: Number(item.unitPrice || 0),
      amount: Number(item.amount || 0),
      discountAmount: Number(item.discountAmount || 0),
      taxableAmount: Number(item.taxableAmount || 0)
    })),
    taxPercentage: Number(quote.taxPercentage || 0),
    discountRate: Number(quote.discountRate || 0),
    subTotal: Number(quote.subTotal || 0),
    discountAmount: Number(quote.discountAmount || 0),
    taxableValue: Number(quote.taxableValue || 0),
    taxAmount: Number(quote.taxAmount || 0),
    cgstAmount: Number(quote.cgstAmount || 0),
    sgstAmount: Number(quote.sgstAmount || 0),
    igstAmount: Number(quote.igstAmount || 0),
    isInterStateSupply: Boolean(quote.isInterStateSupply),
    shippingCharges: Number(quote.shippingCharges || 0),
    otherCharges: Number(quote.otherCharges || 0),
    roundOff: Number(quote.roundOff || 0),
    grandTotal: Number(quote.grandTotal || 0),
    amountInWords: String(quote.amountInWords || ""),
    customerNotes: String(quote.customerNotes || ""),
    termsAndConditions: (Array.isArray(quote.termsAndConditions) ? quote.termsAndConditions : [])
      .map(term => String(term || "")).filter(Boolean),
    publicResponseAt: quote.publicResponseAt || null,
    publicResponseName: String(quote.publicResponseName || ""),
    publicResponseNote: String(quote.publicResponseNote || ""),
    acceptedAt: quote.acceptedAt || null
  };
}

module.exports = {
  TOKEN_PATTERN,
  maskCustomerEmail,
  buildPublicQuotationUrl,
  createPublicQuotationToken,
  createPublicQuotationTokenRecord,
  getPublicAppBaseUrl,
  hashPublicQuotationToken,
  isValidPublicQuotationToken,
  publicQuotationPayload
};
