import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getClientInvoiceDueStatus} from "./clientBilling.js";

const panel=readFileSync(new URL("../components/ClientActivityPanel.jsx",import.meta.url),"utf8");
const styles=readFileSync(new URL("../components/ClientActivityPanel.css",import.meta.url),"utf8");
const followUps=readFileSync(new URL("../pages/ClientFollowUps.jsx",import.meta.url),"utf8");
const followUpStyles=readFileSync(new URL("../pages/ClientFollowUps.css",import.meta.url),"utf8");
const quotationsPage=readFileSync(new URL("../pages/Quotations.jsx",import.meta.url),"utf8");

test("customer activity shows the current balance beside a linked invoice follow-up",()=>{
  assert.ok(panel.includes("activity.linkedInvoice"));
  assert.ok(panel.includes("activity.linkedInvoice.orderNumber"));
  assert.ok(panel.includes("linkedInvoiceDueDescription"));
  assert.ok(panel.includes('Overdue by "+linkedInvoiceDueStatus.daysOverdue'));
  assert.ok(panel.includes('Due today · "+linkedInvoiceDueAmount'));
  assert.ok(panel.includes('calendarDate(linkedInvoiceDueStatus.dueDate)'));
  assert.ok(panel.includes('activity.linkedInvoice.status==="Cancelled"'));
  assert.ok(panel.includes('activity.relatedOrderId?"Open invoice":"Open record"'));
});

test("quotation lifecycle events from the CRM timeline open the exact quotation record",()=>{
  assert.ok(panel.includes('quotation_created:"Quotation created"'));
  assert.ok(panel.includes('quotation_revised:"Quotation revised"'));
  assert.ok(panel.includes('quotation_sent:"Quotation sent"'));
  assert.ok(panel.includes('quotation_viewed:"Quotation viewed"'));
  assert.ok(panel.includes('quotation_accepted:"Quotation accepted"'));
  assert.ok(panel.includes('quotation_rejected:"Quotation declined"'));
  assert.ok(panel.includes('quotation_converted:"Quotation converted"'));
  assert.ok(panel.includes('quotation_link_created:"Customer quotation link created"'));
  assert.ok(panel.includes('label:"Quotations, bills & payments"'));
  assert.ok(panel.includes("quotations, invoices, payments and account changes"));
  assert.ok(panel.includes('activity.source==="quotation"'));
  assert.ok(panel.includes('/quotations?openQuotation='));
  assert.ok(quotationsPage.includes('useSearchParams'));
  assert.ok(quotationsPage.includes('searchParams.get("openQuotation")'));
  assert.ok(quotationsPage.includes('openView({ _id: requestedQuotationId })'));
});

test("linked invoice balance states remain visually distinct and readable on mobile",()=>{
  assert.ok(styles.includes(".client-activity-invoice-balance.is-due{"));
  assert.ok(styles.includes(".client-activity-invoice-balance.is-paid{"));
  assert.ok(styles.includes(".client-activity-invoice-balance.is-cancelled{"));
  assert.ok(styles.includes("overflow-wrap:anywhere"));
});

test("customer activity uses the same overdue and due-today states as the Follow-ups page",()=>{
  assert.ok(panel.includes("getFollowUpDueState(activity)"));
  assert.ok(panel.includes('activityDueState==="overdue"?"Reminder overdue · "'));
  assert.ok(panel.includes('activityDueState==="today"?"Reminder due today · "'));
  assert.ok(followUps.includes('label:"Overdue reminders"'));
  assert.ok(followUps.includes("<span>Overdue reminders</span>"));
  assert.ok(followUps.includes('state==="overdue"?"Reminder overdue · "'));
  assert.ok(panel.includes('activityDueState==="overdue"?"is-overdue"'));
  assert.ok(followUps.includes("const dueState=getFollowUpDueState;"));
  assert.ok(styles.includes(".client-activity-entry-foot .is-overdue{"));
  assert.ok(styles.includes(".client-activity-entry-foot .is-due-today{"));
});

test("the global Follow-ups page distinguishes reminder due time from the invoice payment deadline",()=>{
  assert.ok(followUps.includes('import {getClientInvoiceDueStatus} from "../utils/clientBilling";'));
  assert.ok(followUps.includes("item.linkedInvoice.date"));
  assert.ok(followUps.includes("item.linkedInvoice.paymentTerms"));
  assert.ok(followUps.includes('Overdue by "+linkedInvoiceDueDays'));
  assert.ok(followUps.includes('Invoice due today · Balance "+money(item.linkedInvoice.dueAmount)'));
  assert.ok(followUps.includes('Balance "+money(item.linkedInvoice.dueAmount)+" · Due "+formatInvoiceDueDate'));
  assert.ok(followUpStyles.includes(".client-followup-invoice-state .is-overdue{"));
  assert.ok(followUpStyles.includes(".client-followup-invoice-state .is-due-today{"));
});

test("linked invoice overdue badges use the configured payment terms",()=>{
  const status=getClientInvoiceDueStatus({
    type:"Invoice",
    date:new Date(2026,10,1),
    paymentTerms:"30",
    due:375.5,
    orderStatus:"Pending"
  },new Date(2026,11,12,12,0,0,0));
  assert.equal(status.isOverdue,true);
  assert.equal(status.daysOverdue,11);
  assert.ok(panel.includes("linkedInvoiceDueStatus?.isOverdue"));
  assert.ok(panel.includes("aria-label="));
});
