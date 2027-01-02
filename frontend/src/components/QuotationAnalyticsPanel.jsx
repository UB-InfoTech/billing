import React,{useEffect,useState} from "react";
import axios from "axios";
const money=value=>"₹"+Number(value||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
const number=value=>Number(value||0).toLocaleString("en-IN");
const percent=value=>Number(value||0).toFixed(1)+"%";
export default function QuotationAnalyticsPanel({apiBase,authConfig,fromDate="",toDate=""}){
 const [report,setReport]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
 useEffect(()=>{
  let active=true;
  const params=new URLSearchParams();if(fromDate)params.set("from",fromDate);if(toDate)params.set("to",toDate);
  axios.get(apiBase+"/api/quotations/reports"+(params.toString()?"?"+params.toString():""),authConfig)
   .then(response=>{if(active)setReport(response.data||null);})
   .catch(err=>{if(active)setError(err.response?.data?.message||"Quotation report could not be loaded.");})
   .finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[apiBase,authConfig,fromDate,toDate]);
 if(loading)return <section className="quotation-report-panel"><div className="quotation-report-loading"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Preparing quotation performance report…</div></section>;
 if(error)return <section className="quotation-report-panel"><div className="alert alert-danger mb-0" role="alert">{error}</div></section>;
 if(!report)return null;
 const m=report.metrics||{},statuses=report.statusBreakdown||[],months=report.monthlyTrend||[];
 const maxStatus=Math.max(1,...statuses.map(x=>Number(x.count||0))),maxMonth=Math.max(1,...months.map(x=>Number(x.value||0)));
 const cards=[["Quoted value",money(m.quotedValue),"All current proposal versions"],["Accepted pipeline",money(m.acceptedValue),"Accepted and converted proposals"],["Converted proposals",number(m.convertedCount),"Linked to an invoice"],["Average to acceptance",m.averageDaysToAcceptance===null?"—":number(m.averageDaysToAcceptance)+" days","Recorded response dates"]];
 return <section className="quotation-report-panel" aria-label="Quotation performance report">
  <div className="quotation-report-heading"><div><span>COMMERCIAL PIPELINE</span><h2>Quotation performance</h2><p>{fromDate||toDate?"Filtered by the quotation date range.":"All current quotation versions."}</p></div></div>
  <div className="quotation-report-metrics">{cards.map(([label,value,detail])=><article key={label}><small>{label}</small><strong>{value}</strong><span>{detail}</span></article>)}</div>
  <div className="quotation-report-note"><i className="bi bi-info-circle" aria-hidden="true"/><span>{report.reportingNote}</span></div>
  <div className="quotation-report-grid">
   <section className="quotation-report-card"><h3>Quotation status</h3><p>Current proposals in each stage.</p>
    {statuses.length?statuses.map(item=><div className="quotation-report-status" key={item._id}><div><span>{item._id||"Unspecified"}</span><strong>{number(item.count)} · {money(item.value)}</strong></div><div className="quotation-report-track"><span style={{width:(Number(item.count||0)/maxStatus*100)+"%"}}/></div></div>):<div className="quotation-report-empty">No quotations in this date range.</div>}
   </section>
   <section className="quotation-report-card"><h3>Quoted value by month</h3><p>Proposal value grouped by quotation date.</p>
    {months.length?<div className="quotation-report-months">{months.map(item=><div className="quotation-report-month" key={item._id}><div className="quotation-report-track"><span style={{height:(Number(item.value||0)/maxMonth*100)+"%"}}/></div><strong>{money(item.value)}</strong><small>{item._id}</small></div>)}</div>:<div className="quotation-report-empty">No monthly data yet.</div>}
   </section>
   <section className="quotation-report-card"><h3>Top customers</h3><p>Customers with the highest quoted value.</p><div className="table-responsive"><table className="table table-sm quotation-report-table"><thead><tr><th>Customer</th><th className="text-end">Quotes</th><th className="text-end">Quoted value</th></tr></thead><tbody>{(report.topCustomers||[]).map((item,index)=><tr key={item.customerId||item.name||index}><td>{item.name||"Customer"}</td><td className="text-end">{number(item.count)}</td><td className="text-end">{money(item.value)}</td></tr>)}</tbody></table></div>{!report.topCustomers?.length&&<div className="quotation-report-empty">No customer data yet.</div>}</section>
   <section className="quotation-report-card"><h3>Most quoted items</h3><p>Product and service lines appearing in proposals.</p><div className="table-responsive"><table className="table table-sm quotation-report-table"><thead><tr><th>Item</th><th className="text-end">Quotes</th><th className="text-end">Line value</th></tr></thead><tbody>{(report.topItems||[]).map((item,index)=><tr key={String(item.sku||"")+"-"+String(item.name||index)}><td><strong>{item.name||"Item"}</strong>{item.sku&&<small className="d-block text-secondary">{item.sku}</small>}</td><td className="text-end">{number(item.quotes)}</td><td className="text-end">{money(item.value)}</td></tr>)}</tbody></table></div>{!report.topItems?.length&&<div className="quotation-report-empty">No item data yet.</div>}</section>
  </div>
  <div className="quotation-report-footer"><span>{number(m.totalQuotes)} quotations · {percent(m.acceptanceRate)} acceptance rate · {percent(m.conversionRate)} accepted-to-invoice conversion</span><span>Quotation pipeline only</span></div>
 </section>;
}
