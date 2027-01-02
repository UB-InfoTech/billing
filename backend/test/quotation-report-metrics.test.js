const test=require("node:test");const assert=require("node:assert/strict");
const {buildQuotationReportMetrics}=require("../utils/quotationReportMetrics");
test("quotation metrics preserve separate accepted pipeline and converted proposal values",()=>{
 const m=buildQuotationReportMetrics({totalQuotes:8,quotedValue:12500.456,draftCount:1,pendingCount:2,acceptedCount:3,rejectedCount:1,convertedCount:2,acceptedValue:8000.5,convertedValue:6000.25,averageValue:1562.557,averageDaysToAcceptance:2.345});
 assert.equal(m.totalQuotes,8);assert.equal(m.quotedValue,12500.46);assert.equal(m.acceptedValue,8000.5);assert.equal(m.convertedValue,6000.25);assert.equal(m.acceptanceRate,75);assert.equal(m.conversionRate,66.67);assert.equal(m.averageDaysToAcceptance,2.35);assert.equal(Object.hasOwn(m,"actualRevenue"),false);
});
test("empty or malformed metrics return safe zero values",()=>{
 const m=buildQuotationReportMetrics({quotedValue:"bad",averageDaysToAcceptance:null});
 assert.equal(m.totalQuotes,0);assert.equal(m.quotedValue,0);assert.equal(m.averageDaysToAcceptance,null);assert.equal(m.acceptanceRate,0);assert.equal(m.conversionRate,0);
});
