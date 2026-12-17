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
