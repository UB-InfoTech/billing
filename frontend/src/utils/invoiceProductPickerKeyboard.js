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

export function getInvoiceProductPickerMenuPlacement({
  top=0,
  bottom=0,
  viewportHeight=0,
  minimumMenuHeight=350
}={}){
  const safeTop=Number.isFinite(Number(top))?Math.max(0,Number(top)):0;
  const safeBottom=Number.isFinite(Number(bottom))?Math.max(0,Number(bottom)):0;
  const viewport=Number.isFinite(Number(viewportHeight))?Math.max(0,Number(viewportHeight)):0;
  if(!viewport)return "down";
  const spaceAbove=safeTop;
  const spaceBelow=Math.max(0,viewport-safeBottom);
  const requiredSpace=Math.min(Math.max(120,Number(minimumMenuHeight)||220),viewport*0.48);
  return spaceBelow<requiredSpace&&spaceAbove>spaceBelow?"up":"down";
}
