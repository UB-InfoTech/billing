const express = require("express");
const { createQuotationMailTransport } = require("../utils/quotationMailTransport");
const mongoose = require("mongoose");
const auth = require("../middleware/auth");
const Quotation = require("../models/Quotation");
const QuotationCounter = require("../models/QuotationCounter");
const Client = require("../models/Client");
const Product = require("../models/Product");
const Profile = require("../models/Profile");
const { escapeRegex } = require("../utils/escapeRegex");
const { sanitizeQuotationInput, cleanCustomFields } = require("../utils/quotationInput");
const { calculateQuotationFinancials } = require("../utils/quotationFinancials");
const { numberToWords } = require("../utils/numberToWords");
const { buildQuotationEmail, safeHeader } = require("../utils/quotationEmail");
const { normalizeScheduledQuotationReminderInput } = require("../utils/quotationReminder");
const {
  QUOTATION_REMINDER_STATUSES,
  normalizeQuotationReminderQueueQuery,
  buildQuotationReminderQueueQuery
} = require("../utils/quotationReminderQueue");
const {
  buildPublicQuotationUrl,
  createPublicQuotationTokenRecord,
  getPublicAppBaseUrl
} = require("../utils/quotationPublicAccess");
const Order = require("../models/Order2");
const ClientActivity = require("../models/ClientActivity");
const CalendarEvent = require("../models/Calendar");
const {
  normalizeQuotationFollowUpInput,
  buildQuotationFollowUpCalendarEvent,
  canScheduleQuotationFollowUp,
  getUpcomingQuotationFollowUpWindow
} = require("../utils/quotationFollowUp");
const { nextOrderNumber } = require("../utils/orderNumber");
const { buildInvoiceFinancialSnapshot } = require("../utils/invoiceFinancialSnapshot");
const { synchronizeInvoiceStock } = require("../utils/stockMovement");
const { applyWorkflows } = require("../utils/workflowEngine");
const {
  loadConfiguredFormFields,
  calculateConfiguredCustomFields,
  hasConfiguredCustomCalculations
} = require("../utils/customFieldCalculations");
const {
  prepareConfiguredFormValues,
  validateConfiguredFormValues
} = require("../utils/configuredFormValidation");
const { assertValidInvoiceItemRows } = require("../utils/invoiceItemValidation");
const { getTrackedProductUnitError } = require("../utils/trackedProductUnitValidation");
const { syncClientDataSafely } = require("../utils/syncClientData");
const { buildQuotationReportMetrics } = require("../utils/quotationReportMetrics");
const { sanitizeQuotationDesign } = require("../utils/quotationDesign");
const orderDocumentRenderer = require("./orderRoutes2");

const { renderQuotationPdfBuffer, quotationAttachmentFilename } = require("../utils/quotationPdf");

const router = express.Router();
const QUOTATION_DOCUMENT_TEMPLATES = new Set([
  "textile-wholesale",
  "garment-workshop",
  "embroidery-job-work",
  "retail-counter",
  "fashion-retail",
  "jewellery-premium",
  "electronics-distribution",
  "pharma-distribution",
  "building-materials",
  "professional-services",
  "transport-logistics",
  "food-catering",
  "gst-wholesale",
  "modern-business",
  "executive-minimal"
]);
const DEFAULT_QUOTATION_DOCUMENT_TEMPLATE = "modern-business";

const owner = req => req.user.id;
const STATUSES = Quotation.STATUSES;
const SHARE_METHODS = ["Email", "WhatsApp", "Link", "In person", "Other"];

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function safeDate(value, label, allowEmpty = true) {
  if ((value === undefined || value === null || value === "") && allowEmpty) return null;
  const raw = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(raw + "T00:00:00+05:30")
    : new Date(value);
  if (!Number.isFinite(date.getTime())) throw fail(400, "Enter a valid " + label + ".");
  return date;
}

function indiaDayStart(value = new Date()) {
  // Convert the current instant to India Standard Time before finding its
  // calendar boundary. Store the boundary as UTC for MongoDB comparisons.
  const offsetMinutes = 330;
  const local = new Date(new Date(value).getTime() + offsetMinutes * 60 * 1000);
  return new Date(Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate()
  ) - offsetMinutes * 60 * 1000);
}

function finiteNumber(value, fallback, min, max, label) {
  const number = value === undefined || value === null || value === "" ? fallback : Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw fail(400, label + " must be between " + min + " and " + max + ".");
  }
  return number;
}

function businessSnapshot(profile = {}) {
  return {
    companyName: profile.companyName || profile.headerTitle || "",
    contactPerson: profile.contactPerson || "",
    legalName: profile.legalName || "",
    gstin: profile.gstin || "",
    address: [profile.companyAddress, profile.addressLine2, profile.city, profile.state, profile.pinCode, profile.country]
      .filter(Boolean).join(", "),
    city: profile.city || "",
    state: profile.state || "",
    stateCode: profile.stateCode === undefined || profile.stateCode === null ? "" : String(profile.stateCode),
    country: profile.country || "",
    pinCode: profile.pinCode === undefined || profile.pinCode === null ? "" : String(profile.pinCode),
    website: profile.website || "",
    pan: profile.pan || "",
    phone: profile.phoneNumber1 || "",
    email: profile.emailAddress || "",
    bankName: profile.bankName || "",
    accountNo: profile.accountNo || "",
    branchName: profile.branchName || "",
    ifsc: profile.ifsc || "",
    logoUrl: profile.logoUrl || ""
  };
}

async function buildQuotationPayload(rawInput, createdBy, settings) {
  const input = sanitizeQuotationInput(rawInput);
  const quoteDate = safeDate(input.quoteDate, "quotation date", true) || new Date();
  const validityDays = finiteNumber(input.validityDays, settings.defaultValidityDays || 15, 1, 365, "Validity");
  const expiryDate = safeDate(input.expiryDate, "expiry date", true) ||
    new Date(quoteDate.getTime() + validityDays * 24 * 60 * 60 * 1000);
  if (expiryDate < quoteDate) throw fail(400, "The expiry date cannot be earlier than the quotation date.");

  let client = null;
  let clientId = null;
  if (input.clientId) {
    if (!mongoose.isValidObjectId(input.clientId)) throw fail(400, "Choose a valid customer.");
    client = await Client.findOne({ _id: input.clientId, createdBy }).lean();
    if (!client) throw fail(400, "The selected customer is not available in this business account.");
    clientId = client._id;
  }

  const customerSnapshot = {
    displayName: String(input.companyName || client?.companyName || input.customerName || client?.name || "").trim(),
    contactName: String(input.contactName || input.customerName || client?.name || "").trim(),
    companyName: String(input.companyName || client?.companyName || "").trim(),
    email: String(input.email || client?.email || "").trim().toLowerCase(),
    phone: String(input.phone || client?.phone || "").trim(),
    gstNumber: String(input.gstNumber || client?.gstNumber || "").trim().toUpperCase(),
    billingAddress: String(input.billingAddress || client?.address || "").trim(),
    shippingAddress: String(input.shippingAddress || input.billingAddress || client?.address || "").trim(),
    state: String(input.state || client?.state || "").trim(),
    city: String(input.city || client?.city || "").trim(),
    pinCode: String(input.pinCode || client?.pinCode || "").trim(),
    stateCode: String(input.stateCode || client?.stateCode || "").trim()
  };
  if (!customerSnapshot.displayName) throw fail(400, "Choose a customer or enter a customer / business name.");
  const requireEmailVerification = settings.defaultRequireEmailVerification === true;
  if (requireEmailVerification && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerSnapshot.email)) {
    throw fail(400, "Enter a valid customer email address before enabling email verification for new quotations.");
  }

  const rawItems = Array.isArray(input.items) ? input.items : [];
  if (!rawItems.length) throw fail(400, "Add at least one product or service to the quotation.");
  const productIds = [...new Set(rawItems.map(item => String(item.productId || "").trim()).filter(Boolean))];
  if (productIds.some(id => !mongoose.isValidObjectId(id))) throw fail(400, "One of the selected products is invalid.");
  const products = productIds.length
    ? await Product.find({ _id: { $in: productIds }, createdBy }).lean()
    : [];
  if (products.length !== productIds.length) throw fail(400, "A selected product is not available in this business account.");
  const productById = new Map(products.map(product => [String(product._id), product]));

  const items = rawItems.map((item, index) => {
    const product = item.productId ? productById.get(String(item.productId)) : null;
    const name = String(item.name || item.orderName || product?.productName || "").trim();
    if (!name) throw fail(400, "Enter a name for item " + (index + 1) + ".");
    const quantity = finiteNumber(item.quantity, 1, 0, 100000000, "Item quantity");
    const unitPrice = finiteNumber(item.unitPrice, product?.rate ?? 0, 0, 1000000000, "Item rate");
    const cut = finiteNumber(item.cut, 0, 0, 100000000, "Item cut");
    const metres = finiteNumber(item.MTR, 0, 0, 100000000, "Item metres");
    const shortPcs = finiteNumber(item.shortPcs, 0, 0, 100000000, "Short quantity");
    const qtyUnit = String(item.qtyUnit || item.unit || product?.stockUnit || "PCS").trim().toUpperCase();
    const billableMetres = metres > 0 ? metres : (qtyUnit === "MTR" ? (cut > 0 ? quantity * cut : quantity) : 0);
    return {
      productId: product?._id || null,
      sku: String(item.sku || product?.productCode || "").trim(),
      name,
      description: String(item.description || product?.description || "").trim(),
      hsnSac: String(item.hsnSac || item.hsnCode || "").trim(),
      qtyUnit,
      quantity,
      cut,
      MTR: billableMetres,
      shortPcs,
      unitPrice,
      customFields: cleanCustomFields(item.customFields)
    };
  });

  const profile = await Profile.findOne({ createdBy: String(createdBy) }).lean() || {};
  const taxPercentage = finiteNumber(input.taxPercentage, settings.defaultTaxPercentage ?? 5, 0, 100, "Tax");
  const discountRate = finiteNumber(input.discountRate, client?.discountRate ?? 0, 0, 100, "Discount");
  const shippingCharges = finiteNumber(input.shippingCharges, 0, 0, 1000000000, "Shipping charges");
  const otherCharges = finiteNumber(input.otherCharges, 0, 0, 1000000000, "Other charges");

  const financials = calculateQuotationFinancials({
    items,
    taxPercentage,
    discountRate,
    shippingCharges,
    otherCharges,
    state: customerSnapshot.state,
    stateCode: customerSnapshot.stateCode
  }, profile);

  const terms = Array.isArray(input.termsAndConditions)
    ? input.termsAndConditions
    : (settings.defaultTerms || []);
  const customerNotes = input.customerNotes === undefined
    ? String(settings.defaultCustomerNotes || "")
    : String(input.customerNotes || "").trim();
  if (customerNotes.length > 5000) throw fail(400, "Customer-facing notes must be 5,000 characters or fewer.");
  const showSignature = input.showSignature === undefined
    ? settings.defaultShowSignature === true
    : input.showSignature;
  if (typeof showSignature !== "boolean") throw fail(400, "Choose whether the quotation should include a signatory block.");
  const signatureLabelInput = input.signatureLabel === undefined
    ? settings.defaultSignatureLabel
    : input.signatureLabel;
  const signatureLabel = String(signatureLabelInput || "Authorized Signatory").trim();
  if (signatureLabel.length > 80) throw fail(400, "The signatory label must be 80 characters or fewer.");
  const referenceDate = safeDate(input.referenceDate, "reference date", true);

  return {
    quoteDate,
    expiryDate,
    validityDays,
    subject: String(input.subject || "").trim(),
    referenceNumber: String(input.referenceNumber || "").trim(),
    referenceDate,
    projectReference: String(input.projectReference || "").trim(),
    enquiryReference: String(input.enquiryReference || "").trim(),
    paymentTerms: ["30", "60", "90", "Advance"].includes(String(input.paymentTerms || client?.paymentTerms || settings.defaultPaymentTerms || "30"))
      ? String(input.paymentTerms || client?.paymentTerms || settings.defaultPaymentTerms || "30") : "30",
    clientId,
    customerSnapshot,
    businessSnapshot: businessSnapshot(profile),
    items: financials.items,
    ...financials,
    amountInWords: numberToWords(financials.grandTotal),
    currency: "INR",
    internalNotes: String(input.internalNotes || "").trim(),
    customerNotes,
    showSignature,
    signatureLabel: signatureLabel || "Authorized Signatory",
    requireEmailVerification,
    termsAndConditions: terms,
    documentTemplate: QUOTATION_DOCUMENT_TEMPLATES.has(String(input.documentTemplate || ""))
      ? String(input.documentTemplate)
      : (QUOTATION_DOCUMENT_TEMPLATES.has(String(settings.defaultDocumentTemplate || ""))
        ? String(settings.defaultDocumentTemplate)
        : DEFAULT_QUOTATION_DOCUMENT_TEMPLATE),
    pageSize: ["A4", "A5"].includes(input.pageSize)
      ? input.pageSize
      : (["A4", "A5"].includes(settings.defaultPageSize) ? settings.defaultPageSize : "A4"),
    orientation: ["portrait", "landscape"].includes(input.orientation)
      ? input.orientation
      : (["portrait", "landscape"].includes(settings.defaultOrientation) ? settings.defaultOrientation : "portrait"),
    ...(input.documentDesign && typeof input.documentDesign === "object"
      ? { documentDesign: sanitizeQuotationDesign(input.documentDesign, String(createdBy)) }
      : {}),
    customFields: cleanCustomFields(input.customFields)
  };
}

