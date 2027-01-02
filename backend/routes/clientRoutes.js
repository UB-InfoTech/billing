const express=require("express");
const {applyWorkflows}=require("../utils/workflowEngine");
const mongoose=require("mongoose");
const Client=require("../models/Client");
const Order=require("../models/Order2");
const CreditNote=require("../models/CreditNote");
const Quotation=require("../models/Quotation");
const CustomerWalletMutation=require("../models/CustomerWalletMutation");
const ClientActivity=require("../models/ClientActivity");
const Deal=require("../models/Deal");
const DealActivity=require("../models/DealActivity");
const {buildClientActivityTimeline,decodeClientActivityCursor,ACTIVITY_SOURCE_WINDOW_MAX}=require("../utils/clientActivityTimeline");
const {createClientActivitySnapshot,readClientActivitySnapshotPage}=require("../utils/clientActivityFeedStore");
const Expense=require("../models/Expense");
const CalendarEvent=require("../models/Calendar");
const {buildClientCreditBalanceMutation}=require("../utils/clientCreditBalance");
const {assertClientIdentity,hasClientIdentity}=require("../utils/clientIdentity");
const {getInvoiceRevenue,syncInvoiceCollectionFollowUpsSafely}=require("../utils/syncClientData");
const {buildCustomerStatement}=require("../utils/customerStatement");
const {parseStatementDate}=require("../utils/statementDate");
const auth=require("../middleware/auth");
const {escapeRegex}=require("../utils/escapeRegex");
const {loadConfiguredFormFields,calculateConfiguredCustomFields,hasConfiguredCustomCalculations}=require("../utils/customFieldCalculations");
const {prepareConfiguredFormValues,validateConfiguredFormValues}=require("../utils/configuredFormValidation");

const router=express.Router();
const owner=req=>req.user.id;
const cleanCustomFields=value=>{
  if(value instanceof Map||value?.$isMongooseMap===true||(typeof value?.entries==="function"&&typeof value?.get==="function"))return Object.fromEntries([...value.entries()].slice(0,100).map(([key,val])=>[String(key).slice(0,100),val]));
  if(!value||typeof value!=="object"||Array.isArray(value))return {};
  return Object.fromEntries(Object.entries(value).slice(0,100).map(([key,val])=>[String(key).slice(0,100),val]));
};

router.get("/summary",auth,async(req,res)=>{
  try{
    const uid=new mongoose.Types.ObjectId(owner(req));
    const [count,active,inactive,financial]=await Promise.all([
      Client.countDocuments({createdBy:uid}),
      Client.countDocuments({createdBy:uid,accountStatus:"Active"}),
      Client.countDocuments({createdBy:uid,accountStatus:"Inactive"}),
      Client.aggregate([{ $match:{createdBy:uid}},{$group:{_id:null,revenue:{$sum:"$totalRevenue"},paid:{$sum:"$totalPaid"},outstanding:{$sum:"$outstanding_balance"},averageOrderValue:{$avg:"$averageOrderValue"}}}])
    ]);
    res.json({count,active,inactive,totalRevenue:Number(financial[0]?.revenue||0),totalPaid:Number(financial[0]?.paid||0),outstanding_balance:Number(financial[0]?.outstanding||0),averageOrderValue:Number(financial[0]?.averageOrderValue||0)});
  }catch(error){res.status(500).json({message:error.message});}
});

router.get("/search",auth,async(req,res)=>{
  try{
    const query={createdBy:owner(req)};
    const q=String(req.query.q||req.query.name||"").trim();
    if(q){const rx=new RegExp(escapeRegex(q),"i");query.$or=[{name:rx},{companyName:rx},{email:rx},{phone:rx},{gstNumber:rx}];}
    if(req.query.businessType)query.businessType=req.query.businessType;
    if(req.query.accountStatus)query.accountStatus=req.query.accountStatus;
    const minRevenue=Number(req.query.minRevenue),maxRevenue=Number(req.query.maxRevenue);
    if(Number.isFinite(minRevenue)||Number.isFinite(maxRevenue)){query.totalRevenue={};if(Number.isFinite(minRevenue))query.totalRevenue.$gte=minRevenue;if(Number.isFinite(maxRevenue))query.totalRevenue.$lte=maxRevenue;}
    const clients=await Client.find(query).sort({companyName:1,name:1}).lean();
    if(!clients.length)return res.json([]);
    const clientIds=clients.map(client=>client._id);
    const ownerId=new mongoose.Types.ObjectId(owner(req));
    const [lastActivities,openFollowUps,nextFollowUps]=await Promise.all([
      ClientActivity.aggregate([
        {$match:{createdBy:ownerId,clientId:{$in:clientIds}}},
        {$group:{_id:"$clientId",lastCrmActivityAt:{$max:"$occurredAt"}}}
      ]),
      ClientActivity.aggregate([
        {$match:{createdBy:ownerId,clientId:{$in:clientIds},type:{$in:["task","follow_up"]},status:"open"}},
        {$group:{_id:"$clientId",openFollowUpCount:{$sum:1}}}
      ]),
      ClientActivity.aggregate([
        {$match:{createdBy:ownerId,clientId:{$in:clientIds},type:{$in:["task","follow_up"]},status:"open",dueAt:{$ne:null}}},
        {$group:{_id:"$clientId",nextFollowUpAt:{$min:"$dueAt"}}}
      ])
    ]);
    const lastByClient=new Map(lastActivities.map(item=>[String(item._id),item.lastCrmActivityAt]));
    const openByClient=new Map(openFollowUps.map(item=>[String(item._id),item.openFollowUpCount]));
    const nextByClient=new Map(nextFollowUps.map(item=>[String(item._id),item.nextFollowUpAt]));
    return res.json(clients.map(client=>({
      ...client,
      lastCrmActivityAt:lastByClient.get(String(client._id))||client.lastOrderDate||client.createdAt||null,
      nextFollowUpAt:nextByClient.get(String(client._id))||null,
      openFollowUpCount:openByClient.get(String(client._id))||0
    })));
  }catch(error){res.status(500).json({message:error.message});}
});

