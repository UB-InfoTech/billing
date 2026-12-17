function round2(value){
  return Math.round((Number(value||0)+Number.EPSILON)*100)/100;
}

function normalizeStateName(value){
  return String(value||"").trim().toLocaleLowerCase("en-IN").replace(/\\s+/g," ");
}

function isInterStateSupply(order={},profile={}){
  const orderCode=String(order.stateCode??"").trim();
  const supplierCode=String(profile.stateCode??"").trim();
  if(orderCode&&supplierCode){
    const orderNumber=Number(orderCode);
    const supplierNumber=Number(supplierCode);
    if(Number.isFinite(orderNumber)&&Number.isFinite(supplierNumber)){
      return orderNumber!==supplierNumber;
    }
    return orderCode.toLowerCase()!==supplierCode.toLowerCase();
  }

  const orderState=normalizeStateName(order.State||order.state);
  const supplierState=normalizeStateName(profile.state);
  return Boolean(orderState&&supplierState&&orderState!==supplierState);
}

function getInvoiceTaxBreakdown(order={},profile={}){
  const interstate=isInterStateSupply(order,profile);
  const taxPercentage=Math.max(0,Number(order.taxPercentage||0));
  const taxAmount=Math.max(0,Number(order.taxAmount||0));

  if(interstate){
    return {
      isInterStateSupply:true,
      orderTax:0,
      orderTaxAmount:0,
      orderIgstTax:round2(taxPercentage),
      orderIgstTaxAmount:round2(taxAmount)
    };
  }

  return {
    isInterStateSupply:false,
    orderTax:round2(taxPercentage/2),
    orderTaxAmount:round2(taxAmount/2),
    orderIgstTax:0,
    orderIgstTaxAmount:0
  };
}

module.exports={getInvoiceTaxBreakdown};
