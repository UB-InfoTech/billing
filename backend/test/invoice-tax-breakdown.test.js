const test=require("node:test");
const assert=require("node:assert/strict");
const {getInvoiceTaxBreakdown}=require("../utils/invoiceTaxBreakdown");

test("intra-state GST is split evenly between CGST and SGST",()=>{
  assert.deepEqual(getInvoiceTaxBreakdown({stateCode:"24",taxPercentage:18,taxAmount:180},{stateCode:"24"}),{
    isInterStateSupply:false,
    orderTax:9,
    orderTaxAmount:90,
    orderIgstTax:0,
    orderIgstTaxAmount:0
  });
});

test("inter-state GST is charged only as IGST, never CGST plus SGST",()=>{
  assert.deepEqual(getInvoiceTaxBreakdown({stateCode:"27",taxPercentage:18,taxAmount:180},{stateCode:"24"}),{
    isInterStateSupply:true,
    orderTax:0,
    orderTaxAmount:0,
    orderIgstTax:18,
    orderIgstTaxAmount:180
  });
});

test("zero-rated inter-state invoices retain their supply type",()=>{
  assert.deepEqual(getInvoiceTaxBreakdown({stateCode:"27",taxPercentage:0,taxAmount:0},{stateCode:"24"}),{
    isInterStateSupply:true,
    orderTax:0,
    orderTaxAmount:0,
    orderIgstTax:0,
    orderIgstTaxAmount:0
  });
});

test("legacy records with missing state codes preserve the existing same-state fallback",()=>{
  assert.equal(getInvoiceTaxBreakdown({stateCode:"",taxPercentage:5,taxAmount:5},{stateCode:""}).isInterStateSupply,false);
});