router.get("/",auth,async(req,res)=>{
  try{
    const query={createdBy:owner(req)};
    if(req.query.businessType)query.businessType=req.query.businessType;
    if(req.query.accountStatus)query.accountStatus=req.query.accountStatus;
    const q=String(req.query.search||"").trim();
    if(q){const rx=new RegExp(escapeRegex(q),"i");query.$or=[{name:rx},{companyName:rx},{email:rx},{phone:rx},{gstNumber:rx}];}
    const minRevenue=Number(req.query.minRevenue),maxRevenue=Number(req.query.maxRevenue);
    if(Number.isFinite(minRevenue)||Number.isFinite(maxRevenue)){query.totalRevenue={};if(Number.isFinite(minRevenue))query.totalRevenue.$gte=minRevenue;if(Number.isFinite(maxRevenue))query.totalRevenue.$lte=maxRevenue;}
    const sortField=["name","companyName","totalRevenue","orderCount","lastOrderDate","createdAt"].includes(req.query.sort)?req.query.sort:"createdAt";
    const sortDir=req.query.order==="asc"?1:-1;
    res.json(await Client.find(query).sort({[sortField]:sortDir}).lean());
  }catch(error){res.status(500).json({message:error.message});}
});

router.get("/follow-ups",auth,async(req,res)=>{
  try{
    const ownerId=new mongoose.Types.ObjectId(owner(req));
    const status=String(req.query.status||"open");
    if(!["open","completed","all"].includes(status))return res.status(400).json({message:"Choose a valid follow-up status."});
    const bucket=String(req.query.bucket||"all");
    if(!["all","my_day","overdue","today","upcoming","no_date"].includes(bucket))return res.status(400).json({message:"Choose a valid follow-up filter."});
    const page=Math.max(1,Math.floor(Number(req.query.page)||1));
    const limit=Math.min(100,Math.max(1,Math.floor(Number(req.query.limit)||25)));
    const todayStart=req.query.todayStart?new Date(req.query.todayStart):null;
    const tomorrowStart=req.query.tomorrowStart?new Date(req.query.tomorrowStart):null;
    if((todayStart&&!Number.isFinite(todayStart.getTime()))||(tomorrowStart&&!Number.isFinite(tomorrowStart.getTime()))){
      return res.status(400).json({message:"The follow-up date range is invalid."});
    }
    const now=new Date();
    const start=todayStart||new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const end=tomorrowStart||new Date(start.getTime()+24*60*60*1000);
    const base={createdBy:ownerId,type:{$in:["task","follow_up"]}};
    const dealBase={createdBy:ownerId,type:{$in:["task","follow_up"]}};
    if(status!=="all"){
      base.status=status;
      dealBase.status=status;
    }
    if(bucket!=="all"){
      if(status==="completed")return res.status(400).json({message:"Date filters are available for open follow-ups."});
      let dueFilter;
      if(bucket==="my_day")dueFilter={$ne:null,$lt:end};
      if(bucket==="overdue")dueFilter={$ne:null,$lt:now};
      if(bucket==="today")dueFilter={$gte:now,$lt:end};
      if(bucket==="upcoming")dueFilter={$gte:end};
      if(bucket==="no_date")dueFilter=null;
      base.dueAt=dueFilter;
      dealBase.dueAt=dueFilter;
    }
    const search=String(req.query.search||"").trim().slice(0,100);
    if(search){
      const rx=new RegExp(escapeRegex(search),"i");
      const matchingClients=await Client.find({
        createdBy:owner(req),
        $or:[{companyName:rx},{name:rx},{phone:rx},{email:rx}]
      }).select("_id").limit(500).lean();
      const matchingDeals=await Deal.find({
        createdBy:owner(req),
        $or:[
          {title:rx},{contactName:rx},{contactPhone:rx},{contactEmail:rx},{source:rx},
          ...(matchingClients.length?[{clientId:{$in:matchingClients.map(client=>client._id)}}]:[])
        ]
      }).select("_id").limit(500).lean();
      const clientMatches=[{subject:rx},{description:rx}];
      const dealMatches=[{subject:rx},{description:rx}];
      if(matchingClients.length)clientMatches.push({clientId:{$in:matchingClients.map(client=>client._id)}});
      if(matchingDeals.length)dealMatches.push({dealId:{$in:matchingDeals.map(deal=>deal._id)}});
      base.$or=clientMatches;
      dealBase.$or=dealMatches;
    }

    const countSummary=async Model=>{
      const result=await Model.aggregate([
        {$match:{createdBy:ownerId,type:{$in:["task","follow_up"]}}},
        {$facet:{
          open:[{$match:{status:"open"}},{$count:"count"}],
          overdue:[{$match:{status:"open",dueAt:{$ne:null,$lt:now}}},{$count:"count"}],
          dueToday:[{$match:{status:"open",dueAt:{$gte:now,$lt:end}}},{$count:"count"}],
          upcoming:[{$match:{status:"open",dueAt:{$gte:end}}},{$count:"count"}],
          noDate:[{$match:{status:"open",dueAt:null}},{$count:"count"}],
          completed:[{$match:{status:"completed"}},{$count:"count"}]
        }}
      ]);
      const row=result[0]||{};
      const count=key=>Number(row[key]?.[0]?.count||0);
      return {open:count("open"),overdue:count("overdue"),dueToday:count("dueToday"),upcoming:count("upcoming"),noDate:count("noDate"),completed:count("completed")};
    };
    const [clientTotal,dealTotal,records,clientSummary,dealSummary]=await Promise.all([
      ClientActivity.countDocuments(base),
      DealActivity.countDocuments(dealBase),
      ClientActivity.aggregate([
        {$match:base},
        {$project:{
          _id:1,type:1,subject:1,description:1,occurredAt:1,dueAt:1,status:1,
          completedAt:1,completionReason:1,createdAt:1,updatedAt:1,clientId:1,relatedOrderId:1,
          dealId:{$literal:null},recordType:{$literal:"customer"}
        }},
        {$unionWith:{
          coll:DealActivity.collection.name,
          pipeline:[
            {$match:dealBase},
            {$project:{
              _id:1,type:1,subject:1,description:1,occurredAt:1,dueAt:1,status:1,
              completedAt:1,createdAt:1,updatedAt:1,dealId:1,
              clientId:{$literal:null},recordType:{$literal:"deal"}
            }}
          ]
        }},
        {$addFields:{dueOrder:{$cond:[{$ifNull:["$dueAt",false]},0,1]}}},
        {$sort:{dueOrder:1,dueAt:1,createdAt:-1,_id:-1}},
        {$skip:(page-1)*limit},
        {$limit:limit},
        {$project:{dueOrder:0}}
      ]),
      countSummary(ClientActivity),
      countSummary(DealActivity)
    ]);
    const clientIds=records.filter(item=>item.recordType==="customer").map(item=>String(item.clientId));
    const dealIds=records.filter(item=>item.recordType==="deal").map(item=>String(item.dealId));
    const linkedOrderIds=records
      .filter(item=>item.recordType==="customer"&&item.relatedOrderId)
      .map(item=>item.relatedOrderId);
    const [linkedClients,linkedDeals,linkedOrders]=await Promise.all([
      Client.find({createdBy:owner(req),_id:{$in:clientIds}})
        .select("companyName name phone email accountStatus").lean(),
      Deal.find({createdBy:owner(req),_id:{$in:dealIds}})
        .select("title contactName contactPhone contactEmail clientId stageKey status")
        .populate("clientId","companyName name phone email").lean(),
      Order.find({createdBy:owner(req),_id:{$in:linkedOrderIds}})
        .select("_id orderNumber orderDate createdAt paymentTerms status paymentStatus dueAmount").lean()
    ]);
    const linkedClientMap=new Map(linkedClients.map(client=>[String(client._id),client]));
    const linkedDealMap=new Map(linkedDeals.map(deal=>[String(deal._id),deal]));
    const linkedOrderMap=new Map(linkedOrders.map(order=>[String(order._id),order]));
    const activities=records.flatMap(item=>{
      if(item.recordType==="deal"){
        const deal=linkedDealMap.get(String(item.dealId));
        if(!deal)return [];
        const linkedCustomer=deal.clientId&&typeof deal.clientId==="object"?deal.clientId:null;
        return [{
          ...item,dealId:String(item.dealId),
          deal:{
            _id:String(deal._id),title:deal.title,contactName:deal.contactName,
            contactPhone:deal.contactPhone,stageKey:deal.stageKey,status:deal.status,
            client:linkedCustomer
          }
        }];
      }
      const client=linkedClientMap.get(String(item.clientId));
      if(!client)return [];
      const linkedInvoice=item.relatedOrderId?linkedOrderMap.get(String(item.relatedOrderId)):null;
      return [{
        ...item,
        clientId:String(item.clientId),
        relatedOrderId:item.relatedOrderId?String(item.relatedOrderId):"",
        linkedInvoice:linkedInvoice?{
          _id:String(linkedInvoice._id),
          orderNumber:linkedInvoice.orderNumber||"",
          status:linkedInvoice.status||"",
          paymentStatus:linkedInvoice.paymentStatus||"",
          dueAmount:Number(linkedInvoice.dueAmount||0),
          date:linkedInvoice.orderDate||linkedInvoice.createdAt||null,
          paymentTerms:String(linkedInvoice.paymentTerms||"30")
        }:null,
        client
      }];
    });
    const summary=Object.keys(clientSummary).reduce((result,key)=>{
      result[key]=clientSummary[key]+dealSummary[key];
      return result;
    },{});
    const total=clientTotal+dealTotal;
    return res.json({
      activities,
      pagination:{page,limit,total,pages:Math.max(1,Math.ceil(total/limit))},
      summary
    });
  }catch(error){
    console.error("CRM follow-up list error:",error);
    return res.status(500).json({message:"Unable to load customer and opportunity follow-ups."});
  }
});

