import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {formatInvoiceItemSummary} from "./invoiceItemSummary.js";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("invoice item summary uses the same billable quantity and amount as invoice totals",()=>{
  assert.deepEqual(formatInvoiceItemSummary({
    billableQty:12.5,
    unit:"MTR",
    amount:3125
  },250),{
    quantity:"12.5 MTR",
    rateLabel:"Rate / MTR",
    rate:"₹250.00",
    amount:"₹3,125.00",
    isCalculated:true
  });
});

test("invoice item amounts use Indian digit grouping and never display invalid numeric values",()=>{
  assert.deepEqual(formatInvoiceItemSummary({
    billableQty:1000,
    unit:"PCS",
    amount:125000
  },125),{
    quantity:"1,000 PCS",
    rateLabel:"Rate / PCS",
    rate:"₹125.00",
    amount:"₹1,25,000.00",
    isCalculated:true
  });
  assert.equal(formatInvoiceItemSummary({billableQty:Infinity,unit:"PCS",amount:NaN},"not a price").isCalculated,false);
});

test("zero quantity or rate is explained instead of appearing as a completed calculation",()=>{
  const summary=formatInvoiceItemSummary({billableQty:0,unit:"PCS",amount:0},0);
  assert.equal(summary.quantity,"0 PCS");
  assert.equal(summary.amount,"₹0.00");
  assert.equal(summary.isCalculated,false);
});

test("each invoice item displays its billable quantity, rate and calculated line amount",()=>{
  assert.ok(orderPage.includes("formatInvoiceItemSummary(orderTotals.lines[index],order.unitPrice)"));
  assert.ok(orderPage.includes("Billable quantity"));
  assert.ok(orderPage.includes("{lineSummary.rateLabel}"));
  assert.ok(orderPage.includes("{lineSummary.amount}"));
  assert.ok(orderPage.includes("lineSummary.isCalculated"));
});

test("item amount summary adapts to narrow phone screens",()=>{
  assert.match(stylesheet,/\.invoice-item-line-summary\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(stylesheet,/\.invoice-item-summary-total\{grid-column:1\/-1/);
});
