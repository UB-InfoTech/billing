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
