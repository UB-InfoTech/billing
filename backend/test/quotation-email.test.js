const test = require("node:test");
const assert = require("node:assert/strict");
const Quotation = require("../models/Quotation");
const {
  buildQuotationEmail,
  escapeHtml,
  safeHeader
} = require("../utils/quotationEmail");

function sampleQuotation(overrides = {}) {
  return {
    quoteNumber: "QT-00042",
    quoteDate: "2027-01-02T00:00:00.000Z",
    expiryDate: "2027-01-16T00:00:00.000Z",
    subject: "Supply proposal",
    currency: "INR",
    customerSnapshot: {
      displayName: "Customer & Sons",
      email: "buyer@example.test"
    },
    businessSnapshot: {
      companyName: "Example Supplier",
      address: "Surat, Gujarat",
      phone: "9876543210",
      email: "sales@example.test",
      gstin: "24ABCDE1234F1Z5"
    },
    items: [
      {
        name: "Fabric <Premium>",
        description: "Blue & white",
        quantity: 2,
        qtyUnit: "MTR",
        unitPrice: 100,
        amount: 200
      }
    ],
    subTotal: 200,
    discountAmount: 10,
    taxableValue: 190,
    taxPercentage: 18,
    taxAmount: 34.2,
    cgstAmount: 17.1,
    sgstAmount: 17.1,
    igstAmount: 0,
    isInterStateSupply: false,
    shippingCharges: 10,
    otherCharges: 5,
    roundOff: 0.8,
    grandTotal: 240,
    amountInWords: "Two Hundred Forty Rupees Only",
    customerNotes: "Deliver after <inspection> & confirmation.",
    termsAndConditions: ["Payment within 30 days", "No return after approval"],
    ...overrides
  };
}

test("quotation email contains the item lines and reconciled GST and charge breakdown", () => {
  const email = buildQuotationEmail(sampleQuotation(), "Please review the attached details.");

  assert.match(email.subject, /QT-00042/);
  assert.match(email.text, /2 MTR × ₹100.00 = ₹200.00/);
  assert.match(email.text, /Subtotal: ₹200.00/);
  assert.match(email.text, /Discount: − ₹10.00/);
  assert.match(email.text, /Taxable value: ₹190.00/);
  assert.ok(email.text.includes("CGST (9%): ₹17.10"));
  assert.ok(email.text.includes("SGST (9%): ₹17.10"));
  assert.match(email.text, /Shipping charges: ₹10.00/);
  assert.match(email.text, /Other charges: ₹5.00/);
  assert.match(email.text, /Quotation total: ₹240.00/);
  assert.match(email.html, /Quotation total/);
  assert.match(email.html, /Valid until/);
  assert.match(email.html, /Please review the attached details./);
});

test("quotation reminder email has a distinct subject and clear follow-up wording", () => {
  const email = buildQuotationEmail(
    sampleQuotation(),
    "Just checking whether you had a chance to review this proposal.",
    "https://billing.example.test/quotation/" + "R".repeat(43),
    { pdfAttached: true, reminder: true }
  );
  assert.match(email.subject, /^Reminder: Quotation QT-00042 from Example Supplier$/);
  assert.match(email.html, /Quotation reminder/);
  assert.match(email.html, /friendly reminder to review the quotation/i);
  assert.match(email.text, /friendly reminder to review the quotation/i);
  assert.match(email.html, /PDF copy of the saved quotation design is attached/);
  assert.match(email.text, /Review and respond securely:/);
  assert.match(email.text, /Just checking whether you had a chance to review this proposal/);
});

