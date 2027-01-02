import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
const styles=readFileSync(new URL("../components/InvoicePrintBuilder.css",import.meta.url),"utf8");

test("invoice builder keeps the full save label on desktop and provides a compact mobile label",()=>{
  assert.ok(builder.includes('<span className="invoice-builder-save-label-full">Save &amp; use design</span>'));
  assert.ok(builder.includes('<span className="invoice-builder-save-label-compact">Save</span>'));
  assert.ok(styles.includes(".invoice-builder-save-label-full{display:none}"));
  assert.ok(styles.includes(".invoice-builder-save-label-compact{display:inline}"));
});

test("mobile save action has an explicit accessible name and does not ellipsize its compact label",()=>{
  assert.ok(builder.includes('aria-label={saving?"Saving invoice design":"Save and use this invoice design"}'));
  assert.ok(styles.includes(".invoice-builder-top-actions .btn-primary{max-width:none;flex:0 0 auto;white-space:nowrap}"));
  assert.ok(styles.includes(".invoice-builder-save-label-compact{display:inline}"));
});

test("mobile Add, Edit and template panels use touch-friendly independent scrolling",()=>{
  const mobileStyles=styles.slice(styles.lastIndexOf("/* Keep nested editor panels smooth"));
  assert.ok(mobileStyles.includes(".invoice-builder-fields,"));
  assert.ok(mobileStyles.includes(".invoice-builder-properties,"));
  assert.ok(mobileStyles.includes(".invoice-builder-template-results{"));
  assert.ok(mobileStyles.includes("-webkit-overflow-scrolling:touch;"));
  assert.ok(mobileStyles.includes("overscroll-behavior:contain;"));
  assert.ok(mobileStyles.includes("touch-action:pan-x;"));
});

test("mobile layout review scrolls within a bounded area instead of displacing the invoice canvas",()=>{
  const reviewRule=styles.slice(styles.lastIndexOf("/* Keep the expanded layout review useful"));
  assert.ok(reviewRule.includes(".invoice-builder-print-check{"));
  assert.ok(reviewRule.includes("max-height:min(42vh,320px);"));
  assert.ok(reviewRule.includes("overflow-y:auto;"));
  assert.ok(reviewRule.includes("-webkit-overflow-scrolling:touch;"));
  assert.ok(reviewRule.includes("overscroll-behavior:contain;"));
});

test("every mobile panel transition uses one shared reset for temporary canvas modes",()=>{
  assert.ok(builder.includes("const switchMobilePanel=panel=>{"));
  assert.ok(builder.includes("setTouchMoveMode(false);"));
  assert.ok(builder.includes("setMultiSelectMode(false);"));
  assert.ok(builder.includes("setMobilePanel(panel);"));
  assert.equal(builder.split("setMobilePanel(").length-1,1,
    "All panel changes should use the shared reset helper");
  for(const panel of ["fields","design","settings"]){
    assert.ok(builder.includes('onClick={()=>switchMobilePanel("'+panel+'")}'),
      "The "+panel+" tab should use the shared panel transition");
  }
  assert.ok(builder.includes('onClick={()=>switchMobilePanel("settings")}'),
    "Edit shortcuts should use the shared panel transition");
  assert.ok(builder.includes('aria-label={"Finish selecting'));
});

test("mobile editor panel tabs keep a visible keyboard focus indicator",()=>{
  assert.ok(styles.includes(".invoice-builder-mobile-tabs button:focus-visible{outline:3px solid #2563eb;outline-offset:2px}"));
});

test("the full-screen mobile editor follows the dynamic viewport and respects phone safe areas",()=>{
  const mobileShell=styles.slice(styles.lastIndexOf("/* Keep full-screen mobile editor controls"));
  assert.ok(mobileShell.includes(".invoice-builder-overlay{"));
  assert.ok(mobileShell.includes("height:100vh;"));
  assert.ok(mobileShell.includes("height:100dvh;"));
  assert.ok(mobileShell.includes("max-height:100dvh;"));
  assert.ok(mobileShell.includes("padding-top:calc(8px + env(safe-area-inset-top, 0px));"));
  assert.ok(mobileShell.includes("padding-bottom:calc(7px + env(safe-area-inset-bottom, 0px));"));
});

