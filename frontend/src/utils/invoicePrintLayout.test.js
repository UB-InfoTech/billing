import test from "node:test";
import assert from "node:assert/strict";
import { analyzeInvoiceLayout, applySafeInvoiceLayoutFixes, buildInvoiceLayoutOptimizationSuggestions, buildInvoiceRenderedLayoutOptimizationSuggestions, buildInvoiceLayoutOptimizationPlanPreview, buildInvoiceColumnOptimizationPreview, applyInvoiceLayoutOptimizationSuggestion, applyInvoiceLayoutOptimizationPlan } from "./invoiceLayoutQuality.js";
import { isInvoicePointerIdMatch, getInvoiceDragCancelSnapshot, getInvoiceGridSnapPosition, getInvoiceGroupGridSnapMove, getInvoiceBlockMeasurement, getInvoiceBlockMeasurementBounds, getInvoiceBlockMeasurementPatch } from "./invoiceBlockGeometry.js";
import { getInvoiceBuilderShortcutAction } from "./invoiceBuilderKeyboard.js";
import { INVOICE_DESIGN_PRESETS, createInvoiceDesignTemplate } from "./invoiceTemplateLibrary.js";
import { analyzeInvoicePagination, buildMeasuredPageRebalancePlan } from "./invoicePaginationHints.js";
import { analyzeRenderedInvoiceMetrics, measureRenderedInvoiceDocument } from "./invoiceRenderedPrintCheck.js";
import {
  estimateInvoiceTextOverflow,
  getInvoiceMarginWarnings,
  getInvoicePrintGeometry,
  getInvoicePrintableAreaInset,
  isInvoiceBlockWithinPrintableArea
} from "./invoicePrintFit.js";


test("invoice grid snapping supports fine intervals and keeps blocks on the page", () => {
  assert.deepEqual(getInvoiceGridSnapPosition(10.8, 22.3, 20, 12, 1), {