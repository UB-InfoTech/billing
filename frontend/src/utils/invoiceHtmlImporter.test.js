import test from "node:test";
import assert from "node:assert/strict";
import {detectInvoiceHtmlPageGeometry,buildInvoiceHtmlBaseStyle,mapHtmlInvoiceTableColumnHeader,mapImportedInvoiceTableColumns,getHtmlImportPageOverflow,hasHtmlImportPageBreaks,getInvoiceHtmlImportTableSummary} from "./invoiceHtmlImporter.js";

test("imported HTML page fallback includes every supported Indian script font",()=>{
 const style=buildInvoiceHtmlBaseStyle(794,1123);
 const families=[
  "Noto Sans Bengali","Noto Sans Gurmukhi","Noto Sans Gujarati","Noto Sans Oriya",
  "Noto Sans Tamil","Noto Sans Telugu","Noto Sans Kannada","Noto Sans Malayalam",
  "Noto Sans Sinhala","Noto Sans Devanagari"
 ];
 let previousIndex=-1;
 families.forEach(family=>{
  const index=style.indexOf('"'+family+'"');
  assert.ok(index>previousIndex,family+" must remain in the imported HTML fallback stack");
  previousIndex=index;
 });
 assert.match(style,/width:794px!important/);
 assert.match(style,/min-width:794px!important/);
 assert.match(style,/height:1123px!important/);
 assert.match(style,/max-height:1123px!important/);
 assert.match(style,/font-family:[^}]*sans-serif!important/);
});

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

test("conditional @page rules do not override the imported global paper size",()=>{
 assert.deepEqual(detectInvoiceHtmlPageGeometry(
  "@page { size: A4 portrait; margin: 0; }"+
  "@page :first { margin-top: 0; }"+
  "@page :left { bleed: 0; }"
 ),{
  pageSize:"A4",orientation:"portrait",width:794,height:1123,warning:""
 });
 assert.equal(detectInvoiceHtmlPageGeometry(
  "@page :first { margin-top: 0; }"+
  "@page { size: A5 landscape; margin: 0; }"
 ).pageSize,"A5");
});

test("conditional paper-size overrides are reported while the global paper size is retained",()=>{
 const result=detectInvoiceHtmlPageGeometry(
  "@page { size: A4 portrait; margin: 0; }"+
  "@page :first { size: A5 landscape; }"
 );
 assert.equal(result.pageSize,"A4");
 assert.equal(result.orientation,"portrait");
 assert.match(result.warning,/specific page types/i);
});

test("conditional-only paper size cannot silently determine every imported page",()=>{
 const result=detectInvoiceHtmlPageGeometry("@page :first { size: A5 landscape; }");
 assert.equal(result.pageSize,"A4");
 assert.equal(result.orientation,"portrait");
 assert.match(result.warning,/only for a specific page type/i);
});

