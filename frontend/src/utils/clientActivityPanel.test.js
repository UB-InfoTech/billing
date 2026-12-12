import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const panel=readFileSync(new URL("../components/ClientActivityPanel.jsx",import.meta.url),"utf8");
const styles=readFileSync(new URL("../components/ClientActivityPanel.css",import.meta.url),"utf8");

test("customer activity shows the current balance beside a linked invoice follow-up",()=>{
  assert.ok(panel.includes("activity.linkedInvoice"));
  assert.ok(panel.includes("activity.linkedInvoice.orderNumber"));
  assert.ok(panel.includes('money(activity.linkedInvoice.dueAmount)+" due"'));
  assert.ok(panel.includes('activity.linkedInvoice.status==="Cancelled"'));
  assert.ok(panel.includes('activity.relatedOrderId?"Open invoice":"Open record"'));
});

test("linked invoice balance states remain visually distinct and readable on mobile",()=>{
  assert.ok(styles.includes(".client-activity-invoice-balance.is-due{"));
  assert.ok(styles.includes(".client-activity-invoice-balance.is-paid{"));
  assert.ok(styles.includes(".client-activity-invoice-balance.is-cancelled{"));
  assert.ok(styles.includes("overflow-wrap:anywhere"));
});
