const mongoose=require("mongoose");

const PAYMENT_METHODS=["Cash","Bank Transfer","UPI","Cheque","Bank"];
const STATUSES=["Pending","In Process","Completed","Cancelled","Dispatched"];
const {buildInvoiceLineFinancials}=require("../utils/orderLineFinancials");

function round2(v){
  return Math.round((Number(v||0)+Number.EPSILON)*100)/100;
}

function calculateFinancials(data){
  const subOrders=Array.isArray(data.subOrders)?data.subOrders:[];
  const discountRate=Math.min(100,Math.max(0,Number(data.discountRate||0)));
  const taxPercentage=Math.min(100,Math.max(0,Number(data.taxPercentage??5)));

  // One cent-accurate calculation is shared by saved invoice totals,
  // line displays, reports and statutory payloads.
  const lineFinancials=buildInvoiceLineFinancials(subOrders,discountRate);
  const base=lineFinancials.subtotal;
  const discount=lineFinancials.discountAmount;
  const totalCost=lineFinancials.taxableTotal;
  const tax=round2(totalCost*taxPercentage/100);
  const shippingCharges=Math.max(0,round2(data.shippingCharges));
  const otherCharges=Math.max(0,round2(data.otherCharges));
  const finalRevenue=round2(totalCost+tax+shippingCharges+otherCharges);
  const rounded=Math.round(finalRevenue);
  const roundOff=round2(rounded-finalRevenue);

  const payments=Array.isArray(data.payments)?data.payments:[];
  const paidAmount=round2(payments.reduce((s,p)=>s+Math.max(0,Number(p.amount||0)),0));
  const creditAppliedAmount=Math.min(
    rounded,
    Math.max(0,round2(Number(data.creditAppliedAmount||0)))
  );
  const customerCreditAppliedAmount=Math.max(0,round2(Number(data.customerCreditAppliedAmount||0)));
  const dueAmount=Math.max(0,round2(rounded-paidAmount-creditAppliedAmount-customerCreditAppliedAmount));

  const paymentStatus=dueAmount<=0
    ?"Paid"
    :(paidAmount+creditAppliedAmount+customerCreditAppliedAmount)>0
      ?"Partial"
      :"Unpaid";

  return {
    discountAmount:discount,
    totalCost,
    taxAmount:tax,
    finalRevenue,
    roundOffFinalRevenue:rounded,
    dueAmount,
    paidAmount,
    creditAppliedAmount,
    customerCreditAppliedAmount,
    paymentStatus,
    totalAmount:rounded,
    roundOff,
    shippingCharges,
    otherCharges,
  };
}

const paymentSchema=new mongoose.Schema({
  _id:{type:mongoose.Schema.Types.ObjectId,auto:true},
  amount:{type:Number,required:true,min:0},
  paymentDate:{type:Date,default:Date.now},
  createdAt:{type:Date,default:Date.now},
  method:{type:String,enum:PAYMENT_METHODS,default:"Cash"},
  amountReference:{type:String,trim:true,default:""},
  processedBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",default:null},
  customFields:{type:Map,of:mongoose.Schema.Types.Mixed,default:{}}
},{_id:false});

const invoiceFinancialSnapshotSchema=new mongoose.Schema({
  invoiceTotal:{type:Number,required:true,min:0},
  clientId:{type:mongoose.Schema.Types.ObjectId,ref:"Client",default:null},
  orderDate:{type:Date,default:null},
  orderNumber:{type:String,trim:true,default:""},
  taxPercentage:{type:Number,default:0,min:0,max:100},
  discountRate:{type:Number,default:0,min:0,max:100},
  shippingCharges:{type:Number,default:0,min:0},
  otherCharges:{type:Number,default:0,min:0}
},{_id:false});

const invoiceFinancialHistorySchema=new mongoose.Schema({
  eventType:{type:String,enum:["created","edited"],required:true},
  effectiveAt:{type:Date,required:true},
  recordedAt:{type:Date,default:Date.now},
  actor:{type:mongoose.Schema.Types.ObjectId,ref:"User",default:null},
  previous:{type:invoiceFinancialSnapshotSchema,default:undefined},
  next:{type:invoiceFinancialSnapshotSchema,required:true},
  reconstructedBaseline:{type:Boolean,default:false}
},{_id:false});

const paymentAuditSnapshotSchema=new mongoose.Schema({
  amount:{type:Number,required:true,min:0},
  paymentDate:{type:Date,default:null},
  method:{type:String,enum:PAYMENT_METHODS,default:"Cash"},
  amountReference:{type:String,trim:true,default:""},
  processedBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",default:null},
  customFields:{type:Map,of:mongoose.Schema.Types.Mixed,default:undefined}
},{_id:false});

