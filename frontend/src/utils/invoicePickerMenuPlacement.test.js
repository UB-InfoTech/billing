import test from "node:test";
import assert from "node:assert/strict";
import {getInvoicePickerMenuPlacement} from "./invoicePickerMenuPlacement.js";

test("a picker near the bottom of the visual viewport opens upward",()=>{
  assert.equal(getInvoicePickerMenuPlacement({top:520,bottom:568,viewportHeight:620}),"up");
  assert.equal(getInvoicePickerMenuPlacement({top:520,bottom:568,viewportHeight:620,minimumMenuHeight:260}),"up");
});

test("a picker near the top opens downward when there is more usable space below",()=>{
  assert.equal(getInvoicePickerMenuPlacement({top:44,bottom:92,viewportHeight:620}),"down");
  assert.equal(getInvoicePickerMenuPlacement({top:180,bottom:228,viewportHeight:620}),"down");
});

test("placement uses the reduced visual viewport available above the mobile keyboard",()=>{
  assert.equal(getInvoicePickerMenuPlacement({top:210,bottom:258,viewportHeight:320,minimumMenuHeight:176}),"up");
  assert.equal(getInvoicePickerMenuPlacement({top:18,bottom:66,viewportHeight:320,minimumMenuHeight:176}),"down");
});

test("invalid or empty viewport dimensions safely retain the downward placement",()=>{
  assert.equal(getInvoicePickerMenuPlacement({top:600,bottom:640,viewportHeight:0}),"down");
  assert.equal(getInvoicePickerMenuPlacement({top:600,bottom:640,viewportHeight:-1}),"down");
});
