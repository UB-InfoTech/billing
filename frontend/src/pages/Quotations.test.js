import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./Quotations.jsx", import.meta.url), "utf8");

test("quotation settings are accessible from the main quotation toolbar", () => {
  assert.ok(page.includes("onClick={openSettings}"));
  assert.ok(page.includes("Settings</button>"));
  assert.ok(page.includes('axios.patch(API + "/api/quotations/settings"'));
  assert.ok(page.includes('role="dialog" aria-modal="true" aria-labelledby="quotation-settings-title"'));
  assert.ok(page.includes("Quotation settings"));
});

test("business owners can configure quotation numbering and see a live example", () => {
  assert.ok(page.includes('id="quotation-settings-prefix"'));
  assert.ok(page.includes('id="quotation-settings-suffix"'));
  assert.ok(page.includes('id="quotation-settings-padding"'));
  assert.ok(page.includes("maxLength={20}"));
  assert.ok(page.includes('min="3" max="10" step="1"'));
  assert.ok(page.includes("Example quotation number"));
  assert.ok(page.includes('String(settingsDraft.prefix ?? "")'));
  assert.ok(page.includes('"1".padStart('));
  assert.ok(page.includes('String(settingsDraft.suffix ?? "")'));
});

test("new quotation defaults include validity, GST and reusable terms", () => {
  assert.ok(page.includes("settings.defaultValidityDays || 15"));
  assert.ok(page.includes("settings.defaultTaxPercentage ?? 5"));
  assert.ok(page.includes("termsAndConditions: settings.defaultTerms || []"));
  assert.ok(page.includes('id="quotation-settings-validity"'));
  assert.ok(page.includes('min="1" max="365"'));
  assert.ok(page.includes('id="quotation-settings-tax"'));
  assert.ok(page.includes('min="0" max="100" step="0.01"'));
  assert.ok(page.includes('id="quotation-settings-terms"'));
  assert.ok(page.includes("slice(0, 50)"));
});

test("quotation settings are loaded independently and can be retried after a failed request", () => {
  assert.ok(page.includes("const loadQuotationSettings = useCallback(async"));
  assert.ok(page.includes("Promise.allSettled(["));
  assert.ok(page.includes("setSettingsLoaded(true)"));
  assert.ok(page.includes("setSettingsLoadError(true)"));
  assert.ok(page.includes("onClick={settingsLoaded ? openSettings : loadQuotationSettings}"));
  assert.ok(page.includes("settingsLoading ? \"Loading settings…\" : settingsLoadError ? \"Retry settings\""));
  assert.ok(page.includes("disabled={loading || settingsSaving || settingsLoading}"));
});

test("saving quotation settings does not silently overwrite existing quotation records", () => {
  assert.ok(page.includes("Existing quotation numbers and saved values will not be changed."));
  assert.ok(page.includes("They will apply to new quotations; existing quotations are unchanged."));
  assert.ok(page.includes("setSettings(saved)"));
  assert.ok(page.includes("setSettingsDraft(saved)"));
});
