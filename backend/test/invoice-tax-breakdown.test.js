const test=require("node:test");
const assert=require("node:assert/strict");
const {getInvoiceTaxBreakdown}=require("../utils/invoiceTaxBreakdown");

test("intra-state GST is split evenly between CGST and SGST",()=>{
  assert.deepEqual(getInvoiceTaxBreakdown({stateCode:"24",taxPercentage:18,taxAmount:180},{stateCode:"24"}),{
    isInterStateSupply:false,
    orderTax:9,
    orderTaxAmount:90,
    orderSgstTaxAmount:90,
    orderIgstTax:0,
    orderIgstTaxAmount:0
  });
});

test("inter-state GST is charged only as IGST, never CGST plus SGST",()=>{
  assert.deepEqual(getInvoiceTaxBreakdown({stateCode:"27",taxPercentage:18,taxAmount:180},{stateCode:"24"}),{
    isInterStateSupply:true,
    orderTax:0,
    orderTaxAmount:0,
    orderSgstTaxAmount:0,
    orderIgstTax:18,
    orderIgstTaxAmount:180
  });
});

test("zero-rated inter-state invoices retain their supply type",()=>{
  assert.deepEqual(getInvoiceTaxBreakdown({stateCode:"27",taxPercentage:0,taxAmount:0},{stateCode:"24"}),{
    isInterStateSupply:true,
    orderTax:0,
    orderTaxAmount:0,
    orderSgstTaxAmount:0,
    orderIgstTax:0,
    orderIgstTaxAmount:0
  });
});

test("legacy records with missing state codes preserve the existing same-state fallback",()=>{
  assert.equal(getInvoiceTaxBreakdown({stateCode:"",taxPercentage:5,taxAmount:5},{stateCode:""}).isInterStateSupply,false);
});


test("legacy invoices fall back to matching state names when one GST state code is missing",()=>{
  const result=getInvoiceTaxBreakdown({State:" Gujarat ",taxPercentage:18,taxAmount:180},{state:"gujarat"});
  assert.equal(result.isInterStateSupply,false);
  assert.equal(result.orderTaxAmount,90);
  assert.equal(result.orderIgstTaxAmount,0);
});

test("legacy invoices detect interstate supply from state names when state codes are unavailable",()=>{
  const result=getInvoiceTaxBreakdown({State:"Maharashtra",taxPercentage:18,taxAmount:180},{state:"Gujarat"});
  assert.equal(result.isInterStateSupply,true);
  assert.equal(result.orderTaxAmount,0);
  assert.equal(result.orderIgstTaxAmount,180);
});


test("intra-state GST odd paise are allocated without changing the total",()=>{
  const result=getInvoiceTaxBreakdown({stateCode:"24",taxPercentage:18,taxAmount:100.01},{stateCode:"24"});
  assert.equal(result.orderTaxAmount,50.01);
  assert.equal(result.orderSgstTaxAmount,50);
  assert.equal(Math.round((result.orderTaxAmount+result.orderSgstTaxAmount+Number.EPSILON)*100)/100,100.01);
});


test("state-name comparison ignores repeated internal whitespace",()=>{
  const result=getInvoiceTaxBreakdown({State:"Uttar    Pradesh",taxPercentage:18,taxAmount:180},{state:"Uttar Pradesh"});
  assert.equal(result.isInterStateSupply,false);
  assert.equal(result.orderTaxAmount,90);
  assert.equal(result.orderIgstTaxAmount,0);
});
