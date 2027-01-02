const test = require("node:test");
const assert = require("node:assert/strict");
const Quotation = require("../models/Quotation");
const {
  buildPublicQuotationUrl,
  createPublicQuotationTokenRecord,
  hashPublicQuotationToken,
  isValidPublicQuotationToken,
  publicQuotationPayload
} = require("../utils/quotationPublicAccess");

function withPublicAppUrl(value, callback) {
  const original = process.env.PUBLIC_APP_URL;
  if (value === undefined) delete process.env.PUBLIC_APP_URL;
  else process.env.PUBLIC_APP_URL = value;
  try {
    return callback();
  } finally {
    if (original === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = original;
  }
}

test("public quotation tokens are high-entropy URL-safe values and only their hashes are stored", () => {
  const first = createPublicQuotationTokenRecord();
  const second = createPublicQuotationTokenRecord();

  assert.equal(first.token.length, 43);
  assert.equal(isValidPublicQuotationToken(first.token), true);
  assert.equal(first.tokenHash, hashPublicQuotationToken(first.token));
  assert.match(first.tokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(first.token, second.token);
  assert.notEqual(first.tokenHash, second.tokenHash);
  assert.equal(isValidPublicQuotationToken("not-a-public-token"), false);
});

test("public links require an explicitly configured safe application URL", () => {
  withPublicAppUrl(undefined, () => {
    assert.equal(buildPublicQuotationUrl("A".repeat(43)), null);
  });
  withPublicAppUrl("javascript:alert(1)", () => {
    assert.equal(buildPublicQuotationUrl("A".repeat(43)), null);
  });
  withPublicAppUrl("https://user:pass@billing.example.test", () => {
    assert.equal(buildPublicQuotationUrl("A".repeat(43)), null);
  });
  withPublicAppUrl("https://billing.example.test/?next=evil", () => {
    assert.equal(buildPublicQuotationUrl("A".repeat(43)), null);
  });
  withPublicAppUrl("https://billing.example.test/app/", () => {
    assert.equal(
      buildPublicQuotationUrl("A".repeat(43)),
      "https://billing.example.test/app/quotation/" + "A".repeat(43)
    );
  });
});

test("customer portal serializer exposes commercial details but never internal accounting or identity", () => {
  const result = publicQuotationPayload({
    quoteNumber: "QT-00001",
    status: "Sent",
    showSignature: true,
    signatureLabel: "Sales Director",
    createdBy: new (require("mongoose").Types.ObjectId)("0123456789abcdef01234567"),
    clientId: "private-client-id",
    internalNotes: "Staff-only margin discussion.",
    customFields: { margin: 42 },
    emailSendingToken: "private-send-token",
    publicAccessTokenHash: "private-hash",
    documentDesign: { enabled: true, templates: [{ id: "private-layout" }] },
    customerSnapshot: {
      displayName: "Customer",
      email: "private@example.test",
      phone: "9876543210",
      billingAddress: "Surat",
      gstNumber: "24ABCDE1234F1Z5"
    },
    businessSnapshot: {
      companyName: "Supplier",
      contactPerson: "Accounts Manager",
      bankName: "HDFC Bank",
      accountNo: "123456789012",
      branchName: "Ring Road, Surat",
      ifsc: "HDFC0000123",
      logoUrl: "/uploads/organization-logos/0123456789abcdef01234567-89abcdef0123456789abcdef.png"
    },
    items: [{
      productId: "private-product-id",
      name: "Material",
      quantity: 2,
      unitPrice: 100,
      amount: 200
    }],
    subTotal: 200,
    taxableValue: 200,
    grandTotal: 200
  });

  assert.equal(result.quoteNumber, "QT-00001");
  assert.equal(result.hasCustomPrintDesign,true);
  assert.equal(Object.hasOwn(result,"documentDesign"),false,
    "the public payload may expose design availability but never the saved design itself");
  assert.equal(result.customer.displayName, "Customer");
  assert.equal(result.showSignature, true);
  assert.equal(result.signatureLabel, "Sales Director");
  assert.equal(result.business.contactPerson, "Accounts Manager");
  assert.equal(result.items[0].name, "Material");
  assert.equal(result.business.logoUrl, "/uploads/organization-logos/0123456789abcdef01234567-89abcdef0123456789abcdef.png");
  for(const field of ["bankName","accountNo","branchName","ifsc"]){
    assert.equal(Object.hasOwn(result.business,field),false,
      "bank information is exposed only when the supplier deliberately places it in the quotation document: "+field);
  }
  for (const field of [
    "createdBy", "clientId", "internalNotes", "customFields",
    "emailSendingToken", "publicAccessTokenHash", "rejectionReason"
  ]) assert.equal(Object.hasOwn(result, field), false, field);
  for (const field of ["email", "phone"]) {
    assert.equal(Object.hasOwn(result.customer, field), false, field);
  }
  assert.equal(Object.hasOwn(result.items[0], "productId"), false);
});

test("production customer links reject insecure HTTP application URLs", () => {
  const previousEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    withPublicAppUrl("http://billing.example.test", () => {
      assert.equal(buildPublicQuotationUrl("A".repeat(43)), null);
    });
    withPublicAppUrl("https://billing.example.test", () => {
      assert.equal(buildPublicQuotationUrl("A".repeat(43)), "https://billing.example.test/quotation/" + "A".repeat(43));
    });
  } finally {
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
  }
});

test("customer-safe quotation payload never returns a logo URL owned by another account", () => {
  const result = publicQuotationPayload({
    quoteNumber: "QT-00002",
    createdBy: new (require("mongoose").Types.ObjectId)("0123456789abcdef01234567"),
    businessSnapshot: {
      companyName: "Supplier",
      logoUrl: "https://tracker.example.test/track.gif"
    }
  });
  assert.equal(result.business.logoUrl, "");
});

test("public quotation links do not reveal even a masked customer email unless verification is required", () => {
  const result = publicQuotationPayload({
    quoteNumber: "QT-00003",
    requireEmailVerification: false,
    customerSnapshot: { displayName: "Customer", email: "private@example.test" }
  });
  assert.equal(result.requiresEmailVerification, false);
  assert.equal(result.customerEmailHint, "");
});

test("the quotation schema hides the token hash and indexes it uniquely", () => {
  const hash = Quotation.schema.path("publicAccessTokenHash");
  assert.equal(hash.options.select, false);
  assert.equal(hash.options.default, undefined);
  const index = Quotation.schema.indexes().find(([keys, options]) =>
    keys.publicAccessTokenHash === 1 && options.name === "unique_quotation_public_access_token"
  );
  assert.ok(index);
  assert.equal(index[1].unique, true);
  const activityIndex = Quotation.schema.indexes().find(([keys, options]) =>
    keys.createdBy === 1 && keys.clientId === 1 &&
    keys.updatedAt === -1 && keys.createdAt === -1 &&
    options.name === "quotation_customer_activity_lookup"
  );
  assert.ok(activityIndex, "the customer timeline lookup should have a tenant-scoped compound index");
  const expiryIndex = Quotation.schema.indexes().find(([keys, options]) =>
    keys.createdBy === 1 && keys.isCurrentRevision === 1 &&
    keys.status === 1 && keys.expiryDate === 1 &&
    options.name === "quotation_due_expiry_lookup"
  );
  assert.ok(expiryIndex, "the expiry sweep should use a tenant-scoped compound index");
  for (const field of [
    "publicResponseOtpChallengeHash",
    "publicResponseOtpHash",
    "publicResponseOtpExpiresAt",
    "publicResponseOtpAttempts",
    "publicResponseOtpLastSentAt",
    "publicResponseOtpVerifiedAt"
  ]) {
    assert.equal(Quotation.schema.path(field).options.select, false, field + " must be excluded from default queries");
  }
  assert.equal(Quotation.schema.path("requireEmailVerification").defaultValue, false);
});
