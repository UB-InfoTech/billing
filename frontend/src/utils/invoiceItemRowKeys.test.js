import test from "node:test";
import assert from "node:assert/strict";
import {createInvoiceItemRowKey,ensureInvoiceItemRowKeys,stripInvoiceItemRowKey} from "./invoiceItemRowKeys.js";
import {readFileSync} from "node:fs";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");


test("invoice line items can be reordered without touch drag and expose accessible boundary states",()=>{
  assert.ok(orderPage.includes('className="order-config-item-reorder-controls" role="group"'));
  assert.ok(orderPage.includes('disabled={orderSubmitting||index===0}'));
  assert.ok(orderPage.includes('disabled={orderSubmitting||index===subOrders.length-1}'));
  assert.ok(orderPage.includes("onClick={()=>moveSubOrder(index,index-1)}"));
  assert.ok(orderPage.includes("onClick={()=>moveSubOrder(index,index+1)}"));
  assert.ok(orderPage.includes('aria-label={`Move item ${index+1} up`}'));
  assert.ok(orderPage.includes('aria-label={`Move item ${index+1} down`}'));
  assert.ok(stylesheet.includes(".order-config-item-reorder-controls{"));
  assert.ok(stylesheet.includes("@media(max-width:767.98px),(pointer:coarse){"));
  assert.ok(stylesheet.includes(".order-config-item-drag-handle{display:none!important}"));
  assert.ok(orderPage.toLowerCase().includes("on larger screens, drag the grip to reorder items; on phones, use move up and move down."));
});

test("draft invoice items receive unique stable UI row keys",()=>{
  const first=createInvoiceItemRowKey();
  const second=createInvoiceItemRowKey();
  assert.ok(first.startsWith("draft-item-"));
  assert.notEqual(first,second);
});

test("persisted invoice rows use their saved subdocument IDs as stable UI keys",()=>{
  const [first,second]=ensureInvoiceItemRowKeys([
    {_id:"line-1",orderName:"First item"},
    {_id:"line-2",orderName:"Second item"}
  ]);
  assert.equal(first._clientRowKey,"saved-item-line-1");
  assert.equal(second._clientRowKey,"saved-item-line-2");
});

test("existing draft keys survive updates, deletion and reordering",()=>{
  const rows=ensureInvoiceItemRowKeys([
    {_clientRowKey:"draft-a",orderName:"First"},
    {_clientRowKey:"draft-b",orderName:"Second"},
    {_clientRowKey:"draft-c",orderName:"Third"}
  ]);
  const remaining=[rows[2],rows[0]];
  assert.deepEqual(remaining.map(row=>row._clientRowKey),["draft-c","draft-a"]);
  assert.deepEqual(ensureInvoiceItemRowKeys(remaining).map(row=>row._clientRowKey),["draft-c","draft-a"]);
});

test("temporary row keys are removed before the invoice payload is built",()=>{
  const item={_id:"line-1",_clientRowKey:"saved-item-line-1",orderName:"Fabric",quantity:5};
  assert.deepEqual(stripInvoiceItemRowKey(item),{
    _id:"line-1",orderName:"Fabric",quantity:5
  });
  assert.equal(orderPage.includes("...stripInvoiceItemRowKey(item)"),true);
  assert.ok(orderPage.includes("key={order._clientRowKey||order._id||index}"));
});

test("new, product-prefilled and edited invoice paths retain stable item row keys",()=>{
  assert.ok(orderPage.includes("_clientRowKey:createInvoiceItemRowKey()"));
  assert.ok(orderPage.includes("ensureInvoiceItemRowKeys(configuredItems.map"));
  assert.ok(orderPage.includes("setSubOrders(previous=>[...previous,emptyOrderItem()])"));
});
