import test from "node:test";
import assert from "node:assert/strict";
import {getInvoiceItemMetres} from "./invoiceMeasurements.js";

test("saved positive MTR values remain authoritative",()=>{
  assert.equal(getInvoiceItemMetres({quantity:4,cut:2,MTR:7.5}),7.5);
});

test("zero, missing and invalid MTR values fall back to quantity × cut",()=>{
  assert.equal(getInvoiceItemMetres({quantity:4,cut:2,MTR:0}),8);
  assert.equal(getInvoiceItemMetres({quantity:4,cut:2,MTR:"0"}),8);
  assert.equal(getInvoiceItemMetres({quantity:4,cut:2}),8);
  assert.equal(getInvoiceItemMetres({quantity:4,cut:2,MTR:"invalid"}),8);
});

test("metre calculations safely handle negative and non-finite components",()=>{
  assert.equal(getInvoiceItemMetres({quantity:-4,cut:2,MTR:0}),0);
  assert.equal(getInvoiceItemMetres({quantity:4,cut:Infinity,MTR:0}),0);
  assert.equal(getInvoiceItemMetres({quantity:4,cut:0,MTR:0}),0);
});
