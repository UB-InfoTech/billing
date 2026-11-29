import test from "node:test";
import assert from "node:assert/strict";
import {detectInvoiceHtmlPageGeometry,buildInvoiceHtmlBaseStyle} from "./invoiceHtmlImporter.js";

test("HTML print declarations preserve A4 and A5 orientation",()=>{
 assert.deepEqual(detectInvoiceHtmlPageGeometry("@page { size: A4 portrait; }"),{
  pageSize:"A4",orientation:"portrait",width:794,height:1123,warning:""
 });
 assert.deepEqual(detectInvoiceHtmlPageGeometry("@page{size:A4 landscape;}"),{
  pageSize:"A4",orientation:"landscape",width:1123,height:794,warning:""
 });
 assert.deepEqual(detectInvoiceHtmlPageGeometry("@page { size: A5 landscape; }"),{
  pageSize:"A5",orientation:"landscape",width:794,height:559,warning:""
 });
});

test("HTML print declarations recognise Letter paper",()=>{
 assert.deepEqual(detectInvoiceHtmlPageGeometry("@page { size: letter; }"),{
  pageSize:"Letter",orientation:"portrait",width:816,height:1056,warning:""
 });
 assert.deepEqual(detectInvoiceHtmlPageGeometry("@page { size: letter landscape; }"),{
  pageSize:"Letter",orientation:"landscape",width:1056,height:816,warning:""
 });
});

test("explicit millimetre dimensions map to the closest supported paper size",()=>{
 assert.deepEqual(detectInvoiceHtmlPageGeometry("@page { size: 210mm 297mm; }"),{
  pageSize:"A4",orientation:"portrait",width:794,height:1123,warning:""
 });
 assert.deepEqual(detectInvoiceHtmlPageGeometry("@page { size: 148mm 210mm; }"),{
  pageSize:"A5",orientation:"portrait",width:559,height:794,warning:""
 });
});

test("custom paper sizes fall back clearly instead of pretending to be a standard size",()=>{
 const result=detectInvoiceHtmlPageGeometry("@page { size: 70mm 180mm; }");
 assert.equal(result.pageSize,"A4");
 assert.equal(result.orientation,"portrait");
 assert.match(result.warning,/custom paper size/i);
});

test("missing or automatic page declarations use the normal A4 portrait canvas",()=>{
 assert.equal(detectInvoiceHtmlPageGeometry("").pageSize,"A4");
 assert.equal(detectInvoiceHtmlPageGeometry("@page { size: auto; }").orientation,"portrait");
 assert.equal(detectInvoiceHtmlPageGeometry("").warning,"");
});


test("measurement styles keep landscape width and height independent",()=>{
 const a4=buildInvoiceHtmlBaseStyle(1123,794);
 const a5=buildInvoiceHtmlBaseStyle(794,559);
 assert.match(a4,/width:1123px!important/);
 assert.match(a4,/height:794px!important/);
 assert.match(a5,/width:794px!important/);
 assert.match(a5,/height:559px!important/);
});
