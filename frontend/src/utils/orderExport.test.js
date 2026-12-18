import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getInvoiceExportQuantitySummary} from "./orderExport.js";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const EMPTY_QUANTITY_SUMMARY={
  Qty:0,Cut:0,
  PCS_Billable_Qty:0,PCS_Short_Qty:0,
  BOX_Billable_Qty:0,BOX_Short_Qty:0,
  UNT_Billable_Qty:0,UNT_Short_Qty:0,
  OTHER_Billable_Qty:0,OTHER_Short_Qty:0,
  Other_Unit_MTR:0,MTR_Pieces:0,MTR_Gross:0,MTR_Short:0,MTR_Billable:0
};

test("invoice export preserves fractional quantities and cuts",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"PCS",quantity:2.5,shortPcs:0.5,cut:0.25},
    {qtyUnit:"PCS",quantity:1.25,shortPcs:2,cut:0.5}
  ]);

  assert.deepEqual(summary,{
    ...EMPTY_QUANTITY_SUMMARY,
    Qty:3.75,
    Cut:0.75,
    PCS_Billable_Qty:2,
    PCS_Short_Qty:1.75,
    Other_Unit_MTR:1.25
  });
});

test("invoice export keeps BOX, UNT and other units separate from pieces",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"BOX",quantity:4.5,shortPcs:0.5},
    {qtyUnit:"UNT",quantity:3.25,shortPcs:1},
    {qtyUnit:"ROLL",quantity:2,shortPcs:0.25}
  ]);

  assert.deepEqual(summary,{
    ...EMPTY_QUANTITY_SUMMARY,
    Qty:9.75,
    BOX_Billable_Qty:4,
    BOX_Short_Qty:0.5,
    UNT_Billable_Qty:2.25,
    UNT_Short_Qty:1,
    OTHER_Billable_Qty:1.75,
    OTHER_Short_Qty:0.25
  });
});

test("invoice export separates metre gross, short and billable totals from piece counts",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"MTR",quantity:3,cut:1.5,MTR:4.5,shortPcs:0.25},
    {qtyUnit:"MTR",quantity:1,cut:0.75,shortPcs:2}
  ]);

  assert.deepEqual(summary,{
    ...EMPTY_QUANTITY_SUMMARY,
    Qty:4,
    Cut:2.25,
    MTR_Pieces:4,
    MTR_Gross:5.25,
    MTR_Short:1,
    MTR_Billable:4.25
  });
});

test("PCS, BOX and UNT items retain their informational fabric-length measurement",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"PCS",quantity:2.5,cut:1.25},
    {qtyUnit:"BOX",quantity:2,cut:0.5},
    {qtyUnit:"UNT",quantity:1,cut:0.25}
  ]);

  assert.equal(summary.Other_Unit_MTR,4.375);
  assert.equal(summary.MTR_Billable,0);
  assert.equal(summary.PCS_Billable_Qty,2.5);
  assert.equal(summary.BOX_Billable_Qty,2);
  assert.equal(summary.UNT_Billable_Qty,1);
});

test("invoice export derives non-metre fabric length when stored MTR is zero",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"PCS",quantity:4,cut:2,MTR:0},
    {qtyUnit:"BOX",quantity:2.5,cut:0.5,MTR:"0"},
    {qtyUnit:"UNT",quantity:3,cut:4,MTR:10}
  ]);

  assert.equal(summary.Other_Unit_MTR,19.25);
});

test("invoice export derives metre totals when stored MTR is zero",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"MTR",quantity:2.5,cut:1.25,MTR:0,shortPcs:0.5}
  ]);

  assert.equal(summary.MTR_Pieces,2.5);
  assert.equal(summary.MTR_Gross,3.125);
  assert.equal(summary.MTR_Short,0.5);
  assert.equal(summary.MTR_Billable,2.625);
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

test("invoice export falls back to piece quantity and cut when stored metres are invalid",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"MTR",quantity:2,cut:1.75,MTR:"invalid",shortPcs:0.25}
  ]);

  assert.equal(summary.MTR_Gross,3.5);
  assert.equal(summary.MTR_Short,0.25);
  assert.equal(summary.MTR_Billable,3.25);
});

test("invoice export treats negative, missing and non-finite item quantities as zero",()=>{
  const summary=getInvoiceExportQuantitySummary([
    {qtyUnit:"PCS",quantity:-3,shortPcs:2,cut:"invalid"},
    {qtyUnit:"MTR",quantity:Infinity,cut:4,MTR:NaN,shortPcs:-1},
    null,
    {}
  ]);

  assert.deepEqual(summary,{
    ...EMPTY_QUANTITY_SUMMARY,
    Cut:4
  });
});

test("empty invoices export stable numeric quantity columns",()=>{
  assert.deepEqual(getInvoiceExportQuantitySummary(),EMPTY_QUANTITY_SUMMARY);
});

test("Orders Excel export uses the shared mixed-unit quantity summary",()=>{
  assert.ok(orderPage.includes('import {getInvoiceExportQuantitySummary} from "../utils/orderExport.js";'));
  assert.ok(orderPage.includes("...getInvoiceExportQuantitySummary(order.subOrders)"));
  assert.ok(!orderPage.includes("parseInt(subOrder.quantity)"));
  assert.ok(!orderPage.includes("parseInt(subOrder.cut)"));
});