const paymentHistorySchema=new mongoose.Schema({
  action:{type:String,enum:["added","edited","deleted"],required:true},
  paymentId:{type:mongoose.Schema.Types.ObjectId,required:true},
  effectiveAt:{type:Date,required:true},
  recordedAt:{type:Date,default:Date.now},
  actor:{type:mongoose.Schema.Types.ObjectId,ref:"User",default:null},
  before:{type:paymentAuditSnapshotSchema,default:undefined},
  after:{type:paymentAuditSnapshotSchema,default:undefined},
  invoiceDueBefore:{type:Number,min:0,default:null},
  invoiceDueAfter:{type:Number,min:0,default:null}
},{_id:false});

const customerCreditHistorySchema=new mongoose.Schema({
  action:{type:String,enum:["applied","reversed"],required:true},
  amount:{type:Number,required:true,min:0},
  requestId:{type:String,trim:true,default:undefined,maxlength:100},
  operationId:{type:String,trim:true,default:undefined,maxlength:64},
  effectiveAt:{type:Date,required:true},
  recordedAt:{type:Date,default:Date.now},
  actor:{type:mongoose.Schema.Types.ObjectId,ref:"User",default:null},
  clientId:{type:mongoose.Schema.Types.ObjectId,ref:"Client",default:null},
  reason:{type:String,trim:true,default:"",maxlength:160},
  walletBalanceAfter:{type:Number,default:null,min:0}
},{_id:false});

const subOrderSchema=new mongoose.Schema({
  productId:{type:mongoose.Schema.Types.ObjectId,ref:"Product",default:null},
  designNumber:{type:String,trim:true,default:""},
  orderName:{type:String,trim:true,default:""},
  hsnCode:{type:Number,default:null},
  qtyUnit:{type:String,trim:true,default:"PCS"},
  quantity:{type:Number,default:0,min:0},
  cut:{type:Number,default:0,min:0},
  MTR:{type:Number,default:0,min:0},
  unitPrice:{type:Number,default:0,min:0},
  shortPcs:{type:Number,default:0,min:0},
  customFields:{type:Map,of:mongoose.Schema.Types.Mixed,default:{}},
},{_id:true});

const orderSchema=new mongoose.Schema({
  orderNumber:{type:String,trim:true,index:true},
  sourceQuotationId:{type:mongoose.Schema.Types.ObjectId,ref:"Quotation",default:null},
  challanNumber:{type:String,trim:true,default:""},
  lrNo:{type:String,trim:true,default:""},
  orderDate:{type:Date,default:Date.now,index:true},
  subOrders:{type:[subOrderSchema],default:[]},
  Address:{type:String,default:""},
  State:{type:String,default:""},
  City:{type:String,default:""},
  pinCode:{type:String,default:""},
  stateCode:{type:String,default:""},
  clientId:{type:mongoose.Schema.Types.ObjectId,ref:"Client",default:null,index:true},
  gstNumber:{type:String,trim:true,default:""},
  companyName:{type:String,trim:true,default:""},
  status:{type:String,enum:STATUSES,default:"Pending",index:true},
  paymentTerms:{type:String,enum:["30","60","90","Advance"],default:"30"},
  statusHistory:[{status:{type:String,enum:STATUSES},timestamp:{type:Date,default:Date.now}}],
  paymentStatus:{type:String,enum:["Unpaid","Partial","Paid"],default:"Unpaid",index:true},
  payments:{type:[paymentSchema],default:[]},
  paymentHistory:{type:[paymentHistorySchema],default:[]},
  financialHistory:{type:[invoiceFinancialHistorySchema],default:[]},
  taxPercentage:{type:Number,default:5,min:0,max:100},
  shippingCharges:{type:Number,default:0,min:0},
  otherCharges:{type:Number,default:0,min:0},
  taxAmount:{type:Number,default:0,min:0},
  discountRate:{type:Number,default:0,min:0,max:100},
  discountAmount:{type:Number,default:0,min:0},
  totalCost:{type:Number,default:0,min:0},
  paidAmount:{type:Number,default:0,min:0},
  dueAmount:{type:Number,default:0,min:0},
  totalAmount:{type:Number,default:0,min:0},
  finalRevenue:{type:Number,default:0,min:0},
  roundOffFinalRevenue:{type:Number,default:0,min:0},
  roundOff:{type:Number,default:0},
  creditAppliedAmount:{type:Number,default:0,min:0},
  customerCreditAppliedAmount:{type:Number,default:0,min:0},
  customerCreditHistory:{type:[customerCreditHistorySchema],default:[]},
  creditNoteCount:{type:Number,default:0,min:0},
  creditNoteMutationId:{type:String,trim:true,default:"",maxlength:64,select:false},
  lastPaymentDate:{type:Date,default:null},
  note:{type:String,trim:true,default:""},
  customFields:{type:Map,of:mongoose.Schema.Types.Mixed,default:{}},
  netProfit:{type:Number,default:0},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",required:true,index:true},
  ewbDetails:{
    ewbNo:{type:String,default:""},
    ewbDate:{type:String,default:""},
    validTill:{type:String,default:""},
    alert:{type:String,default:""},
    status:{type:String,default:null},
    customFields:{type:Map,of:mongoose.Schema.Types.Mixed,default:{}},
  },
},{timestamps:true});

