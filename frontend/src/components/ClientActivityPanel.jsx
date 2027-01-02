import React,{useCallback,useEffect,useRef,useState} from "react";
import {createRequestVersionTracker} from "../utils/requestVersion";
import {createInFlightRequestGate} from "../utils/inFlightRequestGate";
import {getFollowUpDueState} from "../utils/followUpDueState";
import {getClientInvoiceDueStatus} from "../utils/clientBilling";
import {useNavigate} from "react-router-dom";
import axios from "axios";
import "./ClientActivityPanel.css";

const ACTIVITY_PAGE_SIZE=100;

const AUTO_COMPLETION_LABELS={
 invoice_paid:"Invoice fully paid · completed automatically",
 invoice_cancelled:"Invoice cancelled · completed automatically",
 invoice_unavailable:"Invoice no longer linked · completed automatically"
};

const ACTIVITY_TYPES=[
 {value:"note",label:"Note",icon:"bi-sticky"},
 {value:"call",label:"Call",icon:"bi-telephone"},
 {value:"whatsapp",label:"WhatsApp",icon:"bi-chat-dots"},
 {value:"email",label:"Email",icon:"bi-envelope"},
 {value:"meeting",label:"Meeting",icon:"bi-calendar-event"},
 {value:"follow_up",label:"Follow-up",icon:"bi-bell"},
 {value:"task",label:"Task",icon:"bi-check2-square"},
 {value:"other",label:"Other",icon:"bi-three-dots"}
];

const FILTERS=[
 {value:"all",label:"Everything"},
 {value:"interaction",label:"Conversations"},
 {value:"billing",label:"Quotations, bills & payments"},
 {value:"opportunity",label:"Opportunities"},
 {value:"follow_up",label:"Reminders"},
 {value:"finance",label:"Financial activity"}
];

const ACTIVITY_FILTERS=[
 {value:"all",label:"All activities"},
 {value:"interaction",label:"Conversations"},
 {value:"follow_up",label:"Tasks & reminders"}
];

const TYPE_LABELS={
 client_created:"Customer added",profile_update:"Details changed",calendar_event:"Calendar event",
 deal_created:"Sales opportunity created",deal_stage_changed:"Opportunity stage changed",deal_won:"Opportunity won",deal_lost:"Opportunity lost",
 invoice_created:"Invoice created",invoice_updated:"Invoice updated",invoice_status:"Invoice status",
 quotation_created:"Quotation created",quotation_revised:"Quotation revised",quotation_sent:"Quotation sent",
 quotation_viewed:"Quotation viewed",quotation_accepted:"Quotation accepted",quotation_rejected:"Quotation declined",
 quotation_expired:"Quotation expired",quotation_cancelled:"Quotation cancelled",quotation_converted:"Quotation converted",
 quotation_link_created:"Customer quotation link created",quotation_email_failed:"Quotation email failed",
 payment_added:"Payment received",payment_edited:"Payment changed",payment_deleted:"Payment removed",
 payment_received:"Payment received",credit_note_posted:"Credit Note posted",credit_note_edited:"Credit Note updated",
 credit_note_cancelled:"Credit Note cancelled",credit_note_created:"Credit Note created",
 credit_note_wallet_added:"Credit Note wallet credit added",
 credit_note_wallet_reduced:"Credit Note wallet credit reduced",
 credit_note_wallet_compensated:"Credit Note wallet movement restored",
 customer_wallet_mutation_added:"Customer wallet balance increased",
 customer_wallet_mutation_reduced:"Customer wallet balance reduced",
 customer_wallet_mutation_compensated:"Customer wallet movement restored",
 customer_credit_applied:"Wallet credit applied",customer_credit_reversed:"Wallet credit returned",
 credit_adjustment:"Customer credit",expense_linked:"Expense",note:"Note",call:"Call",
 email:"Email",meeting:"Meeting",whatsapp:"WhatsApp",follow_up:"Follow-up",task:"Task",other:"Activity"
};

