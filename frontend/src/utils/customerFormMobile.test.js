import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const page=readFileSync(new URL("../pages/Clients.jsx",import.meta.url),"utf8");
const styles=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("saving a customer locks the form and shows a keyboard-accessible progress state",()=>{
  assert.ok(page.includes('aria-busy={formSaving} inert={formSaving}'));
  assert.ok(page.includes('data-customer-saving-focus="true"'));
  assert.ok(page.includes('tabIndex="0"'));
  assert.ok(page.includes('role="status"'));
  assert.ok(page.includes('aria-live="polite"'));
  assert.ok(page.includes("Please keep this window open while the customer is being saved."));
  assert.ok(page.includes("disabled={formSaving}"));
  assert.ok(page.includes('!element.closest("[inert]")'));
});

test("customer save blocks Escape and warns before a browser exit",()=>{
  const keyStart=page.indexOf("const handleCustomerModalKeyDown");
  const keyEnd=page.indexOf("\n  };",keyStart);
  const keyHandler=page.slice(keyStart,keyEnd);
  assert.ok(keyHandler.includes("if(formSaving)"));
  assert.ok(keyHandler.includes("event.preventDefault();"));
  const unloadStart=page.indexOf("if(!showModal||!formSaving)return undefined;");
  const unloadEnd=page.indexOf("},[showModal,formSaving]);",unloadStart);
  const unloadGuard=page.slice(unloadStart,unloadEnd);
  assert.ok(unloadGuard.includes('window.addEventListener("beforeunload",preventLeaving);'));
  assert.ok(unloadGuard.includes('window.removeEventListener("beforeunload",preventLeaving)'));
});

test("customer form fits the mobile safe areas and keeps footer actions at least 44 pixels high",()=>{
  const mobile=styles.slice(styles.lastIndexOf("/* Full-screen customer forms must clear"));
  assert.ok(mobile.includes("env(safe-area-inset-top, 0px)"));
  assert.ok(mobile.includes("env(safe-area-inset-right, 0px)"));
  assert.ok(mobile.includes("env(safe-area-inset-left, 0px)"));
  assert.ok(mobile.includes("env(safe-area-inset-bottom, 0px)"));
  assert.ok(mobile.includes(".customer-form-workspace>.modal-footer>.btn{"));
  assert.ok(mobile.includes("min-height:44px"));
});