router.get("/:id",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid client ID."});
    const client=await Client.findOne({_id:req.params.id,createdBy:owner(req)}).lean();
    if(!client)return res.status(404).json({message:"Client not found"});
    const [lastActivity,openFollowUpCount,nextFollowUp]=await Promise.all([
      ClientActivity.findOne({clientId:client._id,createdBy:owner(req)}).sort({occurredAt:-1}).select("occurredAt").lean(),
      ClientActivity.countDocuments({clientId:client._id,createdBy:owner(req),type:{$in:["task","follow_up"]},status:"open"}),
      ClientActivity.findOne({clientId:client._id,createdBy:owner(req),type:{$in:["task","follow_up"]},status:"open",dueAt:{$ne:null}}).sort({dueAt:1}).select("dueAt").lean()
    ]);
    return res.json({
      ...client,
      lastCrmActivityAt:lastActivity?.occurredAt||client.lastOrderDate||client.createdAt||null,
      openFollowUpCount,
      nextFollowUpAt:nextFollowUp?.dueAt||null
    });
  }catch(error){res.status(500).json({message:error.message});}
});

router.post("/",auth,async(req,res)=>{
  try{
    const input=req.body||{};
    // Only accept details a person may enter on the customer form. Financial
    // balances, payment history, order counts and ownership are maintained by
    // billing workflows and must never be set by a normal form request.
    const allowed=[
      "name","email","phone","address","state","city","pinCode","stateCode",
      "gstNumber","companyName","businessType","paymentTerms","discountRate",
      "accountStatus","notes","customFields"
    ];
    const body={};
    allowed.forEach(key=>{
      if(input[key]!==undefined)body[key]=input[key];
    });
    const configuredFields=await loadConfiguredFormFields(owner(req),"clients.form");
    const prepared=await prepareConfiguredFormValues({
      ownerId:owner(req),
      formKey:"clients.form",
      fields:configuredFields,
      values:body,
      customFields:cleanCustomFields(body.customFields),
      isNewRecord:true
    });
    Object.assign(body,prepared.values);
    body.customFields=prepared.customFields;
    body.createdBy=owner(req);
    if(body.gstNumber)body.gstNumber=String(body.gstNumber).trim().toUpperCase();
    const client=new Client(body);
    await applyWorkflows({resource:"clients",event:"record_created",doc:client,createdBy:owner(req)});
    if(hasConfiguredCustomCalculations(configuredFields)){
      client.customFields=calculateConfiguredCustomFields(
        configuredFields,
        client.toObject({depopulate:true}),
        cleanCustomFields(client.customFields)
      );
    }
    const validated=validateConfiguredFormValues({
      fields:configuredFields,
      values:client.toObject({depopulate:true}),
      customFields:cleanCustomFields(client.customFields),
      validateAllValues:true
    });
    configuredFields.filter(field=>!field.custom).forEach(field=>{
      if(Object.prototype.hasOwnProperty.call(validated.values,field.key)){
        client.set(field.key,validated.values[field.key]);
      }
    });
    client.customFields=validated.customFields;
    assertClientIdentity(client);
    await client.save();
    res.status(201).json(client);
  }catch(error){res.status(400).json({message:error.message});}
});

