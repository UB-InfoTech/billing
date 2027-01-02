import test from "node:test";
import assert from "node:assert/strict";
import {createInFlightRequestGate} from "./inFlightRequestGate.js";

test("in-flight gate rejects duplicate requests for the same receipt",()=>{
  const gate=createInFlightRequestGate();
  assert.equal(gate.begin("order-1:payment-1"),true);
  assert.equal(gate.begin("order-1:payment-1"),false);
  assert.deepEqual(gate.snapshot(),["order-1:payment-1"]);
});

test("in-flight gate permits different receipts to load concurrently",()=>{
  const gate=createInFlightRequestGate();
  assert.equal(gate.begin("order-1:payment-1"),true);
  assert.equal(gate.begin("order-2:payment-2"),true);
  assert.deepEqual(gate.snapshot(),["order-1:payment-1","order-2:payment-2"]);
});

test("completing one receipt keeps other active receipts pending",()=>{
  const gate=createInFlightRequestGate();
  gate.begin("order-1:payment-1");
  gate.begin("order-2:payment-2");
  assert.equal(gate.complete("order-1:payment-1"),true);
  assert.deepEqual(gate.snapshot(),["order-2:payment-2"]);
  assert.equal(gate.has("order-1:payment-1"),false);
  assert.equal(gate.has("order-2:payment-2"),true);
});

test("an aborted receipt attempt releases its key so the customer can retry",()=>{
  const gate=createInFlightRequestGate();
  const receiptKey="order-1:payment-1";
  assert.equal(gate.begin(receiptKey),true);
  assert.equal(gate.has(receiptKey),true);

  // The receipt window was blocked before an HTTP request could start.
  gate.complete(receiptKey);

  assert.equal(gate.has(receiptKey),false);
  assert.equal(gate.begin(receiptKey),true);
});

test("a completed receipt can be requested again and empty keys are ignored",()=>{
  const gate=createInFlightRequestGate();
  assert.equal(gate.begin(""),false);
  assert.equal(gate.begin("receipt-1"),true);
  assert.equal(gate.complete("receipt-1"),true);
  assert.equal(gate.begin("receipt-1"),true);
  assert.deepEqual(gate.snapshot(),["receipt-1"]);
});
