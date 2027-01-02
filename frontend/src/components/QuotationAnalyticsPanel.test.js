import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const component=readFileSync(new URL("./QuotationAnalyticsPanel.jsx",import.meta.url),"utf8");
test("quotation analytics keeps pipeline separate from actual revenue",()=>{
 assert.ok(component.includes("actual invoiced sales"));assert.ok(component.includes("Accepted pipeline"));assert.ok(component.includes("Converted proposals"));
});
test("quotation analytics supports date, customer, item and monthly analysis",()=>{
 assert.ok(component.includes('params.set("from",fromDate)'));assert.ok(component.includes('params.set("to",toDate)'));
 assert.ok(component.includes("Top customers"));assert.ok(component.includes("Most quoted items"));assert.ok(component.includes("Quoted value by month"));
});
