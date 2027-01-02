import test from "node:test";
import assert from "node:assert/strict";
import {
  getInvoiceFollowUpDueDate,
  getInvoiceFollowUpEarliestDate
} from "./invoiceFollowUpSchedule.js";

test("10 AM today is available before the scheduled time and tomorrow after it",()=>{
  const beforeReminderTime=new Date(2026,11,12,9,59,59,999);
  const atReminderTime=new Date(2026,11,12,10,0,0,0);
  assert.equal(getInvoiceFollowUpEarliestDate(beforeReminderTime),"2026-12-12");
  assert.equal(getInvoiceFollowUpEarliestDate(atReminderTime),"2026-12-13");
});

test("a same-day 10 AM follow-up is accepted only while that time is still ahead",()=>{
  const beforeReminderTime=new Date(2026,11,12,9,59,59,999);
  const atReminderTime=new Date(2026,11,12,10,0,0,0);
  const dueDate=getInvoiceFollowUpDueDate("2026-12-12",beforeReminderTime);
  assert.ok(dueDate instanceof Date);
  assert.equal(dueDate.getHours(),10);
  assert.equal(dueDate.getMinutes(),0);
  assert.equal(getInvoiceFollowUpDueDate("2026-12-12",atReminderTime),null);
});

test("past, impossible and malformed follow-up dates are rejected",()=>{
  const now=new Date(2026,11,12,8,0,0,0);
  assert.equal(getInvoiceFollowUpDueDate("2026-12-11",now),null);
  assert.equal(getInvoiceFollowUpDueDate("2026-02-30",now),null);
  assert.equal(getInvoiceFollowUpDueDate("not-a-date",now),null);
  assert.equal(getInvoiceFollowUpDueDate("",now),null);
});

test("the next valid follow-up date rolls over month and year boundaries",()=>{
  assert.equal(getInvoiceFollowUpEarliestDate(new Date(2026,11,31,11,0,0,0)),"2027-01-01");
});
