import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");
const invoiceBuilder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
const invoiceTemplateLibrary=readFileSync(new URL("./invoiceTemplateLibrary.js",import.meta.url),"utf8");

test("invoice detail has same-screen shortcuts for all key business sections",()=>{
  assert.ok(orderPage.includes('aria-label="Invoice sections"'));
  const targets=[
    "invoice-workspace-metrics",
    "invoice-workspace-invoice",
    "invoice-workspace-payments",
    "invoice-workspace-account",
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

test("saved invoice details separate customer credit from payments and show current account balances",()=>{
  assert.ok(orderPage.includes("const invoiceDetailSummary=buildInvoiceReviewSummary"));
  assert.ok(orderPage.includes("Credit Note adjustments applied"));
  assert.ok(orderPage.includes("Outstanding across customer invoices"));
  assert.ok(orderPage.includes("Credit available in customer account"));
  assert.ok(orderPage.includes("invoiceDetailSummary.creditAppliedAmount"));
});

test("invoice due summary distinguishes due today from future and overdue invoices",()=>{
  assert.ok(orderPage.includes("viewingInvoiceDueStatus.isDueToday"));
  assert.ok(orderPage.includes('"Due today"'));
  assert.ok(orderPage.includes('"Overdue by "+viewingInvoiceDueStatus.daysOverdue'));
  assert.ok(orderPage.includes('" · Due "+viewingInvoiceDueStatus.dueDate.toLocaleDateString'));
  assert.ok(orderPage.includes('viewingInvoiceDueStatus.isDueToday?"is-due-today"'));
  assert.ok(stylesheet.includes(".invoice-workspace-due-hint.is-due-today{"));
});

test("invoice workspace exposes payment editing and removal even after the invoice is fully paid",()=>{
  assert.ok(orderPage.includes("!invoiceDetailPaymentsLoading&&!invoiceDetailPaymentsError&&invoiceDetailPayments.length>0"));
  assert.ok(orderPage.includes('onClick={()=>handlePaymentEdit(viewingOrder)}'));
  assert.ok(orderPage.includes("Manage payments"));
  assert.ok(orderPage.includes('title="Edit payment"'));
  assert.ok(orderPage.includes('title="Delete payment"'));
  assert.ok(orderPage.includes("setInvoiceDetailPayments([]);"));
});

test("opening an invoice from CRM can reopen the same invoice after closing it",()=>{
  assert.ok(orderPage.includes("const crmInvoiceOpenRequestRef=useRef(0);"));
  assert.ok(orderPage.includes('if(!invoiceId||crmInvoiceOpenRef.current===invoiceId)return;'));
  assert.ok(orderPage.includes('crmInvoiceOpenRef.current="";'));
  assert.ok(orderPage.includes("crmInvoiceOpenRequestRef.current+=1;"));
  assert.ok(orderPage.includes("if(requestId!==crmInvoiceOpenRequestRef.current)return;"));
  assert.equal(orderPage.split("onClick={closeInvoiceDetails}").length-1,2);
  assert.ok(orderPage.includes("handleEdit(viewingOrder);closeInvoiceDetails({restoreFocus:false});"));
});

test("a late invoice lookup cannot reopen the detail view after the user closes it",()=>{
  const loaderStart=orderPage.indexOf("const crmInvoiceOpenRef=useRef");
  const loaderEnd=orderPage.indexOf("},[searchParams,setSearchParams,linkone]);",loaderStart);
  const loader=orderPage.slice(loaderStart,loaderEnd);
  const closeStart=orderPage.indexOf("const closeInvoiceDetails=useCallback(");
  const closeEnd=orderPage.indexOf("},[]);",closeStart);
  const closeHandler=orderPage.slice(closeStart,closeEnd);
  assert.ok(closeHandler.includes("crmInvoiceOpenRequestRef.current+=1;"));
  assert.ok(closeHandler.includes('crmInvoiceOpenRef.current="";'));
  assert.ok(closeHandler.includes("setViewingOrder(null);"));
  assert.ok(loader.includes("if(requestId!==crmInvoiceOpenRequestRef.current)return;"));
});

test("invoice detail flags payment-history differences against the saved paid amount",()=>{
  assert.ok(orderPage.includes("invoiceDetailSummary.paymentAmountsMatch===false"));
  assert.ok(orderPage.includes("invoiceDetailSummary.paymentEntryTotal"));
  assert.ok(orderPage.includes("invoiceDetailSummary.paidAmount"));
});

test("customer account balances refresh after invoice and payment changes",()=>{
  assert.equal(orderPage.split("await Promise.all([fetchOrders(),fetchClients()]);").length-1,5);
});

test("invoice summary metrics adapt to desktop, tablet and narrow mobile widths",()=>{
  assert.ok(stylesheet.includes("grid-template-columns:repeat(4,minmax(0,1fr))"));
  assert.ok(stylesheet.includes("@media(max-width:900px){\n  .invoice-workspace-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}"));
  assert.ok(stylesheet.includes(".invoice-workspace-account-values"));
});

test("invoice contact and payment-follow-up responses cannot update a different invoice after switching",()=>{
  assert.ok(orderPage.includes("const invoiceWorkspaceActionRequestRef=useRef(0);"));

  const resetStart=orderPage.indexOf("invoiceWorkspaceActionRequestRef.current+=1;");
  const resetEnd=orderPage.indexOf("},[viewingOrder?._id]);",resetStart);
  const resetEffect=orderPage.slice(resetStart,resetEnd);
  assert.ok(resetStart>=0&&resetEnd>resetStart);
  assert.ok(resetEffect.includes("setInvoiceFollowUpSaving(false);"));
  assert.ok(resetEffect.includes("setInvoiceFollowUpFeedback(null);"));

  const contactStart=orderPage.indexOf("const recordInvoiceContactActivity=async");
  const contactEnd=orderPage.indexOf("const createInvoicePaymentFollowUp=async",contactStart);
  const contactAction=orderPage.slice(contactStart,contactEnd);
  assert.ok(contactAction.includes("const requestId=invoiceWorkspaceActionRequestRef.current;"));
  assert.ok(contactAction.includes("if(requestId!==invoiceWorkspaceActionRequestRef.current)return;"));

  const followUpStart=orderPage.indexOf("const createInvoicePaymentFollowUp=async");
  const followUpEnd=orderPage.indexOf("\n    };",followUpStart);
  const followUpAction=orderPage.slice(followUpStart,followUpEnd);
  assert.ok(followUpAction.includes("const requestId=invoiceWorkspaceActionRequestRef.current;"));
  assert.ok(followUpAction.includes("if(requestId!==invoiceWorkspaceActionRequestRef.current)return;"));
  assert.ok(followUpAction.includes("if(requestId===invoiceWorkspaceActionRequestRef.current)setInvoiceFollowUpSaving(false);"));
});

test("invoice detail modal traps keyboard focus and closes with Escape",()=>{
  assert.ok(orderPage.includes("ref={invoiceViewDialogRef}"));
  assert.ok(orderPage.includes('role="dialog" aria-modal="true" aria-labelledby="invoice-view-dialog-title"'));
  assert.ok(orderPage.includes('data-invoice-view-initial-focus="true"'));
  assert.ok(orderPage.includes('if(event.key==="Escape"){'));
  assert.ok(orderPage.includes('if(event.key!=="Tab")return;'));
  assert.ok(orderPage.includes("event.shiftKey&&document.activeElement===first"));
  assert.ok(orderPage.includes("element.getClientRects().length>0"),
    "hidden menu items must not enter the keyboard tab order");
  assert.ok(orderPage.includes("!event.shiftKey&&document.activeElement===last"));
  assert.ok(orderPage.includes("window.addEventListener(\"keydown\",handleInvoiceViewKeyDown);"));
  assert.ok(orderPage.includes("window.removeEventListener(\"keydown\",handleInvoiceViewKeyDown)"));
});

test("closing invoice details invalidates its pending data requests and restores the opener when available",()=>{
  const closeStart=orderPage.indexOf("const closeInvoiceDetails=useCallback(");
  const closeEnd=orderPage.indexOf("},[]);",closeStart);
  const closeHandler=orderPage.slice(closeStart,closeEnd);
  assert.ok(closeHandler.includes("crmInvoiceOpenRequestRef.current+=1;"));
  assert.ok(closeHandler.includes("invoiceDetailPaymentsRequestRef.current+=1;"));
  assert.ok(closeHandler.includes("invoiceLedgerRequestRef.current+=1;"));
  assert.ok(closeHandler.includes("invoiceWorkspaceActionRequestRef.current+=1;"));
  assert.ok(orderPage.includes("invoiceViewReturnFocusRef.current=activeElement"));
  assert.ok(orderPage.includes("if(returnTarget?.isConnected)returnTarget.focus();"));
  assert.ok(orderPage.includes("if(!restoreFocus)invoiceViewShouldRestoreFocusRef.current=false;"));
});

test("opening invoice details from the list records the trigger, while deep links do not restore stale focus",()=>{
  assert.ok(orderPage.includes('onClick={()=>openInvoiceDetails(order)} title="View invoice details"'));
  assert.ok(orderPage.includes("invoiceViewReturnFocusRef.current=null;"));
  assert.ok(orderPage.includes("invoiceViewShouldRestoreFocusRef.current=false;"));
});

test("payment manager traps keyboard focus and Escape closes only when no payment is saving",()=>{
  assert.ok(orderPage.includes("ref={paymentDialogRef}"));
  assert.ok(orderPage.includes('data-payment-modal-initial-focus="true"'));
  assert.ok(orderPage.includes('if(event.key==="Escape"){'));
  assert.ok(orderPage.includes("if(!paymentSubmittingRef.current)closePaymentManager();"));
  assert.ok(orderPage.includes('if(event.key!=="Tab")return;'));
  assert.ok(orderPage.includes("event.shiftKey&&document.activeElement===first"));
  assert.ok(orderPage.includes("!event.shiftKey&&document.activeElement===last"));
  assert.ok(orderPage.includes("window.addEventListener(\"keydown\",handlePaymentModalKeyDown);"));
  assert.ok(orderPage.includes("window.removeEventListener(\"keydown\",handlePaymentModalKeyDown)"));
});

test("payment manager restores focus to its opener and keeps the parent invoice dialog inactive while open",()=>{
  assert.ok(orderPage.includes("paymentDialogReturnFocusRef.current=activeElement"));
  assert.ok(orderPage.includes("if(returnTarget?.isConnected)returnTarget.focus();"));
  assert.ok(orderPage.includes("if(showPaymentModal||showModal)return undefined;"));
  assert.ok(orderPage.includes("const paymentSubmittingRef=useRef(false);"));
});
test("full-screen payment dialogs respect mobile notch, home-indicator and landscape side safe areas",()=>{
  const mobileSafeArea=stylesheet.slice(stylesheet.indexOf("/* Keep full-screen Order and payment dialogs"));
  assert.ok(mobileSafeArea.includes("@media(max-width:767.98px)"));
  assert.ok(stylesheet.includes(".orders-fullscreen-backdrop {"));
  assert.ok(stylesheet.includes("height:100dvh;"),
    "the shared dialog geometry should continue to use the dynamic viewport");
  for(const area of ["top","right","bottom","left"]){
    assert.ok(mobileSafeArea.includes("env(safe-area-inset-"+area+", 0px)"),
      "missing "+area+" safe-area padding");
  }
  assert.ok(mobileSafeArea.includes(".orders-fullscreen-content > .modal-header"));
  assert.ok(mobileSafeArea.includes(".orders-fullscreen-body"));
});


test("invoice list actions and overflow menu meet phone touch targets",()=>{
  const mobileActions=stylesheet.slice(stylesheet.lastIndexOf("/* Give invoice-list actions comfortable"));
  assert.ok(mobileActions.includes("@media(max-width:767.98px)"));
  assert.ok(mobileActions.includes(".invoice-row-actions>.btn{"));
  assert.ok(mobileActions.includes("min-height:44px;"));
  assert.ok(mobileActions.includes(".invoice-row-more>summary{"));
  assert.ok(mobileActions.includes("width:44px;"));
  assert.ok(mobileActions.includes("height:44px;"));
  assert.ok(mobileActions.includes(".invoice-row-more-menu button{"));
  assert.ok(mobileActions.includes("outline:3px solid #2563eb;"));
});


test("invoice workspace lets staff apply and return available customer wallet credit",()=>{
  assert.ok(orderPage.includes('id="invoice-customer-wallet-amount"'));
  assert.ok(orderPage.includes("Wallet credit applied to this invoice"));
  assert.ok(orderPage.includes("Apply wallet credit"));
  assert.ok(orderPage.includes("Return to wallet"));
  assert.ok(orderPage.includes('submitCustomerWalletCredit("apply")'));
  assert.ok(orderPage.includes('submitCustomerWalletCredit("reverse")'));
  assert.ok(orderPage.includes("/customer-credit"));
  assert.ok(orderPage.includes("Available wallet credit is separate from Credit Note adjustments."));
  assert.ok(orderPage.includes("customerWalletRequestRef.current+=1;"));
});


test("customer wallet apply and return controls have compact responsive mobile styling",()=>{
  const walletStyles=stylesheet.slice(stylesheet.indexOf(".invoice-workspace-credit-actions{"));
  assert.ok(walletStyles.includes("display:grid;"));
  assert.ok(walletStyles.includes("grid-template-columns:repeat(2,minmax(0,1fr))"));
  assert.ok(walletStyles.includes("@media(max-width:420px)"));
  assert.ok(walletStyles.includes("grid-template-columns:minmax(0,1fr)"));
  assert.ok(walletStyles.includes("min-height:42px;"));
  assert.ok(walletStyles.includes("font-variant-numeric:tabular-nums;"));
});


test("invoice wallet actions persist and replay the same idempotency key after a reload",()=>{
  assert.ok(orderPage.includes("readPendingCustomerWalletRequest(storage,invoiceId)"));
  assert.ok(orderPage.includes("savePendingCustomerWalletRequest(storage,invoiceId,walletRequest)"));
  assert.ok(orderPage.includes("clearPendingCustomerWalletRequest(storage,invoiceId,walletRequestId)"));
  assert.ok(orderPage.includes("Retry the same action and amount"));
  assert.ok(orderPage.includes("Retry its original amount"));
});


test("no-code invoice builder offers separate Credit Note and wallet credit print fields",()=>{
  for(const [key,label] of [
    ["credit_note_adjustment","Credit Note adjustments applied"],
    ["wallet_credit_applied","Customer wallet credit applied"]
  ]){
    assert.ok(invoiceBuilder.includes('["'+key+'","'+label+'"]'));
    assert.ok(invoiceBuilder.includes(key+":"));
    assert.ok(invoiceTemplateLibrary.includes(key+":\""+label+"\""));
  }
});