async function getSettings(createdBy, session = null) {
  try {
    return await QuotationCounter.findOneAndUpdate(
      { createdBy },
      { $setOnInsert: {
        prefix: "QT-", suffix: "", padding: 5, nextNumber: 0,
        defaultValidityDays: 15, defaultTaxPercentage: 5, defaultPaymentTerms: "30", defaultTerms: [],
        defaultCustomerNotes: "", defaultShowSignature: false, defaultSignatureLabel: "Authorized Signatory",
        defaultRequireEmailVerification: false,
        defaultDocumentTemplate: DEFAULT_QUOTATION_DOCUMENT_TEMPLATE,
        defaultPageSize: "A4", defaultOrientation: "portrait"
      } },
      { new: true, upsert: true, setDefaultsOnInsert: false, session: session || undefined }
    );
  } catch (error) {
    // Two first-time requests can race to create the tenant's counter. The
    // unique index elects one winner; the other request reads that counter.
    if (error?.code === 11000 && !session) {
      const existing = await QuotationCounter.findOne({ createdBy });
      if (existing) return existing;
    }
    throw error;
  }
}

async function reserveQuoteNumber(createdBy, session = null) {
  await getSettings(createdBy, session);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const counter = await QuotationCounter.findOneAndUpdate(
      { createdBy },
      { $inc: { nextNumber: 1 } },
      { new: true, session: session || undefined }
    );
    if (!counter) throw fail(409, "Quotation numbering is not available. Try again.");
    const number = String(counter.prefix || "QT-") +
      String(counter.nextNumber).padStart(Math.max(3, Math.min(10, Number(counter.padding) || 5)), "0") +
      String(counter.suffix || "");
    const existingQuery = Quotation.exists({ createdBy, quoteNumber: number });
    if (session) existingQuery.session(session);
    if (!(await existingQuery)) return number;
  }
  throw fail(409, "A quotation number could not be reserved. Check the numbering settings and try again.");
}

async function createDraft(rawInput, createdBy, options = {}) {
  const settings = await getSettings(createdBy);
  const payload = await buildQuotationPayload(rawInput, createdBy, settings);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const quoteNumber = await reserveQuoteNumber(createdBy);
    const quote = new Quotation({
      ...payload,
      quoteNumber,
      status: "Draft",
      statusHistory: [{ status: "Draft", timestamp: new Date(), actor: createdBy, note: options.note || "Quotation created" }],
      createdBy,
      revisionNumber: options.revisionNumber || 0,
      revisionOf: options.revisionOf || null,
      rootQuotationId: options.rootQuotationId || null
    });
    try {
      await quote.save();
      return quote;
    } catch (error) {
      if (error?.code !== 11000 || attempt === 4) throw error;
    }
  }
  throw fail(409, "The quotation could not be saved. Please try again.");
}

async function cancelQuotationFollowUps(quotationIds, createdBy, session = null) {
  const ids = (Array.isArray(quotationIds) ? quotationIds : [quotationIds]).filter(Boolean);
  if (!ids.length) return;
  const options = session ? { session } : {};
  await ClientActivity.updateMany(
    { createdBy, relatedQuotationId: { $in: ids }, type: "follow_up", status: "open" },
    { $set: { status: "cancelled", completedAt: null } },
    options
  );
  await CalendarEvent.updateMany(
    { createdBy, relatedQuotationId: { $in: ids }, status: "open" },
    { $set: { status: "cancelled", color: "#94a3b8" } },
    options
  );
}

async function expireDueQuotations(createdBy) {
  const now = new Date();
  const todayStart = indiaDayStart(now);
  const dueFilter = {
    createdBy,
    status: { $in: ["Sent", "Viewed"] },
    isCurrentRevision: true,
    expiryDate: { $lt: todayStart }
  };
  if (!(await Quotation.exists(dueFilter))) return;

  let session;
  try {
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const due = await Quotation.find(dueFilter).select("_id").session(session).lean();
      if (!due.length) return;

      const ids = due.map(item => item._id);
      const expiryResult = await Quotation.updateMany(
        { ...dueFilter, _id: { $in: ids } },
        {
          $set: { status: "Expired", publicResponseOtpChallengeHash: "",
            publicResponseOtpHash: "",
            publicResponseOtpExpiresAt: null,
            publicResponseOtpAttempts: 0,
            publicResponseOtpLastSentAt: null,
            publicResponseOtpVerifiedAt: null },
          $unset: { emailReminder: "" },
          $push: {
            statusHistory: {
              status: "Expired",
              timestamp: now,
              actor: null,
              note: "Expired automatically after the validity date."
            }
          }
        },
        { session }
      );
      if (expiryResult.modifiedCount) {
        await cancelQuotationFollowUps(ids, createdBy, session);
      }
    });
  } finally {
    if (session) await session.endSession().catch(() => null);
  }
}

async function loadQuote(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw fail(400, "Invalid quotation.");
  const createdBy = owner(req);
  const now = new Date();
  const dueFilter = {
    _id: req.params.id,
    createdBy,
    status: { $in: ["Sent", "Viewed"] },
    isCurrentRevision: true,
    expiryDate: { $lt: indiaDayStart(now) }
  };

  if (await Quotation.exists(dueFilter)) {
    let session;
    try {
      session = await mongoose.startSession();
      await session.withTransaction(async () => {
        const expired = await Quotation.findOneAndUpdate(
          dueFilter,
          {
            $set: { status: "Expired", publicResponseOtpChallengeHash: "",
            publicResponseOtpHash: "",
            publicResponseOtpExpiresAt: null,
            publicResponseOtpAttempts: 0,
            publicResponseOtpLastSentAt: null,
            publicResponseOtpVerifiedAt: null },
            $unset: { emailReminder: "" },
            $push: {
              statusHistory: {
                status: "Expired",
                timestamp: now,
                actor: null,
                note: "Expired automatically after the validity date."
              }
            }
          },
          { new: true, runValidators: true, session }
        );
        if (expired) {
          await cancelQuotationFollowUps(expired._id, createdBy, session);
        }
      });
    } finally {
      if (session) await session.endSession().catch(() => null);
    }
  }

  const quote = await Quotation.findOne({ _id: req.params.id, createdBy });
  if (!quote) throw fail(404, "Quotation not found.");
  return quote;
}

async function transitionQuote(req, fromStatuses, status, note, extraSet = {}, extraPush = {}) {
  const now = new Date();
  const createdBy = owner(req);
  const closesFollowUps = ["Accepted", "Rejected", "Expired", "Cancelled", "Converted"].includes(status);
  let session;
  let updated = null;

  try {
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      updated = await Quotation.findOneAndUpdate(
        {
          _id: req.params.id,
          createdBy,
          status: { $in: fromStatuses },
          isCurrentRevision: true,
          emailDeliveryStatus: { $ne: "Sending" }
        },
        {
          $set: {
            ...extraSet,
            status,
            ...(status === "Cancelled" ? { publicAccessTokenRevokedAt: now } : {})
          },
          ...(closesFollowUps ? {
            $unset: {
              publicResponseOtpChallengeHash: "",
              publicResponseOtpHash: "",
              publicResponseOtpExpiresAt: "",
              publicResponseOtpAttempts: "",
              publicResponseOtpLastSentAt: "",
              publicResponseOtpVerifiedAt: "",
              emailReminder: ""
            }
          } : {}),
          $push: {
            ...extraPush,
            statusHistory: {
              status,
              timestamp: now,
              actor: createdBy,
              note: String(note || "").slice(0, 500)
            }
          }
        },
        { new: true, runValidators: true, session }
      );

      if (!updated) {
        throw fail(409, "This quotation has changed since you opened it. Refresh the page and try again.");
      }

      if (closesFollowUps) {
        await cancelQuotationFollowUps(updated._id, createdBy, session);
      }
    });

    return updated;
  } finally {
    if (session) await session.endSession().catch(() => null);
  }
}

async function validateQuotationProductsForInvoice(items, createdBy, session) {
  const ids = [...new Set((Array.isArray(items) ? items : [])
    .map(item => String(item.productId || "").trim()).filter(Boolean))];
  if (ids.some(id => !mongoose.isValidObjectId(id))) {
    throw fail(400, "A product on this quotation is no longer valid. Review the quotation before converting it.");
  }
  if (!ids.length) return;
  const query = Product.find({ _id: { $in: ids }, createdBy })
    .select("_id productName stockUnit trackInventory");
  if (session) query.session(session);
  const products = await query.lean();
  if (products.length !== ids.length) {
    throw fail(409, "A product on this quotation is no longer available in this business. Update the quotation revision before converting it.");
  }
  const byId = new Map(products.map(product => [String(product._id), product]));
  for (const item of items) {
    if (!item.productId) continue;
    const product = byId.get(String(item.productId));
    const unitError = getTrackedProductUnitError(item, product, null);
    if (unitError) throw unitError;
  }
}

