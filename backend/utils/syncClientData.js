const mongoose = require("mongoose");
const Client = require("../models/Client");
const Order = require("../models/Order2");
const ClientActivity = require("../models/ClientActivity");
const CreditNote = require("../models/CreditNote");
const { resolveClientCreditBalance, buildClientCreditBalanceSyncFilter } = require("./clientCreditBalance");
const { recordFinancialRecoveryIssue } = require("./financialRecovery");

function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function buildClientSummaryLookupFilter(clientId,createdBy){
  if(!mongoose.isValidObjectId(clientId)){
    throw new Error("A valid customer ID is required to refresh customer totals.");
  }
  if(!mongoose.isValidObjectId(createdBy)){
    throw new Error("A valid business owner is required to refresh customer totals.");
  }
  return {_id:String(clientId),createdBy:String(createdBy)};
}


/**
 * Resolve invoice sales using the same precedence as the sales-analytics
 * endpoint. Legacy orders may have roundOffFinalRevenue persisted as 0 even
 * when finalRevenue or totalAmount contains the real total.
 */
function getInvoiceRevenue(order = {}) {
  const roundedRevenue = Number(order.roundOffFinalRevenue);
  if (Number.isFinite(roundedRevenue) && roundedRevenue > 0) {
    return round2(roundedRevenue);
  }

  // totalAmount is the persisted rounded invoice total in this schema.
  // Prefer it to finalRevenue, which is the pre-rounding calculation.
  const totalAmount = Number(order.totalAmount);
  if (Number.isFinite(totalAmount) && totalAmount > 0) {
    return round2(totalAmount);
  }

  const finalRevenue = Number(order.finalRevenue);
  return Number.isFinite(finalRevenue) && finalRevenue > 0
    ? Math.round(finalRevenue)
    : 0;
}

async function syncInvoiceCollectionFollowUps(clientId, createdBy) {
  if(!mongoose.isValidObjectId(clientId)||!mongoose.isValidObjectId(createdBy)){
    return {matchedCount:0,modifiedCount:0};
  }
  const clientObjectId=new mongoose.Types.ObjectId(clientId);
  const ownerObjectId=new mongoose.Types.ObjectId(createdBy);
  const reminderFilter={
    clientId:clientObjectId,createdBy:ownerObjectId,type:"follow_up",
    automationKey:"invoice_collection_reminder",status:"open",
    relatedOrderId:{$type:"objectId"}
  };
  const linkedOrderIds=await ClientActivity.distinct("relatedOrderId",reminderFilter);
  if(!linkedOrderIds.length)return {matchedCount:0,modifiedCount:0};
  const orders=await Order.find({
    _id:{$in:linkedOrderIds},clientId:clientObjectId,createdBy:ownerObjectId
  }).select("_id status dueAmount").lean();
  const orderMap=new Map(orders.map(order=>[String(order._id),order]));
  const idsByReason=new Map();
  for(const orderId of linkedOrderIds){
    const order=orderMap.get(String(orderId));
    const reason=!order
      ?"invoice_unavailable"
      :order.status==="Cancelled"
        ?"invoice_cancelled"
        :Number(order.dueAmount??0)<=0
          ?"invoice_paid"
          :null;
    if(!reason)continue;
    if(!idsByReason.has(reason))idsByReason.set(reason,[]);
    idsByReason.get(reason).push(orderId);
  }
  let matchedCount=0;
  let modifiedCount=0;
  const completedAt=new Date();
  for(const [completionReason,orderIds] of idsByReason){
    const result=await ClientActivity.updateMany({
      ...reminderFilter,relatedOrderId:{$in:orderIds}
    },{$set:{status:"completed",completedAt,completionReason}});
    matchedCount+=Number(result.matchedCount||0);
    modifiedCount+=Number(result.modifiedCount||0);
  }
  return {matchedCount,modifiedCount};
}

async function syncInvoiceCollectionFollowUpsSafely(clientId,createdBy,context="a saved financial transaction"){
  try{
    return await syncInvoiceCollectionFollowUps(clientId,createdBy);
  }catch(error){
    console.error("Invoice collection follow-up refresh failed after "+context+".",error);
    return null;
  }
}

