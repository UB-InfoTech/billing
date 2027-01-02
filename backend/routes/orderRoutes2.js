const express=require("express");
const rateLimit=require("express-rate-limit");
const {applyWorkflows}=require("../utils/workflowEngine");
const mongoose=require("mongoose");
const fs=require("fs");
const path=require("path");
const ejs=require("ejs");
const nodemailer=require("nodemailer");
const Order=require("../models/Order2");
const Quotation=require("../models/Quotation");
const Profile=require("../models/Profile");
const Client=require("../models/Client");
const Product=require("../models/Product");
const CreditNote=require("../models/CreditNote");
const FinancialRecoveryIssue=require("../models/FinancialRecoveryIssue");
const StockMovement=require("../models/StockMovement");
const {synchronizeInvoiceStock,rollbackStockMovements}=require("../utils/stockMovement");
const InvoiceConfiguration=require("../models/InvoiceConfiguration");
const {sanitizeInvoiceDesign}=require("../utils/invoiceDesign");
const {sanitizeQuotationDesign}=require("../utils/quotationDesign");
const {buildInvoiceDesignPages}=require("../utils/invoiceDesignPagination");
const {buildSampleInvoiceOrder}=require("../utils/invoiceSampleData");
const PaymentLog=require("../models/PaymentLog2");
const auth=require("../middleware/auth");
const {syncClientDataSafely,getInvoiceRevenue}=require("../utils/syncClientData");
const {sanitizeOrderCreateInput,cleanCustomFields}=require("../utils/orderInput");
const {loadConfiguredFormFields,calculateConfiguredCustomFields,hasConfiguredCustomCalculations}=require("../utils/customFieldCalculations");
const {prepareConfiguredFormValues,validateConfiguredFormValues}=require("../utils/configuredFormValidation");
const {preparePaymentCustomFields}=require("../utils/paymentFormValidation");
const {numberToWords}=require("../utils/numberToWords");
const {assertValidInvoiceItemRows}=require("../utils/invoiceItemValidation");
const {getTrackedProductUnitError}=require("../utils/trackedProductUnitValidation");
const {getPublicOrganizationLogoUrl}=require("../utils/organizationLogo");
const {appendStatusTransition}=require("../utils/statusHistory");
const {hasInvoiceSensitiveChanges,wouldReduceTotalBelowApplied}=require("../utils/orderEditPolicy");
const {buildInvoiceLedger}=require("../utils/customerStatement");
const {applyCustomerCreditChange}=require("../utils/applyCustomerCreditChange");
const {getInvoiceTaxBreakdown}=require("../utils/invoiceTaxBreakdown");
const {buildInvoiceLineFinancials}=require("../utils/orderLineFinancials");
const {nextOrderNumber}=require("../utils/orderNumber");
const {buildInvoiceFinancialSnapshot}=require("../utils/invoiceFinancialSnapshot");
const {hashPublicQuotationToken,isValidPublicQuotationToken}=require("../utils/quotationPublicAccess");
const router=express.Router();
const publicQuotationPrintLimiter=rateLimit({
  windowMs:15*60*1000,
  limit:45,
  standardHeaders:"draft-7",
  legacyHeaders:false,
  message:{message:"Too many quotation print requests. Wait a few minutes and try again."}
});

const STATUSES=["Pending","In Process","Completed","Cancelled","Dispatched"];
const METHODS=["Cash","Bank Transfer","UPI","Cheque","Bank"];
const MAX_BULK_PAYMENT_ALLOCATIONS=1000;

const isReplicaSetAvailable=()=>{
  const client=mongoose.connection.getClient?.();
  const topology=client?.topology?.description;
  if(!topology)return false;
  return Object.values(topology.servers||{}).some(
    server=>server.type==="RSPrimary"||server.type==="RSSecondary"||server.type==="Mongos"
  );
};

const round2=v=>Math.round((Number(v||0)+Number.EPSILON)*100)/100;

const ORDER_SAVE_GUARD_FIELDS=["updatedAt","dueAmount","paidAmount","creditAppliedAmount","customerCreditAppliedAmount","creditNoteCount"];

// Guard document saves with the financial snapshot observed before editing.
// Payments and Credit Notes update these values atomically, so a stale form save
// must conflict instead of recalculating the due from old payment history.
function applyOrderSaveConcurrencyGuard(order,createdBy){
  // Document.$where is merged into Mongoose's save filter; normalize the
  // owner value explicitly because the persisted field is an ObjectId.
  const guard={
    createdBy:mongoose.isValidObjectId(createdBy)
      ?new mongoose.Types.ObjectId(createdBy)
      :createdBy
  };
  for(const field of ORDER_SAVE_GUARD_FIELDS){
    const defaulted=field!=="updatedAt"
      &&typeof order.$isDefault==="function"
      &&order.$isDefault(field);
    guard[field]=order[field]===undefined||defaulted
      ?{$exists:false}
      :order[field];
  }
  order.$where=guard;
}
const userId=req=>req.user.id;
const idOrNull=v=>v&&mongoose.isValidObjectId(v)?v:null;

async function validateProductReferences(items,createdBy,existingItems=[]){
  const productIds=[...new Set((Array.isArray(items)?items:[])
    .map(item=>String(item?.productId||"").trim())
    .filter(Boolean))];

  if(!productIds.length)return;
  if(productIds.some(id=>!mongoose.isValidObjectId(id))){
    const error=new Error("One of the selected products is invalid. Choose the product again.");
    error.status=400;
    throw error;
  }

  const products=await Product.find({
    _id:{$in:productIds},
    createdBy
  }).select("_id productName stockUnit trackInventory").lean();

  if(products.length!==productIds.length){
    const error=new Error("One of the selected products is unavailable in this business account. Remove it from the invoice or choose another product.");
    error.status=400;
    throw error;
  }

  const productById=new Map(products.map(product=>[String(product._id),product]));
  const existingById=new Map((Array.isArray(existingItems)?existingItems:[])
    .filter(item=>item?._id)
    .map(item=>[String(item._id),item]));
  for(const item of Array.isArray(items)?items:[]){
    if(!item?.productId)continue;
    const unitError=getTrackedProductUnitError(
      item,
      productById.get(String(item.productId)),
      existingById.get(String(item._id||""))||null
    );
    if(unitError)throw unitError;
  }
}

const { buildOrderDateRange } = require("../utils/orderDateRange");
const {escapeRegex}=require("../utils/escapeRegex");
const { normalizePaymentUpdates } = require("../utils/bulkPaymentAllocations");
const { buildPaymentAppendOperation } = require("../utils/paymentAppendOperation");
const { buildPaymentArrayMutationOperation, paymentAuditSnapshot } = require("../utils/paymentArrayMutation");
const { reservePaymentReference, ensurePaymentReferenceReserved, releasePaymentReference } = require("../utils/paymentReferenceReservation");
const { recordFinancialRecoveryIssue } = require("../utils/financialRecovery");

router.get("/sales-analytics",auth,async(req,res)=>{
  try{
    const uid=new mongoose.Types.ObjectId(userId(req));
    const now=new Date();
    const startToday=new Date(now);startToday.setHours(0,0,0,0);
    const startTomorrow=new Date(startToday);startTomorrow.setDate(startTomorrow.getDate()+1);
    const startYesterday=new Date(startToday);startYesterday.setDate(startYesterday.getDate()-1);
    const startWeek=new Date(startToday);startWeek.setDate(startWeek.getDate()-startWeek.getDay());
    const startNextWeek=new Date(startWeek);startNextWeek.setDate(startNextWeek.getDate()+7);
    const startLastWeek=new Date(startWeek);startLastWeek.setDate(startLastWeek.getDate()-7);
    const startMonth=new Date(now.getFullYear(),now.getMonth(),1);
    const startNextMonth=new Date(now.getFullYear(),now.getMonth()+1,1);
    const startLastMonth=new Date(now.getFullYear(),now.getMonth()-1,1);
    const startYear=new Date(now.getFullYear(),0,1);
    const startNextYear=new Date(now.getFullYear()+1,0,1);
    const baseFilter={createdBy:uid,status:{$ne:"Cancelled"}};
    const inRange=(start,end)=>Order.find({...baseFilter,orderDate:{$gte:start,$lt:end}}).lean();
    const [today,thisWeek,thisMonth,thisYear,yesterday,lastWeek,lastMonth,byDay]=await Promise.all([
      inRange(startToday,startTomorrow),
      inRange(startWeek,startNextWeek),
      inRange(startMonth,startNextMonth),
      inRange(startYear,startNextYear),
      inRange(startYesterday,startToday),
      inRange(startLastWeek,startWeek),
      inRange(startLastMonth,startMonth),
      Order.aggregate([
        {$match:baseFilter},
        {$group:{
          _id:{$dateToString:{format:"%Y-%m-%d",date:"$orderDate"}},
          totalSales:{$sum:{$cond:[
            {$gt:[{$ifNull:["$roundOffFinalRevenue",0]},0]},
            "$roundOffFinalRevenue",
            {$cond:[
              {$gt:[{$ifNull:["$totalAmount",0]},0]},
              "$totalAmount",
              {$floor:{$add:[{$max:[{$ifNull:["$finalRevenue",0]},0]},0.5]}}
            ]}
          ]}},
          orderCount:{$sum:1}
        }},
        {$sort:{_id:1}}
      ])
    ]);
    const shape=orders=>({
      totalSales:round2(orders.reduce((sum,order)=>sum+getInvoiceRevenue(order),0)),
      orderCount:orders.length,
      orders:orders.map(order=>({...order,roundOffFinalRevenue:getInvoiceRevenue(order)}))
    });
    res.json({
      today:shape(today),yesterday:shape(yesterday),
      thisWeek:shape(thisWeek),lastWeek:shape(lastWeek),
      thisMonth:shape(thisMonth),lastMonth:shape(lastMonth),
      thisYear:shape(thisYear),dailyTrend:byDay
    });
  }catch(error){res.status(500).json({message:error.message});}
});

router.get("/all-orders",auth,async(req,res)=>{
  try{
    const orders=await Order.find({createdBy:userId(req)}).select("orderNumber companyName finalRevenue roundOffFinalRevenue totalAmount orderDate status Address State City dueAmount paidAmount paymentStatus clientId subOrders").sort({orderDate:-1}).lean();
    res.json(orders.map(order=>({...order,roundOffFinalRevenue:getInvoiceRevenue(order)})));
  }catch(error){res.status(500).json({message:error.message});}
});

router.post("/orders/create",auth,async(req,res)=>{
  const inventoryMovements=[];
  let invoiceSaved=false;
  try{
    // Do not accept payments, credit applications, stored totals, ownership,
    // or other system-maintained fields from the normal invoice form.
    const body=sanitizeOrderCreateInput(req.body);
    if(!Array.isArray(body.subOrders)||!body.subOrders.some(item=>String(item?.orderName||"").trim())){
      return res.status(400).json({success:false,message:"Add at least one product or service before saving the invoice."});
    }
    if(body.clientId){
      const client=await Client.findOne({_id:body.clientId,createdBy:userId(req)}).lean();
      if(!client)return res.status(400).json({message:"Selected client was not found."});
      body.companyName=body.companyName||client.companyName||client.name||"";
      body.gstNumber=body.gstNumber||client.gstNumber||"";
      body.Address=body.Address||client.address||"";
      body.State=body.State||client.state||"";
      body.City=body.City||client.city||"";
      body.pinCode=body.pinCode||client.pinCode||"";
      body.stateCode=body.stateCode||client.stateCode||"";
    }
    body.orderNumber=await nextOrderNumber(userId(req));
    body.createdBy=userId(req);
    const [orderFields,itemFields]=await Promise.all([
      loadConfiguredFormFields(userId(req),"orders.form"),
      loadConfiguredFormFields(userId(req),"orders.items")
    ]);

    // Resolve linked records and auto-filled values on the server. Invoice
    // totals and other built-in financial calculations remain unchanged.
    const preparedOrder=await prepareConfiguredFormValues({
      ownerId:userId(req),
      formKey:"orders.form",
      fields:orderFields,
      values:body,
      customFields:body.customFields,
      isNewRecord:true
    });
    Object.assign(body,preparedOrder.values);
    body.customFields=preparedOrder.customFields;

    const preparedItems=[];
    for(const rawItem of body.subOrders){
      const preparedItem=await prepareConfiguredFormValues({
        ownerId:userId(req),
        formKey:"orders.items",
        fields:itemFields,
        values:rawItem,
        customFields:rawItem.customFields,
        isNewRecord:true
      });
      let itemValues={...preparedItem.values};
      let itemCustomFields=preparedItem.customFields;
      if(hasConfiguredCustomCalculations(itemFields)){
        itemCustomFields=calculateConfiguredCustomFields(itemFields,itemValues,itemCustomFields);
      }
      const validatedItem=validateConfiguredFormValues({
        fields:itemFields,
        values:itemValues,
        customFields:itemCustomFields,
        validateAllValues:true
      });
      preparedItems.push({...validatedItem.values,customFields:validatedItem.customFields});
    }
    body.subOrders=preparedItems;
    assertValidInvoiceItemRows(body.subOrders);
    await validateProductReferences(body.subOrders,userId(req));

    if(hasConfiguredCustomCalculations(orderFields)){
      body.customFields=calculateConfiguredCustomFields(orderFields,body,body.customFields);
    }
    const validatedOrder=validateConfiguredFormValues({
      fields:orderFields,
      values:body,
      customFields:body.customFields,
      validateAllValues:true
    });
    Object.assign(body,validatedOrder.values);
    body.customFields=validatedOrder.customFields;

    const order=new Order(body);
    await applyWorkflows({resource:"orders",event:"record_created",doc:order,createdBy:userId(req)});
    if(hasConfiguredCustomCalculations(orderFields)){
      order.customFields=calculateConfiguredCustomFields(
        orderFields,
        order.toObject({depopulate:true}),
        cleanCustomFields(order.customFields)
      );
    }
    const finalValidation=validateConfiguredFormValues({
      fields:orderFields,
      values:order.toObject({depopulate:true}),
      customFields:cleanCustomFields(order.customFields),
      validateAllValues:true
    });
    order.customFields=finalValidation.customFields;
    const invoiceCreatedAt=new Date();
    order.financialHistory.push({
      eventType:"created",
      effectiveAt:order.orderDate||invoiceCreatedAt,
      recordedAt:invoiceCreatedAt,
      actor:userId(req),
      next:buildInvoiceFinancialSnapshot(order,Order.calculateFinancials(order).roundOffFinalRevenue)
    });
    inventoryMovements.push(...await synchronizeInvoiceStock({createdBy:userId(req),order}));
    await order.save();
    invoiceSaved=true;
    await syncClientDataSafely(order.clientId,"invoice creation",userId(req));
    res.status(201).json({success:true,order});
  }catch(error){
    if(!invoiceSaved&&inventoryMovements.length){
      try{await rollbackStockMovements(inventoryMovements,userId(req));}
      catch(rollbackError){console.error("Invoice stock rollback failed:",rollbackError);}
    }
    res.status(error.status||400).json({success:false,message:error.message});
  }
});