router.patch("/:id",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid client ID."});
    const client=await Client.findOne({_id:req.params.id,createdBy:owner(req)});
    if(!client)return res.status(404).json({message:"Client not found"});
    const hadClientIdentity=hasClientIdentity(client);
    const originalValues=client.toObject({depopulate:true});
    const originalCustomFields=cleanCustomFields(client.customFields);
    const allowed=["name","email","phone","address","state","city","pinCode","stateCode","gstNumber","companyName","businessType","paymentTerms","loyaltyPoints","discountRate","accountStatus","notes","customFields"];
    for(const key of allowed){
      if(req.body?.[key]===undefined)continue;
      if(key==="customFields"){
        client.customFields={
          ...cleanCustomFields(client.customFields),
          ...cleanCustomFields(req.body[key])
        };
      }else{
        client[key]=req.body[key];
      }
    }
    const configuredFields=await loadConfiguredFormFields(owner(req),"clients.form");
    const prepared=await prepareConfiguredFormValues({
      ownerId:owner(req),
      formKey:"clients.form",
      fields:configuredFields,
      values:client.toObject({depopulate:true}),
      customFields:cleanCustomFields(client.customFields),
      existingValues:originalValues,
      existingCustomFields:originalCustomFields,
      onlyChangedLookups:true
    });
    configuredFields.filter(field=>!field.custom).forEach(field=>{
      const nextValue=prepared.values[field.key];
      const currentValue=client.get(field.key);
      if(Object.prototype.hasOwnProperty.call(prepared.values,field.key)
        &&JSON.stringify(nextValue??null)!==JSON.stringify(currentValue??null)){
        client.set(field.key,nextValue);
      }
    });
    client.customFields=prepared.customFields;
    if(client.gstNumber)client.gstNumber=String(client.gstNumber).trim().toUpperCase();
    await applyWorkflows({resource:"clients",event:"record_updated",doc:client,createdBy:owner(req)});
    if(hasConfiguredCustomCalculations(configuredFields)){
      client.customFields=calculateConfiguredCustomFields(
        configuredFields,
        client.toObject({depopulate:true}),
        cleanCustomFields(client.customFields)
      );
    }
    const validated=validateConfiguredFormValues({
      fields:configuredFields,
      values:client.toObject({depopulate:true}),
      customFields:cleanCustomFields(client.customFields),
      existingValues:originalValues,
      existingCustomFields:originalCustomFields
    });
    configuredFields.filter(field=>!field.custom).forEach(field=>{
      if(Object.prototype.hasOwnProperty.call(validated.values,field.key)){
        client.set(field.key,validated.values[field.key]);
      }
    });
    client.customFields=validated.customFields;
    if(hadClientIdentity||req.body?.name!==undefined||req.body?.companyName!==undefined){
      assertClientIdentity(client);
    }
    await client.save();

    const changedStandardFields=allowed.filter(key=>{
      if(key==="customFields"||req.body?.[key]===undefined)return false;
      return JSON.stringify(originalValues[key]??null)!==JSON.stringify(client.get(key)??null);
    });
    const nextCustomFields=cleanCustomFields(client.customFields);
    const customKeys=[...new Set([...Object.keys(originalCustomFields),...Object.keys(nextCustomFields)])]
      .filter(key=>JSON.stringify(originalCustomFields[key]??null)!==JSON.stringify(nextCustomFields[key]??null));
    const customLabels=customKeys.map(key=>configuredFields.find(field=>field.custom&&field.key===key)?.label||"Additional information");
    const fieldLabels={
      name:"Customer name",companyName:"Company name",email:"Email",phone:"Phone",
      address:"Address",city:"City",state:"State",pinCode:"PIN code",
      gstNumber:"GST number",businessType:"Business type",paymentTerms:"Payment terms",
      discountRate:"Discount rate",accountStatus:"Account status",notes:"Notes"
    };
    const changedLabels=[...changedStandardFields.map(key=>fieldLabels[key]||"Customer details"),...customLabels];
    if(changedLabels.length){
      try{
        await ClientActivity.create({
          clientId:client._id,
          createdBy:owner(req),
          type:"profile_update",
          subject:"Customer details updated",
          description:"Updated: "+[...new Set(changedLabels)].join(", "),
          occurredAt:new Date(),
          status:"completed"
        });
      }catch(activityError){
        console.error("Unable to record customer profile update:",activityError.message);
      }
    }
    res.json(client);
  }catch(error){res.status(400).json({message:error.message});}
});

