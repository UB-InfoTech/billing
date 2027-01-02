const test=require("node:test");
const assert=require("node:assert/strict");
const {buildClientActivityTimeline,encodeClientActivityCursor,decodeClientActivityCursor,ACTIVITY_SOURCE_WINDOW_START}=require("../utils/clientActivityTimeline");

const client={_id:"client-1",createdAt:"2026-01-01T09:00:00.000Z",creditBalanceHistory:[
 {amount:100,balanceAfter:100,effectiveAt:"2026-01-03T09:00:00.000Z",reason:"Opening credit"}
]};

test("combines interactions, invoices, payments, credit notes and expenses in newest-first order",()=>{
 const result=buildClientActivityTimeline({
  client,
  manualActivities:[{_id:"activity-1",type:"call",subject:"Discussed new designs",description:"Follow up next week",occurredAt:"2026-01-06T09:00:00.000Z",status:"completed"}],
  orders:[{
   _id:"order-1",clientId:"client-1",orderNumber:"INV-001",createdAt:"2026-01-02T09:00:00.000Z",
   financialHistory:[{eventType:"created",effectiveAt:"2026-01-02T09:00:00.000Z",next:{clientId:"client-1",invoiceTotal:1000}}],
   statusHistory:[{status:"Pending",timestamp:"2026-01-02T09:00:00.000Z"}],
   paymentHistory:[{action:"added",effectiveAt:"2026-01-04T09:00:00.000Z",after:{amount:500,method:"UPI",amountReference:"TXN-1"}}]
  }],
  creditNotes:[{_id:"credit-1",creditNoteNumber:"CN-001",reason:"Sales Return",status:"Posted",creditNoteDate:"2026-01-05T09:00:00.000Z",totals:{grandTotal:100},settlementHistory:[{eventType:"posted",effectiveAt:"2026-01-05T09:00:00.000Z",status:"Posted"}]}],
  expenses:[{_id:"expense-1",title:"Delivery charge",amount:50,date:"2026-01-07T09:00:00.000Z",description:"Local delivery"}],
  calendarEvents:[{_id:"event-1",title:"Product review meeting",start:"2026-01-08T09:00:00.000Z",end:"2026-01-08T10:00:00.000Z"}],
  limit:50
 });
 const types=result.activities.map(item=>item.type);
 for(const type of ["client_created","invoice_created","invoice_status","payment_added","credit_note_posted","credit_adjustment","call","expense_linked","calendar_event"])assert.ok(types.includes(type),type);
 assert.equal(result.activities[0].type,"calendar_event");
 assert.ok(result.activities.some(item=>item.type==="expense_linked"));
 assert.equal(result.hasMore,false);
});

test("quotation status and sharing history appear in the customer billing timeline",()=>{
 const result=buildClientActivityTimeline({
  client:{_id:"client-quotation"},
  quotations:[{
   _id:"quotation-1",
   clientId:"client-quotation",
   quoteNumber:"QT-00042",
   subject:"Fabric supply proposal",
   status:"Viewed",
   revisionNumber:0,
   grandTotal:1234.56,
   createdAt:"2026-08-01T09:00:00.000Z",
   statusHistory:[
    {status:"Draft",timestamp:"2026-08-01T09:00:00.000Z",note:"Initial quotation created."},
    {status:"Sent",timestamp:"2026-08-01T10:00:00.000Z",note:"Quotation emailed to customer."},
    {status:"Viewed",timestamp:"2026-08-01T11:00:00.000Z",note:"Customer opened the secure quotation link."}
   ],
   sharingHistory:[
    {method:"Link",result:"recorded",recordedAt:"2026-08-01T10:30:00.000Z",note:"A secure link was created."}
   ]
  }],
  limit:50
 });
 const events=result.activities.filter(item=>item.source==="quotation");
 assert.equal(events.length,4);
 assert.deepEqual(
  events.map(item=>item.type).sort(),
  ["quotation_created","quotation_link_created","quotation_sent","quotation_viewed"].sort()
 );
 const viewed=events.find(item=>item.type==="quotation_viewed");
 assert.equal(viewed.reference,"QT-00042");
 assert.equal(viewed.category,"billing");
 assert.equal(viewed.amount,1234.56);
 assert.equal(viewed.status,"Viewed");
 assert.ok(viewed.description.includes("Fabric supply proposal"));
 assert.equal(events.every(item=>item.sourceId==="quotation-1"),true);
});