router.get("/orders",auth,async(req,res)=>{
  try{
    const query={createdBy:userId(req)};
    const search=String(req.query.search||"").trim();
    if(search){const rx=new RegExp(escapeRegex(search),"i");query.$or=[{orderNumber:rx},{companyName:rx},{gstNumber:rx},{challanNumber:rx}];}
    if(req.query.status&&STATUSES.includes(req.query.status))query.status=req.query.status;
    if(req.query.paymentStatus&&["Unpaid","Partial","Paid"].includes(req.query.paymentStatus))query.paymentStatus=req.query.paymentStatus;
    if(idOrNull(req.query.clientId))query.clientId=req.query.clientId;
    const range=buildOrderDateRange(req.query);if(range)query.orderDate=range;
    const page=Math.max(parseInt(req.query.page,10)||1,1),limit=Math.min(Math.max(parseInt(req.query.limit,10)||100,1),200);
    const sortField=["orderDate","orderNumber","companyName","dueAmount","finalRevenue","createdAt"].includes(req.query.sort)?req.query.sort:"orderDate";
    const sortDir=req.query.order==="asc"?1:-1;
    const [orders,total]=await Promise.all([Order.find(query).sort({[sortField]:sortDir}).skip((page-1)*limit).limit(limit).lean(),Order.countDocuments(query)]);
    const normalizedOrders=orders.map(order=>({...order,roundOffFinalRevenue:getInvoiceRevenue(order)}));
    res.json({success:true,orders:normalizedOrders,pagination:{page,limit,total,pages:Math.max(1,Math.ceil(total/limit))}});
  }catch(error){res.status(error.status||500).json({success:false,message:error.message});}
});

router.get("/orders/:id",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({success:false,message:"Invalid order ID."});
    const order=await Order.findOne({_id:req.params.id,createdBy:userId(req)}).lean();
    if(!order)return res.status(404).json({success:false,message:"Order not found"});
    res.json({success:true,order});
  }catch(error){res.status(500).json({success:false,message:error.message});}
});

router.put("/orders/:id/update",auth,async(req,res)=>{
  const inventoryMovements=[];
  let invoiceSaved=false;
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid order ID."});
    const order=await Order.findOne({_id:req.params.id,createdBy:userId(req)});if(!order)return res.status(404).json({message:"Order not found"});
    const originalOrder=order.toObject({depopulate:true});
    const oldClient=String(order.clientId||"");
    const oldStatus=order.status;
    if(req.body?.status!==undefined&&!STATUSES.includes(req.body.status)){
      return res.status(400).json({message:"Invalid invoice status."});
    }
    if(req.body?.subOrders!==undefined&&(!Array.isArray(req.body.subOrders)||!req.body.subOrders.some(item=>String(item?.orderName||"").trim()))){
      return res.status(400).json({message:"Add at least one product or service before saving the invoice."});
    }
    if(req.body?.orderNumber!==undefined){
      const requestedNumber=String(req.body.orderNumber||"").trim();
      if(!requestedNumber)return res.status(400).json({message:"Invoice number cannot be blank."});
      if(requestedNumber!==String(order.orderNumber||"")){
        const duplicate=await Order.exists({
          createdBy:userId(req),
          orderNumber:requestedNumber,
          _id:{$ne:order._id}
        });
        if(duplicate)return res.status(409).json({message:"That invoice number is already in use."});
        order.orderNumber=requestedNumber;
      }
    }
    const clientIdWasProvided=Object.prototype.hasOwnProperty.call(req.body||{},"clientId");
    let selectedClient=null;
    if(clientIdWasProvided){
      const requestedClientId=String(req.body.clientId||"").trim();
      if(requestedClientId){
        if(!mongoose.isValidObjectId(requestedClientId))return res.status(400).json({message:"Invalid customer selected."});
        selectedClient=await Client.findOne({_id:requestedClientId,createdBy:userId(req)}).lean();
        if(!selectedClient)return res.status(400).json({message:"Selected customer was not found in your account."});
      }
    }
    const [orderFields,itemFields]=await Promise.all([
      loadConfiguredFormFields(userId(req),"orders.form"),
      loadConfiguredFormFields(userId(req),"orders.items")
    ]);
    const originalCustomFields=cleanCustomFields(originalOrder.customFields);
    const allowed=["challanNumber","lrNo","orderDate","subOrders","Address","State","City","pinCode","stateCode","gstNumber","companyName","status","paymentTerms","taxPercentage","discountRate","note","customFields"];
    for(const key of allowed){
      if(req.body?.[key]===undefined||key==="subOrders")continue;
      if(key==="customFields"){
        order.customFields={
          ...cleanCustomFields(order.customFields),
          ...cleanCustomFields(req.body.customFields)
        };
      }else{
        order[key]=req.body[key];
      }
    }
    if(clientIdWasProvided){
      order.clientId=selectedClient?selectedClient._id:null;
      if(selectedClient&&String(selectedClient._id)!==oldClient){
        // Keep the invoice snapshot aligned when a different customer is linked.
        order.companyName=selectedClient.companyName||selectedClient.name||"";
        order.gstNumber=selectedClient.gstNumber||"";
        order.Address=selectedClient.address||"";
        order.State=selectedClient.state||"";
        order.City=selectedClient.city||"";
        order.pinCode=selectedClient.pinCode||"";
        order.stateCode=selectedClient.stateCode||"";
        order.paymentTerms=selectedClient.paymentTerms||order.paymentTerms||"30";
        order.discountRate=Number(selectedClient.discountRate??order.discountRate??0);
      }
    }

    const preparedOrder=await prepareConfiguredFormValues({
      ownerId:userId(req),
      formKey:"orders.form",
      fields:orderFields,
      values:order.toObject({depopulate:true}),
      customFields:cleanCustomFields(order.customFields),
      existingValues:originalOrder,
      existingCustomFields:originalCustomFields,
      onlyChangedLookups:true
    });
    orderFields.filter(field=>!field.custom).forEach(field=>{
      const nextValue=preparedOrder.values[field.key];
      const currentValue=order.get(field.key);
      if(Object.prototype.hasOwnProperty.call(preparedOrder.values,field.key)
        &&JSON.stringify(nextValue??null)!==JSON.stringify(currentValue??null)){
        order.set(field.key,nextValue);
      }
    });
    order.customFields=preparedOrder.customFields;

    if(req.body?.subOrders!==undefined){
      const existingItems=new Map((originalOrder.subOrders||[]).map(item=>[String(item._id),item]));
      const preparedItems=[];
      for(const rawItem of req.body.subOrders){
        const submittedId=String(rawItem?._id||"");
        const existingItem=submittedId?existingItems.get(submittedId):null;
        if(submittedId&&!existingItem){
          return res.status(400).json({message:"One of the invoice items is no longer available. Refresh the invoice and try again."});
        }
        const candidate={...(existingItem||{})};
        const allowedItemKeys=["productId","designNumber","orderName","hsnCode","qtyUnit","quantity","cut","MTR","unitPrice","shortPcs"];
        allowedItemKeys.forEach(key=>{
          if(rawItem?.[key]!==undefined)candidate[key]=rawItem[key];
        });
        const existingItemCustom=cleanCustomFields(existingItem?.customFields);
        candidate.customFields={
          ...existingItemCustom,
          ...cleanCustomFields(rawItem?.customFields)
        };
        if(existingItem?._id)candidate._id=existingItem._id;

        const preparedItem=await prepareConfiguredFormValues({
          ownerId:userId(req),
          formKey:"orders.items",
          fields:itemFields,
          values:candidate,
          customFields:candidate.customFields,
          existingValues:existingItem||{},
          existingCustomFields:existingItemCustom,
          isNewRecord:!existingItem,
          onlyChangedLookups:Boolean(existingItem)
        });
        let itemValues=preparedItem.values;
        let itemCustomFields=preparedItem.customFields;
        if(hasConfiguredCustomCalculations(itemFields)){
          itemCustomFields=calculateConfiguredCustomFields(itemFields,itemValues,itemCustomFields);
        }
        const validatedItem=validateConfiguredFormValues({
          fields:itemFields,
          values:itemValues,
          customFields:itemCustomFields,
          existingValues:existingItem||null,
          existingCustomFields:existingItemCustom,
          validateAllValues:!existingItem,
          preserveUnchangedRequiredValues:Boolean(existingItem)
        });
        const cleanItem={};
        ["_id","productId","designNumber","orderName","hsnCode","qtyUnit","quantity","cut","MTR","unitPrice","shortPcs"].forEach(key=>{
          if(validatedItem.values[key]!==undefined)cleanItem[key]=validatedItem.values[key];
        });
        cleanItem.customFields=validatedItem.customFields;
        preparedItems.push(cleanItem);
      }
      assertValidInvoiceItemRows(preparedItems,originalOrder.subOrders);
      await validateProductReferences(preparedItems,userId(req),originalOrder.subOrders);
      order.subOrders=preparedItems;
    }

    if(hasConfiguredCustomCalculations(orderFields)){
      order.customFields=calculateConfiguredCustomFields(
        orderFields,
        order.toObject({depopulate:true}),
        cleanCustomFields(order.customFields)
      );
    }
    await applyWorkflows({resource:"orders",event:"record_updated",doc:order,createdBy:userId(req)});
    if(hasConfiguredCustomCalculations(orderFields)){
      order.customFields=calculateConfiguredCustomFields(
        orderFields,
        order.toObject({depopulate:true}),
        cleanCustomFields(order.customFields)
      );
    }
    const validatedOrder=validateConfiguredFormValues({
      fields:orderFields,
      values:order.toObject({depopulate:true}),
      customFields:cleanCustomFields(order.customFields),
      existingValues:originalOrder,
      existingCustomFields:originalCustomFields
    });
    orderFields.filter(field=>!field.custom).forEach(field=>{
      if(Object.prototype.hasOwnProperty.call(validatedOrder.values,field.key)){
        order.set(field.key,validatedOrder.values[field.key]);
      }
    });
    order.customFields=validatedOrder.customFields;
    if(String(order.status||"")!==String(oldStatus||"")){
      order.statusHistory=appendStatusTransition(
        order.statusHistory,
        oldStatus,
        order.status,
        order.createdAt||order.orderDate||new Date(),
        new Date()
      );
    }
    const proposedOrder=order.toObject({depopulate:true});
    const invoiceSensitiveChanged=hasInvoiceSensitiveChanges(originalOrder,proposedOrder);

    if(invoiceSensitiveChanged){
      const previousInvoiceCustomer=String(originalOrder.clientId?._id||originalOrder.clientId||"");
      const nextInvoiceCustomer=String(proposedOrder.clientId?._id||proposedOrder.clientId||"");
      if(
        previousInvoiceCustomer!==nextInvoiceCustomer
        &&Number(originalOrder.customerCreditAppliedAmount||0)>0
      ){
        return res.status(409).json({
          success:false,
          message:"Return the customer wallet credit already applied to this invoice before changing its customer. This prevents one customer's balance from settling another customer's invoice."
        });
      }

      const hasPostedCreditNote=await CreditNote.exists({
        originalOrderId:order._id,
        createdBy:userId(req),
        status:"Posted"
      });
      if(hasPostedCreditNote){
        return res.status(409).json({
          success:false,
          message:"This invoice has a posted Credit Note. Its customer, invoice number, bill date, items, discount, tax and billing details cannot be changed. Cancel or reconcile the Credit Note first."
        });
      }

      const nextFinancials=Order.calculateFinancials(proposedOrder);
      const previousInvoiceTotal=getInvoiceRevenue(originalOrder);
      if(wouldReduceTotalBelowApplied(nextFinancials.roundOffFinalRevenue,previousInvoiceTotal,proposedOrder)){
        return res.status(409).json({
          success:false,
          message:"The revised invoice total cannot be lower than payments received, Credit Note adjustments and customer wallet credit already applied. Return wallet credit or record a separate refund/credit adjustment before reducing the total."
        });
      }

      const auditRecordedAt=new Date();
      order.financialHistory=Array.isArray(order.financialHistory)?order.financialHistory:[];
      order.financialHistory.push({
        eventType:"edited",
        effectiveAt:auditRecordedAt,
        recordedAt:auditRecordedAt,
        actor:userId(req),
        previous:buildInvoiceFinancialSnapshot(originalOrder,previousInvoiceTotal),
        next:buildInvoiceFinancialSnapshot(proposedOrder,nextFinancials.roundOffFinalRevenue),
        reconstructedBaseline:!Array.isArray(originalOrder.financialHistory)||originalOrder.financialHistory.length===0
      });
    }

    inventoryMovements.push(...await synchronizeInvoiceStock({createdBy:userId(req),order}));
    applyOrderSaveConcurrencyGuard(order,userId(req));
    await order.save();
    invoiceSaved=true;
    const newClient=String(order.clientId||"");
    if(oldClient)await syncClientDataSafely(oldClient,"invoice update",userId(req));if(newClient&&newClient!==oldClient)await syncClientDataSafely(newClient,"invoice update",userId(req));
    res.json({success:true,message:"Order updated successfully",order});
  }catch(error){
    if(!invoiceSaved&&inventoryMovements.length){
      try{await rollbackStockMovements(inventoryMovements,userId(req));}
      catch(rollbackError){console.error("Invoice update stock rollback failed:",rollbackError);}
    }
    const staleSave=error?.name==="DocumentNotFoundError"||error?.name==="VersionError";
    return res.status(error.status||(staleSave?409:400)).json({
      success:false,
      message:staleSave
        ?"This invoice changed while you were editing it. Refresh the invoice and try again."
        :error.message
    });
  }
});