test("mobile actual print preview header and footer clear the notch and home-indicator areas",()=>{
  const mobileShell=styles.slice(styles.lastIndexOf("/* The actual print preview is a second full-screen surface"));
  assert.ok(mobileShell.includes("height:100dvh;"));
  assert.ok(mobileShell.includes("padding-top:calc(10px + env(safe-area-inset-top, 0px));"));
  assert.ok(mobileShell.includes("padding-bottom:calc(10px + env(safe-area-inset-bottom, 0px));"));
});

test("opening the invoice designer focuses its Back button after the lazy screen mounts",()=>{
  assert.ok(builder.includes("backButtonRef?.current?.focus();"));
  assert.ok(builder.includes("},[backButtonRef]);"));
});

test("the invoice builder cannot leave while PDF, HTML or embedded-image imports are running",()=>{
  assert.ok(builder.includes("disabled={saving||uploading||htmlImporting||elementImageLoading}"));
  assert.ok(builder.includes("Wait for HTML conversion to finish"));
  assert.ok(builder.includes("Wait for the image to finish reading"));
  assert.ok(builder.includes("setUploading(true);"));
  assert.ok(builder.includes("setUploading(false);"));
  assert.ok(builder.includes("setHtmlImporting(true);"));
  assert.ok(builder.includes("setHtmlImporting(false);"));
  assert.ok(builder.includes("setElementImageLoading(true);"));
  assert.ok(builder.includes("setElementImageLoading(false);"));
});
test("refreshing or closing the browser during any import or save prompts before abandoning it",()=>{
  assert.ok(builder.includes("if(!uploading&&!htmlImporting&&!elementImageLoading&&!saving)return undefined;"));
  assert.ok(builder.includes("window.addEventListener(\"beforeunload\",preventLeaving);"));
  assert.ok(builder.includes("return ()=>window.removeEventListener(\"beforeunload\",preventLeaving);"));
  assert.ok(builder.includes("},[uploading,htmlImporting,elementImageLoading,saving]);"));
});

test("the invoice designer freezes editing during every save and import and announces the active task",()=>{
  assert.ok(builder.includes('inert={saving||uploading||htmlImporting||elementImageLoading||showTemplateLibrary||printPreviewOpen||coordinatedPrintPreviewOpen}'));
  assert.ok(builder.includes('className="invoice-builder-busy-shield" role="status" aria-live="polite"'));
  assert.ok(builder.includes("Saving invoice design"));
  assert.ok(builder.includes("Importing HTML design"));
  assert.ok(builder.includes("Adding image element"));
  assert.ok(builder.includes("Importing PDF or image"));
  assert.ok(styles.includes(".invoice-builder-busy-shield{"));
  assert.ok(styles.includes("position:fixed;inset:0;z-index:1085;"));
});
test("global keyboard shortcuts cannot mutate invoice design during save or any import",()=>{
  const start=builder.indexOf("const handleShortcut=event=>{");
  const end=builder.indexOf('window.addEventListener("keydown",handleShortcut)',start);
  const handler=builder.slice(start,end);
  assert.ok(handler.includes("const busy=shortcuts.saving||shortcuts.uploading||shortcuts.htmlImporting||shortcuts.elementImageLoading;"));
  assert.ok(handler.includes("if(!busy)shortcuts.save();"));
  assert.ok(handler.includes("if(busy)return;"));
  assert.ok(handler.indexOf("if(busy)return;")<handler.indexOf('if(action==="undo")'));
  assert.ok(handler.indexOf("if(busy)return;")<handler.indexOf('if(action==="redo")'));
  assert.ok(handler.indexOf("if(busy)return;")<handler.indexOf('if(action==="duplicate")'));
  assert.ok(handler.indexOf("if(busy)return;")<handler.indexOf('if(action==="delete")'));
  assert.ok(builder.includes("htmlImporting,\n    elementImageLoading"));
});
test("an aborted embedded-image read releases the busy state and allows retry",()=>{
  const start=builder.indexOf("const handleElementImageUpload=file=>{");
  const end=builder.indexOf("const handleUpload=async file=>",start);
  const handler=builder.slice(start,end);
  assert.ok(handler.includes("reader.onabort=()=>{"));
  assert.ok(handler.includes('setError("Image reading was interrupted. Choose the image again.");'));
  assert.ok(handler.includes("reader.onabort=()=>{\n      setError("));
  assert.ok(handler.includes("setElementImageLoading(false);"));
  assert.ok(handler.includes("if(elementImageRef.current)elementImageRef.current.value=\"\";"),
    "the file input should be cleared so the same image can be selected again");
});
