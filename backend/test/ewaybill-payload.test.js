const test=require("node:test");
const assert=require("node:assert/strict");
const {buildEwaybillPayload}=require("../services/ewaybill/payloadBuilder");
const {buildInvoiceLineFinancials}=require("../utils/orderLineFinancials");

test("E-Way Bill payload uses the stored rounded invoice total for legacy records",()=>{
  const payload=buildEwaybillPayload(
    {
      orderNumber:"INV-00001",
      orderDate:"2026-10-13",
      gstNumber:"24ABCDE1234F1Z5",
      stateCode:"24",
      pinCode:"395007",
      companyName:"Customer",
      totalCost:720,
      taxPercentage:18,
      discountRate:10,
      roundOffFinalRevenue:0,
      finalRevenue:849.6,
      totalAmount:850,
      subOrders:[]
    },
    {},
    {
      gstin:"24ABCDE1234F1Z5",
      stateCode:"24",
      pinCode:"390001",
      companyName:"Business"
    }
  );

  assert.equal(payload.totInvValue,850);
});

test("E-Way Bill payload rounds finalRevenue only when stored totals are unavailable",()=>{
  const payload=buildEwaybillPayload(
    {
      orderNumber:"INV-00002",
      orderDate:"2026-10-13",
      gstNumber:"24ABCDE1234F1Z5",
      stateCode:"24",
      pinCode:"395007",
      totalCost:100,
      taxPercentage:0,
      discountRate:0,
      roundOffFinalRevenue:0,
      finalRevenue:100.5,
      subOrders:[]
    },
    {},
    {gstin:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"390001"}
  );

  assert.equal(payload.totInvValue,101);
});


test("E-Way Bill item taxable values exactly reconcile to discounted invoice total",()=>{
  const subOrders=Array.from({length:3},()=>({
    orderName:"Small item",hsnCode:5208,qtyUnit:"PCS",quantity:1,shortPcs:0,unitPrice:0.05
  }));
  const payload=buildEwaybillPayload({
    orderNumber:"INV-PAISE-001",orderDate:"2026-12-17",gstNumber:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"395007",
    companyName:"Customer",discountRate:10,discountAmount:0.02,totalCost:0.13,taxPercentage:0,
    finalRevenue:0.13,roundOffFinalRevenue:0.13,totalAmount:0.13,dueAmount:0.13,subOrders
  },{}, {gstin:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"390001",companyName:"Business"});

  assert.equal(payload.totalValue,0.13);
  assert.deepEqual(payload.itemList.map(item=>item.taxableAmount),[0.04,0.04,0.05]);
  assert.equal(Number(payload.itemList.reduce((sum,item)=>sum+item.taxableAmount,0).toFixed(2)),payload.totalValue);
  const calculated=buildInvoiceLineFinancials(subOrders,10,{targetSubtotal:0.15,targetTaxableTotal:0.13});
  assert.equal(payload.itemList.reduce((sum,item)=>sum+item.taxableAmount,0),calculated.taxableTotal);
});


test("E-Way Bill payload uses the company city and supports an unregistered customer",()=>{
  const payload=buildEwaybillPayload({
    orderNumber:"INV-UNREG-01",
    orderDate:"2026-12-17",
    gstNumber:"",
    stateCode:"24",
    companyName:"Walk-in Customer",
    Address:"Market Road, Vesu",
    City:"Surat",
    pinCode:"395007",
    totalCost:100,
    discountRate:0,
    taxPercentage:0,
    roundOffFinalRevenue:100,
    totalAmount:100,
    subOrders:[{orderName:"Cotton fabric",hsnCode:5208,qtyUnit:"PCS",quantity:1,unitPrice:100}]
  },{},{
    gstin:"24ABCDE1234F1Z5",
    companyName:"Sample Business",
    companyAddress:"Plot 12, Industrial Estate",
    addressLine2:"Near Main Road",
    city:"Surat",
    state:"Gujarat",
    pinCode:"395010",
    stateCode:"24"
  });

  assert.equal(payload.toGstin,"URP");
  assert.equal(payload.fromAddr1,"Plot 12, Industrial Estate");
  assert.equal(payload.fromAddr2,"Near Main Road");
  assert.equal(payload.fromPlace,"Surat");
  assert.equal(payload.toPlace,"Surat");
});

