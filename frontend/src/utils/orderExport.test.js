import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getInvoiceExportQuantitySummary} from "./orderExport.js";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");

test("invoice export preserves fractional quantities and cuts",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"PCS",quantity:2.5,shortPcs:0.5,cut:0.25},
    {qtyUnit:"PCS",quantity:1.25,shortPcs:2,cut:0.5}
  ]);

  assert.deepEqual(summary,{
    Qty:3.75,
    Cut:0.75,
    PCS_Billable_Qty:2,
    PCS_Short_Qty:1.75,
    MTR_Pieces:0,
    MTR_Gross:0,
    MTR_Short:0,
    MTR_Billable:0
  });
});

test("invoice export separates metre gross, short and billable totals from piece counts",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"MTR",quantity:3,cut:1.5,MTR:4.5,shortPcs:0.25},
    {qtyUnit:"MTR",quantity:1,cut:0.75,shortPcs:2}
  ]);

  assert.deepEqual(summary,{
    Qty:4,
    Cut:2.25,
    PCS_Billable_Qty:0,
    PCS_Short_Qty:0,
    MTR_Pieces:4,
    MTR_Gross:5.25,
    MTR_Short:1,
    MTR_Billable:4.25
  });
});

test("invoice export derives missing metre totals from piece quantity and cut",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"MTR",quantity:2.5,cut:1.25,shortPcs:0.5}
  ]);

  assert.equal(summary.MTR_Pieces,2.5);
  assert.equal(summary.MTR_Gross,3.125);
  assert.equal(summary.MTR_Short,0.5);
  assert.equal(summary.MTR_Billable,2.625);
});

test("invoice export treats negative, missing and non-finite item quantities as zero",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"PCS",quantity:-3,shortPcs:2,cut:"invalid"},
    {qtyUnit:"MTR",quantity:Infinity,cut:4,MTR:NaN,shortPcs:-1},
    null,
    {}
  ]);

  assert.deepEqual(summary,{
    Qty:0,
    Cut:4,
    PCS_Billable_Qty:0,
    PCS_Short_Qty:0,
    MTR_Pieces:0,
    MTR_Gross:0,
    MTR_Short:0,
    MTR_Billable:0
  });
});

test("empty invoices export stable numeric quantity columns",()=>{
  assert.deepEqual(getInvoiceExportQuantitySummary(),{
    Qty:0,
    Cut:0,
    PCS_Billable_Qty:0,
    PCS_Short_Qty:0,
    MTR_Pieces:0,
    MTR_Gross:0,
    MTR_Short:0,
    MTR_Billable:0
  });
});

test("Orders Excel export uses the shared mixed-unit quantity summary",()=>{
  assert.ok(orderPage.includes('import {getInvoiceExportQuantitySummary} from "../utils/orderExport.js";'));
  assert.ok(orderPage.includes("...getInvoiceExportQuantitySummary(order.subOrders)"));
  assert.ok(!orderPage.includes("parseInt(subOrder.quantity)"));
  assert.ok(!orderPage.includes("parseInt(subOrder.cut)"));
});
