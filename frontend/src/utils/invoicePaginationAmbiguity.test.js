import test from "node:test";
import assert from "node:assert/strict";
import { analyzeInvoicePagination, buildMeasuredPageRebalancePlan } from "./invoicePaginationHints.js";

test("multiple item tables on one page are reported and never auto-rebalanced", () => {
  const pages = [
    { pageNumber: 1, itemCapacityMm: 100, blocks: [
      { id: "items-a", type: "items_table", rows: [{ itemNumber: 1, height: 20 }] },
      { id: "items-b", type: "items_table", rows: [{ itemNumber: 2, height: 20 }] }
    ] },
    { pageNumber: 2, itemCapacityMm: 100, blocks: [
      { id: "items-c", type: "items_table", rows: [{ itemNumber: 3, height: 20 }] }
    ] }
  ];
  const warning = analyzeInvoicePagination(pages).find(issue => issue.id === "multiple-item-tables-page-1");
  assert.ok(warning);
  assert.equal(warning.tableCount, 2);
  assert.equal(warning.fixable, false);
  assert.match(warning.detail, /Automatic row rebalancing is disabled/);
  assert.deepEqual(buildMeasuredPageRebalancePlan(pages).moves, []);
});