test("a quotation converted to an invoice keeps the invoice navigation and live balance in its CRM event",()=>{
 const result=buildClientActivityTimeline({
  client:{_id:"client-quotation"},
  orders:[{
   _id:"invoice-from-quotation",
   orderNumber:"INV-FROM-QT",
   orderDate:"2026-08-01T10:00:00.000Z",
   status:"Pending",
   paymentStatus:"Partial",
   dueAmount:125,
   paymentTerms:"30"
  }],
  quotations:[{
   _id:"quotation-converted",
   quoteNumber:"QT-CONVERTED",
   status:"Converted",
   convertedOrderId:"invoice-from-quotation",
   grandTotal:500,
   statusHistory:[{
    status:"Converted",
    timestamp:"2026-08-01T11:00:00.000Z",
    note:"Converted into invoice INV-FROM-QT."
   }]
  }],
  limit:20
 });
 const event=result.activities.find(item=>item.type==="quotation_converted");
 assert.ok(event);
 assert.equal(event.relatedOrderId,"invoice-from-quotation");
 assert.deepEqual(event.linkedInvoice,{
  _id:"invoice-from-quotation",
  orderNumber:"INV-FROM-QT",
  status:"Pending",
  paymentStatus:"Partial",
  dueAmount:125,
  date:new Date("2026-08-01T10:00:00.000Z"),
  paymentTerms:"30"
 });
});

test("quotation lifecycle events respect billing and activity-only filters",()=>{
 const quotations=[{
  _id:"quotation-filtered",
  quoteNumber:"QT-FILTERED",
  status:"Accepted",
  grandTotal:250,
  createdAt:"2026-08-01T09:00:00.000Z",
  statusHistory:[{status:"Accepted",timestamp:"2026-08-01T09:00:00.000Z"}]
 }];
 const billing=buildClientActivityTimeline({
  client:{_id:"client-quotation"},quotations,limit:50,
  cursorState:{version:1,asOf:new Date("2026-08-02T00:00:00.000Z"),beforeAt:null,beforeId:"",sourceWindow:1000,categoryFilter:"billing",activityMode:"timeline"}
 });
 assert.equal(billing.activities.length,1);
 assert.equal(billing.activities[0].type,"quotation_accepted");

 const activitiesOnly=buildClientActivityTimeline({
  client:{_id:"client-quotation"},quotations,limit:50,
  cursorState:{version:1,asOf:new Date("2026-08-02T00:00:00.000Z"),beforeAt:null,beforeId:"",sourceWindow:1000,categoryFilter:"all",activityMode:"activities"}
 });
 assert.equal(activitiesOnly.activities.length,0);
});

test("keeps task completion and due dates in the activity timeline",()=>{
 const result=buildClientActivityTimeline({client,manualActivities:[
  {_id:"task-1",type:"task",subject:"Send quotation",occurredAt:"2026-02-01T09:00:00.000Z",dueAt:"2026-02-02T09:00:00.000Z",status:"open"}
 ]});
 const task=result.activities.find(item=>item.sourceId==="task-1");
 assert.equal(task.status,"open");
 assert.equal(task.canUpdateStatus,true);
 assert.equal(new Date(task.dueAt).toISOString(),"2026-02-02T09:00:00.000Z");
});

test("linked customer follow-ups include the latest invoice balance and payment status",()=>{
 const result=buildClientActivityTimeline({
  client,
  manualActivities:[{
   _id:"follow-up-linked-invoice",type:"follow_up",subject:"Collect payment",
   occurredAt:"2026-04-01T09:00:00.000Z",dueAt:"2026-04-02T09:00:00.000Z",
   status:"open",relatedOrderId:"order-linked"
  }],
  orders:[{
   _id:"order-linked",orderNumber:"INV-LIVE-01",orderDate:"2026-03-01T00:00:00.000Z",
   status:"Pending",paymentStatus:"Partial",dueAmount:375.5
  }]
 });
 const activity=result.activities.find(item=>item.sourceId==="follow-up-linked-invoice");
 assert.ok(activity);
 assert.equal(activity.relatedOrderId,"order-linked");
 assert.deepEqual(activity.linkedInvoice,{
  _id:"order-linked",orderNumber:"INV-LIVE-01",status:"Pending",
  paymentStatus:"Partial",dueAmount:375.5,
  date:new Date("2026-03-01T00:00:00.000Z"),paymentTerms:"30"
 });
});

