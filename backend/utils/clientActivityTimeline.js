const sameId=(left,right)=>String(left??"")===String(right??"");
const validDate=value=>{const date=value?new Date(value):null;return date&&!Number.isNaN(date.getTime())?date:null;};
const round2=value=>Math.round((Number(value||0)+Number.EPSILON)*100)/100;
const ACTIVITY_SOURCE_WINDOW_START=1000;
const ACTIVITY_SOURCE_WINDOW_STEP=500;
const ACTIVITY_SOURCE_WINDOW_MAX=25000;
const ACTIVITY_CATEGORY_FILTERS=["all","interaction","billing","opportunity","follow_up","finance"];
const ACTIVITY_MODES=["timeline","activities"];
const compareText=(left,right)=>left===right?0:left<right?-1:1;

function encodeClientActivityCursor(state){
 return Buffer.from(JSON.stringify({
  v:1,
  asOf:new Date(state.asOf).toISOString(),
  beforeAt:state.beforeAt?new Date(state.beforeAt).toISOString():null,
  beforeId:String(state.beforeId||""),
  sourceWindow:Number(state.sourceWindow),
  categoryFilter:state.categoryFilter||"all",
  activityMode:state.activityMode||"timeline",
  snapshotId:String(state.snapshotId||"")
 }),"utf8").toString("base64url");
}

function decodeClientActivityCursor(value){
 if(!value)return {
  version:1,asOf:new Date(),beforeAt:null,beforeId:"",
  sourceWindow:ACTIVITY_SOURCE_WINDOW_START,
  categoryFilter:"all",activityMode:"timeline",snapshotId:""
 };
 if(typeof value!=="string"||value.length>4096)return null;
 try{
  const parsed=JSON.parse(Buffer.from(value,"base64url").toString("utf8"));
  const asOf=validDate(parsed.asOf);
  const beforeAt=parsed.beforeAt?validDate(parsed.beforeAt):null;
  const sourceWindow=Number(parsed.sourceWindow);
  const beforeId=String(parsed.beforeId||"");
  const categoryFilter=String(parsed.categoryFilter||"all");
  const activityMode=String(parsed.activityMode||"timeline");
  const snapshotId=String(parsed.snapshotId||"");
  if(parsed.v!==1||!asOf||(parsed.beforeAt&&!beforeAt)||
   !Number.isInteger(sourceWindow)||sourceWindow<1||
   sourceWindow>ACTIVITY_SOURCE_WINDOW_MAX||beforeId.length>400||
   snapshotId.length>64||(snapshotId&&!/^[a-zA-Z0-9-]+$/.test(snapshotId))||
   !ACTIVITY_CATEGORY_FILTERS.includes(categoryFilter)||!ACTIVITY_MODES.includes(activityMode))return null;
  return {version:1,asOf,beforeAt,beforeId,sourceWindow,categoryFilter,activityMode,snapshotId};
 }catch(error){
  return null;
 }
}

