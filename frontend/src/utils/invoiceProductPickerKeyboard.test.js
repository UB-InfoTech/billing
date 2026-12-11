import test from "node:test";
import assert from "node:assert/strict";
import {getInvoiceProductPickerKeyboardAction} from "./invoiceProductPickerKeyboard.js";

test("ArrowDown and ArrowUp open the product list and activate a valid result",()=>{
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"ArrowDown",open:false,optionCount:3}),{type:"open",activeIndex:0});
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"ArrowUp",open:false,optionCount:3}),{type:"open",activeIndex:2});
});

test("arrow navigation remains within the visible product options",()=>{
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"ArrowDown",open:true,activeIndex:1,optionCount:3}),{type:"move",activeIndex:2});
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"ArrowDown",open:true,activeIndex:2,optionCount:3}),{type:"move",activeIndex:2});
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"ArrowUp",open:true,activeIndex:0,optionCount:3}),{type:"move",activeIndex:2});
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"ArrowUp",open:true,activeIndex:-1,optionCount:3}),{type:"move",activeIndex:2});
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"ArrowDown",open:true,activeIndex:1,optionCount:0}),{type:"move",activeIndex:-1});
});

test("Enter selects only the active result",()=>{
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"Enter",open:true,activeIndex:1,optionCount:3}),{type:"select",index:1});
  assert.equal(getInvoiceProductPickerKeyboardAction({key:"Enter",open:true,activeIndex:-1,optionCount:3}),null);
  assert.equal(getInvoiceProductPickerKeyboardAction({key:"Enter",open:true,activeIndex:3,optionCount:3}),null);
});

test("Escape closes an open list and leaves closed lists alone",()=>{
  assert.deepEqual(getInvoiceProductPickerKeyboardAction({key:"Escape",open:true}),{type:"close"});
  assert.equal(getInvoiceProductPickerKeyboardAction({key:"Escape",open:false}),null);
});