test("E-Way Bill payload rejects invoice numbers longer than the statutory document field",()=>{
  assert.throws(()=>buildEwaybillPayload({
    orderNumber:"INVOICE-NUMBER-IS-TOO-LONG",
    gstNumber:"24ABCDE1234F1Z5",
    subOrders:[]
  },{},{
    gstin:"24ABCDE1234F1Z5",
    pinCode:"395010",
    stateCode:"24"
  }),/cannot exceed 16 characters/i);
});

test("E-Way Bill payload rejects billable items without a valid HSN code",()=>{
  assert.throws(()=>buildEwaybillPayload({
    orderNumber:"INV-HSN-01",gstNumber:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"395007",
    subOrders:[{orderName:"Unclassified item",qtyUnit:"PCS",quantity:1,unitPrice:10}]
  },{},{
    gstin:"24ABCDE1234F1Z5",pinCode:"395010",stateCode:"24"
  }),/valid HSN code/i);
});


test("E-Way Bill payload requires six-digit PIN codes and valid state codes",()=>{
  const order={
    orderNumber:"INV-ADDRESS-01",gstNumber:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"395007",
    totalCost:100,roundOffFinalRevenue:100,totalAmount:100,subOrders:[]
  };
  const profile={gstin:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"395010"};
  assert.throws(()=>buildEwaybillPayload({...order,pinCode:"123"}, {}, profile),/Customer.*6-digit PIN/i);
  assert.throws(()=>buildEwaybillPayload(order, {}, {...profile,pinCode:0}),/Company.*6-digit PIN/i);
  assert.throws(()=>buildEwaybillPayload({...order,stateCode:"0"}, {}, profile),/Customer.*GST state code/i);
  assert.throws(()=>buildEwaybillPayload(order, {}, {...profile,stateCode:"99x"}),/Company.*GST state code/i);
});


test("Bill To - Ship To keeps GST identity on Bill To and routes movement fields to Ship To",()=>{
  const payload=buildEwaybillPayload({
    orderNumber:"INV-SHIP-TO-01",orderDate:"2026-12-17",
    gstNumber:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"395007",
    companyName:"Bill To Customer",Address:"Bill To Street",City:"Surat",
    totalCost:0,roundOffFinalRevenue:0,totalAmount:0,subOrders:[]
  },{
    transactionType:"2",
    shipToAddress:"Customer Warehouse, Industrial Area",
    shipToAddressLine2:"Gate 4",
    shipToCity:"Jaipur",
    shipToPinCode:"302001",
    shipToStateCode:"8"
  },{
    gstin:"24ABCDE1234F1Z5",companyName:"Business",
    companyAddress:"Main Road, Surat",city:"Surat",stateCode:"24",pinCode:"395010"
  });

  assert.equal(payload.transactionType,2);
  assert.equal(payload.toGstin,"24ABCDE1234F1Z5");
  assert.equal(payload.toTrdName,"Bill To Customer");
  assert.equal(payload.toStateCode,24,"GST registration state remains the Bill To state");
  assert.equal(payload.toAddr1,"Customer Warehouse, Industrial Area");
  assert.equal(payload.toAddr2,"Gate 4");
  assert.equal(payload.toPlace,"Jaipur");
  assert.equal(payload.toPincode,302001);
  assert.equal(payload.actToStateCode,8,"actual delivery state belongs in actToStateCode");
});

test("Bill From - Dispatch From keeps GST identity on Bill From and routes movement fields to Dispatch From",()=>{
  const payload=buildEwaybillPayload({
    orderNumber:"INV-DISPATCH-01",orderDate:"2026-12-17",
    gstNumber:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"395007",
    companyName:"Bill To Customer",Address:"Customer Street",City:"Surat",
    totalCost:0,roundOffFinalRevenue:0,totalAmount:0,subOrders:[]
  },{
    transactionType:"3",
    dispatchFromAddress:"Warehouse 4, GIDC",
    dispatchFromAddressLine2:"Phase 2",
    dispatchFromCity:"Vapi",
    dispatchFromPinCode:"396195",
    dispatchFromStateCode:"24"
  },{
    gstin:"24ABCDE1234F1Z5",companyName:"Bill From Business",
    companyAddress:"Registered Office, Surat",city:"Surat",
    stateCode:"24",pinCode:"395010"
  });

  assert.equal(payload.transactionType,3);
  assert.equal(payload.fromGstin,"24ABCDE1234F1Z5");
  assert.equal(payload.fromTrdName,"Bill From Business");
  assert.equal(payload.fromStateCode,24,"GST registration state remains the Bill From state");
  assert.equal(payload.fromAddr1,"Warehouse 4, GIDC");
  assert.equal(payload.fromAddr2,"Phase 2");
  assert.equal(payload.fromPlace,"Vapi");
  assert.equal(payload.fromPincode,396195);
  assert.equal(payload.actFromStateCode,24);
});

