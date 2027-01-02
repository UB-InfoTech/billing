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
  assert.ok(printHandler.includes("printPreviewAudit?.hasErrors"));
});

test("actual preview measurement errors are displayed inside the open preview",()=>{
  assert.ok(builder.includes('className="invoice-builder-print-preview-error" role="alert"'));
  assert.ok(builder.includes("Measuring the invoice pages and checking text, images and page breaks…"));
});

test("a stalled preview iframe has a parent deadline, blocks printing and offers recovery",()=>{
  assert.ok(builder.includes("const timeoutId=window.setTimeout(()=>"));
  assert.ok(builder.includes("Critical: A required invoice design image is still loading."));
  assert.ok(builder.includes("invoice-builder-print-preview-error-actions"));
  assert.ok(builder.includes('onClick={recheckActualPrintPreview}>Wait and recheck</button>'));
  assert.ok(builder.includes("closeActualPrintPreview();importRef.current?.click();"));
  const recheckStart=builder.indexOf("const recheckActualPrintPreview=");
  const recheckEnd=builder.indexOf("useEffect(",recheckStart);
  const recheckHandler=builder.slice(recheckStart,recheckEnd);
  assert.ok(recheckHandler.includes("if(!frame||!previewDocument?.documentElement?.innerHTML?.trim())return;"));
  assert.ok(!recheckHandler.includes("!printPreviewReady"),
    "manual retry must remain available when iframe onLoad never enabled print readiness");
  assert.ok(styles.includes(".invoice-builder-print-preview-error-actions"));
});

test("mobile invoice and diagnostics views use the full available content area independently",()=>{
  assert.ok(styles.includes(".invoice-builder-print-preview-content.is-mobile-invoice{"));
  assert.ok(styles.includes(".invoice-builder-print-preview-content.is-mobile-check{"));
  assert.ok(styles.includes(".invoice-builder-print-preview-content.is-mobile-invoice>.invoice-builder-rendered-audit"));
  assert.ok(styles.includes(".invoice-builder-print-preview-content.is-mobile-check>iframe{display:none}"));
});

