import test from "node:test";
import assert from "node:assert/strict";
import {buildInvoiceSmartLayout} from "./invoiceLayoutScanner.js";

test("imported smart layouts keep item table and totals text at readable sizes",()=>{
 const plan=buildInvoiceSmartLayout({
  table:{x:6,y:42,w:88,h:32}
 });
 const table=plan.blocks.find(block=>block.type==="items_table");
 const totals=plan.blocks.find(block=>block.type==="totals");
 assert.equal(plan.tableDetected,true);
 assert.ok(table.fontSize>=11.5);
 assert.ok(totals.fontSize>=10.8);
});

test("standard fallback smart layout also keeps table and totals readable",()=>{
 const plan=buildInvoiceSmartLayout({table:null});
 const table=plan.blocks.find(block=>block.type==="items_table");
 const totals=plan.blocks.find(block=>block.type==="totals");
 assert.equal(plan.tableDetected,false);
 assert.ok(table.fontSize>=11.5);
 assert.ok(totals.fontSize>=10.8);
});