test("an unresolvable linked invoice does not expose stale invoice details",()=>{
 const result=buildClientActivityTimeline({
  client,
  manualActivities:[{
   _id:"follow-up-missing-invoice",type:"follow_up",subject:"Check payment",
   occurredAt:"2026-04-01T09:00:00.000Z",relatedOrderId:"deleted-order"
  }],
  orders:[]
 });
 const activity=result.activities.find(item=>item.sourceId==="follow-up-missing-invoice");
 assert.equal(activity.linkedInvoice,null);
});

test("serves large customer activity windows without an artificial 500-event ceiling",()=>{
 const manualActivities=Array.from({length:800},(_,index)=>({
  _id:"large-history-"+index,
  type:"note",
  subject:"History note "+index,
  occurredAt:new Date(Date.UTC(2026,0,1,0,index))
 }));
 const result=buildClientActivityTimeline({
  client:{_id:"client-1",createdAt:new Date("2026-01-01T00:00:00.000Z")},
  manualActivities,
  limit:750
 });
 assert.equal(result.activities.length,750);
 assert.equal(result.total,801);
 assert.equal(result.hasMore,true);
});

test("respects activity feed limits and reports more history",()=>{
 const result=buildClientActivityTimeline({
  client:{_id:"c1",createdAt:"2026-01-01"},
  manualActivities:Array.from({length:5},(_,index)=>({_id:String(index),type:"note",subject:"Note "+index,occurredAt:new Date(Date.UTC(2026,0,index+2))})),
  limit:2
 });
 assert.equal(result.activities.length,2);
 assert.equal(result.hasMore,true);
 assert.equal(result.total,6);
});


test("keeps pre-audit payments visible when an invoice has newer payment audit events",()=>{
 const result=buildClientActivityTimeline({
  client,
  orders:[{
   _id:"order-with-legacy-payment",
   clientId:"client-1",
   orderNumber:"INV-LEGACY-01",
   createdAt:"2026-03-01T09:00:00.000Z",
   payments:[
    {_id:"payment-before-audit",amount:25,method:"Cash",paymentDate:"2026-03-02T09:00:00.000Z"},
    {_id:"payment-after-audit",amount:40,method:"UPI",amountReference:"TXN-NEW",paymentDate:"2026-03-03T09:00:00.000Z"}
   ],
   paymentHistory:[{
    action:"added",
    paymentId:"payment-after-audit",
    effectiveAt:"2026-03-03T09:00:00.000Z",
    after:{amount:40,method:"UPI",amountReference:"TXN-NEW",paymentDate:"2026-03-03T09:00:00.000Z"}
   }]
  }]
 });
 const paymentEntries=result.activities.filter(item=>item.source==="payment");
 assert.equal(paymentEntries.length,2);
 assert.ok(paymentEntries.some(item=>item.type==="payment_received"&&item.amount===25));
 assert.ok(paymentEntries.some(item=>item.type==="payment_added"&&item.amount===40));
 assert.equal(paymentEntries.filter(item=>item.amount===40).length,1,"An audited payment must not be duplicated from the current payment array.");
});


test("shows applied and returned customer wallet credit as dated finance activities",()=>{
 const result=buildClientActivityTimeline({
  client,
  orders:[{
   _id:"wallet-invoice-1",
   clientId:"client-1",
   orderNumber:"INV-WALLET-01",
   orderDate:"2026-03-01T09:00:00.000Z",
   status:"Pending",
   paymentStatus:"Partial",
   dueAmount:40,
   customerCreditAppliedAmount:40,
   customerCreditHistory:[
    {
     action:"applied",amount:60,
     effectiveAt:"2026-03-02T09:00:00.000Z",
     recordedAt:"2026-03-02T09:00:00.000Z",
     clientId:"client-1",reason:"Use advance credit"
    },
    {
     action:"reversed",amount:20,
     effectiveAt:"2026-03-03T09:00:00.000Z",
     recordedAt:"2026-03-03T09:00:00.000Z",
     clientId:"client-1",reason:"Return unused amount"
    }
   ]
  }]
 });
 const walletEvents=result.activities.filter(item=>item.source==="customer_wallet");
 assert.equal(walletEvents.length,2);
 assert.deepEqual(walletEvents.map(item=>item.type),["customer_credit_reversed","customer_credit_applied"]);
 assert.deepEqual(walletEvents.map(item=>item.amount),[20,60]);
 assert.equal(walletEvents[0].category,"finance");
 assert.equal(walletEvents[1].category,"finance");
 assert.equal(walletEvents[0].reference,"INV-WALLET-01");
 assert.equal(walletEvents[0].linkedInvoice.dueAmount,40);
 assert.equal(walletEvents[1].description,"INV-WALLET-01 · Use advance credit");
 assert.deepEqual(walletEvents.map(item=>item.status),["reversed","applied"]);
});

