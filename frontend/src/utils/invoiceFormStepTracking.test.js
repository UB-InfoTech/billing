import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getActiveInvoiceFormStep} from "./invoiceFormStepTracking.js";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

const section=(step,{visible=true,height=100}={})=>({
  isIntersecting:visible,
  intersectionRect:{height},
  target:{id:"invoice-step-"+step}
});

test("the invoice step indicator follows the section occupying the visible tracking area",()=>{
  assert.equal(getActiveInvoiceFormStep([
    section("details",{height:40}),
    section("items",{height:120}),
    section("review",{height:20})
  ]),"items");
});

test("hidden sections and unrelated page elements do not change the active invoice step",()=>{
  assert.equal(getActiveInvoiceFormStep([
    section("details",{visible:false,height:200}),
    section("payments",{height:300}),
    section("review",{height:40})
  ]),"review");
  assert.equal(getActiveInvoiceFormStep([]),null);
  assert.equal(getActiveInvoiceFormStep(null),null);
});

test("invoice form observes its own scrolling area and releases the observer when closed",()=>{
  assert.ok(orderPage.includes("ref={invoiceModalBodyRef}"));
  assert.ok(orderPage.includes("new window.IntersectionObserver"));
  assert.ok(orderPage.includes("root,"));
  assert.ok(orderPage.includes("return()=>observer.disconnect()"));
});

test("mobile step shortcuts leave room for the sticky navigation when scrolling to a section",()=>{
  assert.match(stylesheet,/invoice-create-body #invoice-step-details,[\s\S]*?scroll-margin-top:76px/);
  assert.match(orderPage,/invoiceModalBodyRef\.current\?\.querySelector\("#invoice-step-"\+step\)/);
});

test("the invoice modal uses the dynamic phone viewport with a legacy height fallback",()=>{
  const mobileStyles=stylesheet.slice(stylesheet.indexOf("/* Keep the invoice form clear of device cut-outs"));
  assert.ok(mobileStyles.includes(".invoice-modal-backdrop{height:100vh;height:100dvh}"));
  assert.ok(mobileStyles.includes("height:100vh;height:100dvh;min-height:100vh;min-height:100dvh"));
});

test("invoice header, form body and sticky save actions respect device safe areas",()=>{
  const mobileStyles=stylesheet.slice(stylesheet.indexOf("/* Keep the invoice form clear of device cut-outs"));
  assert.ok(mobileStyles.includes("env(safe-area-inset-top, 0px)"));
  assert.ok(mobileStyles.includes("env(safe-area-inset-left, 0px)"));
  assert.ok(mobileStyles.includes("env(safe-area-inset-right, 0px)"));
  assert.ok(mobileStyles.includes("env(safe-area-inset-bottom, 0px)"));
  assert.ok(mobileStyles.includes(".invoice-create-body .invoice-save-footer{"));
});

test("invoice form traps visible keyboard focus, closes with Escape and restores its opener",()=>{
  assert.ok(orderPage.includes("const invoiceFormReturnFocusRef = useRef(null);"));
  assert.ok(orderPage.includes('if(returnTarget?.isConnected&&typeof returnTarget.focus==="function")'));
  assert.ok(orderPage.includes('data-invoice-form-initial-focus={step==="details"?"true":undefined}'));
  assert.ok(orderPage.includes('if(event.key==="Escape"){'));
  assert.ok(orderPage.includes("if(!orderSubmitting)closeInvoiceForm();"));
  assert.ok(orderPage.includes("event.shiftKey&&document.activeElement===first"));
  assert.ok(orderPage.includes("!event.shiftKey&&document.activeElement===last"));
  assert.ok(orderPage.includes("element.getClientRects().length>0"));
  assert.ok(orderPage.includes('!element.closest("[inert]")'));
  assert.ok(orderPage.includes('document.addEventListener("keydown",handleInvoiceFormKeyDown);'));
  assert.ok(orderPage.includes('document.removeEventListener("keydown",handleInvoiceFormKeyDown)'));
});

test("invoice form does not steal focus from nested settings and E-Way Bill dialogs",()=>{
  assert.ok(orderPage.includes("if(formSettingsOpen||itemSettingsOpen||paymentFormSettingsOpen||showEwayBillModal){"));
});

test("saving an invoice keeps the progress shield as the only keyboard focus target",()=>{
  assert.ok(orderPage.includes('ref={modalRef} className="modal show d-block invoice-modal-backdrop"'));
  assert.ok(orderPage.includes('<div className="modal-content invoice-create-modal border-0" aria-busy={orderSubmitting} inert={orderSubmitting}>'));
  assert.ok(orderPage.includes('data-invoice-saving-focus="true" tabIndex="0" role="status"'));
  assert.ok(orderPage.includes("if(orderSubmitting&&savingTarget){"));
  assert.ok(orderPage.includes("if(!orderSubmitting)closeInvoiceForm();"));
  assert.ok(orderPage.includes('disabled={orderSubmitting}>Cancel</button>'));
});

test("the invoice form compacts sticky controls in short phone viewports without hiding fields or save actions",()=>{
  const compactStyles=stylesheet.slice(stylesheet.lastIndexOf("/* Keep the invoice form usable when the phone keyboard"));
  assert.ok(compactStyles.includes("@media(max-width:767.98px) and (max-height:560px)"));
  assert.ok(compactStyles.includes("scroll-padding-top:58px;"));
  assert.ok(compactStyles.includes("scroll-padding-bottom:172px;"));
  assert.ok(compactStyles.includes(".invoice-mobile-step-nav button{"));
  assert.ok(compactStyles.includes("min-height:36px;"));
  assert.ok(compactStyles.includes(".invoice-create-body .invoice-save-footer{"));
  assert.ok(compactStyles.includes("env(safe-area-inset-bottom, 0px)"));
  assert.ok(compactStyles.includes(".invoice-save-footer .btn{min-height:38px}"));
  assert.ok(compactStyles.includes(".invoice-create-header #invoice-modal-title+.small.text-secondary{display:none}"));
  assert.ok(orderPage.includes("Save invoice changes"));
  assert.ok(orderPage.includes("Save invoice"));
});

test("mobile invoice item actions meet the 44-pixel touch target without relying on drag",()=>{
  const touchRules=stylesheet.slice(stylesheet.indexOf("/* Reordering invoice lines must work without native HTML drag support. */"));
  assert.ok(touchRules.includes(".order-config-item-drag-handle{display:none!important}"));
  assert.ok(touchRules.includes(".order-config-item-reorder-controls .btn{width:44px;height:44px;min-width:44px}"));
  assert.ok(touchRules.includes(".invoice-create-body .order-config-item-row .btn{min-height:44px}"));
  assert.ok(touchRules.includes(".invoice-create-body .card-header>.btn{min-height:44px}"));
  assert.ok(orderPage.includes('title="Move item up"'));
  assert.ok(orderPage.includes('title="Move item down"'));
  assert.ok(orderPage.includes('aria-label={`Remove item ${index+1}`}'));
  assert.ok(orderPage.includes("<i className=\"bi bi-plus-lg me-1\"></i>Add item"));
});

test("calculated item totals are announced when quantities or rates change",()=>{
  assert.ok(orderPage.includes('className="invoice-item-summary-value invoice-item-summary-total" role="status" aria-live="polite" aria-atomic="true"'));
  assert.ok(orderPage.includes("<strong>{lineSummary.amount}</strong>"));
  assert.ok(orderPage.includes("lineSummary.amountCalculation"));
});
