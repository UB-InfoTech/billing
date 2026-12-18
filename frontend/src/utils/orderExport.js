const safeNonNegativeNumber=value=>{
  if(value===null||value===undefined||String(value).trim()==="")return 0;
  const number=Number(value);
  return Number.isFinite(number)?Math.max(0,number):0;
};

const roundQuantity=value=>
  Math.round((safeNonNegativeNumber(value)+Number.EPSILON)*1000)/1000;

export function getInvoiceExportQuantitySummary(items=[]){
  const rows=Array.isArray(items)?items:[];
  const summary=rows.reduce((total,item)=>{
    const unit=String(item?.qtyUnit||"PCS").trim().toUpperCase();
    const enteredQuantity=safeNonNegativeNumber(item?.quantity);
    const shortQuantity=safeNonNegativeNumber(item?.shortPcs);
    const cut=safeNonNegativeNumber(item?.cut);

    total.Qty+=enteredQuantity;
    total.Cut+=cut;

    if(unit==="MTR"){
      const storedMetres=item?.MTR;
      const grossMetres=storedMetres!==null&&storedMetres!==undefined&&String(storedMetres).trim()!==""
        ?safeNonNegativeNumber(storedMetres)
        :enteredQuantity*cut;
      total.MTR_Pieces+=enteredQuantity;
      total.MTR_Gross+=grossMetres;
      total.MTR_Short+=Math.min(grossMetres,shortQuantity);
      total.MTR_Billable+=Math.max(0,grossMetres-shortQuantity);
    }else{
      total.PCS_Billable_Qty+=Math.max(0,enteredQuantity-shortQuantity);
      total.PCS_Short_Qty+=Math.min(enteredQuantity,shortQuantity);
    }
    return total;
  },{
    Qty:0,
    Cut:0,
    PCS_Billable_Qty:0,
    PCS_Short_Qty:0,
    MTR_Pieces:0,
    MTR_Gross:0,
    MTR_Short:0,
    MTR_Billable:0
  });

  return Object.fromEntries(Object.entries(summary).map(([key,value])=>[key,roundQuantity(value)]));
}