test("wallet allocation history stays with the customer whose credit was applied",()=>{
 const result=buildClientActivityTimeline({
  client:{_id:"client-2"},
  orders:[{
   _id:"wallet-invoice-previous-client",
   clientId:"client-2",
   orderNumber:"INV-TRANSFERRED",
   customerCreditHistory:[{
    action:"applied",amount:25,clientId:"client-1",
    effectiveAt:"2026-03-02T09:00:00.000Z"
   }]
  }]
 });
 assert.equal(result.activities.some(item=>item.source==="customer_wallet"),false);
});

test("shows failed invoice-wallet writes in the customer timeline without duplicating successful invoice allocations",()=>{
 const result=buildClientActivityTimeline({
  client:{
   ...client,
   creditBalanceMutationHistory:[
    {
     operationId:"failed-wallet-apply",requestId:"failed-wallet-request",
     invoiceId:"wallet-invoice-1",action:"apply",amount:10,walletDelta:-10,appliedDelta:10,
     reason:"Verify wallet acknowledgement recovery",effectiveAt:"2026-03-05T09:00:00.000Z",
     balanceBefore:100,balanceAfter:90,status:"applied"
    },
    {
     operationId:"failed-wallet-compensation",requestId:"failed-wallet-compensation",
     invoiceId:"wallet-invoice-1",action:"compensate",amount:10,walletDelta:10,appliedDelta:-10,
     reason:"Compensation for Verify wallet acknowledgement recovery",
     compensatesOperationId:"failed-wallet-apply",
     effectiveAt:"2026-03-05T09:01:00.000Z",balanceBefore:90,balanceAfter:100,status:"compensated"
    },
    {
     operationId:"successful-wallet-apply",requestId:"successful-wallet-request",
     invoiceId:"wallet-invoice-1",action:"apply",amount:20,walletDelta:-20,appliedDelta:20,
     reason:"Use customer credit",effectiveAt:"2026-03-05T09:02:00.000Z",
     balanceBefore:100,balanceAfter:80,status:"applied"
    }
   ]
  },
  orders:[{
   _id:"wallet-invoice-1",clientId:"client-1",orderNumber:"INV-WALLET-01",
   orderDate:"2026-03-01T09:00:00.000Z",status:"Pending",paymentStatus:"Partial",
   dueAmount:80,
   customerCreditHistory:[{
    operationId:"successful-wallet-apply",action:"applied",amount:20,
    effectiveAt:"2026-03-05T09:02:00.000Z",recordedAt:"2026-03-05T09:02:00.000Z",
    clientId:"client-1",reason:"Use customer credit"
   }]
  }]
 });
 const failedWalletRows=result.activities.filter(item=>
  item.source==="customer_wallet"
  && ["customer_wallet_mutation_compensated","customer_wallet_mutation_reduced"].includes(item.type)
 );
 const successfulInvoiceWalletRows=result.activities.filter(item=>
  item.source==="customer_wallet"&&item.type==="customer_credit_applied"
 );
 assert.equal(failedWalletRows.length,2);
 assert.deepEqual(failedWalletRows.map(item=>item.type),[
  "customer_wallet_mutation_compensated",
  "customer_wallet_mutation_reduced"
 ]);
 assert.deepEqual(failedWalletRows.map(item=>item.amount),[10,10]);
 assert.ok(failedWalletRows.every(item=>item.reference==="INV-WALLET-01"));
 assert.ok(failedWalletRows.every(item=>item.relatedOrderId==="wallet-invoice-1"));
 assert.ok(failedWalletRows.every(item=>item.linkedInvoice?.orderNumber==="INV-WALLET-01"));
 assert.equal(successfulInvoiceWalletRows.length,1,
  "The successful invoice allocation must remain visible once through invoice history, not twice through the wallet ledger.");
});

