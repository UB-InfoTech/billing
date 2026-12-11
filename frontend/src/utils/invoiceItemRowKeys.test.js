import test from "node:test";
import assert from "node:assert/strict";
import {createInvoiceItemRowKey,ensureInvoiceItemRowKeys,stripInvoiceItemRowKey} from "./invoiceItemRowKeys.js";
import {readFileSync} from "node:fs";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");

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
