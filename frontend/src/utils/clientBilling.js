const safeAmount=value=>{
 const amount=Number(value);
 return Number.isFinite(amount)?Math.max(0,amount):0;
};

export function getClientBillingSummary(transactions=[],client={}){
 const entries=Array.isArray(transactions)?transactions:[];
 const invoices=entries.filter(item=>item?.type==="Invoice"&&item.orderStatus!=="Cancelled");
 const payments=entries.filter(item=>item?.type==="Payment");
 const outstandingInvoices=invoices.filter(item=>safeAmount(item.due)>0);
 const received=payments.reduce((sum,item)=>sum+safeAmount(item.amount),0);
 const outstanding=outstandingInvoices.reduce((sum,item)=>sum+safeAmount(item.due),0);
 return {
  invoiceCount:invoices.length,
  paymentCount:payments.length,
  received,
  outstanding,
  outstandingInvoiceCount:outstandingInvoices.length,
  availableCredit:safeAmount(client?.creditBalance),
  activeCreditNoteCount:entries.filter(item=>item?.type==="Credit Note"&&item.status!=="Cancelled").length
 };
}

export function getClientBillingFilterCounts(transactions=[]){
 const entries=Array.isArray(transactions)?transactions:[];
 return {
  all:entries.length,
  Invoice:entries.filter(item=>item?.type==="Invoice").length,
  Payment:entries.filter(item=>item?.type==="Payment").length,
  "Credit Note":entries.filter(item=>item?.type==="Credit Note").length
 };
}

export function filterClientBillingTransactions(transactions=[],{filter="all",search=""}={}){
 const entries=Array.isArray(transactions)?transactions:[];
 const query=String(search||"").trim().toLocaleLowerCase("en-IN");
 return entries.filter(item=>{
  if(filter!=="all"&&item?.type!==filter)return false;
  if(!query)return true;
  const date=item?.date||item?.paymentDate||item?.creditNoteDate;
  const searchable=[
   item?.type,item?.orderNumber,item?.creditNoteNumber,item?.method,item?.reference,
   item?.status,item?.settlementStatus,date
  ].filter(value=>value!==undefined&&value!==null).join(" ").toLocaleLowerCase("en-IN");
  return searchable.includes(query);
 });
}
