import { INVOICE_DESIGN_PRESETS } from "./invoiceTemplateLibrary.js";

const SUPPORTED_COLUMN_KEYS = new Set([
  "sr", "designNumber", "description", "hsnCode", "quantity", "qtyUnit",
  "cut", "MTR", "shortPcs", "unitPrice", "discount", "taxable", "amount"
]);

const FALLBACK_TEMPLATE_KEY = "modern-business";

const QUOTATION_DESIGN_PRESETS = Object.freeze(
  INVOICE_DESIGN_PRESETS.map(preset => Object.freeze({
    key: String(preset.key),
    name: String(preset.name),
    category: String(preset.category || "General business"),
    description: String(preset.description || ""),
    accent: String(preset.accent || "#3569b6"),
    deep: String(preset.deep || "#1d3c68"),
    soft: String(preset.soft || "#edf4ff"),
    border: String(preset.border || "#cfddf1"),
    header: ["band", "split", "warm", "center", "dark", "minimal"].includes(preset.header)
      ? preset.header
      : "split",
    pageSize: preset.pageSize === "A5" ? "A5" : "A4",
    orientation: preset.orientation === "landscape" ? "landscape" : "portrait",
    columns: Object.freeze(
      (Array.isArray(preset.columns) ? preset.columns : [])
        .filter(column => SUPPORTED_COLUMN_KEYS.has(String(column?.key || "")))
        .map(column => Object.freeze({
          key: String(column.key),
          label: column.key === "discount" ? "Discount" : String(column.label || column.key),
          width: Math.max(3, Math.min(40, Number(column.width) || 10))
        }))
    )
  }))
);

const QUOTATION_TEMPLATE_KEYS = new Set(QUOTATION_DESIGN_PRESETS.map(preset => preset.key));

function getQuotationTemplatePreset(key) {
  const requested = String(key || "");
  const selected = QUOTATION_DESIGN_PRESETS.find(preset => preset.key === requested);
  return selected || QUOTATION_DESIGN_PRESETS.find(preset => preset.key === FALLBACK_TEMPLATE_KEY);
}

function getQuotationTemplateKeys() {
  return QUOTATION_DESIGN_PRESETS.map(preset => preset.key);
}

function isSupportedQuotationTemplate(key) {
  return QUOTATION_TEMPLATE_KEYS.has(String(key || ""));
}

export {
  FALLBACK_TEMPLATE_KEY,
  QUOTATION_DESIGN_PRESETS,
  getQuotationTemplatePreset,
  getQuotationTemplateKeys,
  isSupportedQuotationTemplate
};