test("shows Credit Note wallet credits, reductions and compensations as distinct customer finance activities",()=>{
 const result=buildClientActivityTimeline({
  client:{
   ...client,
   creditBalanceMutationHistory:[
    {
     operationId:"cn-apply",creditNoteId:"credit-note-1",invoiceId:"wallet-invoice-1",
     action:"apply",walletDelta:10,amount:10,status:"applied",
     reason:"Credit Note CN-01 settlement",effectiveAt:"2026-03-01T09:00:00.000Z",
     balanceBefore:0,balanceAfter:10
    },
    {
     operationId:"cn-edit",creditNoteId:"credit-note-1",invoiceId:"wallet-invoice-1",
     action:"apply",walletDelta:2,amount:2,status:"applied",
     reason:"Credit Note CN-01 settlement edit",effectiveAt:"2026-03-02T09:00:00.000Z",
     balanceBefore:10,balanceAfter:12
    },
    {
     operationId:"cn-cancel",creditNoteId:"credit-note-1",invoiceId:"wallet-invoice-1",
     action:"reverse",walletDelta:-12,amount:12,status:"applied",
     reason:"Credit Note CN-01 cancellation",effectiveAt:"2026-03-03T09:00:00.000Z",
     balanceBefore:12,balanceAfter:0
    },
    {
     operationId:"cn-compensate",creditNoteId:"credit-note-2",invoiceId:"wallet-invoice-1",
     action:"compensate",walletDelta:-5,amount:5,status:"compensated",
     reason:"Compensation for failed Credit Note edit",effectiveAt:"2026-03-04T09:00:00.000Z",
     compensatesOperationId:"cn-second-edit",balanceBefore:5,balanceAfter:0
    }
   ]
  },
  orders:[{
   _id:"wallet-invoice-1",clientId:"client-1",orderNumber:"INV-CN-01",
   orderDate:"2026-03-01T08:00:00.000Z",status:"Pending",paymentStatus:"Unpaid",
   dueAmount:100,paymentTerms:"30"
  }],
  creditNotes:[{
   _id:"credit-note-1",clientId:"client-1",originalOrderId:"wallet-invoice-1",
   creditNoteNumber:"CN-01",reason:"Other",status:"Cancelled",
   totals:{grandTotal:12},settlementHistory:[]
  },{
   _id:"credit-note-2",clientId:"client-1",originalOrderId:"wallet-invoice-1",
   creditNoteNumber:"CN-02",reason:"Other",status:"Posted",
   totals:{grandTotal:5},settlementHistory:[]
  }]
 });
 const entries=result.activities.filter(item=>item.source==="customer_wallet");
 assert.equal(entries.length,4);
 assert.deepEqual(entries.map(item=>item.type),[
  "credit_note_wallet_compensated",
  "credit_note_wallet_reduced",
  "credit_note_wallet_added",
  "credit_note_wallet_added"
 ]);
 assert.deepEqual(entries.map(item=>item.amount),[5,12,2,10]);
 assert.ok(entries.every(item=>item.category==="finance"));
 assert.ok(entries.every(item=>item.relatedOrderId==="wallet-invoice-1"));
 assert.deepEqual(entries.map(item=>item.relatedCreditNoteId),[
  "credit-note-2","credit-note-1","credit-note-1","credit-note-1"
 ]);
 assert.ok(entries[0].description.includes("Restores a prior wallet movement"));
 assert.equal(entries[0].reference,"CN-02");
 assert.equal(entries[0].linkedInvoice.orderNumber,"INV-CN-01");
});


