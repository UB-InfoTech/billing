import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
 filterClientBillingTransactions,
 getClientBillingFilterCounts,
 getClientBillingSummary,
 getClientInvoiceDueStatus,
 getInvoiceDueDate,
 getInvoiceDueExportFields,
 buildClientCollectionReminder,
 getClientCollectionReminderMinAt,
 getDefaultClientCollectionReminderAt
} from "./clientBilling.js";

const panel=readFileSync(new URL("../components/ClientBillingPanel.jsx",import.meta.url),"utf8");
const styles=readFileSync(new URL("../components/ClientBillingPanel.css",import.meta.url),"utf8");
const followUps=readFileSync(new URL("../pages/ClientFollowUps.jsx",import.meta.url),"utf8");
const customerTimeline=readFileSync(new URL("../components/ClientActivityPanel.jsx",import.meta.url),"utf8");
const customersPage=readFileSync(new URL("../pages/Clients.jsx",import.meta.url),"utf8");

const entries=[
 {type:"Invoice",orderNumber:"INV-100",amount:1200,paid:500,due:700,orderStatus:"Pending",date:"2026-12-01",paymentTerms:"Advance"},
 {type:"Invoice",orderNumber:"INV-099",amount:300,paid:300,due:0,orderStatus:"Completed",date:"2026-11-25"},
 {type:"Invoice",orderNumber:"INV-098",amount:900,paid:0,due:900,orderStatus:"Cancelled",date:"2026-11-20"},
 {type:"Payment",orderNumber:"INV-100",amount:500,method:"UPI",reference:"UPI-ABC-99",date:"2026-12-02"},
 {type:"Credit Note",creditNoteNumber:"CN-12",amount:100,status:"Posted",date:"2026-12-03"},
 {type:"Credit Note",creditNoteNumber:"CN-11",amount:50,status:"Cancelled",date:"2026-11-19"}
];

test("customer billing summary excludes cancelled invoices from outstanding totals",()=>{
 const summary=getClientBillingSummary(entries,{creditBalance:250},new Date(2026,11,12,12));
 assert.deepEqual(summary,{
  invoiceCount:2,
  paymentCount:1,
  received:500,
  outstanding:700,
  outstandingInvoiceCount:1,
  availableCredit:250,
  overdueAmount:700,
  overdueInvoiceCount:1,
  activeCreditNoteCount:1
 });
});

test("customer billing totals safely handle missing and invalid values",()=>{
 const summary=getClientBillingSummary([
  {type:"Invoice",due:"not-a-number",orderStatus:"Pending"},
  {type:"Payment",amount:undefined},
  {type:"Invoice",due:75,orderStatus:"In Process"}
 ],{creditBalance:null});
 assert.equal(summary.outstanding,75);
 assert.equal(summary.received,0);
 assert.equal(summary.availableCredit,0);
 assert.equal(summary.outstandingInvoiceCount,1);
});

test("billing filters return accurate record counts",()=>{
 assert.deepEqual(getClientBillingFilterCounts(entries,new Date(2026,11,12,12)),{
  all:6,Invoice:3,Payment:1,"Credit Note":2,overdue:1
 });
});

test("billing search finds invoice numbers, references, methods and credit note numbers",()=>{
 assert.equal(filterClientBillingTransactions(entries,{search:"inv-100"}).length,2);
 assert.equal(filterClientBillingTransactions(entries,{filter:"Payment",search:"upi-abc"}).length,1);
 assert.equal(filterClientBillingTransactions(entries,{filter:"Credit Note",search:"cn-12"}).length,1);
 assert.equal(filterClientBillingTransactions(entries,{search:"missing"}).length,0);
});

test("billing search is trimmed, case-insensitive and keeps original order",()=>{
 const result=filterClientBillingTransactions(entries,{search:"  uPi  "});
 assert.equal(result.length,1);
 assert.equal(result[0].reference,"UPI-ABC-99");
});

test("customer billing panel exposes account balances, search and accessible filters",()=>{
 assert.ok(panel.includes("Outstanding balance"));
 assert.ok(panel.includes("Available customer credit"));
 assert.ok(panel.includes('type="search"'));
 assert.ok(panel.includes('id="client-billing-search"'));
 assert.ok(panel.includes("aria-pressed={filter===item.key}"));
 assert.ok(panel.includes("Clear search and filters"));
});

test("customer billing search and summary remain responsive",()=>{
 assert.ok(styles.includes(".client-billing-search-row"));
 assert.ok(styles.includes("@media(max-width:900px){.client-billing-summary{grid-template-columns:repeat(2,minmax(0,1fr))}"));
 assert.ok(styles.includes("@media(max-width:600px)"));
});

