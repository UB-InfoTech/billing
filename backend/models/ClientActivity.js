const mongoose=require("mongoose");

const clientActivitySchema=new mongoose.Schema({
  clientId:{type:mongoose.Schema.Types.ObjectId,ref:"Client",required:true,index:true},
  relatedOrderId:{type:mongoose.Schema.Types.ObjectId,ref:"Order2",default:null,index:true},
  relatedQuotationId:{type:mongoose.Schema.Types.ObjectId,ref:"Quotation",default:null,index:true},
  relatedCalendarEventId:{type:mongoose.Schema.Types.ObjectId,ref:"Calendar",default:null},
  automationKey:{type:String,enum:["invoice_collection_reminder"],default:null},
  completionReason:{type:String,enum:["invoice_paid","invoice_cancelled","invoice_unavailable"],default:null},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",required:true,index:true},
  type:{type:String,enum:["note","call","email","meeting","follow_up","task","whatsapp","profile_update","other"],required:true},
  subject:{type:String,required:true,trim:true,maxlength:160},
  description:{type:String,trim:true,default:"",maxlength:4000},
  occurredAt:{type:Date,required:true,default:Date.now},
  dueAt:{type:Date,default:null},
  status:{type:String,enum:["open","completed","cancelled"],default:"completed"},
  completedAt:{type:Date,default:null}
},{timestamps:true});

clientActivitySchema.index({createdBy:1,clientId:1,occurredAt:-1});
clientActivitySchema.index({createdBy:1,clientId:1,status:1,dueAt:1});
clientActivitySchema.index({createdBy:1,type:1,dueAt:1,status:1});
clientActivitySchema.index({createdBy:1,relatedQuotationId:1,dueAt:1,status:1},{name:"quotation_follow_up_queue"});
clientActivitySchema.index(
  {createdBy:1,relatedOrderId:1,automationKey:1},
  {
    unique:true,
    name:"uniq_open_invoice_collection_reminder",
    partialFilterExpression:{
      automationKey:"invoice_collection_reminder",
      status:"open",
      relatedOrderId:{$type:"objectId"}
    }
  }
);

module.exports=mongoose.model("ClientActivity",clientActivitySchema);