router.patch("/orders/:id/upd",auth,async(req,res)=>{
  const inventoryMovements=[];
  let invoiceSaved=false;
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid order ID."});
    if(!STATUSES.includes(req.body?.status))return res.status(400).json({message:"Invalid order status."});
    const order=await Order.findOne({_id:req.params.id,createdBy:userId(req)});
    if(!order)return res.status(404).json({message:"Order not found"});
    // Making the same request twice is safe: don't create duplicate history rows.
    if(order.status===req.body.status){
      return res.json({message:"Order status is already up to date.",order});
    }
    if(req.body.status==="Cancelled"&&Number(order.customerCreditAppliedAmount||0)>0){
      return res.status(409).json({
        message:"Reverse the customer wallet credit applied to this invoice before cancelling it. The credit will then return to the customer's available balance."
      });
    }
    order.status=req.body.status;
    order.statusHistory=Array.isArray(order.statusHistory)?order.statusHistory:[];
    order.statusHistory.push({status:req.body.status,timestamp:new Date()});
    await applyWorkflows({resource:"orders",event:"record_updated",doc:order,createdBy:userId(req)});
    inventoryMovements.push(...await synchronizeInvoiceStock({createdBy:userId(req),order}));
    applyOrderSaveConcurrencyGuard(order,userId(req));
    await order.save();
    invoiceSaved=true;
    await syncClientDataSafely(order.clientId,"an invoice status update",userId(req));
    return res.json({message:"Order status updated",order});
  }catch(error){
    if(!invoiceSaved&&inventoryMovements.length){
      try{await rollbackStockMovements(inventoryMovements,userId(req));}
      catch(rollbackError){console.error("Invoice status stock rollback failed:",rollbackError);}
    }
    const staleSave=error?.name==="DocumentNotFoundError"||error?.name==="VersionError";
    return res.status(error.status||(staleSave?409:400)).json({
      message:staleSave
        ?"This invoice changed while its status was being updated. Refresh the invoice and try again."
        :error.message
    });
  }
});

router.delete("/orders/:id/delete",auth,async(req,res)=>{
  try{
    const order=await Order.findOne({_id:req.params.id,createdBy:userId(req)});if(!order)return res.status(404).json({success:false,message:"Order not found"});
    if(Number(order.dueAmount||0)>0)return res.status(409).json({success:false,message:"This invoice still has an outstanding balance. Settle it or mark it cancelled instead."});
    if((order.payments||[]).length>0||Number(order.paidAmount||0)>0){
      return res.status(409).json({success:false,message:"This invoice has payment history and cannot be permanently deleted. Keep it for your records and change its status instead."});
    }
    if(Number(order.creditAppliedAmount||0)>0||Number(order.customerCreditAppliedAmount||0)>0||Number(order.creditNoteCount||0)>0||(order.customerCreditHistory||[]).length>0){
      return res.status(409).json({success:false,message:"This invoice has credit history and cannot be permanently deleted. Reverse or reconcile its Credit Note and customer wallet allocations first."});
    }
    const hasInventoryHistory=await StockMovement.exists({createdBy:userId(req),sourceType:"invoice",sourceId:order._id});
    if(hasInventoryHistory)return res.status(409).json({message:"This invoice has stock movement history. Keep it for audit purposes and use Cancelled status to reverse stock."});
    const postedCredits=await CreditNote.countDocuments({originalOrderId:order._id,createdBy:userId(req),status:"Posted"});
    if(postedCredits>0)return res.status(409).json({message:"Cancel or reconcile posted Credit Notes before deleting this invoice."});
    await Order.deleteOne({_id:order._id,createdBy:userId(req)});
    await syncClientDataSafely(order.clientId,"invoice deletion",userId(req));
    res.json({success:true,message:"Invoice deleted successfully"});
  }catch(error){res.status(500).json({success:false,message:error.message});}
});

router.post("/orders/:id/pay",auth,async(req,res)=>{
  const transactional=isReplicaSetAvailable();
  const session=transactional?await mongoose.startSession():null;
  let reservedReferenceId=null;

  try{
    const uid=userId(req);
    const amount=round2(req.body?.amount);
    const method=req.body?.method||"Cash";
    const reference=String(req.body?.amountReference||"").trim();
    const paymentDate=new Date(req.body?.paymentDate||new Date());

    if(!uid)return res.status(401).json({success:false,message:"Authentication required."});
    if(!Number.isFinite(amount)||amount<=0)return res.status(400).json({success:false,message:"Payment amount must be a valid number greater than zero."});
    if(!METHODS.includes(method))return res.status(400).json({success:false,message:"Invalid payment method."});
    if(Number.isNaN(paymentDate.getTime()))return res.status(400).json({success:false,message:"Invalid payment date."});
    if(reference.length>100)return res.status(400).json({success:false,message:"Payment reference must be at most 100 characters."});

    const configuredPayment=await preparePaymentCustomFields({
      ownerId:uid,
      values:{amount,method,amountReference:reference,paymentDate},
      customFields:req.body?.customFields,
      isNewRecord:true
    });

    if(session)session.startTransaction();

    const findOrder=Order.findOne({_id:req.params.id,createdBy:uid});
    if(session)findOrder.session(session);
    const order=await findOrder;
    if(!order)throw new Error("Order not found.");
    if(order.status==="Cancelled"){
      throw new Error("This invoice is cancelled. Change its status before recording another payment.");
    }

    if(Math.round(amount*100)>Math.round(Number(order.dueAmount||0)*100)){
      throw new Error(`Payment amount exceeds the current due balance of ₹${Number(order.dueAmount||0).toFixed(2)}.`);
    }

    if(reference){
      const duplicateOrderQuery=Order.exists({"payments.amountReference":reference,createdBy:uid});
      const duplicateLogQuery=PaymentLog.exists({userId:uid,reference});
      if(session){duplicateOrderQuery.session(session);duplicateLogQuery.session(session);}
      const [duplicateOrder,duplicateLog]=await Promise.all([duplicateOrderQuery,duplicateLogQuery]);
      if(duplicateOrder||duplicateLog){
        const error=new Error("Payment reference already exists. Use a different reference.");
        error.status=409;
        throw error;
      }
      reservedReferenceId=await reservePaymentReference({
        createdBy:uid,reference,kind:"single",session
      });
    }

    // The conditional write protects the balance observed above from concurrent
    // payments, credits, or invoice edits.
    const paymentId=new mongoose.Types.ObjectId();
    const paymentRecordedAt=new Date();
    const paymentData={
      _id:paymentId,
      amount,
      paymentDate,
      createdAt:paymentRecordedAt,
      method,
      amountReference:reference,
      processedBy:uid,
      customFields:new Map(Object.entries(configuredPayment.customFields))
    };
    const paymentHistoryEvent={
      action:"added",
      paymentId,
      effectiveAt:paymentDate,
      recordedAt:paymentRecordedAt,
      actor:uid,
      invoiceDueBefore:round2(Number(order.dueAmount||0)),
      invoiceDueAfter:Math.max(0,round2(Number(order.dueAmount||0)-amount)),
      after:paymentAuditSnapshot(paymentData)
    };
    const paymentOperation=buildPaymentAppendOperation({
      orderId:order._id,
      createdBy:uid,
      amount,
      expectedDueAmount:Number(order.dueAmount||0),
      payment:paymentData,
      existingPayments:order.payments||[],
      paymentHistoryEvent
    });
    const paymentUpdate=Order.findOneAndUpdate(
      paymentOperation.filter,
      paymentOperation.update,
      paymentOperation.options
    );
    if(session)paymentUpdate.session(session);
    const updatedOrder=await paymentUpdate;
    if(!updatedOrder){
      const conflict=new Error("The invoice balance changed while you were recording this payment. Refresh the invoice and try again.");
      conflict.status=409;
      throw conflict;
    }

    if(session)await session.commitTransaction();
    reservedReferenceId=null;
    await syncClientDataSafely(updatedOrder.clientId,"a single-invoice payment",userId(req));

    const recordedPayment=(updatedOrder.payments||[]).find(entry=>String(entry._id)===String(paymentId));
    const paymentResponse=recordedPayment?.toObject?.({depopulate:true})||recordedPayment||null;
    return res.json({success:true,message:"Payment recorded successfully.",order:updatedOrder,payment:paymentResponse});
  }catch(error){
    if(session){
      try{if(session.inTransaction())await session.abortTransaction();}catch{}
    }else if(reservedReferenceId){
      try{await releasePaymentReference({reservationId:reservedReferenceId,createdBy:userId(req)});}
      catch(releaseError){console.error("Payment reference rollback failed:",releaseError);}
    }
    console.error("Payment create error:",error);
    return res.status(error.status||(error.code===11000?409:400)).json({
      success:false,
      message:error.message||"Unable to record payment."
    });
  }finally{
    if(session)await session.endSession();
  }
});

router.get("/orders/:id/payments",auth,async(req,res)=>{
  try{
    const order=await Order.findOne({_id:req.params.id,createdBy:userId(req)}).select("payments");
    if(!order)return res.status(404).json({message:"Order not found"});
    res.json(order.payments||[]);
  }catch(error){
    res.status(500).json({message:error.message});
  }
});


router.get("/orders/:id/ledger",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.id)){
      return res.status(400).json({success:false,message:"Invalid invoice ID."});
    }
    const order=await Order.findOne({
      _id:req.params.id,
      createdBy:userId(req)
    }).select(
      "orderNumber orderDate createdAt status clientId roundOffFinalRevenue totalAmount finalRevenue paidAmount dueAmount creditAppliedAmount customerCreditAppliedAmount customerCreditHistory payments paymentHistory financialHistory"
    ).lean();
    if(!order)return res.status(404).json({success:false,message:"Invoice not found."});

    const creditNotes=await CreditNote.find({
      originalOrderId:order._id,
      createdBy:userId(req)
    }).select(
      "creditNoteNumber status settlement settlementHistory creditNoteDate createdAt updatedAt cancelledAt totals"
    ).sort({creditNoteDate:1,createdAt:1}).lean();

    return res.json({
      success:true,
      ledger:buildInvoiceLedger({order,creditNotes})
    });
  }catch(error){
    console.error("Invoice financial history error:",error);
    return res.status(500).json({
      success:false,
      message:error.message||"Unable to load this invoice's financial history."
    });
  }
});

