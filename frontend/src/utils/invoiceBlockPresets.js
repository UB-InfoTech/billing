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
  const left=horizontal==="left"
    ?inset
    :horizontal==="right"
      ?(width+inset>100?100-width:100-inset-width)
      :(100-width)/2;
  const top=vertical==="top"
    ?inset
    :vertical==="bottom"
      ?(height+inset>100?100-height:100-inset-height)
      :(100-height)/2;
  return {x:clamp(left,0,100-width),y:clamp(top,0,100-height)};
}

/**
 * Expand a text element vertically to reveal its measured overflow.
 * The font size is deliberately not included in the returned patch.
 */
function getInvoiceTextFitHeightPatch(block,{overflowPx,canvasHeight,breathingRoomPx=8}={}){
  if(!block)return null;
  const y=finite(block.y);
  const height=finite(block.h);
  const overflow=finite(overflowPx);
  const pageHeight=finite(canvasHeight);
  const breathingRoom=finite(breathingRoomPx);
  if([y,height,overflow,pageHeight,breathingRoom].some(value=>value===null)
    ||height<=0||height>100||pageHeight<=0||overflow<0||breathingRoom<0)return null;
  if(overflow<=1)return {h:height,changed:false,capped:false};
  const maxHeight=Math.max(height,100-y);
  const requested=height+(overflow+breathingRoom)/pageHeight*100;
  const nextHeight=clamp(requested,height,maxHeight);
  return {
    h:nextHeight,
    changed:nextHeight>height+0.01,
    capped:requested>maxHeight+0.01
  };
}

export {getInvoiceBlockPositionPresetPatch,getInvoiceTextFitHeightPatch};
