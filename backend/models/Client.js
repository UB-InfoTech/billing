const mongoose = require("mongoose");

const creditBalanceHistorySchema = new mongoose.Schema({
  amount: { type: Number, required: true },
  balanceAfter: { type: Number, required: true, min: 0 },
  effectiveAt: { type: Date, required: true, default: Date.now },
  reason: { type: String, trim: true, maxlength: 160, default: "Manual adjustment" }
}, { _id: false });

const creditBalanceMutationHistorySchema = new mongoose.Schema({
  operationId: { type: String, required: true, trim: true, maxlength: 64 },
  requestId: { type: String, required: true, trim: true, maxlength: 100 },
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "Order2", required: true },
  creditNoteId: { type: mongoose.Schema.Types.ObjectId, ref: "CreditNote", default: null },
  action: { type: String, enum: ["apply", "reverse", "compensate"], required: true },
  status: { type: String, enum: ["applied", "compensated"], default: "applied" },
  amount: { type: Number, required: true, min: 0.01 },
  walletDelta: { type: Number, required: true },
  appliedDelta: { type: Number, required: true },
  balanceBefore: { type: Number, min: 0, default: null },
  balanceAfter: { type: Number, min: 0, default: null },
  reason: { type: String, trim: true, maxlength: 160, default: "" },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  compensatesOperationId: { type: String, trim: true, maxlength: 64, default: "" },
  effectiveAt: { type: Date, required: true, default: Date.now }
}, { _id: false });

const ClientSchema = new mongoose.Schema({
  name:{type:String,trim:true,default:""},
  email:{type:String,trim:true,lowercase:true,default:""},
  phone:{type:String,trim:true,default:""},
  address:{type:String,trim:true,default:""},
  state:{type:String,trim:true,default:""},
  city:{type:String,trim:true,default:""},
  pinCode:{type:String,trim:true,default:""},
  stateCode:{type:String,trim:true,default:""},
  gstNumber:{type:String,trim:true,uppercase:true,default:""},
  companyName:{type:String,trim:true,default:""},
  businessType:{type:String,enum:["Retail","Wholesale","Manufacturer","Trader","Supplier","Other",""],default:""},
  orderCount:{type:Number,default:0,min:0},
  totalRevenue:{type:Number,default:0,min:0},
  lastOrderDate:{type:Date,default:null},
  totalPaid:{type:Number,default:0,min:0},
  payments:[{type:mongoose.Schema.Types.ObjectId,ref:"Order2"}],
  paymentHistory:[{type:mongoose.Schema.Types.ObjectId}],
  pendingPayments:{type:Number,default:0,min:0},
  outstanding_balance:{type:Number,default:0,min:0},
  creditBalance:{type:Number,default:0,min:0},
  // Customer wallet credit already allocated to active invoice balances.
  creditBalanceApplied:{type:Number,default:0,min:0},
  // Manual adjustments are kept separately from posted Credit Note credits.
  creditBalanceAdjustment:{type:Number,default:0},
  // Dated manual changes to the separate customer-credit wallet.
  creditBalanceHistory:{type:[creditBalanceHistorySchema],default:[]},
  // Request-scoped markers let standalone MongoDB workflows verify a wallet
  // mutation after an ambiguous write acknowledgement without guessing from balance values.
  creditBalanceMutationHistory:{type:[creditBalanceMutationHistorySchema],default:[]},
  creditBalanceCompensatedOperationIds:{type:[{type:String,trim:true,maxlength:64}],default:[]},
  // Optimistic concurrency token for derived customer summaries.
  financialSummaryVersion:{type:Number,default:0,min:0,select:false},
  paymentTerms:{type:String,enum:["30","60","90","Advance"],default:"30"},
  loyaltyPoints:{type:Number,default:0,min:0},
  discountRate:{type:Number,default:0,min:0,max:100},
  averageOrderValue:{type:Number,default:0,min:0},
  preferredProducts:[{type:String}],
  orderFrequency:{type:String,enum:["Daily","Weekly","Monthly","Occasional"],default:"Occasional"},
  accountStatus:{type:String,enum:["Active","Inactive"],default:"Active"},
  notes:{type:String,trim:true,default:""},
  customFields:{type:Map,of:mongoose.Schema.Types.Mixed,default:{}},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",required:true,index:true}
},{timestamps:true});

ClientSchema.index({createdBy:1,companyName:1});
ClientSchema.index({createdBy:1,gstNumber:1});
ClientSchema.index({createdBy:1,accountStatus:1});
ClientSchema.index({createdBy:1,createdAt:-1});
ClientSchema.index(
  {createdBy:1,"creditBalanceMutationHistory.operationId":1},
  {
    unique:true,
    name:"unique_customer_wallet_operation_per_business",
    partialFilterExpression:{"creditBalanceMutationHistory.operationId":{$type:"string"}}
  }
);

module.exports=mongoose.model("Client",ClientSchema);
