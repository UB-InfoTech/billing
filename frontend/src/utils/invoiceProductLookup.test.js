import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getInvoiceProductOptionDetails} from "./invoiceProductOptionDetails.js";
import {getInvoiceProductPickerOptions} from "./invoiceProductPickerOptions.js";

const picker=readFileSync(new URL("../components/InvoiceProductPicker.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");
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

test("product options display identifiers through the shared details formatter",()=>{
  assert.ok(picker.includes("getInvoiceProductOptionDetails"));
  const details=getInvoiceProductOptionDetails({
    productCode:"FAB-101",
    designNo:"D-101",
    stockUnit:"MTR"
  });
  assert.equal(details.identifiers,"Code FAB-101 · Design D-101 · Unit MTR");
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
  const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");
  assert.ok(stylesheet.includes(".invoice-product-picker-menu.is-open-up"));
});

test("product search results display INR rate and tracked stock in its own unit",()=>{
  const details=getInvoiceProductOptionDetails({
    productCode:"FAB-101",
    designNo:"D-101",
    stockUnit:"MTR",
    rate:125.5,
    quantity:48.25,
    trackInventory:true
  });
  assert.equal(details.identifiers,"Code FAB-101 · Design D-101 · Unit MTR");
  assert.equal(details.commercial,"Rate ₹125.50 · Stock 48.25 MTR");
});

test("tracked zero stock remains visible while untracked stock is not presented as available inventory",()=>{
  assert.equal(getInvoiceProductOptionDetails({
    rate:0,quantity:0,stockUnit:"PCS",trackInventory:true
  }).commercial,"Rate ₹0.00 · Stock 0 PCS");
  assert.equal(getInvoiceProductOptionDetails({
    rate:85,quantity:100,stockUnit:"PCS",trackInventory:false
  }).commercial,"Rate ₹85.00");
});

test("missing or invalid product prices and stock values never display NaN",()=>{
  const details=getInvoiceProductOptionDetails({
    rate:"invalid",quantity:"invalid",stockUnit:"MTR",trackInventory:true
  });
  assert.equal(details.commercial,"Inventory tracked");
  assert.doesNotMatch(JSON.stringify(details),/NaN/);
});

test("loading and empty-state messages are siblings of the listbox, not listbox options",()=>{
  const listboxStart=picker.indexOf('id={id+"-list"} role="listbox"');
  const listboxClose=picker.indexOf("</div>",listboxStart);
  assert.ok(listboxStart>=0&&listboxClose>listboxStart);
  const listboxMarkup=picker.slice(listboxStart,listboxClose);
  assert.equal(listboxMarkup.includes('role="status"'),false);
  assert.ok(picker.indexOf("role=\"status\"")<listboxStart);
  assert.ok(picker.indexOf("!searching&&!options.length")>listboxClose);
});

test("desktop and mobile product menu height limits follow the measured visible viewport",()=>{
  assert.ok(stylesheet.includes("max-height:var(--invoice-product-picker-max-height,min(350px,48vh))"));
  assert.ok(stylesheet.includes("max-height:var(--invoice-product-picker-max-height,min(320px,48vh))"));
  assert.ok(picker.includes("const menuLimit=window.innerWidth<=767?320:350;"));
  assert.ok(picker.includes("const maxHeight=Math.max(120,Math.min(menuLimit,Math.floor(viewportHeight*0.48)));"));
});

test("the selected product stays at the top even when alphabetical results exceed the visible limit",()=>{
  const records=Array.from({length:12},(_,index)=>({
    _id:"product-"+index,
    productName:"Product "+String(index+1).padStart(2,"0")
  }));
  const selected={_id:"product-11",productName:"Zulu fabric"};
  const options=getInvoiceProductPickerOptions({records,selected,limit:10});
  assert.equal(options.length,10);
  assert.equal(options[0]._id,"product-11");
  assert.ok(options.some(product=>product._id==="product-8"));
  assert.equal(options.some(product=>product._id==="product-9"),false);
});

test("the selected product is included even when it is not in the initial lookup page",()=>{
  const options=getInvoiceProductPickerOptions({
    records:[{_id:"first",productName:"A product"}],
    selected:{_id:"saved",productName:"Saved product"},
    limit:10
  });
  assert.equal(options[0]._id,"saved");
  assert.ok(options.some(product=>product._id==="first"));
});

test("typing a search query does not inject the previously selected product into unrelated results",()=>{
  const selected={_id:"saved",productName:"Saved product"};
  const results=[{_id:"match",productName:"Matched product"}];
  const options=getInvoiceProductPickerOptions({
    records:[selected],
    results,
    query:"matched",
    selected,
    limit:10
  });
  assert.deepEqual(options.map(product=>product._id),["match"]);
});

test("a one-character query still waits for server search rather than showing unrelated choices",()=>{
  const selected={_id:"saved",productName:"Saved product"};
  assert.deepEqual(getInvoiceProductPickerOptions({
    records:[selected],
    query:"x",
    selected
  }),[]);
});

test("tracked inventory shows out-of-stock and low-stock warnings using the saved minimum",()=>{
  const out=getInvoiceProductOptionDetails({
    rate:125,quantity:0,stockUnit:"PCS",trackInventory:true,minStock:5
  });
  assert.equal(out.inventoryStatus,"Out of stock");
  assert.equal(out.inventoryStatusType,"out");

  const low=getInvoiceProductOptionDetails({
    rate:125,quantity:4,stockUnit:"MTR",trackInventory:true,minStock:5
  });
  assert.equal(low.inventoryStatus,"Low stock");
  assert.equal(low.inventoryStatusType,"low");
  assert.equal(low.commercial,"Rate ₹125.00 · Stock 4 MTR");
});

test("stock above the minimum is not flagged and untracked products show no inventory status",()=>{
  assert.equal(getInvoiceProductOptionDetails({
    quantity:6,stockUnit:"PCS",trackInventory:true,minStock:5
  }).inventoryStatus,"");
  assert.equal(getInvoiceProductOptionDetails({
    quantity:0,stockUnit:"PCS",trackInventory:false,minStock:5
  }).inventoryStatus,"");
});