router.post("/orders/:id/customer-credit",auth,async(req,res)=>{
  const uid=userId(req);
  const action=String(req.body?.action||"").trim().toLowerCase();
  const amount=round2(req.body?.amount);
  const reason=String(req.body?.reason||"").trim();
  const suppliedRequestId=String(req.body?.requestId||"").trim();
  const requestId=suppliedRequestId||new mongoose.Types.ObjectId().toString();
  const operationId=new mongoose.Types.ObjectId().toString();
  const effectiveReason=reason||(action==="apply"?"Customer wallet credit applied to invoice":"Customer wallet credit returned from invoice");
  const transactional=isReplicaSetAvailable();
  const session=transactional?await mongoose.startSession():null;
  let walletUpdated=false;
  let walletUpdateAttempted=false;
  let walletBalanceAfter=null;
  let walletDelta=0;
  let appliedDelta=0;
  let orderSnapshot=null;
  let clientId=null;

  try{
    if(!uid)return res.status(401).json({success:false,message:"Authentication required."});
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({success:false,message:"Invalid invoice ID."});
    if(!["apply","reverse"].includes(action))return res.status(400).json({success:false,message:"Choose whether to apply or reverse customer wallet credit."});
    if(!Number.isFinite(amount)||amount<=0||amount>100000000)return res.status(400).json({success:false,message:"Enter a valid customer credit amount greater than zero."});
    if(reason.length>160)return res.status(400).json({success:false,message:"The reason must be 160 characters or fewer."});
    if(req.body?.requestId!==undefined&&(!suppliedRequestId||!/^[A-Za-z0-9._:-]{8,100}$/.test(suppliedRequestId))){
      return res.status(400).json({success:false,message:"The wallet request ID must be 8 to 100 safe characters."});
    }

    if(session)session.startTransaction();
    const orderQuery=Order.findOne({_id:req.params.id,createdBy:uid});
    if(session)orderQuery.session(session);
    const order=await orderQuery;
    if(!order){
      const error=new Error("Invoice not found.");
      error.status=404;
      throw error;
    }
    if(requestId){
      const expectedAction=action==="apply"?"applied":"reversed";
      const existingEvent=(order.customerCreditHistory||[]).find(event=>String(event.requestId||"")===requestId);
      if(existingEvent){
        if(
          existingEvent.action!==expectedAction
          ||round2(existingEvent.amount)!==amount
          ||String(existingEvent.reason||"")!==effectiveReason
        ){
          const conflict=new Error("This wallet request ID was already used for a different operation.");
          conflict.status=409;
          throw conflict;
        }
        const replayCustomerId=existingEvent.clientId||order.clientId;
        const clientBalanceQuery=Client.findOne({_id:replayCustomerId,createdBy:uid}).select("creditBalance").lean();
        if(session)clientBalanceQuery.session(session);
        const currentClient=await clientBalanceQuery;
        if(session)await session.commitTransaction();
        return res.json({
          success:true,
          idempotentReplay:true,
          message:action==="apply"?"Customer wallet credit applied to the invoice.":"Customer wallet credit returned to the customer account.",
          order,
          customerCreditAppliedAmount:round2(order.customerCreditAppliedAmount||0),
          customerCreditBalance:round2(currentClient?.creditBalance??existingEvent.walletBalanceAfter??0)
        });
      }
      const duplicateRequestQuery=Order.findOne({
        _id:{$ne:order._id},
        createdBy:uid,
        "customerCreditHistory.requestId":requestId
      }).select("_id").lean();
      if(session)duplicateRequestQuery.session(session);
      if(await duplicateRequestQuery){
        const conflict=new Error("This wallet request ID already belongs to another invoice.");
        conflict.status=409;
        throw conflict;
      }

      const recoveryQuery=FinancialRecoveryIssue.findOne({
        createdBy:uid,
        operation:"customer-wallet-application",
        requestId,
        status:"Open"
      }).select("_id").lean();
      if(session)recoveryQuery.session(session);
      if(await recoveryQuery){
        const blocked=new Error("This wallet request has a financial recovery item. Review and reconcile it before trying again.");
        blocked.status=409;
        throw blocked;
      }
    }
    if(!order.clientId)throw new Error("Link this invoice to a customer before applying customer wallet credit.");
    orderSnapshot=order;
    clientId=order.clientId;
    const currentApplied=round2(order.customerCreditAppliedAmount||0);
    const currentDue=round2(order.dueAmount||0);

    if(action==="apply"){
      if(order.status==="Cancelled"){
        const error=new Error("Cancelled invoices cannot use customer wallet credit.");
        error.status=409;
        throw error;
      }
      if(amount>currentDue+0.000001){
        const error=new Error("The amount cannot exceed this invoice's remaining due of ₹"+currentDue.toFixed(2)+".");
        error.status=400;
        throw error;
      }
      walletDelta=-amount;
      appliedDelta=amount;
    }else{
      if(amount>currentApplied+0.000001){
        const error=new Error("The amount cannot exceed the customer wallet credit already applied to this invoice (₹"+currentApplied.toFixed(2)+").");
        error.status=400;
        throw error;
      }
      walletDelta=amount;
      appliedDelta=-amount;
    }

    walletUpdateAttempted=true;
    const updatedClient=await applyCustomerCreditChange({
      clientId:order.clientId,
      userId:uid,
      amount:walletDelta,
      adjustmentDelta:0,
      appliedDelta,
      minimumBalance:action==="apply"?amount:0,
      insufficientBalanceMessage:"The customer does not have enough available wallet credit.",
      notFoundMessage:"The customer linked to this invoice could not be found.",
      missingBalanceMessage:"Customer wallet credit is not enabled for this account.",
      mutationEvent:{
        operationId,
        requestId,
        invoiceId:order._id,
        action,
        amount,
        walletDelta,
        appliedDelta,
        reason:effectiveReason,
        actor:uid,
        effectiveAt:new Date()
      },
      session
    });
    walletUpdated=true;
    walletBalanceAfter=round2(updatedClient.creditBalance);

    const effectiveAt=new Date();
    const nextApplied=round2(currentApplied+appliedDelta);
    const historyEvent={
      action:action==="apply"?"applied":"reversed",
      amount,
      requestId,
      operationId,
      effectiveAt,
      recordedAt:effectiveAt,
      actor:uid,
      clientId:order.clientId,
      reason:effectiveReason,
      walletBalanceAfter:round2(updatedClient.creditBalance)
    };
    const invoiceFilter={
      _id:order._id,
      createdBy:uid,
      status:order.status,
      dueAmount:currentDue,
      updatedAt:order.updatedAt
    };
    const customerCreditFieldIsDefaulted=typeof order.$isDefault==="function"
      && order.$isDefault("customerCreditAppliedAmount");
    if(customerCreditFieldIsDefaulted||order.customerCreditAppliedAmount===undefined||order.customerCreditAppliedAmount===null){
      invoiceFilter.$and=[{$or:[
        {customerCreditAppliedAmount:{$exists:false}},
        {customerCreditAppliedAmount:null},
        {customerCreditAppliedAmount:0}
      ]}];
    }else{
      invoiceFilter.customerCreditAppliedAmount=currentApplied;
    }

    const updatedOrder=await Order.findOneAndUpdate(
      invoiceFilter,
      {
        $set:{customerCreditAppliedAmount:nextApplied},
        $push:{customerCreditHistory:historyEvent}
      },
      {new:true,runValidators:true,session:session||undefined}
    );
    if(!updatedOrder){
      const conflict=new Error("The invoice changed while customer credit was being applied. Refresh the invoice and try again.");
      conflict.status=409;
      throw conflict;
    }

    if(session){
      await session.commitTransaction();
      walletUpdated=false;
    }

    try{
      await syncClientDataSafely(order.clientId,"an invoice customer-credit allocation",uid);
    }catch(syncError){
      console.error("Customer summary refresh failed after wallet allocation:",syncError);
    }

    return res.json({
      success:true,
      message:action==="apply"?"Customer wallet credit applied to the invoice.":"Customer wallet credit returned to the customer account.",
      order:updatedOrder,
      customerCreditAppliedAmount:nextApplied,
      customerCreditBalance:round2(updatedClient.creditBalance)
    });
  }catch(error){
    if(session){
      try{if(session.inTransaction())await session.abortTransaction();}catch{}
    }else if(orderSnapshot&&clientId){
      let verificationError=null;
      let committedOrder=null;

      // The wallet write can commit before its acknowledgement is lost. Its
      // operation marker is saved atomically with the balance, so only this
      // request can decide whether compensation is required.
      if(walletUpdateAttempted&&!walletUpdated){
        try{
          const appliedMarker=await Client.findOne({
            _id:clientId,
            createdBy:uid,
            "creditBalanceMutationHistory.operationId":operationId
          }).select("_id").lean();
          walletUpdated=Boolean(appliedMarker);
        }catch(markerError){
          verificationError=markerError;
        }
      }

      // The invoice write can also commit before its acknowledgement is lost.
      // In that case both sides are already correct and reversing the wallet
      // would create a real mismatch.
      if(walletUpdated&&!verificationError){
        try{
          committedOrder=await Order.findOne({
            _id:orderSnapshot._id,
            createdBy:uid,
            "customerCreditHistory.operationId":operationId
          }).lean();
        }catch(invoiceVerificationError){
          verificationError=invoiceVerificationError;
        }

        if(committedOrder){
          const committedEvent=(committedOrder.customerCreditHistory||[]).find(
            event=>String(event.operationId||"")===operationId
          );
          const matchesCommittedOperation=Boolean(committedEvent)
            &&committedEvent.action===(action==="apply"?"applied":"reversed")
            &&round2(committedEvent.amount)===amount
            &&String(committedEvent.requestId||"")===requestId
            &&String(committedEvent.clientId||"")===String(clientId)
            &&String(committedEvent.reason||"")===effectiveReason;
          if(matchesCommittedOperation){
            walletUpdated=false;
            try{await syncClientDataSafely(clientId,"a confirmed invoice customer-credit allocation",uid);}
            catch(syncError){console.error("Customer summary refresh failed after confirmed wallet allocation:",syncError);}
            const currentClient=await Client.findOne({_id:clientId,createdBy:uid})
              .select("creditBalance").lean().catch(()=>null);
            return res.json({
              success:true,
              idempotentReplay:true,
              message:action==="apply"?"Customer wallet credit applied to the invoice.":"Customer wallet credit returned to the customer account.",
              order:committedOrder,
              customerCreditAppliedAmount:round2(committedOrder.customerCreditAppliedAmount||0),
              customerCreditBalance:round2(currentClient?.creditBalance??walletBalanceAfter??0)
            });
          }
          verificationError=new Error("The invoice contains this wallet operation ID, but its saved details do not match the original request.");
        }
      }

      // Do not move money when either side's commit status cannot be verified.
      // A durable recovery issue is safer than a speculative compensation.
      if(verificationError){
        const recoveryIssue=await recordFinancialRecoveryIssue({
          createdBy:uid,
          operation:"customer-wallet-application",
          requestId,
          summary:"A customer wallet operation received an ambiguous database acknowledgement and its saved state could not be verified automatically.",
          originalError:error?.message||error,
          invoiceIds:[orderSnapshot._id],
          clientIds:[clientId],
          recoveryFailures:[{
            step:"verify-wallet-invoice-operation",
            entityType:"invoice",
            entityId:String(orderSnapshot._id),
            message:String(verificationError?.message||verificationError)
          }]
        });
        const recoveryLogged=Boolean(recoveryIssue?._id);
        return res.status(503).json({
          success:false,
          recoveryLogged,
          recoveryIssueId:recoveryIssue?._id?String(recoveryIssue._id):undefined,
          message:recoveryLogged
            ?"The wallet operation's saved state could not be verified. A financial recovery item has been recorded; do not repeat this action."
            :"The wallet operation's saved state could not be verified and its recovery alert could not be saved. Do not repeat this action; contact support with invoice reference "+String(orderSnapshot._id)+"."
        });
      }

      if(walletUpdated){
        const compensationOperationId=new mongoose.Types.ObjectId().toString();
        const compensationRequestId=new mongoose.Types.ObjectId().toString();
        let compensationError=null;
        try{
          await applyCustomerCreditChange({
            clientId,
            userId:uid,
            amount:-walletDelta,
            adjustmentDelta:0,
            appliedDelta:-appliedDelta,
            minimumBalance:walletDelta>0?amount:0,
            insufficientBalanceMessage:"The wallet credit was used again before the failed invoice operation could be reversed.",
            notFoundMessage:"The customer could not be found to reverse the incomplete wallet operation.",
            mutationEvent:{
              operationId:compensationOperationId,
              requestId:compensationRequestId,
              invoiceId:orderSnapshot._id,
              action:"compensate",
              amount,
              walletDelta:-walletDelta,
              appliedDelta:-appliedDelta,
              reason:"Compensation for "+effectiveReason,
              actor:uid,
              compensatesOperationId:operationId,
              effectiveAt:new Date()
            }
          });
          walletUpdated=false;
        }catch(errorDuringCompensation){
          compensationError=errorDuringCompensation;
          try{
            const compensationMarker=await Client.findOne({
              _id:clientId,
              createdBy:uid,
              "creditBalanceMutationHistory.operationId":compensationOperationId
            }).select("_id").lean();
            if(compensationMarker)walletUpdated=false;
          }catch(markerError){
            compensationError=new Error(
              String(errorDuringCompensation?.message||errorDuringCompensation)
              +" ; compensation acknowledgement verification failed: "
              +String(markerError?.message||markerError)
            );
          }
        }

        if(walletUpdated){
          const recoveryIssue=await recordFinancialRecoveryIssue({
            createdBy:uid,
            operation:"customer-wallet-application",
            requestId,
            summary:"An invoice wallet allocation failed and automatic customer-balance compensation did not complete.",
            originalError:error?.message||error,
            invoiceIds:[orderSnapshot._id],
            clientIds:[clientId],
            recoveryFailures:[{
              step:"restore-customer-wallet-balance",
              entityType:"client",
              entityId:String(clientId),
              message:String(compensationError?.message||"The wallet compensation could not be confirmed.")
            }]
          });
          console.error("Customer wallet allocation compensation failed:",compensationError);
          const recoveryLogged=Boolean(recoveryIssue?._id);
          return res.status(503).json({
            success:false,
            recoveryLogged,
            recoveryIssueId:recoveryIssue?._id?String(recoveryIssue._id):undefined,
            message:recoveryLogged
              ?"The invoice and customer wallet could not be synchronized automatically. A financial recovery item has been recorded for review."
              :"The invoice and customer wallet could not be synchronized automatically, and the recovery alert could not be saved. Do not retry this wallet action. Contact support with invoice reference "+String(orderSnapshot._id)+"."
          });
        }
      }
    }
    console.error("Invoice customer-credit allocation error:",error);
    const duplicateWalletRequestId = Number(error?.code) === 11000 && (
      Number(error?.keyPattern?.["customerCreditHistory.requestId"]) === 1
      || String(error?.message || "").includes("unique_customer_wallet_request_per_business")
    );
    return res.status(error.status||(error.code===11000?409:400)).json({
      success:false,
      message:duplicateWalletRequestId
        ? "This wallet request ID was already accepted for another invoice. Refresh the invoice and confirm the original wallet update before trying again."
        : error.message||"Unable to update customer wallet credit for this invoice."
    });
  }finally{
    if(session)await session.endSession();
  }
});

router.put("/orders/:orderId/payments/:paymentId",auth,async(req,res)=>{
  const transactional=isReplicaSetAvailable();
  const session=transactional?await mongoose.startSession():null;
  let newlyReservedReferenceId=null;

  try{
    const uid=userId(req);
    if(!mongoose.isValidObjectId(req.params.orderId)||!mongoose.isValidObjectId(req.params.paymentId)){
      return res.status(400).json({success:false,message:"Invalid invoice or payment ID."});
    }

    const amount=round2(req.body?.amount);
    const method=req.body?.method||"Cash";
    const reference=String(req.body?.amountReference||"").trim();
    const paymentDate=new Date(req.body?.paymentDate||new Date());

    if(!Number.isFinite(amount)||amount<=0)return res.status(400).json({success:false,message:"Payment amount must be a valid number greater than zero."});
    if(!METHODS.includes(method))return res.status(400).json({success:false,message:"Invalid payment method."});
    if(Number.isNaN(paymentDate.getTime()))return res.status(400).json({success:false,message:"Invalid payment date."});
    if(reference.length>100)return res.status(400).json({success:false,message:"Payment reference must be at most 100 characters."});

    if(session)session.startTransaction();

    const findOrder=Order.findOne({_id:req.params.orderId,createdBy:uid}).lean();
    if(session)findOrder.session(session);
    const order=await findOrder;
    if(!order){const error=new Error("Invoice not found.");error.status=404;throw error;}

    const currentPayments=Array.isArray(order.payments)?order.payments:[];
    const paymentIndex=currentPayments.findIndex(item=>String(item?._id)===String(req.params.paymentId));
    if(paymentIndex<0){const error=new Error("Payment not found.");error.status=404;throw error;}
    const currentPayment=currentPayments[paymentIndex];
    const currentReference=String(currentPayment.amountReference||"").trim();

    const available=Number(order.dueAmount||0)+Number(currentPayment.amount||0);
    if(Math.round(amount*100)>Math.round(available*100)){
      throw new Error("Payment amount exceeds the available invoice balance.");
    }

    // One bulk-payment reference intentionally appears on several invoices.
    // Only a changed reference needs a duplicate check against other allocations.
    if(reference&&reference!==currentReference){
      const duplicateOrderQuery=Order.exists({
        createdBy:uid,
        "payments.amountReference":reference,
        $or:[
          {_id:{$ne:order._id}},
          {_id:order._id,payments:{$elemMatch:{_id:{$ne:currentPayment._id},amountReference:reference}}}
        ]
      });
      const duplicateLogQuery=PaymentLog.exists({userId:uid,reference});
      if(session){duplicateOrderQuery.session(session);duplicateLogQuery.session(session);}
      const [duplicateOrder,duplicateLog]=await Promise.all([duplicateOrderQuery,duplicateLogQuery]);
      if(duplicateOrder||duplicateLog){
        const error=new Error("Payment reference already exists. Use a different reference.");
        error.status=409;
        throw error;
      }
      newlyReservedReferenceId=await reservePaymentReference({
        createdBy:uid,reference,kind:"single",session
      });
    }

    // Preserve old references in the ledger too, including records created
    // before reference reservations were introduced.
    if(currentReference){
      await ensurePaymentReferenceReserved({
        createdBy:uid,reference:currentReference,kind:"historical",session
      });
    }

    const configuredPayment=await preparePaymentCustomFields({
      ownerId:uid,
      values:{amount,method,amountReference:reference,paymentDate},
      customFields:req.body?.customFields,
      existingValues:{
        amount:currentPayment.amount,
        method:currentPayment.method,
        amountReference:currentPayment.amountReference,
        paymentDate:currentPayment.paymentDate
      },
      existingCustomFields:currentPayment.customFields,
      isNewRecord:false
    });

    const nextPayments=currentPayments.map((item,index)=>index===paymentIndex?{
      ...item,
      amount,
      method,
      amountReference:reference,
      paymentDate,
      customFields:new Map(Object.entries(configuredPayment.customFields))
    }:item);
    const nextPayment=nextPayments[paymentIndex];
    const paymentRecordedAt=new Date();
    const paymentHistoryEvent={
      action:"edited",
      paymentId:currentPayment._id,
      effectiveAt:paymentRecordedAt,
      recordedAt:paymentRecordedAt,
      actor:uid,
      before:paymentAuditSnapshot(currentPayment),
      after:paymentAuditSnapshot(nextPayment)
    };
    const operation=buildPaymentArrayMutationOperation({
      orderId:order._id,
      createdBy:uid,
      expectedDueAmount:order.dueAmount,
      expectedPayments:order.payments,
      expectedUpdatedAt:order.updatedAt,
      nextPayments,
      paymentHistoryEvent
    });
    const updateQuery=Order.findOneAndUpdate(operation.filter,operation.update,operation.options);
    if(session)updateQuery.session(session);
    const updatedOrder=await updateQuery;
    if(!updatedOrder){
      const conflict=new Error("This invoice changed while you were editing the payment. Refresh it and try again.");
      conflict.status=409;
      throw conflict;
    }

    if(session)await session.commitTransaction();
    newlyReservedReferenceId=null;
    await syncClientDataSafely(updatedOrder.clientId,"a payment edit",userId(req));
    return res.json({success:true,message:"Payment updated successfully.",order:updatedOrder});
  }catch(error){
    if(session){
      try{if(session.inTransaction())await session.abortTransaction();}catch{}
    }else if(newlyReservedReferenceId){
      try{await releasePaymentReference({reservationId:newlyReservedReferenceId,createdBy:userId(req)});}
      catch(releaseError){console.error("Payment reference rollback failed:",releaseError);}
    }
    console.error("Payment update error:",error);
    return res.status(error.status||(error.code===11000?409:400)).json({
      success:false,message:error.message||"Unable to update payment."
    });
  }finally{
    if(session)await session.endSession();
  }
});

