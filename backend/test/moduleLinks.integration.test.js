const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const mongoose=require("mongoose");
const jwt=require("jsonwebtoken");

process.env.JWT_SECRET ||= "module-links-integration-tests-only-secret";
const app=require("../server");
const Product=require("../models/Product");
const Order=require("../models/Order2");
const Client=require("../models/Client");
const Deal=require("../models/Deal");
const DealActivity=require("../models/DealActivity");
const ClientActivity=require("../models/ClientActivity");
const {DEFAULT_DEAL_STAGES}=require("../utils/dealPipeline");

const mongoUri=process.env.MONGO_URI;

test("linked module records remain owner-scoped and appear in customer/product views",{
 skip:!mongoUri?"Set MONGO_URI to run module linking integration tests.":false
},async()=>{
 let server,ownerId,otherOwnerId,clientId,productId,unitProductId,orderId,dealId;
 try{
  await mongoose.connect(mongoUri,{serverSelectionTimeoutMS:10000});
  await Promise.all([
   Product.init(),Order.init(),Client.init(),Deal.init(),
   DealActivity.init(),ClientActivity.init()
  ]);
  ownerId=new mongoose.Types.ObjectId();
  otherOwnerId=new mongoose.Types.ObjectId();
  const ownerToken=jwt.sign({user:{id:String(ownerId)}},process.env.JWT_SECRET);
  const otherToken=jwt.sign({user:{id:String(otherOwnerId)}},process.env.JWT_SECRET);
  const suffix=crypto.randomBytes(5).toString("hex");
  const client=await Client.create({
   name:"Linked customer "+suffix,
   companyName:"Linked business "+suffix,
   phone:"9876543210",
   createdBy:ownerId
  });
  clientId=client._id;
  const product=await Product.create({
   productName:"Linked product "+suffix,
   productCode:"LP"+suffix.toUpperCase(),
   rate:125,
   quantity:40,
   createdBy:ownerId
  });
  productId=product._id;
  const unitProduct=await Product.create({
   productName:"Meter product "+suffix,
   productCode:"MP"+suffix.toUpperCase(),
   rate:250,
   quantity:12,
   stockUnit:"MTR",
   trackInventory:true,
   minStock:15,
   designNo:"DES-"+suffix.toUpperCase(),
   barcode:"BAR-"+suffix.toUpperCase(),
   createdBy:ownerId
  });
  unitProductId=unitProduct._id;
  const order=await Order.create({
   orderNumber:"LINK-"+suffix.toUpperCase(),
   orderDate:new Date(),
   clientId,
   companyName:client.companyName,
   status:"Pending",
   taxPercentage:5,
   discountRate:0,
   subOrders:[{
    productId,
    orderName:product.productName,
    designNumber:"DL-"+suffix,
    qtyUnit:"PCS",
    quantity:3,
    unitPrice:125
   }],
   createdBy:ownerId
  });
  orderId=order._id;

  const stage=DEFAULT_DEAL_STAGES.find(item=>item.outcome==="open");
  assert.ok(stage,"An open sales stage should be available.");
  const deal=await Deal.create({
   title:"Linked opportunity "+suffix,
   clientId,
   contactName:client.name,
   value:50000,
   stageKey:stage.key,
   status:"open",
   probability:stage.probability,
   createdBy:ownerId,
   stageHistory:[{
    stageKey:stage.key,
    stageLabel:stage.label,
    previousStageKey:"",
    enteredAt:new Date(),
    changedBy:ownerId
   }]
  });
  dealId=deal._id;
  const dealActivity=await DealActivity.create({
   dealId:deal._id,
   createdBy:ownerId,
   type:"follow_up",
   subject:"Call about sample approval",
   description:"Discuss the sample before preparing the next quotation.",
   occurredAt:new Date(),
   dueAt:new Date(Date.now()+60*60*1000),
   status:"open"
  });

  server=app.listen(0,"127.0.0.1");
  await new Promise((resolve,reject)=>{
   server.once("listening",resolve);server.once("error",reject);
  });
  const base="http://127.0.0.1:"+server.address().port+"/api";
  const request=async(path,token=ownerToken,options={})=>{
   const response=await fetch(base+path,{
    ...options,
    headers:{...(options.headers||{}),"x-auth-token":token}
   });
   const body=await response.text();
   let payload;
   try{payload=body?JSON.parse(body):null;}catch{payload=body;}
   return {response,payload};
  };

  const paymentResult=await request("/order/orders/"+orderId+"/pay",ownerToken,{
   method:"POST",
   headers:{"content-type":"application/json"},
   body:JSON.stringify({amount:10.25,method:"UPI",paymentDate:new Date().toISOString()})
  });
  assert.equal(paymentResult.response.status,200,JSON.stringify(paymentResult.payload));
  assert.equal(paymentResult.payload.success,true);
  assert.equal(Number(paymentResult.payload.payment?.amount),10.25);
  assert.ok(paymentResult.payload.payment?._id,"The payment response should include the ID needed to open its receipt.");
  assert.ok(
   (paymentResult.payload.order?.payments||[]).some(item=>String(item._id)===String(paymentResult.payload.payment._id)),
   "The returned receipt payment should be present in the saved invoice history."
  );

  const receiptPath="/order/"+orderId+"/payments/"+paymentResult.payload.payment._id+"/invoice";
  const receipt=await request(receiptPath);
  assert.equal(receipt.response.status,200,JSON.stringify(receipt.payload));
  assert.match(receipt.response.headers.get("content-type")||"",/text\/html/i);
  assert.match(receipt.payload,/PAYMENT RECEIPT/);
  assert.match(receipt.payload,/Receipt No\. RCPT-[A-F0-9]{8}/);
  assert.ok(receipt.payload.includes("Linked business "+suffix),"The receipt should identify the customer on the invoice.");
  assert.ok(receipt.payload.includes("₹ 10.25"),"The receipt should show the received amount with currency.");
  const hiddenReceipt=await request(receiptPath,otherToken);
  assert.equal(hiddenReceipt.response.status,404,"A different business account must not open this receipt.");

  const usage=await request("/products/"+productId+"/usage");
  assert.equal(usage.response.status,200,JSON.stringify(usage.payload));
  assert.equal(usage.payload.totalInvoices,1);
  assert.equal(usage.payload.invoices[0].invoiceId,String(order._id));
  assert.equal(usage.payload.invoices[0].customerId,String(clientId));
  assert.equal(usage.payload.invoices[0].lines.length,1);
  assert.equal(usage.payload.invoices[0].lines[0].quantity,3);

  const hiddenUsage=await request("/products/"+productId+"/usage",otherToken);
  assert.equal(hiddenUsage.response.status,404);

  const timeline=await request("/clients/"+clientId+"/activities");
  assert.equal(timeline.response.status,200,JSON.stringify(timeline.payload));
  const opportunityEntry=timeline.payload.activities.find(item=>
   item.source==="deal"&&item.sourceId===String(deal._id)&&item.type==="deal_created"
  );
  assert.ok(opportunityEntry,"The linked opportunity should appear in the customer timeline.");
  const activityEntry=timeline.payload.activities.find(item=>
   item.source==="deal_activity"&&item.sourceId===String(dealActivity._id)
  );
  assert.ok(activityEntry,"Opportunity activity should appear in the customer timeline.");
  assert.equal(activityEntry.dealId,String(deal._id));
  assert.equal(activityEntry.canUpdateStatus,true);

  const hiddenTimeline=await request("/clients/"+clientId+"/activities",otherToken);
  assert.equal(hiddenTimeline.response.status,404);

  const sources=await request("/no-code-data/sources");
  assert.equal(sources.response.status,200);
  const sourceKeys=(sources.payload.sources||[]).map(item=>item.key);
  for(const key of ["deals","creditNotes","calendar"]){
   assert.ok(sourceKeys.includes(key),key+" should be available as a linked-record source.");
  }

  const productSource=await request("/no-code-data/products");
  assert.equal(productSource.response.status,200);
  assert.ok(productSource.payload.fields.some(field=>field.value==="rate"&&field.label==="Rate"));
  assert.ok(productSource.payload.fields.some(field=>field.value==="quantity"&&field.label==="Stock"));
  assert.ok(productSource.payload.fields.some(field=>field.value==="minStock"&&field.label==="Minimum Stock"));
  assert.ok(productSource.payload.fields.some(field=>field.value==="stockUnit"&&field.label==="Stock Unit"));
  assert.ok(productSource.payload.fields.some(field=>field.value==="trackInventory"&&field.label==="Inventory tracking"));
  const linkedMeterProduct=productSource.payload.records.find(item=>String(item._id)===String(unitProduct._id));
  assert.equal(linkedMeterProduct?.rate,250,"Product lookup results must include the selling rate shown in the invoice picker.");
  assert.equal(linkedMeterProduct?.quantity,12,"Product lookup results must include the tracked stock quantity shown in its stock unit.");
  assert.equal(linkedMeterProduct?.minStock,15,"Product lookup results must include the stock alert threshold.");
  assert.equal(linkedMeterProduct?.stockUnit,"MTR","Product lookups must include the unit used by invoice stock tracking.");
  assert.equal(linkedMeterProduct?.trackInventory,true,"Product lookups must include the stock tracking state for pre-save unit validation.");
  const hiddenProductSource=await request("/no-code-data/products",otherToken);
  assert.equal(hiddenProductSource.response.status,200);
  assert.equal(hiddenProductSource.payload.records.length,0);

  for(const [identifier,label] of [
   [unitProduct.productCode,"product code"],
   [unitProduct.designNo,"design number"],
   [unitProduct.barcode,"barcode"]
  ]){
   const search=await request("/no-code-data/products?q="+encodeURIComponent(identifier));
   assert.equal(search.response.status,200,JSON.stringify(search.payload));
   assert.ok(
    search.payload.records.some(item=>String(item._id)===String(unitProduct._id)),
    "Invoice product search must find a product by its "+label+"."
   );
   const hiddenSearch=await request("/no-code-data/products?q="+encodeURIComponent(identifier),otherToken);
   assert.equal(hiddenSearch.response.status,200);
   assert.equal(hiddenSearch.payload.records.length,0,"Product "+label+" searches must remain business-account scoped.");
  }

  const dealSource=await request("/no-code-data/deals");
  assert.equal(dealSource.response.status,200);
  assert.ok(dealSource.payload.records.some(item=>String(item._id)===String(deal._id)));
  const hiddenDealSource=await request("/no-code-data/deals",otherToken);
  assert.equal(hiddenDealSource.response.status,200);
  assert.equal(hiddenDealSource.payload.records.length,0);
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  if(ownerId){
   await DealActivity.deleteMany({createdBy:ownerId});
   await ClientActivity.deleteMany({createdBy:ownerId});
   if(dealId)await Deal.deleteOne({_id:dealId,createdBy:ownerId});
   if(orderId)await Order.deleteOne({_id:orderId,createdBy:ownerId});
   if(productId)await Product.deleteOne({_id:productId,createdBy:ownerId});
   if(unitProductId)await Product.deleteOne({_id:unitProductId,createdBy:ownerId});
   if(clientId)await Client.deleteOne({_id:clientId,createdBy:ownerId});
  }
  if(mongoose.connection.readyState===1)await mongoose.disconnect();
 }
});
