import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const table=readFileSync(new URL("../components/DynamicTable.jsx",import.meta.url),"utf8");
const responsiveStyles=readFileSync(new URL("../responsive.css",import.meta.url),"utf8");

test("mobile row selection gives the entire checkbox label a 44-pixel hit area",()=>{
  assert.ok(table.includes('<label className="dynamic-table-mobile-row-select">'));
  assert.ok(table.includes("checked={selectedIds.includes(String(getRowKey(row,index)))}"));
  assert.ok(table.includes("onChange={()=>onToggleRow?.(String(getRowKey(row,index)))}"));
  const mobileSelection=responsiveStyles.slice(responsiveStyles.lastIndexOf("/* Make the complete mobile row-selection"));
  assert.ok(mobileSelection.includes("width:44px;"));
  assert.ok(mobileSelection.includes("height:44px;"));
  assert.ok(mobileSelection.includes("min-height:44px;"));
});

test("mobile row-selection checkboxes have a record-specific accessible name",()=>{
  assert.ok(table.includes("mobilePrimaryColumnKey"));
  assert.ok(table.includes("displayValue(getValue(row,mobilePrimaryColumnKey))"));
  assert.ok(table.includes('aria-label={`Select'));
  assert.ok(table.includes("`row ${index+1}`"));
});

test("mobile select-all control keeps a comfortable label hit area and checkbox size",()=>{
  const selectAllStart=responsiveStyles.lastIndexOf(".dynamic-table-mobile-selection label{");
  const mobileSelection=responsiveStyles.slice(selectAllStart);
  assert.ok(selectAllStart>=0);
  assert.ok(mobileSelection.includes("min-height:44px;"));
  assert.ok(mobileSelection.includes(".dynamic-table-mobile-selection input{"));
  assert.ok(mobileSelection.includes("width:20px;"));
  assert.ok(mobileSelection.includes("height:20px;"));
});

test("all mobile table cards use 44-pixel action buttons and dropdowns across modules",()=>{
  const mobileControls=responsiveStyles.slice(responsiveStyles.lastIndexOf("/* Keep controls in every mobile table card"));
  assert.ok(mobileControls.includes(".dynamic-table-mobile-cards .dynamic-table-actions-cell .btn{"));
  assert.ok(mobileControls.includes("min-height:44px;"));
  assert.ok(mobileControls.includes(".dynamic-table-mobile-cards .form-select{"));
  assert.ok(mobileControls.includes("padding-top:8px;"));
  assert.ok(mobileControls.includes("padding-bottom:8px;"));
});
