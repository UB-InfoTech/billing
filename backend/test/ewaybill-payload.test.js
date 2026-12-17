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
    orderName:"Small item",qtyUnit:"PCS",quantity:1,shortPcs:0,unitPrice:0.05
  }));
  const payload=buildEwaybillPayload({
    orderNumber:"INV-PAISE-001",orderDate:"2026-12-17",gstNumber:"24ABCDE1234F1Z5",stateCode:"24",
    companyName:"Customer",discountRate:10,discountAmount:0.02,totalCost:0.13,taxPercentage:0,
    finalRevenue:0.13,roundOffFinalRevenue:0.13,totalAmount:0.13,dueAmount:0.13,subOrders
  },{}, {gstin:"24ABCDE1234F1Z5",stateCode:"24",pinCode:"390001",companyName:"Business"});

  assert.equal(payload.totalValue,0.13);
  assert.deepEqual(payload.itemList.map(item=>item.taxableAmount),[0.04,0.04,0.05]);
  assert.equal(Number(payload.itemList.reduce((sum,item)=>sum+item.taxableAmount,0).toFixed(2)),payload.totalValue);
  const calculated=buildInvoiceLineFinancials(subOrders,10,{targetSubtotal:0.15,targetTaxableTotal:0.13});
  assert.equal(payload.itemList.reduce((sum,item)=>sum+item.taxableAmount,0),calculated.taxableTotal);
});
