const safeNonNegativeNumber=value=>{
  if(value===null||value===undefined||String(value).trim()==="")return 0;
  const number=Number(value);
  return Number.isFinite(number)?Math.max(0,number):0;
};

export function getInvoiceItemMetres(item={}){
  const storedMetres=safeNonNegativeNumber(item?.MTR);
  if(storedMetres>0)return storedMetres;
  return safeNonNegativeNumber(item?.quantity)*safeNonNegativeNumber(item?.cut);
}
