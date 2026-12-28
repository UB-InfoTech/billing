const test=require("node:test");
const assert=require("node:assert/strict");
const {buildClientActivityTimeline}=require("../utils/clientActivityTimeline");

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