orderSchema.index({createdBy:1,orderDate:-1});
orderSchema.index({createdBy:1,status:1,paymentStatus:1});
orderSchema.index({createdBy:1,clientId:1,orderDate:-1});
orderSchema.index(
  {createdBy:1,"customerCreditHistory.requestId":1},
  {
    unique:true,
    name:"unique_customer_wallet_request_per_business",
    partialFilterExpression:{"customerCreditHistory.requestId":{$type:"string"}}
  }
);
orderSchema.index(
  {createdBy:1,"customerCreditHistory.operationId":1},
  {
    unique:true,
    name:"unique_customer_wallet_operation_per_business",
    partialFilterExpression:{"customerCreditHistory.operationId":{$type:"string"}}
  }
);
orderSchema.index({createdBy:1,"subOrders.productId":1,orderDate:-1});
orderSchema.index({createdBy:1,orderNumber:1});
orderSchema.index(
  {createdBy:1,sourceQuotationId:1},
  {unique:true,name:"unique_invoice_source_quotation_per_business",partialFilterExpression:{sourceQuotationId:{$type:"objectId"}}}
);
orderSchema.index({createdBy:1,"financialHistory.previous.clientId":1,orderDate:1,createdAt:1},{name:"stmt_prev_customer_history"});
orderSchema.index({createdBy:1,"financialHistory.next.clientId":1,orderDate:1,createdAt:1},{name:"stmt_next_customer_history"});
orderSchema.index({createdBy:1,clientId:1,updatedAt:-1,createdAt:-1},{name:"timeline_customer_updated"});
orderSchema.index({createdBy:1,"financialHistory.previous.clientId":1,updatedAt:-1,createdAt:-1},{name:"timeline_previous_customer_updated"});
orderSchema.index({createdBy:1,"financialHistory.next.clientId":1,updatedAt:-1,createdAt:-1},{name:"timeline_next_customer_updated"});

function applyFinancials(doc){
  const calc=calculateFinancials(doc);
  Object.assign(doc,calc);
  if(!Array.isArray(doc.statusHistory))doc.statusHistory=[];
  if(!doc.statusHistory.length)doc.statusHistory.push({status:doc.status,timestamp:new Date()});
}

orderSchema.pre("save",function(next){
  try{applyFinancials(this);next();}catch(err){next(err);}
});

orderSchema.pre("findOneAndUpdate",async function(next){
  try{
    // Middleware recalculates payment and due fields from the current invoice.
    // In a transaction, this read must use the same session as the write so the
    // calculation cannot be based on a different snapshot.
    const currentQuery=this.model.findOne(this.getQuery());
    const session=this.getOptions().session;
    if(session)currentQuery.session(session);
    const current=await currentQuery.lean();
    if(!current)return next();

    const update=this.getUpdate()||{};
    const set={...(update.$set||{})};
    const merged={...current,...set};

    if(update.$push?.payments?.$each)merged.payments=[...(current.payments||[]),...(update.$push.payments.$each||[])];
    else if(update.$push?.payments)merged.payments=[...(current.payments||[]),update.$push.payments];

    if(update.$pull?.payments)merged.payments=(current.payments||[]).filter(p=>String(p._id)!==String(update.$pull.payments._id||update.$pull.payments));

    const calc=calculateFinancials(merged);
    this.setUpdate({...update,$set:{...set,...calc}});
    next();
  }catch(err){next(err);}
});

orderSchema.statics.calculateFinancials=calculateFinancials;
orderSchema.statics.round2=round2;

module.exports=mongoose.model("Order2",orderSchema);