function quotationToInvoiceInput(quote, createdBy, orderNumber) {
  const customer = quote.customerSnapshot || {};
  const subOrders = (Array.isArray(quote.items) ? quote.items : []).map(item => {
    const hsn = String(item.hsnSac || "").trim();
    const numericHsn = hsn && Number.isFinite(Number(hsn)) ? Number(hsn) : null;
    return {
      productId: item.productId || null,
      designNumber: String(item.sku || "").trim(),
      orderName: String(item.name || "").trim(),
      hsnCode: numericHsn,
      qtyUnit: String(item.qtyUnit || "PCS").trim().toUpperCase(),
      quantity: Number(item.quantity || 0),
      cut: Number(item.cut || 0),
      MTR: Number(item.MTR || 0),
      shortPcs: Number(item.shortPcs || 0),
      unitPrice: Number(item.unitPrice || 0),
      customFields: {
        ...cleanCustomFields(item.customFields),
        ...(hsn && numericHsn === null ? { hsnSac: hsn } : {})
      }
    };
  });
  return {
    orderNumber,
    orderDate: quote.quoteDate || new Date(),
    subOrders,
    Address: customer.billingAddress || "",
    State: customer.state || "",
    City: customer.city || "",
    pinCode: customer.pinCode || "",
    stateCode: customer.stateCode || "",
    clientId: quote.clientId || null,
    gstNumber: customer.gstNumber || "",
    companyName: customer.companyName || customer.displayName || "",
    status: "Pending",
    paymentTerms: quote.paymentTerms || "30",
    taxPercentage: Number(quote.taxPercentage || 0),
    discountRate: Number(quote.discountRate || 0),
    shippingCharges: Number(quote.shippingCharges || 0),
    otherCharges: Number(quote.otherCharges || 0),
    note: "Created from quotation " + quote.quoteNumber + ".",
    customFields: {
      quotationReference: quote.quoteNumber,
      quotationShippingAddress: customer.shippingAddress || "",
      quotationProjectReference: quote.projectReference || "",
      quotationEnquiryReference: quote.enquiryReference || ""
    },
    sourceQuotationId: quote._id,
    createdBy
  };
}

async function createInvoiceFromAcceptedQuotation(quotationId, createdBy) {
  if (!mongoose.isValidObjectId(quotationId)) throw fail(400, "Invalid quotation.");
  const session = await mongoose.startSession();
  let createdOrder = null;
  let resultingQuotation = null;
  let wasAlreadyConverted = false;

  try {
    await session.withTransaction(async () => {
      const quote = await Quotation.findOne({
        _id: quotationId,
        createdBy
      }).session(session);
      if (!quote) throw fail(404, "Quotation not found.");

      if (quote.status === "Converted") {
        const existing = await Order.findOne({
          _id: quote.convertedOrderId,
          sourceQuotationId: quote._id,
          createdBy
        }).session(session);
        if (!existing) {
          throw fail(409, "This quotation is marked as converted, but its invoice link needs review. Do not create another invoice.");
        }
        createdOrder = existing;
        resultingQuotation = quote;
        wasAlreadyConverted = true;
        return;
      }

      if (!quote.isCurrentRevision) {
        throw fail(409, "This quotation has been superseded. Convert the current revision instead.");
      }
      if (quote.status !== "Accepted") {
        throw fail(409, "Only an accepted quotation can be converted into an invoice.");
      }
      const existing = await Order.findOne({
        createdBy,
        sourceQuotationId: quote._id
      }).session(session);
      if (existing) {
        const updated = await Quotation.findOneAndUpdate(
          { _id: quote._id, createdBy, status: "Accepted", isCurrentRevision: true },
          {
            $set: {
              status: "Converted",
              convertedOrderId: existing._id,
              publicAccessTokenRevokedAt: new Date()
            },
            $unset: { emailReminder: "" },
            $push: { statusHistory: {
              status: "Converted", timestamp: new Date(), actor: createdBy,
              note: "Linked to the existing invoice " + existing.orderNumber + "."
            } }
          },
          { new: true, session }
        );
        if (!updated) throw fail(409, "This quotation changed while it was being converted. Refresh and try again.");
        await cancelQuotationFollowUps(quote._id, createdBy, session);
        createdOrder = existing;
        resultingQuotation = updated;
        wasAlreadyConverted = true;
        return;
      }

      if (!Array.isArray(quote.items) || !quote.items.length) {
        throw fail(400, "Add at least one item to the quotation before converting it.");
      }
      await validateQuotationProductsForInvoice(quote.items, createdBy, session);

      const orderNumber = await nextOrderNumber(createdBy);
      const body = quotationToInvoiceInput(quote, createdBy, orderNumber);
      assertValidInvoiceItemRows(body.subOrders);

      const [orderFields, itemFields] = await Promise.all([
        loadConfiguredFormFields(createdBy, "orders.form"),
        loadConfiguredFormFields(createdBy, "orders.items")
      ]);

      const preparedOrder = await prepareConfiguredFormValues({
        ownerId: createdBy,
        formKey: "orders.form",
        fields: orderFields,
        values: body,
        customFields: body.customFields,
        isNewRecord: true
      });
      Object.assign(body, preparedOrder.values);
      body.customFields = preparedOrder.customFields;

      const preparedItems = [];
      for (const rawItem of body.subOrders) {
        const preparedItem = await prepareConfiguredFormValues({
          ownerId: createdBy,
          formKey: "orders.items",
          fields: itemFields,
          values: rawItem,
          customFields: rawItem.customFields,
          isNewRecord: true
        });
        let itemValues = { ...preparedItem.values };
        let itemCustomFields = preparedItem.customFields;
        if (hasConfiguredCustomCalculations(itemFields)) {
          itemCustomFields = calculateConfiguredCustomFields(itemFields, itemValues, itemCustomFields);
        }
        const validatedItem = validateConfiguredFormValues({
          fields: itemFields,
          values: itemValues,
          customFields: itemCustomFields,
          validateAllValues: true
        });
        preparedItems.push({
          ...validatedItem.values,
          customFields: validatedItem.customFields
        });
      }
      body.subOrders = preparedItems;
      assertValidInvoiceItemRows(body.subOrders);

      if (hasConfiguredCustomCalculations(orderFields)) {
        body.customFields = calculateConfiguredCustomFields(orderFields, body, body.customFields);
      }
      const validatedOrder = validateConfiguredFormValues({
        fields: orderFields,
        values: body,
        customFields: body.customFields,
        validateAllValues: true
      });
      Object.assign(body, validatedOrder.values);
      body.customFields = validatedOrder.customFields;

      const order = new Order(body);
      await applyWorkflows({
        resource: "orders",
        event: "record_created",
        doc: order,
        createdBy
      });
      if (hasConfiguredCustomCalculations(orderFields)) {
        order.customFields = calculateConfiguredCustomFields(
          orderFields,
          order.toObject({ depopulate: true }),
          cleanCustomFields(order.customFields)
        );
      }
      const finalValidation = validateConfiguredFormValues({
        fields: orderFields,
        values: order.toObject({ depopulate: true }),
        customFields: cleanCustomFields(order.customFields),
        validateAllValues: true
      });
      order.customFields = finalValidation.customFields;
      // These protected links are assigned by the conversion service, not by
      // configurable form fields or customer-submitted quotation data.
      order.sourceQuotationId = quote._id;
      order.createdBy = createdBy;
      order.orderNumber = orderNumber;

      const createdAt = new Date();
      order.financialHistory.push({
        eventType: "created",
        effectiveAt: order.orderDate || createdAt,
        recordedAt: createdAt,
        actor: createdBy,
        next: buildInvoiceFinancialSnapshot(
          order,
          Order.calculateFinancials(order).roundOffFinalRevenue
        )
      });

      // Product quantity, stock-ledger rows, the invoice and the quotation's
      // converted link all participate in the same MongoDB transaction.
      await synchronizeInvoiceStock({ createdBy, order, session });
      await order.save({ session });

      const updated = await Quotation.findOneAndUpdate(
        {
          _id: quote._id,
          createdBy,
          status: "Accepted",
          convertedOrderId: null
        },
        {
          $set: {
            status: "Converted",
            convertedOrderId: order._id,
            publicAccessTokenRevokedAt: new Date()
          },
          $unset: { emailReminder: "" },
          $push: { statusHistory: {
            status: "Converted",
            timestamp: new Date(),
            actor: createdBy,
            note: "Converted into invoice " + order.orderNumber + "."
          } }
        },
        { new: true, runValidators: true, session }
      );
      if (!updated) {
        throw fail(409, "This quotation changed while it was being converted. Refresh and check the invoice list before retrying.");
      }
      await cancelQuotationFollowUps(quote._id, createdBy, session);
      createdOrder = order;
      resultingQuotation = updated;
    });
  } finally {
    await session.endSession();
  }

  if (createdOrder?.clientId && !wasAlreadyConverted) {
    await syncClientDataSafely(createdOrder.clientId, "invoice creation from quotation", createdBy);
  }
  return {
    order: createdOrder,
    quotation: resultingQuotation,
    alreadyConverted: wasAlreadyConverted
  };
}

router.get("/summary", auth, async (req, res) => {
  try {
    await expireDueQuotations(owner(req));
    const now = new Date();
    const todayStart = indiaDayStart(now);
    const nextWeek = new Date(todayStart.getTime());
    nextWeek.setUTCDate(nextWeek.getUTCDate() + 7);
    const rows = await Quotation.aggregate([
      { $match: { createdBy: new mongoose.Types.ObjectId(owner(req)), isCurrentRevision: true } },
      { $group: { _id: "$status", count: { $sum: 1 }, value: { $sum: "$grandTotal" } } }
    ]);
    const summary = {
      total: 0, draft: 0, sent: 0, viewed: 0, accepted: 0, rejected: 0,
      expired: 0, cancelled: 0, converted: 0, quotedValue: 0, acceptedValue: 0,
      pendingResponse: 0, approachingExpiry: 0
    };
    rows.forEach(row => {
      const count = Number(row.count || 0);
      summary.total += count;
      const key = String(row._id || "").toLowerCase();
      if (Object.prototype.hasOwnProperty.call(summary, key)) summary[key] = count;
      if (["Draft", "Sent", "Viewed", "Accepted", "Rejected", "Expired", "Converted"].includes(row._id)) {
        summary.quotedValue += Number(row.value || 0);
      }
      if (["Accepted", "Converted"].includes(row._id)) summary.acceptedValue += Number(row.value || 0);
      if (["Sent", "Viewed"].includes(row._id)) summary.pendingResponse += count;
    });
    summary.quotedValue = Math.round((summary.quotedValue + Number.EPSILON) * 100) / 100;
    summary.acceptedValue = Math.round((summary.acceptedValue + Number.EPSILON) * 100) / 100;
    const acceptedOrConverted = summary.accepted + summary.converted;
    summary.conversionRate = acceptedOrConverted ? Math.round((summary.converted / acceptedOrConverted) * 10000) / 100 : 0;
    const [approachingExpiry, followUpsDue, overdueFollowUps, customerChangeRequests] = await Promise.all([
      Quotation.countDocuments({createdBy:owner(req),isCurrentRevision:true,status:{$in:["Sent","Viewed"]},expiryDate:{$gte:todayStart,$lte:nextWeek}}),
      ClientActivity.countDocuments({createdBy:owner(req),type:"follow_up",status:"open",dueAt:getUpcomingQuotationFollowUpWindow(now,nextWeek),relatedQuotationId:{$ne:null}}),
      ClientActivity.countDocuments({createdBy:owner(req),type:"follow_up",status:"open",dueAt:{$lt:now},relatedQuotationId:{$ne:null}}),
      Quotation.countDocuments({
        createdBy: owner(req),
        isCurrentRevision: true,
        status: { $in: ["Sent", "Viewed"] },
        "revisionRequests.0": { $exists: true }
      })
    ]);
    summary.approachingExpiry=approachingExpiry;
    summary.followUpsDue=followUpsDue;
    summary.overdueFollowUps=overdueFollowUps;
    // A request remains actionable until this current sent/viewed version is
    // replaced with a new revision or receives a terminal customer decision.
    summary.customerChangeRequests=customerChangeRequests;
    res.json(summary);
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Unable to load quotation summary." });
  }
});

