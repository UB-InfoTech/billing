const crypto=require("crypto");
const ClientActivityFeedSnapshot=require("../models/ClientActivityFeedSnapshot");
const ClientActivityEvent=require("../models/ClientActivityEvent");
const {encodeClientActivityCursor,ACTIVITY_SOURCE_WINDOW_MAX,ACTIVITY_SOURCE_WINDOW_STEP}=require("./clientActivityTimeline");

const SNAPSHOT_TTL_MS=2*60*60*1000;
const EVENT_INSERT_BATCH_SIZE=500;

async function createClientActivitySnapshot({
 createdBy,clientId,activities=[],sourceWindow,categoryFilter="all",activityMode="timeline",sourceTruncated=false,now=new Date()
}){
 const snapshotId=crypto.randomUUID();
 const expiresAt=new Date(now.getTime()+SNAPSHOT_TTL_MS);
 const deduplicated=new Map();
 for(const activity of activities){
  const eventId=String(activity?.id||"").trim();
  const occurredAt=activity?.occurredAt?new Date(activity.occurredAt):null;
  if(!eventId||eventId.length>500||!occurredAt||Number.isNaN(occurredAt.getTime()))continue;
  deduplicated.set(eventId,{...activity,id:eventId,occurredAt});
 }
 const snapshot=await ClientActivityFeedSnapshot.create({
  createdBy,clientId,snapshotId,status:"building",sourceWindow,
  categoryFilter,activityMode,
  sourceTruncated:Boolean(sourceTruncated),totalEvents:deduplicated.size,expiresAt
 });
 const rows=[...deduplicated.values()].map(activity=>({
  createdBy,clientId,snapshotId,eventId:activity.id,
  source:activity.source||"system",type:activity.type||"other",
  category:activity.category||"account",occurredAt:activity.occurredAt,
  activity,expiresAt
 }));
 try{
  for(let index=0;index<rows.length;index+=EVENT_INSERT_BATCH_SIZE){
   await ClientActivityEvent.insertMany(rows.slice(index,index+EVENT_INSERT_BATCH_SIZE),{ordered:true});
  }
  const published=await ClientActivityFeedSnapshot.updateOne(
   {_id:snapshot._id,status:"building"},
   {$set:{status:"ready",totalEvents:rows.length}}
  );
  if(published.matchedCount!==1)throw new Error("Customer activity snapshot could not be published.");
  return {...snapshot.toObject(),status:"ready",totalEvents:rows.length};
 }catch(error){
  await Promise.allSettled([
   ClientActivityEvent.deleteMany({createdBy,clientId,snapshotId}),
   ClientActivityFeedSnapshot.deleteOne({_id:snapshot._id})
  ]);
  throw error;
 }
}

async function readClientActivitySnapshotPage({createdBy,clientId,cursorState,limit=100,now=new Date()}){
 const snapshotId=String(cursorState?.snapshotId||"");
 if(!snapshotId)return null;
 const snapshot=await ClientActivityFeedSnapshot.findOne({
  createdBy,clientId,snapshotId,status:"ready",expiresAt:{$gt:now}
 }).lean();
 if(!snapshot)return null;
 if(snapshot.categoryFilter!==cursorState.categoryFilter||snapshot.activityMode!==cursorState.activityMode)return null;
 if(Number(snapshot.sourceWindow)!==Number(cursorState.sourceWindow))return null;

 const query={createdBy,clientId,snapshotId,expiresAt:{$gt:now}};
 const beforeAt=cursorState.beforeAt?new Date(cursorState.beforeAt):null;
 const beforeId=String(cursorState.beforeId||"");
 if(beforeAt){
  query.$or=[
   {occurredAt:{$lt:beforeAt}},
   {occurredAt:beforeAt,eventId:{$lt:beforeId}}
  ];
 }
 const pageSize=Math.min(200,Math.max(1,Math.floor(Number(limit)||100)));
 const rows=await ClientActivityEvent.find(query)
  .sort({occurredAt:-1,eventId:-1})
  .limit(pageSize+1)
  .lean();
 const hasMore=rows.length>pageSize;
 const pageRows=rows.slice(0,pageSize);
 const activities=pageRows.map(row=>row.activity);
 const last=pageRows[pageRows.length-1];
 const baseCursor={
  asOf:cursorState.asOf,beforeAt:last?.occurredAt||beforeAt,
  beforeId:last?.eventId||beforeId,sourceWindow:snapshot.sourceWindow,
  categoryFilter:cursorState.categoryFilter,activityMode:cursorState.activityMode,
  snapshotId
 };
 const nextCursor=hasMore?encodeClientActivityCursor(baseCursor):null;
 const historyWindowLimited=!hasMore&&snapshot.sourceTruncated;
 const expandCursor=historyWindowLimited&&snapshot.sourceWindow<ACTIVITY_SOURCE_WINDOW_MAX
  ?encodeClientActivityCursor({
   asOf:cursorState.asOf,beforeAt:null,beforeId:"",
   sourceWindow:Math.min(ACTIVITY_SOURCE_WINDOW_MAX,snapshot.sourceWindow+ACTIVITY_SOURCE_WINDOW_STEP),
   categoryFilter:cursorState.categoryFilter,activityMode:cursorState.activityMode
  }):null;
 return {
  activities,total:snapshot.totalEvents,hasMore,nextCursor,
  historyWindowLimited,expandCursor,
  historyWindowLimitReached:Boolean(historyWindowLimited&&!expandCursor)
 };
}

module.exports={createClientActivitySnapshot,readClientActivitySnapshotPage,SNAPSHOT_TTL_MS};
