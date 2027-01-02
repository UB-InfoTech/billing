const mongoose=require("mongoose");

const clientActivityFeedSnapshotSchema=new mongoose.Schema({
 createdBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",required:true},
 clientId:{type:mongoose.Schema.Types.ObjectId,ref:"Client",required:true},
 snapshotId:{type:String,required:true,trim:true,maxlength:64},
 status:{type:String,enum:["building","ready"],default:"building",required:true},
 sourceWindow:{type:Number,required:true,min:1},
 categoryFilter:{type:String,enum:["all","interaction","billing","opportunity","follow_up","finance"],required:true},
 activityMode:{type:String,enum:["timeline","activities"],required:true},
 sourceTruncated:{type:Boolean,default:false},
 totalEvents:{type:Number,default:0,min:0},
 expiresAt:{type:Date,required:true}
},{timestamps:true});

clientActivityFeedSnapshotSchema.index(
 {createdBy:1,clientId:1,snapshotId:1},
 {unique:true,name:"unique_customer_activity_snapshot"}
);
clientActivityFeedSnapshotSchema.index(
 {expiresAt:1},
 {expireAfterSeconds:0,name:"customer_activity_snapshot_ttl"}
);

module.exports=mongoose.model("ClientActivityFeedSnapshot",clientActivityFeedSnapshotSchema);
