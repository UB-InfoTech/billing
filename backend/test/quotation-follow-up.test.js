const test=require("node:test");const assert=require("node:assert/strict");
const {
 normalizeQuotationFollowUpInput,
 buildQuotationFollowUpCalendarEvent,
 canScheduleQuotationFollowUp,
 getUpcomingQuotationFollowUpWindow
}=require("../utils/quotationFollowUp");
test("normalizes a valid quotation follow-up",()=>{const dueAt="2027-01-05T10:30:00.000Z";const result=normalizeQuotationFollowUpInput({subject:" Call customer ",description:" Confirm delivery ",dueAt});assert.equal(result.subject,"Call customer");assert.equal(result.description,"Confirm delivery");assert.equal(result.dueAt.toISOString(),dueAt);});
test("partial updates preserve unchanged follow-up details",()=>{const result=normalizeQuotationFollowUpInput({subject:"Revised discussion"},{subject:"Call",description:"Existing",dueAt:"2027-01-06T09:00:00.000Z"});assert.equal(result.subject,"Revised discussion");assert.equal(result.description,"Existing");assert.equal(result.dueAt.toISOString(),"2027-01-06T09:00:00.000Z");});
test("rejects blank titles, excessive text and invalid due dates",()=>{assert.throws(()=>normalizeQuotationFollowUpInput({subject:" ",dueAt:"2027-01-05"}),/short title/i);assert.throws(()=>normalizeQuotationFollowUpInput({subject:"x".repeat(161),dueAt:"2027-01-05"}),/too long/i);assert.throws(()=>normalizeQuotationFollowUpInput({subject:"Call",description:"x".repeat(4001),dueAt:"2027-01-05"}),/details are too long/i);assert.throws(()=>normalizeQuotationFollowUpInput({subject:"Call",dueAt:"invalid"}),/valid follow-up date/i);});
test("builds a tenant- and customer-linked 30-minute calendar reminder",()=>{const activity={_id:"507f1f77bcf86cd799439013",subject:"Call",dueAt:"2027-01-05T10:30:00.000Z",status:"open"};const quotation={_id:"507f1f77bcf86cd799439011",clientId:"507f1f77bcf86cd799439012"};const event=buildQuotationFollowUpCalendarEvent({activity,quotation,createdBy:"507f1f77bcf86cd799439014"});assert.equal(event.clientId,quotation.clientId);assert.equal(event.relatedActivityId,activity._id);assert.equal(event.relatedQuotationId,quotation._id);assert.equal(event.start.toISOString(),"2027-01-05T10:30:00.000Z");assert.equal(event.end.toISOString(),"2027-01-05T11:00:00.000Z");});

test("only a current draft, sent or viewed quotation can schedule follow-ups",()=>{
 for(const status of ["Draft","Sent","Viewed"])assert.equal(canScheduleQuotationFollowUp(status,true),true,status);
 for(const status of ["Accepted","Rejected","Expired","Cancelled","Converted","Unknown"])assert.equal(canScheduleQuotationFollowUp(status,true),false,status);
 assert.equal(canScheduleQuotationFollowUp("Sent",false),false,"superseded revisions cannot schedule reminders");
});
test("upcoming follow-up window excludes overdue reminders",()=>{
 const now=new Date("2027-01-02T10:00:00.000Z");
 const nextWeek=new Date("2027-01-09T00:00:00.000Z");
 const range=getUpcomingQuotationFollowUpWindow(now,nextWeek);
 assert.equal(range.$gte.toISOString(),now.toISOString());
 assert.equal(range.$lte.toISOString(),nextWeek.toISOString());
 assert.throws(()=>getUpcomingQuotationFollowUpWindow("bad-date",nextWeek),/valid upcoming follow-up date range/i);
 assert.throws(()=>getUpcomingQuotationFollowUpWindow(nextWeek,now),/valid upcoming follow-up date range/i);
});
