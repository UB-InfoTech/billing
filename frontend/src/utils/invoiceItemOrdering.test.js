import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {moveInvoiceItemRow} from "./invoiceItemOrdering.js";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");

test("moving invoice items preserves every field and stable row identity",()=>{
  const first={_clientRowKey:"draft-a",orderName:"Fabric",quantity:5,unitPrice:100,customFields:{shade:"Blue"}};
  const second={_clientRowKey:"draft-b",orderName:"Embroidery",quantity:2,unitPrice:250};
  const third={_clientRowKey:"draft-c",orderName:"Delivery",quantity:1,unitPrice:50};
  const source=[first,second,third];

  const reordered=moveInvoiceItemRow(source,0,2);

  assert.deepEqual(reordered,[second,third,first]);
  assert.equal(reordered[2],first);
  assert.equal(reordered[2].customFields.shade,"Blue");
  assert.deepEqual(reordered.map(item=>item._clientRowKey),["draft-b","draft-c","draft-a"]);
  assert.deepEqual(source,[first,second,third]);
});

test("reordering in either direction preserves row content",()=>{
  const first={_clientRowKey:"draft-a",orderName:"First"};
  const second={_clientRowKey:"draft-b",orderName:"Second"};
  const third={_clientRowKey:"draft-c",orderName:"Third"};
  assert.deepEqual(moveInvoiceItemRow([first,second,third],2,0),[third,first,second]);
  assert.deepEqual(moveInvoiceItemRow([first,second,third],0,2),[second,third,first]);
});

test("invalid, fractional and out-of-range item positions leave the original list untouched",()=>{
  const items=[{_clientRowKey:"draft-a"},{_clientRowKey:"draft-b"}];
  for(const [from,to] of [[-1,1],[0,2],[2,0],[0.5,1],[0,1.5],["0",1],[1,1]]){
    assert.equal(moveInvoiceItemRow(items,from,to),items);
  }
  assert.equal(moveInvoiceItemRow(null,0,1),null);
});

test("the invoice form uses one validated reorder result for both displayed and submitted items",()=>{
  const handlerStart=orderPage.indexOf("const moveSubOrder=");
  const handlerEnd=orderPage.indexOf("\n    };",handlerStart);
  const handler=orderPage.slice(handlerStart,handlerEnd);
  assert.ok(handler.includes("moveInvoiceItemRow(subOrders,fromIndex,toIndex)"));
  assert.ok(handler.includes("if(updated===subOrders)return;"));
  assert.ok(handler.includes("setSubOrders(updated);"));
  assert.ok(handler.includes("setFormData(previous=>({...previous,subOrders:updated}));"));
});
