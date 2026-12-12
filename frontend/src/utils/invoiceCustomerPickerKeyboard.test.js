import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getInvoiceCustomerPickerKeyboardAction} from "./invoiceCustomerPickerKeyboard.js";

const component=readFileSync(new URL("../components/InvoiceCustomerPicker.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("opening the customer picker with ArrowDown activates the first result",()=>{
  assert.deepEqual(
    getInvoiceCustomerPickerKeyboardAction({key:"ArrowDown",open:false,optionCount:3}),
    {type:"open",activeIndex:0}
  );
});

test("arrow navigation moves through results and stays within the available options",()=>{
  assert.deepEqual(
    getInvoiceCustomerPickerKeyboardAction({key:"ArrowDown",open:true,activeIndex:0,optionCount:3}),
    {type:"move",activeIndex:1}
  );
  assert.deepEqual(
    getInvoiceCustomerPickerKeyboardAction({key:"ArrowDown",open:true,activeIndex:2,optionCount:3}),
    {type:"move",activeIndex:2}
  );
  assert.deepEqual(
    getInvoiceCustomerPickerKeyboardAction({key:"ArrowUp",open:true,activeIndex:0,optionCount:3}),
    {type:"move",activeIndex:0}
  );
  assert.deepEqual(
    getInvoiceCustomerPickerKeyboardAction({key:"ArrowUp",open:true,activeIndex:-1,optionCount:3}),
    {type:"move",activeIndex:2}
  );
});

test("Enter selects only a valid active customer result",()=>{
  assert.deepEqual(
    getInvoiceCustomerPickerKeyboardAction({key:"Enter",open:true,activeIndex:1,optionCount:3}),
    {type:"select",index:1}
  );
  assert.equal(
    getInvoiceCustomerPickerKeyboardAction({key:"Enter",open:true,activeIndex:-1,optionCount:3}),
    null
  );
  assert.equal(
    getInvoiceCustomerPickerKeyboardAction({key:"Enter",open:true,activeIndex:3,optionCount:3}),
    null
  );
});

test("Escape closes the customer creation panel before the results list",()=>{
  assert.deepEqual(
    getInvoiceCustomerPickerKeyboardAction({key:"Escape",open:true,createOpen:true}),
    {type:"close-create"}
  );
  assert.deepEqual(
    getInvoiceCustomerPickerKeyboardAction({key:"Escape",open:true}),
    {type:"close-list"}
  );
  assert.equal(
    getInvoiceCustomerPickerKeyboardAction({key:"Escape",open:false}),
    null
  );
});

test("Escape closes the customer creation panel from any focused field",()=>{
  assert.ok(component.includes('ref={root} onKeyDown={keyDown}'));
  assert.ok(component.includes('if(event.key!=="Escape"&&event.target!==input.current)return;'));
  assert.ok(component.includes("input.current?.focus()"));
});

test("customer picker exposes an accessible combobox and keeps option focus on the input",()=>{
  assert.ok(component.includes('role="combobox" aria-autocomplete="list" aria-haspopup="listbox"'));
  assert.ok(component.includes("aria-activedescendant={open&&!loading&&activeIndex>=0"));
  assert.ok(component.includes('role="listbox" aria-label="Customers"'));
  assert.ok(component.includes('role="option"'));
  assert.ok(component.includes("tabIndex={-1}"));
  assert.ok(component.includes("getInvoiceCustomerPickerKeyboardAction"));
  assert.ok(component.includes('scrollIntoView?.({block:"nearest"})'));
});

test("customer result list supports a bounded upward menu on small screens",()=>{
  assert.ok(stylesheet.includes(".invoice-customer-picker-menu.is-open-up{top:auto;bottom:calc(100% + 7px)}"));
  assert.ok(stylesheet.includes("max-height:var(--invoice-customer-picker-max-height,min(360px,55vh))"));
});