test("quotation email includes the saved business bank details in HTML and plain text",()=>{
  const email=buildQuotationEmail(sampleQuotation({
    businessSnapshot:{
      companyName:"Example Supplier",
      bankName:"HDFC & Partners",
      accountNo:"123456789012",
      branchName:"Ring Road, Surat",
      ifsc:"HDFC0000123"
    }
  }));
  assert.match(email.text,/Bank: HDFC & Partners/);
  assert.match(email.text,/Account no\.: 123456789012/);
  assert.match(email.text,/Branch: Ring Road, Surat/);
  assert.match(email.text,/IFSC: HDFC0000123/);
  assert.match(email.html,/HDFC &amp; Partners/);
  assert.match(email.html,/123456789012/);
  assert.match(email.html,/HDFC0000123/);
});

test("inter-state email presents IGST only, not CGST and SGST", () => {
  const email = buildQuotationEmail(sampleQuotation({
    isInterStateSupply: true,
    cgstAmount: 0,
    sgstAmount: 0,
    igstAmount: 34.2
  }));

  assert.ok(email.text.includes("IGST (18%): ₹34.20"));
  assert.doesNotMatch(email.text, /CGST/);
  assert.doesNotMatch(email.text, /SGST/);
});

test("customer, supplier, item, notes and message content is HTML escaped", () => {
  const email = buildQuotationEmail(sampleQuotation({
    subject: "<img src=x onerror=alert(1)>",
    customerSnapshot: { displayName: "<script>alert('buyer')</script>" },
    businessSnapshot: { companyName: "<b>Business</b>" },
    items: [{ name: "<svg onload=alert(1)>", description: "A & B", quantity: 1, unitPrice: 10, amount: 10 }],
    customerNotes: "<iframe src='bad'></iframe>"
  }), "<script>do not run</script>");

  assert.doesNotMatch(email.html, /<script|<iframe|<svg|<img src=x/i);
  assert.match(email.html, /&lt;script&gt;/);
  assert.match(email.html, /&lt;svg/);
  assert.match(email.html, /&lt;iframe/);
  assert.match(email.html, /&lt;img/);
  assert.match(email.html, /&amp;/);
});

test("email subject removes header newlines and limits the length", () => {
  assert.equal(safeHeader("Quotation\r\nBcc: attacker@example.test"), "Quotation Bcc: attacker@example.test");
  assert.ok(safeHeader("A".repeat(500), 80).length <= 80);
  const email = buildQuotationEmail(sampleQuotation({
    quoteNumber: "QT-00042\r\nBcc: attacker@example.test"
  }));
  assert.doesNotMatch(email.subject, /\r|\n/);
  assert.match(email.subject, /QT-00042 Bcc:/);
});

test("quotation email includes a secure response link only when a valid URL is supplied", () => {
  const url = "https://billing.example.test/quotation/" + "A".repeat(43);
  const email = buildQuotationEmail(sampleQuotation(), "", url);
  assert.match(email.html, /Review and respond to quotation/);
  assert.match(email.html, /https:\/\/billing\.example\.test\/quotation\//);
  assert.match(email.text, /Review and respond securely:/);
  assert.ok(email.text.includes(url));

  const unsafe = buildQuotationEmail(sampleQuotation(), "", "javascript:alert(1)");
  assert.doesNotMatch(unsafe.html, /Review and respond to quotation/);
  assert.doesNotMatch(unsafe.text, /javascript:/);
});

test("quotation schema tracks actual email delivery and hides its internal send lock", () => {
  const status = Quotation.schema.path("emailDeliveryStatus");
  const token = Quotation.schema.path("emailSendingToken");
  const sharingResult = Quotation.schema.path("sharingHistory").schema.path("result");

  assert.deepEqual(status.enumValues, ["Not sent", "Sending", "Sent", "Failed", "Needs review"]);
  assert.equal(status.defaultValue, "Not sent");
  assert.equal(token.options.select, false);
  assert.deepEqual(sharingResult.enumValues, ["recorded", "sent", "failed"]);
});

test("HTML escaping handles all dangerous attribute and text delimiters", () => {
  assert.equal(escapeHtml(`<&>"'`), "&lt;&amp;&gt;&quot;&#39;");
});
