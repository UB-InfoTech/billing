const express = require("express");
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

const router = express.Router();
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
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw fail(400, "Enter a valid " + label + ".");
  return date;
}

function utcDayStart(value = new Date()) {
  const date = new Date(value);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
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
    legalName: profile.legalName || "",
    gstin: profile.gstin || "",
    address: [profile.companyAddress, profile.addressLine2, profile.city, profile.state, profile.pinCode]
      .filter(Boolean).join(", "),
    city: profile.city || "",
    state: profile.state || "",
    stateCode: profile.stateCode === undefined || profile.stateCode === null ? "" : String(profile.stateCode),
    phone: profile.phoneNumber1 || "",
    email: profile.emailAddress || "",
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
    clientId,
    customerSnapshot,
    businessSnapshot: businessSnapshot(profile),
    items: financials.items,
    ...financials,
    amountInWords: numberToWords(financials.grandTotal),
    currency: "INR",
    internalNotes: String(input.internalNotes || "").trim(),
    customerNotes: String(input.customerNotes || "").trim(),
    termsAndConditions: terms,
    documentTemplate: String(input.documentTemplate || "business").trim(),
    pageSize: ["A4", "A5"].includes(input.pageSize) ? input.pageSize : "A4",
    orientation: ["portrait", "landscape"].includes(input.orientation) ? input.orientation : "portrait",
    customFields: cleanCustomFields(input.customFields)
  };
}

async function getSettings(createdBy) {
  try {
    return await QuotationCounter.findOneAndUpdate(
      { createdBy },
      { $setOnInsert: {
        prefix: "QT-", suffix: "", padding: 5, nextNumber: 0,
        defaultValidityDays: 15, defaultTaxPercentage: 5, defaultTerms: []
      } },
      { new: true, upsert: true, setDefaultsOnInsert: false }
    );
  } catch (error) {
    // Two first-time requests can race to create the tenant's counter. The
    // unique index elects one winner; the other request reads that counter.
    if (error?.code === 11000) {
      const existing = await QuotationCounter.findOne({ createdBy });
      if (existing) return existing;
    }
    throw error;
  }
}

async function reserveQuoteNumber(createdBy) {
  await getSettings(createdBy);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const counter = await QuotationCounter.findOneAndUpdate(
      { createdBy },
      { $inc: { nextNumber: 1 } },
      { new: true }
    );
    if (!counter) throw fail(409, "Quotation numbering is not available. Try again.");
    const number = String(counter.prefix || "QT-") +
      String(counter.nextNumber).padStart(Math.max(3, Math.min(10, Number(counter.padding) || 5)), "0") +
      String(counter.suffix || "");
    if (!(await Quotation.exists({ createdBy, quoteNumber: number }))) return number;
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

async function expireDueQuotations(createdBy) {
  const now = new Date();
  const todayStart = utcDayStart(now);
  const due = await Quotation.find({
    createdBy,
    status: { $in: ["Sent", "Viewed"] },
    expiryDate: { $lt: todayStart }
  }).select("_id").lean();
  if (!due.length) return;
  await Quotation.updateMany(
    { _id: { $in: due.map(item => item._id) }, createdBy, status: { $in: ["Sent", "Viewed"] } },
    { $set: { status: "Expired" }, $push: { statusHistory: { status: "Expired", timestamp: now, actor: null, note: "Expired automatically after the validity date." } } }
  );
}

async function loadQuote(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw fail(400, "Invalid quotation.");
  const now = new Date();
  await Quotation.updateOne(
    {
      _id: req.params.id,
      createdBy: owner(req),
      status: { $in: ["Sent", "Viewed"] },
      expiryDate: { $lt: utcDayStart(now) }
    },
    {
      $set: { status: "Expired" },
      $push: { statusHistory: {
        status: "Expired", timestamp: now, actor: null,
        note: "Expired automatically after the validity date."
      } }
    }
  );
  const quote = await Quotation.findOne({ _id: req.params.id, createdBy: owner(req) });
  if (!quote) throw fail(404, "Quotation not found.");
  return quote;
}

async function transitionQuote(req, fromStatuses, status, note, extraSet = {}, extraPush = {}) {
  const now = new Date();
  const updated = await Quotation.findOneAndUpdate(
    { _id: req.params.id, createdBy: owner(req), status: { $in: fromStatuses } },
    {
      $set: { ...extraSet, status },
      $push: {
        ...extraPush,
        statusHistory: {
          status, timestamp: now, actor: owner(req), note: String(note || "").slice(0, 500)
        }
      }
    },
    { new: true, runValidators: true }
  );
  if (!updated) {
    throw fail(409, "This quotation has changed since you opened it. Refresh the page and try again.");
  }
  return updated;
}

router.get("/summary", auth, async (req, res) => {
  try {
    await expireDueQuotations(owner(req));
    const now = new Date();
    const todayStart = utcDayStart(now);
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
    summary.approachingExpiry = await Quotation.countDocuments({
      createdBy: owner(req), isCurrentRevision: true,
      status: { $in: ["Sent", "Viewed"] },
      expiryDate: { $gte: todayStart, $lte: nextWeek }
    });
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
      defaultTerms: settings.defaultTerms || []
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
    if (input.defaultTerms !== undefined) {
      if (!Array.isArray(input.defaultTerms)) throw fail(400, "Default terms must be a list.");
      current.defaultTerms = input.defaultTerms.slice(0, 50)
        .map(value => String(value || "").trim().slice(0, 1000)).filter(Boolean);
    }
    await current.save();
    res.json({
      prefix: current.prefix, suffix: current.suffix, padding: current.padding,
      defaultValidityDays: current.defaultValidityDays,
      defaultTaxPercentage: current.defaultTaxPercentage,
      defaultTerms: current.defaultTerms || []
    });
  } catch (error) {
    res.status(error.status || 400).json({ message: error.message || "Unable to save quotation settings." });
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
    res.json(quote.toObject());
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "Unable to load this quotation." });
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
    await loadQuote(req);
    const settings = await getSettings(owner(req));
    const payload = await buildQuotationPayload(req.body, owner(req), settings);
    const updated = await Quotation.findOneAndUpdate(
      { _id: req.params.id, createdBy: owner(req), status: "Draft" },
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
      _id: req.params.id, createdBy: owner(req), status: "Draft"
    });
    if (!result.deletedCount) throw fail(409, "Only a draft quotation can be deleted. Refresh the page and try again.");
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

router.post("/:id/send", auth, async (req, res) => {
  try {
    const quote = await loadQuote(req);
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
    res.status(error.status || 400).json({ success: false, message: error.message || "Unable to update quotation status." });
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
    res.status(error.status || 400).json({ success: false, message: error.message || "Unable to record acceptance." });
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
    res.status(error.status || 400).json({ success: false, message: error.message || "Unable to record rejection." });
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
    res.status(error.status || 400).json({ success: false, message: error.message || "Unable to cancel quotation." });
  }
});

module.exports = router;