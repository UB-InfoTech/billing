const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

const template=fs.readFileSync(path.join(__dirname,"../public/reciptTable.html"),"utf8");
const route=fs.readFileSync(path.join(__dirname,"../routes/orderRoutes2.js"),"utf8");

test("payment receipt includes a readable receipt number and clear financial summary",()=>{
  assert.match(template,/<title>Payment Receipt - VpaymentId<\/title>/);
  assert.match(template,/Receipt No\. VpaymentId/);
  assert.match(route,/const receiptNumber="RCPT-"\+String\(payment\._id\)\.slice\(-8\)\.toUpperCase\(\)/);
  for(const field of ["VamountReceived","VorderFinalRevenue","VpreviousDue","VbalanceAfterPayment","VamountInWords"]){
    assert.ok(template.includes(field),field+" should appear in the receipt.");
  }
});

test("payment receipt supports the verified organization logo and complete profile details",()=>{
  assert.ok(template.includes("VcompanyLogo"));
  assert.ok(template.includes("VcompanyTaxIds"));
  assert.ok(template.includes("VcompanyEmail"));
  assert.ok(template.includes("VcompanyWebsite"));
  assert.ok(route.includes("getPublicOrganizationLogoUrl(profile.logoUrl,userId(req))"));
  assert.ok(route.includes("invoiceEscape(companyLogoUrl)"));
  assert.ok(route.includes("profile.addressLine2"));
  assert.ok(route.includes("profile.district"));
});

test("payment receipt layout adapts to phone width and remains A4 printable",()=>{
  assert.ok(template.includes("@page{size:A4;margin:10mm}"));
  assert.ok(template.includes("@media(max-width:640px)"));
  assert.ok(template.includes(".balance{grid-template-columns:minmax(0,1fr);gap:8px}"));
  assert.ok(template.includes("@media print"));
  assert.ok(template.includes("break-inside:avoid"));
});
