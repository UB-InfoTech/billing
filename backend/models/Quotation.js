const mongoose = require("mongoose");

const STATUSES = ["Draft", "Sent", "Viewed", "Accepted", "Rejected", "Expired", "Cancelled", "Converted"];

const customerSnapshotSchema = new mongoose.Schema({
  displayName: { type: String, required: true, trim: true, maxlength: 180 },
  contactName: { type: String, trim: true, default: "", maxlength: 120 },
  companyName: { type: String, trim: true, default: "", maxlength: 180 },
  email: { type: String, trim: true, lowercase: true, default: "", maxlength: 254 },
  phone: { type: String, trim: true, default: "", maxlength: 40 },
  gstNumber: { type: String, trim: true, uppercase: true, default: "", maxlength: 20 },
  billingAddress: { type: String, trim: true, default: "", maxlength: 1000 },
  shippingAddress: { type: String, trim: true, default: "", maxlength: 1000 },
  state: { type: String, trim: true, default: "", maxlength: 100 },
  city: { type: String, trim: true, default: "", maxlength: 100 },
  pinCode: { type: String, trim: true, default: "", maxlength: 20 },
  stateCode: { type: String, trim: true, default: "", maxlength: 5 }
}, { _id: false });

const businessSnapshotSchema = new mongoose.Schema({
  companyName: { type: String, trim: true, default: "" },
  contactPerson: { type: String, trim: true, default: "", maxlength: 120 },
  legalName: { type: String, trim: true, default: "" },
  gstin: { type: String, trim: true, default: "" },
  address: { type: String, trim: true, default: "" },
  city: { type: String, trim: true, default: "" },
  state: { type: String, trim: true, default: "" },
  stateCode: { type: String, trim: true, default: "" },
  country: { type: String, trim: true, default: "", maxlength: 100 },
  pinCode: { type: String, trim: true, default: "", maxlength: 20 },
  website: { type: String, trim: true, default: "", maxlength: 200 },
  pan: { type: String, trim: true, uppercase: true, default: "", maxlength: 20 },
  phone: { type: String, trim: true, default: "" },
  email: { type: String, trim: true, default: "" },
  bankName: { type: String, trim: true, default: "", maxlength: 120 },
  accountNo: { type: String, trim: true, default: "", maxlength: 80 },
  branchName: { type: String, trim: true, default: "", maxlength: 120 },
  ifsc: { type: String, trim: true, uppercase: true, default: "", maxlength: 20 },
  logoUrl: { type: String, trim: true, default: "" }
}, { _id: false });

const itemSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
  sku: { type: String, trim: true, default: "", maxlength: 80 },
  name: { type: String, required: true, trim: true, maxlength: 240 },
  description: { type: String, trim: true, default: "", maxlength: 2000 },
  hsnSac: { type: String, trim: true, default: "", maxlength: 30 },
  qtyUnit: { type: String, trim: true, default: "PCS", maxlength: 20 },
  quantity: { type: Number, required: true, min: 0 },
  cut: { type: Number, min: 0, default: 0 },
  MTR: { type: Number, min: 0, default: 0 },
  shortPcs: { type: Number, min: 0, default: 0 },
  unitPrice: { type: Number, required: true, min: 0 },
  amount: { type: Number, min: 0, default: 0 },
  discountAmount: { type: Number, min: 0, default: 0 },
  taxableAmount: { type: Number, min: 0, default: 0 },
  customFields: { type: Map, of: mongoose.Schema.Types.Mixed, default: {} }
}, { _id: true });

const statusHistorySchema = new mongoose.Schema({
  status: { type: String, enum: STATUSES, required: true },
  timestamp: { type: Date, required: true, default: Date.now },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  note: { type: String, trim: true, default: "", maxlength: 500 }
}, { _id: false });

const sharingHistorySchema = new mongoose.Schema({
  method: { type: String, enum: ["Email", "WhatsApp", "Link", "In person", "Other"], required: true },
  recipient: { type: String, trim: true, default: "", maxlength: 254 },
  recordedAt: { type: Date, required: true, default: Date.now },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  result: { type: String, enum: ["recorded", "sent", "failed"], default: "recorded" },
  note: { type: String, trim: true, default: "", maxlength: 500 }
}, { _id: false });

const revisionRequestSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  note: { type: String, required: true, trim: true, maxlength: 1000 },
  requestedAt: { type: Date, required: true, default: Date.now }
}, { _id: false });

const emailReminderSchema = new mongoose.Schema({
  dueAt: { type: Date, required: true },
  recipient: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  message: { type: String, trim: true, default: "", maxlength: 2000 },
  status: {
    type: String,
    enum: ["Pending", "Sending", "Sent", "Failed", "Needs review", "Cancelled"],
    default: "Pending"
  },
  createdAt: { type: Date, required: true, default: Date.now },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  startedAt: { type: Date, default: null },
  sentAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  cancelledReason: { type: String, trim: true, default: "", maxlength: 300 },
  attempts: { type: Number, min: 0, max: 100, default: 0 },
  attemptToken: { type: String, default: "", select: false, maxlength: 80 },
  lastError: { type: String, trim: true, default: "", maxlength: 500 },
  messageId: { type: String, trim: true, default: "", maxlength: 240 }
}, { _id: false });

const quotationSchema = new mongoose.Schema({
  quoteNumber: { type: String, required: true, trim: true, maxlength: 60 },
  quoteDate: { type: Date, required: true, default: Date.now },
  expiryDate: { type: Date, default: null },
  validityDays: { type: Number, min: 1, max: 365, default: 15 },
  subject: { type: String, trim: true, default: "", maxlength: 180 },
  referenceNumber: { type: String, trim: true, default: "", maxlength: 100 },
  referenceDate: { type: Date, default: null },
  projectReference: { type: String, trim: true, default: "", maxlength: 160 },
  enquiryReference: { type: String, trim: true, default: "", maxlength: 160 },
  paymentTerms: { type: String, enum: ["30", "60", "90", "Advance"], default: "30" },
  clientId: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
  customerSnapshot: { type: customerSnapshotSchema, required: true },
  businessSnapshot: { type: businessSnapshotSchema, default: () => ({}) },
  items: { type: [itemSchema], default: [] },
  taxPercentage: { type: Number, min: 0, max: 100, default: 5 },
  discountRate: { type: Number, min: 0, max: 100, default: 0 },
  subTotal: { type: Number, min: 0, default: 0 },
  discountAmount: { type: Number, min: 0, default: 0 },
  taxableValue: { type: Number, min: 0, default: 0 },
  taxAmount: { type: Number, min: 0, default: 0 },
  cgstAmount: { type: Number, min: 0, default: 0 },
  sgstAmount: { type: Number, min: 0, default: 0 },
  igstAmount: { type: Number, min: 0, default: 0 },
  isInterStateSupply: { type: Boolean, default: false },
  shippingCharges: { type: Number, min: 0, default: 0 },
  otherCharges: { type: Number, min: 0, default: 0 },
  roundOff: { type: Number, default: 0 },
  grandTotal: { type: Number, min: 0, default: 0 },
  amountInWords: { type: String, trim: true, default: "", maxlength: 300 },
  currency: { type: String, trim: true, default: "INR", maxlength: 3 },
  status: { type: String, enum: STATUSES, default: "Draft", index: true },
  statusHistory: { type: [statusHistorySchema], default: [] },
  sharingHistory: { type: [sharingHistorySchema], default: [] },
  emailDeliveryStatus: { type: String, enum: ["Not sent", "Sending", "Sent", "Failed", "Needs review"], default: "Not sent" },
  emailSendingToken: { type: String, default: "", select: false, maxlength: 80 },
  emailSendingAt: { type: Date, default: null },
  emailSentAt: { type: Date, default: null },
  emailMessageId: { type: String, trim: true, default: "", maxlength: 240 },
  emailDeliveryError: { type: String, trim: true, default: "", maxlength: 400 },
  publicAccessTokenHash: { type: String, default: undefined, select: false, maxlength: 64 },
  publicAccessTokenIssuedAt: { type: Date, default: null },
  publicAccessTokenExpiresAt: { type: Date, default: null },
  publicAccessTokenRevokedAt: { type: Date, default: null },
  publicViewedAt: { type: Date, default: null },
  publicViewCount: { type: Number, min: 0, default: 0 },
  publicResponseAt: { type: Date, default: null },
  publicResponseName: { type: String, trim: true, default: "", maxlength: 120 },
  publicResponseNote: { type: String, trim: true, default: "", maxlength: 1000 },
  revisionRequests: { type: [revisionRequestSchema], default: [] },
  sentAt: { type: Date, default: null },
  acceptedAt: { type: Date, default: null },
  acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  acceptanceMethod: { type: String, trim: true, default: "", maxlength: 80 },
  rejectedAt: { type: Date, default: null },
  rejectionReason: { type: String, trim: true, default: "", maxlength: 1000 },
  cancelledAt: { type: Date, default: null },
  cancellationReason: { type: String, trim: true, default: "", maxlength: 1000 },
  internalNotes: { type: String, trim: true, default: "", maxlength: 5000 },
  customerNotes: { type: String, trim: true, default: "", maxlength: 5000 },
  showSignature: { type: Boolean, default: false },
  signatureLabel: { type: String, trim: true, default: "Authorized Signatory", maxlength: 80 },
  requireEmailVerification: { type: Boolean, default: false },
  emailReminder: { type: emailReminderSchema, default: null },
  publicResponseOtpChallengeHash: { type: String, default: "", select: false, maxlength: 64 },
  publicResponseOtpHash: { type: String, default: "", select: false, maxlength: 64 },
  publicResponseOtpExpiresAt: { type: Date, default: null, select: false },
  publicResponseOtpAttempts: { type: Number, min: 0, max: 5, default: 0, select: false },
  publicResponseOtpLastSentAt: { type: Date, default: null, select: false },
  publicResponseOtpVerifiedAt: { type: Date, default: null, select: false },
  termsAndConditions: { type: [{ type: String, trim: true, maxlength: 1000 }], default: [] },
  documentTemplate: { type: String, trim: true, default: "modern-business", maxlength: 80 },
  pageSize: { type: String, enum: ["A4", "A5"], default: "A4" },
  orientation: { type: String, enum: ["portrait", "landscape"], default: "portrait" },
  documentDesign: { type: mongoose.Schema.Types.Mixed, default: null },
  customFields: { type: Map, of: mongoose.Schema.Types.Mixed, default: {} },
  revisionNumber: { type: Number, min: 0, default: 0 },
  revisionReason: { type: String, trim: true, default: "", maxlength: 1000 },
  revisionOf: { type: mongoose.Schema.Types.ObjectId, ref: "Quotation", default: null },
  rootQuotationId: { type: mongoose.Schema.Types.ObjectId, ref: "Quotation", default: null },
  supersededBy: { type: mongoose.Schema.Types.ObjectId, ref: "Quotation", default: null },
  isCurrentRevision: { type: Boolean, default: true, index: true },
  convertedOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order2", default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true }
}, { timestamps: true });

