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

test("the invoice builder cannot leave while a background file is being uploaded and scanned",()=>{
  assert.ok(builder.includes('disabled={saving||uploading}'));
  assert.ok(builder.includes('uploading?"Wait for the design to finish importing":"Return to invoice settings"'));
  assert.ok(builder.includes("setUploading(true);"));
  assert.ok(builder.includes("setUploading(false);"));
});
test("refreshing or closing the browser during an import or save prompts before abandoning it",()=>{
  assert.ok(builder.includes("if(!uploading&&!saving)return undefined;"));
  assert.ok(builder.includes("window.addEventListener(\"beforeunload\",preventLeaving);"));
  assert.ok(builder.includes("return ()=>window.removeEventListener(\"beforeunload\",preventLeaving);"));
  assert.ok(builder.includes("},[uploading,saving]);"));
});

test("the invoice designer freezes editing while saving and presents an accessible progress state",()=>{
  assert.ok(builder.includes('<div className="invoice-builder-app" aria-busy={saving} inert={saving}>'));
  assert.ok(builder.includes('className="invoice-builder-saving-shield" role="status" aria-live="polite"'));
  assert.ok(builder.includes("<strong>Saving invoice design</strong>"));
  assert.ok(builder.includes("Your changes are being saved."));
  assert.ok(styles.includes(".invoice-builder-saving-shield{"));
  assert.ok(styles.includes("position:fixed;inset:0;z-index:1085;"));
});
