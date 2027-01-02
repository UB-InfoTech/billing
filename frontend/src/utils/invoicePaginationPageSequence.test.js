import test from "node:test";
import assert from "node:assert/strict";
import { analyzeInvoicePagination } from "./invoicePaginationHints.js";

const page = pageNumber => ({
  pageNumber,
  blocks: [{ id: "items-" + pageNumber, type: "items_table", rows: [] }]
});

test("pagination audit warns when physical page labels repeat", () => {
  const warnings = analyzeInvoicePagination([page(1), page(2), page(2)]);
  const warning = warnings.find(item => item.id === "printed-page-number-sequence");
  assert.ok(warning);
  assert.equal(warning.severity, "error");
  assert.deepEqual(warning.duplicatePageNumbers, [2]);
  assert.equal(warning.fixable, false);
});

test("pagination audit warns when physical page labels skip or reverse", () => {
  const skipped = analyzeInvoicePagination([page(1), page(3)]);
  const skippedWarning = skipped.find(item => item.id === "printed-page-number-sequence");
  assert.ok(skippedWarning);
  assert.match(skippedWarning.detail, /page 1 is followed by page 3/);

  const reversed = analyzeInvoicePagination([page(2), page(1)]);
  const reversedWarning = reversed.find(item => item.id === "printed-page-number-sequence");
  assert.ok(reversedWarning);
  assert.match(reversedWarning.detail, /page 1 follows page 2/);
});

test("pagination audit allows a single partial-page measurement without requiring page one", () => {
  const warnings = analyzeInvoicePagination([page(4)]);
  assert.equal(warnings.some(item => item.id === "printed-page-number-sequence"), false);
});

test("pagination audit does not report a valid consecutive physical page sequence", () => {
  const warnings = analyzeInvoicePagination([page(1), page(2), page(3)]);
  assert.equal(warnings.some(item => item.id === "printed-page-number-sequence"), false);
});