router.get("/settings", auth, async (req, res) => {
  try {
    const settings = await getSettings(owner(req));
    res.json({
      prefix: settings.prefix,
      suffix: settings.suffix,
      padding: settings.padding,
      defaultValidityDays: settings.defaultValidityDays,
      defaultTaxPercentage: settings.defaultTaxPercentage,
      defaultPaymentTerms: ["30", "60", "90", "Advance"].includes(String(settings.defaultPaymentTerms || ""))
        ? settings.defaultPaymentTerms : "30",
      defaultTerms: settings.defaultTerms || [],
      defaultCustomerNotes: settings.defaultCustomerNotes || "",
      defaultShowSignature: settings.defaultShowSignature === true,
      defaultSignatureLabel: String(settings.defaultSignatureLabel || "Authorized Signatory"),
      defaultRequireEmailVerification: settings.defaultRequireEmailVerification === true,
      defaultDocumentTemplate: QUOTATION_DOCUMENT_TEMPLATES.has(String(settings.defaultDocumentTemplate || ""))
        ? settings.defaultDocumentTemplate
        : DEFAULT_QUOTATION_DOCUMENT_TEMPLATE,
      defaultPageSize: ["A4", "A5"].includes(settings.defaultPageSize) ? settings.defaultPageSize : "A4",
      defaultOrientation: ["portrait", "landscape"].includes(settings.defaultOrientation) ? settings.defaultOrientation : "portrait"
    });
  } catch (error) {
    res.status(500).json({ message: "Unable to load quotation settings." });
  }
});

router.patch("/settings", auth, async (req, res) => {
  try {
    const input = req.body || {};
    const current = await getSettings(owner(req));
    if (input.prefix !== undefined) current.prefix = String(input.prefix).trim().slice(0, 20);
    if (input.suffix !== undefined) current.suffix = String(input.suffix).trim().slice(0, 20);
    if (input.padding !== undefined) current.padding = finiteNumber(input.padding, 5, 3, 10, "Number padding");
    if (input.defaultValidityDays !== undefined) current.defaultValidityDays = finiteNumber(input.defaultValidityDays, 15, 1, 365, "Default validity");
    if (input.defaultTaxPercentage !== undefined) current.defaultTaxPercentage = finiteNumber(input.defaultTaxPercentage, 5, 0, 100, "Default tax");
    if (input.defaultPaymentTerms !== undefined) {
      if (!["30", "60", "90", "Advance"].includes(String(input.defaultPaymentTerms))) throw fail(400, "Choose a supported default payment term.");
      current.defaultPaymentTerms = String(input.defaultPaymentTerms);
    }
    if (input.defaultDocumentTemplate !== undefined) {
      const template = String(input.defaultDocumentTemplate || "").trim();
      if (!QUOTATION_DOCUMENT_TEMPLATES.has(template)) throw fail(400, "Choose one of the available quotation designs.");
      current.defaultDocumentTemplate = template;
    }
    if (input.defaultPageSize !== undefined) {
      if (!["A4", "A5"].includes(input.defaultPageSize)) throw fail(400, "Choose A4 or A5 as the default paper size.");
      current.defaultPageSize = input.defaultPageSize;
    }
    if (input.defaultOrientation !== undefined) {
      if (!["portrait", "landscape"].includes(input.defaultOrientation)) throw fail(400, "Choose portrait or landscape as the default page orientation.");
      current.defaultOrientation = input.defaultOrientation;
    }
    if (input.defaultTerms !== undefined) {
      if (!Array.isArray(input.defaultTerms)) throw fail(400, "Default terms must be a list.");
      current.defaultTerms = input.defaultTerms.slice(0, 50)
        .map(value => String(value || "").trim().slice(0, 1000)).filter(Boolean);
    }
    if (input.defaultCustomerNotes !== undefined) {
      if (typeof input.defaultCustomerNotes !== "string" || input.defaultCustomerNotes.length > 5000) {
        throw fail(400, "Default customer-facing notes must be text of 5,000 characters or fewer.");
      }
      current.defaultCustomerNotes = input.defaultCustomerNotes.trim();
    }
    if (input.defaultShowSignature !== undefined) {
      if (typeof input.defaultShowSignature !== "boolean") {
        throw fail(400, "Choose whether new quotations should include a signatory block.");
      }
      current.defaultShowSignature = input.defaultShowSignature;
    }
    if (input.defaultSignatureLabel !== undefined) {
      const label = String(input.defaultSignatureLabel || "").trim();
      if (label.length > 80) throw fail(400, "The default signatory label must be 80 characters or fewer.");
      current.defaultSignatureLabel = label || "Authorized Signatory";
    }
    if (input.defaultRequireEmailVerification !== undefined) {
      if (typeof input.defaultRequireEmailVerification !== "boolean") {
        throw fail(400, "Choose whether new quotations require customer email verification.");
      }
      current.defaultRequireEmailVerification = input.defaultRequireEmailVerification;
    }
    await current.save();
    res.json({
      prefix: current.prefix, suffix: current.suffix, padding: current.padding,
      defaultValidityDays: current.defaultValidityDays,
      defaultTaxPercentage: current.defaultTaxPercentage,
      defaultPaymentTerms: current.defaultPaymentTerms || "30",
      defaultTerms: current.defaultTerms || [],
      defaultCustomerNotes: current.defaultCustomerNotes || "",
      defaultShowSignature: current.defaultShowSignature === true,
      defaultSignatureLabel: current.defaultSignatureLabel || "Authorized Signatory",
      defaultRequireEmailVerification: current.defaultRequireEmailVerification === true,
      defaultDocumentTemplate: current.defaultDocumentTemplate || DEFAULT_QUOTATION_DOCUMENT_TEMPLATE,
      defaultPageSize: current.defaultPageSize || "A4",
      defaultOrientation: current.defaultOrientation || "portrait"
    });
  } catch (error) {
    res.status(error.status || 400).json({ message: error.message || "Unable to save quotation settings." });
  }
});

router.post("/:id/reminder", auth, async (req, res) => {
  try {
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      throw fail(503, "Scheduled quotation reminders require the server email account to be configured.");
    }
    const quote = await loadQuote(req);
    if (!quote.isCurrentRevision || !["Sent", "Viewed"].includes(quote.status)) {
      throw fail(409, "A customer email reminder can be scheduled only for the current sent quotation awaiting a response.");
    }
    if (quote.emailDeliveryStatus === "Sending" || quote.emailReminder?.status === "Sending") {
      throw fail(409, "An email is already being sent for this quotation. Try scheduling the reminder again after it finishes.");
    }
    const recipient = String(quote.customerSnapshot?.email || "").trim().toLowerCase();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      throw fail(400, "Add a valid email address to this customer's saved details before scheduling a reminder.");
    }

    const input = normalizeScheduledQuotationReminderInput(req.body || {});
    if (quote.expiryDate && new Date(quote.expiryDate) < indiaDayStart(input.dueAt)) {
      throw fail(400, "Schedule the reminder before the quotation's validity period ends.");
    }
    const now = new Date();
    const updated = await Quotation.findOneAndUpdate(
      {
        _id: quote._id,
        createdBy: owner(req),
        status: { $in: ["Sent", "Viewed"] },
        isCurrentRevision: true,
        emailDeliveryStatus: { $ne: "Sending" },
        "emailReminder.status": { $ne: "Sending" }
      },
      {
        $set: {
          emailReminder: {
            ...input,
            recipient,
            status: "Pending",
            createdAt: now,
            createdBy: owner(req),
            startedAt: null,
            sentAt: null,
            cancelledAt: null,
            cancelledReason: "",
            attempts: 0,
            attemptToken: "",
            messageId: "",
            lastError: ""
          }
        },
        $push: {
          sharingHistory: {
            method: "Email",
            recipient,
            recordedAt: now,
            recordedBy: owner(req),
            result: "recorded",
            note: "An automatic customer email reminder was scheduled for " + input.dueAt.toISOString() + "."
          }
        }
      },
      { new: true, runValidators: true }
    );
    if (!updated) {
      throw fail(409, "This quotation changed while the reminder was being scheduled. Refresh and try again.");
    }
    return res.status(201).json({
      success: true,
      quotation: updated,
      message: "Customer email reminder scheduled. It will be sent automatically at the selected time."
    });
  } catch (error) {
    return res.status(error.status || 400).json({
      success: false,
      message: error.message || "Unable to schedule the customer email reminder."
    });
  }
});

router.post("/:id/reminder/cancel", auth, async (req, res) => {
  try {
    const quote = await loadQuote(req);
    if (quote.emailReminder?.status !== "Pending") {
      throw fail(409, "There is no pending customer email reminder to cancel. A reminder already being sent cannot be stopped.");
    }
    const now = new Date();
    const updated = await Quotation.findOneAndUpdate(
      {
        _id: quote._id,
        createdBy: owner(req),
        "emailReminder.status": "Pending"
      },
      {
        $set: {
          "emailReminder.status": "Cancelled",
          "emailReminder.attemptToken": "",
          "emailReminder.cancelledAt": now,
          "emailReminder.cancelledReason": "Cancelled by the business user."
        },
        $push: {
          sharingHistory: {
            method: "Email",
            recipient: quote.emailReminder.recipient || quote.customerSnapshot?.email || "",
            recordedAt: now,
            recordedBy: owner(req),
            result: "recorded",
            note: "The scheduled customer email reminder was cancelled by the business user."
          }
        }
      },
      { new: true, runValidators: true }
    );
    if (!updated) throw fail(409, "The reminder has already started or changed. Refresh the quotation.");
    return res.json({ success: true, quotation: updated, message: "Scheduled customer email reminder cancelled." });
  } catch (error) {
    return res.status(error.status || 400).json({
      success: false,
      message: error.message || "Unable to cancel the scheduled customer email reminder."
    });
  }
});


router.get("/reminders", auth, async (req, res) => {
  try {
    await expireDueQuotations(owner(req));
    const filters = normalizeQuotationReminderQueueQuery(req.query || {});
    const now = new Date();
    const query = buildQuotationReminderQueueQuery(owner(req), filters, now);
    const businessScope = {
      createdBy: new mongoose.Types.ObjectId(owner(req)),
      isCurrentRevision: true,
      "emailReminder.status": { $in: QUOTATION_REMINDER_STATUSES }
    };
    const overdueQuery = {
      createdBy: owner(req),
      isCurrentRevision: true,
      status: { $in: ["Sent", "Viewed"] },
      "emailReminder.status": "Pending",
      "emailReminder.dueAt": { $lt: now }
    };
    const sort = ["Pending", "Upcoming", "Overdue"].includes(filters.status)
      ? { "emailReminder.dueAt": 1, _id: 1 }
      : filters.status === "Sent"
        ? { "emailReminder.sentAt": -1, _id: -1 }
        : filters.status === "Cancelled"
          ? { "emailReminder.cancelledAt": -1, _id: -1 }
          : { "emailReminder.dueAt": -1, _id: -1 };

    const [reminders, total, statusRows, overdue] = await Promise.all([
      Quotation.find(query)
        .select([
          "quoteNumber", "subject", "status", "expiryDate", "grandTotal", "currency",
          "customerSnapshot.displayName", "customerSnapshot.email", "customerSnapshot.phone",
          "emailReminder.dueAt", "emailReminder.recipient", "emailReminder.status",
          "emailReminder.sentAt", "emailReminder.cancelledAt", "emailReminder.lastError",
          "emailReminder.attempts", "emailReminder.messageId"
        ].join(" "))
        .sort(sort)
        .skip((filters.page - 1) * filters.limit)
        .limit(filters.limit)
        .lean(),
      Quotation.countDocuments(query),
      Quotation.aggregate([
        { $match: businessScope },
        { $group: { _id: "$emailReminder.status", count: { $sum: 1 } } }
      ]),
      Quotation.countDocuments(overdueQuery)
    ]);

    const counts = Object.fromEntries(QUOTATION_REMINDER_STATUSES.map(status => [status, 0]));
    statusRows.forEach(row => {
      if (Object.prototype.hasOwnProperty.call(counts, row._id)) {
        counts[row._id] = Number(row.count || 0);
      }
    });

    return res.json({
      reminders,
      total,
      page: filters.page,
      limit: filters.limit,
      pages: Math.max(1, Math.ceil(total / filters.limit)),
      status: filters.status,
      search: filters.search,
      counts,
      overdue,
      serverTime: now
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      message: error.message || "Unable to load scheduled quotation reminders."
    });
  }
});

