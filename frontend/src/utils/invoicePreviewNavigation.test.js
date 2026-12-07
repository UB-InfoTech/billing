import test from "node:test";
import assert from "node:assert/strict";
import { INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS } from "./invoicePreviewNavigation.js";

test("page navigation highlight is screen-only and cannot leak into printed invoices", () => {
  assert.ok(INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS.startsWith("@media screen{"));
  assert.ok(INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS.includes(".design-sheet.invoice-preview-page-highlight"));
  assert.equal(INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS.includes("@media print"), false);
});
