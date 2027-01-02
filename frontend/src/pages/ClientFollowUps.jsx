import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import axios from "axios";
import {useNavigate} from "react-router-dom";
import BusinessPageHeader from "../components/BusinessPageHeader";
import {getFollowUpDueState} from "../utils/followUpDueState";
import {getClientInvoiceDueStatus} from "../utils/clientBilling";
import "./ClientFollowUps.css";

const API=(import.meta.env.VITE_API_URL||"http://localhost:5000").replace(/\/$/,"");
const auth=()=>({headers:{"x-auth-token":localStorage.getItem("token")||""}});
const EMPTY_SUMMARY={open:0,overdue:0,dueToday:0,upcoming:0,noDate:0,completed:0};
const AUTO_COMPLETION_LABELS={
 invoice_paid:"Invoice fully paid. This collection reminder was completed automatically.",
 invoice_cancelled:"Invoice cancelled. This collection reminder was completed automatically.",
 invoice_unavailable:"Invoice is no longer linked to this customer. This reminder was completed automatically."
};
const FILTERS=[
 {key:"my_day",label:"My day",status:"open",bucket:"my_day"},
 {key:"all",label:"All open",status:"open",bucket:"all"},
 {key:"overdue",label:"Overdue reminders",status:"open",bucket:"overdue"},
 {key:"today",label:"Due today",status:"open",bucket:"today"},
 {key:"upcoming",label:"Upcoming",status:"open",bucket:"upcoming"},
 {key:"no_date",label:"No due date",status:"open",bucket:"no_date"},
 {key:"completed",label:"Completed",status:"completed",bucket:"all"}
];
const todayRange=()=>{
 const start=new Date();start.setHours(0,0,0,0);
 const end=new Date(start);end.setDate(end.getDate()+1);
 return {todayStart:start.toISOString(),tomorrowStart:end.toISOString()};
};
const dueState=getFollowUpDueState;
const formatDue=value=>{
 if(!value)return "No due date";
 const date=new Date(value);
 return Number.isNaN(date.getTime())?"Date not set":date.toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"});
};
const formatInvoiceDueDate=value=>{
 const date=value?new Date(value):null;
 return date&&!Number.isNaN(date.getTime())?date.toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"}):"";
};
const money=value=>"₹"+Number(value||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
const toDateTimeLocal=value=>{
 if(!value)return "";
 const date=new Date(value);
 if(Number.isNaN(date.getTime()))return "";
 return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
};
const contactNumbers=phone=>{
 const digits=String(phone||"").replace(/\D/g,"");
 if(digits.length<7||digits.length>15)return null;
 const normalized=digits.startsWith("0")?digits.slice(1):digits;
 const whatsapp=normalized.length===10?"91"+normalized:normalized;
 return {telephone:String(phone).trim().replace(/[^\d+]/g,""),whatsapp};
};

export default function ClientFollowUps(){
 const navigate=useNavigate();
 const [filter,setFilter]=useState("my_day");
 const [search,setSearch]=useState("");
 const [page,setPage]=useState(1);
 const [items,setItems]=useState([]);
 const [pagination,setPagination]=useState({page:1,pages:1,total:0,limit:20});
 const [summary,setSummary]=useState(EMPTY_SUMMARY);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState("");
 const [message,setMessage]=useState("");
 const [savingId,setSavingId]=useState("");
 const [composerOpen,setComposerOpen]=useState(false);
 const [editingItem,setEditingItem]=useState(null);
 const [clients,setClients]=useState([]);
 const [deals,setDeals]=useState([]);
 const [clientsLoading,setClientsLoading]=useState(false);
 const [relatedType,setRelatedType]=useState("customer");
 const [selectedClientId,setSelectedClientId]=useState("");
 const [selectedDealId,setSelectedDealId]=useState("");
 const [subject,setSubject]=useState("");
 const [description,setDescription]=useState("");
 const [dueAt,setDueAt]=useState("");
 const [saving,setSaving]=useState(false);
 const followUpsRequestRef=useRef(0);
 const selectedFilter=useMemo(()=>FILTERS.find(item=>item.key===filter)||FILTERS[0],[filter]);

 const load=useCallback(async()=>{
  const requestId=++followUpsRequestRef.current;
  setLoading(true);setError("");
  try{
   const response=await axios.get(API+"/api/clients/follow-ups",{
    ...auth(),
    params:{status:selectedFilter.status,bucket:selectedFilter.bucket,page,limit:20,search:search.trim(),...todayRange()}
   });
   if(requestId!==followUpsRequestRef.current)return;
   setItems(Array.isArray(response.data?.activities)?response.data.activities:[]);
   setPagination(response.data?.pagination||{page:1,pages:1,total:0,limit:20});
   setSummary(response.data?.summary||EMPTY_SUMMARY);
  }catch(loadError){
   if(requestId===followUpsRequestRef.current){
    setError(loadError.response?.data?.message||"Follow-ups could not be loaded. Please try again.");
   }
  }finally{
   if(requestId===followUpsRequestRef.current)setLoading(false);
  }
 },[selectedFilter,page,search]);

 useEffect(()=>{
  load();
  return()=>{followUpsRequestRef.current+=1;};
 },[load]);

 const openComposer=async()=>{
  setEditingItem(null);setComposerOpen(true);setMessage("");setError("");
  if((clients.length&&deals.length)||clientsLoading)return;
  setClientsLoading(true);
  try{
   const [clientResponse,dealResponse]=await Promise.all([
    axios.get(API+"/api/clients",auth()),
    axios.get(API+"/api/deals",{...auth(),params:{status:"open",limit:500}})
   ]);
   setClients(Array.isArray(clientResponse.data)?clientResponse.data.filter(client=>client.accountStatus!=="Inactive"):[]);
   setDeals(Array.isArray(dealResponse.data?.deals)?dealResponse.data.deals:[]);
  }catch(loadError){
   setError(loadError.response?.data?.message||"Customers and opportunities could not be loaded.");
  }finally{setClientsLoading(false);}
 };

 const resetComposer=()=>{
  setComposerOpen(false);setEditingItem(null);setSelectedClientId("");setSelectedDealId("");setRelatedType("customer");setSubject("");setDescription("");setDueAt("");
 };

 const openEdit=item=>{
  setEditingItem(item);
  setRelatedType(item.recordType==="deal"?"deal":"customer");
  setSubject(item.subject||"");
  setDescription(item.description||"");
  setDueAt(toDateTimeLocal(item.dueAt));
  setMessage("");setError("");setComposerOpen(true);
 };

 const saveFollowUp=async event=>{
  event.preventDefault();
  if(!subject.trim()){
   setError("Enter what needs to be done.");
   return;
  }
  if(!editingItem){
   const selectedId=relatedType==="deal"?selectedDealId:selectedClientId;
   if(!selectedId){
    setError("Choose a customer or opportunity.");
    return;
   }
  }
  setSaving(true);setError("");setMessage("");
  try{
   if(editingItem){
    const endpoint=editingItem.recordType==="deal"
     ?"/api/deals/"+editingItem.dealId+"/activities/"+editingItem._id
     :"/api/clients/"+editingItem.clientId+"/activities/"+editingItem._id;
    await axios.patch(API+endpoint,{
     subject:subject.trim(),description:description.trim(),
     dueAt:dueAt?new Date(dueAt).toISOString():null
    },auth());
    resetComposer();
    setMessage("Follow-up updated.");
    await load();
    return;
   }
   const endpoint=relatedType==="deal"?"/api/deals/"+selectedDealId+"/activities":"/api/clients/"+selectedClientId+"/activities";
   await axios.post(API+endpoint,{
    type:"follow_up",subject:subject.trim(),description:description.trim(),
    ...(dueAt?{dueAt:new Date(dueAt).toISOString()}: {})
   },auth());
   resetComposer();
   setFilter("all");setPage(1);setSearch("");
   setMessage("Follow-up saved.");
  }catch(saveError){
   setError(saveError.response?.data?.message||(editingItem?"The follow-up could not be updated.":"The follow-up could not be saved."));
  }finally{setSaving(false);}
 };

 const updateStatus=async(item,status)=>{
  setSavingId(String(item._id));setError("");
  try{
   const endpoint=item.recordType==="deal"
    ?"/api/deals/"+item.dealId+"/activities/"+item._id
    :"/api/clients/"+item.clientId+"/activities/"+item._id;
   await axios.patch(API+endpoint,{status},auth());
   await load();
  }catch(updateError){
   setError(updateError.response?.data?.message||"The follow-up could not be updated.");
  }finally{setSavingId("");}
 };

 const clearSearch=()=>{setSearch("");setPage(1);};
 const showingRange=pagination.total===0?"No follow-ups":"Showing "+((pagination.page-1)*pagination.limit+1)+"–"+Math.min(pagination.page*pagination.limit,pagination.total)+" of "+pagination.total;
 const filteredItems=items;
 const renderFollowUpItem=item=>{
  const state=dueState(item);
  const isDeal=item.recordType==="deal";
  const deal=item.deal||{};
  const customer=deal.client||item.client||{};
  const relatedName=isDeal?(deal.title||"Sales opportunity"):(customer.companyName||customer.name||"Customer");
  const relatedDetail=isDeal?(deal.contactName||customer.companyName||customer.name||"Prospect"):(customer.phone||"");
  const phone=contactNumbers(customer.phone||(isDeal?deal.contactPhone:"")||"");
  const linkedInvoiceDueStatus=item.linkedInvoice?getClientInvoiceDueStatus({
   type:"Invoice",
   date:item.linkedInvoice.date,
   paymentTerms:item.linkedInvoice.paymentTerms,
   due:item.linkedInvoice.dueAmount,
   orderStatus:item.linkedInvoice.status
  }):null;
  const linkedInvoiceDueDays=Number(linkedInvoiceDueStatus?.daysOverdue||0);
  const linkedInvoiceBalanceLabel=item.linkedInvoice?.status==="Cancelled"
   ?"Invoice cancelled"
   :Number(item.linkedInvoice?.dueAmount||0)<=0
    ?"Invoice fully paid"
    :linkedInvoiceDueStatus?.isOverdue
     ?"Overdue by "+linkedInvoiceDueDays+" "+(linkedInvoiceDueDays===1?"day":"days")+" · Balance "+money(item.linkedInvoice.dueAmount)+" · Due "+formatInvoiceDueDate(linkedInvoiceDueStatus.dueDate)
     :linkedInvoiceDueStatus?.isDueToday
      ?"Invoice due today · Balance "+money(item.linkedInvoice.dueAmount)
      :linkedInvoiceDueStatus?.dueDate
       ?"Balance "+money(item.linkedInvoice.dueAmount)+" · Due "+formatInvoiceDueDate(linkedInvoiceDueStatus.dueDate)
       :"Current balance "+money(item.linkedInvoice.dueAmount);
  const linkedInvoiceBalanceClass=item.linkedInvoice?.status==="Cancelled"
   ?"is-cancelled"
   :Number(item.linkedInvoice?.dueAmount||0)<=0
    ?"is-settled"
    :linkedInvoiceDueStatus?.isOverdue
     ?"is-overdue"
     :linkedInvoiceDueStatus?.isDueToday
      ?"is-due-today"
      :"is-open";
  return (
   <article className={"client-followup-row "+(state==="overdue"?"is-overdue":"")} key={item.recordType+":"+item._id}>
    <div className={"client-followup-marker "+state}><i className={item.type==="task"?"bi bi-check2-square":"bi bi-bell"}></i></div>
    <div className="client-followup-copy">
     <strong>{item.subject}</strong>
     <button type="button" className="client-followup-customer" onClick={()=>navigate(isDeal?"/deals?dealId="+item.dealId:"/clients?openClient="+item.clientId)}>
      <span>{isDeal?"Opportunity · ":"Customer · "}{relatedName}{relatedDetail?" · "+relatedDetail:""}</span><i className="bi bi-arrow-up-right"></i>
     </button>
     {item.description&&<p>{item.description}</p>}
     {item.linkedInvoice&&(
      <div className="client-followup-invoice-state">
       <span><i className="bi bi-receipt" aria-hidden="true"></i> {item.linkedInvoice.orderNumber||"Linked invoice"}</span>
       <strong className={linkedInvoiceBalanceClass} aria-label={(item.linkedInvoice.orderNumber||"Linked invoice")+", "+linkedInvoiceBalanceLabel}>
        {linkedInvoiceBalanceLabel}
       </strong>
      </div>
     )}
     {item.completionReason&&<small className="client-followup-resolution-note">{AUTO_COMPLETION_LABELS[item.completionReason]||"This reminder was completed automatically."}</small>}
     <div className="client-followup-row-meta">
      <span className={"client-followup-due "+state}><i className="bi bi-calendar3"></i>{state==="overdue"?"Reminder overdue · ":state==="today"?"Reminder due today · ":state==="completed"?"Completed · ":""}{formatDue(item.dueAt)}</span>
      <span>Added {item.createdAt?new Date(item.createdAt).toLocaleDateString("en-IN"):"—"}</span>
     </div>
    </div>
    <div className="client-followup-actions">
     {phone&&<a className="btn btn-sm btn-light border client-followup-contact" href={"tel:"+phone.telephone} aria-label={"Call "+relatedName} title="Call"><i className="bi bi-telephone"></i></a>}
     {phone&&<a className="btn btn-sm btn-light border client-followup-contact" href={"https://wa.me/"+phone.whatsapp} target="_blank" rel="noopener noreferrer" aria-label={"Message "+relatedName+" on WhatsApp"} title="WhatsApp"><i className="bi bi-whatsapp"></i></a>}
     {item.relatedOrderId&&<button type="button" className="btn btn-sm btn-light border" onClick={()=>navigate("/orders?openInvoice="+encodeURIComponent(item.relatedOrderId))}><i className="bi bi-receipt me-1" aria-hidden="true"></i>Open invoice</button>}
     <button type="button" className="btn btn-sm btn-light border" disabled={savingId===String(item._id)} onClick={()=>openEdit(item)}>Edit</button>
     {item.completionReason
      ?<span className="client-followup-auto-completed"><i className="bi bi-check-circle-fill" aria-hidden="true"></i>Auto-completed</span>
      :item.status==="completed"
       ?<button type="button" className="btn btn-sm btn-light border" disabled={savingId===String(item._id)} onClick={()=>updateStatus(item,"open")}>Reopen</button>
       :<button type="button" className="btn btn-sm btn-outline-success" disabled={savingId===String(item._id)} onClick={()=>updateStatus(item,"completed")}>{savingId===String(item._id)?"Saving...":"Mark done"}</button>}
    </div>
   </article>
  );
 };
 const myDayGroups=[
  {key:"overdue",label:"Overdue reminders",items:filteredItems.filter(item=>dueState(item)==="overdue")},
  {key:"today",label:"Due today",items:filteredItems.filter(item=>dueState(item)==="today")}
 ].filter(group=>group.items.length);

 return (
  <div className="container-fluid py-4 client-followups-page">
   <BusinessPageHeader
    eyebrow="DAILY WORK"
    title="Follow-ups"
    description="One place to see who needs a call, message or next step."
    className="mb-3"
   >
    <button type="button" className="btn btn-primary client-followup-add" onClick={openComposer}>
     <i className="bi bi-plus-lg"></i><span>Add follow-up</span>
    </button>
   </BusinessPageHeader>

   {message&&<div className="alert alert-success py-2" role="status">{message}</div>}
   {error&&!composerOpen&&<div className="alert alert-warning py-2 d-flex align-items-center justify-content-between gap-2" role="alert"><span>{error}</span><button type="button" className="btn btn-sm btn-light border" onClick={load}>Try again</button></div>}

   <section className="client-followup-day-summary" aria-label="Today's follow-up summary">
    <div className="client-followup-day-copy">
     <span className="client-followup-day-eyebrow">YOUR DAILY WORK · {new Date().toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"short"})}</span>
     <h2>Today's focus</h2>
     <p>Clear overdue reminders first, then work through the calls and tasks due today.</p>
    </div>
    <div className="client-followup-day-stats">
     <div className="is-overdue"><span>Overdue reminders</span><strong>{summary.overdue}</strong></div>
     <div><span>Due today</span><strong>{summary.dueToday}</strong></div>
    </div>
   </section>

   <section className="client-followup-workspace">
    <div className="client-followup-toolbar">
     <div className="client-followup-tabs" role="group" aria-label="Filter follow-ups">
      {FILTERS.map(item=>{
       const count=item.key==="my_day"?summary.overdue+summary.dueToday:item.key==="all"?summary.open:item.key==="overdue"?summary.overdue:item.key==="today"?summary.dueToday:item.key==="upcoming"?summary.upcoming:item.key==="no_date"?summary.noDate:summary.completed;
       return <button type="button" key={item.key} className={filter===item.key?"is-active":""} onClick={()=>{setFilter(item.key);setPage(1);}}>
        {item.label}<span className="client-followup-tab-count">{count}</span>
       </button>;
      })}
     </div>
     <label className="client-followup-search">
      <i className="bi bi-search"></i>
      <input type="search" aria-label="Search customers and reminders" placeholder="Search customer or reminder" value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}}/>
      {search&&<button type="button" aria-label="Clear search" onClick={clearSearch}><i className="bi bi-x-lg"></i></button>}
     </label>
    </div>

    {loading?<div className="client-followup-loading"><span className="spinner-border spinner-border-sm me-2"/>Loading reminders...</div>
     :!filteredItems.length?<div className="client-followup-empty">
       <span><i className="bi bi-check2-circle"></i></span>
       <strong>{filter==="my_day"||filter==="overdue"?"You're all caught up":filter==="completed"?"No completed reminders yet":"Nothing to do here"}</strong>
       <p>{filter==="my_day"?"There are no overdue or due-today reminders. Your day is clear.":filter==="overdue"?"There are no overdue customer or sales follow-ups.":filter==="completed"?"Completed reminders will appear here.":"Add a reminder when a customer needs a call, message or next step."}</p>
       {filter!=="completed"&&<button type="button" className="btn btn-primary" onClick={openComposer}><i className="bi bi-plus-lg me-1"></i>Add follow-up</button>}
      </div>
     :<div className="client-followup-list">
      {filter==="my_day"
       ?myDayGroups.map(group=><section className={"client-followup-group group-"+group.key} key={group.key}>
         <h2><span>{group.label}</span><b>{group.items.length}</b></h2>
         {group.items.map(renderFollowUpItem)}
        </section>)
       :filteredItems.map(renderFollowUpItem)}
     </div>}

    {!loading&&pagination.pages>1&&<div className="client-followup-pagination">
     <span>{showingRange}</span>
     <div>
      <button type="button" className="btn btn-sm btn-light border" disabled={pagination.page<=1} onClick={()=>setPage(value=>Math.max(1,value-1))}>Previous</button>
      <span>{pagination.page} / {pagination.pages}</span>
      <button type="button" className="btn btn-sm btn-light border" disabled={pagination.page>=pagination.pages} onClick={()=>setPage(value=>Math.min(pagination.pages,value+1))}>Next</button>
     </div>
    </div>}
   </section>

   {composerOpen&&(
    <div className="modal show d-block client-followup-modal" role="dialog" aria-modal="true" aria-label={editingItem?"Edit follow-up":"Add customer follow-up"} onMouseDown={event=>{if(event.target===event.currentTarget)resetComposer();}}>
     <div className="modal-dialog modal-dialog-centered">
      <form className="modal-content client-followup-dialog" onSubmit={saveFollowUp}>
       <div className="modal-header">
        <div><h2 className="modal-title">{editingItem?"Edit follow-up":"Add a follow-up"}</h2><p>{editingItem?"Update the details or choose a new date.":"Choose who this is for and what you need to remember."}</p></div>
        <button type="button" className="btn-close" aria-label="Close" onClick={resetComposer}/>
       </div>
       <div className="modal-body">
        {error&&<div className="alert alert-warning py-2" role="alert">{error}</div>}
        {editingItem
         ?<div className="mb-3 client-followup-related-readonly">
           <span>For</span>
           <strong>{editingItem.recordType==="deal"?(editingItem.deal?.title||"Sales opportunity"):(editingItem.client?.companyName||editingItem.client?.name||"Customer")}</strong>
          </div>
         :<>
          <div className="mb-3">
           <label className="form-label" htmlFor="followup-related-type">Add this reminder to</label>
           <select id="followup-related-type" className="form-select" value={relatedType} onChange={event=>setRelatedType(event.target.value)} disabled={clientsLoading}>
            <option value="customer">A customer</option><option value="deal">A sales opportunity</option>
           </select>
          </div>
          <div className="mb-3">
           <label className="form-label" htmlFor="followup-related">{relatedType==="deal"?"Opportunity":"Customer"}</label>
           <select id="followup-related" className="form-select" value={relatedType==="deal"?selectedDealId:selectedClientId}
            onChange={event=>relatedType==="deal"?setSelectedDealId(event.target.value):setSelectedClientId(event.target.value)} disabled={clientsLoading} required>
            <option value="">{clientsLoading?"Loading...":relatedType==="deal"?"Choose an open opportunity":"Choose a customer"}</option>
            {relatedType==="deal"
             ?deals.map(deal=><option key={deal._id} value={deal._id}>{deal.title}{deal.contactName?" · "+deal.contactName:""}</option>)
             :clients.map(client=><option key={client._id} value={client._id}>{client.companyName||client.name||"Unnamed customer"}</option>)}
           </select>
          </div>
         </>}
        <div className="mb-3">
         <label className="form-label" htmlFor="followup-subject">What needs to be done?</label>
         <input id="followup-subject" className="form-control" value={subject} onChange={event=>setSubject(event.target.value)} maxLength={160} placeholder="Example: Call about pending payment" required autoFocus/>
        </div>
        <div className="mb-3">
         <label className="form-label" htmlFor="followup-due">When should you do it? <span className="text-secondary fw-normal">(optional)</span></label>
         <input id="followup-due" className="form-control" type="datetime-local" value={dueAt} onChange={event=>setDueAt(event.target.value)}/>
        </div>
        <div>
         <label className="form-label" htmlFor="followup-description">Extra details <span className="text-secondary fw-normal">(optional)</span></label>
         <textarea id="followup-description" className="form-control" rows={3} maxLength={4000} value={description} onChange={event=>setDescription(event.target.value)} placeholder="Add notes or context..."/>
        </div>
       </div>
       <div className="modal-footer">
        <button type="button" className="btn btn-light border" onClick={resetComposer}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={saving||(!editingItem&&(clientsLoading||(relatedType==="deal"?!deals.length:!clients.length)))}>
         {saving?<><span className="spinner-border spinner-border-sm me-2"/>Saving...</>:(editingItem?"Save changes":"Save follow-up")}
        </button>
       </div>
      </form>
     </div>
    </div>
   )}
  </div>
 );
}