router.get("/reports", auth, async (req,res) => {
  try {
    await expireDueQuotations(owner(req));
    const from=safeDate(req.query.from,"start date",true);
    const to=safeDate(req.query.to,"end date",true);
    if(from&&to&&from>to)throw fail(400,"The end date must be on or after the start date.");
    const match={createdBy:new mongoose.Types.ObjectId(owner(req)),isCurrentRevision:true};
    if(from||to){match.quoteDate={};if(from)match.quoteDate.$gte=from;if(to)match.quoteDate.$lt=new Date(to.getTime()+86400000);}
    const accepted={$in:["$status",["Accepted","Converted"]]};
    const [summaryRows,statusBreakdown,monthlyTrend,topCustomers,topItems]=await Promise.all([
      Quotation.aggregate([{$match:match},{$group:{_id:null,totalQuotes:{$sum:1},quotedValue:{$sum:{$ifNull:["$grandTotal",0]}},draftCount:{$sum:{$cond:[{$eq:["$status","Draft"]},1,0]}},pendingCount:{$sum:{$cond:[{$in:["$status",["Sent","Viewed"]]},1,0]}},acceptedCount:{$sum:{$cond:[accepted,1,0]}},rejectedCount:{$sum:{$cond:[{$eq:["$status","Rejected"]},1,0]}},convertedCount:{$sum:{$cond:[{$eq:["$status","Converted"]},1,0]}},acceptedValue:{$sum:{$cond:[accepted,{$ifNull:["$grandTotal",0]},0]}},convertedValue:{$sum:{$cond:[{$eq:["$status","Converted"]},{$ifNull:["$grandTotal",0]},0]}},averageValue:{$avg:"$grandTotal"},averageDaysToAcceptance:{$avg:{$cond:[{$and:[accepted,{$ne:["$acceptedAt",null]}]},{$divide:[{$subtract:["$acceptedAt","$quoteDate"]},86400000]},null]}}}}]),
      Quotation.aggregate([{$match:match},{$group:{_id:"$status",count:{$sum:1},value:{$sum:{$ifNull:["$grandTotal",0]}}}},{$sort:{count:-1,_id:1}}]),
      Quotation.aggregate([{$match:match},{$group:{_id:{$dateToString:{format:"%Y-%m",date:"$quoteDate",timezone:"Asia/Kolkata"}},count:{$sum:1},value:{$sum:{$ifNull:["$grandTotal",0]}}}},{$sort:{_id:-1}},{$limit:24},{$sort:{_id:1}}]),
      Quotation.aggregate([{$match:match},{$group:{_id:{customerId:"$clientId",name:"$customerSnapshot.displayName"},count:{$sum:1},value:{$sum:{$ifNull:["$grandTotal",0]}}}},{$sort:{value:-1,count:-1}},{$limit:10},{$project:{_id:0,customerId:"$_id.customerId",name:"$_id.name",count:1,value:1}}]),
      Quotation.aggregate([{$match:match},{$unwind:"$items"},{$group:{_id:{name:"$items.name",sku:"$items.sku"},quoteIds:{$addToSet:"$_id"},quantity:{$sum:{$ifNull:["$items.quantity",0]}},value:{$sum:{$ifNull:["$items.amount",0]}}}},{$project:{_id:0,name:"$_id.name",sku:"$_id.sku",quotes:{$size:"$quoteIds"},quantity:1,value:1}},{$sort:{value:-1,quotes:-1}},{$limit:10}])
    ]);
    return res.json({
      metrics:buildQuotationReportMetrics(summaryRows[0]||{}),
      statusBreakdown,monthlyTrend,topCustomers,topItems,
      reportingNote:"These are quotation and commercial-pipeline figures, not realised sales or revenue. Use Sales Analytics for actual invoiced sales."
    });
  } catch(error) {
    return res.status(error.status||500).json({message:error.message||"Unable to load quotation performance report."});
  }
});

router.get("/", auth, async (req, res) => {
  try {
    await expireDueQuotations(owner(req));
    const query = { createdBy: owner(req), isCurrentRevision: true };
    const search = String(req.query.search || "").trim().slice(0, 100);
    if (search) {
      const rx = new RegExp(escapeRegex(search), "i");
      query.$or = [
        { quoteNumber: rx }, { "customerSnapshot.displayName": rx },
        { subject: rx }, { "items.name": rx }, { "items.sku": rx }
      ];
    }
    if (req.query.status && STATUSES.includes(String(req.query.status))) query.status = req.query.status;
    if (req.query.changeRequests === "true") {
      query.$and = [
        { status: { $in: ["Sent", "Viewed"] } },
        { "revisionRequests.0": { $exists: true } }
      ];
    }
    if (req.query.clientId && mongoose.isValidObjectId(req.query.clientId)) query.clientId = req.query.clientId;
    const from = safeDate(req.query.from, "start date", true);
    const to = safeDate(req.query.to, "end date", true);
    if (from && to && from > to) throw fail(400, "The end date must be on or after the start date.");
    if (from || to) {
      query.quoteDate = {};
      if (from) query.quoteDate.$gte = from;
      if (to && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || ""))) {
        query.quoteDate.$lt = new Date(to.getTime() + 24 * 60 * 60 * 1000);
      } else if (to) {
        query.quoteDate.$lte = to;
      }
    }
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 25)));
    const sortField = ["quoteDate", "expiryDate", "quoteNumber", "grandTotal", "status", "createdAt"].includes(req.query.sort)
      ? req.query.sort : "quoteDate";
    const sortDirection = req.query.order === "asc" ? 1 : -1;
    const [quotations, total] = await Promise.all([
      Quotation.find(query).sort({ [sortField]: sortDirection, _id: -1 })
        .skip((page - 1) * limit).limit(limit).lean(),
      Quotation.countDocuments(query)
    ]);
    res.json({ quotations, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Unable to load quotations." });
  }
});

router.get("/:id", auth, async (req, res) => {
  try {
    const quote = await loadQuote(req);
    const followUps = quote.clientId ? await ClientActivity.find({
      clientId:quote.clientId,createdBy:owner(req),relatedQuotationId:quote._id,type:"follow_up"
    }).sort({dueAt:1,createdAt:-1}).lean() : [];
    res.json({...quote.toObject(),followUps});
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Unable to load this quotation." });
  }
});

async function findActiveQuotationForFollowUp(quotationId, createdBy, session) {
  const todayStart = indiaDayStart(new Date());
  const quote = await Quotation.findOne({
    _id: quotationId,
    createdBy,
    status: { $in: ["Draft", "Sent", "Viewed"] },
    isCurrentRevision: true,
    $and: [{
      $or: [
        { expiryDate: null },
        { expiryDate: { $gte: todayStart } }
      ]
    }]
  }).session(session);

  if (!quote) {
    throw fail(409, "Follow-ups are available only while this is the current, unexpired quotation awaiting a customer response.");
  }
  if (!quote.clientId) {
    throw fail(400, "Choose a customer before scheduling a quotation follow-up.");
  }
  return quote;
}

router.post("/:id/follow-ups", auth, async (req,res) => {
  let session;
  try {
    const loadedQuote = await loadQuote(req);
    if (!canScheduleQuotationFollowUp(loadedQuote.status, loadedQuote.isCurrentRevision)) {
      throw fail(409, "Follow-ups can only be scheduled for the current draft or an open quotation awaiting a customer response.");
    }
    if (!loadedQuote.clientId) throw fail(400, "Choose a customer before scheduling a quotation follow-up.");
    const input = normalizeQuotationFollowUpInput(req.body || {});
    session = await mongoose.startSession();

    let activity = null;
    let calendarEvent = null;
    await session.withTransaction(async () => {
      const quote = await findActiveQuotationForFollowUp(loadedQuote._id, owner(req), session);
      const client = await Client.findOne({ _id: quote.clientId, createdBy: owner(req) })
        .select("_id")
        .session(session)
        .lean();
      if (!client) throw fail(409, "The customer linked to this quotation is no longer available.");

      const [createdActivity] = await ClientActivity.create([{
        clientId: quote.clientId,
        createdBy: owner(req),
        relatedQuotationId: quote._id,
        type: "follow_up",
        subject: input.subject,
        description: input.description,
        occurredAt: new Date(),
        dueAt: input.dueAt,
        status: "open"
      }], { session });
      const [createdCalendarEvent] = await CalendarEvent.create([
        buildQuotationFollowUpCalendarEvent({
          activity: createdActivity,
          quotation: quote,
          createdBy: owner(req)
        })
      ], { session });

      createdActivity.relatedCalendarEventId = createdCalendarEvent._id;
      await createdActivity.save({ session });
      activity = createdActivity;
      calendarEvent = createdCalendarEvent;
    });

    return res.status(201).json({
      success: true,
      activity: activity.toObject(),
      calendarEvent: calendarEvent.toObject()
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Unable to schedule this quotation follow-up."
    });
  } finally {
    if (session) await session.endSession().catch(() => null);
  }
});

router.patch("/:id/follow-ups/:activityId", auth, async (req,res) => {
  let session;
  try {
    const loadedQuote = await loadQuote(req);
    if (!loadedQuote.clientId || !canScheduleQuotationFollowUp(loadedQuote.status, loadedQuote.isCurrentRevision)) {
      throw fail(409, "Follow-ups can only be updated while the current quotation is a draft or awaiting a customer response.");
    }
    if (!mongoose.isValidObjectId(req.params.activityId)) throw fail(400, "Invalid follow-up reference.");

    session = await mongoose.startSession();
    let updatedActivity = null;
    let updatedCalendarEvent = null;
    await session.withTransaction(async () => {
      const quote = await findActiveQuotationForFollowUp(loadedQuote._id, owner(req), session);
      const activity = await ClientActivity.findOne({
        _id: req.params.activityId,
        clientId: quote.clientId,
        createdBy: owner(req),
        relatedQuotationId: quote._id,
        type: "follow_up"
      }).session(session);
      if (!activity) throw fail(404, "Quotation follow-up not found.");

      const input = normalizeQuotationFollowUpInput(req.body || {}, activity);
      const nextStatus = req.body?.status === undefined ? activity.status : String(req.body.status);
      if (!["open", "completed", "cancelled"].includes(nextStatus)) {
        throw fail(400, "Choose a valid follow-up status.");
      }
      const completedAt = nextStatus === "completed"
        ? (activity.status === "completed" && activity.completedAt ? activity.completedAt : new Date())
        : null;
      let event = activity.relatedCalendarEventId
        ? await CalendarEvent.findOne({
            _id: activity.relatedCalendarEventId,
            relatedActivityId: activity._id,
            relatedQuotationId: quote._id,
            createdBy: owner(req)
          }).session(session)
        : null;

      const eventValues = {
        title: input.subject,
        start: input.dueAt,
        end: new Date(input.dueAt.getTime() + 1800000),
        status: nextStatus,
        color: nextStatus === "open" ? "#2563eb" : "#94a3b8"
      };
      if (event) {
        Object.assign(event, eventValues);
        await event.save({ session });
      } else if (nextStatus !== "cancelled") {
        const [createdEvent] = await CalendarEvent.create([
          buildQuotationFollowUpCalendarEvent({
            activity: { ...activity.toObject(), ...input, status: nextStatus },
            quotation: quote,
            createdBy: owner(req)
          })
        ], { session });
        event = createdEvent;
      }

      activity.subject = input.subject;
      activity.description = input.description;
      activity.dueAt = input.dueAt;
      activity.status = nextStatus;
      activity.completedAt = completedAt;
      activity.relatedCalendarEventId = event?._id || null;
      await activity.save({ session });

      updatedActivity = activity;
      updatedCalendarEvent = event;
    });

    return res.json({
      success: true,
      activity: updatedActivity.toObject(),
      calendarEvent: updatedCalendarEvent ? updatedCalendarEvent.toObject() : null
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Unable to update this quotation follow-up."
    });
  } finally {
    if (session) await session.endSession().catch(() => null);
  }
});
router.patch("/:id/design", auth, async (req,res) => {
  try {
    const quote = await loadQuote(req);
    if (quote.status !== "Draft" || !quote.isCurrentRevision) {
      throw fail(409, "Only a current draft quotation can have its design changed.");
    }
    if (!req.body?.design || typeof req.body.design !== "object" || Array.isArray(req.body.design)) {
      throw fail(400, "Choose a valid quotation design.");
    }
    const design = sanitizeQuotationDesign(req.body.design, owner(req));
    const updated = await Quotation.findOneAndUpdate(
      { _id: quote._id, createdBy: owner(req), status: "Draft", isCurrentRevision: true, emailDeliveryStatus: { $ne: "Sending" } },
      { $set: { documentDesign: design } },
      { new: true, runValidators: true }
    );
    if (!updated) throw fail(409, "This quotation can no longer be edited. Refresh and try again.");
    return res.json({ success: true, quotation: updated });
  } catch (error) {
    return res.status(error.status || 400).json({ success: false, message: error.message || "Unable to save quotation design." });
  }
});