test("page rules inside print media are parsed while quoted and commented @page text is ignored",()=>{
 const result=detectInvoiceHtmlPageGeometry(
  '/* @page { size: A5; } */'+
  '.note::after { content: "@page { size: A5; }"; }'+
  '@media print { @page { size: Letter landscape; margin: 0; } }'
 );
 assert.equal(result.pageSize,"Letter");
 assert.equal(result.orientation,"landscape");
 assert.equal(result.width,1056);
 assert.equal(result.height,816);
 assert.equal(result.warning,"");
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


test("HTML service invoice tables preserve two-column descriptions and amounts",()=>{
 const columns=mapImportedInvoiceTableColumns(["Service / Engagement","Amount"],[72,28]);
 assert.deepEqual(columns.map(column=>column.key),["description","amount"]);
 assert.deepEqual(columns.map(column=>column.label),["Service / Engagement","Amount"]);
 assert.deepEqual(columns.map(column=>column.width),[70,30]);
});

test("HTML wholesale and textile table headings map to supported invoice columns",()=>{
 const headers=["Sr. No.","Design No.","Particulars","HSN/SAC","Qty","Unit","Rate","Taxable Value","Amount"];
 const columns=mapImportedInvoiceTableColumns(headers,[5,10,26,9,7,6,10,13,14]);
 assert.deepEqual(columns.map(column=>column.key),[
  "sr","designNumber","description","hsnCode","quantity","qtyUnit","unitPrice","taxable","amount"
 ]);
 assert.equal(Math.round(columns.reduce((sum,column)=>sum+column.width,0)),100);
 assert.equal(columns[2].label,"Particulars");
});

test("HTML table header matching handles common abbreviations and avoids duplicate fields",()=>{
 assert.equal(mapHtmlInvoiceTableColumnHeader("HSN / SAC"),"hsnCode");
 assert.equal(mapHtmlInvoiceTableColumnHeader("Mtr."),"MTR");
 assert.equal(mapHtmlInvoiceTableColumnHeader("Short Pcs"),"shortPcs");
 assert.equal(mapHtmlInvoiceTableColumnHeader("Discount %"),"discount");
 const columns=mapImportedInvoiceTableColumns(["Description","Item","Qty","Amount"]);
 assert.deepEqual(columns.map(column=>column.key),["description","quantity","amount"]);
 assert.equal(mapImportedInvoiceTableColumns(["Colour","Size","Remarks"]).length,0);
});


test("HTML import detects content extending beyond the one-page editing area",()=>{
 const safe=getHtmlImportPageOverflow({
  clientWidth:794,clientHeight:1123,scrollWidth:794,scrollHeight:1123
 });
 assert.equal(safe.hasHorizontalOverflow,false);
 assert.equal(safe.hasVerticalOverflow,false);
 const clipped=getHtmlImportPageOverflow({
  clientWidth:794,clientHeight:1123,scrollWidth:820,scrollHeight:1420
 });
 assert.equal(clipped.hasHorizontalOverflow,true);
 assert.equal(clipped.hasVerticalOverflow,true);
 assert.equal(clipped.widthOverflowPx,26);
 assert.equal(clipped.heightOverflowPx,297);
});

test("HTML import identifies all forced page-break directions and parity values",()=>{
 [
  "break-before: page",
  "break-after: left",
  "break-before: right",
  "break-after: recto",
  "break-before: verso",
  "break-after: all",
  "page-break-before: always",
  "page-break-after: left",
  "page-break-before: right"
 ].forEach(declaration=>{
  assert.equal(hasHtmlImportPageBreaks("@media print {.next-page { "+declaration+"; }}"),true,declaration);
 });
});

test("HTML import identifies forced page breaks in inline style attributes",()=>{
 assert.equal(hasHtmlImportPageBreaks(
  '<html><body><section style="break-before: recto; margin-top: 0">Invoice</section></body></html>'
 ),true);
 assert.equal(hasHtmlImportPageBreaks(
  "<html><body><section style='page-break-after: always'>Invoice</section></body></html>"
 ),true);
});

test("HTML import ignores page-break text, CSS comments and quoted content strings",()=>{
 assert.equal(hasHtmlImportPageBreaks(
  "<html><body><p>For the next page, use page-break-before: always in your editor.</p></body></html>"
 ),false);
 assert.equal(hasHtmlImportPageBreaks(
  "<html><head><style>/* break-before: page; */ .note { color: red; }</style></head><body>Invoice</body></html>"
 ),false);
 assert.equal(hasHtmlImportPageBreaks(
  '.note::after { content: "page-break-before: always"; }'
 ),false);
 assert.equal(hasHtmlImportPageBreaks(
  "<!-- .page { break-after: page; } --><html><body>Invoice</body></html>"
 ),false);
});

test("HTML import does not mistake data attributes, quoted values or script text for inline CSS",()=>{
  const falsePositiveSources=[
    '<html><body><div data-style="break-before: page">Invoice</div></body></html>',
    '<html><body><div title="style=\'break-before: page\'">Invoice</div></body></html>',
    '<html><body><script>const sample = \'<div style="break-before: page">\';</script><p>Invoice details</p></body></html>',
    '<html><head><style>.note::after { content:\'<div style="break-before: page">\'; }</style></head><body>Invoice</body></html>'
  ];
  falsePositiveSources.forEach(source=>{
    assert.equal(hasHtmlImportPageBreaks(source),false,source);
  });
  assert.equal(hasHtmlImportPageBreaks(
    '<html><body><div title="Invoice" style="break-before: page">Invoice</div></body></html>'
  ),true,"an actual style attribute must still be detected when it follows another quoted attribute");
});

test("HTML import ignores keep-together and paper-size declarations",()=>{
 assert.equal(hasHtmlImportPageBreaks(".keep-together { page-break-inside: avoid; break-inside: avoid; }"),false);
 assert.equal(hasHtmlImportPageBreaks("@page { size: A4 portrait; margin: 0; }"),false);
});


test("HTML import success summary explains how live item rows are populated",()=>{
 const live=getInvoiceHtmlImportTableSummary({
  itemTableCount:1,itemTableColumnCount:7,additionalItemTableCount:0
 });
 assert.equal(live.title,"Live invoice item table recognised");
 assert.equal(live.columnCount,7);
 assert.match(live.detail,/7 recognised columns/i);
 assert.match(live.detail,/saved invoice items will fill it/i);
 assert.match(live.detail,/sample rows.*not copied/i);
 assert.equal(live.warning,"");
});

test("HTML import summary warns when item tables are absent or multiple",()=>{
 const missing=getInvoiceHtmlImportTableSummary({});
 assert.equal(missing.title,"No live invoice item table recognised");
 assert.match(missing.detail,/add an invoice item table/i);
 const multiple=getInvoiceHtmlImportTableSummary({
  itemTableCount:1,itemTableColumnCount:4,additionalItemTableCount:2
 });
 assert.match(multiple.warning,/2 additional source table\(s\).*static content/i);
});
