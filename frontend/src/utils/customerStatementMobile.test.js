import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const page=readFileSync(new URL("../pages/Clients.jsx",import.meta.url),"utf8");
const styles=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("customer statement actions remain available and readable in the mobile layout",()=>{
  assert.ok(page.includes('className="modal-footer customer-view-footer customer-statement-footer"'));
  assert.ok(page.includes('onClick={closeCustomerStatement}>Back to customer</button>'));
  assert.ok(page.includes('onClick={()=>window.print()} disabled={!statementData||statementLoading}'));
});

test("customer statement uses the dynamic phone viewport and respects notch and home-indicator safe areas",()=>{
  const mobile=styles.slice(styles.lastIndexOf("/* Keep the full-screen customer statement"));
  assert.ok(mobile.includes("@media(max-width:767.98px)"));
  assert.ok(mobile.includes("max-height:100vh;"));
  assert.ok(mobile.includes("max-height:100dvh;"));
  assert.ok(mobile.includes("min-height:100dvh;"));
  assert.ok(mobile.includes("env(safe-area-inset-top, 0px)"));
  assert.ok(mobile.includes("env(safe-area-inset-left, 0px)"));
  assert.ok(mobile.includes("env(safe-area-inset-right, 0px)"));
  assert.ok(mobile.includes("env(safe-area-inset-bottom, 0px)"));
});

test("statement filters and footer buttons meet phone touch-target sizing",()=>{
  const mobile=styles.slice(styles.lastIndexOf("/* Keep the full-screen customer statement"));
  assert.ok(mobile.includes(".customer-statement-filter .form-select{"));
  assert.ok(mobile.includes("min-height:44px;"));
  assert.ok(mobile.includes(".customer-statement-footer .btn{"));
});