test("customer activity cursors keep stable, non-overlapping pages in newest-first order",()=>{
 const activities=Array.from({length:8},(_,index)=>({
  _id:"cursor-note-"+index,
  type:"note",
  subject:"Cursor note "+index,
  occurredAt:new Date(Date.UTC(2026,5,1,0,index))
 }));
 const asOf=new Date("2026-06-02T00:00:00.000Z");
 const first=buildClientActivityTimeline({
  client:{_id:"cursor-client",createdAt:"2026-05-31T00:00:00.000Z"},
  manualActivities:activities,
  limit:3,
  cursorState:{version:1,asOf,beforeAt:null,beforeId:"",sourceWindow:ACTIVITY_SOURCE_WINDOW_START}
 });
 assert.equal(first.activities.length,3);
 assert.equal(first.hasMore,true);
 assert.ok(first.nextCursor);
 const decoded=decodeClientActivityCursor(first.nextCursor);
 assert.ok(decoded);
 assert.equal(decoded.beforeId,first.activities[2].id);
 assert.equal(decoded.categoryFilter,"all");
 assert.equal(decoded.activityMode,"timeline");
 const second=buildClientActivityTimeline({
  client:{_id:"cursor-client",createdAt:"2026-05-31T00:00:00.000Z"},
  manualActivities:activities,
  limit:3,
  cursorState:decoded
 });
 assert.equal(second.activities.length,3);
 assert.equal(second.hasMore,true);
 const third=buildClientActivityTimeline({
  client:{_id:"cursor-client",createdAt:"2026-05-31T00:00:00.000Z"},
  manualActivities:activities,
  limit:3,
  cursorState:decodeClientActivityCursor(second.nextCursor)
 });
 const ids=[...first.activities,...second.activities,...third.activities].map(item=>item.id);
 assert.equal(new Set(ids).size,ids.length,"pages must not repeat activities");
 assert.deepEqual(ids.slice(0,8),[
  "manual-cursor-note-7","manual-cursor-note-6","manual-cursor-note-5",
  "manual-cursor-note-4","manual-cursor-note-3","manual-cursor-note-2",
  "manual-cursor-note-1","manual-cursor-note-0"
 ]);
 assert.equal(third.hasMore,false);
});

test("customer activity cursors reject malformed and out-of-range windows",()=>{
 assert.equal(decodeClientActivityCursor("not-a-valid-cursor"),null);
 const invalidWindow=encodeClientActivityCursor({
  asOf:new Date("2026-06-02T00:00:00.000Z"),
  beforeAt:null,beforeId:"",
  sourceWindow:999999
 });
 assert.equal(decodeClientActivityCursor(invalidWindow),null);
});


test("customer activity pages apply category and activity-only filters before pagination",()=>{
 const result=buildClientActivityTimeline({
  client:{_id:"filter-client"},
  manualActivities:[
   {_id:"filter-call",type:"call",subject:"Call",occurredAt:"2026-06-01T10:00:00.000Z"},
   {_id:"filter-note",type:"note",subject:"Note",occurredAt:"2026-06-01T09:00:00.000Z"},
   {_id:"filter-followup",type:"follow_up",subject:"Reminder",occurredAt:"2026-06-01T08:00:00.000Z"}
  ],
  orders:[{
   _id:"filter-order",clientId:"filter-client",orderNumber:"INV-FILTER",
   createdAt:"2026-06-01T11:00:00.000Z"
  }],
  limit:10,
  categoryFilter:"interaction",
  cursorState:{
   version:1,asOf:new Date("2026-06-02T00:00:00.000Z"),beforeAt:null,beforeId:"",
   sourceWindow:ACTIVITY_SOURCE_WINDOW_START,categoryFilter:"interaction",activityMode:"activities"
  }
 });
 assert.ok(result.activities.length>=1);
 assert.ok(result.activities.every(item=>item.category==="interaction"));
 assert.ok(result.activities.every(item=>item.type!=="note"));
 assert.ok(result.activities.every(item=>["call","follow_up","calendar_event"].includes(item.type)));
});


test("activity paging keeps a fixed source window and expands only from a fresh first page",()=>{
 const activities=Array.from({length:5},(_,index)=>({
  _id:"stable-window-"+index,type:"call",subject:"Window "+index,
  occurredAt:new Date(Date.UTC(2026,6,1,0,index))
 }));
 const first=buildClientActivityTimeline({
  client:{_id:"stable-window-client"},
  manualActivities:activities,
  limit:2,
  sourceTruncated:true,
  cursorState:{
   version:1,asOf:new Date("2026-07-02T00:00:00.000Z"),beforeAt:null,beforeId:"",
   sourceWindow:1000,categoryFilter:"all",activityMode:"timeline"
  }
 });
 assert.equal(first.activities.length,2);
 assert.ok(first.nextCursor);
 const secondState=decodeClientActivityCursor(first.nextCursor);
 assert.equal(secondState.sourceWindow,1000,"normal page navigation must not grow the source set");
 const second=buildClientActivityTimeline({
  client:{_id:"stable-window-client"},manualActivities:activities,limit:2,sourceTruncated:true,cursorState:secondState
 });
 assert.ok(second.nextCursor);
 const last=buildClientActivityTimeline({
  client:{_id:"stable-window-client"},manualActivities:activities,limit:2,sourceTruncated:true,
  cursorState:decodeClientActivityCursor(second.nextCursor)
 });
 assert.equal(last.nextCursor,null);
 assert.equal(last.historyWindowLimited,true);
 assert.ok(last.expandCursor);
 const expandState=decodeClientActivityCursor(last.expandCursor);
 assert.equal(expandState.sourceWindow,1500);
 assert.equal(expandState.beforeAt,null,"expanding the source set must restart at the newest event");
 assert.equal(expandState.beforeId,"");
});