router.put("/:id/credit",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid client ID."});
    const amount=Number(req.body?.amount);
    if(!Number.isFinite(amount)||amount===0||Math.abs(amount)>100000000){
      return res.status(400).json({message:"Enter a valid non-zero credit adjustment."});
    }
    const client=await Client.findOne({_id:req.params.id,createdBy:owner(req)})
      .select("creditBalance creditBalanceAdjustment creditBalanceApplied creditBalanceHistory createdBy +financialSummaryVersion")
      .lean();
    if(!client)return res.status(404).json({message:"Client not found"});

    let postedCredits=[];
    const hasStoredAdjustment=client.creditBalanceAdjustment!==undefined
      && client.creditBalanceAdjustment!==null
      && Number.isFinite(Number(client.creditBalanceAdjustment));
    if(!hasStoredAdjustment){
      postedCredits=await CreditNote.find({
        clientId:client._id,
        createdBy:owner(req),
        status:"Posted"
      }).select("settlement.customerCreditAmount").lean();
    }

    let mutation;
    try{
      mutation=buildClientCreditBalanceMutation({
        client,
        creditNotes:postedCredits,
        amount,
        adjustmentDelta:amount
      });
    }catch(error){
      return res.status(400).json({message:error.message});
    }

    // Save the signed manual adjustment and its resulting wallet balance in the
    // same atomic write as the balance itself, so statement history cannot drift.
    const reason=String(req.body?.reason||"Manual adjustment").trim().slice(0,160)||"Manual adjustment";
    mutation.update.$push={
      creditBalanceHistory:{
        amount:Math.round((amount+Number.EPSILON)*100)/100,
        balanceAfter:mutation.nextBalance,
        effectiveAt:new Date(),
        reason
      }
    };
    const updated=await Client.findOneAndUpdate(
      mutation.filter,
      mutation.update,
      {new:true,runValidators:true}
    );
    if(!updated){
      return res.status(409).json({message:"The customer balance changed. Refresh the customer and try again."});
    }
    return res.json(updated);
  }catch(error){res.status(400).json({message:error.message});}
});

router.get("/:id/statement",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid customer ID."});
    const client=await Client.findOne({_id:req.params.id,createdBy:owner(req)}).lean();
    if(!client)return res.status(404).json({message:"Customer not found."});

    const requestedFrom=req.query.from?parseStatementDate(req.query.from,false):null;
    const requestedTo=req.query.to?parseStatementDate(req.query.to,true):null;
    if((req.query.from&&!requestedFrom)||(req.query.to&&!requestedTo)){
      return res.status(400).json({message:"Enter valid statement dates."});
    }
    const from=requestedFrom||client.createdAt||new Date(0);
    const to=requestedTo||new Date();
    if(Number.isNaN(new Date(from).getTime())||Number.isNaN(new Date(to).getTime())){
      return res.status(400).json({message:"Customer account dates are invalid. Review the customer record."});
    }
    if(new Date(from).getTime()>new Date(to).getTime()){
      return res.status(400).json({message:"Statement start date must be on or before the end date."});
    }

    const orders=await Order.find({
      createdBy:owner(req),
      $or:[
        {clientId:client._id},
        {"financialHistory.previous.clientId":client._id},
        {"financialHistory.next.clientId":client._id}
      ]
    })
      .select("orderNumber orderDate createdAt updatedAt status statusHistory clientId roundOffFinalRevenue totalAmount finalRevenue payments paymentHistory customerCreditAppliedAmount customerCreditHistory financialHistory")
      .sort({orderDate:1,createdAt:1})
      .lean();
    const orderIds=orders.map(order=>order._id);
    const creditNotes=await CreditNote.find({
      createdBy:owner(req),
      $or:[
        {clientId:client._id},
        {originalOrderId:{$in:orderIds}}
      ]
    }).select("creditNoteNumber clientId originalOrderId settlement settlementHistory creditNoteDate createdAt updatedAt status cancelledAt")
      .sort({creditNoteDate:1,createdAt:1})
      .lean();

    const statement=buildCustomerStatement({
      client,
      orders,
      creditNotes,
      fromDate:from,
      toDate:to
    });

    return res.json({
      customer:{
        _id:client._id,
        name:client.name||"",
        companyName:client.companyName||"",
        phone:client.phone||"",
        email:client.email||""
      },
      statement
    });
  }catch(error){
    console.error("Customer statement error:",error);
    return res.status(error instanceof RangeError?400:500).json({
      message:error.message||"Unable to prepare customer statement."
    });
  }
});

router.get("/:id/transactions",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid client ID."});
    const client=await Client.findOne({_id:req.params.id,createdBy:owner(req)}).select("_id");
    if(!client)return res.status(404).json({message:"Client not found"});
    const orders=await Order.find({clientId:client._id,createdBy:owner(req)}).sort({orderDate:-1}).lean();
    const orderIds=orders.map(order=>order._id);
    const [creditNotes,openCollectionReminders]=await Promise.all([
      CreditNote.find({
        createdBy:owner(req),
        $or:[
          {clientId:client._id},
          {originalOrderId:{$in:orderIds}}
        ]
      }).sort({creditNoteDate:-1,createdAt:-1}).lean(),
      ClientActivity.find({
        createdBy:owner(req),clientId:client._id,type:"follow_up",
        automationKey:"invoice_collection_reminder",status:"open",
        relatedOrderId:{$in:orderIds}
      }).select("_id relatedOrderId dueAt").lean()
    ]);
    const orderById=new Map(orders.map(order=>[String(order._id),order]));
    const collectionReminderByOrderId=new Map();
    for(const reminder of openCollectionReminders){
      const linkedOrder=orderById.get(String(reminder.relatedOrderId));
      if(linkedOrder&&linkedOrder.status!=="Cancelled"&&Number(linkedOrder.dueAmount||0)>0){
        collectionReminderByOrderId.set(String(reminder.relatedOrderId),{
          _id:reminder._id,dueAt:reminder.dueAt
        });
      }
    }

    const transactions=[];
    for(const order of orders){
      transactions.push({
        type:"Invoice",
        orderId:order._id,
        orderNumber:order.orderNumber,
        date:order.orderDate||order.createdAt,
        amount:getInvoiceRevenue(order),
        paid:Number(order.paidAmount||0),
        due:Number(order.dueAmount||0),
        status:order.paymentStatus,
        orderStatus:order.status,
        paymentTerms:order.paymentTerms||"30",
        collectionReminder:collectionReminderByOrderId.get(String(order._id))||null
      });
      for(const payment of order.payments||[])transactions.push({type:"Payment",orderId:order._id,orderNumber:order.orderNumber,paymentId:payment._id,date:payment.paymentDate||payment.createdAt,amount:Number(payment.amount||0),method:payment.method,reference:payment.amountReference});
    }
    for(const creditNote of creditNotes){
      transactions.push({
        type:"Credit Note",
        creditNoteId:creditNote._id,
        creditNoteNumber:creditNote.creditNoteNumber,
        orderId:creditNote.originalOrderId,
        orderNumber:creditNote.originalInvoiceNumber,
        date:creditNote.creditNoteDate||creditNote.createdAt,
        amount:Number(creditNote.totals?.grandTotal||0),
        adjustmentAmount:Number(creditNote.settlement?.adjustmentAmount||0),
        refundAmount:Number(creditNote.settlement?.refundAmount||0),
        customerCreditAmount:Number(creditNote.settlement?.customerCreditAmount||0),
        status:creditNote.status,
        settlementStatus:creditNote.settlementStatus,
        cancelledAt:creditNote.cancelledAt||null,
        settlementHistory:Array.isArray(creditNote.settlementHistory)?creditNote.settlementHistory:[]
      });
    }
    res.json(transactions.sort((a,b)=>new Date(b.date)-new Date(a.date)));
  }catch(error){res.status(500).json({message:error.message});}
});


