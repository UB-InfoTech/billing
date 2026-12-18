const safeAmount=value=>{
 const amount=Number(value);
 return Number.isFinite(amount)?Math.max(0,amount):0;
};

const validDate=value=>{
 if(!value)return null;
 if(typeof value==="string"){
  const dateOnly=value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(dateOnly){
   const date=new Date(Number(dateOnly[1]),Number(dateOnly[2])-1,Number(dateOnly[3]));
   return date.getFullYear()===Number(dateOnly[1])
    &&date.getMonth()===Number(dateOnly[2])-1
    &&date.getDate()===Number(dateOnly[3])
      ?date
      :null;
  }
 }
 const date=new Date(value);
 return Number.isNaN(date.getTime())?null:date;
};

const localDayNumber=date=>Date.UTC(date.getFullYear(),date.getMonth(),date.getDate());

const toLocalDateTimeInput=value=>{
 const date=validDate(value);
 if(!date)return "";
 const local=new Date(date.getTime()-date.getTimezoneOffset()*60000);
 return local.toISOString().slice(0,16);
};

export function getClientCollectionReminderMinAt(now=new Date()){
 const date=validDate(now);
 if(!date)return "";
 date.setSeconds(0,0);
 date.setMinutes(date.getMinutes()+1);
 return toLocalDateTimeInput(date);
}

export function getDefaultClientCollectionReminderAt(now=new Date()){
 const date=validDate(now);
 if(!date)return "";
 date.setDate(date.getDate()+1);
 date.setHours(10,0,0,0);
 return toLocalDateTimeInput(date);
}

export function buildClientCollectionReminder(item,dueAt,now=new Date()){
 if(item?.type!=="Invoice"||item.orderStatus==="Cancelled"||safeAmount(item.due)<=0||!item.orderId)return null;
 const dueDate=validDate(dueAt);
 const currentDate=validDate(now);
 if(!dueDate||!currentDate||dueDate<=currentDate)return null;
 const invoiceNumber=String(item.orderNumber||"").trim();
 const reference=invoiceNumber?"invoice "+invoiceNumber:"this invoice";
 const amount=safeAmount(item.due).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
 return {
  type:"follow_up",
  automationKey:"invoice_collection_reminder",
  relatedOrderId:String(item.orderId),
  subject:("Collect payment for "+reference).slice(0,160),
  description:"Outstanding balance: ₹"+amount+". Follow up with the customer about the pending payment for "+reference+".",
  dueAt:dueDate.toISOString()
 };
}

export function getInvoiceDueDate(item){
 const invoiceDate=validDate(item?.date||item?.orderDate||item?.createdAt);
 const rawTerms=String(item?.paymentTerms??"30");
 const days=rawTerms==="Advance"?0:Number(rawTerms);
 if(!invoiceDate||!Number.isInteger(days)||days<0||days>3650)return null;
 const dueDate=new Date(invoiceDate);
 dueDate.setHours(0,0,0,0);
 dueDate.setDate(dueDate.getDate()+days);
 return dueDate;
}

export function getInvoiceDueExportFields(order={},now=new Date()){
 const dueDate=getInvoiceDueDate(order);
 const currentDate=validDate(now);
 const isCancelled=order?.status==="Cancelled";
 const isPaid=!isCancelled&&safeAmount(order?.dueAmount)<=0;
 if(!dueDate||!currentDate){
  return {Due_Date:dueDate,Due_Days:null,Due_Status:isCancelled?"Cancelled":isPaid?"Paid":"Due date unavailable"};
 }
 const today=new Date(currentDate);
 today.setHours(0,0,0,0);
 const dayDifference=Math.floor((localDayNumber(dueDate)-localDayNumber(today))/86400000);
 const dueDays=isCancelled||isPaid?null:dayDifference;
 const dueStatus=isCancelled?"Cancelled":isPaid?"Paid":dayDifference<0?"Overdue":dayDifference===0?"Due today":"Not due";
 return {Due_Date:dueDate,Due_Days:dueDays,Due_Status:dueStatus};
}

