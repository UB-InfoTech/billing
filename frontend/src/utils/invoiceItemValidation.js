import {getInvoiceItemMetres} from "./invoiceMeasurements.js";

const ALLOWED_UNITS=new Set(["PCS","MTR","BOX","UNT"]);

const numericValue=value=>{
  if(value===null||value===undefined||String(value).trim()==="")return null;
  const number=Number(value);
  return Number.isFinite(number)?number:null;
};

const NUMERIC_LINE_FIELDS=["quantity","cut","MTR","unitPrice","shortPcs","hsnCode"];
const TEXT_LINE_FIELDS=["productId","orderName","designNumber"];

const sameLegacyLineValue=(key,current,previous)=>{
  if(key==="qtyUnit")return String(current||"PCS").trim().toUpperCase()===String(previous||"PCS").trim().toUpperCase();
  if(NUMERIC_LINE_FIELDS.includes(key)){
    const currentNumber=current===null||current===undefined||String(current).trim()===""?0:Number(current);
    const previousNumber=previous===null||previous===undefined||String(previous).trim()===""?0:Number(previous);
    return Number.isFinite(currentNumber)&&Number.isFinite(previousNumber)&&currentNumber===previousNumber;
  }
  return String(current??"")===String(previous??"");
};

const isUnchangedExistingInvoiceLine=(item,existingById)=>{
  if(!item?._id)return false;
  const previous=existingById.get(String(item._id));
  if(!previous)return false;
  return [...TEXT_LINE_FIELDS,"qtyUnit",...NUMERIC_LINE_FIELDS]
    .every(key=>sameLegacyLineValue(key,item[key],previous[key]));
};

export function getInvoiceItemValidationIssue(items=[],products=[],existingItems=[]){
  if(!Array.isArray(items)||items.length===0){
    return {index:0,fieldKey:"orderName",message:"Add at least one product or service before saving this invoice."};
  }
  const productById=new Map((Array.isArray(products)?products:[])
    .filter(product=>product?._id!==undefined&&product?._id!==null)
    .map(product=>[String(product._id),product]));
  const existingById=new Map((Array.isArray(existingItems)?existingItems:[])
    .filter(item=>item?._id)
    .map(item=>[String(item._id),item]));

  for(let index=0;index<items.length;index+=1){
    const item=items[index]||{};
    if(isUnchangedExistingInvoiceLine(item,existingById))continue;
    const prefix="Item "+(index+1)+": ";
    if(!String(item.orderName||"").trim()){
      return {index,fieldKey:"orderName",message:prefix+"Enter a product or service name."};
    }
    const unit=String(item.qtyUnit||"PCS").trim().toUpperCase();
    if(!ALLOWED_UNITS.has(unit)){
      return {index,fieldKey:"qtyUnit",message:prefix+"Choose a valid billing unit."};
    }
    for(const [key,label] of [["quantity","Quantity"],["cut","Cut"],["MTR","Metres"]]){
      const raw=item[key];
      if(raw===null||raw===undefined||String(raw).trim()==="")continue;
      const numeric=numericValue(raw);
      if(numeric===null){
        return {index,fieldKey:key,message:prefix+"Enter a valid "+label.toLowerCase()+"."};
      }
      if(numeric<0){
        return {index,fieldKey:key,message:prefix+label+" cannot be negative."};
      }
    }
    const enteredQuantity=unit==="MTR"
      ?getInvoiceItemMetres(item)
      :numericValue(item.quantity);
    if(enteredQuantity===null||enteredQuantity<=0){
      return {index,fieldKey:unit==="MTR"?"MTR":"quantity",message:prefix+"Enter a quantity greater than zero."};
    }
    const rate=numericValue(item.unitPrice);
    if(rate===null||rate<0){
      return {index,fieldKey:"unitPrice",message:prefix+"Enter a valid rate. Use 0 for a free item."};
    }
    const shortQuantity=item.shortPcs===null||item.shortPcs===undefined||String(item.shortPcs).trim()===""
      ?0
      :numericValue(item.shortPcs);
    if(shortQuantity===null||shortQuantity<0){
      return {index,fieldKey:"shortPcs",message:prefix+"Short quantity cannot be negative or invalid."};
    }
    if(shortQuantity>enteredQuantity){
      return {index,fieldKey:"shortPcs",message:prefix+"Short quantity cannot be greater than the entered quantity."};
    }
    const product=item.productId?productById.get(String(item.productId)):null;
    const existingItem=existingById.get(String(item._id||""));
    const sameProductAndUnit=existingItem
      &&String(existingItem.productId||"")===String(item.productId||"")
      &&String(existingItem.qtyUnit||"PCS").toUpperCase()===unit;
    const financialFields=["quantity","cut","MTR","unitPrice","shortPcs"];
    const financialValuesUnchanged=sameProductAndUnit&&financialFields.every(key=>{
      const previous=Number(existingItem[key]??0);
      const current=Number(item[key]??0);
      return Number.isFinite(previous)&&Number.isFinite(current)&&previous===current;
    });
    if(product&&!financialValuesUnchanged){
      const stockUnit=String(product.stockUnit||"PCS").trim().toUpperCase();
      const hasTrackedStock=product.trackInventory===true;
      if(hasTrackedStock&&ALLOWED_UNITS.has(stockUnit)&&stockUnit!==unit){
        return {
          index,
          fieldKey:"qtyUnit",
          message:prefix+"This product is tracked in "+stockUnit+". Change the billing unit to "+stockUnit+"."
        };
      }
    }
  }
  return null;
}

const isEmptyRequiredValue=value=>value===null||value===undefined
  ||(typeof value==="string"&&!value.trim())
  ||(Array.isArray(value)&&value.length===0);

export function isUnchangedExistingRequiredValue(currentValue,previousValue,hasExistingRecord=false){
  return Boolean(hasExistingRecord)
    &&isEmptyRequiredValue(currentValue)
    &&isEmptyRequiredValue(previousValue);
}


export function getInvoiceItemLiveIssue(item={},products=[],existingItems=[]){
  const hasExistingItem=Boolean(item?._id);
  const hasVisibleInput=[item?.orderName,item?.productId,item?.designNumber]
    .some(value=>value!==null&&value!==undefined&&String(value).trim()!=="");
  const hasNumericInput=["quantity","cut","MTR","unitPrice","shortPcs"]
    .some(key=>{
      const value=item?.[key];
      if(value===null||value===undefined||String(value).trim()==="")return false;
      const number=Number(value);
      return !Number.isFinite(number)||number!==0;
    });
  if(!hasExistingItem&&!hasVisibleInput&&!hasNumericInput)return null;
  return getInvoiceItemValidationIssue([item],products,existingItems);
}