router.get("/:id/revisions", auth, async (req, res) => {
  try {
    const quote = await loadQuote(req);
    const rootId = quote.rootQuotationId || quote._id;
    const revisions = await Quotation.find({
      createdBy: owner(req),
      $or: [{ _id: rootId }, { rootQuotationId: rootId }]
    })
      .select([
        "quoteNumber",
        "quoteDate",
        "expiryDate",
        "grandTotal",
        "status",
        "revisionNumber",
        "revisionReason",
        "revisionOf",
        "supersededBy",
        "rootQuotationId",
        "isCurrentRevision",
        "createdAt",
        "updatedAt",
        "subject",
        "referenceNumber",
        "projectReference",
        "enquiryReference",
        "paymentTerms",
        "currency",
        "customerSnapshot.displayName",
        "customerSnapshot.contactName",
        "customerSnapshot.companyName",
        "customerSnapshot.email",
        "customerSnapshot.phone",
        "businessSnapshot.companyName",
        "businessSnapshot.legalName",
        "businessSnapshot.gstin",
        "businessSnapshot.address",
        "businessSnapshot.city",
        "businessSnapshot.state",
        "businessSnapshot.stateCode",
        "businessSnapshot.phone",
        "businessSnapshot.email",
        "businessSnapshot.bankName",
        "businessSnapshot.accountNo",
        "businessSnapshot.branchName",
        "businessSnapshot.ifsc",
        "documentDesign",
        "customerSnapshot.billingAddress",
        "customerSnapshot.shippingAddress",
        "customerSnapshot.state",
        "customerSnapshot.city",
        "customerSnapshot.pinCode",
        "customerSnapshot.gstNumber",
        "items.name",
        "items.sku",
        "items.description",
        "items.hsnSac",
        "items.qtyUnit",
        "items.quantity",
        "items.cut",
        "items.MTR",
        "items.shortPcs",
        "items.unitPrice",
        "items.amount",
        "items.discountAmount",
        "items.taxableAmount",
        "taxPercentage",
        "discountRate",
        "subTotal",
        "discountAmount",
        "taxableValue",
        "taxAmount",
        "cgstAmount",
        "sgstAmount",
        "igstAmount",
        "isInterStateSupply",
        "shippingCharges",
        "otherCharges",
        "roundOff",
        "termsAndConditions",
        "customerNotes",
        "documentTemplate",
        "pageSize",
        "orientation"
      ].join(" "))
      .sort({ revisionNumber: 1, createdAt: 1 })
      .lean();
    res.json({ rootQuotationId: String(rootId), revisions });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Unable to load quotation revisions." });
  }
});

router.post("/:id/revisions", auth, async (req, res) => {
  let session;
  try {
    await loadQuote(req);
    const reason = String(req.body?.reason || "").trim().slice(0, 1000);
    if (!reason) throw fail(400, "Add a reason for creating this revision.");

    session = await mongoose.startSession();
    let revision = null;
    await session.withTransaction(async () => {
      const source = await Quotation.findOne({
        _id: req.params.id,
        createdBy: owner(req),
        isCurrentRevision: true,
        emailDeliveryStatus: { $ne: "Sending" }
      }).session(session);
      if (!source) throw fail(409, "This quotation is no longer the current revision. Refresh the page and try again.");
      if (["Converted", "Cancelled"].includes(source.status)) {
        throw fail(409, "A converted or cancelled quotation cannot be revised.");
      }

      const rootId = source.rootQuotationId || source._id;
      const now = new Date();
      const validityDays = Math.max(1, Math.min(365, Number(source.validityDays) || 15));
      const quoteNumber = await reserveQuoteNumber(owner(req), session);
      const revisionId = new mongoose.Types.ObjectId();
      const sourceSnapshot = source.toObject({ depopulate: true, flattenMaps: true });
      const revisionData = {
        ...sourceSnapshot,
        documentDesign:sourceSnapshot.documentDesign
          ?sanitizeQuotationDesign(sourceSnapshot.documentDesign,String(owner(req)))
          :null,
        _id: revisionId,
        quoteNumber,
        quoteDate: now,
        expiryDate: new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000),
        validityDays,
        status: "Draft",
        statusHistory: [{
          status: "Draft",
          timestamp: now,
          actor: owner(req),
          note: "Revision created from " + source.quoteNumber + ". " + reason
        }],
        sharingHistory: [],
        revisionRequests: [],
        emailDeliveryStatus: "Not sent",
        emailSendingToken: "",
        emailSendingAt: null,
        emailSentAt: null,
        emailMessageId: "",
        emailDeliveryError: "",
        emailReminder: null,
        publicAccessTokenHash: undefined,
        publicAccessTokenIssuedAt: null,
        publicAccessTokenExpiresAt: null,
        publicAccessTokenRevokedAt: null,
        publicViewedAt: null,
        publicViewCount: 0,
        publicResponseAt: null,
        publicResponseName: "",
        publicResponseNote: "",
        publicResponseOtpChallengeHash: "",
        publicResponseOtpHash: "",
        publicResponseOtpExpiresAt: null,
        publicResponseOtpAttempts: 0,
        publicResponseOtpLastSentAt: null,
        publicResponseOtpVerifiedAt: null,
        sentAt: null,
        acceptedAt: null,
        acceptedBy: null,
        acceptanceMethod: "",
        rejectedAt: null,
        rejectionReason: "",
        cancelledAt: null,
        cancellationReason: "",
        convertedOrderId: null,
        revisionNumber: Number(source.revisionNumber || 0) + 1,
        revisionReason: reason,
        revisionOf: source._id,
        rootQuotationId: rootId,
        supersededBy: null,
        isCurrentRevision: true,
        createdBy: owner(req),
        createdAt: now,
        updatedAt: now
      };
      delete revisionData.__v;

      const retired = await Quotation.updateOne(
        {
          _id: source._id,
          createdBy: owner(req),
          status: source.status,
          isCurrentRevision: true,
          emailDeliveryStatus: { $ne: "Sending" }
        },
        {
          $set: {
            isCurrentRevision: false,
            rootQuotationId: rootId,
            supersededBy: revisionId,
            publicAccessTokenRevokedAt: now,
            publicResponseOtpChallengeHash: "",
            publicResponseOtpHash: "",
            publicResponseOtpExpiresAt: null,
            publicResponseOtpAttempts: 0,
            publicResponseOtpLastSentAt: null,
            publicResponseOtpVerifiedAt: null
          },
          $unset: { emailReminder: "" }
        },
        { session }
      );
      if (!retired.matchedCount) {
        throw fail(409, "Another user created a newer revision. Refresh the quotation history before continuing.");
      }
      await cancelQuotationFollowUps(source._id, owner(req), session);

      revision = new Quotation(revisionData);
      await revision.save({ session });
    });

    res.status(201).json({ success: true, quotation: revision });
  } catch (error) {
    res.status(error.status || (error.code === 11000 ? 409 : 400)).json({
      success: false,
      message: error.message || "Unable to create a quotation revision."
    });
  } finally {
    if (session) await session.endSession();
  }
});

router.post("/", auth, async (req, res) => {
  try {
    const quote = await createDraft(req.body, owner(req));
    res.status(201).json({ success: true, quotation: quote });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message || "Unable to save quotation." });
  }
});

router.put("/:id", auth, async (req, res) => {
  try {
    const existingQuotation = await loadQuote(req);
    const settings = await getSettings(owner(req));
    const payload = await buildQuotationPayload(req.body, owner(req), settings);
    // Business defaults apply only when a new quotation is created. Editing an
    // existing draft must preserve its original customer-response protection.
    payload.requireEmailVerification = existingQuotation.requireEmailVerification === true;
    const updated = await Quotation.findOneAndUpdate(
      { _id: req.params.id, createdBy: owner(req), status: "Draft", isCurrentRevision: true, emailDeliveryStatus: { $ne: "Sending" } },
      { $set: payload },
      { new: true, runValidators: true }
    );
    if (!updated) throw fail(409, "Only a draft quotation can be edited. Refresh the page or create a revision.");
    res.json({ success: true, quotation: updated });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message || "Unable to update quotation." });
  }
});

router.delete("/:id", auth, async (req, res) => {
  try {
    await loadQuote(req);
    const result = await Quotation.deleteOne({
      _id: req.params.id, createdBy: owner(req), status: "Draft", isCurrentRevision: true, emailDeliveryStatus: { $ne: "Sending" }
    });
    if (!result.deletedCount) throw fail(409, "Only a draft quotation can be deleted. Refresh the page and try again.");
    await Promise.all([
      ClientActivity.deleteMany({ createdBy: owner(req), relatedQuotationId: req.params.id, type: "follow_up" }),
      CalendarEvent.deleteMany({ createdBy: owner(req), relatedQuotationId: req.params.id })
    ]);
    res.json({ success: true });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message || "Unable to delete quotation." });
  }
});

router.post("/:id/duplicate", auth, async (req, res) => {
  try {
    const source = await loadQuote(req);
    const customer = source.customerSnapshot.toObject
      ? source.customerSnapshot.toObject() : source.customerSnapshot;
    const items = source.items.map(item => item.toObject ? item.toObject() : item);
    const copy = await createDraft({
      quoteDate: new Date(),
      validityDays: source.validityDays,
      subject: source.subject,
      referenceNumber: source.referenceNumber,
      referenceDate: source.referenceDate,
      projectReference: source.projectReference,
      paymentTerms: source.paymentTerms,
      documentDesign: source.documentDesign,
      enquiryReference: source.enquiryReference,
      clientId: source.clientId,
      customer: {
        companyName: customer.companyName || customer.displayName,
        customerName: customer.contactName,
        contactName: customer.contactName,
        email: customer.email, phone: customer.phone, gstNumber: customer.gstNumber,
        billingAddress: customer.billingAddress, shippingAddress: customer.shippingAddress,
        state: customer.state, city: customer.city, pinCode: customer.pinCode, stateCode: customer.stateCode
      },
      taxPercentage: source.taxPercentage,
      discountRate: source.discountRate,
      shippingCharges: source.shippingCharges,
      otherCharges: source.otherCharges,
      items,
      internalNotes: source.internalNotes,
      customerNotes: source.customerNotes,
      termsAndConditions: source.termsAndConditions,
      documentTemplate: source.documentTemplate,
      pageSize: source.pageSize,
      orientation: source.orientation
    }, owner(req), { note: "Duplicated from " + source.quoteNumber });
    res.status(201).json({ success: true, quotation: copy });
  } catch (error) {
    res.status(error.status || 400).json({ success: false, message: error.message || "Unable to duplicate quotation." });
  }
});

