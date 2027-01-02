const test=require("node:test");
const assert=require("node:assert/strict");
const {getLatestPaymentDate}=require("../utils/paymentDateSummary");

test("finds the maximum payment date independent of payment array order",()=>{
 const date=getLatestPaymentDate([
  {paymentDate:new Date("2026-10-10T10:00:00.000Z")},
  {paymentDate:new Date("2026-10-25T10:00:00.000Z")},
  {paymentDate:new Date("2026-10-20T10:00:00.000Z")}
 ]);
 assert.equal(date.toISOString(),"2026-10-25T10:00:00.000Z");
});

test("falls back to recorded payment creation date for legacy rows",()=>{
 const date=getLatestPaymentDate([
  {paymentDate:null,createdAt:new Date("2026-10-20T10:00:00.000Z")},
  {paymentDate:"invalid",createdAt:new Date("2026-10-22T10:00:00.000Z")}
 ]);
 assert.equal(date.toISOString(),"2026-10-22T10:00:00.000Z");
});

test("returns null when there are no dated payments",()=>{
 assert.equal(getLatestPaymentDate([]),null);
 assert.equal(getLatestPaymentDate([{paymentDate:"invalid",createdAt:"invalid"}]),null);
});