test("activity history reports a hard source-window cap only when expansion is exhausted",()=>{
 const result=buildClientActivityTimeline({
  client:{_id:"window-cap-client"},
  manualActivities:[{_id:"only-one",type:"call",subject:"Only",occurredAt:"2026-07-01T00:00:00.000Z"}],
  limit:10,sourceTruncated:true,
  cursorState:{
   version:1,asOf:new Date("2026-07-02T00:00:00.000Z"),beforeAt:null,beforeId:"",
   sourceWindow:25000,categoryFilter:"all",activityMode:"timeline"
  }
 });
 assert.equal(result.historyWindowLimited,true);
 assert.equal(result.expandCursor,null);
 assert.equal(result.historyWindowLimitReached,true);
});


test("timeline builder can materialize all matching events without a display-page limit",()=>{
 const result=buildClientActivityTimeline({
  client:{_id:"materialized-client"},
  manualActivities:Array.from({length:7},(_,index)=>({
   _id:"materialized-"+index,type:"call",subject:"Activity "+index,
   occurredAt:new Date(Date.UTC(2026,7,1,0,index))
  })),
  limit:1,includeAll:true
 });
 assert.equal(result.activities.length,7);
 assert.equal(result.total,7);
});

test("customer activity cursor round-trips an opaque snapshot identifier",()=>{
 const cursor=encodeClientActivityCursor({
  asOf:new Date("2026-08-02T00:00:00.000Z"),
  beforeAt:new Date("2026-08-01T00:01:00.000Z"),
  beforeId:"manual-abc123",sourceWindow:1000,
  categoryFilter:"interaction",activityMode:"activities",
  snapshotId:"snapshot-1234-abcd"
 });
 const decoded=decodeClientActivityCursor(cursor);
 assert.equal(decoded.snapshotId,"snapshot-1234-abcd");
 assert.equal(decoded.categoryFilter,"interaction");
 assert.equal(decoded.activityMode,"activities");
});


test("activity events with the same time use stable binary ID ordering across pages",()=>{
 const occurredAt=new Date("2026-08-10T10:00:00.000Z");
 const manualActivities=["event-2","event-A","event-10","event-B"].map(id=>({
  _id:id,type:"call",subject:id,occurredAt
 }));
 const first=buildClientActivityTimeline({
  client:{_id:"same-time-client"},manualActivities,limit:2,
  cursorState:{version:1,asOf:new Date("2026-08-11T00:00:00.000Z"),beforeAt:null,beforeId:"",sourceWindow:1000}
 });
 const second=buildClientActivityTimeline({
  client:{_id:"same-time-client"},manualActivities,limit:2,
  cursorState:decodeClientActivityCursor(first.nextCursor)
 });
 assert.deepEqual(
  [...first.activities,...second.activities].map(item=>item.id),
  ["manual-event-B","manual-event-A","manual-event-2","manual-event-10"]
 );
});


test("customer activity cursors reject invalid category and mode values",()=>{
 const valid=encodeClientActivityCursor({
  asOf:new Date("2026-08-02T00:00:00.000Z"),beforeAt:null,beforeId:"",
  sourceWindow:ACTIVITY_SOURCE_WINDOW_START,categoryFilter:"interaction",
  activityMode:"activities",snapshotId:"snapshot-1234"
 });
 const parse=token=>JSON.parse(Buffer.from(token,"base64url").toString("utf8"));
 const invalidCategory=Buffer.from(JSON.stringify({...parse(valid),categoryFilter:"financial"}),"utf8").toString("base64url");
 const invalidMode=Buffer.from(JSON.stringify({...parse(valid),activityMode:"admin"}),"utf8").toString("base64url");
 assert.equal(decodeClientActivityCursor(invalidCategory),null);
 assert.equal(decodeClientActivityCursor(invalidMode),null);
});
