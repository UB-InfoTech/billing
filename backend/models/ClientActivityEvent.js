const mongoose=require("mongoose");

const clientActivityEventSchema=new mongoose.Schema({
 createdBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",required:true},
 clientId:{type:mongoose.Schema.Types.ObjectId,ref:"Client",required:true},
 snapshotId:{type:String,required:true,trim:true,maxlength:64},
 eventId:{type:String,required:true,trim:true,maxlength:500},
 source:{type:String,default:"system",maxlength:80},
 type:{type:String,default:"other",maxlength:100},
 category:{type:String,default:"account",maxlength:80},
 occurredAt:{type:Date,required:true},
 activity:{type:mongoose.Schema.Types.Mixed,required:true},
 expiresAt:{type:Date,required:true}
},{timestamps:false});

clientActivityEventSchema.index(
 {createdBy:1,clientId:1,snapshotId:1,eventId:1},
 {unique:true,name:"unique_customer_activity_snapshot_event"}
);
clientActivityEventSchema.index(
 {createdBy:1,clientId:1,snapshotId:1,occurredAt:-1,eventId:-1},
 {name:"customer_activity_snapshot_keyset"}
);
clientActivityEventSchema.index(
 {expiresAt:1},
 {expireAfterSeconds:0,name:"customer_activity_event_ttl"}
);

module.exports=mongoose.model("ClientActivityEvent",clientActivityEventSchema);
