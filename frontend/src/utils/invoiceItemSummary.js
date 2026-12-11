const moneyFormatter=new Intl.NumberFormat("en-IN",{
  minimumFractionDigits:2,
  maximumFractionDigits:2
});
const quantityFormatter=new Intl.NumberFormat("en-IN",{
  maximumFractionDigits:3
});

const safeNonNegativeNumber=value=>{
  const number=Number(value??0);
  return Number.isFinite(number)?Math.max(0,number):0;
};

export function formatInvoiceItemSummary(line,unitPrice){
  const unit=String(line?.unit||"PCS").trim()||"PCS";
  const quantity=safeNonNegativeNumber(line?.billableQty);
  const grossQuantity=safeNonNegativeNumber(line?.grossQuantity??line?.billableQty);
  const sourceQuantity=safeNonNegativeNumber(line?.sourceQuantity);
  const cut=safeNonNegativeNumber(line?.cut);
  const shortQuantity=safeNonNegativeNumber(line?.shortQuantity);
  const rate=safeNonNegativeNumber(unitPrice);
  const amount=safeNonNegativeNumber(line?.amount);
  const rateIsValid=unitPrice!==null&&unitPrice!==undefined&&String(unitPrice).trim()!==""
    &&Number.isFinite(Number(unitPrice))&&Number(unitPrice)>=0;

  let calculation=quantityFormatter.format(grossQuantity)+" "+unit;
  if(unit==="MTR"&&sourceQuantity>0&&cut>0){
    calculation=quantityFormatter.format(sourceQuantity)+" PCS × "
      +quantityFormatter.format(cut)+" MTR = "
      +quantityFormatter.format(grossQuantity)+" MTR";
  }

  const deduction=shortQuantity>0
    ?quantityFormatter.format(grossQuantity)+" "+unit+" − "
      +quantityFormatter.format(shortQuantity)+" "+unit+" short = "
      +quantityFormatter.format(quantity)+" "+unit
    :"";
  const amountCalculation=rateIsValid&&grossQuantity>0
    ?quantityFormatter.format(quantity)+" "+unit+" × ₹"+moneyFormatter.format(rate)
      +" = ₹"+moneyFormatter.format(amount)
    :"";

  return {
    quantity:quantityFormatter.format(quantity)+" "+unit,
    rateLabel:"Rate / "+unit,
    rate:"₹"+moneyFormatter.format(rate),
    amount:"₹"+moneyFormatter.format(amount),
    calculation,
    deduction,
    amountCalculation,
    isCalculated:grossQuantity>0&&rateIsValid
  };
}
