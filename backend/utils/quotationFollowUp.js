function inputError(message){const error=new Error(message);error.status=400;return error;}
function normalizeQuotationFollowUpInput(input={},existing={}){
 const value=key=>Object.prototype.hasOwnProperty.call(input,key)?input[key]:existing[key];
 const subject=String(value("subject")||"").trim(),description=String(value("description")||"").trim(),rawDueAt=value("dueAt");
 const dueAt=rawDueAt instanceof Date?new Date(rawDueAt.getTime()):new Date(rawDueAt);
 if(!subject)throw inputError("Add a short title for this follow-up.");
 if(subject.length>160)throw inputError("The follow-up title is too long.");
 if(description.length>4000)throw inputError("The follow-up details are too long.");
 if(!rawDueAt||Number.isNaN(dueAt.getTime()))throw inputError("Choose a valid follow-up date and time.");
 return {subject,description,dueAt};
}
const ACTIVE_QUOTATION_FOLLOW_UP_STATUSES=new Set(["Draft","Sent","Viewed"]);
function canScheduleQuotationFollowUp(status,isCurrentRevision=true){
 return isCurrentRevision===true&&ACTIVE_QUOTATION_FOLLOW_UP_STATUSES.has(String(status||""));
}
function getUpcomingQuotationFollowUpWindow(now,nextWeek){
 const start=now instanceof Date?new Date(now.getTime()):new Date(now);
 const end=nextWeek instanceof Date?new Date(nextWeek.getTime()):new Date(nextWeek);
 if(Number.isNaN(start.getTime())||Number.isNaN(end.getTime())||end<start)throw inputError("A valid upcoming follow-up date range is required.");
 return {$gte:start,$lte:end};
}

function buildQuotationFollowUpCalendarEvent({activity,quotation,createdBy}){
 if(!activity?._id||!quotation?._id||!quotation?.clientId||!createdBy)throw inputError("The quotation follow-up is missing a valid customer or record link.");
 const start=new Date(activity.dueAt);if(Number.isNaN(start.getTime()))throw inputError("Choose a valid follow-up date and time.");
 return {title:String(activity.subject||"").slice(0,200),start,end:new Date(start.getTime()+1800000),color:activity.status==="open"?"#2563eb":"#94a3b8",
  clientId:quotation.clientId,relatedActivityId:activity._id,relatedQuotationId:quotation._id,
  status:["open","completed","cancelled"].includes(activity.status)?activity.status:"open",createdBy};
}
module.exports={
 normalizeQuotationFollowUpInput,
 buildQuotationFollowUpCalendarEvent,
 canScheduleQuotationFollowUp,
 getUpcomingQuotationFollowUpWindow
};
