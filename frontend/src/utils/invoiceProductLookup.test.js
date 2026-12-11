import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const picker=readFileSync(new URL("../components/InvoiceProductPicker.jsx",import.meta.url),"utf8");
const configuredField=readFileSync(new URL("../components/ConfiguredField.jsx",import.meta.url),"utf8");
const productLookupRoute=readFileSync(new URL("../../../backend/routes/noCodeDataRoutes.js",import.meta.url),"utf8");
const formConfigurator=readFileSync(new URL("../components/FormConfigurator.jsx",import.meta.url),"utf8");

test("product selection uses one searchable combobox instead of a search field and select menu",()=>{
  assert.ok(configuredField.includes("<InvoiceProductPicker"));
  assert.ok(picker.includes('role="combobox"'));
  assert.ok(picker.includes('role="listbox"'));
  assert.ok(!picker.includes("<select"));
});

test("product search accepts name, product code, design number and barcode",()=>{
  assert.ok(picker.includes("Search product name, code, design number or barcode"));
  assert.ok(productLookupRoute.includes('searchFields:["productName","productCode","designNo","barcode"]'));
});

test("product options show code, design number and stock unit",()=>{
  assert.ok(picker.includes('product?.productCode?("Code "+product.productCode)'));
  assert.ok(picker.includes('product?.designNo?("Design "+product.designNo)'));
  assert.ok(picker.includes('product?.stockUnit?("Unit "+product.stockUnit)'));
});

test("product selection passes the full record through to the invoice auto-fill handler",()=>{
  assert.ok(configuredField.includes('onSelect={record=>handleValue(record?.[lookupValueField]??"",record||null)}'));
});

test("inventory tracking remains available in the owner-scoped lookup and no-code field picker",()=>{
  assert.ok(productLookupRoute.includes('["trackInventory","Inventory tracking"]'));
  assert.ok(formConfigurator.includes('["trackInventory","Inventory tracking"]'));
});

test("the lookup menu closes on an outside click and only fetches after two characters",()=>{
  assert.ok(picker.includes('document.addEventListener("pointerdown",close)'));
  assert.ok(picker.includes("needle.length<2"));
  assert.ok(picker.includes("window.setTimeout"));
});

test("product search shows feedback immediately and never leaves a permanent loading label",()=>{
  assert.ok(picker.includes("setSearching(nextQuery.trim().length>=2)"));
  assert.ok(picker.includes('value?"Selected product":"")'));
  assert.ok(picker.includes("Saved product details are unavailable. Search and select the product again."));
  assert.ok(picker.includes("setResults(null);\n        setSearching(false);"));
});

test("product results flip upward when there is not enough room below the field",()=>{
  assert.ok(picker.includes("getInvoiceProductPickerMenuPlacement"));
  assert.ok(picker.includes('window.addEventListener("scroll",updatePlacement,true)'));
  assert.ok(picker.includes('menuPlacement==="up"?" is-open-up":""'));
  const stylesheet=readFileSync(new URL("../../index.css",import.meta.url),"utf8");
  assert.ok(stylesheet.includes(".invoice-product-picker-menu.is-open-up"));
});
