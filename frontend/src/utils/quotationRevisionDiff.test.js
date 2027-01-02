import test from "node:test";
import assert from "node:assert/strict";
import { buildQuotationRevisionComparison } from "./quotationRevisionDiff.js";

const previous = {
  subject: "Fabric supply",
  referenceNumber: "ENQ-001",
  projectReference: "PROJECT-RED",
  enquiryReference: "CALL-21",
  quoteDate: "2026-12-01T00:00:00.000Z",
  expiryDate: "2026-12-15T00:00:00.000Z",
  paymentTerms: "30",
  currency: "INR",
  customerSnapshot: {
    displayName: "Old Customer Name",
    contactName: "Old Contact",
    billingAddress: "Old Road, Surat",
    shippingAddress: "Old Delivery Road",
    gstNumber: "24AAAAA1111A1Z1"
  },
  items: [
    { name: "Cotton fabric", sku: "FAB-01", description: "Blue", quantity: 10, qtyUnit: "MTR", unitPrice: 100, amount: 1000 }
  ],
  taxPercentage: 5,
  discountRate: 0,
  subTotal: 1000,
  discountAmount: 0,
  taxAmount: 50,
  shippingCharges: 50,
  otherCharges: 0,
  roundOff: 0,
  grandTotal: 1100,
  termsAndConditions: ["Payment within 30 days"],
  pageSize: "A4",
  orientation: "portrait",
  customerNotes: "Delivery in December",
  internalNotes: "Private staff margin discussion."
};

const current = {
  ...previous,
  subject: "Fabric supply - revised",
  paymentTerms: "60",
  customerSnapshot: {
    ...previous.customerSnapshot,
    displayName: "New Customer Name",
    shippingAddress: "New Delivery Road"
  },
  items: [
    { name: "Cotton fabric", sku: "FAB-01", description: "Blue", quantity: 12, qtyUnit: "MTR", unitPrice: 110, amount: 1320 },
    { name: "Dyeing service", sku: "SRV-02", description: "Custom dye", quantity: 1, qtyUnit: "JOB", unitPrice: 200, amount: 200 }
  ],
  taxPercentage: 18,
  discountRate: 5,
  subTotal: 1520,
  discountAmount: 76,
  taxAmount: 259.92,
  shippingCharges: 75,
  otherCharges: 25,
  roundOff: 0.08,
  grandTotal: 1804,
  termsAndConditions: ["Payment within 60 days", "Delivery after approval"],
  pageSize: "A5",
  orientation: "landscape",
  customerNotes: "Delivery in January",
  internalNotes: "Different private margin discussion."
};

test("revision comparison highlights customer, item, tax, charges, terms and document changes", () => {
  const rows = buildQuotationRevisionComparison(previous, current);
  const labels = rows.map(row => row.label);
  for (const label of [
    "Customer", "Subject", "Payment terms", "Item 1", "Item 2",
    "Tax rate", "Discount rate", "Subtotal", "Discount", "Tax",
    "Shipping charges", "Other charges", "Round-off", "Quotation total",
    "Terms and conditions", "Page layout", "Customer-facing notes"
  ]) assert.ok(labels.includes(label), label);
  const amount = rows.find(row => row.label === "Quotation total");
  assert.match(amount.before, /1,100\.00/);
  assert.match(amount.after, /1,804\.00/);
});

test("a currency-only change appears in the comparison even when numeric amounts are unchanged", () => {
  const rows = buildQuotationRevisionComparison(
    { ...previous, currency: "INR", grandTotal: 1000, subTotal: 1000 },
    { ...previous, currency: "USD", grandTotal: 1000, subTotal: 1000 }
  );
  const labels = rows.map(row => row.label);
  assert.ok(labels.includes("Currency"));
  assert.ok(labels.includes("Subtotal"));
  assert.ok(labels.includes("Quotation total"));
  assert.match(rows.find(row => row.label === "Subtotal").before, /₹/);
  assert.match(rows.find(row => row.label === "Subtotal").after, /\$/);
});

