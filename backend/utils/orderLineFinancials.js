const numberOrZero = value => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

function getMeasuredMetres(item = {}) {
  const storedMetres = numberOrZero(item?.MTR);
  if (storedMetres > 0) return storedMetres;
  return Math.max(0, numberOrZero(item?.quantity))
    * Math.max(0, numberOrZero(item?.cut));
}

const round2 = value =>
  Math.round((numberOrZero(value) + Number.EPSILON) * 100) / 100;

/**
 * Use the same billable quantity rule as Order2.calculateFinancials:
 * MTR items use MTR, other items use piece quantity, short quantity is
 * subtracted, and the result cannot fall below zero.
 */
function getBillableQuantity(item = {}) {
  const unit = item.qtyUnit || "PCS";
  const quantity = unit === "MTR"
    ? getMeasuredMetres(item)
    : numberOrZero(item.quantity);
  const shortQuantity = numberOrZero(item.shortPcs);
  return Math.max(0, quantity - shortQuantity);
}

function getLineRevenue(item = {}) {
  const price = Math.max(0, numberOrZero(item.unitPrice));
  return round2(getBillableQuantity(item) * price);
}
function currencyToCents(value) {
  return Math.max(0,Math.round((numberOrZero(value)+Number.EPSILON)*100));
}

function centsToCurrency(value) {
  return Math.max(0,Math.round(Number(value)||0))/100;
}

function allocateCents(totalCents,weights) {
  const safeWeights=weights.map(weight=>Math.max(0,numberOrZero(weight)));
  const totalWeight=safeWeights.reduce((sum,weight)=>sum+weight,0);
  if(!safeWeights.length)return [];
  if(totalWeight<=0){
    const result=safeWeights.map(()=>0);
    if(totalCents>0)result[result.length-1]=totalCents;
    return result;
  }

  const quotas=safeWeights.map(weight=>totalCents*weight/totalWeight);
  const shares=quotas.map(value=>Math.floor(value));
  let remainder=Math.max(0,totalCents-shares.reduce((sum,value)=>sum+value,0));
  const priority=quotas.map((value,index)=>({index,remainder:value-shares[index]}))
    .sort((a,b)=>b.remainder-a.remainder||a.index-b.index);
  for(let index=0;index<remainder;index+=1){
    shares[priority[index%priority.length].index]+=1;
  }
  return shares;
}

/**
 * Calculates currency-safe invoice line values. Discount cents are allocated
 * proportionally with deterministic largest-remainder rounding, so the sum
 * of each line's taxable amount exactly matches the invoice taxable total.
 *
 * targetSubtotal / targetTaxableTotal let print and E-Way Bill views preserve
 * the stored totals of older invoices whose original line-rounding policy may
 * have differed from the current one.
 */
function buildInvoiceLineFinancials(items=[],discountRate=0,options={}) {
  const source=Array.isArray(items)?items:[];
  const rate=Math.min(100,Math.max(0,numberOrZero(discountRate)));
  const rawLines=source.map(item=>{
    const billableQuantity=getBillableQuantity(item);
    const price=Math.max(0,numberOrZero(item?.unitPrice));
    const rawAmount=billableQuantity*price;
    return {item,billableQuantity,rawAmount,roundedAmountCents:currencyToCents(rawAmount)};
  });

  const defaultSubtotalCents=rawLines.reduce((sum,line)=>sum+line.roundedAmountCents,0);
  const hasTargetSubtotal=options.targetSubtotal!==undefined&&options.targetSubtotal!==null
    &&Number.isFinite(Number(options.targetSubtotal));
  const requestedSubtotalCents=hasTargetSubtotal?currencyToCents(options.targetSubtotal):defaultSubtotalCents;
  const amountCents=hasTargetSubtotal&&requestedSubtotalCents!==defaultSubtotalCents
    ?allocateCents(requestedSubtotalCents,rawLines.map(line=>line.rawAmount))
    :rawLines.map(line=>line.roundedAmountCents);
  const subtotalCents=amountCents.reduce((sum,value)=>sum+value,0);

  const hasTargetTaxable=options.targetTaxableTotal!==undefined&&options.targetTaxableTotal!==null
    &&Number.isFinite(Number(options.targetTaxableTotal));
  const requestedTaxableCents=hasTargetTaxable
    ?currencyToCents(options.targetTaxableTotal)
    :subtotalCents-currencyToCents(subtotalCents/100*rate/100);
  const taxableTotalCents=Math.min(subtotalCents,Math.max(0,requestedTaxableCents));
  const discountTotalCents=subtotalCents-taxableTotalCents;
  const discountCents=allocateCents(discountTotalCents,amountCents);

  const lines=rawLines.map((line,index)=>{
    const amount=amountCents[index];
    const discount=discountCents[index];
    return {
      item:line.item,
      billableQuantity:line.billableQuantity,
      amount:centsToCurrency(amount),
      discountAmount:centsToCurrency(discount),
      taxableAmount:centsToCurrency(amount-discount)
    };
  });

  return {
    lines,
    subtotal:centsToCurrency(subtotalCents),
    discountAmount:centsToCurrency(discountTotalCents),
    taxableTotal:centsToCurrency(taxableTotalCents)
  };
}


/**
 * Mongo aggregation equivalent of getBillableQuantity, for use after
 * unwinding the $subOrders array in analytics/report pipelines.
 */
function buildMongoBillableQuantityExpression(prefix = "$subOrders") {
  const field = name => `${prefix}.${name}`;
  const storedMetres = { $ifNull: [field("MTR"), 0] };
  const calculatedMetres = {
    $multiply: [
      { $max: [0, { $ifNull: [field("quantity"), 0] }] },
      { $max: [0, { $ifNull: [field("cut"), 0] }] }
    ]
  };
  const measuredMetres = {
    $cond: [
      { $gt: [storedMetres, 0] },
      storedMetres,
      calculatedMetres
    ]
  };
  const quantity = {
    $cond: [
      { $eq: [{ $ifNull: [field("qtyUnit"), "PCS"] }, "MTR"] },
      measuredMetres,
      { $ifNull: [field("quantity"), 0] }
    ]
  };

  return {
    $max: [
      0,
      {
        $subtract: [
          quantity,
          { $ifNull: [field("shortPcs"), 0] }
        ]
      }
    ]
  };
}

/**
 * Mongo aggregation equivalent of getLineRevenue. Each item line is rounded
 * to currency precision before invoice/report totals are summed.
 */
function buildMongoLineRevenueExpression(prefix = "$subOrders") {
  const field = name => `${prefix}.${name}`;
  const rawAmount={
    $multiply:[
      buildMongoBillableQuantityExpression(prefix),
      {$max:[0,{$ifNull:[field("unitPrice"),0]}]}
    ]
  };
  // MongoDB $round uses ties-to-even, while invoice amounts use the
  // JavaScript Math.round convention. Mirror Math.round((amount + EPSILON)*100)/100.
  return {
    $divide:[
      {
        $floor:{
          $add:[
            {$multiply:[{$add:[rawAmount,Number.EPSILON]},100]},
            0.5
          ]
        }
      },
      100
    ]
  };
}

module.exports = {
  getMeasuredMetres,
  getBillableQuantity,
  getLineRevenue,
  buildInvoiceLineFinancials,
  buildMongoBillableQuantityExpression,
  buildMongoLineRevenueExpression
};
