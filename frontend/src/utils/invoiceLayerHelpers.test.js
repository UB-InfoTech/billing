import test from "node:test";
import assert from "node:assert/strict";
import {filterInvoiceLayerRows} from "./invoiceLayerHelpers.js";

const rows=[
  {type:"block",block:{id:"invoice-number",label:"Invoice number",type:"field",fieldKey:"invoice_no"}},
  {type:"group",id:"business",name:"Business details",blocks:[
    {id:"company-name",label:"Business name",type:"field",fieldKey:"company_name"},
    {id:"company-logo",label:"Logo",type:"logo",fieldKey:"logo"}
  ]},
  {type:"block",block:{id:"items",label:"Invoice items",type:"items_table"}}
];

test("layer search matches labels and ignores case",()=>{
  const result=filterInvoiceLayerRows(rows,"INVOICE");
  assert.equal(result.length,2);
  assert.equal(result[0].block.id,"invoice-number");
  assert.equal(result[1].block.id,"items");
});

test("layer search keeps group structure and filters only matching members",()=>{
  const result=filterInvoiceLayerRows(rows,"logo");
  assert.equal(result.length,1);
  assert.equal(result[0].type,"group");
  assert.equal(result[0].name,"Business details");
  assert.deepEqual(result[0].blocks.map(block=>block.id),["company-logo"]);
});

test("searching a group name shows all of its elements",()=>{
  const result=filterInvoiceLayerRows(rows,"business");
  assert.equal(result.length,1);
  assert.deepEqual(result[0].blocks.map(block=>block.id),["company-name","company-logo"]);
});

test("search with no match returns an empty list and blank search preserves rows",()=>{
  assert.deepEqual(filterInvoiceLayerRows(rows,"does not exist"),[]);
  assert.equal(filterInvoiceLayerRows(rows,"").length,3);
});

test("invalid input is handled safely",()=>{
  assert.deepEqual(filterInvoiceLayerRows(null,"anything"),[]);
  assert.deepEqual(filterInvoiceLayerRows(rows,null).length,3);
});

test("locked layer positions and sizes are protected",()=>{
  const {isInvoiceLayerLocked,areInvoiceLayersMovable}=requireHelpers();
  assert.equal(isInvoiceLayerLocked({id:"free"}),false);
  assert.equal(isInvoiceLayerLocked({id:"protected",locked:true}),true);
  assert.equal(areInvoiceLayersMovable([{id:"a"},{id:"b"}]),true);
  assert.equal(areInvoiceLayersMovable([{id:"a"},{id:"b",locked:true}]),false);
  assert.equal(areInvoiceLayersMovable([]),false);
});

function requireHelpers(){
  return {
    isInvoiceLayerLocked:helperExports.isInvoiceLayerLocked,
    areInvoiceLayersMovable:helperExports.areInvoiceLayersMovable
  };
}