router.get("/:id/activities",auth,async(req,res)=>{
 try{
  if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid client ID."});
  const client=await Client.findOne({_id:req.params.id,createdBy:owner(req)}).select("_id name companyName createdAt creditBalanceHistory creditBalanceMutationHistory").lean();
  if(!client)return res.status(404).json({message:"Client not found."});
  const rawLimit=Number(req.query.limit||100);
  const limit=Number.isFinite(rawLimit)?Math.min(200,Math.max(1,Math.floor(rawLimit))):100;
  const categoryFilter=String(req.query.category||"all");
  const activityMode=String(req.query.mode||"timeline");
  const allowedFilters=["all","interaction","billing","opportunity","follow_up","finance"];
  if(!allowedFilters.includes(categoryFilter)||!["timeline","activities"].includes(activityMode)){
   return res.status(400).json({message:"Choose a valid activity view."});
  }
  const cursorValue=String(req.query.cursor||"");
  const cursorState=decodeClientActivityCursor(cursorValue);
  if(!cursorState)return res.status(400).json({message:"This activity page has expired. Refresh the history to continue."});
  if(cursorValue&&(cursorState.categoryFilter!==categoryFilter||cursorState.activityMode!==activityMode)){
   return res.status(400).json({message:"The activity filter changed. Refresh the history to continue."});
  }
  cursorState.categoryFilter=categoryFilter;
  cursorState.activityMode=activityMode;
  if(cursorState.snapshotId){
   const snapshotPage=await readClientActivitySnapshotPage({
    createdBy:owner(req),clientId:client._id,cursorState,limit
   });
   if(!snapshotPage)return res.status(410).json({message:"This activity page has expired. Refresh the history to continue."});
   return res.json(snapshotPage);
  }
  const feedIsActivitiesOnly=activityMode==="activities";
  const includeAll=categoryFilter==="all"&&!feedIsActivitiesOnly;
  const includeManual=includeAll||categoryFilter==="interaction"||categoryFilter==="follow_up"||feedIsActivitiesOnly;
  const includeOrders=includeAll||categoryFilter==="billing"||categoryFilter==="finance";
  const includeExpenses=includeAll||categoryFilter==="finance";
  const includeCalendar=includeAll||categoryFilter==="interaction"||feedIsActivitiesOnly;
  const includeCreditNotes=includeAll||categoryFilter==="billing"||categoryFilter==="finance";
  const includeQuotations=includeAll||categoryFilter==="billing";
  const includeDeals=includeAll||categoryFilter==="opportunity";
  const includeDealActivities=includeAll||categoryFilter==="interaction"||categoryFilter==="follow_up"||feedIsActivitiesOnly;
  const includeWallet=includeAll||categoryFilter==="finance";
  const sourceWindow=Math.min(ACTIVITY_SOURCE_WINDOW_MAX,cursorState.sourceWindow);
  const sourceLimit=sourceWindow;
  const walletLimit=Math.max(5000,sourceLimit);
  const needsDeals=includeDeals||includeDealActivities;
  const [manualActivities,orders,expenses,calendarEvents,deals,walletMutations,quotations]=await Promise.all([
   includeManual?ClientActivity.find({clientId:client._id,createdBy:owner(req)}).sort({occurredAt:-1}).limit(sourceLimit).lean():[],
   includeOrders?Order.find({createdBy:owner(req),$or:[
    {clientId:client._id},
    {"financialHistory.previous.clientId":client._id},
    {"financialHistory.next.clientId":client._id}
   ]}).select("orderNumber orderDate createdAt updatedAt clientId status paymentStatus dueAmount paymentTerms statusHistory payments paymentHistory customerCreditAppliedAmount customerCreditHistory financialHistory totalAmount roundOffFinalRevenue")
     .sort({updatedAt:-1,createdAt:-1}).limit(sourceLimit).lean():[],
   includeExpenses?Expense.find({clientId:client._id,createdBy:owner(req)}).select("title description category amount date createdAt orderId")
     .sort({date:-1,createdAt:-1}).limit(sourceLimit).lean():[],
   includeCalendar?CalendarEvent.find({clientId:client._id,createdBy:owner(req)}).select("title start end createdAt")
     .sort({start:-1}).limit(sourceLimit).lean():[],
   needsDeals?Deal.find({clientId:client._id,createdBy:owner(req)}).select("title value stageKey status probability createdAt closedAt stageHistory")
     .sort({updatedAt:-1}).limit(sourceLimit).lean():[],
   includeWallet?CustomerWalletMutation.find({clientId:client._id,createdBy:owner(req)})
     .sort({effectiveAt:-1,_id:-1}).limit(walletLimit).lean():[],
   includeQuotations?Quotation.find({clientId:client._id,createdBy:owner(req)})
     .select("quoteNumber subject status statusHistory sharingHistory grandTotal revisionNumber quoteDate createdAt updatedAt convertedOrderId")
     .sort({updatedAt:-1,createdAt:-1}).limit(sourceLimit).lean():[]
  ]);
  const dealIds=deals.map(deal=>deal._id);
  const dealActivities=includeDealActivities&&dealIds.length?await DealActivity.find({dealId:{$in:dealIds},createdBy:owner(req)})
    .sort({occurredAt:-1}).limit(sourceLimit).lean():[];
  const orderIds=orders.map(order=>order._id);
  const creditNotes=includeCreditNotes?await CreditNote.find({createdBy:owner(req),$or:[
   {clientId:client._id},{originalOrderId:{$in:orderIds}}
  ]}).select("creditNoteNumber originalInvoiceNumber originalOrderId clientId reason status totals settlementHistory creditNoteDate createdAt")
    .sort({creditNoteDate:-1,createdAt:-1}).limit(sourceLimit).lean():[];
  const sourceTruncated=Boolean(
   (includeManual&&manualActivities.length===sourceLimit)||
   (includeOrders&&orders.length===sourceLimit)||
   (includeExpenses&&expenses.length===sourceLimit)||
   (includeCalendar&&calendarEvents.length===sourceLimit)||
   (includeCreditNotes&&creditNotes.length===sourceLimit)||
   (includeQuotations&&quotations.length===sourceLimit)||
   ((includeDeals||includeDealActivities)&&deals.length===sourceLimit)||
   (includeDealActivities&&dealActivities.length===sourceLimit)||
   (includeWallet&&walletMutations.length===walletLimit)
  );
  const builtTimeline=buildClientActivityTimeline({
   client,manualActivities,orders,creditNotes,quotations,expenses,calendarEvents,deals,dealActivities,walletMutations,
   limit:1,sourceTruncated,cursorState,includeAll:true
  });
  const snapshot=await createClientActivitySnapshot({
   createdBy:owner(req),clientId:client._id,activities:builtTimeline.activities,
   sourceWindow,categoryFilter,activityMode,sourceTruncated
  });
  const snapshotPage=await readClientActivitySnapshotPage({
   createdBy:owner(req),clientId:client._id,
   cursorState:{...cursorState,snapshotId:snapshot.snapshotId,beforeAt:null,beforeId:""},
   limit
  });
  if(!snapshotPage)return res.status(500).json({message:"The customer activity history could not be prepared."});
  return res.json(snapshotPage);
 }catch(error){
  console.error("Client activity timeline error:",error);
  return res.status(500).json({message:"Unable to load this customer's activity."});
 }
});

