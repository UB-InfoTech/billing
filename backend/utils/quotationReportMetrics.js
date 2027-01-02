function round2(value){const n=Number(value||0);return Number.isFinite(n)?Math.round((n+Number.EPSILON)*100)/100:0;}
function buildQuotationReportMetrics(row={}){
 const accepted=Math.max(0,Math.floor(Number(row.acceptedCount)||0));
 const converted=Math.max(0,Math.floor(Number(row.convertedCount)||0));
 const rejected=Math.max(0,Math.floor(Number(row.rejectedCount)||0));
 const responded=accepted+rejected;
 const rawDays=row.averageDaysToAcceptance;
 const days=rawDays===null||rawDays===undefined||rawDays===""?null:Number(rawDays);
 return {
  totalQuotes:Math.max(0,Math.floor(Number(row.totalQuotes)||0)),
  quotedValue:round2(row.quotedValue),
  draftCount:Math.max(0,Math.floor(Number(row.draftCount)||0)),
  pendingCount:Math.max(0,Math.floor(Number(row.pendingCount)||0)),
  acceptedCount:accepted,rejectedCount:rejected,convertedCount:converted,
  acceptedValue:round2(row.acceptedValue),convertedValue:round2(row.convertedValue),
  averageValue:round2(row.averageValue),
  averageDaysToAcceptance:Number.isFinite(days)?Math.max(0,round2(days)):null,
  acceptanceRate:responded?round2(accepted/responded*100):0,
  conversionRate:accepted?round2(converted/accepted*100):0
 };
}
module.exports={buildQuotationReportMetrics};
