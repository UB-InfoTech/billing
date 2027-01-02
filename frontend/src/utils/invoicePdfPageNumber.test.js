import test from "node:test";
import assert from "node:assert/strict";
import {normalizeInvoicePdfPageNumber} from "./invoicePdfPageNumber.js";

test("PDF reference page numbers stay within the actual page count",()=>{
 assert.equal(normalizeInvoicePdfPageNumber(2,5),2);
 assert.equal(normalizeInvoicePdfPageNumber(0,5),1);
 assert.equal(normalizeInvoicePdfPageNumber(-4,5),1);
 assert.equal(normalizeInvoicePdfPageNumber(20,5),5);
 assert.equal(normalizeInvoicePdfPageNumber("3",5),3);
});

test("PDF reference page selection handles missing or invalid page counts safely",()=>{
 assert.equal(normalizeInvoicePdfPageNumber(7,0),1);
 assert.equal(normalizeInvoicePdfPageNumber(7,"not-a-number"),1);
 assert.equal(normalizeInvoicePdfPageNumber("bad",8),1);
});