router.post("/:id/activities",auth,async(req,res)=>{
 let automationKey=null;
 let duplicateFilter=null;
 try{
  if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid client ID."});
  const client=await Client.findOne({_id:req.params.id,createdBy:owner(req)}).select("_id");
  if(!client)return res.status(404).json({message:"Client not found."});
  const types=["note","call","email","meeting","follow_up","task","whatsapp","other"];
  const type=String(req.body?.type||"note");
  const subject=String(req.body?.subject||"").trim();
  const description=String(req.body?.description||"").trim();
  if(!types.includes(type))return res.status(400).json({message:"Choose a valid activity type."});
  if(!subject)return res.status(400).json({message:"Add a short title for this activity."});
  if(subject.length>160||description.length>4000)return res.status(400).json({message:"The activity details are too long."});
  const occurredAt=req.body?.occurredAt?new Date(req.body.occurredAt):new Date();
  const dueAt=req.body?.dueAt?new Date(req.body.dueAt):null;
  if(Number.isNaN(occurredAt.getTime())||(req.body?.dueAt&&Number.isNaN(dueAt?.getTime()))){
   return res.status(400).json({message:"Enter a valid activity date."});
  }
  const isFollowUp=["task","follow_up"].includes(type);
  let relatedOrderId=null;
  if(req.body?.relatedOrderId){
   if(!isFollowUp)return res.status(400).json({message:"Only a task or follow-up can be linked to an invoice."});
   if(!mongoose.isValidObjectId(req.body.relatedOrderId))return res.status(400).json({message:"Choose a valid invoice."});
   const linkedInvoice=await Order.findOne({
    _id:req.body.relatedOrderId,clientId:client._id,createdBy:owner(req),
    status:{$ne:"Cancelled"},dueAmount:{$gt:0}
   }).select("_id");
   if(!linkedInvoice)return res.status(404).json({message:"This unpaid invoice could not be found for the selected customer."});
   relatedOrderId=linkedInvoice._id;
  }
  if(req.body?.automationKey!==undefined){
   if(req.body.automationKey!=="invoice_collection_reminder"||type!=="follow_up"||!relatedOrderId){
    return res.status(400).json({message:"This reminder must be linked to an unpaid invoice."});
   }
   automationKey="invoice_collection_reminder";
   duplicateFilter={
    clientId:client._id,createdBy:owner(req),type:"follow_up",
    automationKey,status:"open",relatedOrderId
   };
   const existing=await ClientActivity.findOne(duplicateFilter).lean();
   if(existing)return res.status(200).json({...existing,alreadyExists:true});
  }
  const activity=await ClientActivity.create({
   clientId:client._id,createdBy:owner(req),type,subject,description,occurredAt,
   dueAt:isFollowUp?dueAt:null,relatedOrderId,status:isFollowUp?"open":"completed",
   automationKey,completionReason:null
  });
  if(automationKey){
   await syncInvoiceCollectionFollowUpsSafely(client._id,owner(req),"collection reminder creation");
   const refreshed=await ClientActivity.findById(activity._id).lean();
   return res.status(201).json(refreshed||activity);
  }
  return res.status(201).json(activity);
 }catch(error){
  if(error?.code===11000&&duplicateFilter){
   try{
    const existing=await ClientActivity.findOne(duplicateFilter).lean();
    if(existing)return res.status(200).json({...existing,alreadyExists:true});
   }catch(lookupError){
    console.error("Existing collection reminder lookup failed:",lookupError);
   }
  }
  return res.status(400).json({message:error.message||"Unable to save this activity."});
 }
});

