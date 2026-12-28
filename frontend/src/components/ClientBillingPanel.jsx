import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import {createRequestVersionTracker} from "../utils/requestVersion";
import {createInFlightRequestGate} from "../utils/inFlightRequestGate";
import axios from "axios";
import {useNavigate} from "react-router-dom";
import "./ClientBillingPanel.css";
import {filterClientBillingTransactions,getClientBillingFilterCounts,getClientBillingSummary,getClientInvoiceDueStatus,buildClientCollectionReminder,getClientCollectionReminderMinAt,getDefaultClientCollectionReminderAt} from "../utils/clientBilling";

const FILTERS=[{key:"all",label:"All"},{key:"Invoice",label:"Invoices"},{key:"overdue",label:"Overdue"},{key:"Payment",label:"Payments"},{key:"Credit Note",label:"Credit notes"}];
const money=value=>"₹"+Number(value||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
const formatDate=value=>{
 const date=value?new Date(value):null;
 return date&&!Number.isNaN(date.getTime())?date.toLocaleDateString("en-IN",{dateStyle:"medium"}):"Date not available";
};
const formatDateTime=value=>{
 const date=value?new Date(value):null;
 return date&&!Number.isNaN(date.getTime())
  ?date.toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"})
  :"time not set";
};

export default function ClientBillingPanel({clientId,apiBase,client=null,onClientRefresh=null}){
 const navigate=useNavigate();
 const [transactions,setTransactions]=useState([]);
 const [filter,setFilter]=useState("all");
 const [search,setSearch]=useState("");
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [receiptError,setReceiptError]=useState("");
 const [receiptLoadingIds,setReceiptLoadingIds]=useState([]);
 const [collectionReminderInvoiceId,setCollectionReminderInvoiceId]=useState("");
 const [collectionReminderDueAt,setCollectionReminderDueAt]=useState("");
 const [collectionReminderSaving,setCollectionReminderSaving]=useState(false);
 const [collectionReminderError,setCollectionReminderError]=useState("");
 const [collectionReminderSuccess,setCollectionReminderSuccess]=useState("");
 const collectionReminderRequestsRef=useRef(null);
 if(!collectionReminderRequestsRef.current)collectionReminderRequestsRef.current=createInFlightRequestGate();
 const receiptRequestsRef=useRef(null);
 if(!receiptRequestsRef.current)receiptRequestsRef.current=createInFlightRequestGate();
 const requestTrackerRef=useRef(null);
 const mountedRef=useRef(false);
 if(!requestTrackerRef.current)requestTrackerRef.current=createRequestVersionTracker();
 const load=useCallback(async()=>{
  if(!clientId||!mountedRef.current)return;
  const requestId=requestTrackerRef.current.next();
  setLoading(true);setError("");setReceiptError("");
  try{
   const response=await axios.get(apiBase+"/api/clients/"+encodeURIComponent(clientId)+"/transactions",{
    headers:{"x-auth-token":localStorage.getItem("token")||""}
   });
   if(!requestTrackerRef.current.isCurrent(requestId))return;
   setTransactions(Array.isArray(response.data)?response.data:[]);
   if(typeof onClientRefresh==="function"){
    Promise.resolve(onClientRefresh(clientId)).catch(refreshError=>{
     console.warn("Customer profile refresh after billing history load failed:",refreshError);
    });
   }
  }catch(loadError){
   if(requestTrackerRef.current.isCurrent(requestId)){
    setError(loadError.response?.data?.message||"Billing history could not be loaded. Please try again.");
   }
  }finally{
   if(requestTrackerRef.current.isCurrent(requestId))setLoading(false);
  }
 },[apiBase,clientId,onClientRefresh]);
 useEffect(()=>{
  mountedRef.current=true;
  load();
  return ()=>{
   mountedRef.current=false;
   requestTrackerRef.current?.invalidate();
  };
 },[load]);

 const visible=useMemo(()=>filterClientBillingTransactions(transactions,{filter,search}),[filter,search,transactions]);
 const filterCounts=useMemo(()=>getClientBillingFilterCounts(transactions),[transactions]);
 const summary=useMemo(()=>getClientBillingSummary(transactions,client),[transactions,client]);
 const openRecord=item=>{
  if(item.type==="Credit Note"&&item.creditNoteId)navigate("/credit-notes?openCreditNote="+encodeURIComponent(item.creditNoteId));
  else if(item.orderId)navigate("/orders?openInvoice="+encodeURIComponent(item.orderId));
 };

 const toggleCollectionReminder=item=>{
  const invoiceId=String(item.orderId||"");
  if(collectionReminderInvoiceId===invoiceId){
   setCollectionReminderInvoiceId("");
   setCollectionReminderError("");
   return;
  }
  setCollectionReminderInvoiceId(invoiceId);
  setCollectionReminderDueAt(getDefaultClientCollectionReminderAt());
  setCollectionReminderError("");
  setCollectionReminderSuccess("");
 };

 const createCollectionReminder=async(event,item)=>{
  event.preventDefault();
  const reminder=buildClientCollectionReminder(item,collectionReminderDueAt);
  if(!reminder){
   setCollectionReminderError("Choose a future date and time for this unpaid invoice.");
   return;
  }
  const invoiceId=String(item.orderId);
  if(!collectionReminderRequestsRef.current.begin(invoiceId))return;
  setCollectionReminderSaving(true);
  setCollectionReminderError("");
  try{
   const response=await axios.post(
    apiBase+"/api/clients/"+encodeURIComponent(clientId)+"/activities",
    reminder,
    {headers:{"x-auth-token":localStorage.getItem("token")||""}}
   );
   if(mountedRef.current){
    const activeReminder=response.data?.status==="open"
     ?{_id:response.data._id,dueAt:response.data.dueAt}
     :null;
    setTransactions(current=>current.map(record=>
     record.type==="Invoice"&&String(record.orderId)===invoiceId
      ?{...record,collectionReminder:activeReminder}
      :record
    ));
    setCollectionReminderInvoiceId("");
    setCollectionReminderDueAt("");
    let successMessage="The invoice was settled or cancelled while saving. Its reminder was completed automatically.";
    if(activeReminder){
     successMessage=response.data?.alreadyExists
      ?"A collection reminder for "+(item.orderNumber||"this invoice")+" is already in Follow-ups."
      :"A collection reminder for "+(item.orderNumber||"this invoice")+" was added to Follow-ups.";
    }
    setCollectionReminderSuccess(successMessage);
   }
   // Refresh the parent customer profile even if the Billing tab was closed
   // while the reminder request was in flight. The parent verifies the ID
   // before applying the response, so a different open customer is untouched.
   if(typeof onClientRefresh==="function"){
    try{
     await onClientRefresh(clientId);
    }catch(refreshError){
     console.warn("Customer profile refresh after collection reminder failed:",refreshError);
    }
   }
  }catch(reminderError){
   if(mountedRef.current)setCollectionReminderError(reminderError.response?.data?.message||"The collection reminder could not be saved. Please try again.");
  }finally{
   collectionReminderRequestsRef.current.complete(invoiceId);
   if(mountedRef.current)setCollectionReminderSaving(false);
  }
 };

 const printReceipt=async item=>{
  if(item.type!=="Payment"||!item.orderId||!item.paymentId)return;
  const receiptKey=String(item.orderId)+":"+String(item.paymentId);
  if(!receiptRequestsRef.current.begin(receiptKey))return;
  setReceiptError("");
  // Open the window from the click itself so the browser does not block it
  // while the authenticated receipt request is in progress.
  let printWindow=null;
  try{
   printWindow=window.open("","_blank");
  }catch(openError){
   // A browser privacy policy can throw instead of returning null.
   console.warn("Payment receipt pop-up could not be opened:",openError);
  }
  if(!printWindow){
   receiptRequestsRef.current.complete(receiptKey);
   setReceiptLoadingIds(receiptRequestsRef.current.snapshot());
   setReceiptError("Allow pop-ups to open this payment receipt, then try again.");
   return;
  }
  setReceiptLoadingIds(receiptRequestsRef.current.snapshot());
  try{
   printWindow.document.open();
   printWindow.document.write("<p style='font-family:Arial,sans-serif;padding:24px'>Preparing payment receipt...</p>");
   printWindow.document.close();
   const response=await axios.get(
    apiBase+"/api/order/"+encodeURIComponent(item.orderId)+"/payments/"+encodeURIComponent(item.paymentId)+"/invoice",
    {
     headers:{"x-auth-token":localStorage.getItem("token")||""},
     responseType:"text"
    }
   );
   printWindow.document.open();
   printWindow.document.write(response.data);
   printWindow.document.close();
   printWindow.focus();
  }catch(receiptLoadError){
   try{printWindow.close();}catch(closeError){
    console.warn("Payment receipt window could not be closed:",closeError);
   }
   if(mountedRef.current)setReceiptError(receiptLoadError.response?.data?.message||"The payment receipt could not be opened. Please try again.");
  }finally{
   receiptRequestsRef.current.complete(receiptKey);
   if(mountedRef.current)setReceiptLoadingIds(receiptRequestsRef.current.snapshot());
  }
 };

 return (
  <section className="client-billing-panel" aria-label="Customer billing history">
   <header className="client-billing-heading">
    <div><h3>Bills & payments</h3><p>Invoices, money received and credit notes linked to this customer.</p></div>
    <button type="button" className="btn btn-light border" onClick={load} disabled={loading}><i className="bi bi-arrow-clockwise me-1"></i>Refresh</button>
   </header>
   <div className="client-billing-summary" aria-label="Customer billing totals">
    <div><span>Active invoices</span><strong>{summary.invoiceCount.toLocaleString("en-IN")}</strong><small>{summary.outstandingInvoiceCount.toLocaleString("en-IN")} with a balance</small></div>
    <div><span>Payments received</span><strong>{money(summary.received)}</strong><small>{summary.paymentCount.toLocaleString("en-IN")} payment entries</small></div>
    <div><span>Outstanding balance</span><strong>{money(summary.outstanding)}</strong><small>{money(summary.overdueAmount)} overdue across {summary.overdueInvoiceCount.toLocaleString("en-IN")} invoices</small></div>
    <div><span>Available customer credit</span><strong>{money(summary.availableCredit)}</strong><small>{summary.activeCreditNoteCount.toLocaleString("en-IN")} active credit notes</small></div>
   </div>
   {error&&transactions.length>0&&<div className="alert alert-warning py-2 mx-3 mt-3 mb-0" role="alert">Could not refresh billing history. Showing the previously loaded records. {error}</div>}
   {receiptError&&<div className="alert alert-warning py-2 mx-3 mt-3 mb-0" role="alert">{receiptError}</div>}
   {collectionReminderSuccess&&<div className="alert alert-success py-2 mx-3 mt-3 mb-0 d-flex align-items-center justify-content-between gap-2" role="status">
    <span>{collectionReminderSuccess} No message has been sent to the customer.</span>
    <button type="button" className="btn btn-sm btn-light border flex-shrink-0" onClick={()=>navigate("/follow-ups")}>View follow-ups</button>
   </div>}
   <div className="client-billing-toolbar">
    <div className="client-billing-filters" role="group" aria-label="Filter billing history">
     {FILTERS.map(item=><button type="button" key={item.key} className={filter===item.key?"is-active":""} aria-pressed={filter===item.key} onClick={()=>setFilter(item.key)}><span>{item.label}</span><span className="client-billing-filter-count">{filterCounts[item.key]}</span></button>)}
    </div>
    <span>{visible.length} result{visible.length===1?"":"s"}</span>
   </div>
   <div className="client-billing-search-row">
    <label className="client-billing-search" htmlFor="client-billing-search">
     <i className="bi bi-search" aria-hidden="true"></i>
     <input id="client-billing-search" type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Search invoice, payment reference or credit note" autoComplete="off"/>
     {search&&<button type="button" aria-label="Clear billing search" onClick={()=>setSearch("")}><i className="bi bi-x-lg" aria-hidden="true"></i></button>}
    </label>
   </div>
   {loading&&!transactions.length?<div className="client-billing-state"><span className="spinner-border spinner-border-sm me-2"></span>Loading billing history...</div>
    :error&&!transactions.length?<div className="client-billing-empty client-billing-error-state" role="alert">
      <span><i className="bi bi-exclamation-triangle" aria-hidden="true"></i></span>
      <strong>Billing history could not be loaded</strong>
      <p>{error} Check your connection and try again.</p>
      <button type="button" className="btn btn-sm btn-primary mt-2" onClick={load} disabled={loading}>
       <i className="bi bi-arrow-clockwise me-1" aria-hidden="true"></i>Try again
      </button>
     </div>
    :!visible.length?<div className="client-billing-empty">
      <span><i className={transactions.length?"bi bi-search":"bi bi-receipt"}></i></span>
      <strong>{transactions.length?"No matching billing records":"No billing records yet"}</strong>
      <p>{transactions.length?"Try another search or clear the selected filter.":"Invoices, payments and credit notes for this customer will appear here."}</p>
      {(search||filter!=="all")&&<button type="button" className="btn btn-sm btn-outline-secondary mt-2" onClick={()=>{setSearch("");setFilter("all");}}>Clear search and filters</button>}
     </div>
    :<div className="client-billing-list">
      {visible.map((item,index)=>{
       const reference=item.type==="Invoice"?item.orderNumber:item.type==="Credit Note"?item.creditNoteNumber:(item.orderNumber||"Payment");
       const date=item.date||item.paymentDate||item.creditNoteDate;
       const detail=item.type==="Invoice"
        ?"Paid "+money(item.paid)+" · Balance "+money(item.due)
        :item.type==="Payment"
         ?[item.method,item.reference].filter(Boolean).join(" · ")||"Payment received"
         :[item.status,item.orderNumber].filter(Boolean).join(" · ")||"Credit note";
       const dueStatus=getClientInvoiceDueStatus(item);
       const dueDateLabel=item.type==="Invoice"&&Number(item.due||0)>0&&dueStatus.dueDate
        ?"Due "+formatDate(dueStatus.dueDate)
        :"";
       const amount=Number(item.amount||0);
       const canOpen=Boolean(item.orderId||item.creditNoteId);
       const receiptKey=String(item.orderId||"")+":"+String(item.paymentId||"");
       return (
        <article className="client-billing-row" key={String(item.type)+"-"+String(item.paymentId||item.creditNoteId||item.orderId||index)+"-"+index}>
         <span className={"client-billing-icon "+(item.type==="Payment"?"is-payment":item.type==="Credit Note"?"is-credit":"")}><i className={"bi "+(item.type==="Payment"?"bi-cash-coin":item.type==="Credit Note"?"bi-file-earmark-minus":"bi-receipt")}></i></span>
         <div className="client-billing-copy">
          <div className="client-billing-meta"><span>{item.type}</span><time>{formatDate(date)}</time>{dueStatus.isOverdue&&<span className="client-billing-overdue">{dueStatus.daysOverdue}d overdue</span>}</div>
          <strong>{reference||item.type}</strong><small>{detail}</small>
          {dueDateLabel&&<small className="client-billing-due-date">{dueDateLabel}</small>}
          {item.collectionReminder&&<small className="client-billing-reminder-status"><i className="bi bi-bell-fill" aria-hidden="true"></i>Reminder set for {formatDateTime(item.collectionReminder.dueAt)}</small>}
         </div>
         <div className="client-billing-amount">
          <strong>{money(amount)}</strong>
          <div className="client-billing-actions">
           {canOpen&&<button type="button" onClick={()=>openRecord(item)}>Open <i className="bi bi-arrow-up-right"></i></button>}
           {item.type==="Invoice"&&item.orderStatus!=="Cancelled"&&Number(item.due||0)>0&&item.orderId&&(
            item.collectionReminder
             ?<button type="button" onClick={()=>navigate("/follow-ups")} title={"Scheduled for "+formatDateTime(item.collectionReminder.dueAt)}>
               <i className="bi bi-bell-fill" aria-hidden="true"></i>View follow-ups
              </button>
             :<button type="button" onClick={()=>toggleCollectionReminder(item)} disabled={collectionReminderSaving}>
               <i className="bi bi-bell" aria-hidden="true"></i>{collectionReminderInvoiceId===String(item.orderId)?"Close":"Add reminder"}
              </button>
           )}
           {item.type==="Payment"&&item.orderId&&item.paymentId&&(
            <button type="button" onClick={()=>printReceipt(item)} disabled={receiptLoadingIds.includes(receiptKey)} aria-label={"Print receipt for "+(item.orderNumber||"payment")}>
             {receiptLoadingIds.includes(receiptKey)
              ?<><span className="spinner-border spinner-border-sm" aria-hidden="true"></span>Opening</>
              :<><i className="bi bi-printer" aria-hidden="true"></i>Receipt</>}
            </button>
           )}
          </div>
         </div>
         {item.type==="Invoice"&&item.orderStatus!=="Cancelled"&&Number(item.due||0)>0&&collectionReminderInvoiceId===String(item.orderId)&&(
          <form className="client-billing-reminder-form" onSubmit={event=>createCollectionReminder(event,item)}>
           <div className="client-billing-reminder-field">
            <label htmlFor={"client-billing-reminder-"+String(item.orderId)}>Remind me on</label>
            <input id={"client-billing-reminder-"+String(item.orderId)} type="datetime-local" className="form-control" value={collectionReminderDueAt} onChange={event=>setCollectionReminderDueAt(event.target.value)} min={getClientCollectionReminderMinAt()} required disabled={collectionReminderSaving}/>
           </div>
           <div className="client-billing-reminder-actions">
            <button type="submit" className="btn btn-sm btn-primary" disabled={collectionReminderSaving||!collectionReminderDueAt}>
             {collectionReminderSaving?<><span className="spinner-border spinner-border-sm me-1" aria-hidden="true"></span>Saving</>:<><i className="bi bi-bell me-1" aria-hidden="true"></i>Save reminder</>}
            </button>
            <button type="button" className="btn btn-sm btn-light border" onClick={()=>{setCollectionReminderInvoiceId("");setCollectionReminderError("");}} disabled={collectionReminderSaving}>Cancel</button>
           </div>
           <p>This creates a task in your Follow-ups list. It does not send an SMS, email or WhatsApp message.</p>
           {collectionReminderError&&<div className="alert alert-warning py-2 mb-0" role="alert">{collectionReminderError}</div>}
          </form>
         )}
        </article>
       );
      })}
     </div>}
  </section>
 );
}
