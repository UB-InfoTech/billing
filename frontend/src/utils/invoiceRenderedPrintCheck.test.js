import test from "node:test";
import assert from "node:assert/strict";
import {analyzeRenderedInvoiceMetrics} from "./invoiceRenderedPrintCheck.js";

const page=(pageNumber,itemNumbers,metadata={})=>({
  pageNumber,
  blocks:itemNumbers.length?[{
    id:"items-"+pageNumber,
    type:"items_table",
    rows:itemNumbers.map(itemNumber=>({itemNumber,height:20,geometryAvailable:true,renderedFragmentCount:1,cellOverflowAxes:[]}))
  }]:[],
  ...metadata
});

const audit=pages=>analyzeRenderedInvoiceMetrics({pages},{pageSize:"A4",orientation:"portrait"});
const warning=(result,id)=>result.warnings.find(item=>item.id===id);

test("complete multipage declarations pass global totals, per-page row counts and item ranges",()=>{
  const result=audit([
    page(1,[1,2],{expectedPageCount:2,expectedInvoiceItemCount:3,itemCount:2,firstItemNumber:1,lastItemNumber:2}),
    page(2,[3],{expectedPageCount:2,expectedInvoiceItemCount:3,itemCount:1,firstItemNumber:3,lastItemNumber:3})
  ]);
  assert.equal(warning(result,"missing-declared-page-counts"),undefined);
  assert.equal(warning(result,"missing-declared-invoice-item-counts"),undefined);
  assert.equal(warning(result,"missing-page-item-counts"),undefined);
  assert.equal(warning(result,"missing-page-item-ranges"),undefined);
});

test("a page cannot silently omit the declared total page count or invoice item total",()=>{
  const result=audit([
    page(1,[1],{expectedPageCount:2,expectedInvoiceItemCount:2}),
    page(2,[2],{})
  ]);
  assert.deepEqual(warning(result,"missing-declared-page-counts")?.affectedPages,[2]);
  assert.deepEqual(warning(result,"missing-declared-invoice-item-counts")?.affectedPages,[2]);
  assert.equal(result.hasErrors,true);
});

test("a page cannot omit its per-page row allocation or item-number range",()=>{
  const result=audit([
    page(1,[1],{itemCount:1,firstItemNumber:1,lastItemNumber:1}),
    page(2,[2],{})
  ]);
  assert.deepEqual(warning(result,"missing-page-item-counts")?.affectedPages,[2]);
  assert.deepEqual(warning(result,"missing-page-item-ranges")?.affectedPages,[2]);
  assert.equal(result.hasErrors,true);
});

test("an incomplete first-or-last item range is reported even when the other bound exists",()=>{
  const result=audit([
    page(1,[1],{firstItemNumber:1,lastItemNumber:1}),
    page(2,[2],{firstItemNumber:2})
  ]);
  assert.deepEqual(warning(result,"missing-page-item-ranges")?.affectedPages,[2]);
});

test("duplicate rendered page numbers block a misleading multipage preview",()=>{
  const result=audit([
    page(1,[1]),
    page(1,[2]),
    page(3,[3])
  ]);
  assert.deepEqual(warning(result,"duplicate-rendered-page-numbers")?.pageNumbers,[1]);
  assert.equal(result.hasErrors,true);
});

test("gaps and reordered rendered page numbers are reported",()=>{
  const result=audit([
    page(1,[1]),
    page(3,[2]),
    page(2,[3])
  ]);
  assert.equal(warning(result,"duplicate-rendered-page-numbers"),undefined);
  assert.deepEqual(
    warning(result,"rendered-page-number-sequence")?.pageNumbers,
    [{number:3,expected:2},{number:2,expected:3}]
  );
  assert.equal(result.hasErrors,true);
});

test("visible page counters must show the actual page and total page count",()=>{
  const result=audit([
    page(1,[1],{pageNumberLabel:{measured:true,visible:true,pageNumber:1,totalPages:2,text:"Page 1 of 2",source:"caption"}}),
    page(2,[2],{pageNumberLabel:{measured:true,visible:true,pageNumber:2,totalPages:3,text:"Page 2 of 3",source:"caption"}})
  ]);
  const issue=warning(result,"page-number-label-mismatch-2");
  assert.ok(issue);
  assert.equal(issue.expectedTotalPages,2);
  assert.equal(issue.measuredTotalPages,3);
});

test("a hidden page counter is reported when actual page indicators are measured",()=>{
  const result=audit([
    page(1,[1],{pageNumberLabel:{measured:true,visible:true,pageNumber:1,totalPages:2,text:"Page 1 of 2",source:"caption"}}),
    page(2,[2],{pageNumberLabel:{measured:true,visible:false,pageNumber:2,totalPages:2,text:"",source:"caption"}})
  ]);
  const issue=warning(result,"page-number-label-mismatch-2");
  assert.ok(issue);
  assert.match(issue.detail,/does not show a visible/);
});

test("fully optional pagination metadata remains optional when every page omits it",()=>{
  const result=audit([
    page(1,[1]),
    page(2,[2])
  ]);
  assert.equal(warning(result,"missing-declared-page-counts"),undefined);
  assert.equal(warning(result,"missing-declared-invoice-item-counts"),undefined);
  assert.equal(warning(result,"missing-page-item-counts"),undefined);
  assert.equal(warning(result,"missing-page-item-ranges"),undefined);
});
