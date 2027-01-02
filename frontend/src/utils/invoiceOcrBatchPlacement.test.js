import test from "node:test";
import assert from "node:assert/strict";
import {planInvoiceOcrBatchPlacement} from "./invoiceOcrBatchPlacement.js";

const printedBox=(x,y,w=18,h=4)=>({kind:"printed",x,y,w,h});
const row=(id,fieldKey,box,confidence=80,applyToDesign=true)=>({
 id,selectedField:fieldKey,valueBox:box,confidence,applyToDesign
});

test("only explicitly selected fields with printed value positions are batch placed",()=>{
 const plan=planInvoiceOcrBatchPlacement([
  row("invoice","invoice_no",printedBox(70,8),92,true),
  row("customer","customer_name",printedBox(8,30,32),86,false),
  row("date","invoice_date",{kind:"estimated",x:70,y:14,w:18,h:4},78,true),
  row("total","grand_total",null,88,true)
 ],[],80);
 assert.deepEqual(plan.placements.map(item=>item.fieldKey),["invoice_no"]);
 assert.equal(plan.selectedCount,3);
 assert.equal(plan.skipped.estimatedPosition,1);
 assert.equal(plan.skipped.missingPrintedValue,1);
});

test("existing fields and duplicate OCR matches are never placed twice",()=>{
 const plan=planInvoiceOcrBatchPlacement([
  row("first","invoice_no",printedBox(70,8),65),
  row("better","invoice_no",printedBox(70,12),95),
  row("customer","customer_name",printedBox(8,30),82)
 ],[{id:"already-there",type:"field",fieldKey:"customer_name"}],80);
 assert.deepEqual(plan.placements.map(item=>item.fieldKey),["invoice_no"]);
 assert.equal(plan.placements[0].lineId,"better");
 assert.equal(plan.skipped.duplicate,1);
 assert.equal(plan.skipped.alreadyPresent,1);
});

test("batch placement respects the configured element limit",()=>{
 const lines=[
  row("a","invoice_no",printedBox(70,8)),
  row("b","invoice_date",printedBox(70,14)),
  row("c","due_date",printedBox(70,20))
 ];
 const blocks=Array.from({length:78},(_,index)=>({id:"existing-"+index,type:"text"}));
 const plan=planInvoiceOcrBatchPlacement(lines,blocks,80);
 assert.deepEqual(plan.placements.map(item=>item.fieldKey),["invoice_no","invoice_date"]);
 assert.equal(plan.available,2);
 assert.equal(plan.skipped.elementLimit,1);
});

test("invalid and out-of-page OCR rectangles are not placed",()=>{
 const plan=planInvoiceOcrBatchPlacement([
  row("negative","invoice_no",{kind:"printed",x:-1,y:5,w:18,h:4}),
  row("overflow","invoice_date",{kind:"printed",x:90,y:5,w:18,h:4}),
  row("zero","due_date",{kind:"printed",x:60,y:5,w:0,h:4})
 ],[],80);
 assert.equal(plan.placements.length,0);
 assert.equal(plan.skipped.invalidPosition,3);
});

test("an empty selection produces no placements",()=>{
 const plan=planInvoiceOcrBatchPlacement([
  row("a","invoice_no",printedBox(70,8),90,false)
 ],[],80);
 assert.equal(plan.selectedCount,0);
 assert.deepEqual(plan.placements,[]);
});


test("checked OCR fields restore hidden existing fields without using another element slot",()=>{
 const blocks=[
  {id:"hidden-invoice",type:"field",fieldKey:"invoice_no",visible:false},
  ...Array.from({length:79},(_,index)=>({id:"existing-"+index,type:"text"}))
 ];
 const plan=planInvoiceOcrBatchPlacement([
  row("ocr-invoice","invoice_no",printedBox(70,8),95)
 ],blocks,80);
 assert.equal(plan.placements.length,1);
 assert.equal(plan.restorations.length,1);
 assert.equal(plan.additions.length,0);
 assert.equal(plan.placements[0].existingBlockId,"hidden-invoice");
 assert.equal(plan.skipped.alreadyPresent,0);
 assert.equal(plan.skipped.elementLimit,0);
 assert.equal(plan.available,0);
});

test("locked hidden existing fields are not silently restored",()=>{
 const blocks=[{id:"locked-invoice",type:"field",fieldKey:"invoice_no",visible:false,locked:true}];
 const plan=planInvoiceOcrBatchPlacement([
  row("ocr-invoice","invoice_no",printedBox(70,8),95)
 ],blocks,80);
 assert.equal(plan.placements.length,0);
 assert.equal(plan.skipped.lockedExisting,1);
});
