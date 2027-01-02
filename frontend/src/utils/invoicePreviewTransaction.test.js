import test from "node:test";
import assert from "node:assert/strict";
import { createInvoicePreviewTransactionGate } from "./invoicePreviewTransaction.js";

test("a new invoice preview invalidates an older balance transaction",()=>{
  const gate=createInvoicePreviewTransactionGate();
  const balanceTransaction=gate.begin();
  assert.equal(gate.isCurrent(balanceTransaction),true);

  gate.invalidate();
  assert.equal(gate.isCurrent(balanceTransaction),false,
    "closing or reloading the preview must invalidate the in-flight balance operation");
});

test("an old balance transaction cannot claim or release a newer transaction",()=>{
  const gate=createInvoicePreviewTransactionGate();
  const firstBalance=gate.begin();
  const secondBalance=gate.begin();

  assert.ok(secondBalance>firstBalance);
  assert.equal(gate.isCurrent(firstBalance),false,
    "the older operation must not be allowed to clear the newer operation state");
  assert.equal(gate.isCurrent(secondBalance),true);
});

test("an audit restart invalidates the current transaction and supports a fresh balance operation",()=>{
  const gate=createInvoicePreviewTransactionGate();
  const firstBalance=gate.begin();
  gate.invalidate();
  assert.equal(gate.isCurrent(firstBalance),false);

  const recheckedBalance=gate.begin();
  assert.ok(recheckedBalance>firstBalance);
  assert.equal(gate.isCurrent(firstBalance),false);
  assert.equal(gate.isCurrent(recheckedBalance),true);
});

test("invalid transaction identifiers never own the preview operation",()=>{
  const gate=createInvoicePreviewTransactionGate();
  gate.begin();
  for(const value of [undefined,null,"1",0,-1,1.5,NaN]){
    assert.equal(gate.isCurrent(value),false);
  }
});