test("billing history load errors do not masquerade as an empty customer account",()=>{
 assert.ok(panel.includes("{loading&&!transactions.length?"),
  "an initial load shows a loading state without implying that the customer has no invoices");
 assert.ok(panel.includes(":error&&!transactions.length?<div className=\"client-billing-empty client-billing-error-state\""),
  "an initial request failure gets its own error state instead of the no-records state");
 assert.ok(panel.includes("Billing history could not be loaded"));
 assert.ok(panel.includes("onClick={load} disabled={loading}"),
  "the error state provides an explicit retry action");
 assert.ok(panel.includes("error&&transactions.length>0"),
  "a failed refresh keeps previously loaded transactions visible with a warning");
 assert.ok(panel.includes("Showing the previously loaded records."),
  "the customer can distinguish stale-but-visible records from an empty account");
});

test("invoice due date is calculated from the invoice date and configured payment terms",()=>{
 const now=new Date(2026,11,12,12);
 const thirtyDay=getClientInvoiceDueStatus({
  type:"Invoice",date:new Date(2026,10,1),paymentTerms:"30",due:100
 },now);
 assert.equal(thirtyDay.dueDate.getFullYear(),2026);
 assert.equal(thirtyDay.dueDate.getMonth(),11);
 assert.equal(thirtyDay.dueDate.getDate(),1);
 assert.equal(thirtyDay.isOverdue,true);
 assert.equal(thirtyDay.isDueToday,false);
 assert.equal(thirtyDay.daysOverdue,11);
 assert.equal(thirtyDay.daysUntilDue,0);
});

test("advance payment terms are due on invoice date but not overdue on that same day",()=>{
 const status=getClientInvoiceDueStatus({
  type:"Invoice",date:new Date(2026,11,12,9),paymentTerms:"Advance",due:100
 },new Date(2026,11,12,23,59));
 assert.equal(status.isOverdue,false);
 assert.equal(status.isDueToday,true);
 assert.equal(status.daysOverdue,0);
 assert.equal(status.daysUntilDue,0);
 assert.equal(status.dueDate.getDate(),12);
});

test("future invoice due dates report the remaining whole calendar days",()=>{
 const status=getClientInvoiceDueStatus({
  type:"Invoice",date:new Date(2026,11,1),paymentTerms:"30",due:100
 },new Date(2026,11,12,23,59));
 assert.equal(status.isOverdue,false);
 assert.equal(status.isDueToday,false);
 assert.equal(status.daysOverdue,0);
 assert.equal(status.daysUntilDue,19);
 assert.equal(status.dueDate.getDate(),31);
});

test("paid and cancelled invoices are never marked overdue",()=>{
 const now=new Date(2026,11,12);
 assert.equal(getClientInvoiceDueStatus({
  type:"Invoice",date:new Date(2026,10,1),paymentTerms:"30",due:0
 },now).isOverdue,false);
 assert.equal(getClientInvoiceDueStatus({
  type:"Invoice",date:new Date(2026,10,1),paymentTerms:"30",due:100,orderStatus:"Cancelled"
 },now).isOverdue,false);
});

test("due today and future invoices are not overdue",()=>{
 const now=new Date(2026,11,12,17);
 const dueToday=getClientInvoiceDueStatus({
  type:"Invoice",date:new Date(2026,10,12,8),paymentTerms:"30",due:100
 },now);
 const dueLater=getClientInvoiceDueStatus({
  type:"Invoice",date:new Date(2026,11,1),paymentTerms:"30",due:100
 },now);
 assert.equal(dueToday.isOverdue,false);
 assert.equal(dueLater.isOverdue,false);
});

test("overdue filter returns only unpaid overdue invoices, oldest due date first",()=>{
 const records=[
  {type:"Invoice",orderNumber:"INV-NEW",date:"2026-11-01",paymentTerms:"30",due:40},
  {type:"Invoice",orderNumber:"INV-OLD",date:"2026-10-01",paymentTerms:"30",due:60},
  {type:"Payment",orderNumber:"INV-OLD",amount:10,date:"2026-12-01"},
  {type:"Invoice",orderNumber:"INV-PAID",date:"2026-10-01",paymentTerms:"30",due:0}
 ];
 const overdue=filterClientBillingTransactions(records,{
  filter:"overdue",now:new Date(2026,11,12,12)
 });
 assert.deepEqual(overdue.map(item=>item.orderNumber),["INV-OLD","INV-NEW"]);
});