const ICONS={
 client_created:"bi-person-plus",profile_update:"bi-person-gear",calendar_event:"bi-calendar-event",
 deal_created:"bi-kanban",deal_stage_changed:"bi-arrow-left-right",deal_won:"bi-trophy",deal_lost:"bi-flag",
 invoice_created:"bi-receipt",invoice_updated:"bi-pencil-square",invoice_status:"bi-arrow-left-right",
 quotation_created:"bi-file-earmark-text",quotation_revised:"bi-file-earmark-diff",quotation_sent:"bi-send",
 quotation_viewed:"bi-eye",quotation_accepted:"bi-check-circle",quotation_rejected:"bi-x-circle",
 quotation_expired:"bi-clock-history",quotation_cancelled:"bi-slash-circle",quotation_converted:"bi-receipt",
 quotation_link_created:"bi-link-45deg",quotation_email_failed:"bi-envelope-exclamation",
 payment_added:"bi-cash-coin",payment_edited:"bi-cash",payment_deleted:"bi-cash-stack",
 payment_received:"bi-cash-coin",credit_note_posted:"bi-file-earmark-minus",
 credit_note_edited:"bi-file-earmark-text",credit_note_cancelled:"bi-file-earmark-x",
 credit_note_created:"bi-file-earmark-minus",
 credit_note_wallet_added:"bi-wallet2",credit_note_wallet_reduced:"bi-wallet",
 credit_note_wallet_compensated:"bi-arrow-counterclockwise",
 customer_wallet_mutation_added:"bi-wallet2",customer_wallet_mutation_reduced:"bi-wallet",
 customer_wallet_mutation_compensated:"bi-arrow-counterclockwise",
 customer_credit_applied:"bi-wallet2",customer_credit_reversed:"bi-wallet",
 credit_adjustment:"bi-wallet2",expense_linked:"bi-wallet",
 note:"bi-sticky",call:"bi-telephone",email:"bi-envelope",meeting:"bi-calendar-event",
 whatsapp:"bi-chat-dots",follow_up:"bi-bell",task:"bi-check2-square",other:"bi-clock-history"
};

