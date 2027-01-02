import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getInvoiceProductPickerKeyboardAction,getInvoiceProductPickerMenuPlacement} from "./invoiceProductPickerKeyboard.js";

const picker=readFileSync(new URL("../components/InvoiceProductPicker.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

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

test("the product menu opens upward when the input is near the viewport bottom",()=>{
 assert.equal(getInvoiceProductPickerMenuPlacement({top:560,bottom:610,viewportHeight:640}),"up");
 assert.equal(getInvoiceProductPickerMenuPlacement({top:180,bottom:230,viewportHeight:640}),"down");
});

test("the product menu stays below when there is more room below than above",()=>{
 assert.equal(getInvoiceProductPickerMenuPlacement({top:40,bottom:90,viewportHeight:640}),"down");
 assert.equal(getInvoiceProductPickerMenuPlacement({top:10,bottom:620,viewportHeight:640}),"down");
});

test("menu placement accounts for the actual maximum menu height",()=>{
  assert.equal(getInvoiceProductPickerMenuPlacement({
    top:320,bottom:370,viewportHeight:640,minimumMenuHeight:350
  }),"up");
  assert.equal(getInvoiceProductPickerMenuPlacement({
    top:180,bottom:230,viewportHeight:640,minimumMenuHeight:350
  }),"down");
});
test("product picker repositions against the mobile visual viewport when the keyboard opens",()=>{
  assert.ok(picker.includes("window.visualViewport"));
  assert.ok(picker.includes("const viewportHeight=Math.max(0,Number(visualViewport?.height)||window.innerHeight||0);"));
  assert.ok(picker.includes("const viewportOffsetTop=Number(visualViewport?.offsetTop)||0;"));
  assert.ok(picker.includes("visualViewport?.addEventListener(\"resize\",updatePlacement);"));
  assert.ok(picker.includes("visualViewport?.addEventListener(\"scroll\",updatePlacement);"));
  assert.ok(picker.includes("visualViewport?.removeEventListener(\"resize\",updatePlacement);"));
});

test("product picker list height follows the visible mobile viewport",()=>{
  assert.ok(picker.includes('style={{"--invoice-product-picker-max-height":menuMaxHeight+"px"}}'));
  assert.ok(stylesheet.includes("max-height:var(--invoice-product-picker-max-height,min(350px,48vh))"));
});