async function syncClientData(clientId, createdBy, attempt = 0) {
  if (!clientId || !mongoose.isValidObjectId(clientId)) return null;

  const client = await Client.findOne(buildClientSummaryLookupFilter(clientId,createdBy))
    .select("_id createdBy creditBalance creditBalanceAdjustment +financialSummaryVersion")
    .lean();
  if (!client) return null;

  const currentSummaryVersion = Number(client.financialSummaryVersion);
  const nextSummaryVersion = Number.isFinite(currentSummaryVersion) && currentSummaryVersion >= 0
    ? currentSummaryVersion + 1
    : 1;

  const [orders, creditRows] = await Promise.all([
    Order.find({ clientId: client._id, createdBy: client.createdBy, status: { $ne: "Cancelled" } })
      .select("orderDate createdAt roundOffFinalRevenue finalRevenue totalAmount paidAmount dueAmount subOrders payments")
      .lean(),
    CreditNote.find({ clientId: client._id, createdBy: client.createdBy, status: "Posted" })
      .select("settlement.customerCreditAmount")
      .lean()
  ]);
  const creditState = resolveClientCreditBalance(client, creditRows);
  const { creditBalance, creditBalanceAdjustment } = creditState;

  if (!orders.length) {
    const updated = await Client.findOneAndUpdate(
      buildClientCreditBalanceSyncFilter(client),
      { $set: {
        orderCount: 0, totalRevenue: 0, lastOrderDate: null, totalPaid: 0,
        pendingPayments: 0, outstanding_balance: 0, averageOrderValue: 0,
        preferredProducts: [], orderFrequency: "Occasional", payments: [], paymentHistory: [],
        creditBalance, creditBalanceAdjustment, financialSummaryVersion: nextSummaryVersion
      }},
      { new: true, runValidators: true }
    ).lean();

    if (updated) return updated;
    if (attempt < 2) return syncClientData(clientId, createdBy, attempt + 1);
    throw new Error("Customer balance changed during summary refresh; retry the refresh.");

  }

  const totalRevenue = round2(orders.reduce((sum, order) => sum + getInvoiceRevenue(order), 0));
  const totalPaid = round2(orders.reduce((s,o)=>s+Number(o.paidAmount||0),0));
  const outstanding = round2(orders.reduce((s,o)=>s+Math.max(0,Number(o.dueAmount||0)),0));

  const counts = new Map();
  for (const order of orders) for (const item of order.subOrders || []) {
    const name=String(item.orderName||item.designNumber||"").trim();
    if(name) counts.set(name,(counts.get(name)||0)+1);
  }
  const preferredProducts=[...counts.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,10).map(([x])=>x);

  let orderFrequency="Occasional";
  if(orders.length>=2){
    const dates=orders.map(o=>new Date(o.orderDate||o.createdAt).getTime()).sort((a,b)=>a-b);
    const spanDays=Math.max(1,(dates.at(-1)-dates[0])/86400000);
    const avgDays=spanDays/Math.max(1,dates.length-1);
    orderFrequency=avgDays<=1.5?"Daily":avgDays<=10?"Weekly":avgDays<=45?"Monthly":"Occasional";
  }

  const paymentHistory=orders.flatMap(o=>(o.payments||[]).map(p=>p._id));
  const lastOrderDate=orders.reduce((latest,o)=>{const d=new Date(o.orderDate||o.createdAt);return !latest||d>latest?d:latest;},null);

  const updated = await Client.findOneAndUpdate(
    buildClientCreditBalanceSyncFilter(client),
    { $set: {
      orderCount:orders.length,totalRevenue,lastOrderDate,totalPaid,
      pendingPayments:outstanding,outstanding_balance:outstanding,
      averageOrderValue:round2(totalRevenue/orders.length),preferredProducts,
      orderFrequency,payments:orders.map(o=>o._id),paymentHistory,
      creditBalance,creditBalanceAdjustment,financialSummaryVersion:nextSummaryVersion
    }},
    {new:true,runValidators:true}
  ).lean();

  if (updated) return updated;
  if (attempt < 2) return syncClientData(clientId, createdBy, attempt + 1);
  throw new Error("Customer balance changed during summary refresh; retry the refresh.");
}

async function syncClientDataSafely(clientId, context = "a saved financial transaction", createdBy = null) {
  const ownerId=mongoose.isValidObjectId(createdBy)?String(createdBy):null;
  try {
    return await syncClientData(clientId,ownerId);
  } catch (firstError) {
    console.error(`Customer totals refresh failed after ${context}; retrying once.`, firstError);
    try {
      return await syncClientData(clientId,ownerId);
    } catch (retryError) {
      // The financial transaction is already saved. Never report it as failed:
      // users might retry it and accidentally create a duplicate payment.
      console.error(`Customer totals refresh still failed after ${context}; recording a recovery issue.`, retryError);

      if (ownerId) {
        await recordFinancialRecoveryIssue({
          createdBy:ownerId,
          operation:"customer-summary-sync",
          summary:"A saved transaction is complete, but customer totals could not be refreshed automatically. Refresh customer totals before relying on this customer's balance.",
          originalError:retryError,
          clientIds:[clientId],
          recoveryFailures:[{
            step:"refresh-customer-financial-summary",
            entityType:"client",
            entityId:String(clientId),
            message:retryError?.message||"Customer totals refresh failed after the automatic retries."
          }]
        });
      } else {
        console.error("[CUSTOMER_SUMMARY_RECOVERY_OWNER_UNAVAILABLE]",JSON.stringify({
          clientId:String(clientId||""),
          context:String(context||"")
        }));
      }
      return null;
    }
  } finally {
    await syncInvoiceCollectionFollowUpsSafely(clientId,ownerId,context);
  }
}

module.exports={
  syncClientData,
  syncClientDataSafely,
  syncInvoiceCollectionFollowUps,
  syncInvoiceCollectionFollowUpsSafely,
  getInvoiceRevenue,
  buildClientSummaryLookupFilter
};