quotationSchema.index({ createdBy: 1, quoteNumber: 1 }, { unique: true, name: "unique_quotation_number_per_business" });
quotationSchema.index({ createdBy: 1, status: 1, quoteDate: -1 });
quotationSchema.index({ createdBy: 1, clientId: 1, quoteDate: -1 });
quotationSchema.index(
  { createdBy: 1, clientId: 1, updatedAt: -1, createdAt: -1 },
  { name: "quotation_customer_activity_lookup" }
);
quotationSchema.index({ createdBy: 1, isCurrentRevision: 1, quoteDate: -1 });
quotationSchema.index(
  { createdBy: 1, isCurrentRevision: 1, status: 1, expiryDate: 1 },
  { name: "quotation_due_expiry_lookup" }
);
quotationSchema.index(
  { createdBy: 1, rootQuotationId: 1 },
  {
    unique: true,
    name: "one_current_quotation_revision_per_business",
    partialFilterExpression: {
      rootQuotationId: { $type: "objectId" },
      isCurrentRevision: true
    }
  }
);
quotationSchema.index({ createdBy: 1, "items.productId": 1, quoteDate: -1 });
quotationSchema.index({ "emailReminder.status": 1, "emailReminder.dueAt": 1, isCurrentRevision: 1, status: 1 }, { name: "quotation_email_reminder_queue" });
quotationSchema.index(
  { publicAccessTokenHash: 1 },
  {
    unique: true,
    name: "unique_quotation_public_access_token",
    partialFilterExpression: { publicAccessTokenHash: { $type: "string" } }
  }
);

quotationSchema.statics.STATUSES = STATUSES;

module.exports = mongoose.model("Quotation", quotationSchema);