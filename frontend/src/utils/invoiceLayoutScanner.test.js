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

test("extreme imported table coordinates cannot overlap totals, terms or signature",()=>{
 const plan=buildInvoiceSmartLayout({table:{x:94,y:90,w:2,h:90}});
 const table=plan.blocks.find(block=>block.type==="items_table");
 const totals=plan.blocks.find(block=>block.type==="totals");
 const terms=plan.blocks.find(block=>block.fieldKey==="terms");
 const signature=plan.blocks.find(block=>block.fieldKey==="signature");
 assert.ok(table.x>=3&&table.x+table.w<=96);
 assert.ok(table.y>=28&&table.y+table.h<=76);
 assert.ok(totals.y>=table.y+table.h+2);
 assert.ok(terms.y>=table.y+table.h+2);
 assert.ok(totals.x+totals.w<=terms.x||terms.x+terms.w<=totals.x);
 assert.ok(totals.y+totals.h<=signature.y);
 assert.ok(terms.y+terms.h<=signature.y);
 assert.ok(table.w>=15&&table.h>=22);
});

test("imported item tables start below the generated customer details",()=>{
 const plan=buildInvoiceSmartLayout({table:{x:5,y:28,w:90,h:45}});
 const table=plan.blocks.find(block=>block.type==="items_table");
 const customerAddress=plan.blocks.find(block=>block.fieldKey==="customer_address");
 const invoiceDate=plan.blocks.find(block=>block.fieldKey==="invoice_date");
 assert.ok(table.y>=customerAddress.y+customerAddress.h+2);
 assert.ok(table.y>=invoiceDate.y+invoiceDate.h+2);
 assert.ok(table.y<=54);
 assert.ok(table.y+table.h<=76);
 assert.ok(plan.blocks.filter(block=>block.type==="field"&&["customer_address","invoice_date","due_date"].includes(block.fieldKey))
  .every(block=>table.y>=block.y+block.h||table.y+table.h<=block.y));
});

test("scanned table coordinates near the lower page are moved into the safe table region",()=>{
 const plan=buildInvoiceSmartLayout({table:{x:84,y:70,w:14,h:45}});
 const table=plan.blocks.find(block=>block.type==="items_table");
 const totals=plan.blocks.find(block=>block.type==="totals");
 const terms=plan.blocks.find(block=>block.fieldKey==="terms");
 assert.ok(table.x+table.w<=96);
 assert.ok(table.y+table.h<=76);
 assert.ok(totals.y>=table.y+table.h+2);
 assert.ok(terms.y>=table.y+table.h+2);
});

test("generated smart layouts do not overlap any non-decorative invoice elements",()=>{
 const scans=[
  {table:{x:5,y:39,w:90,h:35}},
  {table:{x:94,y:90,w:2,h:90}},
  {table:{x:84,y:70,w:14,h:45}},
  {table:{x:5,y:28,w:90,h:45}},
  {table:null}
 ];
 scans.forEach(scan=>{
  const {blocks}=buildInvoiceSmartLayout(scan);
  for(let first=0;first<blocks.length;first+=1){
   for(let second=first+1;second<blocks.length;second+=1){
    const a=blocks[first],b=blocks[second];
    const overlapX=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x);
    const overlapY=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y);
    assert.ok(
     overlapX<=0.5||overlapY<=0.5,
     a.label+" overlaps "+b.label+" ("+overlapX.toFixed(2)+"% × "+overlapY.toFixed(2)+"%)"
    );
   }
  }
 });
});

test("standard fallback smart layout also keeps table and totals readable",()=>{
 const plan=buildInvoiceSmartLayout({table:null});
 const table=plan.blocks.find(block=>block.type==="items_table");
 const totals=plan.blocks.find(block=>block.type==="totals");
 assert.equal(plan.tableDetected,false);
 assert.ok(table.fontSize>=11.5);
 assert.ok(totals.fontSize>=10.8);
});
