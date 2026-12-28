const mongoose=require("mongoose");

const pendingStockMutationSchema=new mongoose.Schema({
  operationId:{type:String,required:true,trim:true,maxlength:64},
  quantityChange:{type:Number,required:true},
  quantityBefore:{type:Number,required:true,min:0},
  quantityAfter:{type:Number,required:true,min:0},
  activateTracking:{type:Boolean,default:false},
  previousTrackInventory:{type:Boolean,default:false},
  previousStockUnit:{type:String,enum:["PCS","MTR"],default:"PCS"},
  previousTrackInventoryStartedAt:{type:Date,default:null},
  previousLastStockMutationId:{type:String,default:"",maxlength:64}
},{_id:false});

const ProductSchema=new mongoose.Schema({
  productName:{type:String,required:true,trim:true},
  productCode:{type:String,required:true,uppercase:true,trim:true,index:true},
  description:{type:String,trim:true,default:""},
  rate:{type:Number,required:true,min:0},
  quantity:{type:Number,default:0,min:0},
  stockUnit:{type:String,enum:["PCS","MTR"],default:"PCS"},
  trackInventory:{type:Boolean,default:false},
  trackInventoryStartedAt:{type:Date,default:null},
  pendingStockMutations:{type:[pendingStockMutationSchema],default:[],select:false},
  lastStockMutationId:{type:String,trim:true,default:"",maxlength:64,select:false},
  minStock:{type:Number,default:0,min:0},
  serialNumber:{type:String,sparse:true,trim:true},
  designNo:{type:String,sparse:true,trim:true},
  purchaseDate:{type:Date,default:null},
  purchasePrice:{type:Number,default:0,min:0},
  images:[{type:String}],
  barcode:{type:String,trim:true,index:true},
  customFields:{type:Map,of:mongoose.Schema.Types.Mixed,default:{}},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:"User",required:true,index:true}
},{timestamps:true});

ProductSchema.index({createdBy:1,productName:1});
ProductSchema.index({createdBy:1,designNo:1});
ProductSchema.index({createdBy:1,quantity:1});
// Product identifiers are unique within a business account, not globally.
ProductSchema.index({createdBy:1,productCode:1},{unique:true,name:"createdBy_1_productCode_1"});
ProductSchema.index({createdBy:1,serialNumber:1},{unique:true,partialFilterExpression:{serialNumber:{$type:"string"}},name:"createdBy_1_serialNumber_1"});
ProductSchema.index({createdBy:1,barcode:1},{unique:true,partialFilterExpression:{createdBy:{$type:"objectId"},barcode:{$type:"string",$gt:""}},name:"createdBy_1_barcode_1"});

module.exports=mongoose.model("Product",ProductSchema);
