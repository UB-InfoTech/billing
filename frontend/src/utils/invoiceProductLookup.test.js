import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const configuredField=readFileSync(new URL("../components/ConfiguredField.jsx",import.meta.url),"utf8");
const formConfigurator=readFileSync(new URL("../components/FormConfigurator.jsx",import.meta.url),"utf8");
const productLookupRoute=readFileSync(new URL("../../../backend/routes/noCodeDataRoutes.js",import.meta.url),"utf8");

test("product search is explicitly discoverable by name, code, design number and barcode",()=>{
  assert.ok(configuredField.includes("Search product name, code, design number or barcode"));
  assert.ok(productLookupRoute.includes('searchFields:["productName","productCode","designNo","barcode"]'));
});

test("product results show their code, design number and billing stock unit",()=>{
  assert.ok(configuredField.includes('record?.productCode?("Code "+record.productCode)'));
  assert.ok(configuredField.includes('record?.designNo?("Design "+record.designNo)'));
  assert.ok(configuredField.includes('record?.stockUnit?("Unit "+record.stockUnit)'));
});

test("inventory tracking state is included in the safe owner-scoped lookup and no-code field picker",()=>{
  assert.ok(productLookupRoute.includes('["trackInventory","Inventory tracking"]'));
  assert.ok(formConfigurator.includes('["trackInventory","Inventory tracking"]'));
});
