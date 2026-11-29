const POSITION_PRESETS=new Set([
  "top-left","top-center","top-right",
  "middle-left","center","middle-right",
  "bottom-left","bottom-center","bottom-right"
]);

function finite(value){
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:null;
}

function clamp(value,min,max){
  return Math.min(max,Math.max(min,value));
}

/**
 * Places an element in a familiar page area without changing its dimensions.
 * The same 5% page inset used by the canvas guides is kept where possible.
 */
function getInvoiceBlockPositionPresetPatch(block,preset,margin=5){
  if(!block||!POSITION_PRESETS.has(preset))return null;
  const x=finite(block.x);
  const y=finite(block.y);
  const width=finite(block.w);
  const height=finite(block.h);
  if([x,y,width,height].some(value=>value===null)||width<=0||height<=0||width>100||height>100)return null;
  const parsedMargin=finite(margin);
  const inset=clamp(parsedMargin===null?5:parsedMargin,0,30);
  const horizontal=preset.endsWith("left")?"left":preset.endsWith("right")?"right":"center";
  const vertical=preset.startsWith("top-")?"top":preset.startsWith("bottom-")?"bottom":"middle";
  const left=horizontal==="left"?inset:horizontal==="right"?100-inset-width:(100-width)/2;
  const top=vertical==="top"?inset:vertical==="bottom"?100-inset-height:(100-height)/2;
  return {x:clamp(left,0,100-width),y:clamp(top,0,100-height)};
}

export {getInvoiceBlockPositionPresetPatch};