router.post("/:id/convert", auth, async (req, res) => {
  try {
    await loadQuote(req);
    const result = await createInvoiceFromAcceptedQuotation(req.params.id, owner(req));
    res.status(result.alreadyConverted ? 200 : 201).json({
      success: true,
      alreadyConverted: result.alreadyConverted,
      quotation: result.quotation,
      order: result.order,
      message: result.alreadyConverted
        ? "This quotation was already converted. The existing invoice has been opened."
        : "The quotation was converted into an invoice successfully."
    });
  } catch (error) {
    if (error?.code === 11000 && mongoose.isValidObjectId(req.params.id)) {
      const existing = await Order.findOne({
        createdBy: owner(req),
        sourceQuotationId: req.params.id
      }).lean().catch(() => null);
      const quote = await Quotation.findOne({
        _id: req.params.id,
        createdBy: owner(req)
      }).lean().catch(() => null);
      if (existing && quote?.status === "Converted") {
        return res.json({
          success: true,
          alreadyConverted: true,
          quotation: quote,
          order: existing,
          message: "This quotation was already converted. The existing invoice has been opened."
        });
      }
    }
    res.status(error.status || (error.code === 11000 ? 409 : 400)).json({
      success: false,
      message: error.message || "Unable to convert this quotation."
    });
  }
});

router.post("/:id/share-link", auth, async (req, res) => {
  try {
    if (!getPublicAppBaseUrl()) {
      throw fail(503, "Customer quotation links are not configured. Ask your administrator to set PUBLIC_APP_URL.");
    }
    const quote = await loadQuote(req);
    if (!quote.isCurrentRevision || !["Sent", "Viewed"].includes(quote.status)) {
      throw fail(409, "Only the current sent quotation can have a customer link.");
    }
    const now = new Date();
    if (quote.expiryDate && quote.expiryDate < indiaDayStart(now)) {
      throw fail(409, "This quotation has expired. Create a new revision before sharing it.");
    }

    const link = createPublicQuotationTokenRecord();
    const expiresAt = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000);
    const updated = await Quotation.findOneAndUpdate(
      {
        _id: quote._id,
        createdBy: owner(req),
        status: { $in: ["Sent", "Viewed"] },
        isCurrentRevision: true,
        emailDeliveryStatus: { $ne: "Sending" },
        "emailReminder.status": { $ne: "Sending" }
      },
      {
        $set: {
          publicAccessTokenHash: link.tokenHash,
          publicAccessTokenIssuedAt: now,
          publicAccessTokenExpiresAt: expiresAt,
          publicAccessTokenRevokedAt: null
        },
        $push: {
          sharingHistory: {
            method: "Link",
            recipient: quote.customerSnapshot?.email || "",
            recordedAt: now,
            recordedBy: owner(req),
            result: "recorded",
            note: "A new secure customer quotation link was created. Earlier links are no longer valid."
          }
        }
      },
      { new: true, runValidators: true }
    );
    if (!updated) {
      throw fail(409, "This quotation changed while the customer link was being created. Refresh and try again.");
    }

    return res.status(201).json({
      success: true,
      publicUrl: link.url,
      expiresAt,
      quotation: updated,
      message: "Secure customer link created. Copy it and share it with your customer."
    });
  } catch (error) {
    return res.status(error.status || (error.code === 11000 ? 409 : 400)).json({
      success: false,
      message: error.message || "Unable to create a customer quotation link."
    });
  }
});

router.post("/:id/revoke-link", auth, async (req, res) => {
  try {
    const quote = await loadQuote(req);
    if (!quote.isCurrentRevision) {
      throw fail(409, "Only the current quotation version can have its customer link revoked.");
    }

    const now = new Date();
    const updated = await Quotation.findOneAndUpdate(
      {
        _id: quote._id,
        createdBy: owner(req),
        isCurrentRevision: true,
        publicAccessTokenHash: { $type: "string" },
        publicAccessTokenRevokedAt: null,
        publicAccessTokenExpiresAt: { $gt: now },
        "emailReminder.status": { $ne: "Sending" }
      },
      {
        $set: { publicAccessTokenRevokedAt: now },
        $push: {
          sharingHistory: {
            method: "Link",
            recipient: quote.customerSnapshot?.email || "",
            recordedAt: now,
            recordedBy: owner(req),
            result: "recorded",
            note: "Staff manually revoked the active customer quotation link."
          }
        }
      },
      { new: true, runValidators: true }
    );

    if (!updated) {
      throw fail(409, "There is no active customer link to revoke. It may already be expired or revoked.");
    }

    return res.json({
      success: true,
      quotation: updated,
      message: "The customer quotation link has been revoked. Anyone opening the old link will see that it is unavailable."
    });
  } catch (error) {
    return res.status(error.status || 400).json({
      success: false,
      message: error.message || "Unable to revoke the customer quotation link."
    });
  }
});

