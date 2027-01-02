import test from "node:test";
import assert from "node:assert/strict";
import { getQuotationPrintPageSetup } from "./quotationPrintSettings.js";

test("quotation print page setup supports A4 and A5 in portrait and landscape", () => {
  const cases = [
    ["A4", "portrait", 210, 297],
    ["A4", "landscape", 297, 210],
    ["A5", "portrait", 148, 210],
    ["A5", "landscape", 210, 148]
  ];

  for (const [pageSize, orientation, widthMm, heightMm] of cases) {
    const setup = getQuotationPrintPageSetup(pageSize, orientation);
    assert.equal(setup.pageSize, pageSize);
    assert.equal(setup.orientation, orientation);
    assert.equal(setup.widthMm, widthMm);
    assert.equal(setup.heightMm, heightMm);
    assert.match(setup.pageRule, new RegExp("@page quotationDocument \\{ size: " + pageSize + " " + orientation));
    assert.match(setup.pageRule, /page: quotationDocument/);
  }
});

test("invalid page settings safely fall back to A4 portrait", () => {
  const setup = getQuotationPrintPageSetup("A3; } body { display:none", "sideways");
  assert.equal(setup.pageSize, "A4");
  assert.equal(setup.orientation, "portrait");
  assert.equal(setup.widthMm, 210);
  assert.equal(setup.heightMm, 297);
  assert.doesNotMatch(setup.pageRule, /A3|display:none|sideways/);
});
