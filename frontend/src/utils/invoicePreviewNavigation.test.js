import test from "node:test";
import assert from "node:assert/strict";
import { INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS } from "./invoicePreviewNavigation.js";

test("page navigation highlight is screen-only and cannot leak into printed invoices", () => {
  assert.match(INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS, /^@media screen\\{/);
  assert.match(INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS, /\\.design-sheet\\.invoice-preview-page-highlight/);
  assert.doesNotMatch(INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS, /@media\\s+print/i);
});
