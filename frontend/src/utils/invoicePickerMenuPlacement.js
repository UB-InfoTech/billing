export function getInvoicePickerMenuPlacement({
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
