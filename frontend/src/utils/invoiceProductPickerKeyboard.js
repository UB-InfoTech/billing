export function getInvoiceProductPickerKeyboardAction({key,open=false,activeIndex=-1,optionCount=0}={}){
  const count=Math.max(0,Number(optionCount)||0);
  const current=Number.isInteger(activeIndex)?activeIndex:-1;
  if(key==="Escape"&&open)return {type:"close"};
  if(key==="ArrowDown"){
    if(!open)return {type:"open",activeIndex:count?0:-1};
    return {type:"move",activeIndex:count?Math.min(count-1,current+1):-1};
  }
  if(key==="ArrowUp"){
    if(!open)return {type:"open",activeIndex:count?count-1:-1};
    return {type:"move",activeIndex:count?(current<=0?count-1:current-1):-1};
  }
  if(key==="Enter"&&open&&current>=0&&current<count)return {type:"select",index:current};
  return null;
}

export {getInvoicePickerMenuPlacement as getInvoiceProductPickerMenuPlacement} from "./invoicePickerMenuPlacement.js";