function buildClientActivityTimeline({client,manualActivities=[],orders=[],creditNotes=[],quotations=[],expenses=[],calendarEvents=[],deals=[],dealActivities=[],walletMutations=[],limit=100,sourceTruncated=false,cursorState=null,includeAll=false}){
 const entries=[];
 const clientId=client?._id;
 const add=entry=>{
  const date=validDate(entry.occurredAt);
  if(!date)return;
  entries.push({
   id:String(entry.id||entry.sourceId||entries.length),
   source:entry.source||"system",
   sourceId:entry.sourceId?String(entry.sourceId):"",
   type:entry.type||"other",
   category:entry.category||"account",
   title:String(entry.title||"Activity"),
   description:String(entry.description||""),
   occurredAt:date,
   reference:String(entry.reference||""),
   amount:entry.amount===null||entry.amount===undefined||entry.amount===""?null:Number(entry.amount),
   status:entry.status||"",
   completionReason:entry.completionReason||"",
   dueAt:validDate(entry.dueAt),
   canUpdateStatus:Boolean(entry.canUpdateStatus),
   dealId:entry.dealId?String(entry.dealId):"",
   relatedOrderId:entry.relatedOrderId?String(entry.relatedOrderId):"",
   relatedCreditNoteId:entry.relatedCreditNoteId?String(entry.relatedCreditNoteId):"",
   relatedCalendarEventId:entry.relatedCalendarEventId?String(entry.relatedCalendarEventId):"",
   linkedInvoice:entry.linkedInvoice?{
    _id:String(entry.linkedInvoice._id||""),
    orderNumber:String(entry.linkedInvoice.orderNumber||""),
    status:String(entry.linkedInvoice.status||""),
    paymentStatus:String(entry.linkedInvoice.paymentStatus||""),
    dueAmount:Math.max(0,round2(entry.linkedInvoice.dueAmount)),
    date:validDate(entry.linkedInvoice.date),
    paymentTerms:String(entry.linkedInvoice.paymentTerms||"30")
   }:null
  });
 };
 if(client?.createdAt)add({
  id:"client-created-"+String(clientId),source:"client",sourceId:clientId,
  type:"client_created",category:"account",title:"Customer added",
  description:"This customer was added to your records.",occurredAt:client.createdAt
 });
 const orderById=new Map(orders.map(order=>[String(order._id),order]));
 for(const activity of manualActivities){
  const linkedOrder=activity.relatedOrderId?orderById.get(String(activity.relatedOrderId)):null;
  add({
   id:"manual-"+String(activity._id),source:"manual",sourceId:activity._id,type:activity.type,
   category:activity.type==="profile_update"?"account":["task","follow_up"].includes(activity.type)?"follow_up":"interaction",
   title:activity.subject,description:activity.description,
   occurredAt:activity.occurredAt||activity.createdAt,dueAt:activity.dueAt,relatedOrderId:activity.relatedOrderId,
   relatedCalendarEventId:activity.relatedCalendarEventId,
   linkedInvoice:linkedOrder?{
    _id:linkedOrder._id,
    orderNumber:linkedOrder.orderNumber,
    status:linkedOrder.status,
    paymentStatus:linkedOrder.paymentStatus,
    dueAmount:linkedOrder.dueAmount,
    date:linkedOrder.orderDate||linkedOrder.createdAt,
    paymentTerms:linkedOrder.paymentTerms||"30"
   }:null,
   status:activity.status,completionReason:activity.completionReason,
   canUpdateStatus:["task","follow_up"].includes(activity.type)
  });
 }

 for(const order of orders){
  const number=String(order.orderNumber||"Invoice");
  const history=Array.isArray(order.financialHistory)?order.financialHistory:[];
  if(history.length){
   history.forEach((item,index)=>{
    const before=item.previous?.clientId,after=item.next?.clientId;
    if(!sameId(before,clientId)&&!sameId(after,clientId))return;
    const created=item.eventType==="created";
    const reassigned=!sameId(before,after);
    const title=created?"Invoice created":reassigned&&sameId(after,clientId)?"Invoice linked to this customer":reassigned?"Invoice moved to another customer":"Invoice updated";
    add({
     id:"invoice-history-"+String(order._id)+"-"+index,source:"invoice",sourceId:order._id,
     type:created?"invoice_created":"invoice_updated",category:"billing",title,
     description:number+(item.next?.invoiceTotal!==undefined?" · Total ₹"+round2(item.next.invoiceTotal).toLocaleString("en-IN"):""),
     occurredAt:item.effectiveAt||item.recordedAt||order.createdAt||order.orderDate,
     reference:number,amount:item.next?.invoiceTotal
    });
   });
  }else if(sameId(order.clientId,clientId))add({
   id:"invoice-created-"+String(order._id),source:"invoice",sourceId:order._id,
   type:"invoice_created",category:"billing",title:"Invoice created",
   description:number+" · Total ₹"+round2(order.roundOffFinalRevenue??order.totalAmount).toLocaleString("en-IN"),
   occurredAt:order.createdAt||order.orderDate,reference:number,
   amount:order.roundOffFinalRevenue??order.totalAmount
  });
  if(sameId(order.clientId,clientId))(Array.isArray(order.statusHistory)?order.statusHistory:[]).forEach((item,index)=>add({
   id:"invoice-status-"+String(order._id)+"-"+index,source:"invoice",sourceId:order._id,
   type:"invoice_status",category:"billing",title:"Invoice status changed",
   description:number+" · "+String(item.status||"Status updated"),
   occurredAt:item.timestamp||order.updatedAt||order.createdAt,reference:number,status:item.status
  }));
  const customerCreditHistory=Array.isArray(order.customerCreditHistory)?order.customerCreditHistory:[];
  customerCreditHistory.forEach((item,index)=>{
   const action=String(item.action||"");
   if(!["applied","reversed"].includes(action))return;
   if(item.clientId?!sameId(item.clientId,clientId):!sameId(order.clientId,clientId))return;
   const amount=Math.abs(round2(item.amount));
   if(amount<0.005)return;
   add({
    id:"customer-wallet-"+String(order._id)+"-"+index,
    source:"customer_wallet",
    sourceId:order._id,
    type:action==="applied"?"customer_credit_applied":"customer_credit_reversed",
    category:"finance",
    title:action==="applied"?"Customer wallet credit applied":"Customer wallet credit returned",
    description:[number,item.reason||""].filter(Boolean).join(" · "),
    occurredAt:item.recordedAt||item.effectiveAt,
    reference:number,
    amount,
    status:action,
    relatedOrderId:order._id,
    linkedInvoice:{
     _id:order._id,
     orderNumber:order.orderNumber,
     status:order.status,
     paymentStatus:order.paymentStatus,
     dueAmount:order.dueAmount,
     date:order.orderDate||order.createdAt,
     paymentTerms:order.paymentTerms||"30"
    }
   });
  });
  const paymentHistory=Array.isArray(order.paymentHistory)?order.paymentHistory:[];
  const auditedPaymentIds=new Set();
  paymentHistory.forEach((item,index)=>{
   if(item.paymentId)auditedPaymentIds.add(String(item.paymentId));
   const snapshot=item.after||item.before||{};
   const verb=item.action==="added"?"received":item.action==="edited"?"updated":"removed";
   add({
    id:"payment-history-"+String(order._id)+"-"+index,source:"payment",sourceId:order._id,
    type:"payment_"+String(item.action||"updated"),category:"billing",title:"Payment "+verb,
    description:number+" · "+String(snapshot.method||"Payment")+(snapshot.amountReference?" · "+snapshot.amountReference:""),
    occurredAt:item.effectiveAt||item.recordedAt||snapshot.paymentDate,
    reference:number,amount:snapshot.amount,status:item.action
   });
  });

  // Payment audit history was introduced after some invoices already contained
  // payments. A partially populated history must not hide those older payments.
  // Use the live payment record only when no audit event exists for its ID, so
  // audited payments are not shown twice.
  if(sameId(order.clientId,clientId))(Array.isArray(order.payments)?order.payments:[]).forEach((payment,index)=>{
   const paymentId=String(payment?._id||"");
   if(paymentId&&auditedPaymentIds.has(paymentId))return;
   add({
    id:"payment-"+String(order._id)+"-"+(paymentId||index),source:"payment",sourceId:order._id,
    type:"payment_received",category:"billing",title:"Payment received",
    description:number+" · "+String(payment.method||"Payment")+(payment.amountReference?" · "+payment.amountReference:""),
    occurredAt:payment.paymentDate||payment.createdAt,reference:number,amount:payment.amount
   });
  });
 }

 const dealTitles=new Map();
 for(const deal of deals){
  const title=String(deal.title||"Sales opportunity");
  dealTitles.set(String(deal._id),title);
  const history=Array.isArray(deal.stageHistory)?deal.stageHistory:[];
  if(history.length){
   history.forEach((item,index)=>{
    const finalClosedStage=index===history.length-1&&["won","lost"].includes(deal.status)&&Boolean(deal.closedAt);
    const type=finalClosedStage?(deal.status==="won"?"deal_won":"deal_lost"):index===0?"deal_created":"deal_stage_changed";
    const eventTitle=finalClosedStage
     ?deal.status==="won"?"Opportunity won":"Opportunity lost"
     :index===0?"Sales opportunity created":"Opportunity moved to "+String(item.stageLabel||"another stage");
    add({
     id:"deal-stage-"+String(deal._id)+"-"+index,
     source:"deal",sourceId:deal._id,
     type,category:"opportunity",title:eventTitle,
     description:title,
     occurredAt:item.enteredAt||deal.createdAt,
     reference:title,amount:deal.value,status:deal.status
    });
   });
  }else add({
   id:"deal-created-"+String(deal._id),source:"deal",sourceId:deal._id,
   type:"deal_created",category:"opportunity",title:"Sales opportunity created",
   description:title,occurredAt:deal.createdAt,reference:title,amount:deal.value,status:deal.status
  });
  if(deal.closedAt&&!history.length){
   add({
    id:"deal-closed-"+String(deal._id),source:"deal",sourceId:deal._id,
    type:deal.status==="won"?"deal_won":"deal_lost",category:"opportunity",
    title:deal.status==="won"?"Opportunity won":"Opportunity lost",
    description:title,occurredAt:deal.closedAt,reference:title,amount:deal.value,status:deal.status
   });
  }
 }
 for(const activity of dealActivities){
  const dealId=String(activity.dealId||"");
  const dealTitle=dealTitles.get(dealId)||"Sales opportunity";
  const isReminder=["task","follow_up"].includes(activity.type);
  add({
   id:"deal-activity-"+String(activity._id),source:"deal_activity",sourceId:activity._id,
   dealId:activity.dealId,type:activity.type,
   category:isReminder?"follow_up":"interaction",
   title:activity.subject||"Opportunity activity",
   description:[dealTitle,activity.description].filter(Boolean).join(" · "),
   occurredAt:activity.occurredAt||activity.createdAt,dueAt:activity.dueAt,
   status:activity.status,canUpdateStatus:isReminder
  });
 }
 for(const creditNote of creditNotes){
  const reference=String(creditNote.creditNoteNumber||"Credit Note");
  const history=Array.isArray(creditNote.settlementHistory)?creditNote.settlementHistory:[];
  if(history.length){
   history.forEach((item,index)=>{
    const title=item.eventType==="posted"?"Credit Note posted":item.eventType==="cancelled"?"Credit Note cancelled":item.eventType==="edited"?"Credit Note updated":"Credit Note activity";
    add({
     id:"credit-note-history-"+String(creditNote._id)+"-"+index,source:"credit_note",sourceId:creditNote._id,
     type:"credit_note_"+String(item.eventType||"updated"),category:"billing",title,
     description:reference+" · "+(item.status||creditNote.status||""),
     occurredAt:item.effectiveAt||item.recordedAt||creditNote.creditNoteDate||creditNote.createdAt,
     reference,amount:creditNote.totals?.grandTotal,status:item.status||creditNote.status
    });
   });
  }else add({
   id:"credit-note-"+String(creditNote._id),source:"credit_note",sourceId:creditNote._id,
   type:"credit_note_created",category:"billing",
   title:creditNote.status==="Cancelled"?"Credit Note cancelled":"Credit Note created",
   description:reference+" · "+String(creditNote.reason||""),
   occurredAt:creditNote.creditNoteDate||creditNote.createdAt,reference,
   amount:creditNote.totals?.grandTotal,status:creditNote.status
  });
 }
 const creditNoteById=new Map(creditNotes.map(note=>[String(note._id),note]));
 const invoiceWalletOperationIds=new Set();
 for(const order of orders){
  for(const event of Array.isArray(order?.customerCreditHistory)?order.customerCreditHistory:[]){
   const operationId=String(event?.operationId||"").trim();
   if(operationId)invoiceWalletOperationIds.add(operationId);
  }
 }
 const walletMutationByOperation=new Map();
 for(const walletMutation of [...walletMutations,...(Array.isArray(client?.creditBalanceMutationHistory)?client.creditBalanceMutationHistory:[])]){
  const operationId=String(walletMutation?.operationId||"").trim();
  if(operationId&&!walletMutationByOperation.has(operationId))walletMutationByOperation.set(operationId,walletMutation);
 }
 for(const walletMutation of walletMutationByOperation.values()){
  const operation=String(walletMutation.action||"");
  const walletDelta=round2(walletMutation.walletDelta);
  const operationId=String(walletMutation.operationId||"");
  if(!["apply","reverse","compensate"].includes(operation)||Math.abs(walletDelta)<0.005)continue;
  // Successful invoice allocations already appear in the invoice event history.
  // Keep only wallet movements that have no matching invoice-side event, such
  // as a failed allocation that was safely compensated before the invoice write.
  if(!walletMutation.creditNoteId&&invoiceWalletOperationIds.has(operationId))continue;

  const creditNote=walletMutation.creditNoteId
   ?creditNoteById.get(String(walletMutation.creditNoteId))
   :null;
  const invoice=walletMutation.invoiceId?orderById.get(String(walletMutation.invoiceId)):null;
  const isCreditNote=Boolean(walletMutation.creditNoteId);
  const isCompensation=operation==="compensate";
  const reasonText=String(walletMutation.reason||"");
  const referenceMarker=reasonText.lastIndexOf("Credit Note ");
  const referenceFromReason=referenceMarker>=0
   ?reasonText.slice(referenceMarker+12).split(/[ ·]/)[0]
   :"";
  const reference=isCreditNote
   ?String(creditNote?.creditNoteNumber||walletMutation.creditNoteNumber||referenceFromReason||"Credit Note")
   :String(invoice?.orderNumber||"Invoice");
  const title=isCreditNote
   ?isCompensation
    ?"Credit Note wallet movement restored"
    :walletDelta>0
     ?"Credit Note customer credit added"
     :"Credit Note customer credit reduced"
   :isCompensation
    ?"Customer wallet movement restored"
    :walletDelta>0
     ?"Customer wallet balance increased"
     :"Customer wallet balance reduced";
  const type=isCreditNote
   ?isCompensation
    ?"credit_note_wallet_compensated"
    :walletDelta>0
     ?"credit_note_wallet_added"
     :"credit_note_wallet_reduced"
   :isCompensation
    ?"customer_wallet_mutation_compensated"
    :walletDelta>0
     ?"customer_wallet_mutation_added"
     :"customer_wallet_mutation_reduced";
  add({
   id:"customer-wallet-"+String(walletMutation.operationId||walletMutation._id||entries.length),
   source:"customer_wallet",
   sourceId:walletMutation.invoiceId||walletMutation.creditNoteId,
   type,
   category:"finance",
   title,
   description:[reference,walletMutation.reason,isCompensation?"Restores a prior wallet movement":""].filter(Boolean).join(" · "),
   occurredAt:walletMutation.effectiveAt,
   reference,
   amount:Math.abs(walletDelta),
   status:walletMutation.status||operation,
   relatedOrderId:walletMutation.invoiceId,
   relatedCreditNoteId:walletMutation.creditNoteId,
   linkedInvoice:invoice?{
    _id:invoice._id,
    orderNumber:invoice.orderNumber,
    status:invoice.status,
    paymentStatus:invoice.paymentStatus,
    dueAmount:invoice.dueAmount,
    date:invoice.orderDate||invoice.createdAt,
    paymentTerms:invoice.paymentTerms||"30"
   }:null
  });
 }
 const quotationEventTypes={
  Draft:"quotation_created",
  Sent:"quotation_sent",
  Viewed:"quotation_viewed",
  Accepted:"quotation_accepted",
  Rejected:"quotation_rejected",
  Expired:"quotation_expired",
  Cancelled:"quotation_cancelled",
  Converted:"quotation_converted"
 };
 const quotationEventTitles={
  Draft:"Quotation created",
  Sent:"Quotation sent",
  Viewed:"Customer viewed quotation",
  Accepted:"Quotation accepted",
  Rejected:"Quotation declined",
  Expired:"Quotation expired",
  Cancelled:"Quotation cancelled",
  Converted:"Quotation converted to invoice"
 };
 for(const quotation of quotations){
  const reference=String(quotation.quoteNumber||"Quotation");
  const subject=String(quotation.subject||"").trim();
  const history=Array.isArray(quotation.statusHistory)?quotation.statusHistory:[];
  const addQuotationStatus=(item,index)=>{
   const status=String(item?.status||quotation.status||"Draft");
   const eventType=quotationEventTypes[status]||"quotation_activity";
   const isCreated=status==="Draft";
   const title=isCreated&&Number(quotation.revisionNumber||0)>0
    ?"Quotation revision created"
    :(quotationEventTitles[status]||"Quotation updated");
   const convertedOrder=quotation.convertedOrderId
    ?orderById.get(String(quotation.convertedOrderId))
    :null;
   add({
    id:"quotation-history-"+String(quotation._id)+"-"+index,
    source:"quotation",
    sourceId:quotation._id,
    type:isCreated&&Number(quotation.revisionNumber||0)>0?"quotation_revised":eventType,
    category:"billing",
    title,
    description:[subject,item?.note].filter(Boolean).join(" · "),
    occurredAt:item?.timestamp||quotation.createdAt||quotation.quoteDate,
    reference,
    amount:quotation.grandTotal,
    status,
    relatedOrderId:status==="Converted"?quotation.convertedOrderId:null,
    linkedInvoice:status==="Converted"&&convertedOrder?{
     _id:convertedOrder._id,
     orderNumber:convertedOrder.orderNumber,
     status:convertedOrder.status,
     paymentStatus:convertedOrder.paymentStatus,
     dueAmount:convertedOrder.dueAmount,
     date:convertedOrder.orderDate||convertedOrder.createdAt,
     paymentTerms:convertedOrder.paymentTerms||"30"
    }:null
   });
  };
  if(history.length){
   history.forEach(addQuotationStatus);
  }else{
   addQuotationStatus({
    status:quotation.status||"Draft",
    timestamp:quotation.updatedAt||quotation.createdAt||quotation.quoteDate,
    note:subject
   },0);
  }

  (Array.isArray(quotation.sharingHistory)?quotation.sharingHistory:[]).forEach((item,index)=>{
   const method=String(item?.method||"").trim();
   const result=String(item?.result||"recorded").trim();
   if(method!=="Link"&&!(method==="Email"&&result==="failed"))return;
   const linkCreated=method==="Link";
   add({
    id:"quotation-sharing-"+String(quotation._id)+"-"+index,
    source:"quotation",
    sourceId:quotation._id,
    type:linkCreated?"quotation_link_created":"quotation_email_failed",
    category:"billing",
    title:linkCreated?"Secure quotation link created":"Quotation email failed",
    description:[reference,item?.note].filter(Boolean).join(" · "),
    occurredAt:item?.recordedAt||quotation.updatedAt||quotation.createdAt,
    reference,
    amount:quotation.grandTotal,
    status:result
   });
  });
 }
 for(const expense of expenses)add({
  id:"expense-"+String(expense._id),source:"expense",sourceId:expense._id,
  type:"expense_linked",category:"finance",title:"Expense linked to customer",
  description:[expense.title||expense.category,expense.description].filter(Boolean).join(" · "),
  occurredAt:expense.date||expense.createdAt,reference:expense.orderId?"Linked invoice":"Expense",amount:expense.amount
 });
 for(const event of calendarEvents){
  if(event.relatedActivityId)continue;
  add({
  id:"calendar-event-"+String(event._id),source:"calendar",sourceId:event._id,
  type:"calendar_event",category:"interaction",title:event.title||"Calendar event",
  description:"Scheduled customer event"+(event.end?" · Until "+new Date(event.end).toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"}):""),
  occurredAt:event.start||event.createdAt,reference:"Calendar event"
 });
 }
 (Array.isArray(client?.creditBalanceHistory)?client.creditBalanceHistory:[]).forEach((item,index)=>{
  const amount=round2(item.amount);
  add({
   id:"client-credit-"+String(clientId)+"-"+index,source:"client_credit",sourceId:clientId,
   type:"credit_adjustment",category:"finance",
   title:amount>=0?"Customer credit added":"Customer credit reduced",
   description:item.reason||"Manual credit balance adjustment",occurredAt:item.effectiveAt,
   amount:Math.abs(amount),status:"Balance after: ₹"+round2(item.balanceAfter).toLocaleString("en-IN")
  });
 });
 entries.sort((a,b)=>{
  const timeDifference=new Date(b.occurredAt)-new Date(a.occurredAt);
  return timeDifference||compareText(String(b.id),String(a.id));
 });
 const state=cursorState||decodeClientActivityCursor(null);
 const asOf=validDate(state.asOf)||new Date();
 const beforeAt=validDate(state.beforeAt);
 const beforeId=String(state.beforeId||"");
 const categoryFilter=String(state.categoryFilter||"all");
 const activityMode=String(state.activityMode||"timeline");
 const pageEntries=entries.filter(entry=>{
  const occurredAt=new Date(entry.occurredAt);
  if(occurredAt>asOf)return false;
  if(activityMode==="activities"&&(entry.type==="note"||!["interaction","follow_up"].includes(entry.category)))return false;
  if(categoryFilter!=="all"&&entry.category!==categoryFilter)return false;
  if(!beforeAt)return true;
  if(occurredAt<beforeAt)return true;
  if(occurredAt>beforeAt)return false;
  return compareText(String(entry.id),beforeId)<0;
 });
 const safeLimit=includeAll?pageEntries.length:Math.min(5000,Math.max(1,Number(limit)||100));
 const activities=includeAll?pageEntries:pageEntries.slice(0,safeLimit);
 const sourceWindow=Math.min(ACTIVITY_SOURCE_WINDOW_MAX,Math.max(1,Number(state.sourceWindow)||ACTIVITY_SOURCE_WINDOW_START));
 const historyWindowLimited=Boolean(sourceTruncated&&pageEntries.length<=safeLimit);
 const hasMore=pageEntries.length>safeLimit;
 const lastActivity=activities[activities.length-1];
 const nextCursor=hasMore?encodeClientActivityCursor({
  asOf,
  beforeAt:lastActivity?.occurredAt||beforeAt,
  beforeId:lastActivity?.id||beforeId,
  sourceWindow,
  categoryFilter,activityMode
 }):null;
 const expandCursor=historyWindowLimited&&sourceWindow<ACTIVITY_SOURCE_WINDOW_MAX
  ?encodeClientActivityCursor({
   asOf,beforeAt:null,beforeId:"",
   sourceWindow:Math.min(ACTIVITY_SOURCE_WINDOW_MAX,sourceWindow+ACTIVITY_SOURCE_WINDOW_STEP),
   categoryFilter,activityMode
  }):null;
 return {
  activities,total:pageEntries.length,hasMore:Boolean(nextCursor),nextCursor,
  historyWindowLimited,expandCursor,
  historyWindowLimitReached:Boolean(historyWindowLimited&&!expandCursor)
 };
}
module.exports={
 buildClientActivityTimeline,
 encodeClientActivityCursor,
 decodeClientActivityCursor,
 ACTIVITY_SOURCE_WINDOW_START,
 ACTIVITY_SOURCE_WINDOW_STEP,
 ACTIVITY_SOURCE_WINDOW_MAX
};
