const safeNonNegativeNumber=value=>{
  if(value===null||value===undefined||String(value).trim()==="")return 0;
  const number=Number(value);
  return Number.isFinite(number)?Math.max(0,number):0;
};

const roundQuantity=value=>
  Math.round((safeNonNegativeNumber(value)+Number.EPSILON)*1000)/1000;

const EMPTY_QUANTITY_SUMMARY={
  Qty:0,
  Cut:0,
  PCS_Billable_Qty:0,
  PCS_Short_Qty:0,
  BOX_Billable_Qty:0,
  BOX_Short_Qty:0,
  UNT_Billable_Qty:0,
  UNT_Short_Qty:0,
  OTHER_Billable_Qty:0,
  OTHER_Short_Qty:0,
  Other_Unit_MTR:0,
  MTR_Pieces:0,
  MTR_Gross:0,
  MTR_Short:0,
  MTR_Billable:0
};

export function getInvoiceExportQuantitySummary(items=[]){
  const rows=Array.isArray(items)?items:[];
  const summary=rows.reduce((total,item)=>{
    const unit=String(item?.qtyUnit||"PCS").trim().toUpperCase();
    const enteredQuantity=safeNonNegativeNumber(item?.quantity);
    const shortQuantity=safeNonNegativeNumber(item?.shortPcs);
    const cut=safeNonNegativeNumber(item?.cut);

    total.Qty+=enteredQuantity;
    total.Cut+=cut;

    const storedMetres=item?.MTR;
    const storedMetresNumber=Number(storedMetres);
    const hasStoredMetres=storedMetres!==null&&storedMetres!==undefined
      &&String(storedMetres).trim()!==""
      &&Number.isFinite(storedMetresNumber)
      &&storedMetresNumber>0;
    // MTR is calculated from quantity × cut. Older records can still contain
    // the default value 0, which must not hide a valid calculated measurement.
    const measuredMetres=hasStoredMetres?storedMetresNumber:enteredQuantity*cut;

    if(unit==="MTR"){
      total.MTR_Pieces+=enteredQuantity;
      total.MTR_Gross+=measuredMetres;
      total.MTR_Short+=Math.min(measuredMetres,shortQuantity);
      total.MTR_Billable+=Math.max(0,measuredMetres-shortQuantity);
    }else{
      const unitKey=unit==="PCS"||unit==="BOX"||unit==="UNT"?unit:"OTHER";
      total[unitKey+"_Billable_Qty"]+=Math.max(0,enteredQuantity-shortQuantity);
      total[unitKey+"_Short_Qty"]+=Math.min(enteredQuantity,shortQuantity);
      total.Other_Unit_MTR+=measuredMetres;
    }
    return total;
  },{...EMPTY_QUANTITY_SUMMARY});

  return Object.fromEntries(Object.entries(summary).map(([key,value])=>[key,roundQuantity(value)]));
}