router.delete("/orders/:orderId/payments/:paymentId",auth,async(req,res)=>{
  const transactional=isReplicaSetAvailable();
  const session=transactional?await mongoose.startSession():null;

  try{
    const uid=userId(req);
    if(!mongoose.isValidObjectId(req.params.orderId)||!mongoose.isValidObjectId(req.params.paymentId)){
      return res.status(400).json({success:false,message:"Invalid invoice or payment ID."});
    }

    if(session)session.startTransaction();

    const findOrder=Order.findOne({_id:req.params.orderId,createdBy:uid}).lean();
    if(session)findOrder.session(session);
    const order=await findOrder;
    if(!order){const error=new Error("Invoice not found.");error.status=404;throw error;}

    const currentPayments=Array.isArray(order.payments)?order.payments:[];
    const paymentIndex=currentPayments.findIndex(item=>String(item?._id)===String(req.params.paymentId));
    if(paymentIndex<0){const error=new Error("Payment not found.");error.status=404;throw error;}
    const currentPayment=currentPayments[paymentIndex];
    const currentReference=String(currentPayment.amountReference||"").trim();
    if(currentReference){
      await ensurePaymentReferenceReserved({
        createdBy:uid,reference:currentReference,kind:"historical",session
      });
    }

    const nextPayments=currentPayments.filter((_,index)=>index!==paymentIndex);
    const paymentRecordedAt=new Date();
    const paymentHistoryEvent={
      action:"deleted",
      paymentId:currentPayment._id,
      effectiveAt:paymentRecordedAt,
      recordedAt:paymentRecordedAt,
      actor:uid,
      before:paymentAuditSnapshot(currentPayment)
    };
    const operation=buildPaymentArrayMutationOperation({
      orderId:order._id,
      createdBy:uid,
      expectedDueAmount:order.dueAmount,
      expectedPayments:order.payments,
      expectedUpdatedAt:order.updatedAt,
      nextPayments,
      paymentHistoryEvent
    });
    const updateQuery=Order.findOneAndUpdate(operation.filter,operation.update,operation.options);
    if(session)updateQuery.session(session);
    const updatedOrder=await updateQuery;
    if(!updatedOrder){
      const conflict=new Error("This invoice changed while you were deleting the payment. Refresh it and try again.");
      conflict.status=409;
      throw conflict;
    }

    if(session)await session.commitTransaction();
    await syncClientDataSafely(updatedOrder.clientId,"a payment deletion",userId(req));
    return res.json({success:true,message:"Payment deleted successfully.",order:updatedOrder});
  }catch(error){
    if(session){
      try{if(session.inTransaction())await session.abortTransaction();}catch{}
    }
    console.error("Payment delete error:",error);
    return res.status(error.status||(error.code===11000?409:400)).json({
      success:false,message:error.message||"Unable to delete payment."
    });
  }finally{
    if(session)await session.endSession();
  }
});

router.put("/orders/payments/bulk",auth,async(req,res)=>{
  const transactional=isReplicaSetAvailable();
  const session=transactional?await mongoose.startSession():null;
  const savedAllocations=[];
  const rollbackFailures=[];
  let rollbackIncomplete=false;
  let reservedReferenceId=null;
  const paymentLogId=new mongoose.Types.ObjectId();
  const bulkPaymentRequestId=new mongoose.Types.ObjectId().toString();
  let bulkPaymentReference="";
  let paymentLogSaveAttempted=false;

  try{
    const {method="Cash",amountReference="",splitType="proportional",updates,paymentDate}=req.body||{};
    const amount=round2(req.body?.amount);
    const reference=String(amountReference||"").trim();
    bulkPaymentReference=reference;
    const parsedDate=new Date(paymentDate);

    if(!METHODS.includes(method))throw new Error("Invalid payment method.");
    if(!referenceAllowed(reference))throw new Error("Payment reference is required and must be at most 100 characters.");
    if(!Number.isFinite(amount)||amount<=0||amount>10000000)throw new Error("Payment amount must be between 0.01 and 10,000,000.");
    if(!["proportional","custom"].includes(splitType))throw new Error("Invalid split type.");
    if(!Array.isArray(updates)||!updates.length)throw new Error("updates[] is required.");
    if(!paymentDate||Number.isNaN(parsedDate.getTime()))throw new Error("Valid paymentDate is required.");

    const configuredPayment=await preparePaymentCustomFields({
      ownerId:userId(req),
      values:{amount,method,amountReference:reference,paymentDate:parsedDate},
      customFields:req.body?.customFields,
      isNewRecord:true
    });

    const normalized=normalizePaymentUpdates(
      updates,
      value=>mongoose.isValidObjectId(value)
    );
    if(normalized.length>MAX_BULK_PAYMENT_ALLOCATIONS){
      throw new Error(`Bulk payments can include at most ${MAX_BULK_PAYMENT_ALLOCATIONS.toLocaleString("en-IN")} invoices at a time.`);
    }
    const byId=new Map(normalized.map(item=>[item.orderId,item.amount]));
    const ids=normalized.map(item=>item.orderId);

    if(session)session.startTransaction({writeConcern:{w:"majority",j:true}});

    const duplicateOrderQuery=Order.exists({"payments.amountReference":reference,createdBy:userId(req)});
    const duplicateLogQuery=PaymentLog.exists({userId:userId(req),reference});
    if(session){duplicateOrderQuery.session(session);duplicateLogQuery.session(session);}
    const [duplicateOrder,duplicateLog]=await Promise.all([duplicateOrderQuery,duplicateLogQuery]);
    if(duplicateOrder||duplicateLog){
      const conflict=new Error("Payment reference already exists. Use a different reference.");
      conflict.status=409;
      throw conflict;
    }
    reservedReferenceId=await reservePaymentReference({
      createdBy:userId(req),reference,kind:"bulk",session
    });

    const orderQuery=Order.find({_id:{$in:ids},createdBy:userId(req)});
    if(session)orderQuery.session(session);
    const orders=await orderQuery;
    if(orders.length!==ids.length)throw new Error("One or more selected invoices could not be found.");

    const active=orders.filter(o=>o.status!=="Cancelled"&&Number(o.dueAmount||0)>0);
    if(!active.length)throw new Error("All selected invoices are already paid or cancelled.");

    const activeIds=new Set(active.map(o=>String(o._id)));
    const skipped=orders.filter(o=>!activeIds.has(String(o._id))).map(o=>({
      orderId:o._id,
      reason:o.status==="Cancelled"?"cancelled":"fully_paid"
    }));

    let allocations=[];

    if(splitType==="proportional"){
      const totalDueCents=active.reduce((sum,o)=>sum+Math.round(Number(o.dueAmount||0)*100),0);
      const amountCents=Math.round(amount*100);
      if(amountCents>totalDueCents)throw new Error("Payment exceeds total due amount of selected orders.");

      const rows=active.map(order=>{
        const due=Math.round(Number(order.dueAmount||0)*100);
        const exact=due/totalDueCents*amountCents;
        const base=Math.floor(exact);
        return{order,due,base,frac:exact-base};
      });
      let remainder=amountCents-rows.reduce((sum,row)=>sum+row.base,0);
      rows.sort((a,b)=>b.frac-a.frac);
      for(const row of rows){
        if(remainder<=0)break;
        const give=Math.min(row.due-row.base,remainder);
        row.base+=give;
        remainder-=give;
      }
      if(remainder!==0)throw new Error("Unable to allocate payment without exceeding invoice dues.");
      allocations=rows.filter(row=>row.base>0).map(row=>({order:row.order,appliedAmount:row.base/100}));
    }else{
      allocations=active.map(order=>{
        const applied=round2(byId.get(String(order._id))||0);
        if(Math.round(applied*100)>Math.round(Number(order.dueAmount||0)*100)){
          throw new Error(`Custom allocation exceeds invoice due for ${order.orderNumber||order._id}.`);
        }
        return{order,appliedAmount:applied};
      }).filter(item=>item.appliedAmount>0);

      const totalCustom=round2(allocations.reduce((sum,item)=>sum+item.appliedAmount,0));
      if(Math.abs(totalCustom-amount)>0.01)throw new Error("Custom allocations must equal payment amount.");
    }

    if(!allocations.length)throw new Error("No positive payment allocations.");

    const allocatedCents=allocations.reduce((sum,item)=>sum+Math.round(item.appliedAmount*100),0);
    if(allocatedCents!==Math.round(amount*100))throw new Error("Payment allocation must equal payment amount.");

    for(const item of allocations){
      const paymentId=new mongoose.Types.ObjectId();
      const paymentRecordedAt=new Date();
      const paymentData={
        _id:paymentId,
        amount:item.appliedAmount,
        paymentDate:parsedDate,
        createdAt:paymentRecordedAt,
        method,
        amountReference:reference,
        processedBy:userId(req),
        customFields:configuredPayment.customFields
      };
      const paymentHistoryEvent={
        action:"added",
        paymentId,
        effectiveAt:parsedDate,
        recordedAt:paymentRecordedAt,
        actor:userId(req),
        invoiceDueBefore:round2(Number(item.order.dueAmount||0)),
        invoiceDueAfter:Math.max(0,round2(Number(item.order.dueAmount||0)-item.appliedAmount)),
        after:paymentAuditSnapshot(paymentData)
      };
      const operation=buildPaymentAppendOperation({
        orderId:item.order._id,
        createdBy:userId(req),
        amount:item.appliedAmount,
        expectedDueAmount:Number(item.order.dueAmount||0),
        payment:paymentData,
        existingPayments:item.order.payments||[],
        paymentHistoryEvent
      });
      const paymentWrite=Order.findOneAndUpdate(
        operation.filter,
        operation.update,
        operation.options
      );
      if(session)paymentWrite.session(session);
      // Register the preallocated payment ID before awaiting the write. If
      // MongoDB commits the allocation but its acknowledgement is lost, the
      // catch path can still locate and remove this exact payment in standalone
      // mode instead of releasing the reserved reference with a partial batch.
      savedAllocations.push({
        orderId:item.order._id,
        createdBy:userId(req),
        paymentId,
        appliedAmount:item.appliedAmount,
        paymentSnapshot:paymentAuditSnapshot(paymentData)
      });
      const updatedOrder=await paymentWrite;
      if(!updatedOrder){
        const conflict=new Error(
          `Invoice ${item.order.orderNumber||item.order._id} changed while this bulk payment was processing. Refresh the selected invoices and try again.`
        );
        conflict.status=409;
        throw conflict;
      }

      // The preallocated payment ID is the rollback key; do not derive it
      // from the array tail, which may be affected by a concurrent append.
    }

    const log=new PaymentLog({
      _id:paymentLogId,
      reference,
      method,
      totalAmount:amount,
      splitType,
      paymentDate:parsedDate,
      userId:userId(req),
      allocations:allocations.map(item=>({
        orderId:item.order._id,
        appliedAmount:item.appliedAmount,
        orderNumber:item.order.orderNumber||"",
        clientName:item.order.companyName||""
      })),
      skippedOrders:skipped,
      transactionMetadata:{batchSize:ids.length},
      status:skipped.length?"partially_completed":"completed",
      customFields:configuredPayment.customFields
    });
    paymentLogSaveAttempted=true;
    await log.save(session?{session}:undefined);

    if(session)await session.commitTransaction();
    reservedReferenceId=null;

    const clientIds=[...new Set(allocations.map(item=>String(item.order.clientId||"")).filter(Boolean))];
    await Promise.allSettled(clientIds.map(clientId=>syncClientDataSafely(clientId,"a bulk payment",userId(req))));

    return res.json({
      success:true,
      message:"Bulk payment processed successfully.",
      reference,
      method,
      splitType,
      totalAmount:amount,
      paymentDate:parsedDate,
      allocations:allocations.map(item=>({
        orderId:item.order._id,
        orderNumber:item.order.orderNumber||"",
        appliedAmount:item.appliedAmount
      })),
      skippedOrders:skipped
    });
  }catch(error){
    if(session){
      try{
        if(session.inTransaction())await session.abortTransaction();
      }catch(rollbackError){
        rollbackIncomplete=true;
        rollbackFailures.push({step:"abort-transaction",message:String(rollbackError?.message||rollbackError)});
        console.error("Bulk payment transaction rollback failed:",rollbackError);
      }
    }else if(savedAllocations.length){
      for(const item of savedAllocations.reverse()){
        let rolledBack=false;
        try{
          // Retry with the latest balance snapshot. The exact-match guard keeps
          // this compensating write from overwriting a concurrent payment's
          // derived totals.
          for(let attempt=0;attempt<5;attempt+=1){
            const current=await Order.findOne({
              _id:item.orderId,
              createdBy:item.createdBy,
              "payments._id":item.paymentId
            }).select("dueAmount").lean();
            if(!current){
              rolledBack=true;
              break;
            }

            const expectedDue=current.dueAmount===undefined
              ?{$exists:false}
              :current.dueAmount;
            const restored=await Order.findOneAndUpdate(
              {
                _id:item.orderId,
                createdBy:item.createdBy,
                "payments._id":item.paymentId,
                dueAmount:expectedDue
              },
              {$pull:{payments:{_id:item.paymentId},paymentHistory:{paymentId:item.paymentId}}},
              {new:true}
            );
            if(restored){
              rolledBack=true;
              break;
            }
          }
          if(!rolledBack){
            throw new Error("Invoice balance kept changing during payment rollback.");
          }
        }catch(rollbackError){
          rollbackIncomplete=true;
          rollbackFailures.push({step:"remove-invoice-payment",entityType:"invoice",entityId:String(item.orderId||""),message:String(rollbackError?.message||rollbackError)});
          console.error("Bulk payment rollback failed:",rollbackError);
        }
      }
    }
    if(!session&&paymentLogSaveAttempted){
      try{
        // A batch-log insert may commit even when its acknowledgement is lost.
        // Remove that exact preallocated log ID while compensating the invoices.
        await PaymentLog.deleteOne({_id:paymentLogId,userId:userId(req)});
      }catch(rollbackError){
        rollbackIncomplete=true;
        rollbackFailures.push({
          step:"remove-bulk-payment-log",
          entityType:"paymentLog",
          entityId:String(paymentLogId),
          message:String(rollbackError?.message||rollbackError)
        });
        console.error("Bulk payment log rollback failed:",rollbackError);
      }
    }
    if(!session&&reservedReferenceId&&!rollbackIncomplete){
      try{
        await releasePaymentReference({reservationId:reservedReferenceId,createdBy:userId(req)});
        reservedReferenceId=null;
      }catch(releaseError){
        rollbackIncomplete=true;
        rollbackFailures.push({step:"release-payment-reference",message:String(releaseError?.message||releaseError)});
        console.error("Bulk payment reference rollback failed:",releaseError);
      }
    }
    console.error("Bulk payment error:",error);
    if(rollbackIncomplete){
      const recoveryIssue = await recordFinancialRecoveryIssue({
        createdBy:userId(req),
        operation:"bulk-payment",
        requestId:bulkPaymentRequestId,
        summary:"Bulk payment failed and one or more compensation steps did not complete.",
        originalError:error?.message||error,
        invoiceIds:savedAllocations.map(item=>item.orderId),
        paymentReference:bulkPaymentReference,
        paymentLogId,
        paymentReferenceId:reservedReferenceId,
        paymentAllocations:savedAllocations.map(item=>({
          invoiceId:item.orderId,
          paymentId:item.paymentId,
          appliedAmount:item.appliedAmount,
          paymentSnapshot:item.paymentSnapshot
        })),
        recoveryFailures:rollbackFailures
      });
      const recoveryLogged = Boolean(recoveryIssue?._id);
      return res.status(500).json({
        success:false,
        recoveryActionRequired:true,
        recoveryLogged,
        ...(recoveryIssue?._id ? { recoveryIssueId:String(recoveryIssue._id) } : {}),
        message:recoveryLogged
          ? "Bulk payment failed and automatic rollback could not be completed. A recovery item has been recorded. Do not repeat this payment; review Financial Recovery."
          : "Bulk payment failed and automatic rollback could not be completed. The recovery alert could not be saved. Do not repeat this payment; contact support for manual reconciliation."
      });
    }
    return res.status(error.status||400).json({success:false,message:error.message||"Unable to process bulk payment."});
  }finally{
    if(session)await session.endSession();
  }
});

