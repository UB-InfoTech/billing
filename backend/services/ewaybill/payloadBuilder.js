function round2(v){return Math.round((Number(v||0)+Number.EPSILON)*100)/100;}

const {getInvoiceRevenue}=require("../../utils/syncClientData");
const {buildInvoiceLineFinancials}=require("../../utils/orderLineFinancials");

function ewaybillText(value,label,maxLength,{required=false}={}){
  const text=String(value??"").trim();
  if(required&&!text)throw new Error(label+" is required for E-Way Bill generation.");
  if(text.length>maxLength)throw new Error(label+" cannot exceed "+maxLength+" characters for an E-Way Bill.");
  return text;
}

function ewaybillPincode(value,label){
  const text=String(value??"").trim();
  if(!/^\\d{6}$/.test(text))throw new Error(label+" must be a valid 6-digit PIN code before generating an E-Way Bill.");
  return Number(text);
}

function ewaybillStateCode(value,label){
  const code=Number(value);
  if(!Number.isInteger(code)||code<1||code>99){
    throw new Error(label+" must be a valid GST state code before generating an E-Way Bill.");
  }
  return code;
}

function buildEwaybillPayload(order,body,profile){
  if(!profile?.gstin)throw new Error("Company GSTIN is required for E-Way Bill.");
  if(!order?.orderNumber&&!order?.challanNumber)throw new Error("Invoice or challan number is required.");
  const customerGstin=String(order.gstNumber||"").trim().toUpperCase()||"URP";
  const docNo=ewaybillText(order.orderNumber||order.challanNumber,"Invoice or challan number",16,{required:true});
  const fromTrdName=ewaybillText(profile.companyName||profile.legalName,"Company name",100);
  const toTrdName=ewaybillText(order.companyName,"Customer name",100);
  const fromAddr1=ewaybillText(profile.companyAddress,"Company address",120);
  const fromAddr2=ewaybillText(profile.addressLine2,"Company address line 2",120);
  const toAddr1=ewaybillText(order.Address,"Customer address",120);
  const fromPlace=ewaybillText(profile.city||profile.district||profile.state,"Company city / place",50);
  const toPlace=ewaybillText(order.City,"Customer city / place",50);
  const fromPincode=ewaybillPincode(profile.pinCode,"Company");
  const toPincode=ewaybillPincode(order.pinCode,"Customer");
  const fromStateCode=ewaybillStateCode(profile.stateCode,"Company");
  const toStateCode=ewaybillStateCode(order.stateCode,"Customer");
  const docDate=new Date(order.orderDate||new Date());
  const formatDate=d=>{const x=new Date(d);return String(x.getUTCDate()).padStart(2,"0")+"/"+String(x.getUTCMonth()+1).padStart(2,"0")+"/"+x.getUTCFullYear();};
  const taxRate=Number(order.taxPercentage||0);
  const sameState=toStateCode===fromStateCode;
  const discountRate=Number(order.discountRate||0);
  const lineOptions={};
  if(order.discountAmount!==undefined&&order.discountAmount!==null){
    lineOptions.targetSubtotal=round2(Number(order.totalCost||0)+Number(order.discountAmount||0));
  }
  if(order.totalCost!==undefined&&order.totalCost!==null){
    lineOptions.targetTaxableTotal=round2(order.totalCost);
  }
  const lineFinancials=buildInvoiceLineFinancials(order.subOrders||[],discountRate,lineOptions);
  const taxableTotal=lineFinancials.lines.length?lineFinancials.taxableTotal:round2(order.totalCost||0);

  if(lineFinancials.lines.length>250){
    throw new Error("An E-Way Bill can contain no more than 250 invoice items.");
  }
  const itemList=lineFinancials.lines.map(line=>{
    const sub=line.item||{};
    const qtyUnit=String(sub.qtyUnit||"PCS").toUpperCase();
    const quantity=round2(line.billableQuantity);
    if(quantity<=0)return null;
    const hsnCode=Number(sub.hsnCode||0);
    if(!Number.isInteger(hsnCode)||hsnCode<=0||hsnCode>99999999){
      throw new Error("Add a valid HSN code to every billable item before generating the E-Way Bill.");
    }
    const productName=ewaybillText(sub.orderName||sub.designNumber||"Item","Item name",100,{required:true});
    const productDesc=ewaybillText(sub.designNumber||sub.orderName,"Item description",100);
    const itemTaxRate=taxRate;
    return{
      productName,
      productDesc,
      hsnCode,
      quantity,
      qtyUnit:qtyUnit==="MTR"?"MTR":qtyUnit==="PCS"?"NOS":qtyUnit,
      cgstRate:sameState?round2(itemTaxRate/2):0,
      sgstRate:sameState?round2(itemTaxRate/2):0,
      igstRate:sameState?0:itemTaxRate,
      cessRate:0,
      cessNonadvol:0,
      taxableAmount:line.taxableAmount
    };
  }).filter(Boolean);
  const itemTaxableTotal=round2(itemList.reduce((sum,item)=>sum+Number(item.taxableAmount||0),0));
  if(itemList.length&&Math.abs(itemTaxableTotal-taxableTotal)>0.01){
    throw new Error("At least one invoice item has a quantity too small to report on an E-Way Bill. Review the item quantities before generating.");
  }

  const cgstValue=sameState?round2(taxableTotal*taxRate/200):0;
  const sgstValue=cgstValue;
  const igstValue=sameState?0:round2(taxableTotal*taxRate/100);

  return{
    supplyType:body.supplyType||"O",
    subSupplyType:String(body.subSupplyType||"1"),
    subSupplyDesc:String(body.subSupplyDesc||""),
    docType:String(body.docType||"INV"),
    docNo,
    docDate:formatDate(docDate),
    fromGstin:String(profile.gstin),
    fromTrdName,
    fromAddr1,
    fromAddr2,
    fromPlace,
    fromPincode,
    actFromStateCode:fromStateCode,
    fromStateCode,
    toGstin:customerGstin,
    toTrdName,
    toAddr1,
    toPlace,
    toPincode,
    actToStateCode:toStateCode,
    toStateCode,
    transactionType:Number(body.transactionType||1),
    otherValue:0,
    totalValue:taxableTotal,
    cgstValue,
    sgstValue,
    igstValue,
    cessValue:0,
    cessNonAdvolValue:0,
    totInvValue:getInvoiceRevenue(order),
    transporterId:body.transporterId||"",
    transporterName:body.transporterName||"",
    transDocNo:body.transDocNo||"",
    transMode:String(body.transMode||"1"),
    transDistance:String(body.transDistance||"0"),
    transDocDate:body.transDocDate?formatDate(body.transDocDate):"",
    vehicleNo:body.vehicleNo||"",
    vehicleType:body.vehicleType||"R",
    itemList
  };
}
module.exports={buildEwaybillPayload};