test("customer billing panel exposes an overdue filter and due dates beside invoice records",()=>{
 assert.ok(panel.includes('key:"overdue",label:"Overdue"'));
 assert.ok(panel.includes("getClientInvoiceDueStatus(item)"));
 assert.ok(panel.includes("client-billing-overdue"));
 assert.ok(panel.includes('const dueDateLabel=item.type==="Invoice"'));
 assert.ok(styles.includes(".client-billing-overdue"));
});

test("default collection reminder is scheduled for tomorrow at 10 AM local time",()=>{
 assert.equal(getDefaultClientCollectionReminderAt(new Date(2026,11,12,15,30)),"2026-12-13T10:00");
});

test("minimum collection reminder time is rounded up to the next minute",()=>{
 assert.equal(getClientCollectionReminderMinAt(new Date(2026,11,12,15,30,20)),"2026-12-12T15:31");
});

test("collection reminder includes the invoice reference and exact outstanding amount",()=>{
 const item={type:"Invoice",orderId:"order-1",orderNumber:"INV-100",due:1234.5,orderStatus:"Pending"};
 const reminder=buildClientCollectionReminder(item,"2026-12-13T10:00",new Date(2026,11,12,15,30));
 assert.deepEqual(reminder,{
  type:"follow_up",
  automationKey:"invoice_collection_reminder",
  relatedOrderId:"order-1",
  subject:"Collect payment for invoice INV-100",
  description:"Outstanding balance: ₹1,234.50. Follow up with the customer about the pending payment for invoice INV-100.",
  dueAt:new Date(2026,11,13,10,0).toISOString()
 });
});

test("collection reminders cannot be created for paid, cancelled, unrelated or past-due records",()=>{
 const now=new Date(2026,11,12,15,30);
 const dueAt="2026-12-13T10:00";
 assert.equal(buildClientCollectionReminder({type:"Invoice",orderId:"1",due:0},dueAt,now),null);
 assert.equal(buildClientCollectionReminder({type:"Invoice",orderId:"1",due:100,orderStatus:"Cancelled"},dueAt,now),null);
 assert.equal(buildClientCollectionReminder({type:"Payment",orderId:"1",due:100},dueAt,now),null);
 assert.equal(buildClientCollectionReminder({type:"Invoice",orderId:"1",due:100},"2026-12-12T15:00",now),null);
 assert.equal(buildClientCollectionReminder({type:"Invoice",orderNumber:"INV-1",due:100},dueAt,now),null);
 assert.equal(buildClientCollectionReminder({type:"Invoice",orderId:"1",due:100},"not-a-date",now),null);
});

test("customer billing offers collection reminders and links saved tasks to the existing follow-up list",()=>{
 assert.ok(panel.includes('apiBase+"/api/clients/"+encodeURIComponent(clientId)+"/activities"'));
 assert.ok(panel.includes("buildClientCollectionReminder(item,collectionReminderDueAt)"));
 assert.ok(panel.includes("Save reminder"));
 assert.ok(panel.includes("item.collectionReminder"));
 assert.ok(panel.includes("View follow-ups"));
 assert.ok(styles.includes(".client-billing-reminder-status"));
 assert.ok(panel.includes("No message has been sent to the customer."));
 assert.ok(panel.includes('navigate("/follow-ups")'));
 assert.ok(styles.includes(".client-billing-reminder-form"));
 assert.ok(styles.includes("@media(max-width:600px){.client-billing-reminder-form"));
});

test("collection reminder tasks retain an invoice link in Follow-ups and customer activity",()=>{
 assert.ok(followUps.includes('item.relatedOrderId&&<button'));
 assert.ok(followUps.includes("item.completionReason"));
 assert.ok(followUps.includes("Auto-completed"));
 assert.ok(followUps.includes('navigate("/orders?openInvoice="+encodeURIComponent(item.relatedOrderId))'));
 assert.ok(customerTimeline.includes('navigate("/orders?openInvoice="+encodeURIComponent(activity.relatedOrderId))'));
 assert.ok(customerTimeline.includes("Boolean(activity.relatedOrderId||activity.relatedCalendarEventId)"));
 assert.ok(customerTimeline.includes('navigate("/calendar?openEvent="+encodeURIComponent(activity.relatedCalendarEventId))'));
});

 
test("invoice export uses the actual due date and signed days to due",()=>{
 const now=new Date(2026,11,12,12);
 const overdue=getInvoiceDueExportFields({
  orderDate:new Date(2026,10,1),paymentTerms:"30",dueAmount:100,status:"Pending"
 },now);
 assert.equal(overdue.Due_Date.getFullYear(),2026);
 assert.equal(overdue.Due_Date.getMonth(),11);
 assert.equal(overdue.Due_Date.getDate(),1);
 assert.equal(overdue.Due_Days,-11);
 assert.equal(overdue.Due_Status,"Overdue");

 const upcoming=getInvoiceDueExportFields({
  orderDate:new Date(2026,11,1),paymentTerms:"30",dueAmount:100,status:"Pending"
 },now);
 assert.equal(upcoming.Due_Date.getDate(),31);
 assert.equal(upcoming.Due_Days,19);
 assert.equal(upcoming.Due_Status,"Not due");
});