const money=value=>"₹"+Number(value||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
const dateTime=value=>{
 const date=value?new Date(value):null;
 return date&&!Number.isNaN(date.getTime())?date.toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"}):"Date not available";
};
const calendarDate=value=>{
 const date=value?new Date(value):null;
 return date&&!Number.isNaN(date.getTime())?date.toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"}):"";
};
const localDateTimeValue=value=>{
 if(!value)return "";
 const date=new Date(value);
 if(Number.isNaN(date.getTime()))return "";
 const local=new Date(date.getTime()-date.getTimezoneOffset()*60000);
 return local.toISOString().slice(0,16);
};

export default function ClientActivityPanel({clientId,apiBase,mode="timeline"}){
 const navigate=useNavigate();
 const [activities,setActivities]=useState([]);
 const [totalActivities,setTotalActivities]=useState(0);
 const [loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false);
 const [updatingIds,setUpdatingIds]=useState([]);
 const followUpRequestsRef=useRef(null);
 if(!followUpRequestsRef.current)followUpRequestsRef.current=createInFlightRequestGate();
 const [error,setError]=useState("");
 const [filter,setFilter]=useState("all");
 const [pageNumber,setPageNumber]=useState(1);
 const [activityCursor,setActivityCursor]=useState("");
 const [cursorHistory,setCursorHistory]=useState([]);
 const [nextCursor,setNextCursor]=useState("");
 const [expandCursor,setExpandCursor]=useState("");
 const [historyWindowLimited,setHistoryWindowLimited]=useState(false);
 const [historyWindowLimitReached,setHistoryWindowLimitReached]=useState(false);
 const [refreshVersion,setRefreshVersion]=useState(0);
 const [showComposer,setShowComposer]=useState(false);
 const [type,setType]=useState(mode==="activities"?"call":"note");
 const [subject,setSubject]=useState("");
 const [description,setDescription]=useState("");
 const [dueAt,setDueAt]=useState("");
 const [occurredAt,setOccurredAt]=useState("");
 const [showPastDate,setShowPastDate]=useState(false);
 const activityRequestTrackerRef=useRef(null);
 const mountedRef=useRef(false);
 const previousViewRef=useRef({clientId,mode});
 if(!activityRequestTrackerRef.current)activityRequestTrackerRef.current=createRequestVersionTracker();

 useEffect(()=>{
  if(previousViewRef.current.clientId===clientId&&previousViewRef.current.mode===mode)return;
  previousViewRef.current={clientId,mode};
  setFilter("all");
  setActivityCursor("");
  setCursorHistory([]);
  setNextCursor("");
  setExpandCursor("");
  setHistoryWindowLimited(false);
  setHistoryWindowLimitReached(false);
  setPageNumber(1);
 },[clientId,mode]);

 const loadActivities=useCallback(async()=>{
  if(!clientId||!mountedRef.current)return;
  const requestVersion=activityRequestTrackerRef.current.next();
  setLoading(true);
  setError("");
  setNextCursor("");
  setExpandCursor("");
  setHistoryWindowLimited(false);
  setHistoryWindowLimitReached(false);
  try{
   const response=await axios.get(apiBase+"/api/clients/"+encodeURIComponent(clientId)+"/activities",{
    headers:{"x-auth-token":localStorage.getItem("token")||""},
    params:{
     limit:ACTIVITY_PAGE_SIZE,
     category:filter,
     mode,
     ...(activityCursor?{cursor:activityCursor}:{})
    }
   });
   if(!activityRequestTrackerRef.current.isCurrent(requestVersion))return;
   setActivities(Array.isArray(response.data?.activities)?response.data.activities:[]);
   setTotalActivities(Math.max(0,Number(response.data?.total)||0));
   setNextCursor(typeof response.data?.nextCursor==="string"?response.data.nextCursor:"");
   setExpandCursor(typeof response.data?.expandCursor==="string"?response.data.expandCursor:"");
   setHistoryWindowLimited(Boolean(response.data?.historyWindowLimited));
   setHistoryWindowLimitReached(Boolean(response.data?.historyWindowLimitReached));
  }catch(loadError){
   if(activityRequestTrackerRef.current.isCurrent(requestVersion)){
    if(loadError.response?.status===410&&activityCursor){
     setCursorHistory([]);
     setActivityCursor("");
     setPageNumber(1);
     setError("The saved activity page expired. Refreshing the latest history.");
    }else{
     setError(loadError.response?.data?.message||"Activity history could not be loaded. Please try again.");
    }
   }
  }finally{
   if(activityRequestTrackerRef.current.isCurrent(requestVersion))setLoading(false);
  }
 },[activityCursor,apiBase,clientId,filter,mode]);

 useEffect(()=>{
  mountedRef.current=true;
  loadActivities();
  return ()=>{
   mountedRef.current=false;
   activityRequestTrackerRef.current?.invalidate();
  };
 },[loadActivities,refreshVersion]);

 const filterOptions=mode==="activities"?ACTIVITY_FILTERS:FILTERS;
 const loadOlderActivities=()=>{
  if(!nextCursor||loading)return;
  setCursorHistory(current=>[...current,activityCursor]);
  setActivityCursor(nextCursor);
  setPageNumber(current=>current+1);
 };
 const loadNewerActivities=()=>{
  if(!cursorHistory.length||loading)return;
  const previousCursor=cursorHistory[cursorHistory.length-1]||"";
  setCursorHistory(current=>current.slice(0,-1));
  setActivityCursor(previousCursor);
  setPageNumber(current=>Math.max(1,current-1));
 };
 const expandActivityHistory=()=>{
  if(!expandCursor||loading)return;
  setCursorHistory([]);
  setActivityCursor(expandCursor);
  setPageNumber(1);
 };
 const changeFilter=value=>{
  setFilter(value);
  setCursorHistory([]);
  setActivityCursor("");
  setPageNumber(1);
 };
 const refreshActivityHistory=()=>{
  setCursorHistory([]);
  setActivityCursor("");
  setPageNumber(1);
  setRefreshVersion(current=>current+1);
 };
 const visibleActivities=activities;

 const resetComposer=()=>{
  setSubject("");
  setDescription("");
  setDueAt("");
  setOccurredAt("");
  setShowPastDate(false);
  setType(mode==="activities"?"call":"note");
  setShowComposer(false);
 };

 const submitActivity=async event=>{
  event.preventDefault();
  if(!subject.trim()){
   setError("Please enter a short title.");
   return;
  }
  setSaving(true);
  setError("");
  try{
   await axios.post(apiBase+"/api/clients/"+clientId+"/activities",{
    type,
    subject:subject.trim(),
    description:description.trim(),
    ...(occurredAt?{occurredAt:new Date(occurredAt).toISOString()}:{}),
    ...(dueAt&&["task","follow_up"].includes(type)?{dueAt:new Date(dueAt).toISOString()}: {})
   },{headers:{"x-auth-token":localStorage.getItem("token")||""}});
   if(!mountedRef.current)return;
   resetComposer();
   setFilter("all");
   setCursorHistory([]);
   setActivityCursor("");
   setPageNumber(1);
   setRefreshVersion(current=>current+1);
  }catch(saveError){
   if(mountedRef.current)setError(saveError.response?.data?.message||"This activity could not be saved. Please try again.");
  }finally{
   if(mountedRef.current)setSaving(false);
  }
 };

 const updateFollowUp=async(activity,status)=>{
  const requestKey=String(activity.source)+":"+String(activity.sourceId||"");
  if(!followUpRequestsRef.current.begin(requestKey))return;
  setUpdatingIds(followUpRequestsRef.current.snapshot());
  setError("");
  try{
   const endpoint=activity.source==="deal_activity"&&activity.dealId
    ?apiBase+"/api/deals/"+encodeURIComponent(activity.dealId)+"/activities/"+encodeURIComponent(activity.sourceId)
    :apiBase+"/api/clients/"+clientId+"/activities/"+encodeURIComponent(activity.sourceId);
   await axios.patch(endpoint,{status},{
    headers:{"x-auth-token":localStorage.getItem("token")||""}
   });
   if(mountedRef.current)refreshActivityHistory();
  }catch(updateError){
   if(mountedRef.current)setError(updateError.response?.data?.message||"The reminder could not be updated.");
  }finally{
   followUpRequestsRef.current.complete(requestKey);
   if(mountedRef.current)setUpdatingIds(followUpRequestsRef.current.snapshot());
  }
 };

 const openLinkedRecord=activity=>{
  if(activity.relatedOrderId){
   navigate("/orders?openInvoice="+encodeURIComponent(activity.relatedOrderId));
   return;
  }
  if(activity.relatedCalendarEventId){
   navigate("/calendar?openEvent="+encodeURIComponent(activity.relatedCalendarEventId));
   return;
  }
  const id=encodeURIComponent(activity.sourceId||"");
  if(!id)return;
  if(activity.source==="invoice"||activity.source==="payment")navigate("/orders?openInvoice="+id);
  else if(activity.source==="credit_note")navigate("/credit-notes?openCreditNote="+id);
  else if(activity.source==="calendar")navigate("/calendar?openEvent="+id);
  else if(activity.source==="expense")navigate("/edit-expense/"+id);
  else if(activity.source==="deal")navigate("/deals?dealId="+id);
  else if(activity.source==="deal_activity"&&activity.dealId)navigate("/deals?dealId="+encodeURIComponent(activity.dealId));
  else if(activity.source==="quotation")navigate("/quotations?openQuotation="+id);
 };

 const needsDueDate=type==="task"||type==="follow_up";

 return (
  <section className="client-activity-panel" aria-label="Customer activity">
   <div className="client-activity-heading">
    <div>
     <h3>{mode==="activities"?"Activities":"Customer timeline"}</h3>
     <p>{mode==="activities"?"Record calls, messages, meetings, tasks and customer follow-ups.":"A chronological view of customer conversations, quotations, invoices, payments and account changes."}</p>
    </div>
    <div className="client-activity-heading-actions">
     <button type="button" className="btn btn-light border" onClick={refreshActivityHistory} disabled={loading} aria-label="Refresh activity">
      <i className="bi bi-arrow-clockwise"></i><span>Refresh</span>
     </button>
     <button type="button" className="btn btn-primary" onClick={()=>{setShowComposer(value=>!value);setError("");}}>
      <i className={showComposer?"bi bi-x-lg":"bi bi-plus-lg"}></i><span>{showComposer?"Close":"Add activity"}</span>
     </button>
    </div>
   </div>

   {error&&<div className="alert alert-warning py-2 mx-3 mt-3 mb-0" role="alert">{error}</div>}

   {showComposer&&(
    <form className="client-activity-composer" onSubmit={submitActivity}>
     <div className="client-activity-composer-title">
      <div><strong>What would you like to record?</strong><span>Choose the type, add a short title and save.</span></div>
      <button type="button" className="btn-close" aria-label="Close activity form" onClick={resetComposer} disabled={saving}/>
     </div>
     <div className="client-activity-type-options" role="group" aria-label="Activity type">
      {(mode==="activities"?ACTIVITY_TYPES.filter(item=>item.value!=="note"):ACTIVITY_TYPES).map(item=>(
       <button type="button" key={item.value} className={type===item.value?"is-selected":""} onClick={()=>setType(item.value)} disabled={saving}>
        <i className={"bi "+item.icon}></i>{item.label}
       </button>
      ))}
     </div>
     <div className="row g-3">
      <div className="col-12">
       <label className="form-label" htmlFor="client-activity-subject">Title</label>
       <input id="client-activity-subject" className="form-control" maxLength={160} value={subject} onChange={event=>setSubject(event.target.value)} disabled={saving} placeholder={type==="task"?"Example: Send the revised quotation":type==="call"?"Example: Discussed delivery date":type==="follow_up"?"Example: Call about pending payment":"Write a short summary"} required autoFocus/>
      </div>
      <div className="col-12">
       <label className="form-label" htmlFor="client-activity-description">Details <span className="text-secondary fw-normal">(optional)</span></label>
       <textarea id="client-activity-description" className="form-control" rows={2} maxLength={4000} value={description} onChange={event=>setDescription(event.target.value)} disabled={saving} placeholder="Add details, decisions or next steps..."/>
      </div>
      {needsDueDate&&(
       <div className="col-md-6">
        <label className="form-label" htmlFor="client-activity-due">Remind me by <span className="text-secondary fw-normal">(optional)</span></label>
        <input id="client-activity-due" className="form-control" type="datetime-local" min={localDateTimeValue(new Date())} value={dueAt} onChange={event=>setDueAt(event.target.value)} disabled={saving}/>
       </div>
      )}
      <div className="col-12">
       <button type="button" className="client-activity-date-toggle" onClick={()=>setShowPastDate(value=>!value)} disabled={saving}>
        <i className="bi bi-calendar3"></i>{showPastDate?"Hide activity date":"Record an earlier activity"}
       </button>
       {showPastDate&&<input aria-label="Activity date" className="form-control client-activity-past-date" type="datetime-local" value={occurredAt} onChange={event=>setOccurredAt(event.target.value)} disabled={saving}/>}
      </div>
     </div>
     <div className="client-activity-composer-footer">
      <span className="small text-secondary">Reminders stay open until you mark them done.</span>
      <button type="submit" className="btn btn-primary" disabled={saving||loading}>
       {saving?<><span className="spinner-border spinner-border-sm me-2"></span>Saving...</>:<><i className="bi bi-check2 me-1"></i>Save activity</>}
      </button>
     </div>
    </form>
   )}

   <div className="client-activity-feed">
    <div className="client-activity-feed-toolbar">
     <div>
      <strong>Recent activity</strong>
      <span>{visibleActivities.length} shown · {totalActivities} loaded</span>
     </div>
     <div className="client-activity-filters" role="group" aria-label="Filter activity">
      {filterOptions.map(item=>(
       <button type="button" key={item.value} className={filter===item.value?"is-active":""} onClick={()=>changeFilter(item.value)}>{item.label}</button>
      ))}
     </div>
    </div>

    {loading&&<div className="client-activity-loading"><span className="spinner-border spinner-border-sm me-2"></span>Loading activity...</div>}

    {!loading&&visibleActivities.length===0&&(
     <div className="client-activity-empty">
      <span><i className="bi bi-chat-square-text"></i></span>
      <strong>{activities.length?"Nothing in this view yet":"No activity recorded yet"}</strong>
      <p>{activities.length?"Try another filter to see more of this customer's history.":"Add a note or record a conversation. Bills and payments appear here automatically."}</p>
      {!activities.length&&<button type="button" className="btn btn-outline-primary" onClick={()=>setShowComposer(true)}>Add the first activity</button>}
     </div>
    )}

    {!loading&&visibleActivities.length>0&&(
     <div className="client-activity-timeline">
      {visibleActivities.map(activity=>{
       const isOpen=activity.status==="open";
       const updateKey=String(activity.source)+":"+String(activity.sourceId||"");
       const isUpdating=updatingIds.includes(updateKey);
       const statusLabel=activity.status==="completed"?"Done":activity.status==="cancelled"?"Cancelled":"To do";
       const completionLabel=AUTO_COMPLETION_LABELS[activity.completionReason]||"Automatically completed";
       const activityDueState=getFollowUpDueState(activity);
       const activityDuePrefix=activityDueState==="overdue"?"Reminder overdue · ":activityDueState==="today"?"Reminder due today · ":"Due ";
       const linkedInvoiceDueStatus=activity.linkedInvoice?getClientInvoiceDueStatus({
        type:"Invoice",
        date:activity.linkedInvoice.date,
        paymentTerms:activity.linkedInvoice.paymentTerms,
        due:activity.linkedInvoice.dueAmount,
        orderStatus:activity.linkedInvoice.status
       }):null;
       const linkedInvoiceDueAmount=money(activity.linkedInvoice?.dueAmount);
       const linkedInvoiceDueDescription=linkedInvoiceDueStatus?.dueDate
        ?linkedInvoiceDueStatus.isOverdue
         ?"Overdue by "+linkedInvoiceDueStatus.daysOverdue+" "+(linkedInvoiceDueStatus.daysOverdue===1?"day":"days")+" · "+linkedInvoiceDueAmount+" · Due "+calendarDate(linkedInvoiceDueStatus.dueDate)
         :linkedInvoiceDueStatus.isDueToday
          ?"Due today · "+linkedInvoiceDueAmount
          :linkedInvoiceDueAmount+" due · "+calendarDate(linkedInvoiceDueStatus.dueDate)
        :linkedInvoiceDueAmount+" due";
       const linked=Boolean(activity.relatedOrderId||activity.relatedCalendarEventId)
        ||["invoice","payment","credit_note","calendar","expense","deal","quotation"].includes(activity.source)&&Boolean(activity.sourceId)
        ||activity.source==="deal_activity"&&Boolean(activity.dealId);
       return (
        <article className="client-activity-entry" key={activity.id}>
         <div className="client-activity-entry-icon"><i className={"bi "+(ICONS[activity.type]||"bi-clock-history")}></i></div>
         <div className="client-activity-entry-content">
          <div className="client-activity-entry-meta">
           <span>{TYPE_LABELS[activity.type]||"Activity"}</span>
           <time dateTime={activity.occurredAt}>{dateTime(activity.occurredAt)}</time>
          </div>
          <h4>{activity.title}</h4>
          {activity.description&&<p className="client-activity-description">{activity.description}</p>}
          <div className="client-activity-entry-foot">
           {activity.reference&&<span><i className="bi bi-hash"></i>{activity.reference}</span>}
           {activity.amount!==null&&activity.amount!==undefined&&<strong>{money(activity.amount)}</strong>}
           {activity.dueAt&&<span className={activityDueState==="overdue"?"is-overdue":activityDueState==="today"?"is-due-today":isOpen?"is-due":""}><i className="bi bi-calendar2-check"></i>{activityDuePrefix}{dateTime(activity.dueAt)}</span>}
           {activity.linkedInvoice&&(
            <span
             className={"client-activity-invoice-balance "+(activity.linkedInvoice.status==="Cancelled"?"is-cancelled":Number(activity.linkedInvoice.dueAmount||0)>0?linkedInvoiceDueStatus?.isOverdue?"is-overdue":"is-due":"is-paid")}
             aria-label={(activity.linkedInvoice.orderNumber||"Invoice")+", "+(activity.linkedInvoice.status==="Cancelled"?"Cancelled":Number(activity.linkedInvoice.dueAmount||0)>0?linkedInvoiceDueDescription:"Paid")}
            >
             <i className="bi bi-receipt" aria-hidden="true"></i>
             {activity.linkedInvoice.orderNumber||"Invoice"} · {activity.linkedInvoice.status==="Cancelled"
              ?"Cancelled"
              :Number(activity.linkedInvoice.dueAmount||0)>0
               ?linkedInvoiceDueDescription
               :"Paid"}
            </span>
           )}
           {activity.status&&!activity.canUpdateStatus&&<span className="client-activity-status">{activity.status}</span>}
           {linked&&<button type="button" className="client-activity-open-record" onClick={()=>openLinkedRecord(activity)}>{activity.relatedOrderId?"Open invoice":"Open record"} <i className="bi bi-arrow-up-right"></i></button>}
          </div>
          {activity.canUpdateStatus&&(
           <div className="client-activity-task-actions">
            <span className={"client-activity-task-state "+(isOpen?"is-open":activity.status==="completed"?"is-complete":"is-cancelled")}>
             {activity.completionReason?completionLabel:statusLabel}
            </span>
            {!activity.completionReason&&(isOpen
             ?<button type="button" className="btn btn-sm btn-outline-success" disabled={isUpdating} onClick={()=>updateFollowUp(activity,"completed")}>{isUpdating?"Saving...":"Mark done"}</button>
             :<button type="button" className="btn btn-sm btn-light border" disabled={isUpdating} onClick={()=>updateFollowUp(activity,"open")}>Reopen</button>)}
           </div>
          )}
         </div>
        </article>
       );
      })}
     </div>
    )}

    {!loading&&(cursorHistory.length>0||nextCursor||historyWindowLimited)&&(
     <div className="client-activity-pagination" aria-label="Customer activity pages">
      <button type="button" onClick={loadNewerActivities} disabled={!cursorHistory.length||loading}>
       <i className="bi bi-chevron-left" aria-hidden="true"></i> Newer activity
      </button>
      <span>Page {pageNumber}</span>
      {nextCursor?(
       <button type="button" onClick={loadOlderActivities} disabled={loading}>
        Older activity <i className="bi bi-chevron-right" aria-hidden="true"></i>
       </button>
      ):expandCursor?(
       <button type="button" onClick={expandActivityHistory} disabled={loading}>
        Search further back <i className="bi bi-arrow-down" aria-hidden="true"></i>
       </button>
      ):(
       <span>History limit reached</span>
      )}
     </div>
    )}
    {!loading&&historyWindowLimited&&(
     <p className="client-activity-history-note">
      {historyWindowLimitReached
       ?"The current view has reached the 25,000-record-per-source safety limit."
       :"More history may be available. Searching further back refreshes the list from the newest activity to keep its order accurate."}
     </p>
    )}
   </div>
  </section>
 );
}