function referenceAllowed(value){const x=String(value||"").trim();return x.length>0&&x.length<=100;}

function invoiceEscape(value){
  return String(value ?? "")
    .replace(/&/g,"&amp;")
    .replace(/</g,"&lt;")
    .replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;")
    .replace(/'/g,"&#39;");
}

function renderSimpleInvoiceHtml({order,profile,client}){
  const dueDate=new Date(order.orderDate||new Date());
  const terms=Number(order.paymentTerms);
  if(Number.isFinite(terms))dueDate.setDate(dueDate.getDate()+terms);
  const profileAddress=businessSnapshot
    ?String(businessSnapshot.address||"")
    :[
      profile.companyAddress,
      profile.addressLine2,
      [profile.city,profile.district,profile.state,profile.pinCode,profile.country].filter(Boolean).join(", ")
    ].filter(Boolean).join(", ");
  const profileLogoUrl=getPublicOrganizationLogoUrl(profile.logoUrl,order.createdBy);

  const invoiceTotal=getInvoiceRevenue(order);
  const calculatedFinalRevenue=Number(order.finalRevenue);
  const roundOff=Number.isFinite(calculatedFinalRevenue)&&calculatedFinalRevenue>0
    ?round2(invoiceTotal-calculatedFinalRevenue)
    :Number(order.roundOff||0);
  const invoiceSubTotal=round2(Number(order.totalCost||0)+Number(order.discountAmount||0));
  const lineFinancials=buildInvoiceLineFinancials(order.subOrders||[],order.discountRate||0,{
    ...(order.discountAmount!==undefined&&order.discountAmount!==null?{targetSubtotal:invoiceSubTotal}:{}),
    ...(order.totalCost!==undefined&&order.totalCost!==null?{targetTaxableTotal:Number(order.totalCost)}:{})
  }).lines;
  const rows=(order.subOrders||[]).map((item,index)=>{
    const qtyUnit=item.qtyUnit||"PCS";
    const line=lineFinancials[index]||{};
    const billableQty=Number(line.billableQuantity||0);
    const amount=Number(line.amount||0);
    return `<tr>
      <td>${index+1}</td>
      <td>${invoiceEscape(item.orderName||"")}</td>
      <td>${invoiceEscape(item.designNumber||"")}</td>
      <td>${invoiceEscape(item.hsnCode??"")}</td>
      <td>${billableQty.toFixed(2)} ${invoiceEscape(qtyUnit)}</td>
      <td>${Number(item.unitPrice||0).toFixed(2)}</td>
      <td>${amount.toFixed(2)}</td>
    </tr>`;
  }).join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invoice ${invoiceEscape(order.orderNumber||"")}</title>
  <style>
    body{font-family:Arial,sans-serif;margin:0;padding:24px;color:#111;background:#fff}
    .sheet{max-width:1100px;margin:0 auto}
    .top{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #111;padding-bottom:14px}
    .brand{display:flex;align-items:flex-start;gap:14px;min-width:0}
    .brand-logo{width:88px;height:88px;object-fit:contain;flex:0 0 auto}
    h1,h2,p{margin:0 0 6px}.muted{color:#555}
    table{width:100%;border-collapse:collapse;margin-top:18px}
    th,td{border:1px solid #222;padding:7px;font-size:13px}
    th{background:#f3f3f3}.right{text-align:right}
    .summary{margin-left:auto;width:320px;margin-top:16px}
    .summary div{display:flex;justify-content:space-between;padding:4px 0;gap:12px}
    .summary .settlement-row{border-top:1px solid #cbd5e1;margin-top:8px;padding-top:9px;font-weight:700}
    .summary .credit-row{color:#385875;font-size:12px}
    @media print{body{padding:0}.sheet{max-width:none}}
  </style></head><body><div class="sheet">
  <div class="top"><div class="brand">${profileLogoUrl?`<img class="brand-logo" src="${invoiceEscape(profileLogoUrl)}" alt="Organization logo">`:""}<div><div class="muted">${invoiceEscape(profile.headerTitle||"TAX INVOICE")}</div><h1>${invoiceEscape(profile.companyName||"Company")}</h1><div>${invoiceEscape(profileAddress)}</div><div>GSTIN: ${invoiceEscape(profile.gstin||"")}</div><div>Phone: ${invoiceEscape(profile.phoneNumber1||"")}</div>${profile.emailAddress?`<div>Email: ${invoiceEscape(profile.emailAddress)}</div>`:""}${profile.website?`<div>Website: ${invoiceEscape(profile.website)}</div>`:""}</div></div>
  <div><h2>Invoice</h2><div><b>No.:</b> ${invoiceEscape(order.orderNumber||"")}</div><div><b>Date:</b> ${invoiceEscape(new Date(order.orderDate||new Date()).toLocaleDateString("en-IN"))}</div><div><b>LR / Consignment No.:</b> ${invoiceEscape(order.lrNo||"")}</div><div><b>Delivery Challan:</b> ${invoiceEscape(order.challanNumber||"")}</div><div><b>Due:</b> ${invoiceEscape(dueDate.toLocaleDateString("en-IN"))}</div></div></div>
  <div style="margin-top:18px"><h3>Bill To</h3><div><b>${invoiceEscape(order.companyName||client?.companyName||client?.name||"Customer")}</b></div><div>${invoiceEscape(order.Address||client?.address||"")}</div><div>${invoiceEscape(order.City||client?.city||"")}, ${invoiceEscape(order.State||client?.state||"")}</div><div>GSTIN: ${invoiceEscape(order.gstNumber||client?.gstNumber||"")}</div></div>
  <table><thead><tr><th>#</th><th>Description</th><th>Design</th><th>HSN</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${rows||'<tr><td colspan="7">No line items.</td></tr>'}</tbody></table>
  <div class="summary"><div><span>Subtotal</span><span>₹${round2(Number(order.totalCost||0)+Number(order.discountAmount||0)).toFixed(2)}</span></div><div><span>Discount</span><span>-₹${Number(order.discountAmount||0).toFixed(2)}</span></div><div><span>Taxable</span><span>₹${Number(order.totalCost||0).toFixed(2)}</span></div><div><span>Tax</span><span>₹${Number(order.taxAmount||0).toFixed(2)}</span></div>${Number(order.shippingCharges||0)>0?`<div><span>Shipping charges</span><span>₹${Number(order.shippingCharges).toFixed(2)}</span></div>`:""}${Number(order.otherCharges||0)>0?`<div><span>Other charges</span><span>₹${Number(order.otherCharges).toFixed(2)}</span></div>`:""}<div><span>Round Off</span><span>₹${roundOff.toFixed(2)}</span></div><div style="border-top:2px solid #111;font-weight:700"><span>Invoice Total</span><span>₹${invoiceTotal.toFixed(2)}</span></div></div>
  <div class="summary settlement-row">
    <div><span>Payment status</span><span>${invoiceEscape(order.paymentStatus||"Unpaid")}</span></div>
    <div><span>Payments received</span><span>₹${Number(order.paidAmount||0).toFixed(2)}</span></div>
    ${Number(order.creditAppliedAmount||0)>0?`<div class="credit-row"><span>Credit Note adjustments applied</span><span>₹${Number(order.creditAppliedAmount).toFixed(2)}</span></div>`:""}
    ${Number(order.customerCreditAppliedAmount||0)>0?`<div class="credit-row"><span>Customer wallet credit applied</span><span>₹${Number(order.customerCreditAppliedAmount).toFixed(2)}</span></div>`:""}
    <div><span>Balance due</span><span>₹${Number(order.dueAmount||0).toFixed(2)}</span></div>
  </div>
  </div></body></html>`;
}

const defaultInvoiceConfiguration=()=>({
  pageSize:"A4",
  accentColor:"#111827",
  invoiceTitle:"TAX INVOICE",
  header:{showHeaderTitle:true,showCompanyName:true,showGST:true,showPhones:true,showAddress:true},
  receiver:{showName:true,showAddress:true,showMobile:true,showState:true,showGSTIN:true},
  invoiceDetails:{showChallan:true,showInvoiceNo:true,showInvoiceDate:true,showDueDate:true,showPaymentTerms:true,showEwayBill:true},
  itemColumns:[
    {key:"sr",label:"Sr",visible:true,order:0,width:5},{key:"description",label:"Desc.",visible:true,order:1,width:17},
    {key:"designNumber",label:"Design No.",visible:true,order:2,width:13},{key:"hsnCode",label:"HSN",visible:true,order:3,width:9},
    {key:"quantity",label:"Qty",visible:true,order:4,width:8},{key:"qtyUnit",label:"Unit",visible:true,order:5,width:5},
    {key:"cut",label:"Cut",visible:true,order:6,width:7},{key:"MTR",label:"MTR",visible:true,order:7,width:7},
    {key:"unitPrice",label:"Rate",visible:true,order:8,width:8},{key:"amount",label:"Amount",visible:true,order:9,width:8},
    {key:"discount",label:"Disc.",visible:true,order:10,width:7},{key:"taxable",label:"Taxable",visible:true,order:11,width:12}
  ],
  summary:{showDiscount:true,showTax:true,showRoundOff:true,showBankDetails:true,showTerms:true,showWebCredit:true}
});

async function renderInvoice(order,res,request,designOverride,renderOptions={}){
  const storedProfile=await Profile.findOne({createdBy:String(order.createdBy)}).lean()||{};
  const businessSnapshot=renderOptions.businessSnapshot||null;
  const profile=businessSnapshot?{
    ...storedProfile,
    companyName:businessSnapshot.companyName||businessSnapshot.legalName||"Company",
    companyAddress:businessSnapshot.address||"",
    addressLine2:"",
    city:businessSnapshot.city||"",
    district:"",
    state:businessSnapshot.state||"",
    country:businessSnapshot.country||"",
    pinCode:businessSnapshot.pinCode||"",
    gstin:businessSnapshot.gstin||"",
    pan:businessSnapshot.pan||"",
    phoneNumber1:businessSnapshot.phone||"",
    phoneNumber2:"",
    emailAddress:businessSnapshot.email||"",
    website:businessSnapshot.website||"",
    stateCode:businessSnapshot.stateCode||"",
    bankName:businessSnapshot.bankName||"",
    accountNo:businessSnapshot.accountNo||"",
    branchName:businessSnapshot.branchName||"",
    ifsc:businessSnapshot.ifsc||"",
    logoUrl:businessSnapshot.logoUrl||""
  }:storedProfile;
  const storedInvoiceConfig=await InvoiceConfiguration.findOne({createdBy:String(order.createdBy)}).lean()||defaultInvoiceConfiguration();
  const invoiceConfig={
    ...storedInvoiceConfig,
    ...(renderOptions.documentType==="quotation"?{invoiceTitle:"QUOTATION"}:{}),
    ...(Array.isArray(renderOptions.itemColumns)?{itemColumns:renderOptions.itemColumns}:{}),
    design:sanitizeInvoiceDesign(designOverride===undefined?storedInvoiceConfig.design:designOverride,String(order.createdBy))
  };
  const publicUploadBaseUrl=request?.protocol&&request?.get?.("host")
    ?request.protocol+"://"+request.get("host")
    :"";
  const logoPath=getPublicOrganizationLogoUrl(profile.logoUrl,order.createdBy);
  const profileLogoUrl=logoPath&&publicUploadBaseUrl?publicUploadBaseUrl+logoPath:logoPath;
  const activeDesign=invoiceConfig.design?.templates?.find(item=>item.id===invoiceConfig.design.activeTemplateId);
  const orderSubTotal=renderOptions.orderSubTotal!==undefined
    ?round2(renderOptions.orderSubTotal)
    :round2(Number(order.totalCost||0)+Number(order.discountAmount||0));
  const invoiceLineFinancials=Array.isArray(renderOptions.invoiceLineFinancials)
    ?renderOptions.invoiceLineFinancials
    :buildInvoiceLineFinancials(order.subOrders||[],order.discountRate||0,{
      ...(order.discountAmount!==undefined&&order.discountAmount!==null?{targetSubtotal:orderSubTotal}:{}),
      ...(order.totalCost!==undefined&&order.totalCost!==null?{targetTaxableTotal:Number(order.totalCost)}:{})
    }).lines;
  const invoicePages=invoiceConfig.design?.enabled&&activeDesign
    ?buildInvoiceDesignPages(activeDesign,order.subOrders||[],{
      itemColumns:invoiceConfig.itemColumns,discountRate:order.discountRate||0,invoiceLineFinancials
    })
    :[];
  const client=renderOptions.customerSnapshot
    ?{phone:renderOptions.customerSnapshot.phone||"",state:renderOptions.customerSnapshot.state||""}
    :(order.clientId?await Client.findOne({_id:order.clientId,createdBy:String(order.createdBy)}).lean():null);
  const dueDate=renderOptions.dueDate?new Date(renderOptions.dueDate):new Date(order.orderDate||new Date());
  const taxBreakdown=renderOptions.taxBreakdown||getInvoiceTaxBreakdown(order,profile);
  const terms=Number(order.paymentTerms);
  if(!renderOptions.dueDate&&Number.isFinite(terms))dueDate.setDate(dueDate.getDate()+terms);
  const profileAddress=[
    profile.companyAddress,
    profile.addressLine2,
    [profile.city,profile.district,profile.state,profile.pinCode,profile.country].filter(Boolean).join(", ")
  ].filter(Boolean).join(", ");

  try{
    const html=await ejs.renderFile(path.join(__dirname,"../public/invoiceTable.ejs"),{
      invoiceConfig,
      invoicePages,
      invoiceLineFinancials,
      documentType:renderOptions.documentType||"invoice",
      isPublicPrintView:renderOptions.isPublicPrintView===true,
      quotationTerms:Array.isArray(renderOptions.termsAndConditions)?renderOptions.termsAndConditions:[],
      documentDesignValues:renderOptions.documentDesignValues||null,
      profileLogoUrl,
      publicUploadBaseUrl,
      profileHeaderTitle:profile.headerTitle||"Invoice",profileCompanyName:profile.companyName||"Company",profileCompanyAddress:profileAddress,profileEmailAddress:profile.emailAddress||"",profileWebsite:profile.website||"",profilePhoneNumber1:profile.phoneNumber1||"",profilePhoneNumber2:profile.phoneNumber2||"",profileGstNumber:profile.gstin||"",profilePanNumber:profile.pan||"",profileBankName:profile.bankName||"",profileAccountNo:profile.accountNo||"",profileBranchName:profile.branchName||"",profileIfsc:profile.ifsc||"",
      clientChallanNumber:order.challanNumber||"",orderLrNo:order.lrNo||"",clientCompanyName:order.companyName||"",clientAddress:order.Address||"",clientPhoneNumber:client?.phone||"",clientGstNumber:order.gstNumber||"",clientState:client?.state||order.State||"",
      orderNumber:order.orderNumber||"",createdAt:new Date(order.orderDate).toLocaleDateString("en-IN"),dueDate:dueDate.toLocaleDateString("en-IN"),paymentTerm:order.paymentTerms||"",ewayBillNo:order.ewbDetails?.ewbNo||"N/A",subOrders:order.subOrders||[],orderPaidAmount:renderOptions.documentType==="quotation"?0:Number(order.paidAmount??(order.payments||[]).reduce((sum,payment)=>sum+Number(payment.amount||0),0)),orderTotalCost:order.totalCost||0,orderSubTotal:orderSubTotal,orderDisRate:order.discountRate||0,orderDiscountAmount:order.discountAmount||0,orderShippingCharges:Number(order.shippingCharges||0),orderOtherCharges:Number(order.otherCharges||0),isInterStateSupply:taxBreakdown.isInterStateSupply,orderTax:taxBreakdown.orderTax,orderTaxAmount:taxBreakdown.orderTaxAmount,orderSgstTaxAmount:taxBreakdown.orderSgstTaxAmount,orderIgstTax:taxBreakdown.orderIgstTax,orderIgstTaxAmount:taxBreakdown.orderIgstTaxAmount,orderFinalRevenue:order.finalRevenue||0,orderFinalRevenueRoundOff:round2(getInvoiceRevenue(order)-Number(order.finalRevenue||0)),orderFinalRevenueAfterRoundOff:getInvoiceRevenue(order),orderFinalRevenueInWords:numberToWords(getInvoiceRevenue(order)),paymentStatus:renderOptions.documentType==="quotation"?"Not applicable":order.paymentStatus,dueAmount:renderOptions.documentType==="quotation"?0:(order.dueAmount||0),creditAppliedAmount:renderOptions.documentType==="quotation"?0:(order.creditAppliedAmount||0),customerCreditAppliedAmount:renderOptions.documentType==="quotation"?0:(order.customerCreditAppliedAmount||0),payments:renderOptions.documentType==="quotation"?[]:(order.payments||[])
    });
    if(renderOptions.returnHtml === true) return html;
    return res.type("html").send(html);
  }catch(error){
    console.error("Invoice template render failed:",error);
    if(renderOptions.returnHtml === true) throw error;
    if(renderOptions.documentType==="quotation")return res.status(500).type("text").send("Unable to render this quotation design.");
    return res.type("html").send(renderSimpleInvoiceHtml({order,profile,client}));
  }
}

function buildQuotationDesignPreview(quotation,request){
  const customer=quotation.customerSnapshot||{};
  const business=quotation.businessSnapshot||{};
  const apiBase=request?.protocol&&request?.get?.("host")?request.protocol+"://"+request.get("host"):"";
  const logoPath=getPublicOrganizationLogoUrl(business.logoUrl,quotation.createdBy);
  const money=value=>"₹ "+Number(value||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
  const date=value=>value?new Date(value).toLocaleDateString("en-IN"):"—";
  const items=(quotation.items||[]).map((item,index)=>({
    sr:String(index+1),description:item.name||"",designNumber:item.sku||"",hsnCode:item.hsnSac||"",
    quantity:String(item.quantity??0),qtyUnit:item.qtyUnit||"PCS",cut:String(item.cut||0),
    MTR:String(item.MTR||0),shortPcs:String(item.shortPcs||0),
    unitPrice:Number(item.unitPrice||0).toFixed(2),amount:Number(item.amount||0).toFixed(2),
    discount:Number(quotation.discountRate||0).toFixed(2)+"%",taxable:Number(item.taxableAmount||0).toFixed(2)
  }));
  const fields={
    company_name:business.companyName||business.legalName||"Company",
    company_address:business.address||"",company_gstin:business.gstin||"",
    company_phone:business.phone||"",company_email:business.email||"",
    customer_name:customer.displayName||customer.companyName||"",
    customer_address:customer.billingAddress||"",customer_phone:customer.phone||"",
    customer_gstin:customer.gstNumber||"",customer_state:customer.state||"",
    invoice_title:"QUOTATION",invoice_no:quotation.quoteNumber||"",
    invoice_date:date(quotation.quoteDate),due_date:date(quotation.expiryDate),
    payment_terms:quotation.paymentTerms==="Advance"?"Pay in advance":"Net "+String(quotation.paymentTerms||"30")+" days",
    subtotal:money(quotation.subTotal),discount:money(quotation.discountAmount),
    taxable_value:money(quotation.taxableValue),cgst:money(quotation.cgstAmount),
    sgst:money(quotation.sgstAmount),igst:money(quotation.igstAmount),
    shipping_charges:money(quotation.shippingCharges),other_charges:money(quotation.otherCharges),
    round_off:money(quotation.roundOff),grand_total:money(quotation.grandTotal),
    amount_words:quotation.amountInWords||"",
    bank_details:[
      business.bankName&&"Bank: "+business.bankName,
      business.accountNo&&"Account no.: "+business.accountNo,
      business.branchName&&"Branch: "+business.branchName,
      business.ifsc&&"IFSC: "+business.ifsc
    ].filter(Boolean).join("\n"),
    terms:(quotation.termsAndConditions||[]).join("\n"),
    signature:quotation.showSignature===true
      ? ["For, "+(business.companyName||business.legalName||"Company"),business.contactPerson,quotation.signatureLabel||"Authorized Signatory"].filter(Boolean).join(" · ")
      : ""
  };
  return {
    fields,items,itemColumns:defaultInvoiceConfiguration().itemColumns,
    totals:{
      subtotal:money(quotation.subTotal),discount:money(quotation.discountAmount),
      taxableValue:money(quotation.taxableValue),tax:money(quotation.taxAmount),
      grandTotal:money(quotation.grandTotal),paid:"—",due:"—"
    },
    logoUrl:logoPath?(logoPath.startsWith("http")?logoPath:apiBase+logoPath):""
  };
}

function quotationToDesignOrder(quotation){
  const customer=quotation.customerSnapshot||{};
  return {
    _id:quotation._id,createdBy:quotation.createdBy,orderNumber:quotation.quoteNumber,
    orderDate:quotation.quoteDate||new Date(),
    companyName:customer.companyName||customer.displayName||"",
    Address:customer.billingAddress||"",State:customer.state||"",City:customer.city||"",
    pinCode:customer.pinCode||"",stateCode:customer.stateCode||"",gstNumber:customer.gstNumber||"",
    paymentTerms:quotation.paymentTerms||"30",
    discountRate:Number(quotation.discountRate||0),discountAmount:Number(quotation.discountAmount||0),
    totalCost:Number(quotation.taxableValue||0),shippingCharges:Number(quotation.shippingCharges||0),
    otherCharges:Number(quotation.otherCharges||0),taxPercentage:Number(quotation.taxPercentage||0),
    taxAmount:Number(quotation.taxAmount||0),totalAmount:Number(quotation.grandTotal||0),
    finalRevenue:Number(quotation.grandTotal||0)-Number(quotation.roundOff||0),
    roundOffFinalRevenue:Number(quotation.grandTotal||0),
    paidAmount:0,dueAmount:0,payments:[],paymentStatus:"Unpaid",ewbDetails:{},
    subOrders:(quotation.items||[]).map(item=>({
      productId:item.productId||null,orderName:item.name||"",designNumber:item.sku||"",
      hsnCode:item.hsnSac||"",qtyUnit:item.qtyUnit||"PCS",quantity:Number(item.quantity||0),
      cut:Number(item.cut||0),MTR:Number(item.MTR||0),shortPcs:Number(item.shortPcs||0),
      unitPrice:Number(item.unitPrice||0)
    }))
  };
}

function quotationRenderOptions(quotation,request){
  const preview=buildQuotationDesignPreview(quotation,request);
  return {
    documentType:"quotation",
    termsAndConditions:Array.isArray(quotation.termsAndConditions)?quotation.termsAndConditions:[],
    businessSnapshot:quotation.businessSnapshot||{},
    customerSnapshot:quotation.customerSnapshot||{},
    dueDate:quotation.expiryDate||null,
    orderSubTotal:quotation.subTotal,
    itemColumns:preview.itemColumns,
    invoiceLineFinancials:(quotation.items||[]).map(item=>({
      amount:Number(item.amount||0),
      discountAmount:Number(item.discountAmount||0),
      taxableAmount:Number(item.taxableAmount||0)
    })),
    taxBreakdown:{
      isInterStateSupply:Boolean(quotation.isInterStateSupply),
      orderTax:Number(quotation.taxPercentage||0),
      orderTaxAmount:Number(quotation.taxAmount||0),
      orderSgstTaxAmount:Number(quotation.sgstAmount||0),
      orderIgstTax:Number(quotation.taxPercentage||0),
      orderIgstTaxAmount:Number(quotation.igstAmount||0)
    },
    documentDesignValues:preview.fields
  };
}

router.renderQuotationHtmlForEmail = async (quotation, request) => {
  const design = sanitizeQuotationDesign(
    quotation.documentDesign,
    String(quotation.createdBy)
  );
  const html = await renderInvoice(
    quotationToDesignOrder(quotation),
    null,
    request,
    design,
    {
      ...quotationRenderOptions(quotation, request),
      returnHtml: true,
      isPublicPrintView: false
    }
  );
  if (typeof html !== "string" || !/<html[\s>]/i.test(html)) {
    throw new Error("The saved quotation design did not produce a printable document.");
  }
  return html;
};

router.get("/public-quotation-print/:token",publicQuotationPrintLimiter,async(req,res)=>{
  try{
    const token=String(req.params.token||"");
    if(!isValidPublicQuotationToken(token)){
      return res.status(404).type("text").send("This quotation link is unavailable or has expired.");
    }
    const quotation=await Quotation.findOne({
      publicAccessTokenHash:hashPublicQuotationToken(token),
      publicAccessTokenExpiresAt:{$gt:new Date()},
      publicAccessTokenRevokedAt:null,
      isCurrentRevision:true,
      status:{$in:["Sent","Viewed","Expired","Accepted","Rejected"]}
    }).select("+publicAccessTokenHash").lean();
    if(!quotation){
      return res.status(404).type("text").send("This quotation link is unavailable or has expired.");
    }
    res.set("Cache-Control","no-store, private");
    res.set("Referrer-Policy","no-referrer");
    res.set("X-Robots-Tag","noindex, nofollow, noarchive");
    return renderInvoice(
      quotationToDesignOrder(quotation),
      res,
      req,
      sanitizeQuotationDesign(quotation.documentDesign,String(quotation.createdBy)),
      {...quotationRenderOptions(quotation,req),isPublicPrintView:true}
    );
  }catch(error){
    console.error("Public quotation print failed:",error);
    return res.status(500).type("text").send("Unable to prepare this quotation for printing. Refresh the customer link and try again.");
  }
});

router.get("/quotation-design/preview-records",auth,async(req,res)=>{
  try{
    const records=await Quotation.find({
      createdBy:userId(req),isCurrentRevision:true,status:{$in:["Draft","Sent","Viewed"]}
    }).sort({quoteDate:-1,_id:-1}).limit(60).select("quoteNumber customerSnapshot").lean();
    return res.json({records:records.map(quote=>({
      id:String(quote._id),orderNumber:quote.quoteNumber,
      companyName:quote.customerSnapshot?.displayName||quote.customerSnapshot?.companyName||"Customer"
    }))});
  }catch(error){return res.status(500).json({message:"Unable to load quotation preview records."});}
});

router.get("/quotation-design/preview/:quotationId",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.quotationId))return res.status(400).json({message:"Invalid quotation ID."});
    const quote=await Quotation.findOne({
      _id:req.params.quotationId,createdBy:userId(req),isCurrentRevision:true
    }).lean();
    if(!quote)return res.status(404).json({message:"Quotation not found."});
    return res.json({preview:buildQuotationDesignPreview(quote,req)});
  }catch(error){return res.status(500).json({message:"Unable to load this quotation preview."});}
});

router.post("/sample-quotation-design-preview",auth,async(req,res)=>{
  try{
    if(!req.body?.design||typeof req.body.design!=="object"||Array.isArray(req.body.design)){
      return res.status(400).json({message:"Choose a valid quotation design to preview."});
    }
    const ownerId=userId(req),quoteDate=new Date();
    const sample={
      _id:new mongoose.Types.ObjectId(),createdBy:ownerId,quoteNumber:"QT-SAMPLE-0001",
      quoteDate,expiryDate:new Date(quoteDate.getTime()+15*86400000),paymentTerms:"30",
      businessSnapshot:{companyName:"Sample Business",address:"Business address · City · PIN",gstin:"24ABCDE1234F1Z5",phone:"+91 98765 43210",email:"hello@yourbusiness.com"},
      customerSnapshot:{displayName:"Customer / Company name",companyName:"Customer / Company name",billingAddress:"Customer billing address",phone:"+91 98765 43210",gstNumber:"",state:"Gujarat"},
      items:[
        {name:"Sample product",sku:"ITEM-001",hsnSac:"6204",qtyUnit:"PCS",quantity:2,unitPrice:500,amount:1000,taxableAmount:1000},
        {name:"Another product",sku:"ITEM-002",hsnSac:"6204",qtyUnit:"PCS",quantity:1,unitPrice:750,amount:750,taxableAmount:750}
      ],
      subTotal:1750,discountAmount:0,taxableValue:1750,taxPercentage:18,taxAmount:315,
      cgstAmount:157.5,sgstAmount:157.5,igstAmount:0,shippingCharges:0,otherCharges:0,
      roundOff:0,grandTotal:2065,isInterStateSupply:false,amountInWords:"Two thousand sixty five only",
      termsAndConditions:["Prices are valid until the expiry date.","Delivery as per agreed schedule."]
    };
    await renderInvoice(quotationToDesignOrder(sample),res,req,sanitizeQuotationDesign(req.body.design,String(ownerId)),quotationRenderOptions(sample,req));
  }catch(error){
    console.error("Sample quotation design preview failed:",error);
    return res.status(500).json({message:"Unable to render the sample quotation preview."});
  }
});

router.post("/:quotationId/quotation-design-preview",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.quotationId))return res.status(400).json({message:"Invalid quotation ID."});
    if(!req.body?.design||typeof req.body.design!=="object"||Array.isArray(req.body.design)){
      return res.status(400).json({message:"Choose a valid quotation design to preview."});
    }
    const quote=await Quotation.findOne({
      _id:req.params.quotationId,createdBy:userId(req),isCurrentRevision:true
    }).lean();
    if(!quote)return res.status(404).json({message:"Quotation not found."});
    await renderInvoice(quotationToDesignOrder(quote),res,req,sanitizeQuotationDesign(req.body.design,String(quote.createdBy)),quotationRenderOptions(quote,req));
  }catch(error){
    console.error("Quotation design preview failed:",error);
    return res.status(500).json({message:"Unable to render this quotation preview."});
  }
});

router.post("/sample-invoice-preview",auth,async(req,res)=>{
  try{
    if(!req.body?.design||typeof req.body.design!=="object"||Array.isArray(req.body.design)){
      return res.status(400).json({message:"Choose a valid invoice design to preview."});
    }
    const ownerId=userId(req);
    const profile=await Profile.findOne({createdBy:String(ownerId)}).select("stateCode state").lean()||{};
    const sampleOrder=buildSampleInvoiceOrder({ownerId,stateCode:profile.stateCode,state:profile.state});
    // This synthetic order is rendered only; no Order or Payment document is created.
    await renderInvoice(sampleOrder,res,req,req.body.design);
  }catch(error){
    console.error("Sample invoice design preview failed:",error);
    return res.status(500).json({message:"Unable to render the sample invoice preview."});
  }
});

router.post("/:orderId/invoice-preview",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.orderId))return res.status(400).json({message:"Invalid invoice ID."});
    if(!req.body?.design||typeof req.body.design!=="object"||Array.isArray(req.body.design)){
      return res.status(400).json({message:"Choose a valid invoice design to preview."});
    }
    const order=await Order.findOne({_id:req.params.orderId,createdBy:userId(req)}).lean();
    if(!order)return res.status(404).json({message:"Order not found"});
    // renderInvoice sanitizes the supplied design for this owner and never saves it.
    await renderInvoice(order,res,req,req.body.design);
  }catch(error){
    console.error("Invoice design preview failed:",error);
    return res.status(500).json({message:"Unable to render this invoice preview."});
  }
});

router.get("/:orderId/invoice",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.orderId))return res.status(400).json({message:"Invalid invoice ID."});
    const order=await Order.findOne({_id:req.params.orderId,createdBy:userId(req)}).lean();
    if(!order)return res.status(404).json({message:"Order not found"});
    await renderInvoice(order,res,req);
  }catch(error){res.status(500).json({message:"Error generating invoice",error:error.message});}
});
router.get("/:orderId/KachuBill",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.orderId))return res.status(400).json({message:"Invalid invoice ID."});
    const order=await Order.findOne({_id:req.params.orderId,createdBy:userId(req)}).lean();
    if(!order)return res.status(404).json({message:"Order not found"});
    await renderInvoice(order,res);
  }catch(error){res.status(500).json({message:"Error generating bill",error:error.message});}
});

router.get("/:orderId/payments/:paymentId/invoice",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.orderId))return res.status(400).json({message:"Invalid invoice ID."});
    const order=await Order.findOne({_id:req.params.orderId,createdBy:userId(req)}).lean();
    if(!order)return res.status(404).json({message:"Order not found"});

    const payment=(order.payments||[]).find(p=>String(p._id)===String(req.params.paymentId));
    if(!payment)return res.status(404).json({message:"Payment not found"});

    const profile=await Profile.findOne({createdBy:String(req.user.id)}).lean()||{};
    const client=order.clientId
      ? await Client.findOne({_id:order.clientId,createdBy:userId(req)}).lean()
      : null;

    const currentPaymentAmount=Number(payment.amount||0);
    const currentInvoiceTotal=getInvoiceRevenue(order);
    const currentPaymentDate=new Date(payment.paymentDate||payment.createdAt||new Date());
    const creditNotes=await CreditNote.find({
      originalOrderId:order._id,
      createdBy:userId(req)
    }).select("settlement settlementHistory creditNoteDate createdAt updatedAt status cancelledAt").lean();

    // Reuse the audited invoice and payment snapshots rather than rebuilding a
    // receipt from today's edited invoice and payment records. Reprinting an
    // older receipt must reproduce the original payment details and invoice
    // value, while later corrections remain visible in the financial ledger.
    const historicalLedger=buildInvoiceLedger({order,creditNotes});
    const originalPaymentEvent=historicalLedger.transactions.find(row=>
      row.type==="Payment" && String(row.paymentId||"")===String(payment._id)
    );
    if(!originalPaymentEvent){
      return res.status(409).json({
        message:"The original balance for this payment cannot be reconstructed. Review the invoice ledger before reissuing its receipt."
      });
    }
    const parsedOriginalPaymentDate=new Date(originalPaymentEvent.date||currentPaymentDate);
    const paymentDate=Number.isNaN(parsedOriginalPaymentDate.getTime())?currentPaymentDate:parsedOriginalPaymentDate;
    const paymentAmount=Math.max(0,round2(Number(originalPaymentEvent.amount??originalPaymentEvent.credit??currentPaymentAmount)));
    const paymentMethod=String(originalPaymentEvent.method||payment.method||"");
    const paymentReference=String(originalPaymentEvent.reference||payment.amountReference||"");
    const hasRecordedDueSnapshot=originalPaymentEvent.invoiceDueBefore!==null
      && originalPaymentEvent.invoiceDueBefore!==undefined
      && originalPaymentEvent.invoiceDueAfter!==null
      && originalPaymentEvent.invoiceDueAfter!==undefined;
    const previousDue=hasRecordedDueSnapshot
      ?Math.max(0,round2(originalPaymentEvent.invoiceDueBefore))
      :Math.max(0,round2(
        Number(originalPaymentEvent.balanceAfter||0)+Number(originalPaymentEvent.credit||0)
      ));
    const balanceAfter=hasRecordedDueSnapshot
      ?Math.max(0,round2(originalPaymentEvent.invoiceDueAfter))
      :Math.max(0,round2(previousDue-paymentAmount));
    const invoiceRowsAtPayment=historicalLedger.transactions.filter(row=>
      (row.type==="Invoice"||row.type==="Invoice adjustment")
      && new Date(row.date).getTime()<=paymentDate.getTime()
      && Number.isFinite(Number(row.invoiceTotal))
    );
    const originalInvoiceSnapshot=invoiceRowsAtPayment.at(-1);
    const invoiceTotal=originalInvoiceSnapshot?round2(originalInvoiceSnapshot.invoiceTotal):currentInvoiceTotal;
    const invoiceDate=new Date(originalInvoiceSnapshot?.invoiceOrderDate||order.orderDate||new Date()).toLocaleDateString("en-IN");
    const creditHistoryWarning=historicalLedger.warnings.join(" ");
    const receiptDate=paymentDate.toLocaleString("en-IN");
    const receiptNumber="RCPT-"+String(payment._id).slice(-8).toUpperCase();
    const companyAddress=[
      profile.companyAddress,
      profile.addressLine2,
      [profile.city,profile.district,profile.state,profile.pinCode,profile.country].filter(Boolean).join(", ")
    ].filter(Boolean).join(", ");
    const companyTaxIds=[
      profile.gstin?"GSTIN: "+profile.gstin:"",
      profile.pan?"PAN: "+profile.pan:""
    ].filter(Boolean).join(" • ");
    const companyLogoUrl=getPublicOrganizationLogoUrl(profile.logoUrl,userId(req));

    const template=fs.readFileSync(path.join(__dirname,"../public/reciptTable.html"),"utf8");
    const replacements={
      VorderNumber:order.orderNumber||"N/A",
      VorderName:order.companyName||"N/A",
      VpaymentId:receiptNumber,
      VreceiptCreatedDate:receiptDate,
      VreceiptPaymentMode:paymentMethod||"N/A",
      VreceiptPaymentReference:paymentReference||"N/A",
      VclintCompanyName:order.companyName||client?.companyName||client?.name||"N/A",
      VclintAddress:order.Address||client?.address||"N/A",
      VclintCityStatePin:[order.City||client?.city,order.State||client?.state,order.pinCode||client?.pinCode].filter(Boolean).join(", ")||"N/A",
      VclintEmail:client?.email||"N/A",
      VclintPhoneNumber:client?.phone||client?.phoneNumber||"N/A",
      VclintGstNumber:order.gstNumber||client?.gstNumber||"N/A",
      VclintChallanNumber:order.challanNumber||"N/A",
      VamountReceived:"₹ "+paymentAmount.toFixed(2),
      VorderFinalRevenue:"₹ "+invoiceTotal.toFixed(2),
      VpreviousDue:"₹ "+previousDue.toFixed(2),
      VbalanceAfterPayment:"₹ "+balanceAfter.toFixed(2),
      VcreditHistoryWarning:creditHistoryWarning,
      VtodayDate:paymentDate.toLocaleDateString("en-IN"),
      VcreatedAt:invoiceDate,
      VcompanyTitle:profile.headerTitle||"",
      VcompanyName:profile.companyName||"Company",
      VcompanyAddress:companyAddress,
      VcompanyPhone:[profile.phoneNumber1,profile.phoneNumber2].filter(Boolean).join(" / ")||"",
      VcompanyTaxIds:companyTaxIds,
      VcompanyEmail:profile.emailAddress||"",
      VcompanyWebsite:profile.website||"",
      VbankName:profile.bankName||"",
      VaccountNo:profile.accountNo||"",
      VbranchName:profile.branchName||"",
      Vifsc:profile.ifsc||"",
      VamountInWords:numberToWords(paymentAmount)
    };

    // The logo helper returns only an owner-bound local upload path. Escape
    // it before placing the fixed image element into the receipt template.
    const logoMarkup=companyLogoUrl
      ?'<img class="company-logo" src="'+invoiceEscape(companyLogoUrl)+'" alt="'+invoiceEscape(profile.companyName||"Company")+' logo">'
      :"";
    let html=template.replaceAll("VcompanyLogo",logoMarkup);
    for(const [key,value] of Object.entries(replacements)){
      html=html.replaceAll(key,invoiceEscape(value));
    }

    res.set("Cache-Control","no-store");
    return res.type("html").send(html);
  }catch(error){
    console.error("Payment receipt render error:",error);
    return res.status(500).json({message:error?.message||"Unable to generate payment receipt."});
  }
});

router.post("/payment-reminders/send",auth,async(req,res)=>{
  try{
    if(!process.env.EMAIL_USER||!process.env.EMAIL_PASS)return res.status(503).json({message:"Email credentials are not configured."});
    const orders=await Order.find({createdBy:userId(req),status:{$ne:"Cancelled"},paymentStatus:{$ne:"Paid"},dueAmount:{$gt:0}}).lean();
    const ids=orders.map(o=>o.clientId).filter(Boolean);const clients=await Client.find({_id:{$in:ids},createdBy:userId(req),email:{$ne:""}}).lean();const byId=new Map(clients.map(c=>[String(c._id),c]));
    const transporter=nodemailer.createTransport({service:"gmail",auth:{user:process.env.EMAIL_USER,pass:process.env.EMAIL_PASS}});let sent=0;
    for(const order of orders){const client=byId.get(String(order.clientId));if(!client)continue;await transporter.sendMail({from:process.env.EMAIL_USER,to:client.email,subject:"Payment Reminder - "+(order.orderNumber||"Invoice"),text:"Dear "+(client.name||client.companyName||"Customer")+", your invoice "+(order.orderNumber||"")+" has an outstanding balance of ₹"+Number(order.dueAmount||0).toFixed(2)+". Please arrange payment at your earliest convenience."});sent++;}
    res.json({message:"Payment reminders processed.",sent,totalEligible:orders.length});
  }catch(error){res.status(500).json({message:error.message});}
});

module.exports=router;