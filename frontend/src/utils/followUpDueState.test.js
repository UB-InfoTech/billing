import test from "node:test";
import assert from "node:assert/strict";
import {getFollowUpDueState} from "./followUpDueState.js";

test("follow-up due labels share local time boundaries with the global Follow-ups page",()=>{
 const now=new Date(2026,11,12,17,0,0,0);
 assert.equal(getFollowUpDueState({status:"open",dueAt:new Date(2026,11,12,10,0)},now),"overdue");
 assert.equal(getFollowUpDueState({status:"open",dueAt:new Date(2026,11,12,18,0)},now),"today");
 assert.equal(getFollowUpDueState({status:"open",dueAt:new Date(2026,11,13,10,0)},now),"upcoming");
});

test("completed, undated and cancelled follow-ups keep safe states",()=>{
 const now=new Date(2026,11,12,17,0,0,0);
 assert.equal(getFollowUpDueState({status:"completed",dueAt:new Date(2026,11,11)},now),"completed");
 assert.equal(getFollowUpDueState({status:"open"},now),"no-date");
 assert.equal(getFollowUpDueState({status:"cancelled",dueAt:new Date(2026,11,12,16,0)},now),"overdue");
});

test("follow-up due states respect local midnight and the next day boundary",()=>{
 const now=new Date(2026,11,12,23,59,59,0);
 assert.equal(getFollowUpDueState({status:"open",dueAt:new Date(2026,11,12,23,59,59,500)},now),"today");
 assert.equal(getFollowUpDueState({status:"open",dueAt:new Date(2026,11,13,0,0,0)},now),"upcoming");
});
