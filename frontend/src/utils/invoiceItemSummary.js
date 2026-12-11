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
  const rate=safeNonNegativeNumber(unitPrice);
  const amount=safeNonNegativeNumber(line?.amount);

  return {
    quantity:quantityFormatter.format(quantity)+" "+unit,
    rateLabel:"Rate / "+unit,
    rate:"₹"+moneyFormatter.format(rate),
    amount:"₹"+moneyFormatter.format(amount),
    isCalculated:quantity>0&&rate>0
  };
}
