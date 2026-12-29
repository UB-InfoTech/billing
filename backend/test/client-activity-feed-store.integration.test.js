const test=require("node:test");
const assert=require("node:assert/strict");
const mongoose=require("mongoose");

const mongoUri=process.env.MONGO_URI;
const ClientActivityFeedSnapshot=require("../models/ClientActivityFeedSnapshot");
const ClientActivityEvent=require("../models/ClientActivityEvent");
const {createClientActivitySnapshot,readClientActivitySnapshotPage}=require("../utils/clientActivityFeedStore");
const {decodeClientActivityCursor}=require("../utils/clientActivityTimeline");

test("customer activity snapshots provide stable tenant-scoped keyset pages",{
 skip:!mongoUri?"Set MONGO_URI to run activity feed snapshot integration tests.":false
},async()=>{
 const createdBy=new mongoose.Types.ObjectId();
 const anotherOwner=new mongoose.Types.ObjectId();
 const clientId=new mongoose.Types.ObjectId();
 const now=new Date();
 let snapshot;
 try{
  await mongoose.connect(mongoUri,{serverSelectionTimeoutMS:10000});
  await Promise.all([ClientActivityFeedSnapshot.init(),ClientActivityEvent.init()]);
  snapshot=await createClientActivitySnapshot({
   createdBy,clientId,sourceWindow:1000,categoryFilter:"all",activityMode:"timeline",sourceTruncated:true,now,
   activities:[
    {id:"manual-event-2",source:"manual",type:"call",category:"interaction",title:"Event 2",occurredAt:now},
    {id:"manual-event-A",source:"manual",type:"call",category:"interaction",title:"Event A",occurredAt:now},
    {id:"manual-event-10",source:"manual",type:"call",category:"interaction",title:"Event 10",occurredAt:new Date(now.getTime()-1000)},
    {id:"manual-event-B",source:"manual",type:"call",category:"interaction",title:"Event B",occurredAt:now}
   ]
  });
  const first=await readClientActivitySnapshotPage({
   createdBy,clientId,limit:2,now,
   cursorState:{asOf:now,beforeAt:null,beforeId:"",sourceWindow:1000,categoryFilter:"all",activityMode:"timeline",snapshotId:snapshot.snapshotId}
  });
  assert.equal(first.activities.length,2);
  assert.equal(first.hasMore,true);
  const decoded=decodeClientActivityCursor(first.nextCursor);
  assert.equal(decoded.snapshotId,snapshot.snapshotId);
  const second=await readClientActivitySnapshotPage({
   createdBy,clientId,limit:2,now,cursorState:decoded
  });
  assert.equal(second.activities.length,2);
  assert.equal(second.hasMore,false);
  assert.equal(second.historyWindowLimited,true);
  assert.ok(second.expandCursor);
  const ids=[...first.activities,...second.activities].map(item=>item.id);
  assert.equal(new Set(ids).size,4);
  assert.deepEqual(ids,[
   "manual-event-B","manual-event-A","manual-event-2","manual-event-10"
  ]);
  const anotherTenantPage=await readClientActivitySnapshotPage({
   createdBy:anotherOwner,clientId,limit:2,now,cursorState:decoded
  });
  assert.equal(anotherTenantPage,null);
  const mismatchedFilter=await readClientActivitySnapshotPage({
   createdBy,clientId,limit:2,now,cursorState:{...decoded,categoryFilter:"finance"}
  });
  assert.equal(mismatchedFilter,null,"A cursor must not switch the category of its saved snapshot.");
  const mismatchedMode=await readClientActivitySnapshotPage({
   createdBy,clientId,limit:2,now,cursorState:{...decoded,activityMode:"activities"}
  });
  assert.equal(mismatchedMode,null,"A cursor must not switch the mode of its saved snapshot.");
  const expired=await readClientActivitySnapshotPage({
   createdBy,clientId,limit:2,
   now:new Date(now.getTime()+3*60*60*1000),cursorState:decoded
  });
  assert.equal(expired,null);
 }finally{
  if(mongoose.connection.readyState===1){
   if(snapshot?.snapshotId){
    await Promise.all([
     ClientActivityEvent.deleteMany({createdBy,clientId,snapshotId:snapshot.snapshotId}),
     ClientActivityFeedSnapshot.deleteMany({createdBy,clientId,snapshotId:snapshot.snapshotId})
    ]);
   }
   await mongoose.disconnect();
  }
 }
});