test("phone print preview uses an edge-to-edge dynamic viewport and preserves safe areas",()=>{
  const phoneRuleStart=styles.indexOf("@media(max-width:760px){\n  .invoice-builder-print-preview{");
  const phoneRuleEnd=styles.indexOf("\n}",phoneRuleStart);
  const phoneRule=styles.slice(phoneRuleStart,phoneRuleEnd+2);
  assert.ok(phoneRuleStart>=0);
  assert.ok(phoneRule.includes("padding:0"));
  assert.ok(phoneRule.includes("align-items:stretch"));
  assert.ok(phoneRule.includes("height:100dvh"));
  assert.ok(phoneRule.includes(".invoice-builder-print-preview-dialog"));
  assert.ok(phoneRule.includes("width:100%"));
  assert.ok(phoneRule.includes("max-height:100dvh"));
  assert.ok(phoneRule.includes("min-height:0"));
  assert.ok(phoneRule.includes("env(safe-area-inset-top"));
  assert.ok(phoneRule.includes("env(safe-area-inset-bottom"));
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

test("the template gallery and actual print preview have independent modal focus controls",()=>{
  assert.ok(builder.includes('ref={templateDialogRef} className="invoice-builder-template-modal" role="dialog" aria-modal="true"'));
  assert.ok(builder.includes('data-invoice-template-search="true"'));
  assert.ok(builder.includes('ref={printPreviewDialogRef} className="invoice-builder-print-preview"'));
  assert.ok(builder.includes('data-invoice-preview-initial-focus="true"'));
  assert.ok(builder.includes('ref={coordinatedPrintPreviewDialogRef}'));
  assert.ok(builder.includes('data-invoice-coordinated-preview-initial-focus="true"'));
});

test("nested invoice dialogs make the designer background inert and the active dialog modal",()=>{
  assert.ok(builder.includes('aria-modal={!showTemplateLibrary&&!printPreviewOpen&&!coordinatedPrintPreviewOpen}'));
  assert.ok(builder.includes('inert={saving||uploading||htmlImporting||elementImageLoading||showTemplateLibrary||printPreviewOpen||coordinatedPrintPreviewOpen}'));
  assert.ok(builder.includes("inert={coordinatedPrintPreviewOpen}"));
});

test("the template gallery restores its opener, traps keyboard focus and closes on Escape",()=>{
  assert.ok(builder.includes("templateDialogOpenerRef.current=typeof document!==\"undefined\"?document.activeElement:null;"));
  assert.ok(builder.includes('focusInvoiceDialog(dialog,"[data-invoice-template-search=\\"true\\"]");'));
  assert.ok(builder.includes("handleInvoiceDialogKeyDown(\n        event,dialog,()=>setShowTemplateLibrary(false)"));
  assert.ok(builder.includes("restoreInvoiceDialogFocus(templateDialogOpenerRef.current,backButtonRef?.current);"));
});

test("layout proposals are invalidated when template page geometry or background changes",()=>{
  assert.ok(builder.includes("const renderedLayoutPlanContextSnapshot=JSON.stringify(renderedLayoutPlanContext);"));
  assert.ok(builder.includes("templateId:activeTemplate.id"));
  assert.ok(builder.includes("pageSize:activeTemplate.pageSize"));
  assert.ok(builder.includes("orientation:activeTemplate.orientation"));
  assert.ok(builder.includes("printMargins:activeTemplate.printMargins||{}"));
  assert.ok(builder.includes("background:activeTemplate.background||{}"));
  assert.ok(builder.includes("defaultColumns:previewColumns"));
  assert.ok(builder.includes("buildInvoiceLayoutOptimizationPlanPreview(activeTemplate.blocks,layoutOptimizationSuggestions,previewColumns,renderedLayoutPlanContext)"));
  assert.ok(builder.includes("buildInvoiceLayoutOptimizationPlanPreview(activeTemplate.blocks,renderedLayoutOptimizationSuggestions,previewColumns,renderedLayoutPlanContext)"));
  assert.equal(
    builder.split("contextSnapshot!==renderedLayoutPlanContextSnapshot").length-1,
    5,
    "both simple and measured proposals must reject stale context in their invalidation effects and before every apply or rendered preview"
  );
});

test("proposed print preview relays Escape from its iframe and removes its listener",()=>{
  const loadStart=builder.indexOf("const handleCoordinatedPrintPreviewLoad=");
  const loadEnd=builder.indexOf("const closeActualPrintPreview=",loadStart);
  const loadHandler=builder.slice(loadStart,loadEnd);
  assert.ok(loadHandler.includes("coordinatedPrintPreviewFrameEscapeCleanupRef.current?.()"));
  assert.ok(loadHandler.includes("attachInvoiceDialogFrameEscapeHandler("));
  assert.ok(loadHandler.includes("coordinatedPrintPreviewDialogRef.current"));
  assert.ok(loadHandler.includes("closeCoordinatedPrintPreviewRef.current?.()"));
  const closeStart=builder.indexOf("const closeCoordinatedPrintPreview=()=>{");
  const closeEnd=builder.indexOf("closeCoordinatedPrintPreviewRef.current=closeCoordinatedPrintPreview;",closeStart);
  const closeHandler=builder.slice(closeStart,closeEnd);
  assert.ok(closeHandler.includes("coordinatedPrintPreviewFrameEscapeCleanupRef.current?.()"));
  const parentCloseStart=builder.indexOf("const closeActualPrintPreview=()=>{");
  const parentCloseEnd=builder.indexOf("closeActualPrintPreviewRef.current=closeActualPrintPreview;",parentCloseStart);
  const parentClose=builder.slice(parentCloseStart,parentCloseEnd);
  assert.ok(parentClose.includes("coordinatedPrintPreviewFrameEscapeCleanupRef.current?.()"),
    "closing the parent preview must also release the proposed preview's iframe listener");
});

test("actual print preview relays Escape from its iframe and removes the listener when closed",()=>{
  const bindingStart=builder.indexOf(
    "printPreviewFrameEscapeCleanupRef.current=attachInvoiceDialogFrameEscapeHandler("
  );
  const bindingEnd=builder.indexOf(");",bindingStart);
  const binding=builder.slice(bindingStart,bindingEnd);
  assert.ok(bindingStart>=0&&bindingEnd>bindingStart);
  assert.ok(binding.includes("frame,printPreviewDialogRef.current"));
  assert.ok(binding.includes("closeActualPrintPreviewRef.current?.()"));
  const closeStart=builder.indexOf("const closeActualPrintPreview=()=>{");
  const closeEnd=builder.indexOf("closeActualPrintPreviewRef.current=closeActualPrintPreview;",closeStart);
  const closeHandler=builder.slice(closeStart,closeEnd);
  assert.ok(closeHandler.indexOf("printPreviewFrameEscapeCleanupRef.current?.()")<
    closeHandler.indexOf("pageRebalanceTransactionRef.current.invalidate()"),
    "closing the dialog must remove the iframe keyboard listener before disposing the preview");
  const loadStart=builder.indexOf("const handleActualPreviewLoad=");
  const loadEnd=builder.indexOf("const recheckActualPrintPreview=",loadStart);
  const loadHandler=builder.slice(loadStart,loadEnd);
  assert.ok(loadHandler.includes("printPreviewFrameEscapeCleanupRef.current?.()"));
  assert.ok(loadHandler.includes("attachInvoiceDialogFrameEscapeHandler("),
    "a newly loaded invoice iframe must receive its own Escape listener");
});

test("actual and proposed print previews restore focus and trap only the active dialog",()=>{
  assert.ok(builder.includes("printPreviewOpenerRef.current=typeof document!==\"undefined\"?document.activeElement:null;"));
  assert.ok(builder.includes('focusInvoiceDialog(printPreviewDialogRef.current,"[data-invoice-preview-initial-focus]");'));
  assert.ok(builder.includes("if(coordinatedPrintPreviewWasOpenRef.current)return;"));
  assert.ok(builder.includes("restoreInvoiceDialogFocus(printPreviewOpenerRef.current,backButtonRef?.current);"));
  assert.ok(builder.includes("coordinatedPrintPreviewOpenerRef.current=typeof document!==\"undefined\"?document.activeElement:null;"));
  assert.ok(builder.includes('focusInvoiceDialog(coordinatedPrintPreviewDialogRef.current,"[data-invoice-coordinated-preview-initial-focus]");'));
  assert.ok(builder.includes("restoreInvoiceDialogFocus(coordinatedPrintPreviewOpenerRef.current,printPreviewDialogRef.current);"));
});


test("saved, reset and discarded invoice designs clean up only unreferenced background resources",()=>{
  const settings=readFileSync(new URL("../pages/Settings.jsx",import.meta.url),"utf8");
  const saveStart=settings.indexOf("onSave={async design=>");
  const saveEnd=settings.indexOf("onClose={closeInvoiceBuilder}",saveStart);
  const saveHandler=settings.slice(saveStart,saveEnd);
  const persistence=saveHandler.indexOf('axios.put(apiBase+"/api/invoice-config"');
  const cleanup=saveHandler.indexOf("discardUnusedInvoiceDesignBackgroundResources(previousSavedDesign,savedConfig?.design)");
  assert.ok(persistence>=0&&cleanup>persistence,
    "older design resources must not be discarded until the replacement design has been saved");

  const cleanupHelper=settings.slice(
    settings.indexOf("async function discardUnusedInvoiceDesignBackgroundResources"),
    settings.indexOf("const defaultWorkflow")
  );
  assert.ok(cleanupHelper.includes("getInvoiceBackgroundResourcesToDiscard(sourceDesign,retainedDesign)"));
  assert.ok(cleanupHelper.includes('"/api/invoice-config/background-discard"'));
  assert.ok(cleanupHelper.includes("Promise.all"));

  const discardStart=settings.indexOf("const discardInvoiceBuilderChanges=");
  const discardEnd=settings.indexOf("const invoiceDesign=",discardStart);
  const discardHandler=settings.slice(discardStart,discardEnd);
  assert.ok(discardHandler.includes("discardedDraft"));
  assert.ok(discardHandler.includes("savedDesign"));
  assert.ok(discardHandler.includes("discardUnusedInvoiceDesignBackgroundResources(discardedDraft,savedDesign)"),
    "discarding unsaved imported references should clean their files without touching the saved design");

  const resetStart=settings.indexOf("const resetInvoiceConfig=");
  const resetEnd=settings.indexOf("const closeInvoiceBuilder=",resetStart);
  const resetHandler=settings.slice(resetStart,resetEnd);
  assert.ok(resetHandler.indexOf('axios.post(apiBase+"/api/invoice-config/reset"')<
    resetHandler.indexOf("discardUnusedInvoiceDesignBackgroundResources(previousSavedDesign,resetConfig?.design)"),
    "reset should clean previous design resources only after the default configuration is stored");
});


test("superseded invoice PDF imports and page selections discard uncommitted print sidecars",()=>{
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  const uploadStart=builder.indexOf("const handleUpload=async file=>{");
  const uploadEnd=builder.indexOf("const applyReferencePageSelection=async()=>{",uploadStart);
  const upload=builder.slice(uploadStart,uploadEnd);
  assert.ok(upload.includes("const importRequestId=++referenceScanRequestRef.current;"));
  assert.ok(upload.includes("if(importRequestId!==referenceScanRequestRef.current){"),
    "a newer import must invalidate the previous import before it changes the design");
  const importSidecarUpload=upload.indexOf("const printImage=await uploadPdfPrintBackgroundImage(preparedPrintImage,background.url)");
  const importStaleCheck=upload.indexOf("if(importRequestId!==referenceScanRequestRef.current){",importSidecarUpload);
  const importDiscard=upload.indexOf("await discardInvoiceBackgroundResource(printImage.url)",importStaleCheck);
  const importDesignUpdate=upload.indexOf("updateActive({",importSidecarUpload);
  assert.ok(importSidecarUpload>=0&&importStaleCheck>importSidecarUpload
    &&importDiscard>importStaleCheck&&importDesignUpdate>importDiscard,
    "a superseded import must discard its new page image before changing the active design");
  assert.ok(upload.includes("if(importRequestId===referenceScanRequestRef.current){"),
    "an old import must not clear the loading state or error message of the newest import");

  const selectionStart=builder.indexOf("const applyReferencePageSelection=async()=>{");
  const selectionEnd=builder.indexOf("useEffect(()=>{",selectionStart);
  const selection=builder.slice(selectionStart,selectionEnd);
  const selectionUpload=selection.indexOf("const printImage=await uploadPdfPrintBackgroundImage(prepared.printImage,activeTemplate.background.url)");
  const selectionStale=selection.indexOf("if(requestId!==referenceScanRequestRef.current){",selectionUpload);
  const selectionDiscard=selection.indexOf("await discardInvoiceBackgroundResource(printImage.url)",selectionStale);
  const selectionCommit=selection.indexOf("updateDesign(nextDesign)",selectionUpload);
  assert.ok(selectionUpload>=0&&selectionStale>selectionUpload
    &&selectionDiscard>selectionStale&&selectionCommit>selectionDiscard,
    "a cancelled page selection must discard its uncommitted image before updating the template");
  const acceptedPage=selection.indexOf("const nextDesign={");
  const acceptedCleanup=selection.indexOf("getInvoiceBackgroundResourcesToDiscard(localDesign,nextDesign)",acceptedPage);
  const pageUpdate=selection.indexOf("updateDesign(nextDesign)",acceptedCleanup);
  const cleanupOldPages=selection.indexOf("obsoletePageResources.map(discardInvoiceBackgroundResource)",pageUpdate);
  assert.ok(acceptedPage>=0&&acceptedCleanup>acceptedPage&&pageUpdate>acceptedCleanup&&cleanupOldPages>pageUpdate,
    "superseded draft PDF pages and their alternate PNG/WebP sidecars should be removed only after the new page is accepted");
  assert.ok(selection.includes('uploadedPrintImageUrl="";'),
    "a page image becomes draft-owned only after the active template accepts it");
  const migrationStart=builder.indexOf("const prepareSavedPdfPage=async()=>{");
  const migrationEnd=builder.indexOf("prepareSavedPdfPage();",migrationStart);
  const migration=builder.slice(migrationStart,migrationEnd);
  assert.ok(migration.includes("await discardInvoiceBackgroundResource(preview.url)"),
    "an old saved-PDF repair must not leave an orphaned raster after its template changes");
});


test("PDF sidecar uploads wait for cleanup of the same page image variants",()=>{
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  assert.ok(builder.includes('import {createInvoiceBackgroundCleanupQueue} from "../utils/invoiceBackgroundCleanupQueue.js";'));
  assert.ok(builder.includes("const invoiceBackgroundCleanupQueue=createInvoiceBackgroundCleanupQueue();"));
  assert.ok(builder.includes("await invoiceBackgroundCleanupQueue.wait(backgroundUrls);"));
  assert.ok(builder.includes("invoiceBackgroundCleanupQueue.discard(key,async()=>{"));
  const uploadStart=builder.indexOf("async function uploadPdfPrintBackgroundImage");
  const uploadEnd=builder.indexOf("async function createPdfPrintBackgroundImage",uploadStart);
  const upload=builder.slice(uploadStart,uploadEnd);
  assert.ok(upload.indexOf("waitForInvoiceBackgroundDiscards([expectedBase+\".png\",expectedBase+\".webp\"])")
    <upload.indexOf('axios.post(API+"/api/invoice-config/background-preview"'),
    "a page re-upload must wait for both old formats to finish cleanup before writing the same page");
});

test("image imports verify that the original background can decode before the design is accepted",()=>{
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  const importStart=builder.indexOf("const handleUpload=async file=>{");
  const importEnd=builder.indexOf("const applyReferencePageSelection=async()=>{",importStart);
  const handler=builder.slice(importStart,importEnd);
  const scanCatch=handler.indexOf("scanError=error.message");
  const decodeCheck=handler.indexOf("await verifyInvoiceBackgroundImageFile(file)");
  const designUpdate=handler.indexOf("updateActive({");
  assert.ok(scanCatch>=0&&decodeCheck>scanCatch&&designUpdate>decodeCheck,
    "a scan failure must be distinguished from an undecodable background before saving the imported design");
  assert.ok(handler.includes('if(background.type==="image"&&!scan)'));
});


test("background print findings let the user replace the reference instead of selecting a nonexistent element",()=>{
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  const warningStart=builder.indexOf("{visiblePrintWarnings.length>0?(");
  const actionsStart=builder.indexOf('<div className="invoice-builder-rendered-finding-actions">',warningStart);
  const actionsEnd=builder.indexOf("</div>",actionsStart);
  const actions=builder.slice(actionsStart,actionsEnd);
  assert.ok(builder.includes("const canChooseAnotherReference=issue.blockId===\"page-background\""),
    "page-background findings should share one replacement action instead of duplicating it");
  assert.ok(builder.includes("!visiblePrintWarnings.slice(0,index).some(previousIssue=>"),
    "only the first visible page-background finding should expose the reference replacement action");
  assert.ok(actions.includes("canChooseAnotherReference&&"),
    "the shared reference replacement action should be rendered on the first matching finding");
  assert.ok(actions.includes("closeActualPrintPreview();importRef.current?.click();"),
    "choosing a replacement should close the print check and open the existing PDF/image importer");
  assert.ok(actions.includes("Choose another reference"));
  const recheckStart=builder.indexOf("const canRecheckAssets=");
  const recheckEnd=builder.indexOf("const printGeometryFixPlan=",recheckStart);
  const recheckRule=builder.slice(recheckStart,recheckEnd);
  assert.ok(!recheckRule.includes("required-pdf-background-unprepared"),
    "a PDF without a prepared raster must be replaced or re-imported, not offered an ineffective wait action");
  assert.ok(actions.includes("activeTemplate.blocks.some(block=>block.id===issue.blockId)"),
    "only IDs that belong to real editable blocks should show the Edit element action");
  assert.ok(!actions.includes('issue.blockId!=="page-number-badge"'),
    "automatically generated page-number badges must not be presented as editable blocks");
});
