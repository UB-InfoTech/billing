import test from "node:test";
import assert from "node:assert/strict";
import {getRequestedResourcesSignature,normalizeRequestedResources} from "./noCodeDataSources.js";

test("resource names are trimmed, deduplicated, and keep their first-seen order",()=>{
  assert.deepEqual(
    normalizeRequestedResources([" clients ","products","clients","invoices "]),
    ["clients","products","invoices"]
  );
});

test("empty, null, and manual-entry resources are ignored",()=>{
  assert.deepEqual(
    normalizeRequestedResources([null,"","  ","none","NONE"," products "]),
    ["products"]
  );
});

test("non-array resource input safely produces an empty list",()=>{
  assert.deepEqual(normalizeRequestedResources(null),[]);
  assert.deepEqual(normalizeRequestedResources("clients"),[]);
});

test("resource signatures remain stable when callers recreate an equivalent array",()=>{
  assert.equal(
    getRequestedResourcesSignature(["clients","products"]),
    getRequestedResourcesSignature([" clients ","products","clients"])
  );
  assert.notEqual(
    getRequestedResourcesSignature(["clients"]),
    getRequestedResourcesSignature(["products"])
  );
});
