import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");
const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const followUpsPage=readFileSync(new URL("../pages/ClientFollowUps.jsx",import.meta.url),"utf8");

test("invoice detail remains a full-height mobile workspace with scrollable content",()=>{
  const mobileStyles=stylesheet.slice(stylesheet.lastIndexOf("/* Invoice detail workspace: keep toolbar"));
  assert.ok(mobileStyles.includes(".invoice-view-backdrop{"));
  assert.ok(mobileStyles.includes(".invoice-view-dialog{"));
  assert.ok(mobileStyles.includes(".invoice-view-modal{"));
  assert.ok(mobileStyles.includes("height:100vh;\n    height:100dvh;"));
  assert.ok(stylesheet.includes(".customer-view-body,\n  .invoice-view-body {\n    flex: 1 1 auto !important;"));
  assert.ok(stylesheet.includes("overflow-y: auto !important;"));
});

test("invoice detail toolbar and footer clear device cut-outs and home-indicator areas",()=>{
  const mobileStyles=stylesheet.slice(stylesheet.lastIndexOf("/* Invoice detail workspace: keep toolbar"));
  assert.ok(mobileStyles.includes("env(safe-area-inset-top, 0px)"));
  assert.ok(mobileStyles.includes("env(safe-area-inset-left, 0px)"));
  assert.ok(mobileStyles.includes("env(safe-area-inset-right, 0px)"));
  assert.ok(mobileStyles.includes("env(safe-area-inset-bottom, 0px)"));
  assert.ok(mobileStyles.includes(".invoice-view-footer{"));
});

test("mobile invoice detail keeps payments and customer activity in the same workspace",()=>{
  assert.ok(orderPage.includes('className="modal-body invoice-view-body invoice-workspace-body"'));
  assert.ok(orderPage.includes("Payment history"));
  assert.ok(orderPage.includes('id="invoice-workspace-activity"'));
  assert.ok(orderPage.includes("<ClientActivityPanel"));
});

test("the invoice detail outstanding balance uses warning styling only while a balance remains",()=>{
  assert.ok(orderPage.includes('className={"invoice-workspace-metric "+(viewingInvoiceDue>0?"is-outstanding":"is-received")}'));
  assert.ok(orderPage.includes("<span>Outstanding amount</span>"));
  assert.ok(stylesheet.includes(".invoice-workspace-metric.is-outstanding>strong{color:#a95e22}"));
  assert.ok(stylesheet.includes(".invoice-workspace-metric.is-received>strong{color:#168154}"));
});

test("the detail workspace never presents a negative or non-finite outstanding balance",()=>{
  assert.ok(orderPage.includes("const viewingInvoiceDue=Number.isFinite(dueAmountValue)?Math.max(0,dueAmountValue):0;"));
});

test("outstanding invoice detail shows the existing payment-term due date or overdue days",()=>{
  assert.ok(orderPage.includes('import {getClientInvoiceDueStatus} from "../utils/clientBilling.js";'));
  assert.ok(orderPage.includes("date:viewingOrder?.orderDate||viewingOrder?.createdAt"));
  assert.ok(orderPage.includes("paymentTerms:viewingOrder?.paymentTerms"));
  assert.ok(orderPage.includes("getClientInvoiceDueStatus({"));
  assert.ok(orderPage.includes("viewingInvoiceDueStatus.isOverdue"));
  assert.ok(orderPage.includes("viewingInvoiceDueStatus.isDueToday"));
  assert.ok(orderPage.includes('"Due today"'));
  assert.ok(orderPage.includes('"Overdue by "+viewingInvoiceDueStatus.daysOverdue'));
  assert.ok(orderPage.includes('viewingInvoiceDueStatus.isDueToday?"is-due-today"'));
  assert.ok(stylesheet.includes(".invoice-workspace-due-hint.is-overdue{"));
  assert.ok(stylesheet.includes(".invoice-workspace-due-hint.is-due-today{"));
});

test("payment history never shows a zero total while loading or after a failed request",()=>{
  const totalGuard=orderPage.indexOf("!invoiceDetailPaymentsLoading&&!invoiceDetailPaymentsError&&(");
  const totalBlock=orderPage.indexOf('className="invoice-workspace-payment-total"',totalGuard);
  assert.ok(totalGuard>=0&&totalBlock>totalGuard);
  assert.ok(orderPage.includes("invoiceDetailPaymentsError&&("));
  assert.ok(orderPage.includes("Try again"));
  assert.ok(orderPage.includes("formatInvoiceWorkspaceMoney(invoiceDetailSummary.paymentEntryTotal)"));
});

test("invoice payment follow-ups use the shared collection lifecycle and retain a direct invoice link",()=>{
  assert.ok(orderPage.includes('automationKey:"invoice_collection_reminder"'));
  assert.ok(orderPage.includes('relatedOrderId:String(viewingOrder._id)'));
  assert.ok(orderPage.includes('dueAt:dueDate.toISOString(),'));
  assert.ok(orderPage.includes("getInvoiceFollowUpDueDate(invoiceFollowUpDate)"));
  assert.ok(orderPage.includes("min={getInvoiceFollowUpEarliestDate()}"));
  assert.ok(orderPage.includes("response.data?.alreadyExists"));
  assert.ok(orderPage.includes("A payment follow-up is already scheduled for this invoice."));
  assert.ok(followUpsPage.includes('navigate("/orders?openInvoice="+encodeURIComponent(item.relatedOrderId))'));
});


test("Orders Excel export uses payment terms for due dates and explicit due status",()=>{
  assert.ok(orderPage.includes("...getInvoiceDueExportFields(order)"));
  assert.ok(orderPage.includes('import {getInvoiceDueExportFields} from "../utils/clientBilling.js";'));
  assert.ok(!orderPage.includes("Due_Days: Math.floor((new Date(order.orderDate) - new Date()) / 86400000)"));
});
