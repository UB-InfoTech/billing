const mongoose = require("mongoose");

const customerWalletMutationSchema = new mongoose.Schema({
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  clientId: { type: mongoose.Schema.Types.ObjectId, ref: "Client", required: true },
  operationId: { type: String, required: true, trim: true, maxlength: 64 },
  requestId: { type: String, required: true, trim: true, maxlength: 100 },
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "Order2", required: true },
  creditNoteId: { type: mongoose.Schema.Types.ObjectId, ref: "CreditNote", default: null },
  action: { type: String, enum: ["apply", "reverse", "compensate"], required: true },
  status: { type: String, enum: ["applied", "compensated"], default: "applied", index: true },
  amount: { type: Number, required: true, min: 0.01 },
  walletDelta: { type: Number, required: true },
  appliedDelta: { type: Number, required: true },
  balanceBefore: { type: Number, min: 0, default: null },
  balanceAfter: { type: Number, min: 0, default: null },
  reason: { type: String, trim: true, maxlength: 160, default: "" },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  compensatesOperationId: { type: String, trim: true, maxlength: 64, default: "" },
  effectiveAt: { type: Date, required: true, default: Date.now }
}, { timestamps: true });

customerWalletMutationSchema.index(
  { createdBy: 1, operationId: 1 },
  { unique: true, name: "unique_customer_wallet_ledger_operation_per_business" }
);
customerWalletMutationSchema.index(
  { createdBy: 1, compensatesOperationId: 1 },
  {
    unique: true,
    name: "unique_customer_wallet_ledger_compensation_per_operation",
    partialFilterExpression: { compensatesOperationId: { $type: "string", $gt: "" } }
  }
);
customerWalletMutationSchema.index(
  { createdBy: 1, clientId: 1, effectiveAt: -1, _id: -1 },
  { name: "customer_wallet_ledger_timeline" }
);
customerWalletMutationSchema.index(
  { createdBy: 1, clientId: 1, requestId: 1, createdAt: -1 },
  { name: "customer_wallet_ledger_request_history" }
);

module.exports = mongoose.model("CustomerWalletMutation", customerWalletMutationSchema);