router.patch("/:id/activities/:activityId",auth,async(req,res)=>{
 try{
  if(!mongoose.isValidObjectId(req.params.id)||!mongoose.isValidObjectId(req.params.activityId))return res.status(400).json({message:"Invalid activity reference."});
  const activity=await ClientActivity.findOne({_id:req.params.activityId,clientId:req.params.id,createdBy:owner(req)});
  if(!activity)return res.status(404).json({message:"Activity not found."});
  const body=req.body||{};
  const has=key=>Object.prototype.hasOwnProperty.call(body,key);
  if(activity.type==="note"){
   const subject=String(body.subject||"").trim();
   const description=String(body.description||"").trim();
   if(!subject)return res.status(400).json({message:"Give this note a short title."});
   if(subject.length>160||description.length>4000)return res.status(400).json({message:"The note is too long."});
   activity.subject=subject;
   activity.description=description;
   await activity.save();
   return res.json(activity);
  }
  if(!["task","follow_up"].includes(activity.type))return res.status(400).json({message:"Only notes, tasks and follow-ups can be updated."});
  let changed=false;
  if(has("subject")){
   const subject=String(body.subject||"").trim();
   if(!subject)return res.status(400).json({message:"Give this follow-up a short title."});
   if(subject.length>160)return res.status(400).json({message:"The follow-up title is too long."});
   activity.subject=subject;changed=true;
  }
  if(has("description")){
   const description=String(body.description||"").trim();
   if(description.length>4000)return res.status(400).json({message:"The follow-up details are too long."});
   activity.description=description;changed=true;
  }
  if(has("dueAt")){
   if(body.dueAt===null||body.dueAt==="")activity.dueAt=null;
   else{
    const dueAt=new Date(body.dueAt);
    if(Number.isNaN(dueAt.getTime()))return res.status(400).json({message:"Enter a valid follow-up date."});
    activity.dueAt=dueAt;
   }
   changed=true;
  }
  if(has("status")){
   const status=String(body.status||"");
   if(!["open","completed","cancelled"].includes(status))return res.status(400).json({message:"Choose a valid follow-up status."});
   if(status==="open"&&activity.automationKey==="invoice_collection_reminder"&&activity.relatedOrderId){
    const linkedInvoice=await Order.findOne({
     _id:activity.relatedOrderId,clientId:activity.clientId,createdBy:owner(req)
    }).select("status dueAmount").lean();
    const resolutionReason=!linkedInvoice
     ?"invoice_unavailable"
     :linkedInvoice.status==="Cancelled"
      ?"invoice_cancelled"
      :Number(linkedInvoice.dueAmount??0)<=0
       ?"invoice_paid"
       :null;
    if(resolutionReason){
     activity.status="completed";
     activity.completedAt=activity.completedAt||new Date();
     activity.completionReason=resolutionReason;
     await activity.save();
     return res.status(409).json({
      message:"This collection reminder is already complete because its invoice is settled or no longer active.",
      activity
     });
    }
   }
   const previousStatus=activity.status;
   activity.status=status;
   activity.completedAt=status==="completed"
    ?(previousStatus==="completed"&&activity.completedAt?activity.completedAt:new Date())
    :null;
   if(status!=="completed"||previousStatus!=="completed")activity.completionReason=null;
   changed=true;
  }
  if(!changed)return res.status(400).json({message:"Make a change before saving this follow-up."});
  await activity.save();
  if(activity.relatedCalendarEventId){
   const dueAt=activity.dueAt?new Date(activity.dueAt):null;
   const calendarUpdate={title:activity.subject,status:activity.status,color:activity.status==="open"?"#2563eb":"#94a3b8"};
   if(dueAt&&!Number.isNaN(dueAt.getTime())){calendarUpdate.start=dueAt;calendarUpdate.end=new Date(dueAt.getTime()+1800000);}
   const linkedEvent=await CalendarEvent.findOneAndUpdate({
    _id:activity.relatedCalendarEventId,relatedActivityId:activity._id,relatedQuotationId:activity.relatedQuotationId,
    clientId:activity.clientId,createdBy:owner(req)
   },{$set:calendarUpdate},{new:true});
   if(!linkedEvent){activity.relatedCalendarEventId=null;await activity.save();}
  }
  return res.json(activity);
 }catch(error){return res.status(400).json({message:error.message||"Unable to update this customer activity."});}
});

router.delete("/:id/activities/:activityId",auth,async(req,res)=>{
 try{
  if(!mongoose.isValidObjectId(req.params.id)||!mongoose.isValidObjectId(req.params.activityId))return res.status(400).json({message:"Invalid activity reference."});
  const note=await ClientActivity.findOneAndDelete({
   _id:req.params.activityId,clientId:req.params.id,createdBy:owner(req),type:"note"
  });
  if(!note)return res.status(404).json({message:"Customer note not found."});
  return res.json({message:"Customer note deleted."});
 }catch(error){return res.status(400).json({message:error.message||"Unable to delete this customer note."});}
});

router.delete("/:id",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:"Invalid client ID."});
    const linked=await Order.exists({clientId:req.params.id,createdBy:owner(req)});
    if(linked)return res.status(409).json({message:"Customer cannot be deleted because invoices are linked to it. Mark the customer Inactive instead."});
    const linkedCreditNote=await CreditNote.exists({clientId:req.params.id,createdBy:owner(req)});
    if(linkedCreditNote)return res.status(409).json({message:"Customer cannot be deleted because Credit Notes are linked to it. Keep the record for accounting history and mark it Inactive instead."});
    const linkedExpense=await Expense.exists({clientId:req.params.id,createdBy:owner(req)});
    if(linkedExpense)return res.status(409).json({message:"Customer cannot be deleted because expenses are linked to it. Keep the customer record for history and mark it Inactive instead."});
    const linkedActivity=await ClientActivity.exists({clientId:req.params.id,createdBy:owner(req)});
    if(linkedActivity)return res.status(409).json({message:"Customer cannot be deleted because activity history is linked to it. Keep the customer record and mark it Inactive instead."});
    const client=await Client.findOneAndDelete({_id:req.params.id,createdBy:owner(req)});
    if(!client)return res.status(404).json({message:"Client not found"});
    res.json({message:"Client deleted successfully"});
  }catch(error){res.status(500).json({message:error.message});}
});

module.exports=router;
