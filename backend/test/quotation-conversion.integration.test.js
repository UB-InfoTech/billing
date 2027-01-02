const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");

process.env.JWT_SECRET ||= "quotation-conversion-integration-tests-only-secret";
const app = require("../server");
const Quotation = require("../models/Quotation");
const QuotationCounter = require("../models/QuotationCounter");
const Order = require("../models/Order2");
const Client = require("../models/Client");
const Product = require("../models/Product");
const Profile = require("../models/Profile");
const StockMovement = require("../models/StockMovement");
const ClientActivity = require("../models/ClientActivity");
const CalendarEvent = require("../models/Calendar");
const quotationReminderWorker = require("../utils/quotationReminderWorker");
const {createDefaultInvoiceDesign}=require("../utils/invoiceDesign");

const mongoUri = process.env.MONGO_URI;
const originalPublicAppUrl = process.env.PUBLIC_APP_URL;

function istDateString(value = new Date()) {
  const local = new Date(value.getTime() + 330 * 60 * 1000);
  return [
    local.getUTCFullYear(),
    String(local.getUTCMonth() + 1).padStart(2, "0"),
    String(local.getUTCDate()).padStart(2, "0")
  ].join("-");
}

function addCalendarDays(value, days) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0")
  ].join("-");
}

test("quotation revisions preserve history and accepted conversion creates one fully linked invoice", {
  skip: !mongoUri ? "Set MONGO_URI to run quotation conversion integration tests." : false
}, async () => {
  let server;
  let ownerId;
  let otherOwnerId;
  let clientId;
  let productId;
  let originalQuotationId;
  let revisionId;
  let invoiceId;
  let activeFollowUpId;
  let activeCalendarEventId;

  try {
    process.env.PUBLIC_APP_URL = "https://billing.example.test";
    await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10000 });
    await Promise.all([
      Quotation.init(),
      QuotationCounter.init(),
      Order.init(),
      Client.init(),
      Product.init(),
      Profile.init(),
      StockMovement.init(),
      ClientActivity.init(),
      CalendarEvent.init()
    ]);

    ownerId = new mongoose.Types.ObjectId();
    otherOwnerId = new mongoose.Types.ObjectId();
    const token = jwt.sign({ user: { id: String(ownerId) } }, process.env.JWT_SECRET);
    const otherToken = jwt.sign({ user: { id: String(otherOwnerId) } }, process.env.JWT_SECRET);

    const suffix = crypto.randomBytes(5).toString("hex").toUpperCase();
    const client = await Client.create({
      name: "Quotation Customer " + suffix,
      companyName: "Quotation Business " + suffix,
      phone: "9876543210",
      email: "quotation-" + suffix.toLowerCase() + "@example.test",
      state: "Gujarat",
      stateCode: "24",
      paymentTerms: "30",
      createdBy: ownerId
    });
    clientId = client._id;

    const product = await Product.create({
      productName: "Tracked product " + suffix,
      productCode: "QT-" + suffix,
      rate: 100,
      quantity: 20,
      stockUnit: "PCS",
      trackInventory: true,
      createdBy: ownerId
    });
    productId = product._id;

    await Profile.create({
      createdBy: String(ownerId),
      companyName: "Supplier " + suffix,
      contactPerson: "Accounts Manager",
      companyAddress:"15 Ring Road",
      addressLine2:"Unit 4",
      city:"Surat",
      district:"Surat",
      pinCode:395002,
      country:"India",
      website:"https://supplier.example.test",
      pan:"ABCDE1234F",
      bankName:"HDFC Bank",
      accountNo:"123456789012",
      branchName:"Ring Road, Surat",
      ifsc:"HDFC0000123",
      state: "Gujarat",
      stateCode: 24,
      billNoPrefix: "INV-QT-",
      billNoSequence: 0,
      billNoSuffix: ""
    });

    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const baseUrl = "http://127.0.0.1:" + server.address().port + "/api";

    async function request(path, options = {}) {
      const response = await fetch(baseUrl + path, {
        method: options.method || "GET",
        headers: {
          ...(options.anonymous ? {} : { "x-auth-token": options.token || token }),
          ...(options.body === undefined ? {} : { "content-type": "application/json" })
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
      });
      const body = await response.text();
      let payload = null;
      try { payload = body ? JSON.parse(body) : null; } catch { payload = body; }
      return { response, payload };
    }

    const initialSettings = await request("/quotations/settings");
    assert.equal(initialSettings.response.status, 200, JSON.stringify(initialSettings.payload));
    assert.equal(initialSettings.payload.prefix, "QT-");
    assert.equal(initialSettings.payload.defaultValidityDays, 15);
    assert.equal(initialSettings.payload.defaultPaymentTerms, "30");
    assert.equal(initialSettings.payload.defaultCustomerNotes, "");
    assert.equal(initialSettings.payload.defaultShowSignature, false);
    assert.equal(initialSettings.payload.defaultSignatureLabel, "Authorized Signatory");
    assert.equal(initialSettings.payload.defaultRequireEmailVerification, false);
    assert.equal(initialSettings.payload.defaultDocumentTemplate, "modern-business");
    assert.equal(initialSettings.payload.defaultPageSize, "A4");
    assert.equal(initialSettings.payload.defaultOrientation, "portrait");

    const configuredSettings = await request("/quotations/settings", {
      method: "PATCH",
      body: {
        prefix: "QTS-" + suffix + "-",
        suffix: "-27",
        padding: 6,
        defaultValidityDays: 30,
        defaultTaxPercentage: 12.5,
        defaultPaymentTerms: "60",
        defaultTerms: ["Payment due within 30 days.", "Delivery date to be confirmed."],
        defaultCustomerNotes: "Prices remain valid for the stated quotation period.",
        defaultShowSignature: true,
        defaultSignatureLabel: "Sales Director",
        defaultDocumentTemplate: "textile-wholesale",
        defaultPageSize: "A4",
        defaultOrientation: "landscape"
      }
    });
    assert.equal(configuredSettings.response.status, 200, JSON.stringify(configuredSettings.payload));
    assert.equal(configuredSettings.payload.prefix, "QTS-" + suffix + "-");
    assert.equal(configuredSettings.payload.suffix, "-27");
    assert.equal(configuredSettings.payload.padding, 6);
    assert.equal(configuredSettings.payload.defaultValidityDays, 30);
    assert.equal(configuredSettings.payload.defaultTaxPercentage, 12.5);
    assert.equal(configuredSettings.payload.defaultPaymentTerms, "60");
    assert.deepEqual(configuredSettings.payload.defaultTerms, [
      "Payment due within 30 days.",
      "Delivery date to be confirmed."
    ]);
    assert.equal(configuredSettings.payload.defaultCustomerNotes, "Prices remain valid for the stated quotation period.");
    assert.equal(configuredSettings.payload.defaultShowSignature, true);
    assert.equal(configuredSettings.payload.defaultSignatureLabel, "Sales Director");
    assert.equal(configuredSettings.payload.defaultRequireEmailVerification, false);
    assert.equal(configuredSettings.payload.defaultDocumentTemplate, "textile-wholesale");
    assert.equal(configuredSettings.payload.defaultPageSize, "A4");
    assert.equal(configuredSettings.payload.defaultOrientation, "landscape");

    const otherTenantSettings = await request("/quotations/settings", { token: otherToken });
    assert.equal(otherTenantSettings.response.status, 200, JSON.stringify(otherTenantSettings.payload));
    assert.equal(otherTenantSettings.payload.prefix, "QT-");
    assert.equal(otherTenantSettings.payload.defaultValidityDays, 15);
    assert.equal(otherTenantSettings.payload.defaultPaymentTerms, "30");
    assert.equal(otherTenantSettings.payload.defaultCustomerNotes, "");
    assert.equal(otherTenantSettings.payload.defaultShowSignature, false);
    assert.equal(otherTenantSettings.payload.defaultSignatureLabel, "Authorized Signatory");
    assert.equal(otherTenantSettings.payload.defaultRequireEmailVerification, false);
    assert.equal(otherTenantSettings.payload.defaultDocumentTemplate, "modern-business");
    assert.equal(otherTenantSettings.payload.defaultPageSize, "A4");
    assert.equal(otherTenantSettings.payload.defaultOrientation, "portrait");
    assert.notEqual(otherTenantSettings.payload.prefix, configuredSettings.payload.prefix);

    const invalidSettings = await request("/quotations/settings", {
      method: "PATCH",
      body: { padding: 2, defaultValidityDays: 500, defaultTaxPercentage: 120, defaultPaymentTerms: "weekly" }
    });
    assert.equal(invalidSettings.response.status, 400,
      "settings outside the supported ranges must be rejected");

    const invalidTemplateSettings = await request("/quotations/settings", {
      method: "PATCH",
      body: { defaultDocumentTemplate: "../uploads/private-template.json" }
    });
    assert.equal(invalidTemplateSettings.response.status, 400);

    const invalidPageSize = await request("/quotations/settings", {
      method: "PATCH",
      body: { defaultPageSize: "A3" }
    });
    assert.equal(invalidPageSize.response.status, 400);

    const invalidOrientation = await request("/quotations/settings", {
      method: "PATCH",
      body: { defaultOrientation: "sideways" }
    });
    assert.equal(invalidOrientation.response.status, 400);

    const invalidPaymentTerms = await request("/quotations/settings", {
      method: "PATCH",
      body: { defaultPaymentTerms: "weekly" }
    });
    assert.equal(invalidPaymentTerms.response.status, 400);
    const invalidSignatureToggle = await request("/quotations/settings", {
      method: "PATCH",
      body: { defaultShowSignature: "yes" }
    });
    assert.equal(invalidSignatureToggle.response.status, 400);
    const invalidSignatureLabel = await request("/quotations/settings", {
      method: "PATCH",
      body: { defaultSignatureLabel: "x".repeat(81) }
    });
    assert.equal(invalidSignatureLabel.response.status, 400);
    const invalidDefaultNotes = await request("/quotations/settings", {
      method: "PATCH",
      body: { defaultCustomerNotes: "x".repeat(5001) }
    });
    assert.equal(invalidDefaultNotes.response.status, 400);
    const invalidEmailVerificationSetting = await request("/quotations/settings", {
      method: "PATCH",
      body: { defaultRequireEmailVerification: "yes" }
    });
    assert.equal(invalidEmailVerificationSetting.response.status, 400);

    const quoteDate = istDateString();
    const defaultsQuotation = await request("/quotations", {
      method: "POST",
      body: {
        quoteDate,
        companyName: "Quotation defaults buyer",
        subject: "Quotation defaults integration check",
        documentTemplate: "../uploads/private-template.json",
        items: [{ name: "Defaulted service", qtyUnit: "JOB", quantity: 1, unitPrice: 100 }]
      }
    });
    assert.equal(defaultsQuotation.response.status, 201, JSON.stringify(defaultsQuotation.payload));
    assert.match(defaultsQuotation.payload.quotation.quoteNumber, new RegExp("^QTS-" + suffix + "-\\d{6}-27$"));
    assert.equal(defaultsQuotation.payload.quotation.validityDays, 30);
    assert.equal(defaultsQuotation.payload.quotation.taxPercentage, 12.5);
    assert.deepEqual(defaultsQuotation.payload.quotation.termsAndConditions, [
      "Payment due within 30 days.",
      "Delivery date to be confirmed."
    ]);
    assert.equal(defaultsQuotation.payload.quotation.documentTemplate, "textile-wholesale");
    assert.notEqual(defaultsQuotation.payload.quotation.documentTemplate, "../uploads/private-template.json",
      "unsupported document template names must never be stored.");
    assert.equal(defaultsQuotation.payload.quotation.pageSize, "A4");
    assert.equal(defaultsQuotation.payload.quotation.orientation, "landscape");
    assert.equal(defaultsQuotation.payload.quotation.customerNotes, "Prices remain valid for the stated quotation period.");
    assert.equal(defaultsQuotation.payload.quotation.showSignature, true);
    assert.equal(defaultsQuotation.payload.quotation.signatureLabel, "Sales Director");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.contactPerson, "Accounts Manager");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.bankName,"HDFC Bank");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.accountNo,"123456789012");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.branchName,"Ring Road, Surat");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.ifsc,"HDFC0000123");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.address,"15 Ring Road, Unit 4, Surat, Gujarat, 395002, India");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.country,"India");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.pinCode,"395002");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.website,"https://supplier.example.test");
    assert.equal(defaultsQuotation.payload.quotation.businessSnapshot.pan,"ABCDE1234F");
    const quotationBankPreviewDesign=createDefaultInvoiceDesign();
    quotationBankPreviewDesign.enabled=true;
    quotationBankPreviewDesign.templates[0].blocks.push({
      id:"quotation-bank-details-snapshot",type:"field",fieldKey:"bank_details",
      label:"Bank details",x:5,y:90,w:45,h:5,fontSize:8,visible:true
    });
    await Profile.updateOne({createdBy:String(ownerId)},{$set:{
      bankName:"Changed after quotation",
      accountNo:"999999999999",
      branchName:"Different branch",
      ifsc:"NEWBANK0001",
      contactPerson:"Changed Contact Person",
      companyAddress:"Changed live address",
      website:"https://changed.example.test",
      logoUrl:"/uploads/organization-logos/"+String(ownerId)+"-0123456789abcdef01234567.png"
    }});
    let quotationBankPreview,standardQuotationPrint;
    try{
      quotationBankPreview=await request("/order/"+defaultsQuotation.payload.quotation._id+"/quotation-design-preview",{
        method:"POST",body:{design:quotationBankPreviewDesign}
      });
      standardQuotationPrint=await request("/order/"+defaultsQuotation.payload.quotation._id+"/quotation-design-preview",{
        method:"POST",body:{design:{enabled:false,templates:[]}}
      });
    }finally{
      await Profile.updateOne({createdBy:String(ownerId)},{$set:{
        companyAddress:"15 Ring Road",addressLine2:"Unit 4",city:"Surat",district:"Surat",
        pinCode:395002,country:"India",website:"https://supplier.example.test",pan:"ABCDE1234F",
        bankName:"HDFC Bank",
        contactPerson:"Accounts Manager",
        accountNo:"123456789012",
        branchName:"Ring Road, Surat",
        ifsc:"HDFC0000123",
        logoUrl:""
      }});
    }
    assert.equal(quotationBankPreview.response.status,200,String(quotationBankPreview.payload).slice(0,500));
    assert.ok(String(quotationBankPreview.payload).includes("HDFC Bank"),
      "quotation print must use the bank name captured when the quotation was created.");
    assert.ok(String(quotationBankPreview.payload).includes("123456789012"),
      "quotation print must use the saved account number, not a live profile edit.");
    assert.ok(String(quotationBankPreview.payload).includes("Accounts Manager"));
    assert.ok(String(quotationBankPreview.payload).includes("Sales Director"));
    assert.ok(!String(quotationBankPreview.payload).includes("Changed Contact Person"));
    assert.ok(!String(quotationBankPreview.payload).includes("Changed after quotation"));
    assert.equal(standardQuotationPrint.response.status,200,String(standardQuotationPrint.payload).slice(0,500));
    assert.match(String(standardQuotationPrint.payload),/HDFC Bank/);
    assert.match(String(standardQuotationPrint.payload),/123456789012/);
    assert.match(String(standardQuotationPrint.payload),/HDFC0000123/);
    assert.match(String(standardQuotationPrint.payload),/supplier\.example\.test/);
    assert.doesNotMatch(String(standardQuotationPrint.payload),/Changed Live Bank|999999999999|Different branch|NEWBANK0001|changed\.example\.test|Changed live address/);
    assert.doesNotMatch(String(standardQuotationPrint.payload),/0123456789abcdef01234567\.png/,
      "a quotation without a saved logo must not inherit a newly uploaded live logo.");

    assert.equal(defaultsQuotation.payload.quotation.paymentTerms, "60",
      "a quotation without customer-specific terms uses the business default.");

    const customerTermsQuotation = await request("/quotations", {
      method: "POST",
      body: {
        quoteDate,
        clientId,
        subject: "Customer-specific payment terms take priority",
        customerNotes: "Only for this proposal.",
        showSignature: false,
        signatureLabel: "Project Lead",
        items: [{ name: "Customer-specific service", qtyUnit: "JOB", quantity: 1, unitPrice: 100 }]
      }
    });
    assert.equal(customerTermsQuotation.response.status, 201, JSON.stringify(customerTermsQuotation.payload));
    assert.equal(customerTermsQuotation.payload.quotation.paymentTerms, "30",
      "the selected customer's saved payment terms take priority over the business default.");
    assert.equal(customerTermsQuotation.payload.quotation.customerNotes, "Only for this proposal.");
    assert.equal(customerTermsQuotation.payload.quotation.showSignature, false,
      "an explicit false must override the business default.");
    assert.equal(customerTermsQuotation.payload.quotation.signatureLabel, "Project Lead");

    const expiryDate = addCalendarDays(quoteDate, 14);
    const created = await request("/quotations", {
      method: "POST",
      body: {
        quoteDate,
        expiryDate,
        validityDays: 14,
        clientId,
        subject: "Tracked item proposal",
        paymentTerms: "60",
        taxPercentage: 18,
        discountRate: 10,
        shippingCharges: 10,
        otherCharges: 5,
        items: [{
          productId,
          sku: product.productCode,
          name: product.productName,
          description: "Tracked item for conversion",
          hsnSac: "1234",
          qtyUnit: "PCS",
          quantity: 2,
          unitPrice: 100
        }]
      }
    });
    assert.equal(created.response.status, 201, JSON.stringify(created.payload));
    assert.equal(created.payload.quotation.paymentTerms, "60");
    assert.equal(created.payload.quotation.grandTotal, 227);
    assert.equal(created.payload.quotation.shippingCharges, 10);
    assert.equal(created.payload.quotation.otherCharges, 5);
    originalQuotationId = created.payload.quotation._id;

    const emailTestQuotation = await request("/quotations", {
      method: "POST",
      body: {
        quoteDate,
        expiryDate,
        clientId,
        subject: "Safe quotation resend test",
        items: [{ name: "Email test service", qtyUnit: "JOB", quantity: 1, unitPrice: 250 }]
      }
    });
    assert.equal(emailTestQuotation.response.status, 201, JSON.stringify(emailTestQuotation.payload));
    const savedEmailSettings = {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS,
      createTransport: nodemailer.createTransport
    };
    const mailMessages = [];
    let rejectNextMail = false;
    process.env.EMAIL_USER = "billing@example.test";
    process.env.EMAIL_PASS = "integration-test-password";
    nodemailer.createTransport = () => ({
      sendMail: async message => {
        if (rejectNextMail) {
          rejectNextMail = false;
          const rejection = new Error("Injected SMTP recipient rejection.");
          rejection.responseCode = 550;
          rejection.code = "EENVELOPE";
          throw rejection;
        }
        mailMessages.push(message);
        return { messageId: "<quotation-test-" + mailMessages.length + "@example.test>" };
      },
      close() {}
    });
    try {
      const initialEmail = await request("/quotations/" + emailTestQuotation.payload.quotation._id + "/send-email", {
        method: "POST",
        body: { recipient: client.email, message: "Please review this proposal." }
      });
      assert.equal(initialEmail.response.status, 200, JSON.stringify(initialEmail.payload));
      assert.equal(initialEmail.payload.quotation.status, "Sent");
      assert.equal(initialEmail.payload.quotation.emailDeliveryStatus, "Sent");
      assert.equal(mailMessages.length, 1);
      assert.equal(mailMessages[0].attachments?.length, 1);
      assert.match(mailMessages[0].attachments[0].filename, /\.pdf$/i);
      assert.equal(mailMessages[0].attachments[0].contentType, "application/pdf");
      assert.ok(Buffer.isBuffer(mailMessages[0].attachments[0].content));
      assert.equal(mailMessages[0].attachments[0].content.subarray(0, 5).toString(), "%PDF-");
      assert.ok(mailMessages[0].attachments[0].content.length > 1000);
      assert.match(mailMessages[0].text, /PDF copy of the saved quotation design is attached/i);
      const originalCustomerLink = mailMessages[0].html.match(/https:\/\/billing\.example\.test\/quotation\/([A-Za-z0-9_-]{43})/);
      assert.ok(originalCustomerLink, "the first email should include the secure customer quotation link.");
      const viewedEmailQuotation = await request("/public/quotations/" + originalCustomerLink[1], { anonymous: true });
      assert.equal(viewedEmailQuotation.response.status, 200, JSON.stringify(viewedEmailQuotation.payload));
      assert.equal(viewedEmailQuotation.payload.quotation.status, "Viewed");
      const beforeResend = await Quotation.findById(emailTestQuotation.payload.quotation._id)
        .select("+publicAccessTokenHash")
        .lean();
      rejectNextMail = true;
      const rejectedResend = await request("/quotations/" + emailTestQuotation.payload.quotation._id + "/resend-email", {
        method: "POST",
        body: { recipient: client.email, message: "Retrying the same proposal after a deliberate mail rejection." }
      });
      assert.equal(rejectedResend.response.status, 502, JSON.stringify(rejectedResend.payload));
      assert.equal(rejectedResend.payload.deliveryUnknown, false);
      assert.equal(rejectedResend.payload.quotation.status, "Viewed",
        "a rejected resend must preserve the existing customer response state.");
      assert.equal(rejectedResend.payload.quotation.emailDeliveryStatus, "Failed");
      assert.equal(rejectedResend.payload.quotation.sharingHistory.at(-1).result, "failed");
      assert.match(rejectedResend.payload.quotation.sharingHistory.at(-1).note,
        /saved quotation version and current status are unchanged/i);
      const afterRejectedResend = await Quotation.findById(emailTestQuotation.payload.quotation._id)
        .select("+publicAccessTokenHash")
        .lean();
      assert.equal(afterRejectedResend.publicAccessTokenHash, beforeResend.publicAccessTokenHash,
        "a definite SMTP rejection during resend must not revoke the already active customer link.");
      assert.equal(afterRejectedResend.publicAccessTokenRevokedAt, null);
      assert.equal(mailMessages.length, 1, "the SMTP mock must not count a rejected attempt as accepted.");

      const resentEmail = await request("/quotations/" + emailTestQuotation.payload.quotation._id + "/resend-email", {
        method: "POST",
        body: { recipient: client.email, message: "Sharing the same proposal again." }
      });
      assert.equal(resentEmail.response.status, 200, JSON.stringify(resentEmail.payload));
      assert.equal(resentEmail.payload.quotation.status, "Viewed",
        "resending must not reset a customer's Viewed quotation to Sent.");
      assert.equal(resentEmail.payload.quotation.emailDeliveryStatus, "Sent");
      assert.equal(mailMessages.length, 2);
      assert.equal(mailMessages[1].attachments?.length, 1);
      assert.equal(mailMessages[1].attachments[0].content.subarray(0, 5).toString(), "%PDF-");
      assert.match(mailMessages[1].text, /previously shared secure quotation link remains active/i);
      assert.doesNotMatch(mailMessages[1].html, /Review and respond to quotation/,
        "resending the same version must not invent or rotate a raw customer token.");
      const afterResend = await Quotation.findById(emailTestQuotation.payload.quotation._id)
        .select("+publicAccessTokenHash")
        .lean();
      assert.equal(afterResend.publicAccessTokenHash, beforeResend.publicAccessTokenHash);
      assert.equal(new Date(afterResend.publicAccessTokenExpiresAt).toISOString(),
        new Date(beforeResend.publicAccessTokenExpiresAt).toISOString());
      assert.equal(afterResend.sharingHistory.filter(item => item.method === "Email" && item.result === "sent").length, 2);
      assert.equal(afterResend.grandTotal, emailTestQuotation.payload.quotation.grandTotal,
        "resending must not change the saved quotation value.");

      const emailVerificationSettings = await request("/quotations/settings", {
        method: "PATCH",
        body: { defaultRequireEmailVerification: true }
      });
      assert.equal(emailVerificationSettings.response.status, 200, JSON.stringify(emailVerificationSettings.payload));
      assert.equal(emailVerificationSettings.payload.defaultRequireEmailVerification, true);

      const missingEmailQuotation = await request("/quotations", {
        method: "POST",
        body: {
          quoteDate,
          companyName: "Quotation customer without email",
          items: [{ name: "Email verification test", quantity: 1, unitPrice: 100 }]
        }
      });
      assert.equal(missingEmailQuotation.response.status, 400,
        "new quotations cannot require email verification without a valid saved customer email.");

      const emailVerifiedQuotation = await request("/quotations", {
        method: "POST",
        body: {
          quoteDate,
          companyName: "Email verified customer",
          email: client.email,
          items: [{ name: "Email verification acceptance", quantity: 1, unitPrice: 125 }]
        }
      });
      assert.equal(emailVerifiedQuotation.response.status, 201, JSON.stringify(emailVerifiedQuotation.payload));
      const emailVerifiedQuoteId = emailVerifiedQuotation.payload.quotation._id;
      assert.equal(emailVerifiedQuotation.payload.quotation.requireEmailVerification, true);

      const markEmailVerifiedSent = await request("/quotations/" + emailVerifiedQuoteId + "/send", {
        method: "POST",
        body: { method: "Link" }
      });
      assert.equal(markEmailVerifiedSent.response.status, 200, JSON.stringify(markEmailVerifiedSent.payload));
      const emailVerifiedLink = await request("/quotations/" + emailVerifiedQuoteId + "/share-link", { method: "POST", body: {} });
      assert.equal(emailVerifiedLink.response.status, 201, JSON.stringify(emailVerifiedLink.payload));
      const emailVerifiedToken = new URL(emailVerifiedLink.payload.publicUrl).pathname.split("/").pop();
      const emailVerifiedView = await request("/public/quotations/" + emailVerifiedToken, { anonymous: true });
      assert.equal(emailVerifiedView.response.status, 200, JSON.stringify(emailVerifiedView.payload));
      assert.equal(emailVerifiedView.payload.quotation.requiresEmailVerification, true);
      assert.equal(emailVerifiedView.payload.quotation.customerEmailHint, client.email.slice(0, 2) + "•••@" + client.email.split("@")[1]);
      assert.equal(Object.hasOwn(emailVerifiedView.payload.quotation.customer, "email"), false,
        "the public customer serializer must continue to withhold the full email address.");

      const bypassBeforeVerification = await request("/public/quotations/" + emailVerifiedToken + "/respond", {
        method: "POST",
        anonymous: true,
        body: { response: "accepted", name: "Verified Customer" }
      });
      assert.equal(bypassBeforeVerification.response.status, 403,
        "direct response requests must be blocked before email verification.");

      rejectNextMail = true;
      const failedVerificationEmail = await request("/public/quotations/" + emailVerifiedToken + "/email-verification/send", {
        method: "POST",
        anonymous: true,
        body: {}
      });
      assert.equal(failedVerificationEmail.response.status, 502,
        "a definite verification-email send failure must be reported without claiming delivery.");
      const failedVerificationState = await Quotation.findById(emailVerifiedQuoteId)
        .select("+publicResponseOtpChallengeHash +publicResponseOtpHash +publicResponseOtpLastSentAt")
        .lean();
      assert.ok(!failedVerificationState.publicResponseOtpChallengeHash);
      assert.ok(!failedVerificationState.publicResponseOtpHash);
      assert.ok(!failedVerificationState.publicResponseOtpLastSentAt,
        "a failed code email must not leave the customer locked out by the resend cooldown.");

      const emailCodeSent = await request("/public/quotations/" + emailVerifiedToken + "/email-verification/send", {
        method: "POST",
        anonymous: true,
        body: {}
      });
      assert.equal(emailCodeSent.response.status, 200, JSON.stringify(emailCodeSent.payload));
      assert.ok(emailCodeSent.payload.challengeId);
      const verificationEmail = mailMessages.at(-1);
      assert.equal(verificationEmail.to, client.email);
      assert.match(verificationEmail.subject, /email verification/i);
      const verificationCodeMatch = verificationEmail.text.match(/is (\d{6})\./i);
      assert.ok(verificationCodeMatch, "the SMTP message should contain one six-digit code.");
      const verificationCode = verificationCodeMatch[1];
      const storedVerification = await Quotation.findById(emailVerifiedQuoteId)
        .select("+publicResponseOtpHash +publicResponseOtpChallengeHash +publicResponseOtpExpiresAt")
        .lean();
      assert.match(storedVerification.publicResponseOtpHash, /^[a-f0-9]{64}$/);
      assert.notEqual(storedVerification.publicResponseOtpHash, verificationCode,
        "the six-digit code must never be stored in plaintext.");
      assert.equal(JSON.stringify(emailCodeSent.payload).includes(verificationCode), false);

      const cooldownCodeRequest = await request("/public/quotations/" + emailVerifiedToken + "/email-verification/send", {
        method: "POST",
        anonymous: true,
        body: {}
      });
      assert.equal(cooldownCodeRequest.response.status, 429,
        "a customer must wait before requesting another email code.");

      const wrongVerificationCode = verificationCode === "999999" ? "888888" : "999999";
      const wrongCodeResult = await request("/public/quotations/" + emailVerifiedToken + "/email-verification/verify", {
        method: "POST",
        anonymous: true,
        body: { challengeId: emailCodeSent.payload.challengeId, code: wrongVerificationCode }
      });
      assert.equal(wrongCodeResult.response.status, 400);
      const afterWrongCode = await Quotation.findById(emailVerifiedQuoteId)
        .select("+publicResponseOtpAttempts")
        .lean();
      assert.equal(afterWrongCode.publicResponseOtpAttempts, 1);

      const validVerification = await request("/public/quotations/" + emailVerifiedToken + "/email-verification/verify", {
        method: "POST",
        anonymous: true,
        body: { challengeId: emailCodeSent.payload.challengeId, code: verificationCode }
      });
      assert.equal(validVerification.response.status, 200, JSON.stringify(validVerification.payload));
      assert.equal(validVerification.payload.verified, true);
      assert.equal(JSON.stringify(validVerification.payload).includes(verificationCode), false);
      const repeatedVerification = await request("/public/quotations/" + emailVerifiedToken + "/email-verification/verify", {
        method: "POST",
        anonymous: true,
        body: { challengeId: emailCodeSent.payload.challengeId, code: verificationCode }
      });
      assert.equal(repeatedVerification.response.status, 200,
        "repeating the same successful verification must be safe and idempotent.");

      const wrongChallengeResponse = await request("/public/quotations/" + emailVerifiedToken + "/respond", {
        method: "POST",
        anonymous: true,
        body: { response: "accepted", name: "Verified Customer", challengeId: "A".repeat(43) }
      });
      assert.equal(wrongChallengeResponse.response.status, 403,
        "email verification must be bound to the issued challenge ID.");

      const verifiedAcceptance = await request("/public/quotations/" + emailVerifiedToken + "/respond", {
        method: "POST",
        anonymous: true,
        body: {
          response: "accepted",
          name: "Verified Customer",
          note: "Approved after email verification.",
          challengeId: emailCodeSent.payload.challengeId
        }
      });
      assert.equal(verifiedAcceptance.response.status, 200, JSON.stringify(verifiedAcceptance.payload));
      assert.equal(verifiedAcceptance.payload.quotation.status, "Accepted");
      const afterVerifiedAcceptance = await Quotation.findById(emailVerifiedQuoteId)
        .select("+publicResponseOtpHash +publicResponseOtpChallengeHash +publicResponseOtpVerifiedAt")
        .lean();
      assert.equal(afterVerifiedAcceptance.publicResponseOtpHash, undefined);
      assert.equal(afterVerifiedAcceptance.publicResponseOtpChallengeHash, undefined);
      assert.equal(afterVerifiedAcceptance.publicResponseOtpVerifiedAt, undefined);

      const emailRevisionQuotation = await request("/quotations", {
        method: "POST",
        body: {
          quoteDate,
          companyName: "Email verified revision customer",
          email: client.email,
          items: [{ name: "Email verification revision", quantity: 1, unitPrice: 95 }]
        }
      });
      assert.equal(emailRevisionQuotation.response.status, 201, JSON.stringify(emailRevisionQuotation.payload));
      const emailRevisionQuoteId = emailRevisionQuotation.payload.quotation._id;
      await request("/quotations/" + emailRevisionQuoteId + "/send", {
        method: "POST",
        body: { method: "Link" }
      });
      const emailRevisionLink = await request("/quotations/" + emailRevisionQuoteId + "/share-link", { method: "POST", body: {} });
      assert.equal(emailRevisionLink.response.status, 201, JSON.stringify(emailRevisionLink.payload));
      const emailRevisionToken = new URL(emailRevisionLink.payload.publicUrl).pathname.split("/").pop();
      const emailRevisionCodeSent = await request("/public/quotations/" + emailRevisionToken + "/email-verification/send", {
        method: "POST",
        anonymous: true,
        body: {}
      });
      assert.equal(emailRevisionCodeSent.response.status, 200, JSON.stringify(emailRevisionCodeSent.payload));
      const emailRevisionCode = mailMessages.at(-1).text.match(/is (\d{6})\./i)?.[1];
      assert.ok(emailRevisionCode);
      const emailRevisionVerified = await request("/public/quotations/" + emailRevisionToken + "/email-verification/verify", {
        method: "POST",
        anonymous: true,
        body: { challengeId: emailRevisionCodeSent.payload.challengeId, code: emailRevisionCode }
      });
      assert.equal(emailRevisionVerified.response.status, 200, JSON.stringify(emailRevisionVerified.payload));
      const revisionBypass = await request("/public/quotations/" + emailRevisionToken + "/request-revision", {
        method: "POST",
        anonymous: true,
        body: { name: "Verified Customer", note: "Please add installation." }
      });
      assert.equal(revisionBypass.response.status, 403);
      const verifiedRevisionRequest = await request("/public/quotations/" + emailRevisionToken + "/request-revision", {
        method: "POST",
        anonymous: true,
        body: {
          name: "Verified Customer",
          note: "Please add installation.",
          challengeId: emailRevisionCodeSent.payload.challengeId
        }
      });
      assert.equal(verifiedRevisionRequest.response.status, 200, JSON.stringify(verifiedRevisionRequest.payload));
      const afterVerifiedRevision = await Quotation.findById(emailRevisionQuoteId)
        .select("+publicResponseOtpHash +publicResponseOtpVerifiedAt")
        .lean();
      assert.equal(afterVerifiedRevision.publicResponseOtpHash, undefined);
      assert.equal(afterVerifiedRevision.publicResponseOtpVerifiedAt, undefined);
      const closedVerificationRequestQueue = await request("/quotations/" + emailRevisionQuoteId + "/revisions", {
        method: "POST",
        body: { reason: "Close the email verification integration scenario." }
      });
      assert.equal(closedVerificationRequestQueue.response.status, 201,
        JSON.stringify(closedVerificationRequestQueue.payload));
      assert.equal(closedVerificationRequestQueue.payload.quotation.status, "Draft",
        "creating the next revision moves the OTP test request out of the active needs-revision queue.");

      const preservedVerificationDraft = await request("/quotations", {
        method: "POST",
        body: {
          quoteDate,
          companyName: "Saved email verification preference",
          email: client.email,
          items: [{ name: "Saved verification draft", quantity: 1, unitPrice: 60 }]
        }
      });
      assert.equal(preservedVerificationDraft.response.status, 201, JSON.stringify(preservedVerificationDraft.payload));
      const preservedVerificationDraftId = preservedVerificationDraft.payload.quotation._id;
      assert.equal(preservedVerificationDraft.payload.quotation.requireEmailVerification, true);

      const savedVerificationSettings = await request("/quotations/settings", {
        method: "PATCH",
        body: { defaultRequireEmailVerification: false }
      });
      assert.equal(savedVerificationSettings.response.status, 200);
      assert.equal(savedVerificationSettings.payload.defaultRequireEmailVerification, false);

      const editedVerificationDraft = await request("/quotations/" + preservedVerificationDraftId, {
        method: "PUT",
        body: {
          quoteDate,
          companyName: "Saved email verification preference",
          email: client.email,
          subject: "Edited after default changed",
          items: [{ name: "Updated saved verification draft", quantity: 2, unitPrice: 60 }]
        }
      });
      assert.equal(editedVerificationDraft.response.status, 200, JSON.stringify(editedVerificationDraft.payload));
      assert.equal(editedVerificationDraft.payload.quotation.requireEmailVerification, true,
        "editing a saved draft must preserve its existing verification requirement.");

      const newDefaultOffQuotation = await request("/quotations", {
        method: "POST",
        body: {
          quoteDate,
          companyName: "New quotation after verification default off",
          email: client.email,
          items: [{ name: "New unprotected quotation", quantity: 1, unitPrice: 60 }]
        }
      });
      assert.equal(newDefaultOffQuotation.response.status, 201, JSON.stringify(newDefaultOffQuotation.payload));
      assert.equal(newDefaultOffQuotation.payload.quotation.requireEmailVerification, false,
        "turning off the business default only affects subsequently created quotations.");
    } finally {
      nodemailer.createTransport = savedEmailSettings.createTransport;
      if (savedEmailSettings.user === undefined) delete process.env.EMAIL_USER;
      else process.env.EMAIL_USER = savedEmailSettings.user;
      if (savedEmailSettings.pass === undefined) delete process.env.EMAIL_PASS;
      else process.env.EMAIL_PASS = savedEmailSettings.pass;
    }

    const initialQuotationDesign = await request("/quotations/" + originalQuotationId + "/design", {
      method: "PATCH",
      body: { design: { enabled: false, templates: [] } }
    });
    assert.equal(initialQuotationDesign.response.status, 200, JSON.stringify(initialQuotationDesign.payload));
    assert.equal(initialQuotationDesign.payload.quotation.documentDesign.enabled, false);

    const savedQuotationDesign = await request("/quotations/" + originalQuotationId);
    assert.equal(savedQuotationDesign.response.status, 200, JSON.stringify(savedQuotationDesign.payload));
    assert.equal(savedQuotationDesign.payload.documentDesign.enabled, false,
      "quotation design is saved only on its source quotation");

    const invoicesBeforeQuotationPreview = await Order.countDocuments({ createdBy: ownerId });
    const sampleQuotationPrint = await request("/order/sample-quotation-design-preview", {
      method: "POST",
      body: { design: { enabled: false, templates: [] } }
    });
    assert.equal(sampleQuotationPrint.response.status, 200,
      String(sampleQuotationPrint.payload).slice(0, 500));
    assert.match(String(sampleQuotationPrint.payload), /QUOTATION/);
    assert.match(String(sampleQuotationPrint.payload), /Quotation total/i);
    assert.match(String(sampleQuotationPrint.payload), /Quotation Details/);
    assert.ok(String(sampleQuotationPrint.payload).includes("Quotation No.:"),
      "quotation print output must identify the quotation number.");
    assert.match(String(sampleQuotationPrint.payload), /Valid Until/);
    assert.ok(!String(sampleQuotationPrint.payload).includes("Challan No.:")&&!String(sampleQuotationPrint.payload).includes("E-Way Bill:"),
      "quotation output must not expose invoice-only challan or e-way bill fields.");
    assert.doesNotMatch(String(sampleQuotationPrint.payload), /Paid\s*<b>|Due\s*<b>/i,
      "quotation print output must not show invoice settlement lines.");
    assert.equal(await Order.countDocuments({ createdBy: ownerId }), invoicesBeforeQuotationPreview,
      "rendering a quotation preview must not create an invoice.");

    const foreignQuotationDesign = await request("/quotations/" + originalQuotationId + "/design", {
      method: "PATCH",
      token: otherToken,
      body: { design: { enabled: false, templates: [] } }
    });
    assert.equal(foreignQuotationDesign.response.status, 404,
      "a different business cannot change this quotation's design.");

    const quotationReport = await request("/quotations/reports?from=" + quoteDate + "&to=" + quoteDate);
    assert.equal(quotationReport.response.status, 200, JSON.stringify(quotationReport.payload));
    assert.ok(quotationReport.payload.metrics.totalQuotes >= 1);
    assert.ok(quotationReport.payload.metrics.quotedValue >= 227);
    assert.ok(Array.isArray(quotationReport.payload.statusBreakdown));
    assert.ok(Array.isArray(quotationReport.payload.monthlyTrend));
    assert.ok(Array.isArray(quotationReport.payload.topCustomers));
    assert.ok(Array.isArray(quotationReport.payload.topItems));
    assert.match(quotationReport.payload.reportingNote, /not realised sales or revenue/i);

    const isolatedQuotationReport = await request("/quotations/reports?from=" + quoteDate + "&to=" + quoteDate, { token: otherToken });
    assert.equal(isolatedQuotationReport.response.status, 200, JSON.stringify(isolatedQuotationReport.payload));
    assert.equal(isolatedQuotationReport.payload.metrics.totalQuotes, 0,
      "quotation reporting must remain isolated to the authenticated business account.");

    const futureFollowUpAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const scheduledFollowUp = await request("/quotations/" + originalQuotationId + "/follow-ups", {
      method: "POST",
      body: {
        subject: "Confirm quotation delivery schedule",
        description: "Check availability with the customer.",
        dueAt: futureFollowUpAt.toISOString()
      }
    });
    assert.equal(scheduledFollowUp.response.status, 201, JSON.stringify(scheduledFollowUp.payload));
    const firstFollowUpId = scheduledFollowUp.payload.activity._id;
    const firstCalendarEventId = scheduledFollowUp.payload.calendarEvent._id;
    assert.equal(String(scheduledFollowUp.payload.activity.relatedQuotationId), String(originalQuotationId));
    assert.equal(String(scheduledFollowUp.payload.activity.relatedCalendarEventId), String(firstCalendarEventId));
    assert.equal(scheduledFollowUp.payload.calendarEvent.status, "open");

    const foreignFollowUp = await request("/quotations/" + originalQuotationId + "/follow-ups", {
      method: "POST",
      token: otherToken,
      body: { subject: "Foreign reminder", dueAt: futureFollowUpAt.toISOString() }
    });
    assert.equal(foreignFollowUp.response.status, 404,
      "a different business must not schedule a reminder on another business's quotation.");

    const failedCreateSubject = "Injected calendar creation failure";
    const originalCalendarCreate = CalendarEvent.create;
    const failedCreateActivityCount = await ClientActivity.countDocuments({
      createdBy: ownerId, relatedQuotationId: originalQuotationId, type: "follow_up",
      subject: failedCreateSubject
    });
    try {
      CalendarEvent.create = async function(records, options) {
        const candidate = Array.isArray(records) ? records[0] : records;
        if (candidate?.title === failedCreateSubject
          && String(candidate?.relatedQuotationId) === String(originalQuotationId)) {
          throw new Error("Injected calendar creation failure.");
        }
        return originalCalendarCreate.apply(this, [records, options]);
      };
      const failedFollowUpCreate = await request("/quotations/" + originalQuotationId + "/follow-ups", {
        method: "POST",
        body: { subject: failedCreateSubject, dueAt: futureFollowUpAt.toISOString() }
      });
      assert.equal(failedFollowUpCreate.response.status, 500,
        "unexpected calendar persistence errors must be reported as server failures.");
    } finally {
      CalendarEvent.create = originalCalendarCreate;
    }
    assert.equal(await ClientActivity.countDocuments({
      createdBy: ownerId, relatedQuotationId: originalQuotationId, type: "follow_up",
      subject: failedCreateSubject
    }), failedCreateActivityCount,
    "a calendar insert failure must roll back the matching CRM follow-up insert.");

    const beforeFailedEditActivity = await ClientActivity.findOne({
      _id: firstFollowUpId, createdBy: ownerId
    }).lean();
    const beforeFailedEditEvent = await CalendarEvent.findOne({
      _id: firstCalendarEventId, createdBy: ownerId
    }).lean();
    const originalActivitySave = ClientActivity.prototype.save;
    const failedEditSubject = "Injected activity save failure";
    try {
      ClientActivity.prototype.save = function(...args) {
        if (String(this._id) === String(firstFollowUpId) && this.subject === failedEditSubject) {
          return Promise.reject(new Error("Injected activity save failure."));
        }
        return originalActivitySave.apply(this, args);
      };
      const failedFollowUpEdit = await request("/quotations/" + originalQuotationId + "/follow-ups/" + firstFollowUpId, {
        method: "PATCH",
        body: {
          subject: failedEditSubject,
          description: "This update must roll back.",
          dueAt: new Date(futureFollowUpAt.getTime() + 15 * 60 * 1000).toISOString()
        }
      });
      assert.equal(failedFollowUpEdit.response.status, 500,
        "an activity save failure after a calendar save must be reported as a server failure.");
    } finally {
      ClientActivity.prototype.save = originalActivitySave;
    }
    const afterFailedEditActivity = await ClientActivity.findOne({
      _id: firstFollowUpId, createdBy: ownerId
    }).lean();
    const afterFailedEditEvent = await CalendarEvent.findOne({
      _id: firstCalendarEventId, createdBy: ownerId
    }).lean();
    assert.equal(afterFailedEditActivity.subject, beforeFailedEditActivity.subject,
      "a failed follow-up edit must not persist its CRM activity changes.");
    assert.equal(new Date(afterFailedEditActivity.dueAt).toISOString(),
      new Date(beforeFailedEditActivity.dueAt).toISOString());
    assert.equal(afterFailedEditEvent.title, beforeFailedEditEvent.title,
      "a failed follow-up edit must roll back its preceding calendar event update.");
    assert.equal(new Date(afterFailedEditEvent.start).toISOString(),
      new Date(beforeFailedEditEvent.start).toISOString());

    const editedFollowUpAt = new Date(futureFollowUpAt.getTime() + 30 * 60 * 1000);
    const editedFollowUp = await request("/quotations/" + originalQuotationId + "/follow-ups/" + firstFollowUpId, {
      method: "PATCH",
      body: {
        subject: "Discuss the revised delivery schedule",
        description: "Confirm the updated lead time and dispatch plan.",
        dueAt: editedFollowUpAt.toISOString()
      }
    });
    assert.equal(editedFollowUp.response.status, 200, JSON.stringify(editedFollowUp.payload));
    assert.equal(editedFollowUp.payload.activity.subject, "Discuss the revised delivery schedule");
    assert.equal(editedFollowUp.payload.activity.description, "Confirm the updated lead time and dispatch plan.");
    assert.equal(new Date(editedFollowUp.payload.activity.dueAt).toISOString(), editedFollowUpAt.toISOString());
    const editedCalendarEvent = await CalendarEvent.findOne({ _id: firstCalendarEventId, createdBy: ownerId }).lean();
    assert.equal(editedCalendarEvent.title, "Discuss the revised delivery schedule",
      "editing a follow-up must update its linked calendar title.");
    assert.equal(new Date(editedCalendarEvent.start).toISOString(), editedFollowUpAt.toISOString(),
      "editing a follow-up must update its linked calendar time.");

    const movedFollowUpAt = new Date(editedFollowUpAt.getTime() + 60 * 60 * 1000);
    const movedCalendarEvent = await request("/events/" + firstCalendarEventId, {
      method: "PUT",
      body: {
        start: movedFollowUpAt.toISOString(),
        end: new Date(movedFollowUpAt.getTime() + 30 * 60 * 1000).toISOString()
      }
    });
    assert.equal(movedCalendarEvent.response.status, 200, JSON.stringify(movedCalendarEvent.payload));
    const movedActivity = await ClientActivity.findOne({ _id: firstFollowUpId, createdBy: ownerId }).lean();
    assert.equal(new Date(movedActivity.dueAt).toISOString(), movedFollowUpAt.toISOString(),
      "moving the calendar reminder must also move its CRM follow-up.");

    const completedFollowUp = await request("/quotations/" + originalQuotationId + "/follow-ups/" + firstFollowUpId, {
      method: "PATCH",
      body: { status: "completed" }
    });
    assert.equal(completedFollowUp.response.status, 200, JSON.stringify(completedFollowUp.payload));
    const completedCalendarEvent = await CalendarEvent.findOne({ _id: firstCalendarEventId, createdBy: ownerId }).lean();
    assert.equal(completedCalendarEvent.status, "completed",
      "completing a CRM follow-up must also complete its calendar event.");

    const reopenedFollowUp = await request("/quotations/" + originalQuotationId + "/follow-ups/" + firstFollowUpId, {
      method: "PATCH",
      body: { status: "open" }
    });
    assert.equal(reopenedFollowUp.response.status, 200, JSON.stringify(reopenedFollowUp.payload));

    const overdueFollowUpAt = new Date(Date.now() - 60 * 60 * 1000);
    const overdueFollowUp = await request("/quotations/" + originalQuotationId + "/follow-ups", {
      method: "POST",
      body: { subject: "Overdue customer response", dueAt: overdueFollowUpAt.toISOString() }
    });
    assert.equal(overdueFollowUp.response.status, 201, JSON.stringify(overdueFollowUp.payload));
    const followUpSummary = await request("/quotations/summary");
    assert.equal(followUpSummary.response.status, 200, JSON.stringify(followUpSummary.payload));
    assert.equal(followUpSummary.payload.followUpsDue, 1,
      "upcoming reminders must not include already-overdue reminders.");
    assert.equal(followUpSummary.payload.overdueFollowUps, 1);

    await Quotation.updateOne(
      { _id: originalQuotationId, createdBy: ownerId },
      { $set: {
        emailDeliveryStatus: "Sending",
        emailSendingToken: "interrupted-attempt",
        emailSendingAt: new Date(Date.now() - 3 * 60 * 1000)
      } }
    );
    const recoveredEmail = await request("/quotations/" + originalQuotationId + "/recover-email", {
      method: "POST",
      body: {}
    });
    assert.equal(recoveredEmail.response.status, 200, JSON.stringify(recoveredEmail.payload));
    assert.equal(recoveredEmail.payload.quotation.emailDeliveryStatus, "Needs review");
    assert.equal(recoveredEmail.payload.quotation.emailSendingAt, null);
    assert.equal(recoveredEmail.payload.quotation.sharingHistory.at(-1).result, "recorded");

    const revision = await request("/quotations/" + originalQuotationId + "/revisions", {
      method: "POST",
      body: { reason: "Customer requested a revised proposal." }
    });
    assert.equal(revision.response.status, 201, JSON.stringify(revision.payload));
    revisionId = revision.payload.quotation._id;
    assert.notEqual(revision.payload.quotation.quoteNumber, created.payload.quotation.quoteNumber);
    assert.equal(revision.payload.quotation.revisionNumber, 1);
    assert.equal(String(revision.payload.quotation.revisionOf), String(originalQuotationId));
    assert.equal(String(revision.payload.quotation.rootQuotationId), String(originalQuotationId));
    assert.equal(revision.payload.quotation.status, "Draft");
    assert.equal(revision.payload.quotation.paymentTerms, "60");
    assert.equal(revision.payload.quotation.documentTemplate, "textile-wholesale");
    assert.equal(revision.payload.quotation.pageSize, "A4");
    assert.equal(revision.payload.quotation.orientation, "landscape");

    const retiredActivities = await ClientActivity.find({
      createdBy: ownerId, relatedQuotationId: originalQuotationId, type: "follow_up"
    }).lean();
    const retiredEvents = await CalendarEvent.find({
      createdBy: ownerId, relatedQuotationId: originalQuotationId
    }).lean();
    assert.equal(retiredActivities.length, 2);
    assert.ok(retiredActivities.every(activity => activity.status === "cancelled"),
      "creating a revision must close open CRM reminders on the superseded proposal.");
    assert.ok(retiredEvents.every(event => event.status === "cancelled"),
      "creating a revision must close its linked calendar reminders.");

    const history = await request("/quotations/" + revisionId + "/revisions");
    assert.equal(history.response.status, 200, JSON.stringify(history.payload));
    assert.equal(history.payload.revisions.length, 2);
    assert.equal(history.payload.revisions.filter(item => item.isCurrentRevision).length, 1);
    const previousSnapshot = history.payload.revisions.find(item => String(item._id) === String(originalQuotationId));
    const currentSnapshot = history.payload.revisions.find(item => String(item._id) === String(revisionId));
    assert.ok(previousSnapshot?.customerSnapshot?.displayName);
    assert.equal(previousSnapshot.items[0].name, product.productName);
    assert.equal(previousSnapshot.taxPercentage, 18);
    assert.equal(previousSnapshot.shippingCharges, 10);
    assert.ok(previousSnapshot.businessSnapshot?.companyName);
    assert.ok(previousSnapshot.documentDesign,
      "revision history must include the immutable saved document design.");
    assert.equal(previousSnapshot.businessSnapshot.bankName,"HDFC Bank");
    assert.equal(previousSnapshot.businessSnapshot.accountNo,"123456789012");
    assert.equal(previousSnapshot.businessSnapshot.branchName,"Ring Road, Surat");
    assert.equal(previousSnapshot.businessSnapshot.ifsc,"HDFC0000123");
    assert.equal(currentSnapshot.businessSnapshot.bankName,"HDFC Bank",
      "a new revision must preserve the original banking details from its source quotation.");
    assert.equal(previousSnapshot.customerSnapshot.email, created.payload.quotation.customerSnapshot.email);
    assert.equal(previousSnapshot.currency, "INR");
    assert.equal(previousSnapshot.documentTemplate, "textile-wholesale");
    assert.equal(previousSnapshot.pageSize, "A4");
    assert.equal(previousSnapshot.orientation, "landscape");
    assert.equal(currentSnapshot.documentTemplate, "textile-wholesale");
    assert.equal(currentSnapshot.orientation, "landscape");
    assert.equal(currentSnapshot.items[0].name, product.productName);
    assert.equal(currentSnapshot.revisionReason, "Customer requested a revised proposal.");
    assert.equal(Object.hasOwn(previousSnapshot, "internalNotes"), false,
      "revision comparison data must not return staff-only notes.");

    const staleSend = await request("/quotations/" + originalQuotationId + "/send", {
      method: "POST",
      body: { method: "Email" }
    });
    assert.equal(staleSend.response.status, 409,
      "A superseded revision must not accept status changes.");

    const staleEdit = await request("/quotations/" + originalQuotationId, {
      method: "PUT",
      body: { subject: "Attempt to edit retired version", quoteDate, expiryDate, validityDays: 14,
        clientId, paymentTerms: "30", items: [{ name: "Changed item", quantity: 1, unitPrice: 1 }] }
    });
    assert.equal(staleEdit.response.status, 409,
      "A superseded draft must not be editable.");

    const foreignRead = await request("/quotations/" + revisionId, { token: otherToken });
    assert.equal(foreignRead.response.status, 404,
      "Quotation revisions remain scoped to their business account.");

    const publicQuotationDesign=createDefaultInvoiceDesign();
    publicQuotationDesign.enabled=true;
    const bankField=publicQuotationDesign.templates[0].blocks.find(block=>block.type==="field");
    assert.ok(bankField,"The default design fixture must expose a reusable field block.");
    publicQuotationDesign.templates[0].blocks.push({
      ...bankField,id:"quotation-bank-details",fieldKey:"bank_details",
      label:"Bank details",x:6,y:92,w:88,h:4,showLabel:true
    });
    const savedPublicDesign=await request("/quotations/"+revisionId+"/design",{
      method:"PATCH",body:{design:publicQuotationDesign}
    });
    assert.equal(savedPublicDesign.response.status,200,JSON.stringify(savedPublicDesign.payload));
    assert.equal(savedPublicDesign.payload.quotation.documentDesign.enabled,true);

    const markedSent = await request("/quotations/" + revisionId + "/send", {
      method: "POST",
      body: { method: "In person" }
    });
    assert.equal(markedSent.response.status, 200, JSON.stringify(markedSent.payload));
    const activeFollowUp = await request("/quotations/" + revisionId + "/follow-ups", {
      method: "POST",
      body: {
        subject: "Confirm accepted proposal and prepare invoice",
        dueAt: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString()
      }
    });
    assert.equal(activeFollowUp.response.status, 201, JSON.stringify(activeFollowUp.payload));
    activeFollowUpId = activeFollowUp.payload.activity._id;
    activeCalendarEventId = activeFollowUp.payload.calendarEvent._id;

    const previousReminderEmailUser = process.env.EMAIL_USER;
    const previousReminderEmailPass = process.env.EMAIL_PASS;
    process.env.EMAIL_USER = "billing@example.test";
    process.env.EMAIL_PASS = "integration-test-password";
    const reminderDueAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const scheduledReminder = await request("/quotations/" + revisionId + "/reminder", {
      method: "POST",
      body: { dueAt: reminderDueAt, message: "A friendly reminder to review this proposal." }
    });
    assert.equal(scheduledReminder.response.status, 201, JSON.stringify(scheduledReminder.payload));
    assert.equal(scheduledReminder.payload.quotation.emailReminder.status, "Pending");
    assert.equal(scheduledReminder.payload.quotation.emailReminder.recipient, client.email);
    assert.equal(scheduledReminder.payload.quotation.emailReminder.attemptToken, undefined,
      "worker attempt tokens must never be returned by the quotation API.");

    const tooSoonReminder = await request("/quotations/" + revisionId + "/reminder", {
      method: "POST",
      body: { dueAt: new Date(Date.now() + 60 * 1000).toISOString() }
    });
    assert.equal(tooSoonReminder.response.status, 400,
      "a reminder must have enough lead time for an intentional schedule.");

    const replacementReminderDueAt = new Date(Date.now() + 12 * 60 * 1000).toISOString();
    const replacedReminder = await request("/quotations/" + revisionId + "/reminder", {
      method: "POST",
      body: { dueAt: replacementReminderDueAt, message: "Updated reminder time." }
    });
    assert.equal(replacedReminder.response.status, 201, JSON.stringify(replacedReminder.payload));
    assert.equal(new Date(replacedReminder.payload.quotation.emailReminder.dueAt).toISOString(), replacementReminderDueAt);

    const foreignReminder = await request("/quotations/" + revisionId + "/reminder", {
      token: otherToken,
      method: "POST",
      body: { dueAt: new Date(Date.now() + 15 * 60 * 1000).toISOString() }
    });
    assert.equal(foreignReminder.response.status, 404, "a different business cannot schedule reminders on this quotation.");

    const cancelledReminder = await request("/quotations/" + revisionId + "/reminder/cancel", {
      method: "POST",
      body: {}
    });
    assert.equal(cancelledReminder.response.status, 200, JSON.stringify(cancelledReminder.payload));
    assert.equal(cancelledReminder.payload.quotation.emailReminder.status, "Cancelled");

    const workerDueAt = new Date(Date.now() - 1000);
    await Quotation.updateOne(
      { _id: revisionId, createdBy: ownerId },
      { $set: { "emailReminder.status": "Pending", "emailReminder.dueAt": workerDueAt } }
    );
    const scheduledReminderMessages = [];
    const workerDependencies = {
      renderHtml: async () => "<html><body>Scheduled quotation PDF test</body></html>",
      renderPdf: async () => Buffer.concat([Buffer.from("%PDF-1.4\\n"), Buffer.alloc(700)]),
      sendMail: async message => {
        scheduledReminderMessages.push(message);
        return { messageId: "<scheduled-reminder-" + scheduledReminderMessages.length + "@example.test>" };
      }
    };
    const simultaneousWorkers = await Promise.all([
      quotationReminderWorker.processDueQuotationReminders({ now: new Date(), batchSize: 2, dependencies: workerDependencies }),
      quotationReminderWorker.processDueQuotationReminders({ now: new Date(), batchSize: 2, dependencies: workerDependencies })
    ]);
    assert.equal(simultaneousWorkers.reduce((total, result) => total + result.sent, 0), 1,
      "two concurrent workers must atomically claim and send a due reminder only once.");
    assert.equal(scheduledReminderMessages.length, 1);
    assert.match(scheduledReminderMessages[0].subject, /^Reminder: Quotation /);
    assert.equal(scheduledReminderMessages[0].attachments.length, 1);
    assert.equal(scheduledReminderMessages[0].attachments[0].content.subarray(0, 5).toString(), "%PDF-");
    assert.ok(scheduledReminderMessages[0].html.includes("https://billing.example.test/quotation/"));
    const sentScheduledReminder = await Quotation.findById(revisionId).lean();
    assert.equal(sentScheduledReminder.emailReminder.status, "Sent");
    assert.equal(sentScheduledReminder.emailReminder.messageId, "<scheduled-reminder-1@example.test>");
    const beforeRejectedScheduledSend = await Quotation.findById(revisionId)
      .select("+publicAccessTokenHash")
      .lean();
    const rejectedScheduledReminder = await request("/quotations/" + revisionId + "/reminder", {
      method: "POST",
      body: { dueAt: new Date(Date.now() + 16 * 60 * 1000).toISOString(), message: "Test definite SMTP rejection." }
    });
    assert.equal(rejectedScheduledReminder.response.status, 201, JSON.stringify(rejectedScheduledReminder.payload));
    await Quotation.updateOne(
      { _id: revisionId, createdBy: ownerId },
      { $set: { "emailReminder.status": "Pending", "emailReminder.dueAt": new Date(Date.now() - 1000) } }
    );
    const rejectedScheduledResult = await quotationReminderWorker.processDueQuotationReminders({
      now: new Date(),
      batchSize: 1,
      dependencies: {
        renderHtml: async () => "<html><body>Rejected reminder test</body></html>",
        renderPdf: async () => Buffer.concat([Buffer.from("%PDF-1.4\\n"), Buffer.alloc(700)]),
        sendMail: async () => {
          const rejection = new Error("Injected SMTP recipient rejection.");
          rejection.responseCode = 550;
          rejection.code = "EENVELOPE";
          throw rejection;
        }
      }
    });
    assert.equal(rejectedScheduledResult.failed, 1, JSON.stringify(rejectedScheduledResult));
    const afterRejectedScheduledSend = await Quotation.findById(revisionId)
      .select("+publicAccessTokenHash")
      .lean();
    assert.equal(afterRejectedScheduledSend.emailReminder.status, "Failed");
    assert.equal(afterRejectedScheduledSend.publicAccessTokenHash, beforeRejectedScheduledSend.publicAccessTokenHash,
      "a definite SMTP rejection restores the earlier active customer link instead of leaving an undelivered replacement link.");
    const duplicateWorkerResult = await quotationReminderWorker.processDueQuotationReminders({
      now: new Date(),
      batchSize: 2,
      dependencies: {
        renderHtml: async () => "<html><body>Should not render a second time</body></html>",
        renderPdf: async () => Buffer.concat([Buffer.from("%PDF-1.4\\n"), Buffer.alloc(700)]),
        sendMail: async message => {
          scheduledReminderMessages.push(message);
          return { messageId: "<duplicate-scheduled-reminder@example.test>" };
        }
      }
    });
    assert.equal(duplicateWorkerResult.claimed, 0);
    assert.equal(scheduledReminderMessages.length, 1, "a completed reminder must never be automatically sent twice.");

    const uncertainReminder = await request("/quotations/" + revisionId + "/reminder", {
      method: "POST",
      body: { dueAt: new Date(Date.now() + 18 * 60 * 1000).toISOString(), message: "Check uncertain email handling." }
    });
    assert.equal(uncertainReminder.response.status, 201, JSON.stringify(uncertainReminder.payload));
    await Quotation.updateOne(
      { _id: revisionId, createdBy: ownerId },
      { $set: { "emailReminder.status": "Pending", "emailReminder.dueAt": new Date(Date.now() - 1000) } }
    );
    const uncertainResult = await quotationReminderWorker.processDueQuotationReminders({
      now: new Date(),
      batchSize: 1,
      dependencies: {
        renderHtml: async () => "<html><body>Uncertain delivery test</body></html>",
        renderPdf: async () => Buffer.concat([Buffer.from("%PDF-1.4\\n"), Buffer.alloc(700)]),
        sendMail: async () => { throw new Error("Socket ended before SMTP acceptance could be confirmed."); }
      }
    });
    assert.equal(uncertainResult.needsReview, 1, JSON.stringify(uncertainResult));
    const uncertainStoredReminder = await Quotation.findById(revisionId).lean();
    assert.equal(uncertainStoredReminder.emailReminder.status, "Needs review");
    const noAutomaticRetry = await quotationReminderWorker.processDueQuotationReminders({
      now: new Date(),
      batchSize: 1,
      dependencies: {
        renderHtml: async () => "<html><body>Must not retry uncertain reminder</body></html>",
        renderPdf: async () => Buffer.concat([Buffer.from("%PDF-1.4\\n"), Buffer.alloc(700)]),
        sendMail: async () => { throw new Error("Unexpected duplicate send."); }
      }
    });
    assert.equal(noAutomaticRetry.claimed, 0,
      "uncertain email delivery must require manual review and must not be automatically retried.");

    const pendingBeforeCustomerResponse = await request("/quotations/" + revisionId + "/reminder", {
      method: "POST",
      body: { dueAt: new Date(Date.now() + 20 * 60 * 1000).toISOString() }
    });
    assert.equal(pendingBeforeCustomerResponse.response.status, 201, JSON.stringify(pendingBeforeCustomerResponse.payload));
    if (previousReminderEmailUser === undefined) delete process.env.EMAIL_USER;
    else process.env.EMAIL_USER = previousReminderEmailUser;
    if (previousReminderEmailPass === undefined) delete process.env.EMAIL_PASS;
    else process.env.EMAIL_PASS = previousReminderEmailPass;

    const firstCustomerLink = await request("/quotations/" + revisionId + "/share-link", {
      method: "POST",
      body: {}
    });
    assert.equal(firstCustomerLink.response.status, 201, JSON.stringify(firstCustomerLink.payload));
    const firstPublicUrl = new URL(firstCustomerLink.payload.publicUrl);
    const firstPublicToken = firstPublicUrl.pathname.split("/").pop();
    assert.match(firstPublicToken, /^[A-Za-z0-9_-]{43}$/);

    const customerLink = await request("/quotations/" + revisionId + "/share-link", {
      method: "POST",
      body: {}
    });
    assert.equal(customerLink.response.status, 201, JSON.stringify(customerLink.payload));
    const publicUrl = new URL(customerLink.payload.publicUrl);
    const publicToken = publicUrl.pathname.split("/").pop();
    assert.notEqual(publicToken, firstPublicToken, "Creating a new link rotates the previous bearer token.");

    const revokedPublicView = await request("/public/quotations/" + firstPublicToken, {
      anonymous: true
    });
    assert.equal(revokedPublicView.response.status, 404);

    const publicView = await request("/public/quotations/" + publicToken, {
      anonymous: true
    });
    assert.equal(publicView.response.status, 200, JSON.stringify(publicView.payload));
    assert.equal(publicView.payload.quotation.status, "Viewed");
    assert.equal(publicView.payload.quotation.hasCustomPrintDesign,true);
    assert.equal(publicView.payload.canRespond, true);
    assert.equal(publicView.payload.quotation.customer.displayName, "Quotation Business " + suffix);

    const customerLinkBeforeAbortedReminder = await Quotation.findById(revisionId)
      .select("+publicAccessTokenHash")
      .lean();
    await Quotation.updateOne(
      { _id: revisionId, createdBy: ownerId },
      { $set: { "emailReminder.dueAt": new Date(Date.now() - 1000) } }
    );
    const previousRaceEmailUser = process.env.EMAIL_USER;
    const previousRaceEmailPass = process.env.EMAIL_PASS;
    process.env.EMAIL_USER = "billing@example.test";
    process.env.EMAIL_PASS = "integration-test-password";
    let abortedReminderMailCalls = 0;
    let abortedDuringPdf;
    try {
      abortedDuringPdf = await quotationReminderWorker.processDueQuotationReminders({
        now: new Date(),
        batchSize: 1,
        dependencies: {
          renderHtml: async () => "<html><body>Customer response race test</body></html>",
          renderPdf: async () => Buffer.concat([Buffer.from("%PDF-1.4\\n"), Buffer.alloc(700)]),
          afterPublicLinkPersisted: async () => {
            // Simulate a customer change request arriving after link rotation
            // but before SMTP is contacted.
            await Quotation.updateOne(
              { _id: revisionId, createdBy: ownerId },
              { $unset: { emailReminder: "" } }
            );
          },
          sendMail: async () => {
            abortedReminderMailCalls += 1;
            return { messageId: "<should-not-send@example.test>" };
          }
        }
      });
    } finally {
      if (previousRaceEmailUser === undefined) delete process.env.EMAIL_USER;
      else process.env.EMAIL_USER = previousRaceEmailUser;
      if (previousRaceEmailPass === undefined) delete process.env.EMAIL_PASS;
      else process.env.EMAIL_PASS = previousRaceEmailPass;
    }
    assert.equal(abortedDuringPdf.cancelled, 1, JSON.stringify(abortedDuringPdf));
    assert.equal(abortedReminderMailCalls, 0,
      "a customer response during PDF preparation must stop the reminder before SMTP is called.");
    const customerLinkAfterAbortedReminder = await Quotation.findById(revisionId)
      .select("+publicAccessTokenHash")
      .lean();
    assert.equal(customerLinkAfterAbortedReminder.publicAccessTokenHash, customerLinkBeforeAbortedReminder.publicAccessTokenHash,
      "an unsent replacement link must be rolled back so the customer's existing link remains valid.");

    assert.equal(Object.hasOwn(publicView.payload.quotation, "internalNotes"), false);
    assert.equal(Object.hasOwn(publicView.payload.quotation, "clientId"), false);
    assert.equal(Object.hasOwn(publicView.payload.quotation, "createdBy"), false);
    assert.equal(Object.hasOwn(publicView.payload.quotation, "customFields"), false);
    assert.equal(Object.hasOwn(publicView.payload.quotation.items[0], "productId"), false);

    const publicPrint=await request("/order/public-quotation-print/"+publicToken,{anonymous:true});
    assert.equal(publicPrint.response.status,200,String(publicPrint.payload).slice(0,500));
    assert.match(String(publicPrint.payload),/QUOTATION/);
    assert.match(String(publicPrint.payload),/Quotation total/i);
    assert.match(String(publicPrint.payload),/public-quotation-print-toolbar/);
    assert.match(String(publicPrint.payload),/HDFC Bank/);
    assert.match(String(publicPrint.payload),/123456789012/);
    assert.match(String(publicPrint.payload),/HDFC0000123/);
    assert.doesNotMatch(String(publicPrint.payload),/Paid\\s*<b>|Due\\s*<b>/i,
      "a customer print view must not disclose invoice settlements.");
    const revokedPublicPrint=await request("/order/public-quotation-print/"+firstPublicToken,{anonymous:true});
    assert.equal(revokedPublicPrint.response.status,404,
      "a rotated customer token cannot be used to print an older quotation revision.");

    const financialsBeforeChangeRequest = await Quotation.findById(revisionId)
      .select("grandTotal taxAmount subTotal discountAmount taxableValue items status")
      .lean();
    const overlongCustomerName = await request("/public/quotations/" + publicToken + "/request-revision", {
      method: "POST",
      anonymous: true,
      body: { name: "C".repeat(121), note: "Please revise the delivery schedule." }
    });
    assert.equal(overlongCustomerName.response.status, 400);
    const overlongCustomerMessage = await request("/public/quotations/" + publicToken + "/request-revision", {
      method: "POST",
      anonymous: true,
      body: { name: "Customer Authorised Signatory", note: "x".repeat(1001) }
    });
    assert.equal(overlongCustomerMessage.response.status, 400);
    const blankCustomerMessage = await request("/public/quotations/" + publicToken + "/request-revision", {
      method: "POST",
      anonymous: true,
      body: { name: "Customer Authorised Signatory", note: "  \n  " }
    });
    assert.equal(blankCustomerMessage.response.status, 400);

    const beforeFailedRevisionRequest = await Quotation.findById(revisionId)
      .select("revisionRequests sharingHistory status")
      .lean();
    const originalClientActivityCreate = ClientActivity.create;
    try {
      ClientActivity.create = async function(records, options) {
        const candidate = Array.isArray(records) ? records[0] : records;
        if (candidate?.subject === "Customer requested a quotation revision"
          && String(candidate?.relatedQuotationId) === String(revisionId)) {
          throw new Error("Injected customer timeline insert failure.");
        }
        return originalClientActivityCreate.apply(this, [records, options]);
      };
      const failedRevisionRequest = await request("/public/quotations/" + publicToken + "/request-revision", {
        method: "POST",
        anonymous: true,
        body: {
          name: "Customer Authorised Signatory",
          note: "This request must roll back if the CRM timeline write fails."
        }
      });
      assert.equal(failedRevisionRequest.response.status, 500,
        "a CRM timeline write failure must fail the combined customer revision request.");
    } finally {
      ClientActivity.create = originalClientActivityCreate;
    }
    const afterFailedRevisionRequest = await Quotation.findById(revisionId)
      .select("revisionRequests sharingHistory status")
      .lean();
    assert.deepEqual(afterFailedRevisionRequest.revisionRequests, beforeFailedRevisionRequest.revisionRequests,
      "failed CRM timeline persistence must roll back the quotation revision request.");
    assert.equal(afterFailedRevisionRequest.sharingHistory.length, beforeFailedRevisionRequest.sharingHistory.length,
      "failed CRM timeline persistence must roll back the quotation sharing audit.");
    assert.equal(afterFailedRevisionRequest.status, beforeFailedRevisionRequest.status);

    const changeRequest = await request("/public/quotations/" + publicToken + "/request-revision", {
      method: "POST",
      anonymous: true,
      body: {
        name: "Customer Authorised Signatory",
        note: "Please revise the delivery schedule and include installation."
      }
    });
    assert.equal(changeRequest.response.status, 200, JSON.stringify(changeRequest.payload));
    assert.equal(changeRequest.payload.canRespond, true,
      "requesting a revision must leave the customer free to accept or decline this version later.");
    assert.equal(changeRequest.payload.quotation.status, "Viewed",
      "requesting a revision must not turn the quotation into a rejection.");
    assert.equal(changeRequest.payload.quotation.publicResponseAt, null,
      "a revision request is not a formal acceptance or rejection.");
    assert.equal(Object.hasOwn(changeRequest.payload.quotation, "revisionRequests"), false,
      "the public serializer must not expose the supplier's internal revision-request audit array.");
    const quotationAfterChangeRequest = await Quotation.findById(revisionId)
      .select("grandTotal taxAmount subTotal discountAmount taxableValue items status revisionRequests emailReminder")
      .lean();
    assert.equal(quotationAfterChangeRequest.status, "Viewed");
    assert.equal(quotationAfterChangeRequest.revisionRequests.length, 1);
    assert.equal(quotationAfterChangeRequest.emailReminder, undefined,
      "a customer change request cancels any pending automatic email reminder.");
    assert.equal(quotationAfterChangeRequest.revisionRequests[0].name, "Customer Authorised Signatory");
    assert.equal(quotationAfterChangeRequest.revisionRequests[0].note, "Please revise the delivery schedule and include installation.");
    for (const key of ["grandTotal", "taxAmount", "subTotal", "discountAmount", "taxableValue", "items"]) {
      assert.deepEqual(quotationAfterChangeRequest[key], financialsBeforeChangeRequest[key],
        "a customer change request must not mutate quotation financial data: " + key);
    }
    const storedCustomerRequest = await ClientActivity.findOne({
      createdBy: ownerId,
      clientId,
      relatedQuotationId: revisionId,
      subject: "Customer requested a quotation revision"
    }).lean();
    assert.ok(storedCustomerRequest);
    assert.match(storedCustomerRequest.description, /delivery schedule and include installation/);
    const staffVisibleChangeRequest = await request("/quotations/" + revisionId);
    assert.equal(staffVisibleChangeRequest.response.status, 200);
    assert.equal(staffVisibleChangeRequest.payload.revisionRequests.length, 1);
    assert.equal(staffVisibleChangeRequest.payload.revisionRequests[0].note, quotationAfterChangeRequest.revisionRequests[0].note);

    const customerChangeRequestQueue = await request("/quotations?changeRequests=true");
    assert.equal(customerChangeRequestQueue.response.status, 200, JSON.stringify(customerChangeRequestQueue.payload));
    assert.equal(customerChangeRequestQueue.payload.total, 1,
      "the needs-revision queue must include current sent/viewed quotations that still need staff attention.");
    assert.equal(String(customerChangeRequestQueue.payload.quotations[0]._id), String(revisionId));
    const customerChangeRequestSummary = await request("/quotations/summary");
    assert.equal(customerChangeRequestSummary.response.status, 200, JSON.stringify(customerChangeRequestSummary.payload));
    assert.equal(customerChangeRequestSummary.payload.customerChangeRequests, 1,
      "the quotation summary should count current proposals with outstanding customer change requests.");

    const previousRevisionId = revisionId;
    const nextRevision = await request("/quotations/" + revisionId + "/revisions", {
      method: "POST",
      body: { reason: "Customer requested changes to delivery and installation." }
    });
    assert.equal(nextRevision.response.status, 201, JSON.stringify(nextRevision.payload));
    revisionId = nextRevision.payload.quotation._id;
    assert.equal(nextRevision.payload.quotation.revisionRequests.length, 0,
      "a new quotation version must start with an empty change-request history.");
    const clearedChangeRequestSummary = await request("/quotations/summary");
    assert.equal(clearedChangeRequestSummary.response.status, 200, JSON.stringify(clearedChangeRequestSummary.payload));
    assert.equal(clearedChangeRequestSummary.payload.customerChangeRequests, 0,
      "creating a replacement revision must move the older request out of the active needs-revision queue.");
    const clearedChangeRequestQueue = await request("/quotations?changeRequests=true");
    assert.equal(clearedChangeRequestQueue.response.status, 200, JSON.stringify(clearedChangeRequestQueue.payload));
    assert.equal(clearedChangeRequestQueue.payload.total, 0);
    const previousVersion = await Quotation.findById(previousRevisionId)
      .select("isCurrentRevision revisionRequests publicAccessTokenRevokedAt supersededBy")
      .lean();
    assert.equal(previousVersion.isCurrentRevision, false);
    assert.equal(String(previousVersion.supersededBy), String(revisionId),
      "the preceding quotation version must point to the newly created revision.");
    assert.equal(previousVersion.revisionRequests.length, 1,
      "the original customer's change request must remain attached to the version it concerned.");
    assert.ok(previousVersion.publicAccessTokenRevokedAt,
      "superseding a quotation must revoke its old customer link.");
    const supersededCustomerLink = await request("/public/quotations/" + publicToken, { anonymous: true });
    assert.equal(supersededCustomerLink.response.status, 404);

    const nextMarkedSent = await request("/quotations/" + revisionId + "/send", {
      method: "POST",
      body: { method: "In person" }
    });
    assert.equal(nextMarkedSent.response.status, 200, JSON.stringify(nextMarkedSent.payload));
    const nextFollowUp = await request("/quotations/" + revisionId + "/follow-ups", {
      method: "POST",
      body: {
        subject: "Confirm updated proposal",
        dueAt: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString()
      }
    });
    assert.equal(nextFollowUp.response.status, 201, JSON.stringify(nextFollowUp.payload));
    activeFollowUpId = nextFollowUp.payload.activity._id;
    activeCalendarEventId = nextFollowUp.payload.calendarEvent._id;
    const nextCustomerLink = await request("/quotations/" + revisionId + "/share-link", {
      method: "POST",
      body: {}
    });
    assert.equal(nextCustomerLink.response.status, 201, JSON.stringify(nextCustomerLink.payload));
    const currentPublicToken = new URL(nextCustomerLink.payload.publicUrl).pathname.split("/").pop();
    const nextPublicView = await request("/public/quotations/" + currentPublicToken, { anonymous: true });
    assert.equal(nextPublicView.response.status, 200, JSON.stringify(nextPublicView.payload));
    assert.equal(nextPublicView.payload.quotation.status, "Viewed");
    assert.equal(Object.hasOwn(nextPublicView.payload.quotation, "revisionRequests"), false);

    const beforeFailedAcceptance = await Quotation.findById(revisionId).select("status publicResponseAt").lean();
    const originalCalendarUpdateMany = CalendarEvent.updateMany;
    try {
      CalendarEvent.updateMany = async function(filter, update, options) {
        if (String(filter?.relatedQuotationId) === String(revisionId) && filter?.status === "open") {
          throw new Error("Injected quotation reminder cancellation failure.");
        }
        return originalCalendarUpdateMany.apply(this, [filter, update, options]);
      };
      const failedAcceptance = await request("/public/quotations/" + currentPublicToken + "/respond", {
        method: "POST",
        anonymous: true,
        body: {
          response: "accepted",
          name: "Customer Authorised Signatory",
          note: "The first attempt must roll back."
        }
      });
      assert.equal(failedAcceptance.response.status, 500,
        "a reminder cancellation failure must prevent a partially committed customer acceptance.");
    } finally {
      CalendarEvent.updateMany = originalCalendarUpdateMany;
    }
    const afterFailedAcceptance = await Quotation.findById(revisionId).select("status publicResponseAt").lean();
    const remindersAfterFailedAcceptance = await ClientActivity.find({
      _id: activeFollowUpId, createdBy: ownerId
    }).lean();
    const calendarAfterFailedAcceptance = await CalendarEvent.findOne({
      _id: activeCalendarEventId, createdBy: ownerId
    }).lean();
    assert.equal(afterFailedAcceptance.status, beforeFailedAcceptance.status,
      "failed reminder cancellation must roll the quotation response status back.");
    assert.equal(afterFailedAcceptance.publicResponseAt, beforeFailedAcceptance.publicResponseAt);
    assert.equal(remindersAfterFailedAcceptance[0].status, "open",
      "failed response processing must retain the active CRM reminder.");
    assert.equal(calendarAfterFailedAcceptance.status, "open",
      "failed response processing must retain the active calendar reminder.");

    const accepted = await request("/public/quotations/" + currentPublicToken + "/respond", {
      method: "POST",
      anonymous: true,
      body: {
        response: "accepted",
        name: "Customer Authorised Signatory",
        note: "Approved as quoted.",
      }
    });
    assert.equal(accepted.response.status, 200, JSON.stringify(accepted.payload));
    assert.equal(accepted.payload.quotation.status, "Accepted");
    assert.equal(accepted.payload.quotation.publicResponseName, "Customer Authorised Signatory");
    assert.equal(accepted.payload.quotation.acceptanceMethod, undefined,
      "Customer-facing response data should not expose internal approval metadata.");
    assert.equal(accepted.payload.canRespond, false);

    const acceptedFollowUp = await ClientActivity.findOne({ _id: activeFollowUpId, createdBy: ownerId }).lean();
    const acceptedCalendarReminder = await CalendarEvent.findOne({ _id: activeCalendarEventId, createdBy: ownerId }).lean();
    assert.equal(acceptedFollowUp.status, "cancelled",
      "customer acceptance must close outstanding proposal reminders.");
    assert.equal(acceptedCalendarReminder.status, "cancelled",
      "customer acceptance must close linked calendar reminders.");
    const addReminderAfterAcceptance = await request("/quotations/" + revisionId + "/follow-ups", {
      method: "POST",
      body: { subject: "This must be blocked", dueAt: new Date(Date.now() + 3600000).toISOString() }
    });
    assert.equal(addReminderAfterAcceptance.response.status, 409);
    const reopenReminderAfterAcceptance = await request("/quotations/" + revisionId + "/follow-ups/" + activeFollowUpId, {
      method: "PATCH",
      body: { status: "open" }
    });
    assert.equal(reopenReminderAfterAcceptance.response.status, 409,
      "a closed quotation must not reopen a completed or cancelled reminder.");

    const duplicatePublicResponse = await request("/public/quotations/" + currentPublicToken + "/respond", {
      method: "POST",
      anonymous: true,
      body: { response: "accepted", name: "Another person" }
    });
    assert.equal(duplicatePublicResponse.response.status, 409);

    // Two callers may retry the same accepted quote at once. The database
    // unique source-quotation index and transaction must still create one sale.
    const [first, second] = await Promise.all([
      request("/quotations/" + revisionId + "/convert", { method: "POST", body: {} }),
      request("/quotations/" + revisionId + "/convert", { method: "POST", body: {} })
    ]);
    assert.ok([200, 201].includes(first.response.status), JSON.stringify(first.payload));
    assert.ok([200, 201].includes(second.response.status), JSON.stringify(second.payload));
    assert.equal(first.payload.order._id, second.payload.order._id);
    invoiceId = first.payload.order._id;

    const [savedQuotation, invoice, savedProduct, movements, linkedInvoices] = await Promise.all([
      Quotation.findOne({ _id: revisionId, createdBy: ownerId }).lean(),
      Order.findOne({ _id: invoiceId, createdBy: ownerId }).lean(),
      Product.findOne({ _id: productId, createdBy: ownerId }).lean(),
      StockMovement.find({ createdBy: ownerId, sourceType: "invoice", sourceId: invoiceId }).lean(),
      Order.countDocuments({ createdBy: ownerId, sourceQuotationId: revisionId })
    ]);
    assert.equal(savedQuotation.status, "Converted");
    assert.ok(savedQuotation.publicAccessTokenRevokedAt, "Conversion revokes the customer bearer link.");
    assert.equal(String(savedQuotation.convertedOrderId), String(invoiceId));
    assert.equal(String(invoice.sourceQuotationId), String(revisionId));
    assert.equal(invoice.paymentTerms, "60");
    assert.equal(invoice.shippingCharges, 10);
    assert.equal(invoice.otherCharges, 5);
    assert.equal(invoice.totalCost, 180);
    assert.equal(invoice.taxAmount, 32.4);
    assert.equal(invoice.finalRevenue, 227.4);
    assert.equal(invoice.roundOffFinalRevenue, 227);
    assert.equal(invoice.dueAmount, 227);
    assert.equal(invoice.paymentStatus, "Unpaid");
    assert.equal(savedProduct.quantity, 18,
      "Tracked stock must be issued exactly once for the converted invoice.");
    assert.equal(movements.length, 1);
    assert.equal(movements[0].quantityChange, -2);
    assert.equal(linkedInvoices, 1);

    const original = await Quotation.findOne({ _id: originalQuotationId, createdBy: ownerId }).lean();
    assert.equal(original.isCurrentRevision, false);
    assert.ok(original.publicAccessTokenRevokedAt);
    assert.equal(String(original.supersededBy), String(previousRevisionId),
      "each quotation revision points to its immediate successor, preserving the full revision chain.");

    const revokedAfterConversion = await request("/public/quotations/" + currentPublicToken, { anonymous: true });
    assert.equal(revokedAfterConversion.response.status, 404);

    const expiryDraft = await request("/quotations", {
      method: "POST",
      body: {
        quoteDate,
        expiryDate,
        validityDays: 14,
        clientId,
        subject: "Proposal expiry reminder cleanup test",
        taxPercentage: 5,
        discountRate: 0,
        items: [{ name: "Consulting service", description: "Proposal expiry test", qtyUnit: "HOUR", quantity: 1, unitPrice: 500 }]
      }
    });
    assert.equal(expiryDraft.response.status, 201, JSON.stringify(expiryDraft.payload));
    const expiryQuotationId = expiryDraft.payload.quotation._id;
    const expirySent = await request("/quotations/" + expiryQuotationId + "/send", {
      method: "POST",
      body: { method: "In person" }
    });
    assert.equal(expirySent.response.status, 200, JSON.stringify(expirySent.payload));
    const expiryFollowUp = await request("/quotations/" + expiryQuotationId + "/follow-ups", {
      method: "POST",
      body: {
        subject: "Follow up before proposal expiry",
        dueAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()
      }
    });
    assert.equal(expiryFollowUp.response.status, 201, JSON.stringify(expiryFollowUp.payload));
    const expiryLink = await request("/quotations/" + expiryQuotationId + "/share-link", {
      method: "POST",
      body: {}
    });
    assert.equal(expiryLink.response.status, 201, JSON.stringify(expiryLink.payload));
    const expiryToken = new URL(expiryLink.payload.publicUrl).pathname.split("/").pop();
    await Quotation.updateOne(
      { _id: expiryQuotationId, createdBy: ownerId },
      { $set: { expiryDate: new Date(Date.now() - 48 * 60 * 60 * 1000) } }
    );

    const originalExpiryCalendarUpdateMany = CalendarEvent.updateMany;
    try {
      CalendarEvent.updateMany = async function(filter, update, options) {
        if (String(filter?.relatedQuotationId) === String(expiryQuotationId) && filter?.status === "open") {
          throw new Error("Injected expiry calendar cancellation failure.");
        }
        return originalExpiryCalendarUpdateMany.apply(this, [filter, update, options]);
      };
      const failedExpiryPage = await request("/public/quotations/" + expiryToken, { anonymous: true });
      assert.equal(failedExpiryPage.response.status, 500,
        "a failed calendar cancellation must prevent a partially committed quotation expiry.");
    } finally {
      CalendarEvent.updateMany = originalExpiryCalendarUpdateMany;
    }

    const quoteAfterFailedExpiry = await Quotation.findById(expiryQuotationId).select("status").lean();
    const followUpAfterFailedExpiry = await ClientActivity.findById(expiryFollowUp.payload.activity._id).lean();
    const calendarAfterFailedExpiry = await CalendarEvent.findById(expiryFollowUp.payload.calendarEvent._id).lean();
    assert.equal(quoteAfterFailedExpiry.status, "Sent",
      "a calendar failure must roll the quotation expiry transition back.");
    assert.equal(followUpAfterFailedExpiry.status, "open",
      "a calendar failure must retain the CRM follow-up as open.");
    assert.equal(calendarAfterFailedExpiry.status, "open",
      "a calendar failure must retain the calendar reminder as open.");

    const expiredPublicPage = await request("/public/quotations/" + expiryToken, { anonymous: true });
    assert.equal(expiredPublicPage.response.status, 200, JSON.stringify(expiredPublicPage.payload));
    assert.equal(expiredPublicPage.payload.quotation.status, "Expired");
    assert.equal(expiredPublicPage.payload.canRespond, false);
    const expiredFollowUp = await ClientActivity.findById(expiryFollowUp.payload.activity._id).lean();
    const expiredCalendarEvent = await CalendarEvent.findById(expiryFollowUp.payload.calendarEvent._id).lean();
    assert.equal(expiredFollowUp.status, "cancelled",
      "successful public expiry must cancel the outstanding CRM follow-up.");
    assert.equal(expiredCalendarEvent.status, "cancelled",
      "successful public expiry must cancel the linked calendar reminder.");

    async function createStaffExpiryScenario(subject) {
      const draft = await request("/quotations", {
        method: "POST",
        body: {
          quoteDate,
          expiryDate,
          validityDays: 14,
          clientId,
          subject,
          taxPercentage: 5,
          discountRate: 0,
          items: [{ name: "Consulting service", description: "Staff expiry test", qtyUnit: "HOUR", quantity: 1, unitPrice: 500 }]
        }
      });
      assert.equal(draft.response.status, 201, JSON.stringify(draft.payload));
      const quotationId = draft.payload.quotation._id;
      const sent = await request("/quotations/" + quotationId + "/send", {
        method: "POST",
        body: { method: "In person" }
      });
      assert.equal(sent.response.status, 200, JSON.stringify(sent.payload));
      const followUp = await request("/quotations/" + quotationId + "/follow-ups", {
        method: "POST",
        body: {
          subject: "Staff expiry follow-up",
          dueAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString()
        }
      });
      assert.equal(followUp.response.status, 201, JSON.stringify(followUp.payload));
      await Quotation.updateOne(
        { _id: quotationId, createdBy: ownerId },
        { $set: { expiryDate: new Date(Date.now() - 48 * 60 * 60 * 1000) } }
      );
      return {
        quotationId,
        activityId: followUp.payload.activity._id,
        calendarEventId: followUp.payload.calendarEvent._id
      };
    }

    // The bulk expiry sweep runs from the quotation list, summary and report
    // routes. A calendar failure must roll back every quotation and CRM write.
    const bulkExpiryScenario = await createStaffExpiryScenario("Bulk staff expiry rollback test");
    const originalBulkExpiryCalendarUpdateMany = CalendarEvent.updateMany;
    try {
      CalendarEvent.updateMany = async function(filter, update, options) {
        if (Array.isArray(filter?.relatedQuotationId?.$in) &&
            filter.relatedQuotationId.$in.some(id => String(id) === String(bulkExpiryScenario.quotationId)) &&
            filter?.status === "open") {
          throw new Error("Injected bulk staff expiry calendar failure.");
        }
        return originalBulkExpiryCalendarUpdateMany.apply(this, [filter, update, options]);
      };
      const failedBulkExpiry = await request("/quotations/summary");
      assert.equal(failedBulkExpiry.response.status, 500,
        "a failed calendar cancellation must prevent the bulk staff expiry sweep from partially committing.");
    } finally {
      CalendarEvent.updateMany = originalBulkExpiryCalendarUpdateMany;
    }

    const bulkQuoteAfterFailure = await Quotation.findById(bulkExpiryScenario.quotationId).select("status").lean();
    const bulkActivityAfterFailure = await ClientActivity.findById(bulkExpiryScenario.activityId).lean();
    const bulkEventAfterFailure = await CalendarEvent.findById(bulkExpiryScenario.calendarEventId).lean();
    assert.equal(bulkQuoteAfterFailure.status, "Sent",
      "bulk expiry failure must leave the quotation awaiting a customer response.");
    assert.equal(bulkActivityAfterFailure.status, "open",
      "bulk expiry failure must roll the CRM reminder back.");
    assert.equal(bulkEventAfterFailure.status, "open",
      "bulk expiry failure must roll the calendar reminder back.");

    const successfulBulkExpiry = await request("/quotations/summary");
    assert.equal(successfulBulkExpiry.response.status, 200, JSON.stringify(successfulBulkExpiry.payload));
    const bulkExpiredQuote = await Quotation.findById(bulkExpiryScenario.quotationId).select("status").lean();
    const bulkExpiredActivity = await ClientActivity.findById(bulkExpiryScenario.activityId).lean();
    const bulkExpiredEvent = await CalendarEvent.findById(bulkExpiryScenario.calendarEventId).lean();
    assert.equal(bulkExpiredQuote.status, "Expired");
    assert.equal(bulkExpiredActivity.status, "cancelled");
    assert.equal(bulkExpiredEvent.status, "cancelled");

    // Loading a single expired quotation uses a separate on-demand expiry
    // path; prove it has the same transactional rollback and retry guarantee.
    const detailExpiryScenario = await createStaffExpiryScenario("Detail staff expiry rollback test");
    const originalDetailExpiryCalendarUpdateMany = CalendarEvent.updateMany;
    try {
      CalendarEvent.updateMany = async function(filter, update, options) {
        const ids = filter?.relatedQuotationId?.$in || [];
        if (ids.some(id => String(id) === String(detailExpiryScenario.quotationId)) &&
            filter?.status === "open") {
          throw new Error("Injected detail staff expiry calendar failure.");
        }
        return originalDetailExpiryCalendarUpdateMany.apply(this, [filter, update, options]);
      };
      const failedDetailExpiry = await request("/quotations/" + detailExpiryScenario.quotationId);
      assert.equal(failedDetailExpiry.response.status, 500,
        "a failed calendar cancellation must prevent the detail-page expiry transition from partially committing.");
    } finally {
      CalendarEvent.updateMany = originalDetailExpiryCalendarUpdateMany;
    }

    const detailQuoteAfterFailure = await Quotation.findById(detailExpiryScenario.quotationId).select("status").lean();
    const detailActivityAfterFailure = await ClientActivity.findById(detailExpiryScenario.activityId).lean();
    const detailEventAfterFailure = await CalendarEvent.findById(detailExpiryScenario.calendarEventId).lean();
    assert.equal(detailQuoteAfterFailure.status, "Sent");
    assert.equal(detailActivityAfterFailure.status, "open");
    assert.equal(detailEventAfterFailure.status, "open");

    const successfulDetailExpiry = await request("/quotations/" + detailExpiryScenario.quotationId);
    assert.equal(successfulDetailExpiry.response.status, 200, JSON.stringify(successfulDetailExpiry.payload));
    assert.equal(successfulDetailExpiry.payload.status, "Expired");
    const detailExpiredActivity = await ClientActivity.findById(detailExpiryScenario.activityId).lean();
    const detailExpiredEvent = await CalendarEvent.findById(detailExpiryScenario.calendarEventId).lean();
    assert.equal(detailExpiredActivity.status, "cancelled");
    assert.equal(detailExpiredEvent.status, "cancelled");

    async function createStaffDecisionScenario(subject) {
      const draft = await request("/quotations", {
        method: "POST",
        body: {
          quoteDate,
          expiryDate,
          validityDays: 14,
          clientId,
          subject,
          taxPercentage: 5,
          discountRate: 0,
          items: [{ name: "Consulting service", description: "Staff decision test", qtyUnit: "HOUR", quantity: 1, unitPrice: 500 }]
        }
      });
      assert.equal(draft.response.status, 201, JSON.stringify(draft.payload));
      const quotationId = draft.payload.quotation._id;
      const sent = await request("/quotations/" + quotationId + "/send", {
        method: "POST",
        body: { method: "In person" }
      });
      assert.equal(sent.response.status, 200, JSON.stringify(sent.payload));
      const followUp = await request("/quotations/" + quotationId + "/follow-ups", {
        method: "POST",
        body: {
          subject: "Staff decision follow-up",
          dueAt: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString()
        }
      });
      assert.equal(followUp.response.status, 201, JSON.stringify(followUp.payload));
      const link = await request("/quotations/" + quotationId + "/share-link", {
        method: "POST",
        body: {}
      });
      assert.equal(link.response.status, 201, JSON.stringify(link.payload));
      return {
        quotationId,
        activityId: followUp.payload.activity._id,
        calendarEventId: followUp.payload.calendarEvent._id,
        token: new URL(link.payload.publicUrl).pathname.split("/").pop()
      };
    }

    async function verifyStaffTerminalTransition({ subject, action, body, expectedStatus }) {
      const scenario = await createStaffDecisionScenario(subject);
      const originalCalendarUpdateMany = CalendarEvent.updateMany;
      try {
        CalendarEvent.updateMany = async function(filter, update, options) {
          const ids = filter?.relatedQuotationId?.$in || [];
          if (ids.some(id => String(id) === String(scenario.quotationId)) &&
              filter?.status === "open") {
            throw new Error("Injected staff terminal-transition calendar failure.");
          }
          return originalCalendarUpdateMany.apply(this, [filter, update, options]);
        };
        const failedTransition = await request(
          "/quotations/" + scenario.quotationId + "/" + action,
          { method: "POST", body }
        );
        assert.equal(failedTransition.response.status, 500,
          "a calendar persistence failure must roll back the staff " + action + " transition.");
      } finally {
        CalendarEvent.updateMany = originalCalendarUpdateMany;
      }

      const quoteAfterFailure = await Quotation.findById(scenario.quotationId)
        .select("status publicAccessTokenRevokedAt")
        .lean();
      const activityAfterFailure = await ClientActivity.findById(scenario.activityId).lean();
      const eventAfterFailure = await CalendarEvent.findById(scenario.calendarEventId).lean();
      assert.equal(quoteAfterFailure.status, "Sent",
        "a failed staff " + action + " must leave the quotation open.");
      assert.equal(quoteAfterFailure.publicAccessTokenRevokedAt, null,
        "a failed staff " + action + " must not apply cancellation link revocation.");
      assert.equal(activityAfterFailure.status, "open",
        "a failed staff " + action + " must retain the CRM follow-up.");
      assert.equal(eventAfterFailure.status, "open",
        "a failed staff " + action + " must retain the calendar reminder.");

      const successfulTransition = await request(
        "/quotations/" + scenario.quotationId + "/" + action,
        { method: "POST", body }
      );
      assert.equal(successfulTransition.response.status, 200, JSON.stringify(successfulTransition.payload));
      assert.equal(successfulTransition.payload.quotation.status, expectedStatus);
      const activityAfterSuccess = await ClientActivity.findById(scenario.activityId).lean();
      const eventAfterSuccess = await CalendarEvent.findById(scenario.calendarEventId).lean();
      const quoteAfterSuccess = await Quotation.findById(scenario.quotationId)
        .select("status publicAccessTokenRevokedAt")
        .lean();
      assert.equal(quoteAfterSuccess.status, expectedStatus);
      assert.equal(activityAfterSuccess.status, "cancelled");
      assert.equal(eventAfterSuccess.status, "cancelled");

      if (expectedStatus === "Cancelled") {
        assert.ok(quoteAfterSuccess.publicAccessTokenRevokedAt,
          "a successful cancellation must revoke the customer link in the same transaction.");
        const revokedLink = await request("/public/quotations/" + scenario.token, { anonymous: true });
        assert.equal(revokedLink.response.status, 404);
      } else {
        assert.equal(quoteAfterSuccess.publicAccessTokenRevokedAt, null);
      }
    }

    await verifyStaffTerminalTransition({
      subject: "Staff acceptance transaction test",
      action: "accept",
      body: { method: "Approved after discussion" },
      expectedStatus: "Accepted"
    });
    await verifyStaffTerminalTransition({
      subject: "Staff rejection transaction test",
      action: "reject",
      body: { reason: "The customer selected another proposal." },
      expectedStatus: "Rejected"
    });
    await verifyStaffTerminalTransition({
      subject: "Staff cancellation transaction test",
      action: "cancel",
      body: { reason: "The customer no longer needs this proposal." },
      expectedStatus: "Cancelled"
    });

    const rejectedDraft = await request("/quotations", {
      method: "POST",
      body: {
        quoteDate,
        expiryDate,
        validityDays: 14,
        clientId,
        subject: "Second proposal for customer rejection test",
        taxPercentage: 5,
        discountRate: 0,
        items: [{ name: "Consulting service", description: "Remote support", qtyUnit: "HOUR", quantity: 2, unitPrice: 250 }]
      }
    });
    assert.equal(rejectedDraft.response.status, 201, JSON.stringify(rejectedDraft.payload));
    const rejectedQuotationId = rejectedDraft.payload.quotation._id;
    const rejectedSent = await request("/quotations/" + rejectedQuotationId + "/send", {
      method: "POST",
      body: { method: "Email" }
    });
    assert.equal(rejectedSent.response.status, 200, JSON.stringify(rejectedSent.payload));

    const rejectedLink = await request("/quotations/" + rejectedQuotationId + "/share-link", {
      method: "POST",
      body: {}
    });
    assert.equal(rejectedLink.response.status, 201, JSON.stringify(rejectedLink.payload));
    const rejectedToken = new URL(rejectedLink.payload.publicUrl).pathname.split("/").pop();
    const rejectedView = await request("/public/quotations/" + rejectedToken, { anonymous: true });
    assert.equal(rejectedView.response.status, 200);
    assert.equal(rejectedView.payload.quotation.status, "Viewed");

    const customerRejection = await request("/public/quotations/" + rejectedToken + "/respond", {
      method: "POST",
      anonymous: true,
      body: {
        response: "rejected",
        name: "Customer Authorised Signatory",
        note: "The proposed delivery date does not work."
      }
    });
    assert.equal(customerRejection.response.status, 200, JSON.stringify(customerRejection.payload));
    assert.equal(customerRejection.payload.quotation.status, "Rejected");
    assert.equal(customerRejection.payload.quotation.publicResponseNote, "The proposed delivery date does not work.");
    assert.equal(customerRejection.payload.canRespond, false);

    const rejectedLinkReadOnly = await request("/public/quotations/" + rejectedToken, { anonymous: true });
    assert.equal(rejectedLinkReadOnly.response.status, 200);
    assert.equal(rejectedLinkReadOnly.payload.quotation.status, "Rejected");

    const manualRevoke = await request("/quotations/" + rejectedQuotationId + "/revoke-link", {
      method: "POST",
      body: {}
    });
    assert.equal(manualRevoke.response.status, 200, JSON.stringify(manualRevoke.payload));
    assert.ok(manualRevoke.payload.quotation.publicAccessTokenRevokedAt);
    assert.equal(manualRevoke.payload.quotation.status, "Rejected",
      "Revoking a public link must not cancel or change the quotation's commercial status.");

    const manuallyRevokedView = await request("/public/quotations/" + rejectedToken, { anonymous: true });
    assert.equal(manuallyRevokedView.response.status, 404);

    const repeatedRevoke = await request("/quotations/" + rejectedQuotationId + "/revoke-link", {
      method: "POST",
      body: {}
    });
    assert.equal(repeatedRevoke.response.status, 409);

    const rejectedRevision = await request("/quotations/" + rejectedQuotationId + "/revisions", {
      method: "POST",
      body: { reason: "Customer asked for a different delivery schedule." }
    });
    assert.equal(rejectedRevision.response.status, 201, JSON.stringify(rejectedRevision.payload));
    assert.equal(rejectedRevision.payload.quotation.status, "Draft");
    const rejectedOldLink = await request("/public/quotations/" + rejectedToken, { anonymous: true });
    assert.equal(rejectedOldLink.response.status, 404, "Creating a revision revokes the previous customer link.");
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1 && ownerId) {
      await Promise.all([
        Quotation.deleteMany({ createdBy: ownerId }),
        QuotationCounter.deleteMany({ createdBy: { $in: [ownerId, otherOwnerId] } }),
        Order.deleteMany({ createdBy: ownerId }),
        StockMovement.deleteMany({ createdBy: ownerId }),
        Product.deleteMany({ createdBy: ownerId }),
        Client.deleteMany({ createdBy: ownerId }),
        ClientActivity.deleteMany({ createdBy: ownerId }),
        CalendarEvent.deleteMany({ createdBy: ownerId }),
        Profile.deleteMany({ createdBy: String(ownerId) })
      ]);
    }
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (originalPublicAppUrl === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = originalPublicAppUrl;
  }
});
