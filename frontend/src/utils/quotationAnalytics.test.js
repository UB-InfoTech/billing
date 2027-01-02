import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const page=readFileSync(new URL("../pages/Quotations.jsx",import.meta.url),"utf8");
const panel=readFileSync(new URL("../components/QuotationAnalyticsPanel.jsx",import.meta.url),"utf8");
const api=readFileSync(new URL("../../../backend/routes/quotationRoutes.js",import.meta.url),"utf8");

test("quotation performance report is reachable from the quotation workspace",()=>{
  assert.ok(page.includes("QuotationAnalyticsPanel"));
  assert.ok(page.includes("setReportsOpen"));
  assert.ok(page.includes("Performance"));
});

test("quotation analytics presents proposal pipeline separately from invoiced sales",()=>{
  assert.ok(panel.includes("Accepted pipeline"));
  assert.ok(panel.includes("Converted proposals"));
  assert.ok(panel.includes("report.reportingNote"));
  assert.ok(api.includes("not realised sales or revenue"));
  assert.ok(panel.includes("Quoted value by month"));
});

test("quotation analytics refreshes when the shared quotation date filters change",()=>{
  assert.ok(panel.includes('params.set("from",fromDate)'));
  assert.ok(panel.includes('params.set("to",toDate)'));
  assert.ok(panel.includes("Top customers"));
  assert.ok(panel.includes("Most quoted items"));
});
