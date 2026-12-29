const mongoose = require("mongoose");

const bulkPaymentAllocationSchema = new mongoose.Schema({
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "Order2", required: true },
  paymentId: { type: mongoose.Schema.Types.ObjectId, required: true },
  appliedAmount: { type: Number, required: true, min: 0.01 },
  paymentSnapshot: { type: mongoose.Schema.Types.Mixed, default: null }
}, { _id: false });

const recoveryFailureSchema = new mongoose.Schema({
  step: { type: String, required: true, trim: true, maxlength: 100 },
  entityType: { type: String, default: "", trim: true, maxlength: 50 },
  entityId: { type: String, default: "", trim: true, maxlength: 100 },
  message: { type: String, required: true, trim: true, maxlength: 1000 }
}, { _id: false });

const financialRecoveryIssueSchema = new mongoose.Schema({
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  operation: {
    type: String,
    enum: ["credit-note-create", "credit-note-edit", "credit-note-cancel", "bulk-payment", "customer-summary-sync", "customer-wallet-application", "stock-movement"],
    required: true,
    index: true
  },
  requestId: { type: String, trim: true, default: undefined, maxlength: 100 },
  status: { type: String, enum: ["Open", "Resolved"], default: "Open", index: true },
  summary: { type: String, required: true, trim: true, maxlength: 500 },
  originalError: { type: String, default: "", trim: true, maxlength: 1000 },
  invoiceIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Order2" }],
  paymentReference: { type: String, default: "", trim: true, maxlength: 100 },
  paymentLogId: { type: mongoose.Schema.Types.ObjectId, ref: "PaymentLog2", default: null },
  paymentReferenceId: { type: mongoose.Schema.Types.ObjectId, ref: "PaymentReference", default: null },
  paymentAllocations: { type: [bulkPaymentAllocationSchema], default: [] },
  creditNoteId: { type: mongoose.Schema.Types.ObjectId, ref: "CreditNote", default: null },
  clientIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Client" }],
  productIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
  recoveryFailures: { type: [recoveryFailureSchema], default: [] },
  resolutionNote: { type: String, default: "", trim: true, maxlength: 1000 },
  resolvedAt: { type: Date, default: null },
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
}, { timestamps: true });

financialRecoveryIssueSchema.index({ createdBy: 1, status: 1, createdAt: -1 });
financialRecoveryIssueSchema.index(
  { createdBy: 1, operation: 1, requestId: 1 },
  { partialFilterExpression: { requestId: { $type: "string" } } }
);

module.exports = mongoose.model("FinancialRecoveryIssue", financialRecoveryIssueSchema);
