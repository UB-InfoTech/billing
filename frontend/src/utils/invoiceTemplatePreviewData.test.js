import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {INVOICE_DESIGN_PRESETS} from "./invoiceTemplateLibrary.js";
import {getInvoiceTemplatePreviewData} from "./invoiceTemplatePreviewData.js";

const require=createRequire(import.meta.url);
const {numberToWords}=require("../../../backend/utils/numberToWords.js");

function normalizeWords(value){
  return String(value??"")
    .replace(/Rupees?/gi," ")
    .replace(/-/g," ")
    .replace(/\s+/g," ")
    .trim()
    .toLowerCase();
}

function amount(value){
  const source=String(value??"");
  const digits=source.replace(/[^0-9.]/g,"");
  const parsed=Number(digits);
  if(!Number.isFinite(parsed))throw new Error("Invalid sample amount: "+source);
  return /[-−]/.test(source)?-parsed:parsed;
}

function assertMoney(actual,expected,description,tolerance=0.01){
  assert.ok(
    Math.abs(actual-expected)<=tolerance,
    description+" (expected "+expected.toFixed(2)+", received "+actual.toFixed(2)+")"
  );
}

test("sample invoice and due dates follow the preview date and a seven-day term",()=>{
  const previewDate=new Date(2026,11,12,12,0,0);
  const preview=getInvoiceTemplatePreviewData("modern-business",previewDate);
  assert.equal(preview.fields.invoice_date,"12 Dec 2026");
  assert.equal(preview.fields.due_date,"19 Dec 2026");
});

test("an invalid sample date falls back to a valid current preview date",()=>{
  const preview=getInvoiceTemplatePreviewData("modern-business",new Date("invalid"));
  assert.ok(Number.isFinite(Date.parse(preview.fields.invoice_date)));
  assert.ok(Number.isFinite(Date.parse(preview.fields.due_date)));
});
test("the amount-in-words sample matches the actual invoice total for every design",()=>{
  for(const preset of INVOICE_DESIGN_PRESETS){
    const preview=getInvoiceTemplatePreviewData(preset.key);
    const total=amount(preview.totals.grand_total);
    const expected=normalizeWords(numberToWords(total));
    const displayed=normalizeWords(preview.fields.amount_words);
    assert.equal(displayed,expected,
      preset.name+" amount-in-words text must match its printed invoice total");
  }
});

test("every ready-to-use invoice template has matching sample rows and subtotal",()=>{
  assert.equal(INVOICE_DESIGN_PRESETS.length,15);
  for(const preset of INVOICE_DESIGN_PRESETS){
    const preview=getInvoiceTemplatePreviewData(preset.key);
    assert.ok(preview.fields.invoice_no,preset.name+" needs a sample invoice number");
    assert.ok(preview.fields.customer_name,preset.name+" needs a sample customer");
    assert.ok(preview.items.length>0,preset.name+" needs sample items");
    const rowAmount=preview.items.reduce((sum,row)=>sum+amount(row.amount),0);
    assertMoney(rowAmount,amount(preview.totals.subtotal),preset.name+" item amounts must add up to the subtotal");
  }
});

test("discount, taxable value and final total reconcile for every ready-to-use design",()=>{
  for(const preset of INVOICE_DESIGN_PRESETS){
    const preview=getInvoiceTemplatePreviewData(preset.key);
    const totals=preview.totals;
    const subtotal=amount(totals.subtotal);
    const discount=amount(totals.discount);
    const taxable=amount(totals.taxable_value);
    const tax=amount(totals.cgst)+amount(totals.sgst)+amount(totals.igst)+amount(totals.cess);
    const roundOff=amount(totals.round_off);
    const grandTotal=amount(totals.grand_total);
    const paid=amount(totals.amount_paid);
    const due=amount(totals.balance_due);

    assertMoney(subtotal+discount,taxable,preset.name+" discount must reconcile to taxable value");
    assertMoney(taxable+tax+roundOff,grandTotal,preset.name+" taxes and round-off must reconcile to the invoice total");
    assertMoney(paid+due,grandTotal,preset.name+" amount paid and balance due must reconcile to the invoice total");

    if(preset.columns.some(column=>column.key==="taxable"&&column.visible!==false)){
      const displayedTaxable=preview.items.reduce((sum,row)=>sum+amount(row.taxable),0);
      assertMoney(displayedTaxable,taxable,preset.name+" displayed taxable rows must add up to taxable value",Math.max(0.5,preview.items.length*0.5));
    }
  }
});

test("industry-specific templates have unique names and stable keys",()=>{
  const keys=new Set();
  const names=new Set();
  for(const preset of INVOICE_DESIGN_PRESETS){
    assert.ok(preset.key&&preset.name&&preset.category&&preset.description);
    assert.equal(keys.has(preset.key),false,"Duplicate template key: "+preset.key);
    assert.equal(names.has(preset.name),false,"Duplicate template name: "+preset.name);
    keys.add(preset.key);
    names.add(preset.name);
  }
});


test("industry-specific presets expose useful reference columns and populated sample values",()=>{
  const expectations={
    "electronics-distribution":"Model / SKU",
    "pharma-distribution":"Batch / lot",
    "building-materials":"Grade / size",
    "professional-services":"Service code",
    "transport-logistics":"Consignment ref.",
    "food-catering":"Package code",
    "gst-wholesale":"SKU / item code",
    "modern-business":"Reference"
  };
  for(const [templateKey,label] of Object.entries(expectations)){
    const preset=INVOICE_DESIGN_PRESETS.find(item=>item.key===templateKey);
    assert.ok(preset,templateKey+" preset exists");
    const referenceColumn=preset.columns.find(column=>column.key==="designNumber");
    assert.equal(referenceColumn?.label,label,templateKey+" gives the existing reference field an industry-relevant label");
    assertMoney(preset.columns.reduce((sum,column)=>sum+Number(column.width||0),0),100,
      templateKey+" item columns must still fill exactly one table width",0.001);
    const preview=getInvoiceTemplatePreviewData(templateKey);
    assert.ok(preview.items.every(item=>String(item.designNumber||"").trim().length>0),
      templateKey+" sample items must show realistic item references");
  }
});


test("template previews expose wallet and Credit Note amounts separately from paid and due",()=>{
 const preview=getInvoiceTemplatePreviewData("modern-business");
 assert.equal(preview.fields.credit_note_adjustment,"₹ 0.00");
 assert.equal(preview.fields.wallet_credit_applied,"₹ 0.00");
 assert.equal(preview.totals.credit_note_adjustment,"₹ 0.00");
 assert.equal(preview.totals.wallet_credit_applied,"₹ 0.00");
 assert.equal(amount(preview.totals.grand_total),amount(preview.totals.amount_paid)+amount(preview.totals.balance_due));
});


test("every template exposes separate shipping and other charge values in its field and totals previews", () => {
  for (const preset of INVOICE_DESIGN_PRESETS) {
    const preview = getInvoiceTemplatePreviewData(preset.key);
    assert.equal(preview.fields.shipping_charges, "₹ 0.00", preset.name);
    assert.equal(preview.fields.other_charges, "₹ 0.00", preset.name);
    assert.equal(preview.totals.shipping_charges, "₹ 0.00", preset.name);
    assert.equal(preview.totals.other_charges, "₹ 0.00", preset.name);
  }
});
