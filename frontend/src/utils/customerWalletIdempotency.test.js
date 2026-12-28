import test from "node:test";
import assert from "node:assert/strict";
import {
  readPendingCustomerWalletRequest,
  savePendingCustomerWalletRequest,
  clearPendingCustomerWalletRequest
} from "./customerWalletIdempotency.js";

function createStorage(){
  const values=new Map();
  return {
    getItem:key=>values.has(key)?values.get(key):null,
    setItem:(key,value)=>values.set(key,String(value)),
    removeItem:key=>values.delete(key)
  };
}

test("wallet request IDs survive a page reload for the same invoice action",()=>{
  const storage=createStorage();
  const pending={action:"apply",amount:25,requestId:"wallet-unique-1234"};
  assert.equal(savePendingCustomerWalletRequest(storage,"invoice-1",pending),true);
  assert.deepEqual(readPendingCustomerWalletRequest(storage,"invoice-1"),pending);
});

test("wallet request keys are isolated by invoice",()=>{
  const storage=createStorage();
  savePendingCustomerWalletRequest(storage,"invoice-1",{action:"apply",amount:25,requestId:"wallet-unique-1234"});
  assert.equal(readPendingCustomerWalletRequest(storage,"invoice-2"),null);
});

test("clearing a wallet request requires the matching idempotency key",()=>{
  const storage=createStorage();
  savePendingCustomerWalletRequest(storage,"invoice-1",{action:"reverse",amount:10,requestId:"wallet-unique-1234"});
  assert.equal(clearPendingCustomerWalletRequest(storage,"invoice-1","wallet-wrong-1234"),false);
  assert.deepEqual(readPendingCustomerWalletRequest(storage,"invoice-1"),{
    action:"reverse",amount:10,requestId:"wallet-unique-1234"
  });
  assert.equal(clearPendingCustomerWalletRequest(storage,"invoice-1","wallet-unique-1234"),true);
  assert.equal(readPendingCustomerWalletRequest(storage,"invoice-1"),null);
});

test("invalid, malformed or inaccessible stored wallet requests are ignored safely",()=>{
  const storage=createStorage();
  storage.setItem("billing:customer-wallet-request:invoice-1","{bad json");
  assert.equal(readPendingCustomerWalletRequest(storage,"invoice-1"),null);
  assert.equal(savePendingCustomerWalletRequest(storage,"invoice-1",{action:"spend",amount:20,requestId:"bad"}),false);
  const blockedStorage={getItem(){throw new Error("storage disabled");},setItem(){throw new Error("storage disabled");},removeItem(){throw new Error("storage disabled");}};
  assert.equal(readPendingCustomerWalletRequest(blockedStorage,"invoice-1"),null);
  assert.equal(savePendingCustomerWalletRequest(blockedStorage,"invoice-1",{action:"apply",amount:20,requestId:"wallet-unique-1234"}),false);
});
