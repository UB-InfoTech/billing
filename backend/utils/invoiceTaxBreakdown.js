function round2(value){
  return Math.round((Number(value||0)+Number.EPSILON)*100)/100;
}

function getInvoiceTaxBreakdown(order={},profile={}){
  const isInterStateSupply=Number(order.stateCode)!==Number(profile.stateCode);
  const taxPercentage=Math.max(0,Number(order.taxPercentage||0));
  const taxAmount=Math.max(0,Number(order.taxAmount||0));

  if(isInterStateSupply){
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
