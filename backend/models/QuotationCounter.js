const mongoose = require("mongoose");

const quotationCounterSchema = new mongoose.Schema({
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  prefix: { type: String, trim: true, default: "QT-", maxlength: 20 },
  suffix: { type: String, trim: true, default: "", maxlength: 20 },
  padding: { type: Number, min: 3, max: 10, default: 5 },
  nextNumber: { type: Number, min: 0, default: 0 },
  defaultValidityDays: { type: Number, min: 1, max: 365, default: 15 },
  defaultTaxPercentage: { type: Number, min: 0, max: 100, default: 5 },
  defaultPaymentTerms: { type: String, enum: ["30", "60", "90", "Advance"], default: "30" },
  defaultTerms: { type: [{ type: String, trim: true, maxlength: 1000 }], default: [] },
  defaultCustomerNotes: { type: String, trim: true, default: "", maxlength: 5000 },
  defaultShowSignature: { type: Boolean, default: false },
  defaultSignatureLabel: { type: String, trim: true, default: "Authorized Signatory", maxlength: 80 },
  defaultRequireEmailVerification: { type: Boolean, default: false },
  defaultDocumentTemplate: { type: String, trim: true, default: "modern-business", maxlength: 80 },
  defaultPageSize: { type: String, enum: ["A4", "A5"], default: "A4" },
  defaultOrientation: { type: String, enum: ["portrait", "landscape"], default: "portrait" }
}, { timestamps: true });

quotationCounterSchema.index({ createdBy: 1 }, { unique: true, name: "unique_quotation_counter_per_business" });

module.exports = mongoose.model("QuotationCounter", quotationCounterSchema);