import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const quotationRoute = readFileSync(new URL("../../../backend/routes/quotationRoutes.js", import.meta.url), "utf8");
import {
  FALLBACK_TEMPLATE_KEY,
  QUOTATION_DESIGN_PRESETS,
  getQuotationTemplatePreset,
  getQuotationTemplateKeys,
  isSupportedQuotationTemplate
} from "./quotationTemplateLibrary.js";

test("quotation presets reuse all current industry-specific invoice designs", () => {
  assert.equal(QUOTATION_DESIGN_PRESETS.length, 15);
  for (const preset of QUOTATION_DESIGN_PRESETS) {
    assert.ok(preset.key);
    assert.ok(preset.name);
    assert.ok(preset.category);
    assert.match(preset.accent, /^#[0-9a-f]{6}$/i);
    assert.match(preset.deep, /^#[0-9a-f]{6}$/i);
    assert.ok(["band", "split", "warm", "center", "dark", "minimal"].includes(preset.header));
    assert.ok(["A4", "A5"].includes(preset.pageSize));
    assert.ok(["portrait", "landscape"].includes(preset.orientation));
    assert.ok(preset.columns.some(column => column.key === "description"));
    assert.ok(preset.columns.some(column => column.key === "amount"));
  }
});

test("quotation template lookup falls back safely for legacy and unknown names", () => {
  assert.equal(FALLBACK_TEMPLATE_KEY, "modern-business");
  assert.equal(getQuotationTemplatePreset("modern-business").key, "modern-business");
  assert.equal(getQuotationTemplatePreset("business").key, FALLBACK_TEMPLATE_KEY);
  assert.equal(getQuotationTemplatePreset("untrusted-template-name").key, FALLBACK_TEMPLATE_KEY);
  assert.equal(isSupportedQuotationTemplate("modern-business"), true);
  assert.equal(isSupportedQuotationTemplate("../uploads/private.pdf"), false);
});

test("frontend quotation design keys remain aligned with the server allow-list", () => {
  for (const key of getQuotationTemplateKeys()) {
    assert.ok(quotationRoute.includes('"' + key + '"'), "server allows " + key);
  }
});

test("discount preset columns use a label matching the monetary discount value", () => {
  const discountColumns = QUOTATION_DESIGN_PRESETS.flatMap(preset =>
    preset.columns.filter(column => column.key === "discount")
  );
  assert.ok(discountColumns.length > 0);
  assert.ok(discountColumns.every(column => column.label === "Discount"));
});

test("template keys and item columns are returned as immutable safe values", () => {
  const keys = getQuotationTemplateKeys();
  assert.equal(keys.length, 15);
  assert.equal(new Set(keys).size, keys.length);
  for (const preset of QUOTATION_DESIGN_PRESETS) {
    assert.ok(preset.columns.every(column => typeof column.label === "string" && column.width >= 3 && column.width <= 40));
    assert.ok(preset.columns.every(column => [
      "sr", "designNumber", "description", "hsnCode", "quantity", "qtyUnit",
      "cut", "MTR", "shortPcs", "unitPrice", "discount", "taxable", "amount"
    ].includes(column.key)));
  }
});
