import test from "node:test";
import assert from "node:assert/strict";
import {getDynamicTableSortLabel,getVisibleSelectionState} from "./dynamicTableUtils.js";

test("visible row selection uses the same fallback row keys as rendered checkboxes",()=>{
  const rows=[{name:"Alpha"},{name:"Beta"},{name:"Gamma"}];
  assert.deepEqual(getVisibleSelectionState(rows,["0","2"]),{
    selectedCount:2,allSelected:false,partiallySelected:true
  });
});

test("visible row selection handles custom keys and ignores selections outside the current page",()=>{
  const rows=[{id:10},{id:20}];
  assert.deepEqual(getVisibleSelectionState(rows,["20","30"],row=>row.id),{
    selectedCount:1,allSelected:false,partiallySelected:true
  });
});

test("select all is false for an empty list and true only when every visible row is selected",()=>{
  assert.deepEqual(getVisibleSelectionState([],["1"]),{
    selectedCount:0,allSelected:false,partiallySelected:false
  });
  assert.deepEqual(getVisibleSelectionState([{id:"a"},{id:"b"}],["a","b"],row=>row.id),{
    selectedCount:2,allSelected:true,partiallySelected:false
  });
});

test("sortable column labels announce the current and next sort direction",()=>{
  assert.equal(getDynamicTableSortLabel("Invoice date","date","date","asc"),
    "Sort by Invoice date. Currently sorted ascending. Activate to sort descending.");
  assert.equal(getDynamicTableSortLabel("Invoice date","date","date","desc"),
    "Sort by Invoice date. Currently sorted descending. Activate to sort ascending.");
  assert.equal(getDynamicTableSortLabel("Customer","customer","date","asc"),
    "Sort by Customer. Activate to sort ascending.");
});
