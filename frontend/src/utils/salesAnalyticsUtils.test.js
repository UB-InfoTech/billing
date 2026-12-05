import test from "node:test";
import assert from "node:assert/strict";
import {matchesSalesAnalyticsFilters,toggleVisibleSalesSelection} from "./salesAnalyticsUtils.js";

const invoice={
  orderNumber:"INV-1042",
  orderName:"Embroidery work",
  status:"Pending",
  Address:"Ring Road, Surat",
  State:"Gujarat",
  City:"Surat",
  subOrders:[
    {orderName:"Saree border",designNumber:"DES-778"},
    {orderName:"Blouse work",designNumber:"DES-912"}
  ]
};

test("sales filters match invoice and line-item names or design numbers",()=>{
  assert.equal(matchesSalesAnalyticsFilters(invoice,{orderName:"saree border"}),true);
  assert.equal(matchesSalesAnalyticsFilters(invoice,{orderName:"des-912"}),true);
  assert.equal(matchesSalesAnalyticsFilters(invoice,{orderName:"cotton"}),false);
});

test("sales filters match invoice number, status, address, state and city together",()=>{
  assert.equal(matchesSalesAnalyticsFilters(invoice,{
    status:"Pending",orderNumber:"1042",address:"ring road",
    state:"guj",city:"surat"
  }),true);
  assert.equal(matchesSalesAnalyticsFilters(invoice,{
    status:"Completed",orderNumber:"1042",address:"ring road",
    state:"guj",city:"surat"
  }),false);
  assert.equal(matchesSalesAnalyticsFilters(invoice,{
    status:"Pending",orderNumber:"1042",address:"ring road",
    state:"guj",city:"vadodara"
  }),false);
});

test("sales filters treat blank filters as no restriction and support legacy lowercase address fields",()=>{
  assert.equal(matchesSalesAnalyticsFilters(invoice,{}),true);
  assert.equal(matchesSalesAnalyticsFilters({
    orderNumber:"INV-1",status:"Completed",address:"Main Road",
    state:"Gujarat",city:"Ahmedabad"
  },{
    orderName:"",address:"main",state:"guj",city:"ahmed"
  }),true);
});

test("sales filters safely handle absent and malformed order line arrays",()=>{
  assert.equal(matchesSalesAnalyticsFilters(null,{}),true);
  assert.equal(matchesSalesAnalyticsFilters({subOrders:"not-an-array"},{orderName:"invoice"}),false);
});

test("selecting visible analytics rows preserves selections from other pages",()=>{
  const currentPage=[{_id:"page-1"},{_id:"page-2"}];
  assert.deepEqual(toggleVisibleSalesSelection(["other-page"],currentPage),[
    "other-page","page-1","page-2"
  ]);
});

test("deselecting all visible analytics rows does not clear selections from other pages",()=>{
  const currentPage=[{_id:"page-1"},{_id:"page-2"}];
  assert.deepEqual(toggleVisibleSalesSelection(
    ["other-page","page-1","page-2"],currentPage
  ),["other-page"]);
});

test("visible analytics selection normalizes ids and ignores duplicate or missing keys",()=>{
  const currentPage=[{_id:10},{_id:"20"},{name:"No identifier"},{_id:10}];
  assert.deepEqual(toggleVisibleSalesSelection([20,20],currentPage),["20","10"]);
});

test("select all on an empty page is a safe no-op",()=>{
  assert.deepEqual(toggleVisibleSalesSelection(["keep-me"],[]),["keep-me"]);
});
