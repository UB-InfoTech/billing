const mongoose=require("mongoose");

const calendarEventSchema=new mongoose.Schema({
  title:{type:String,required:true,trim:true,maxlength:200},
  start:{type:Date,required:true},
  end:{type:Date,required:true},
  color:{type:String,default:"#3788d8",trim:true,maxlength:20},
  clientId:{type:mongoose.Schema.Types.ObjectId,ref:"Client",default:null,index:true},
  relatedActivityId:{type:mongoose.Schema.Types.ObjectId,ref:"ClientActivity",default:null},
  relatedQuotationId:{type:mongoose.Schema.Types.ObjectId,ref:"Quotation",default:null},
  status:{type:String,enum:["open","completed","cancelled"],default:"open"},
  customFields:{type:Map,of:mongoose.Schema.Types.Mixed,default:{}},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",required:true,index:true}
},{timestamps:true});

calendarEventSchema.index({createdBy:1,start:1});
calendarEventSchema.index({createdBy:1,clientId:1,start:1});
calendarEventSchema.index({createdBy:1,relatedActivityId:1},{unique:true,name:"one_calendar_event_per_client_activity",partialFilterExpression:{relatedActivityId:{$type:"objectId"}}});

module.exports=mongoose.model("Calendar",calendarEventSchema);
