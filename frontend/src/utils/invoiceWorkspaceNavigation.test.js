import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("invoice detail has same-screen shortcuts for all key business sections",()=>{
  assert.ok(orderPage.includes('aria-label="Invoice sections"'));
  const targets=[
    "invoice-workspace-metrics",
    "invoice-workspace-invoice",
    "invoice-workspace-payments",
    "invoice-workspace-reminders",
    "invoice-workspace-financial-history",
    "invoice-workspace-activity"
  ];
  for(const target of targets){
    assert.ok(orderPage.includes('href="#'+target+'"'),"shortcut missing for "+target);
    assert.ok(orderPage.includes('id="'+target+'"'),"target missing for "+target);
  }
});

test("invoice section shortcuts remain sticky and touch-scrollable on small screens",()=>{
  assert.ok(stylesheet.includes(".invoice-workspace-jump-nav{"));
  assert.ok(stylesheet.includes("position:sticky"));
  assert.ok(stylesheet.includes("overflow-x:auto"));
  assert.ok(stylesheet.includes("@media(max-width:767.98px)"));
});

test("invoice jump targets have room below the sticky navigation",()=>{
  assert.ok(stylesheet.includes('scroll-margin-top:70px'));
});