test("invoice export handles Advance terms, paid invoices and cancelled invoices",()=>{
 const now=new Date(2026,11,12,12);
 const advance=getInvoiceDueExportFields({
  orderDate:new Date(2026,11,12,8),paymentTerms:"Advance",dueAmount:100,status:"Pending"
 },now);
 assert.equal(advance.Due_Date.getDate(),12);
 assert.equal(advance.Due_Days,0);
 assert.equal(advance.Due_Status,"Due today");

 const paid=getInvoiceDueExportFields({
  orderDate:new Date(2026,10,1),paymentTerms:"30",dueAmount:0,status:"Completed"
 },now);
 assert.equal(paid.Due_Date.getDate(),1);
 assert.equal(paid.Due_Days,null);
 assert.equal(paid.Due_Status,"Paid");

 const cancelled=getInvoiceDueExportFields({
  orderDate:new Date(2026,10,1),paymentTerms:"30",dueAmount:100,status:"Cancelled"
 },now);
 assert.equal(cancelled.Due_Status,"Cancelled");
 assert.equal(cancelled.Due_Days,null);
});

test("invoice export leaves missing or invalid dates blank instead of creating invalid spreadsheet dates",()=>{
 assert.equal(getInvoiceDueDate({orderDate:"not-a-date",paymentTerms:"30"}),null);
 const missing=getInvoiceDueExportFields({
  orderDate:"not-a-date",paymentTerms:"invalid",dueAmount:100,status:"Pending"
 },new Date(2026,11,12));
 assert.equal(missing.Due_Date,null);
 assert.equal(missing.Due_Days,null);
 assert.equal(missing.Due_Status,"Due date unavailable");
});


test("saving a collection reminder refreshes the open customer profile totals",()=>{
 assert.ok(panel.includes("await onClientRefresh(clientId)"));
 assert.ok(panel.includes("if(typeof onClientRefresh===\"function\")"));
 assert.ok(customersPage.includes('onClientRefresh={refreshClientProfile}'));
 assert.ok(customersPage.includes("const refreshClientProfile=useCallback(async clientId=>"));
 assert.ok(customersPage.includes("current&&String(current._id)===id?{...current,...updated}:current"));
 assert.ok(customersPage.includes("openFollowUpCount"));
});


test("customer statement distinguishes period closing balance from today's outstanding amount",()=>{
 assert.ok(customersPage.includes("Closing balance is what was due at the end of the selected period."));
 assert.ok(customersPage.includes("Current outstanding reflects today's balance"));
});

test("opening or refreshing Billing synchronizes the parent customer profile",()=>{
 const loadProfileRefresh=panel.indexOf("setTransactions(Array.isArray(response.data)?response.data:[])");
 const loadRefreshCall=panel.indexOf("Promise.resolve(onClientRefresh(clientId))",loadProfileRefresh);
 const reminderRefreshCall=panel.indexOf("await onClientRefresh(clientId)");
 assert.ok(loadProfileRefresh>=0&&loadRefreshCall>loadProfileRefresh,
  "a successful fresh billing response also refreshes the parent customer balances");
 assert.ok(reminderRefreshCall>loadRefreshCall,
  "saving a collection reminder also refreshes the parent follow-up totals");
 assert.ok(panel.includes("[apiBase,clientId,onClientRefresh]"),
  "the billing loader follows the current parent refresh callback");
});


test("customer statement shows Credit Note refunds separately from wallet credit and invoice due",()=>{
 assert.ok(customersPage.includes("Credit Note refunds"));
 assert.ok(customersPage.includes("Current net recorded refunds"));
 assert.ok(customersPage.includes("This is a settlement history, not confirmation of a bank transfer."));
 assert.ok(customersPage.includes("Refund recorded"));
 assert.ok(customersPage.includes("<th>Method</th>"));
 assert.ok(customersPage.includes("row.refundMethod||\"Method not recorded\""));
 assert.ok(customersPage.includes("Net recorded"));
});
