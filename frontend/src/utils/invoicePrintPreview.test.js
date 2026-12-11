import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
const styles=readFileSync(new URL("../components/InvoicePrintBuilder.css",import.meta.url),"utf8");

test("actual print preview provides separate invoice and print-check views on mobile",()=>{
  assert.ok(builder.includes('className="invoice-builder-print-preview-mobile-nav"'));
  assert.ok(builder.includes('onClick={()=>setMobilePrintPreviewPanel("invoice")}'));
  assert.ok(builder.includes('onClick={()=>setMobilePrintPreviewPanel("check")}'));
  assert.ok(builder.includes('"invoice-builder-print-preview-content is-mobile-"+mobilePrintPreviewPanel'));
});

test("reviewing an issue page returns to the invoice view before scrolling it into view",()=>{
  const handoff=builder.indexOf("const showInvoicePreviewPage=pageNumber=>");
  const switchPanel=builder.indexOf('setMobilePrintPreviewPanel("invoice")',handoff);
  const animation=builder.indexOf("window.requestAnimationFrame",handoff);
  const jump=builder.indexOf("jumpToPrintPage(pageNumber)",handoff);
  assert.ok(handoff>=0&&switchPanel>handoff&&animation>switchPanel&&jump>animation);
  assert.ok(builder.includes("showInvoicePreviewPage(issue.pageNumber)"));
});

test("unresolved image decoding blocks actual printing until the preview is rechecked",()=>{
  const timeoutStart=builder.indexOf("const hasMeasuredIncompleteImage=");
  const timeoutEnd=builder.indexOf("setPrintPreviewAudit",timeoutStart);
  const timeoutHandling=builder.slice(timeoutStart,timeoutEnd);
  assert.ok(timeoutStart>=0);
  assert.ok(timeoutHandling.includes('severity:"error"'));
  assert.ok(timeoutHandling.includes("Printing is paused"));
  const printStart=builder.indexOf("const printActualInvoice=");
  const printEnd=builder.indexOf("useEffect(",printStart);
  const printHandler=builder.slice(printStart,printEnd);
  assert.ok(printHandler.includes("!printPreviewAudit?.hasErrors"));
});

test("actual preview measurement errors are displayed inside the open preview",()=>{
  assert.ok(builder.includes('className="invoice-builder-print-preview-error" role="alert"'));
  assert.ok(builder.includes("Measuring the invoice pages and checking text, images and page breaks…"));
});

test("mobile invoice and diagnostics views use the full available content area independently",()=>{
  assert.ok(styles.includes(".invoice-builder-print-preview-content.is-mobile-invoice{"));
  assert.ok(styles.includes(".invoice-builder-print-preview-content.is-mobile-check{"));
  assert.ok(styles.includes(".invoice-builder-print-preview-content.is-mobile-invoice>.invoice-builder-rendered-audit"));
  assert.ok(styles.includes(".invoice-builder-print-preview-content.is-mobile-check>iframe{display:none}"));
});

test("mobile print preview actions fit into a full-width two-column button row",()=>{
  assert.ok(styles.includes(".invoice-builder-print-preview-footer>div{"));
  assert.ok(styles.includes("grid-template-columns:repeat(2,minmax(0,1fr));width:100%;gap:8px;"));
  assert.ok(styles.includes("min-height:44px;padding:8px 9px;font-size:12px;"));
});

test("mobile print review does not weaken the existing print safety checks",()=>{
  const printStart=builder.indexOf("const printActualInvoice=");
  const printEnd=builder.indexOf("useEffect(",printStart);
  const printHandler=builder.slice(printStart,printEnd);
  assert.ok(printHandler.includes("!printPreviewReady"));
  assert.ok(printHandler.includes("!printPreviewAudit?.pageCount"));
  assert.ok(printHandler.includes("printPreviewAudit?.hasErrors"));
});

test("save failures from Settings are passed into and shown by the open designer",()=>{
  const settings=readFileSync(new URL("../pages/Settings.jsx",import.meta.url),"utf8");
  assert.ok(settings.includes("saveError={invoiceError}"));
  assert.ok(settings.includes('setInvoiceError("");setInvoiceBuilderOpen(true);'));
  assert.ok(builder.includes('saveError=""'));
  assert.ok(builder.includes('className="invoice-builder-save-error" role="alert" aria-live="assertive"'));
});

test("the inline save error remains visible in the mobile builder",()=>{
  assert.ok(styles.includes(".invoice-builder-save-error{"));
  assert.ok(styles.includes("@media(max-width:760px){\n  .invoice-builder-save-error{"));
});

test("an error stops the mobile print-check loading indicator and a new measurement clears the old error",()=>{
  assert.ok(builder.includes('mobilePrintPreviewPanel==="check"&&!printPreviewReady&&!printPreviewAudit&&!printPreviewError'));
  const handlerStart=builder.indexOf("const handleActualPreviewLoad=");
  const handlerEnd=builder.indexOf("const recheckActualPrintPreview=",handlerStart);
  const handler=builder.slice(handlerStart,handlerEnd);
  const clearError=handler.indexOf('setPrintPreviewError("");');
  const tryStart=handler.indexOf("try{");
  assert.ok(clearError>=0&&clearError<tryStart,"a fresh measurement clears the previous error before waiting for assets");
});
