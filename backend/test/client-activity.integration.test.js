const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const mongoose=require("mongoose");
const jwt=require("jsonwebtoken");

process.env.JWT_SECRET ||= "client-activity-integration-tests-only-secret";
const app=require("../server");
const Client=require("../models/Client");
const ClientActivity=require("../models/ClientActivity");
const Order=require("../models/Order2");
const CalendarEvent=require("../models/Calendar");
const Quotation=require("../models/Quotation");

const mongoUri=process.env.MONGO_URI;

test("client activity APIs preserve business ownership and allow task completion",{
 skip:!mongoUri?"Set MONGO_URI to run client activity integration tests.":false
},async()=>{
 let server;
 let ownerId;
 let otherOwnerId;
 let clientId;
 let otherClientId;
 let invoiceId;
 try{
  await mongoose.connect(mongoUri,{serverSelectionTimeoutMS:10000});
  await Promise.all([Client.init(),ClientActivity.init(),Order.init(),Quotation.init()]);
  ownerId=new mongoose.Types.ObjectId();
  otherOwnerId=new mongoose.Types.ObjectId();
  const ownerToken=jwt.sign({user:{id:String(ownerId)}},process.env.JWT_SECRET);
  const otherToken=jwt.sign({user:{id:String(otherOwnerId)}},process.env.JWT_SECRET);
  const suffix=crypto.randomBytes(5).toString("hex");
  const client=await Client.create({
   name:"Activity Integration "+suffix,
   companyName:"Activity Integration Business "+suffix,
   createdBy:ownerId
  });
  clientId=client._id;
  const otherClient=await Client.create({
   name:"Other Activity Integration "+suffix,
   companyName:"Other Activity Integration Business "+suffix,
   createdBy:ownerId
  });
  otherClientId=otherClient._id;
  const invoice=await Order.create({
   orderNumber:"INV-ACT-"+suffix,orderDate:new Date(),clientId,createdBy:ownerId,
   status:"Pending",subOrders:[{quantity:1,unitPrice:100}],taxPercentage:0,discountRate:0
  });
  invoiceId=invoice._id;
  assert.equal(invoice.dueAmount,100);

  server=app.listen(0,"127.0.0.1");
  await new Promise((resolve,reject)=>{
   server.once("listening",resolve);
   server.once("error",reject);
  });
  const baseUrl="http://127.0.0.1:"+server.address().port+"/api";
  const request=async(path,{method="GET",body,token=ownerToken}={})=>{
   const response=await fetch(baseUrl+path,{
    method,
    headers:{"x-auth-token":token,...(body===undefined?{}:{"content-type":"application/json"})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})
   });
   const text=await response.text();
   let payload;
   try{payload=text?JSON.parse(text):null;}catch{payload=text;}
   return {response,payload};
  };

  const createCalendar=await request("/events",{
   method:"POST",
   body:{title:"Customer review meeting",start:"2026-11-05T10:00:00.000Z",end:"2026-11-05T11:00:00.000Z",clientId}
  });
  assert.equal(createCalendar.response.status,201,JSON.stringify(createCalendar.payload));
  assert.equal(String(createCalendar.payload.clientId),String(clientId));

  const createNote=await request("/clients/"+clientId+"/activities",{
   method:"POST",
   body:{type:"note",subject:"Design discussion",description:"Shared the new catalogue."}
  });
  assert.equal(createNote.response.status,201,JSON.stringify(createNote.payload));
  assert.equal(createNote.payload.type,"note");

  const updateNote=await request("/clients/"+clientId+"/activities/"+createNote.payload._id,{
   method:"PATCH",body:{subject:"Updated design discussion",description:"Customer approved the revised catalogue."}
  });
  assert.equal(updateNote.response.status,200,JSON.stringify(updateNote.payload));
  assert.equal(updateNote.payload.subject,"Updated design discussion");

  const createTask=await request("/clients/"+clientId+"/activities",{
   method:"POST",
   body:{type:"task",subject:"Send quotation",dueAt:"2026-12-01T10:00:00.000Z",relatedOrderId:invoiceId}
  });
  assert.equal(createTask.response.status,201,JSON.stringify(createTask.payload));
  assert.equal(createTask.payload.status,"open");
  assert.equal(String(createTask.payload.relatedOrderId),String(invoiceId));

  const rescheduledAt=new Date(Date.now()+3*60*60*1000).toISOString();
  const editTask=await request("/clients/"+clientId+"/activities/"+createTask.payload._id,{
   method:"PATCH",body:{subject:"Send updated quotation",description:"Include the revised delivery terms.",dueAt:rescheduledAt}
  });
  assert.equal(editTask.response.status,200,JSON.stringify(editTask.payload));
  assert.equal(editTask.payload.subject,"Send updated quotation");
  assert.equal(editTask.payload.description,"Include the revised delivery terms.");
  assert.equal(new Date(editTask.payload.dueAt).toISOString(),rescheduledAt);

  const manualFollowUp=await request("/clients/"+clientId+"/activities",{
   method:"POST",body:{
    type:"follow_up",subject:"Manually managed invoice follow-up",
    dueAt:new Date(Date.now()+6*60*60*1000).toISOString(),relatedOrderId:invoiceId
   }
  });
  assert.equal(manualFollowUp.response.status,201,JSON.stringify(manualFollowUp.payload));
  const completeManualFollowUp=await request("/clients/"+clientId+"/activities/"+manualFollowUp.payload._id,{
   method:"PATCH",body:{status:"completed"}
  });
  assert.equal(completeManualFollowUp.response.status,200,JSON.stringify(completeManualFollowUp.payload));
  assert.equal(completeManualFollowUp.payload.status,"completed");
  assert.equal(completeManualFollowUp.payload.completionReason,null);

  const createCollectionReminder=await request("/clients/"+clientId+"/activities",{
   method:"POST",body:{
    type:"follow_up",subject:"Collect payment for invoice "+invoice.orderNumber,
    dueAt:new Date(Date.now()+4*60*60*1000).toISOString(),
    relatedOrderId:invoiceId,automationKey:"invoice_collection_reminder"
   }
  });
  assert.equal(createCollectionReminder.response.status,201,JSON.stringify(createCollectionReminder.payload));
  assert.equal(createCollectionReminder.payload.automationKey,"invoice_collection_reminder");
  const duplicateReminder=await request("/clients/"+clientId+"/activities",{
   method:"POST",body:{
    type:"follow_up",subject:"Duplicate collection reminder",
    dueAt:new Date(Date.now()+5*60*60*1000).toISOString(),
    relatedOrderId:invoiceId,automationKey:"invoice_collection_reminder"
   }
  });
  assert.equal(duplicateReminder.response.status,200,JSON.stringify(duplicateReminder.payload));
  assert.equal(duplicateReminder.payload.alreadyExists,true);
  assert.equal(String(duplicateReminder.payload._id),String(createCollectionReminder.payload._id));
  const billingWithReminder=await request("/clients/"+clientId+"/transactions");
  assert.equal(billingWithReminder.response.status,200,JSON.stringify(billingWithReminder.payload));
  const invoiceBillingRow=billingWithReminder.payload.find(item=>item.type==="Invoice"&&String(item.orderId)===String(invoiceId));
  assert.ok(invoiceBillingRow);
  assert.equal(String(invoiceBillingRow.collectionReminder._id),String(createCollectionReminder.payload._id));

  const updateProfile=await request("/clients/"+clientId,{
   method:"PATCH",body:{notes:"Prefers WhatsApp contact."}
  });
  assert.equal(updateProfile.response.status,200,JSON.stringify(updateProfile.payload));

  const followUpList=await request("/clients/follow-ups?status=open&bucket=all");
  assert.equal(followUpList.response.status,200,JSON.stringify(followUpList.payload));
  assert.ok(followUpList.payload.activities.some(item=>item.subject==="Send updated quotation"));
  const linkedFollowUp=followUpList.payload.activities.find(item=>item.subject==="Send updated quotation");
  assert.equal(String(linkedFollowUp.relatedOrderId),String(invoiceId));
  assert.equal(linkedFollowUp.linkedInvoice.orderNumber,invoice.orderNumber);
  assert.equal(linkedFollowUp.linkedInvoice.dueAmount,100);
  assert.equal(linkedFollowUp.linkedInvoice.paymentStatus,"Unpaid");
  assert.ok(linkedFollowUp.linkedInvoice.date);
  assert.equal(linkedFollowUp.linkedInvoice.paymentTerms,String(invoice.paymentTerms||"30"));
  assert.ok(followUpList.payload.activities.some(item=>String(item.client?._id||item.clientId)===String(clientId)));

  const partialPayment=await request("/order/orders/"+invoiceId+"/pay",{
   method:"POST",body:{amount:40,method:"Cash",amountReference:"ACT-PART-"+suffix,paymentDate:new Date().toISOString()}
  });
  assert.equal(partialPayment.response.status,200,JSON.stringify(partialPayment.payload));
  const partiallyPaidFollowUps=await request("/clients/follow-ups?status=open&bucket=all");
  assert.equal(partiallyPaidFollowUps.response.status,200,JSON.stringify(partiallyPaidFollowUps.payload));
  const partialReminder=partiallyPaidFollowUps.payload.activities.find(item=>String(item._id)===String(createCollectionReminder.payload._id));
  assert.ok(partialReminder);
  assert.equal(partialReminder.linkedInvoice.dueAmount,60);
  assert.equal(partialReminder.linkedInvoice.paymentStatus,"Partial");
  const billingAfterPartialPayment=await request("/clients/"+clientId+"/transactions");
  assert.equal(billingAfterPartialPayment.response.status,200,JSON.stringify(billingAfterPartialPayment.payload));
  const partiallyPaidInvoiceRow=billingAfterPartialPayment.payload.find(item=>item.type==="Invoice"&&String(item.orderId)===String(invoiceId));
  assert.equal(String(partiallyPaidInvoiceRow.collectionReminder._id),String(createCollectionReminder.payload._id));

  const finalPayment=await request("/order/orders/"+invoiceId+"/pay",{
   method:"POST",body:{amount:60,method:"Cash",amountReference:"ACT-FULL-"+suffix,paymentDate:new Date().toISOString()}
  });
  assert.equal(finalPayment.response.status,200,JSON.stringify(finalPayment.payload));
  const refreshedFollowUps=await request("/clients/follow-ups?status=open&bucket=all");
  assert.equal(refreshedFollowUps.response.status,200,JSON.stringify(refreshedFollowUps.payload));
  assert.equal(refreshedFollowUps.payload.activities.some(item=>String(item._id)===String(createCollectionReminder.payload._id)),false);
  const completedFollowUps=await request("/clients/follow-ups?status=completed&bucket=all");
  assert.equal(completedFollowUps.response.status,200,JSON.stringify(completedFollowUps.payload));
  const refreshedLinkedFollowUp=completedFollowUps.payload.activities.find(item=>String(item._id)===String(createCollectionReminder.payload._id));
  assert.ok(refreshedLinkedFollowUp);
  assert.equal(refreshedLinkedFollowUp.linkedInvoice.dueAmount,0);
  assert.equal(refreshedLinkedFollowUp.linkedInvoice.paymentStatus,"Paid");
  assert.equal(refreshedLinkedFollowUp.completionReason,"invoice_paid");
  const billingAfterSettlement=await request("/clients/"+clientId+"/transactions");
  assert.equal(billingAfterSettlement.response.status,200,JSON.stringify(billingAfterSettlement.payload));
  const settledInvoiceBillingRow=billingAfterSettlement.payload.find(item=>item.type==="Invoice"&&String(item.orderId)===String(invoiceId));
  assert.ok(settledInvoiceBillingRow);
  assert.equal(settledInvoiceBillingRow.collectionReminder,null);

  const reopenSettledReminder=await request("/clients/"+clientId+"/activities/"+createCollectionReminder.payload._id,{
   method:"PATCH",body:{status:"open"}
  });
  assert.equal(reopenSettledReminder.response.status,409,JSON.stringify(reopenSettledReminder.payload));
  assert.equal(reopenSettledReminder.payload.activity.completionReason,"invoice_paid");

  const reverseSettledPayment=await request(
   "/order/orders/"+invoiceId+"/payments/"+finalPayment.payload.payment._id,
   {method:"DELETE"}
  );
  assert.equal(reverseSettledPayment.response.status,200,JSON.stringify(reverseSettledPayment.payload));
  assert.equal(reverseSettledPayment.payload.order.dueAmount,60);
  const reopenedAfterPaymentReversal=await request("/clients/follow-ups?status=open&bucket=all");
  assert.equal(reopenedAfterPaymentReversal.response.status,200,JSON.stringify(reopenedAfterPaymentReversal.payload));
  const reopenedReminder=reopenedAfterPaymentReversal.payload.activities.find(item=>String(item._id)===String(createCollectionReminder.payload._id));
  assert.ok(reopenedReminder,"the reminder should return to open when a payment reversal restores an outstanding balance");
  assert.equal(reopenedReminder.linkedInvoice.dueAmount,60);
  assert.equal(reopenedReminder.completionReason,null);
  const manualTaskAfterPaymentReversal=reopenedAfterPaymentReversal.payload.activities.find(item=>String(item._id)===String(createTask.payload._id));
  assert.ok(manualTaskAfterPaymentReversal,"ordinary customer tasks must remain open and user-managed");
  assert.equal(manualTaskAfterPaymentReversal.status,"open");
  assert.equal(reopenedAfterPaymentReversal.payload.activities.some(item=>String(item._id)===String(manualFollowUp.payload._id)),false,
    "a staff-completed follow-up must not be reopened by payment reconciliation");
  const completedAfterPaymentReversal=await request("/clients/follow-ups?status=completed&bucket=all");
  const preservedManualFollowUp=completedAfterPaymentReversal.payload.activities.find(item=>String(item._id)===String(manualFollowUp.payload._id));
  assert.ok(preservedManualFollowUp,"the manually completed follow-up should stay in completed work");
  assert.equal(preservedManualFollowUp.status,"completed");
  assert.equal(preservedManualFollowUp.completionReason,null);
  const billingAfterPaymentReversal=await request("/clients/"+clientId+"/transactions");
  const reversedInvoiceRow=billingAfterPaymentReversal.payload.find(item=>item.type==="Invoice"&&String(item.orderId)===String(invoiceId));
  assert.equal(String(reversedInvoiceRow.collectionReminder._id),String(createCollectionReminder.payload._id));

  const wrongCustomerLink=await request("/clients/"+otherClientId+"/activities",{
   method:"POST",body:{type:"follow_up",subject:"Wrong invoice link",relatedOrderId:invoiceId}
  });
  assert.equal(wrongCustomerLink.response.status,404);
  const invalidInvoiceLink=await request("/clients/"+clientId+"/activities",{
   method:"POST",body:{type:"follow_up",subject:"Invalid invoice link",relatedOrderId:"not-an-id"}
  });
  assert.equal(invalidInvoiceLink.response.status,400);
  assert.equal(followUpList.payload.summary.open,2);
  const hiddenFollowUps=await request("/clients/follow-ups?status=open",{token:otherToken});
  assert.equal(hiddenFollowUps.response.status,200);
  assert.equal(hiddenFollowUps.payload.activities.length,0);

  const profile=await request("/clients/"+clientId);
  assert.equal(profile.response.status,200,JSON.stringify(profile.payload));
  assert.equal(profile.payload.openFollowUpCount,2);
  assert.ok(profile.payload.nextFollowUpAt);
  assert.ok(profile.payload.lastCrmActivityAt);

  const quotation=await Quotation.create({
   quoteNumber:"QT-ACT-"+suffix,
   quoteDate:new Date("2026-11-01T09:00:00.000Z"),
   expiryDate:new Date("2026-11-16T09:00:00.000Z"),
   validityDays:15,
   subject:"Customer quotation timeline proposal",
   clientId,
   customerSnapshot:{
    displayName:client.companyName||client.name,
    companyName:client.companyName||client.name
   },
   items:[{name:"Consulting service",quantity:1,unitPrice:250}],
   grandTotal:250,
   status:"Viewed",
   statusHistory:[
    {status:"Draft",timestamp:new Date("2026-11-01T09:00:00.000Z"),note:"Quotation created."},
    {status:"Sent",timestamp:new Date("2026-11-01T10:00:00.000Z"),note:"Quotation sent to customer."},
    {status:"Viewed",timestamp:new Date("2026-11-01T11:00:00.000Z"),note:"Customer opened the quotation link."}
   ],
   sharingHistory:[
    {method:"Link",result:"recorded",recordedAt:new Date("2026-11-01T10:30:00.000Z"),note:"Secure customer link created."}
   ],
   createdBy:ownerId
  });
  quotationId=quotation._id;
  const otherTenantQuotation=await Quotation.create({
   quoteNumber:"QT-OTHER-"+suffix,
   quoteDate:new Date("2026-11-01T09:00:00.000Z"),
   subject:"Must not appear in another business timeline",
   clientId,
   customerSnapshot:{displayName:"Other business customer"},
   items:[{name:"Private proposal",quantity:1,unitPrice:999}],
   grandTotal:999,
   status:"Accepted",
   statusHistory:[{status:"Accepted",timestamp:new Date("2026-11-01T12:00:00.000Z")}],
   createdBy:otherOwnerId
  });
  otherQuotationId=otherTenantQuotation._id;

  const list=await request("/clients/"+clientId+"/activities");
  assert.equal(list.response.status,200,JSON.stringify(list.payload));
  assert.ok(list.payload.activities.some(item=>item.title==="Updated design discussion"));
  assert.ok(list.payload.activities.some(item=>item.title==="Customer review meeting"));
  const quotationTimelineEvents=list.payload.activities.filter(item=>
   item.source==="quotation"&&String(item.sourceId)===String(quotationId)
  );
  assert.equal(quotationTimelineEvents.length,4);
  assert.ok(quotationTimelineEvents.some(item=>item.type==="quotation_created"));
  assert.ok(quotationTimelineEvents.some(item=>item.type==="quotation_sent"));
  assert.ok(quotationTimelineEvents.some(item=>item.type==="quotation_viewed"));
  assert.ok(quotationTimelineEvents.some(item=>item.type==="quotation_link_created"));
  assert.ok(quotationTimelineEvents.every(item=>item.category==="billing"));
  assert.ok(quotationTimelineEvents.every(item=>item.reference==="QT-ACT-"+suffix));
  assert.ok(!list.payload.activities.some(item=>String(item.sourceId)===String(otherQuotationId)),
   "a quotation saved by another business must never appear in this customer's timeline");
  const billingTimeline=await request("/clients/"+clientId+"/activities?category=billing");
  assert.equal(billingTimeline.response.status,200,JSON.stringify(billingTimeline.payload));
  assert.ok(billingTimeline.payload.activities.some(item=>item.source==="quotation"&&String(item.sourceId)===String(quotationId)));
  const interactionTimeline=await request("/clients/"+clientId+"/activities?category=interaction");
  assert.equal(interactionTimeline.response.status,200,JSON.stringify(interactionTimeline.payload));
  assert.ok(!interactionTimeline.payload.activities.some(item=>item.source==="quotation"));
  const profileUpdate=list.payload.activities.find(item=>item.type==="profile_update");
  assert.ok(profileUpdate);
  assert.ok(profileUpdate.description.includes("Notes"));
  const task=list.payload.activities.find(item=>item.title==="Send updated quotation");
  assert.ok(task);
  assert.equal(task.canUpdateStatus,true);
  assert.equal(task.relatedOrderId,String(invoiceId));
  assert.equal(task.linkedInvoice.orderNumber,invoice.orderNumber);
  assert.equal(task.linkedInvoice.dueAmount,60);
  assert.equal(task.linkedInvoice.paymentStatus,"Partial");
  assert.ok(task.linkedInvoice.date);
  assert.equal(task.linkedInvoice.paymentTerms,String(invoice.paymentTerms||"30"));

  const complete=await request("/clients/"+clientId+"/activities/"+createTask.payload._id,{
   method:"PATCH",body:{status:"completed"}
  });
  assert.equal(complete.response.status,200,JSON.stringify(complete.payload));
  assert.equal(complete.payload.status,"completed");
  assert.ok(complete.payload.completedAt);
  const reopenManualTask=await request("/clients/"+clientId+"/activities/"+createTask.payload._id,{
   method:"PATCH",body:{status:"open"}
  });
  assert.equal(reopenManualTask.response.status,200,JSON.stringify(reopenManualTask.payload));
  assert.equal(reopenManualTask.payload.status,"open");
  assert.equal(reopenManualTask.payload.completionReason,null);

  const cancelledInvoice=await Order.create({
   orderNumber:"INV-CANCEL-"+suffix,orderDate:new Date(),clientId,createdBy:ownerId,
   status:"Pending",subOrders:[{quantity:1,unitPrice:75}],taxPercentage:0,discountRate:0
  });
  const cancelledReminder=await request("/clients/"+clientId+"/activities",{
   method:"POST",body:{
    type:"follow_up",subject:"Collect payment for cancelled invoice",
    dueAt:new Date(Date.now()+4*60*60*1000).toISOString(),
    relatedOrderId:cancelledInvoice._id,automationKey:"invoice_collection_reminder"
   }
  });
  assert.equal(cancelledReminder.response.status,201,JSON.stringify(cancelledReminder.payload));
  const cancelInvoice=await request("/order/orders/"+cancelledInvoice._id+"/upd",{
   method:"PATCH",body:{status:"Cancelled"}
  });
  assert.equal(cancelInvoice.response.status,200,JSON.stringify(cancelInvoice.payload));
  const completedAfterCancellation=await request("/clients/follow-ups?status=completed&bucket=all");
  const cancelledReminderResult=completedAfterCancellation.payload.activities.find(item=>String(item._id)===String(cancelledReminder.payload._id));
  assert.ok(cancelledReminderResult);
  assert.equal(cancelledReminderResult.completionReason,"invoice_cancelled");
  assert.equal(cancelledReminderResult.linkedInvoice.status,"Cancelled");
  const reactivateInvoice=await request("/order/orders/"+cancelledInvoice._id+"/upd",{
   method:"PATCH",body:{status:"Pending"}
  });
  assert.equal(reactivateInvoice.response.status,200,JSON.stringify(reactivateInvoice.payload));
  const reopenedAfterInvoiceReactivation=await request("/clients/follow-ups?status=open&bucket=all");
  const reactivatedReminder=reopenedAfterInvoiceReactivation.payload.activities.find(item=>String(item._id)===String(cancelledReminder.payload._id));
  assert.ok(reactivatedReminder,"reactivating an invoice should restore its collection reminder");
  assert.equal(reactivatedReminder.linkedInvoice.status,"Pending");
  assert.equal(reactivatedReminder.linkedInvoice.dueAmount,75);
  assert.equal(reactivatedReminder.completionReason,null);

  const hiddenNoteDelete=await request("/clients/"+clientId+"/activities/"+createNote.payload._id,{
   method:"DELETE",token:otherToken
  });
  assert.equal(hiddenNoteDelete.response.status,404);
  const deleteNote=await request("/clients/"+clientId+"/activities/"+createNote.payload._id,{method:"DELETE"});
  assert.equal(deleteNote.response.status,200,JSON.stringify(deleteNote.payload));

  const hiddenCalendarCreate=await request("/events",{
   method:"POST",token:otherToken,
   body:{title:"Invalid cross-business calendar link",start:"2026-11-05T10:00:00.000Z",end:"2026-11-05T11:00:00.000Z",clientId}
  });
  assert.equal(hiddenCalendarCreate.response.status,400);
  const hiddenList=await request("/clients/"+clientId+"/activities",{token:otherToken});
  assert.equal(hiddenList.response.status,404);
  const hiddenCreate=await request("/clients/"+clientId+"/activities",{
   method:"POST",token:otherToken,body:{type:"note",subject:"Must not be saved"}
  });
  assert.equal(hiddenCreate.response.status,404);
  const hiddenUpdate=await request("/clients/"+clientId+"/activities/"+createTask.payload._id,{
   method:"PATCH",token:otherToken,body:{subject:"Cross-business edit",dueAt:new Date().toISOString()}
  });
  assert.equal(hiddenUpdate.response.status,404);

  const invalid=await request("/clients/"+clientId+"/activities",{
   method:"POST",body:{type:"task",subject:""}
  });
  assert.equal(invalid.response.status,400);
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  if(ownerId){
   await ClientActivity.deleteMany({createdBy:ownerId});
   await Order.deleteMany({createdBy:ownerId});
   await CalendarEvent.deleteMany({createdBy:ownerId});
   await Quotation.deleteMany({$or:[{createdBy:ownerId},{createdBy:otherOwnerId}]});
   await Client.deleteMany({createdBy:ownerId,name:/Activity Integration/});
  }
  if(mongoose.connection.readyState===1)await mongoose.disconnect();
 }
});