export function getClientInvoiceDueStatus(item,now=new Date()){
 if(item?.type!=="Invoice"||item.orderStatus==="Cancelled"||safeAmount(item.due)<=0){
  return {dueDate:null,isOverdue:false,isDueToday:false,daysOverdue:0,daysUntilDue:0};
 }
 const dueDate=getInvoiceDueDate(item);
 const currentDate=validDate(now);
 if(!dueDate||!currentDate){
  return {dueDate:null,isOverdue:false,isDueToday:false,daysOverdue:0,daysUntilDue:0};
 }
 const today=new Date(currentDate);
 today.setHours(0,0,0,0);
 const dayDifference=Math.floor((localDayNumber(today)-localDayNumber(dueDate))/86400000);
 const daysOverdue=Math.max(0,dayDifference);
 const daysUntilDue=Math.max(0,-dayDifference);
 return {dueDate,isOverdue:daysOverdue>0,isDueToday:dayDifference===0,daysOverdue,daysUntilDue};
}

export function getClientBillingSummary(transactions=[],client={},now=new Date()){
 const entries=Array.isArray(transactions)?transactions:[];
 const invoices=entries.filter(item=>item?.type==="Invoice"&&item.orderStatus!=="Cancelled");
 const payments=entries.filter(item=>item?.type==="Payment");
 const outstandingInvoices=invoices.filter(item=>safeAmount(item.due)>0);
 const overdueInvoices=outstandingInvoices.filter(item=>getClientInvoiceDueStatus(item,now).isOverdue);
 const received=payments.reduce((sum,item)=>sum+safeAmount(item.amount),0);
 const outstanding=outstandingInvoices.reduce((sum,item)=>sum+safeAmount(item.due),0);
 const overdueAmount=overdueInvoices.reduce((sum,item)=>sum+safeAmount(item.due),0);
 return {
  invoiceCount:invoices.length,
  paymentCount:payments.length,
  received,
  outstanding,
  outstandingInvoiceCount:outstandingInvoices.length,
  overdueAmount,
  overdueInvoiceCount:overdueInvoices.length,
  availableCredit:safeAmount(client?.creditBalance),
  activeCreditNoteCount:entries.filter(item=>item?.type==="Credit Note"&&item.status!=="Cancelled").length
 };
}

export function getClientBillingFilterCounts(transactions=[],now=new Date()){
 const entries=Array.isArray(transactions)?transactions:[];
 return {
  all:entries.length,
  Invoice:entries.filter(item=>item?.type==="Invoice").length,
  Payment:entries.filter(item=>item?.type==="Payment").length,
  "Credit Note":entries.filter(item=>item?.type==="Credit Note").length,
  overdue:entries.filter(item=>getClientInvoiceDueStatus(item,now).isOverdue).length
 };
}

export function filterClientBillingTransactions(transactions=[],{filter="all",search="",now=new Date()}={}){
 const entries=Array.isArray(transactions)?transactions:[];
 const query=String(search||"").trim().toLocaleLowerCase("en-IN");
 const filtered=entries.filter(item=>{
  if(filter==="overdue"&&!getClientInvoiceDueStatus(item,now).isOverdue)return false;
  if(filter!=="all"&&filter!=="overdue"&&item?.type!==filter)return false;
  if(!query)return true;
  const date=item?.date||item?.paymentDate||item?.creditNoteDate;
  const searchable=[
   item?.type,item?.orderNumber,item?.creditNoteNumber,item?.method,item?.reference,
   item?.status,item?.settlementStatus,date
  ].filter(value=>value!==undefined&&value!==null).join(" ").toLocaleLowerCase("en-IN");
  return searchable.includes(query);
 });
 if(filter==="overdue"){
  return filtered.sort((left,right)=>
   getClientInvoiceDueStatus(left,now).dueDate-getClientInvoiceDueStatus(right,now).dueDate
  );
 }
 return filtered;
}
