import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {formatInvoiceItemSummary} from "./invoiceItemSummary.js";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("invoice item summary uses the same billable quantity and amount as invoice totals",()=>{
  assert.deepEqual(formatInvoiceItemSummary({
    billableQty:119,
    grossQuantity:120,
    sourceQuantity:10,
    cut:12,
    shortQuantity:1,
    unit:"MTR",
    amount:29750
  },250),{
    quantity:"119 MTR",
    rateLabel:"Rate / MTR",
    rate:"₹250.00",
    amount:"₹29,750.00",
    calculation:"10 PCS × 12 MTR = 120 MTR",
    deduction:"120 MTR − 1 MTR short = 119 MTR",
    amountCalculation:"119 MTR × ₹250.00 = ₹29,750.00",
    isCalculated:true
  });
});

test("invoice item amounts use Indian digit grouping and never display invalid numeric values",()=>{
  assert.deepEqual(formatInvoiceItemSummary({
    billableQty:998,
    grossQuantity:1000,
    shortQuantity:2,
    unit:"PCS",
    amount:124750
  },125),{
    quantity:"998 PCS",
    rateLabel:"Rate / PCS",
    rate:"₹125.00",
    amount:"₹1,24,750.00",
    calculation:"1,000 PCS",
    deduction:"1,000 PCS − 2 PCS short = 998 PCS",
    amountCalculation:"998 PCS × ₹125.00 = ₹1,24,750.00",
    isCalculated:true
  });
  assert.equal(formatInvoiceItemSummary({billableQty:Infinity,unit:"PCS",amount:NaN},"not a price").isCalculated,false);
});

test("zero quantity remains incomplete while a zero-priced non-empty line is still calculated",()=>{
  const summary=formatInvoiceItemSummary({billableQty:0,unit:"PCS",amount:0},0);
  assert.equal(summary.quantity,"0 PCS");
  assert.equal(summary.amount,"₹0.00");
  assert.equal(summary.amountCalculation,"");
  assert.equal(summary.isCalculated,false);
  assert.equal(formatInvoiceItemSummary({grossQuantity:5,billableQty:5,unit:"PCS",amount:0},0).isCalculated,true);
});

test("each invoice item displays its billable quantity, rate and calculated line amount",()=>{
  assert.ok(orderPage.includes("formatInvoiceItemSummary(orderTotals.lines[index],order.unitPrice)"));
  assert.ok(orderPage.includes("Billable quantity"));
  assert.ok(orderPage.includes("{lineSummary.rateLabel}"));
  assert.ok(orderPage.includes("{lineSummary.amount}"));
  assert.ok(orderPage.includes("{lineSummary.amountCalculation}"));
  assert.ok(orderPage.includes("lineSummary.isCalculated"));
});

test("item amount summary adapts to narrow phone screens",()=>{
  assert.match(stylesheet,/\.invoice-item-line-summary\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(stylesheet,/\.invoice-item-summary-total\{grid-column:1\/-1/);
});