test("Combination transaction routes both physical parties without changing their GST identities",()=>{
  const payload=buildEwaybillPayload({
    orderNumber:"INV-COMB-01",orderDate:"2026-12-17",
    gstNumber:"08ABCDE1234F1Z5",stateCode:"8",pinCode:"302001",
    companyName:"Bill To Customer",Address:"Billing Office",City:"Jaipur",
    totalCost:0,roundOffFinalRevenue:0,totalAmount:0,subOrders:[]
  },{
    transactionType:"4",
    dispatchFromAddress:"Dispatch Warehouse, GIDC",
    dispatchFromCity:"Vapi",dispatchFromPinCode:"396195",dispatchFromStateCode:"24",
    shipToAddress:"Final Delivery Point",
    shipToAddressLine2:"Dock 3",
    shipToCity:"Ahmedabad",shipToPinCode:"380015",shipToStateCode:"24"
  },{
    gstin:"24ABCDE1234F1Z5",companyName:"Bill From Business",
    companyAddress:"Registered Office, Surat",city:"Surat",
    stateCode:"24",pinCode:"395010"
  });

  assert.equal(payload.transactionType,4);
  assert.equal(payload.fromStateCode,24);
  assert.equal(payload.fromAddr1,"Dispatch Warehouse, GIDC");
  assert.equal(payload.fromPlace,"Vapi");
  assert.equal(payload.fromPincode,396195);
  assert.equal(payload.actFromStateCode,24);
  assert.equal(payload.toGstin,"08ABCDE1234F1Z5");
  assert.equal(payload.toStateCode,8);
  assert.equal(payload.toAddr1,"Final Delivery Point");
  assert.equal(payload.toAddr2,"Dock 3");
  assert.equal(payload.toPlace,"Ahmedabad");
  assert.equal(payload.toPincode,380015);
  assert.equal(payload.actToStateCode,24);
});


test("E-Way Bill uses CHL document type when a challan is the source document",()=>{
  const payload=buildEwaybillPayload({
    challanNumber:"CH-2026-001",orderDate:"2026-12-17",
    gstNumber:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"395007",
    companyName:"Customer",Address:"Customer Address",City:"Surat",
    totalCost:0,roundOffFinalRevenue:0,totalAmount:0,subOrders:[]
  },{},{ 
    gstin:"24ABCDE1234F1Z5",companyName:"Business",
    companyAddress:"Business Address",city:"Surat",stateCode:"24",pinCode:"395010"
  });
  assert.equal(payload.docType,"CHL");
  assert.equal(payload.docNo,"CH-2026-001");
});

test("E-Way Bill requires a description for Other sub-supply movements",()=>{
  const order={
    orderNumber:"INV-OTHER-01",orderDate:"2026-12-17",
    gstNumber:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"395007",
    companyName:"Customer",Address:"Customer Address",City:"Surat",
    totalCost:0,roundOffFinalRevenue:0,totalAmount:0,subOrders:[]
  };
  const profile={
    gstin:"24ABCDE1234F1Z5",companyName:"Business",
    companyAddress:"Business Address",city:"Surat",stateCode:"24",pinCode:"395010"
  };
  assert.equal(buildEwaybillPayload(order,{subSupplyType:"8",subSupplyDesc:"Other transport"},profile).subSupplyDesc,"Other transport");
  assert.throws(()=>buildEwaybillPayload(order,{subSupplyType:"8",subSupplyDesc:""},profile),/sub-supply description/i);
});