test("switching between intra-state and inter-state supply shows the GST component changes", () => {
  const rows = buildQuotationRevisionComparison(
    { ...previous, isInterStateSupply: false, cgstAmount: 25, sgstAmount: 25, igstAmount: 0, taxAmount: 50 },
    { ...previous, isInterStateSupply: true, cgstAmount: 0, sgstAmount: 0, igstAmount: 180, taxAmount: 180 }
  );
  const byLabel = new Map(rows.map(row => [row.label, row]));
  assert.equal(byLabel.get("Tax method").before, "CGST + SGST");
  assert.equal(byLabel.get("Tax method").after, "IGST");
  assert.ok(byLabel.has("CGST"));
  assert.ok(byLabel.has("SGST"));
  assert.ok(byLabel.has("IGST"));
  assert.notEqual(byLabel.get("CGST").before, byLabel.get("CGST").after);
  assert.notEqual(byLabel.get("IGST").before, byLabel.get("IGST").after);
});

test("comparison omits fields that did not change and never exposes internal notes", () => {
  const rows = buildQuotationRevisionComparison(previous, {
    ...previous,
    internalNotes: "A changed private note that must never appear in comparisons."
  });
  assert.deepEqual(rows, []);
  assert.ok(!JSON.stringify(rows).includes("internalNotes"));
  assert.ok(!JSON.stringify(rows).includes("Private staff margin"));
});

test("comparison shows a change to the selected quotation design", () => {
  const rows = buildQuotationRevisionComparison(
    { ...previous, documentTemplate: "textile-wholesale" },
    { ...previous, documentTemplate: "professional-services" }
  );
  const design = rows.find(row => row.label === "Document design");
  assert.ok(design);
  assert.equal(design.before, "Textile wholesale");
  assert.equal(design.after, "Professional services");
});

