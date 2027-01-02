const productName=product=>String(product?.productName||"Unnamed product").trim();

export function getInvoiceProductPickerOptions({
  records=[],
  results=null,
  query="",
  selected=null,
  valueField="_id",
  limit=10
}={}){
  const needle=String(query??"").trim().toLocaleLowerCase();
  const source=needle.length>=2?(Array.isArray(results)?results:[])
    :(needle.length===0?(Array.isArray(records)?records:[]):[]);
  const byId=new Map();
  source.forEach(record=>{
    const key=String(record?.[valueField]??"");
    if(key)byId.set(key,record);
  });

  const selectedId=selected?String(selected?.[valueField]??""):"";
  if(needle.length===0&&selectedId&&!byId.has(selectedId)){
    byId.set(selectedId,selected);
  }

  return [...byId.values()]
    .sort((first,second)=>{
      if(needle.length===0&&selectedId){
        const firstSelected=String(first?.[valueField]??"")===selectedId;
        const secondSelected=String(second?.[valueField]??"")===selectedId;
        if(firstSelected!==secondSelected)return firstSelected?-1:1;
      }
      return productName(first).localeCompare(productName(second),undefined,{sensitivity:"base"});
    })
    .slice(0,Math.max(0,Number(limit)||0));
}
