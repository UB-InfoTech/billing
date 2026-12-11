const ALLOWED_UNITS=new Set(["PCS","MTR","BOX","UNT"]);

function numberValue(value){
  if(value===null||value===undefined||String(value).trim()==="")return null;
  const number=Number(value);
  return Number.isFinite(number)?number:null;
}

const NUMERIC_LINE_FIELDS=["quantity","cut","MTR","unitPrice","shortPcs","hsnCode"];
const TEXT_LINE_FIELDS=["productId","orderName","designNumber"];

function sameLegacyLineValue(key,current,previous){
  if(key==="qtyUnit")return String(current||"PCS").trim().toUpperCase()===String(previous||"PCS").trim().toUpperCase();
  if(NUMERIC_LINE_FIELDS.includes(key)){
    const currentNumber=current===null||current===undefined||String(current).trim()===""?0:Number(current);
    const previousNumber=previous===null||previous===undefined||String(previous).trim()===""?0:Number(previous);
    return Number.isFinite(currentNumber)&&Number.isFinite(previousNumber)&&currentNumber===previousNumber;
  }
  return String(current??"")===String(previous??"");
}

function isUnchangedExistingInvoiceLine(item,existingById){
  if(!item?._id)return false;
  const previous=existingById.get(String(item._id));
  if(!previous)return false;
  return [...TEXT_LINE_FIELDS,"qtyUnit",...NUMERIC_LINE_FIELDS]
    .every(key=>sameLegacyLineValue(key,item[key],previous[key]));
}

function getInvoiceItemValidationError(items=[],existingItems=[]){
  if(!Array.isArray(items)||items.length===0){
    return "Add at least one product or service before saving the invoice.";
  }

  const existingById=new Map((Array.isArray(existingItems)?existingItems:[])
    .filter(item=>item?._id)
    .map(item=>[String(item._id),item]));

  for(let index=0;index<items.length;index+=1){
    const item=items[index]||{};
    if(isUnchangedExistingInvoiceLine(item,existingById))continue;
    const prefix="Item "+(index+1)+": ";
    if(!String(item.orderName||"").trim()){
      return prefix+"Enter a product or service name.";
    }

    const unit=String(item.qtyUnit||"PCS").trim().toUpperCase();
    if(!ALLOWED_UNITS.has(unit)){
      return prefix+"Choose a valid billing unit.";
    }

    for(const [key,label] of [["quantity","Quantity"],["cut","Cut"],["MTR","Metres"]]){
      const raw=item[key];
      if(raw===null||raw===undefined||String(raw).trim()==="")continue;
      const numeric=numberValue(raw);
      if(numeric===null)return prefix+"Enter a valid "+label.toLowerCase()+".";
      if(numeric<0)return prefix+label+" cannot be negative.";
    }

    const enteredQuantity=numberValue(unit==="MTR"?item.MTR:item.quantity);
    if(enteredQuantity===null||enteredQuantity<=0){
      return prefix+"Enter a quantity greater than zero.";
    }

    const rate=numberValue(item.unitPrice);
    if(rate===null||rate<0){
      return prefix+"Enter a valid rate. Use 0 for a free item.";
    }

    const shortQuantity=item.shortPcs===null||item.shortPcs===undefined||String(item.shortPcs).trim()===""
      ?0
      :numberValue(item.shortPcs);
    if(shortQuantity===null||shortQuantity<0){
      return prefix+"Short quantity cannot be negative or invalid.";
    }
    if(shortQuantity>enteredQuantity){
      return prefix+"Short quantity cannot be greater than the entered quantity.";
    }
  }

  return "";
}

function assertValidInvoiceItemRows(items,existingItems=[]){
  const message=getInvoiceItemValidationError(items,existingItems);
  if(!message)return;
  const error=new Error(message);
  error.status=400;
  throw error;
}

module.exports={
  getInvoiceItemValidationError,
  assertValidInvoiceItemRows
};
