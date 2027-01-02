import test from "node:test";
import assert from "node:assert/strict";
import {
  buildQuotationWhatsAppShareUrl,
  getInternationalWhatsAppNumber
} from "./quotationWhatsAppShare.js";

const quotation = {
  quoteNumber: "QT-00042",
  currency: "INR",
  grandTotal: 1234.5,
  customerSnapshot: {
    displayName: "Customer & Sons",
    phone: "+91 98765 43210"
  },
  businessSnapshot: {
    companyName: "Example Supplies"
  }
};

test("WhatsApp share targets an explicitly stored international number", () => {
  const url = buildQuotationWhatsAppShareUrl({
    quotation,
    publicUrl: "https://billing.example.test/quotation/" + "A".repeat(43)
  });
  const parsed = new URL(url);
  assert.equal(parsed.origin, "https://wa.me");
  assert.equal(parsed.pathname, "/919876543210");
  const message = parsed.searchParams.get("text");
  assert.ok(message.includes("Customer & Sons"));
  assert.ok(message.includes("QT-00042"));
  assert.ok(message.includes("Example Supplies"));
  assert.ok(message.includes("₹1,234.50"));
  assert.ok(message.includes("https://billing.example.test/quotation/" + "A".repeat(43)));
});

test("WhatsApp share uses the contact chooser when the number has no explicit country code", () => {
  const url = buildQuotationWhatsAppShareUrl({
    quotation: {
      ...quotation,
      customerSnapshot: { ...quotation.customerSnapshot, phone: "9876543210" }
    },
    publicUrl: "https://billing.example.test/quotation/" + "B".repeat(43)
  });
  assert.equal(new URL(url).pathname, "/");
});

test("WhatsApp share rejects missing or unsafe quotation links", () => {
  assert.equal(buildQuotationWhatsAppShareUrl({ quotation, publicUrl: "" }), "");
  assert.equal(buildQuotationWhatsAppShareUrl({ quotation, publicUrl: "javascript:alert(1)" }), "");
  assert.equal(buildQuotationWhatsAppShareUrl({ quotation: null, publicUrl: "https://billing.example.test" }), "");
  assert.equal(buildQuotationWhatsAppShareUrl({ quotation: { ...quotation, quoteNumber: "" }, publicUrl: "https://billing.example.test" }), "");
});

test("phone normalisation requires an explicit country prefix and validates E.164 length", () => {
  assert.equal(getInternationalWhatsAppNumber("+91 (98765) 43210"), "919876543210");
  assert.equal(getInternationalWhatsAppNumber("0091 98765 43210"), "919876543210");
  assert.equal(getInternationalWhatsAppNumber("9876543210"), "");
  assert.equal(getInternationalWhatsAppNumber("+1 23"), "");
  assert.equal(getInternationalWhatsAppNumber("+1234567890123456"), "");
});