test("comparison handles removed items and missing revision inputs", () => {
  const rows = buildQuotationRevisionComparison(previous, {
    ...previous,
    items: []
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, "Item 1");
  assert.notEqual(rows[0].before, "—");
  assert.equal(rows[0].after, "—");
  assert.deepEqual(buildQuotationRevisionComparison(null, previous), []);
  assert.deepEqual(buildQuotationRevisionComparison(previous, null), []);
});

test("supplier and customer snapshot fields appear in revision comparison", () => {
  const rows = buildQuotationRevisionComparison(
    {
      ...previous,
      customerSnapshot: { ...previous.customerSnapshot, email: "old@example.test" },
      businessSnapshot: { companyName: "Old Supplier", gstin: "24OLD", city: "Surat", state: "Gujarat", stateCode: "24" }
    },
    {
      ...previous,
      customerSnapshot: { ...previous.customerSnapshot, email: "new@example.test" },
      businessSnapshot: { companyName: "New Supplier", gstin: "24NEW", city: "Vadodara", state: "Gujarat", stateCode: "24" }
    }
  );
  const byLabel = new Map(rows.map(row => [row.label, row]));
  assert.equal(byLabel.get("Email").before, "old@example.test");
  assert.equal(byLabel.get("Email").after, "new@example.test");
  assert.equal(byLabel.get("Business name").before, "Old Supplier");
  assert.equal(byLabel.get("Business name").after, "New Supplier");
  assert.equal(byLabel.get("Supplier GSTIN").after, "24NEW");
  assert.equal(byLabel.get("Business location").before, "Surat, Gujarat, 24");
  assert.equal(byLabel.get("Business location").after, "Vadodara, Gujarat, 24");
});

test("supplier bank snapshot changes appear in revision history comparisons",()=>{
  const rows=buildQuotationRevisionComparison(
    {
      ...previous,
      businessSnapshot:{
        companyName:"Sample Supplier",
        bankName:"HDFC Bank",
        accountNo:"123456789012",
        branchName:"Ring Road, Surat",
        ifsc:"HDFC0000123"
      }
    },
    {
      ...previous,
      businessSnapshot:{
        companyName:"Sample Supplier",
        bankName:"ICICI Bank",
        accountNo:"987654321000",
        branchName:"Adajan, Surat",
        ifsc:"ICIC0000987"
      }
    }
  );
  const byLabel=new Map(rows.map(row=>[row.label,row]));
  assert.equal(byLabel.get("Bank name").before,"HDFC Bank");
  assert.equal(byLabel.get("Bank name").after,"ICICI Bank");
  assert.equal(byLabel.get("Account number").before,"123456789012");
  assert.equal(byLabel.get("Account number").after,"987654321000");
  assert.equal(byLabel.get("Bank branch").before,"Ring Road, Surat");
  assert.equal(byLabel.get("Bank branch").after,"Adajan, Surat");
  assert.equal(byLabel.get("IFSC").before,"HDFC0000123");
  assert.equal(byLabel.get("IFSC").after,"ICIC0000987");
});

test("comparison does not expose unchanged supplier bank fields",()=>{
  const rows=buildQuotationRevisionComparison(
    {...previous,businessSnapshot:{bankName:"HDFC Bank",accountNo:"123456789012"}},
    {...previous,businessSnapshot:{bankName:"HDFC Bank",accountNo:"123456789012"}}
  );
  assert.equal(rows.some(row=>["Bank name","Account number","Bank branch","IFSC"].includes(row.label)),false);
});

test("comparison identifies custom print layout changes even when element counts remain the same",()=>{
  const previousDesign={
    enabled:true,
    activeTemplateId:"template-one",
    templates:[{
      id:"template-one",name:"Executive quotation",pageSize:"A4",orientation:"portrait",
      blocks:[{id:"business",type:"field",fieldKey:"company_name",x:5,y:5,w:40,h:6}]
    }]
  };
  const currentDesign={
    enabled:true,
    activeTemplateId:"template-one",
    templates:[{
      id:"template-one",name:"Executive quotation",pageSize:"A4",orientation:"portrait",
      blocks:[{id:"business",type:"field",fieldKey:"company_name",x:12,y:8,w:52,h:6}]
    }]
  };
  const rows=buildQuotationRevisionComparison(
    {...previous,documentDesign:previousDesign},
    {...previous,documentDesign:currentDesign}
  );
  const layout=rows.find(row=>row.label==="Custom print layout");
  assert.ok(layout);
  assert.match(layout.before,/Executive quotation · A4 portrait · 1 elements \(previous layout\)/);
  assert.match(layout.after,/Executive quotation · A4 portrait · 1 elements \(updated layout\)/);
});

test("an unchanged custom print design does not add a revision comparison row",()=>{
  const design={
    enabled:true,
    activeTemplateId:"template-one",
    templates:[{id:"template-one",name:"Executive quotation",pageSize:"A4",orientation:"portrait",blocks:[]}]
  };
  const rows=buildQuotationRevisionComparison(
    {...previous,documentDesign:design},
    {...previous,documentDesign:design}
  );
  assert.equal(rows.some(row=>row.label==="Custom print layout"),false);
});

test("comparison formats each version using the currency saved on that version", () => {
  const rows = buildQuotationRevisionComparison(
    { ...previous, currency: "INR" },
    { ...previous, currency: "USD", grandTotal: 1250 }
  );
  const total = rows.find(row => row.label === "Quotation total");
  assert.match(total.before, /₹/);
  assert.match(total.after, /\$/);
  assert.ok(rows.some(row => row.label === "Currency"));
});

test("comparison reports only meaningful numeric changes rounded to paise", () => {
  const rows = buildQuotationRevisionComparison(
    { ...previous, grandTotal: 100.001 },
    { ...previous, grandTotal: 100.004 }
  );
  assert.deepEqual(rows, []);
});