const sendQuotationEmail = async (req, res, resendMode = false, reminderMode = false) => {
  const createdBy = owner(req);
  let transporter = null;
  let sendingToken = "";
  let claimed = null;
  let mailAttemptStarted = false;
  let mailAcceptedAt = null;
  let acceptedMessageId = "";
  let publicUrl = null;

  try {
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      throw fail(503, "Email sending is not configured on this server. Contact your administrator.");
    }

    const quote = await loadQuote(req);
    const eligibleStatuses = resendMode ? ["Sent", "Viewed"] : ["Draft"];
    if (!quote.isCurrentRevision) {
      throw fail(409, "Only the current quotation revision can be emailed.");
    }
    if (!eligibleStatuses.includes(quote.status)) {
      throw fail(409, resendMode
        ? "Only a sent or viewed quotation can be emailed again."
        : "Only a draft quotation can be emailed. Create a new revision to send updated details.");
    }
    if (!resendMode && quote.emailDeliveryStatus === "Sent") {
      throw fail(409, "This quotation has already been emailed. Use Resend email to send the same version again.");
    }
    if (quote.emailDeliveryStatus === "Sending") {
      throw fail(409, "An email attempt is already in progress. Wait for it to finish before trying again.");
    }
    if (quote.emailDeliveryStatus === "Needs review" && req.body?.confirmUncertain !== true) {
      throw fail(409, "Confirm that you checked the sender's Sent folder and customer's mailbox before retrying this uncertain email.");
    }
    if (quote.expiryDate && quote.expiryDate < indiaDayStart(new Date())) {
      throw fail(409, "This quotation has expired. Create a new revision before sending it.");
    }

    const recipient = safeHeader(req.body?.recipient || quote.customerSnapshot?.email || "", 254).toLowerCase();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      throw fail(400, "Enter a valid customer email address.");
    }
    const suppliedCustomerMessage = String(req.body?.message || "").trim().slice(0, 2000);
    const customerMessage = suppliedCustomerMessage || (reminderMode
      ? "Just following up on quotation " + quote.quoteNumber + ". Please let us know if you have any questions or would like any changes."
      : "");
    const now = new Date();
    sendingToken = new mongoose.Types.ObjectId().toString();

    claimed = await Quotation.findOneAndUpdate(
      {
        _id: req.params.id,
        createdBy,
        status: { $in: eligibleStatuses },
        isCurrentRevision: true,
        emailDeliveryStatus: { $ne: "Sending" },
        "emailReminder.status": { $ne: "Sending" }
      },
      {
        $set: {
          emailDeliveryStatus: "Sending",
          emailSendingToken: sendingToken,
          emailSendingAt: now,
          emailDeliveryError: ""
        }
      },
      { new: true, runValidators: true }
    ).select("+emailSendingToken +publicAccessTokenHash");

    if (!claimed) {
      throw fail(409, "This quotation is already being emailed by another request. Refresh before trying again.");
    }

    const currentLinkIsActive = Boolean(
      resendMode &&
      claimed.publicAccessTokenHash &&
      claimed.publicAccessTokenExpiresAt &&
      new Date(claimed.publicAccessTokenExpiresAt).getTime() > now.getTime() &&
      !claimed.publicAccessTokenRevokedAt
    );
    if (getPublicAppBaseUrl() && !currentLinkIsActive) {
      const publicLink = createPublicQuotationTokenRecord();
      const issuedAt = new Date();
      const expiresAt = new Date(issuedAt.getTime() + 90 * 24 * 60 * 60 * 1000);
      const linkedQuote = await Quotation.findOneAndUpdate(
        { _id: claimed._id, createdBy, status: { $in: eligibleStatuses }, isCurrentRevision: true, emailSendingToken: sendingToken, "emailReminder.status": { $ne: "Sending" } },
        {
          $set: {
            publicAccessTokenHash: publicLink.tokenHash,
            publicAccessTokenIssuedAt: issuedAt,
            publicAccessTokenExpiresAt: expiresAt,
            publicAccessTokenRevokedAt: null
          }
        },
        { new: true }
      ).select("+emailSendingToken");
      if (!linkedQuote) throw fail(409, "The quotation changed while its customer link was being prepared. Refresh and try again.");
      claimed = linkedQuote;
      publicUrl = buildPublicQuotationUrl(publicLink.token);
    }

    const emailMessage = resendMode && currentLinkIsActive
      ? [customerMessage, "Your previously shared secure quotation link remains active. You can continue using it to review and respond to this quotation."].filter(Boolean).join("\n\n")
      : customerMessage;
    const quotationHtml = await orderDocumentRenderer.renderQuotationHtmlForEmail(claimed, req);
    const quotationPdf = await renderQuotationPdfBuffer(quotationHtml);
    const email = buildQuotationEmail(claimed, emailMessage, publicUrl, {
      pdfAttached: true,
      reminder: reminderMode
    });
    transporter = createQuotationMailTransport();

    let delivery;
    try {
      mailAttemptStarted = true;
      delivery = await transporter.sendMail({
        from: process.env.EMAIL_USER,
        replyTo: process.env.EMAIL_USER,
        to: recipient,
        subject: email.subject,
        text: email.text,
        html: email.html,
        attachments: [{
          filename: quotationAttachmentFilename(claimed),
          content: quotationPdf,
          contentType: "application/pdf"
        }]
      });
      mailAcceptedAt = new Date();
      acceptedMessageId = safeHeader(delivery?.messageId || "", 240);
    } catch (mailError) {
      const responseCode = Number(mailError?.responseCode || 0);
      const errorCode = String(mailError?.code || "").toUpperCase();
      const definiteRejection = responseCode >= 400 ||
        ["EAUTH", "EENVELOPE", "EMESSAGE"].includes(errorCode);
      const deliveryUnknown = !definiteRejection;
      const failedAt = new Date();
      const recordedStatus = deliveryUnknown ? "Needs review" : "Failed";
      const failedQuote = await Quotation.findOneAndUpdate(
        { _id: claimed._id, createdBy, emailSendingToken: sendingToken },
        {
          $set: {
            emailDeliveryStatus: recordedStatus,
            emailSendingToken: "",
            emailSendingAt: null,
            emailDeliveryError: deliveryUnknown
              ? "The connection ended before the mail server confirmed whether it accepted the message."
              : "The configured email service rejected the message.",
            ...(deliveryUnknown || (resendMode && !publicUrl) ? {} : { publicAccessTokenRevokedAt: new Date() })
          },
          $push: {
            sharingHistory: {
              method: "Email",
              recipient,
              recordedAt: failedAt,
              recordedBy: createdBy,
              result: deliveryUnknown ? "recorded" : "failed",
              note: deliveryUnknown
                ? "Delivery outcome is unknown. Check the sender's Sent folder and customer mailbox before retrying."
                : reminderMode
                  ? "The mail server rejected this quotation reminder. The saved quotation and its current status are unchanged."
                  : resendMode
                    ? "The mail server rejected this resend. The saved quotation version and current status are unchanged."
                    : "The email service rejected the message. The quotation remains a draft."
            }
          }
        },
        { new: true }
      ).catch(persistenceError => {
        console.error("Unable to save quotation email failure state:", persistenceError?.message || "Unknown persistence error");
        return null;
      });
      console.error("Quotation email delivery failed:", {
        quotationId: String(claimed._id),
        code: errorCode || "UNKNOWN",
        responseCode: responseCode || null,
        error: mailError?.message || "Unknown email service error"
      });
      return res.status(502).json({
        success: false,
        deliveryUnknown,
        quotation: failedQuote || undefined,
        message: deliveryUnknown
          ? "The email service did not confirm whether the message was accepted. Check the sender's Sent folder before retrying."
          : "The email service rejected the message. Check the configured email account and recipient, then try again."
      });
    }

    const sentAt = mailAcceptedAt || new Date();
    let updated = null;
    try {
      updated = await Quotation.findOneAndUpdate(
        {
          _id: claimed._id,
          createdBy,
          ...(!resendMode ? { status: "Draft" } : { status: { $in: eligibleStatuses } }),
          isCurrentRevision: true,
          emailDeliveryStatus: "Sending",
          emailSendingToken: sendingToken
        },
        {
          $set: {
            ...(!resendMode ? { status: "Sent", sentAt } : {}),
            emailDeliveryStatus: "Sent",
            emailSendingToken: "",
            emailSendingAt: null,
            emailSentAt: sentAt,
            emailMessageId: acceptedMessageId,
            emailDeliveryError: ""
          },
          $push: {
            ...(!resendMode ? {
              statusHistory: {
                status: "Sent",
                timestamp: sentAt,
                actor: createdBy,
                note: "Quotation emailed to " + recipient + "."
              }
            } : {}),
            sharingHistory: {
              method: "Email",
              recipient,
              recordedAt: sentAt,
              recordedBy: createdBy,
              result: "sent",
              note: reminderMode
                ? "Quotation reminder email accepted by the configured mail server; the quotation version, status and commercial values were preserved."
                : resendMode
                  ? "Resent email accepted by the configured mail server; the quotation version and status were preserved."
                  : "Email accepted by the configured mail server."
            }
          }
        },
        { new: true, runValidators: true }
      );
    } catch (finalizeError) {
      console.error("Quotation email was accepted but its status update failed:", {
        quotationId: String(claimed._id),
        error: finalizeError?.message || "Unknown persistence error"
      });
    }

    if (!updated) {
      // The external email has already been accepted. Do not release the
      // lock into a retryable state that could send a duplicate message.
      await Quotation.updateOne(
        { _id: claimed._id, createdBy, emailSendingToken: sendingToken },
        {
          $set: {
            ...(!resendMode ? { status: "Sent", sentAt } : {}),
            emailDeliveryStatus: "Sent",
            emailSendingToken: "",
            emailSendingAt: null,
            emailSentAt: sentAt,
            emailMessageId: acceptedMessageId,
            emailDeliveryError: "Email was accepted; refresh the quotation to verify its recorded history."
          }
        }
      ).catch(persistenceError => {
        console.error("Unable to persist accepted quotation email delivery:", persistenceError?.message || "Unknown persistence error");
      });
      return res.status(202).json({
        success: false,
        emailSent: true,
        message: reminderMode
          ? "The reminder was accepted by the mail server, but the quotation history could not be refreshed. Do not send it again."
          : resendMode
            ? "The resend was accepted by the mail server, but the quotation history could not be refreshed. Do not send it again."
            : "The email was accepted by the mail server, but the quotation history could not be refreshed. Do not send it again."
      });
    }

    return res.json({
      success: true,
      emailSent: true,
      quotation: updated,
      message: (reminderMode
        ? "Quotation reminder sent successfully to "
        : resendMode
          ? "Quotation resent successfully to "
          : "Quotation emailed successfully to ") + recipient + "."
    });
  } catch (error) {
    if (claimed && sendingToken) {
      const safeState = mailAcceptedAt ? "Sent" : mailAttemptStarted ? "Needs review" : "Failed";
      await Quotation.updateOne(
        { _id: claimed._id, createdBy, emailSendingToken: sendingToken },
        {
          $set: {
            ...(!resendMode && mailAcceptedAt ? { status: "Sent", sentAt: mailAcceptedAt } : {}),
            ...(mailAcceptedAt ? { emailSentAt: mailAcceptedAt, emailMessageId: acceptedMessageId } : {}),
            ...(!mailAcceptedAt && !mailAttemptStarted && (!resendMode || Boolean(publicUrl)) ? { publicAccessTokenRevokedAt: new Date() } : {}),
            emailDeliveryStatus: safeState,
            emailSendingToken: "",
            emailSendingAt: null,
            emailDeliveryError: mailAcceptedAt
              ? "Email was accepted; refresh the quotation to verify its recorded history."
              : mailAttemptStarted
                ? "The send request ended without a confirmed result. Check the sender's Sent folder before retrying."
                : "Email preparation failed before the message was sent."
          }
        }
      ).catch(() => null);
      if (mailAcceptedAt) {
        return res.status(202).json({
          success: false,
          emailSent: true,
          message: reminderMode
          ? "The reminder was accepted by the mail server, but the quotation history could not be refreshed. Do not send it again."
          : resendMode
            ? "The resend was accepted by the mail server, but the quotation history could not be refreshed. Do not send it again."
            : "The email was accepted by the mail server, but the quotation history could not be refreshed. Do not send it again."
        });
      }
      if (mailAttemptStarted) {
        const recovered = await Quotation.findOne({ _id: claimed._id, createdBy }).lean().catch(() => null);
        return res.status(502).json({
          success: false,
          deliveryUnknown: true,
          quotation: recovered || undefined,
          message: "The email service did not confirm whether the message was accepted. Check the sender's Sent folder before retrying."
        });
      }
    }
    return res.status(error.status || 400).json({
      success: false,
      message: error.message || "Unable to send this quotation by email."
    });
  } finally {
    if (transporter) transporter.close();
  }
};

router.post("/:id/send-email", auth, (req, res) => sendQuotationEmail(req, res, false));
router.post("/:id/resend-email", auth, (req, res) => sendQuotationEmail(req, res, true));
router.post("/:id/send-reminder", auth, (req, res) => sendQuotationEmail(req, res, true, true));

router.post("/:id/recover-email", auth, async (req, res) => {
  try {
    const quote = await loadQuote(req);
    if (!quote.isCurrentRevision || !["Draft", "Sent", "Viewed"].includes(quote.status)) {
      throw fail(409, "Only the current open quotation can have an interrupted email attempt recovered.");
    }
    if (quote.emailDeliveryStatus !== "Sending" || !quote.emailSendingAt) {
      throw fail(409, "There is no interrupted email attempt to recover.");
    }

    const now = new Date();
    const staleBefore = new Date(now.getTime() - 2 * 60 * 1000);
    if (new Date(quote.emailSendingAt) > staleBefore) {
      throw fail(409, "The email attempt is still recent. Wait before checking its delivery status.");
    }

    const updated = await Quotation.findOneAndUpdate(
      {
        _id: quote._id,
        createdBy: owner(req),
        status: { $in: ["Draft", "Sent", "Viewed"] },
        isCurrentRevision: true,
        emailDeliveryStatus: "Sending",
        emailSendingAt: { $lte: staleBefore }
      },
      {
        $set: {
          emailDeliveryStatus: "Needs review",
          emailSendingToken: "",
          emailSendingAt: null,
          emailDeliveryError: "The previous email request ended before its delivery result was saved. Check the sender's Sent folder and the customer's mailbox before retrying."
        },
        $push: {
          sharingHistory: {
            method: "Email",
            recipient: quote.customerSnapshot?.email || "",
            recordedAt: now,
            recordedBy: owner(req),
            result: "recorded",
            note: "An interrupted email attempt was marked for review. Its delivery outcome is unknown."
          }
        }
      },
      { new: true, runValidators: true }
    );

    if (!updated) {
      throw fail(409, "The email status changed while it was being recovered. Refresh the quotation.");
    }

    res.json({
      success: true,
      quotation: updated,
      message: "The interrupted email attempt is now marked for review. Check the Sent folder before trying again."
    });
  } catch (error) {
    res.status(error.status || 400).json({
      success: false,
      message: error.message || "Unable to recover the interrupted email attempt."
    });
  }
});

router.post("/:id/send", auth, async (req, res) => {
  try {
    const quote = await loadQuote(req);
    if (quote.expiryDate && quote.expiryDate < indiaDayStart(new Date())) {
      throw fail(409, "This quotation has expired. Create a new revision before sending it.");
    }
    const method = SHARE_METHODS.includes(req.body?.method) ? req.body.method : "Other";
    const recipient = String(req.body?.recipient || quote.customerSnapshot.email || "").trim().slice(0, 180);
    const now = new Date();
    const updated = await transitionQuote(
      req, ["Draft"], "Sent", "Marked as sent by the business user.",
      { sentAt: now },
      { sharingHistory: {
        method, recipient, recordedAt: now, recordedBy: owner(req), result: "recorded",
        note: "Sharing was recorded by the business user; external delivery is not verified by this action."
      } }
    );
    res.json({ success: true, quotation: updated });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || "Unable to update quotation status." });
  }
});

router.post("/:id/accept", auth, async (req, res) => {
  try {
    await loadQuote(req);
    const updated = await transitionQuote(
      req, ["Sent", "Viewed"], "Accepted", "Acceptance recorded internally.",
      {
        acceptedAt: new Date(),
        acceptedBy: owner(req),
        acceptanceMethod: String(req.body?.method || "Recorded internally").trim().slice(0, 80)
      }
    );
    res.json({ success: true, quotation: updated });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || "Unable to record acceptance." });
  }
});

router.post("/:id/reject", auth, async (req, res) => {
  try {
    await loadQuote(req);
    const reason = String(req.body?.reason || "").trim().slice(0, 1000);
    if (!reason) throw fail(400, "Add the customer's reason for rejecting this quotation.");
    const updated = await transitionQuote(
      req, ["Sent", "Viewed"], "Rejected", reason,
      { rejectedAt: new Date(), rejectionReason: reason }
    );
    res.json({ success: true, quotation: updated });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || "Unable to record rejection." });
  }
});

router.post("/:id/cancel", auth, async (req, res) => {
  try {
    await loadQuote(req);
    const reason = String(req.body?.reason || "").trim().slice(0, 1000);
    if (!reason) throw fail(400, "Add a reason before cancelling this quotation.");
    const cancellable = STATUSES.filter(status => !["Converted", "Cancelled"].includes(status));
    const updated = await transitionQuote(
      req, cancellable, "Cancelled", reason,
      { cancelledAt: new Date(), cancellationReason: reason }
    );
    res.json({ success: true, quotation: updated });
  } catch (error) {
    res.status(error.status || 500).json({ success: false, message: error.message || "Unable to cancel quotation." });
  }
});

module.exports = router;