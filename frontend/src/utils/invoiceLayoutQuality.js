const numberOr=(value,fallback=0)=>Number.isFinite(Number(value))?Number(value):fallback;
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const labelFor=block=>block?.label||block?.type||"Element";

function normalizeVisibleColumns(columns){
 const source=Array.isArray(columns)?columns:[];
 const visible=source.filter(column=>column&&column.visible!==false);
 // A 3% minimum is part of this repair strategy. If there are too many
 // columns to honour that minimum, leave the design untouched for manual review.
 if(!visible.length||visible.length*3>100)return source;
 const distributable=100-3*visible.length;
 const extraTotal=visible.reduce((sum,column)=>sum+Math.max(0,numberOr(column.width,3)-3),0);
 const normalized=visible.map(column=>({
  ...column,
  width:3+(extraTotal?Math.max(0,numberOr(column.width,3)-3)/extraTotal*distributable:distributable/visible.length)
 }));
 let index=0;
 return source.map(column=>!column||column.visible===false?column:normalized[index++]);
}

export function analyzeInvoiceLayout(blocks=[],defaultColumns=[]){
 const visible=(Array.isArray(blocks)?blocks:[]).filter(block=>block&&block.visible!==false);
 const issues=[];
 visible.forEach(block=>{
  const label=labelFor(block);
  const x=Number(block.x),y=Number(block.y),w=Number(block.w),h=Number(block.h);
  if(![x,y,w,h].every(Number.isFinite)||w<=0||h<=0){
   issues.push({severity:"error",title:"Element has invalid dimensions",detail:label+" has missing or invalid position or size values.",fixable:true,blockId:block.id});
  }else if(x<0||y<0||x+w>100||y+h>100){
   issues.push({severity:"error",title:"Element outside page",detail:label+" extends beyond the printable page.",fixable:true,blockId:block.id});
  }
  const isDecorative=["shape","divider"].includes(block.type);
  const isCompactText=["text","field"].includes(block.type);
  const minimumHeight=isCompactText?1.2:2;
  if(!isDecorative&&Number.isFinite(w)&&Number.isFinite(h)&&(w<3||h<minimumHeight)){
   issues.push({severity:"warning",title:"Element may be too small",detail:label+" may be hard to read when printed.",fixable:true,blockId:block.id});
  }
  if(block.type==="items_table"){
   const source=Array.isArray(block.columns)?block.columns:(Array.isArray(defaultColumns)?defaultColumns:[]);
   const columns=(Array.isArray(source)?source:[]).filter(column=>column&&column.visible!==false);
   const invalidWidthColumns=columns.filter(column=>{
    const width=Number(column.width);
    return !Number.isFinite(width)||width<=0;
   });
   const sum=columns.reduce((total,column)=>total+Math.max(0,numberOr(column.width,0)),0);
   if(invalidWidthColumns.length){
    const names=invalidWidthColumns.map(column=>column.label||column.key||"Unnamed column");
    issues.push({
     severity:"warning",
     title:"Visible item columns have invalid widths",
     detail:names.join(", ")+ (names.length===1?" has":" have")+" a zero or invalid width. This can hide item information in print. Repair the visible column widths before printing.",
     fixable:true,
     blockId:block.id,
     columnKeys:invalidWidthColumns.map(column=>column.key).filter(Boolean)
    });
   }else if(columns.length&&Math.abs(sum-100)>1){
    issues.push({severity:"warning",title:sum>100?"Item table columns exceed 100%":"Item table columns leave unused width",detail:sum>100?"Visible column widths total "+sum.toFixed(1)+"%. They may overflow the table.":"Visible column widths total "+sum.toFixed(1)+"%. The table may not use its full width.",fixable:true,blockId:block.id});
   }
  }
 });
 for(let i=0;i<visible.length;i++)for(let j=i+1;j<visible.length;j++){
  const a=visible[i],b=visible[j];
  if(["shape","divider"].includes(a.type)||["shape","divider"].includes(b.type))continue;
  const ax=numberOr(a.x),ay=numberOr(a.y),aw=numberOr(a.w),ah=numberOr(a.h);
  const bx=numberOr(b.x),by=numberOr(b.y),bw=numberOr(b.w),bh=numberOr(b.h);
  if(![ax,ay,aw,ah,bx,by,bw,bh].every(Number.isFinite))continue;
  const ox=Math.min(ax+aw,bx+bw)-Math.max(ax,bx),oy=Math.min(ay+ah,by+bh)-Math.max(ay,by);
  if(ox>1&&oy>1&&ox*oy>Math.min(aw*ah,bw*bh)*.18){
   issues.push({severity:"warning",title:"Possible element overlap",detail:labelFor(a)+" overlaps "+labelFor(b)+". Confirm in print preview.",fixable:false,blockId:a.id,overlappingBlockId:b.id});
  }
 }
 return issues;
}


export function reduceInvoiceBlockFontSize(blocks=[],blockId,step=1){
 const reduction=clamp(numberOr(step,1),0.25,4);
 let changed=false;
 const next=(Array.isArray(blocks)?blocks:[]).map(block=>{
  if(!block||block.id!==blockId)return block;
  const current=clamp(numberOr(block.fontSize,10),6,48);
  const nextSize=Math.max(6,Math.round((current-reduction)*10)/10);
  if(nextSize>=current)return block;
  changed=true;
  return {...block,fontSize:nextSize};
 });
 return {blocks:next,changed};
}

export function applySafeInvoiceLayoutFixes(blocks=[],defaultColumns=[]){
 let changed=false;
 const next=(Array.isArray(blocks)?blocks:[]).map(block=>{
  if(!block||block.visible===false)return block;
  const b={...block};
  const isDecorative=["shape","divider"].includes(b.type);
  const isCompactText=["text","field"].includes(b.type);
  const minWidth=isDecorative?0.1:3;
  const minHeight=isDecorative?0.1:isCompactText?1.2:2;
  const width=clamp(numberOr(b.w,minWidth),minWidth,100);
  const height=clamp(numberOr(b.h,minHeight),minHeight,100);
  const x=clamp(numberOr(b.x,0),0,100-width),y=clamp(numberOr(b.y,0),0,100-height);
  if(width!==b.w||height!==b.h||x!==b.x||y!==b.y){Object.assign(b,{x,y,w:width,h:height});changed=true;}
  if(b.type==="items_table"){
   const source=Array.isArray(b.columns)?b.columns:(Array.isArray(defaultColumns)?defaultColumns:[]);
   const visible=(Array.isArray(source)?source:[]).filter(column=>column&&column.visible!==false);
   const hasInvalidWidth=visible.some(column=>{
    const value=Number(column.width);
    return !Number.isFinite(value)||value<=0;
   });
   const total=visible.reduce((sum,column)=>sum+Math.max(0,numberOr(column.width,3)),0);
   if(visible.length&&(hasInvalidWidth||Math.abs(total-100)>1)){
    const normalized=normalizeVisibleColumns(source);
    const nextVisible=normalized.filter(column=>column&&column.visible!==false);
    const nextTotal=nextVisible.reduce((sum,column)=>sum+Number(column.width),0);
    const isSafe=nextVisible.length===visible.length&&
     nextVisible.every(column=>Number.isFinite(Number(column.width))&&Number(column.width)>0)&&
     Math.abs(nextTotal-100)<=0.01;
    if(isSafe){
     b.columns=normalized;
     changed=true;
    }
   }
  }
  return b;
 });
 return {blocks:next,changed};
}


function hasLayoutCollision(candidate, blocks, excludedId) {
 const left=Number(candidate.x),top=Number(candidate.y),right=left+Number(candidate.w),bottom=top+Number(candidate.h);
 return (Array.isArray(blocks)?blocks:[]).some(other=>{
  if(!other||other.id===excludedId||other.visible===false||["shape","divider"].includes(other.type))return false;
  const x=Number(other.x),y=Number(other.y),w=Number(other.w),h=Number(other.h);
  if(![x,y,w,h].every(Number.isFinite)||w<=0||h<=0)return false;
  return Math.min(right,x+w)-Math.max(left,x)>0.5&&Math.min(bottom,y+h)-Math.max(top,y)>0.5;
 });
}

/**
 * Move a closing element down only as far as needed to clear every element in
 * its path. Keep its horizontal position and size unchanged, and never leave
 * the page. The preview remains advisory; apply-time validation repeats the
 * collision check against the current design.
 */
function findClearVerticalLayoutPosition(block,blocks,minimumY,gap=0.6){
 const x=Number(block?.x),width=Number(block?.w),height=Number(block?.h),currentY=Number(block?.y);
 let nextY=Number(minimumY);
 if(![x,width,height,currentY,nextY].every(Number.isFinite)||width<=0||height<=0||
  x<0||x+width>100||height>100)return null;
 nextY=Math.max(currentY+0.01,nextY);
 const source=Array.isArray(blocks)?blocks:[];
 for(let attempt=0;attempt<=source.length;attempt++){
  if(nextY+height>100+0.001)return null;
  const blockers=source.filter(other=>{
   if(!other||other.id===block.id||other.visible===false||isLayoutDecoration(other))return false;
   const otherX=Number(other.x),otherY=Number(other.y),otherW=Number(other.w),otherH=Number(other.h);
   if(![otherX,otherY,otherW,otherH].every(Number.isFinite)||otherW<=0||otherH<=0)return false;
   const overlapWidth=Math.min(x+width,otherX+otherW)-Math.max(x,otherX);
   const overlapHeight=Math.min(nextY+height,otherY+otherH)-Math.max(nextY,otherY);
   return overlapWidth>0.5&&overlapHeight>0.5;
  });
  if(!blockers.length)return Number(nextY.toFixed(2));
  const lowestBlockerBottom=Math.max(...blockers.map(other=>Number(other.y)+Number(other.h)));
  const advancedY=Number((lowestBlockerBottom+gap).toFixed(2));
  if(!Number.isFinite(advancedY)||advancedY<=nextY+0.001)return null;
  nextY=advancedY;
 }
 return null;
}

function sameNumber(a,b) {
 return Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a)-Number(b))<0.001;
}

function sameColumnWidth(a,b) {
 const first=Number(a),second=Number(b);
 if(Number.isFinite(first)&&Number.isFinite(second))return Math.abs(first-second)<0.001;
 return Object.is(a,b);
}

const isLayoutDecoration=block=>["shape","divider"].includes(block?.type);

function getLayoutOverlap(a,b){
 if(!a||!b||isLayoutDecoration(a)||isLayoutDecoration(b))return null;
 const ax=Number(a.x),ay=Number(a.y),aw=Number(a.w),ah=Number(a.h);
 const bx=Number(b.x),by=Number(b.y),bw=Number(b.w),bh=Number(b.h);
 if(![ax,ay,aw,ah,bx,by,bw,bh].every(Number.isFinite)||aw<=0||ah<=0||bw<=0||bh<=0)return null;
 const width=Math.min(ax+aw,bx+bw)-Math.max(ax,bx);
 const height=Math.min(ay+ah,by+bh)-Math.max(ay,by);
 if(width<=1||height<=1||width*height<=Math.min(aw*ah,bw*bh)*0.18)return null;
 return {width,height,area:width*height};
}

function overlapMovePriority(block){
 const priorities={items_table:100,totals:90,blank_table:75,field:40,text:35,image:25,logo:25};
 return priorities[block?.type]??45;
}

function chooseOverlapMoveTarget(first,second){
 const eligible=block=>block&&block.visible!==false&&block.locked!==true&&!block.groupId&&
  !isLayoutDecoration(block)&&block.type!=="items_table"&&
  [block.x,block.y,block.w,block.h].every(value=>Number.isFinite(Number(value)))&&
  Number(block.w)>0&&Number(block.h)>0&&Number(block.w)<=100&&Number(block.h)<=100;
 const canMoveFirst=eligible(first),canMoveSecond=eligible(second);
 if(!canMoveFirst&&!canMoveSecond)return null;
 if(!canMoveFirst)return second;
 if(!canMoveSecond)return first;
 return overlapMovePriority(first)<overlapMovePriority(second)?first:second;
}

/**
 * Find the closest free page position for one element. Candidate positions are
 * based on neighbouring element edges; the element's dimensions never change.
 */
function findClearLayoutPosition(block,blocks,gap=0.8,{minimumY=0}={}){
 const x=Number(block?.x),y=Number(block?.y),width=Number(block?.w),height=Number(block?.h);
 if(![x,y,width,height].every(Number.isFinite)||width<=0||height<=0||width>100||height>100)return null;
 const others=(Array.isArray(blocks)?blocks:[]).filter(other=>
  other&&other.id!==block.id&&other.visible!==false&&!isLayoutDecoration(other)&&
  [other.x,other.y,other.w,other.h].every(value=>Number.isFinite(Number(value)))&&
  Number(other.w)>0&&Number(other.h)>0
 );
 const maxY=100-height;
 const minY=Number(minimumY);
 if(!Number.isFinite(minY)||minY<0||minY>maxY)return null;
 const boundY=value=>clamp(value,minY,maxY);
 const xValues=new Set([clamp(x,0,100-width),0,100-width]);
 const yValues=new Set([boundY(y),minY,maxY]);
 others.forEach(other=>{
  xValues.add(clamp(Number(other.x)-width-gap,0,100-width));
  xValues.add(clamp(Number(other.x)+Number(other.w)+gap,0,100-width));
  yValues.add(boundY(Number(other.y)-height-gap));
  yValues.add(boundY(Number(other.y)+Number(other.h)+gap));
 });
 const closest=(values,origin)=>Array.from(values)
  .filter(Number.isFinite)
  .sort((a,b)=>Math.abs(a-origin)-Math.abs(b-origin))
  .slice(0,18);
 const xs=closest(xValues,x),ys=closest(yValues,y),candidates=[];
 ys.forEach(nextY=>xs.forEach(nextX=>{
  if(Math.abs(nextX-x)<0.001&&Math.abs(nextY-y)<0.001)return;
  candidates.push({x:Number(nextX.toFixed(2)),y:Number(nextY.toFixed(2)),distance:Math.abs(nextX-x)+Math.abs(nextY-y)});
 }));
 candidates.sort((a,b)=>a.distance-b.distance);
 for(const candidate of candidates.slice(0,180)){
  if(!hasLayoutCollision({...block,x:candidate.x,y:candidate.y},blocks,block.id))return {x:candidate.x,y:candidate.y};
 }
 return null;
}

function normalizeColumnsForSuggestion(columns) {
 const visibleIndexes=columns.map((column,index)=>column&&column.visible!==false?index:-1).filter(index=>index>=0);
 const total=visibleIndexes.reduce((sum,index)=>sum+Number(columns[index].width),0);
 if(!visibleIndexes.length||!Number.isFinite(total)||total<=0)return null;
 const result=columns.slice().map(column=>column);
 let allocated=0;
 visibleIndexes.forEach((index,position)=>{
  const column=columns[index];
  const width=position===visibleIndexes.length-1?100-allocated:Number((Number(column.width)/total*100).toFixed(4));
  if(position!==visibleIndexes.length-1)allocated+=width;
  result[index]={...column,width};
 });
 return result;
}

/**
 * Produce only reversible, non-financial layout suggestions.
 * Position changes are offered only if the corrected rectangle stays on-page
 * and does not collide with another visible content element.
 */
export function buildInvoiceLayoutOptimizationSuggestions(blocks=[],defaultColumns=[],textWarnings=[]) {
 const source=Array.isArray(blocks)?blocks:[];
 const planned=source.slice();
 const suggestions=[];

 source.forEach((block,index)=>{
  if(!block||block.visible===false||!block.id)return;
  const x=Number(block.x),y=Number(block.y),w=Number(block.w),h=Number(block.h);
  if([x,y,w,h].every(Number.isFinite)&&w>0&&h>0&&w<=100&&h<=100){
   const nextX=clamp(x,0,100-w),nextY=clamp(y,0,100-h);
   if(!sameNumber(x,nextX)||!sameNumber(y,nextY)){
    const candidate={...block,x:nextX,y:nextY};
    if(!hasLayoutCollision(candidate,planned,block.id)){
     suggestions.push({
      id:"position-"+block.id,
      action:"move-inside-page",
      blockId:block.id,
      title:"Bring "+labelFor(block)+" inside the page",
      detail:"Adjust its position without changing its size. The suggested position does not overlap another visible content element.",
      expected:{x:block.x,y:block.y,w:block.w,h:block.h},
      next:{x:nextX,y:nextY}
     });
     planned[index]=candidate;
    }
   }
  }

  if(block.type==="items_table"){
   const columns=Array.isArray(block.columns)?block.columns:(Array.isArray(defaultColumns)?defaultColumns:[]);
   const visible=columns.filter(column=>column&&column.visible!==false);
   const hasInvalidWidths=visible.some(column=>{
    const width=Number(column.width);
    return !Number.isFinite(width)||width<=0;
   });
   const widthsAreValid=visible.length>0&&!hasInvalidWidths;
   const total=widthsAreValid?visible.reduce((sum,column)=>sum+Number(column.width),0):0;
   const needsNormalization=visible.length>0&&(
    hasInvalidWidths||(widthsAreValid&&total>0&&Math.abs(total-100)>1)
   );
   if(needsNormalization){
    const nextColumns=hasInvalidWidths
     ?normalizeVisibleColumns(columns)
     :normalizeColumnsForSuggestion(columns);
    const nextVisible=Array.isArray(nextColumns)?nextColumns.filter(column=>column&&column.visible!==false):[];
    const nextTotal=nextVisible.reduce((sum,column)=>sum+Number(column.width),0);
    const nextIsSafe=nextVisible.length===visible.length&&
     nextVisible.every(column=>Number.isFinite(Number(column.width))&&Number(column.width)>0)&&
     Math.abs(nextTotal-100)<=0.01;
    if(nextIsSafe){
     suggestions.push({
      id:"columns-"+block.id,
      action:"normalize-item-columns",
      blockId:block.id,
      title:hasInvalidWidths?"Repair invalid item-column widths":"Fit visible item columns to the table width",
      detail:hasInvalidWidths
       ?"Give every visible item column a positive width and redistribute the remaining space to fill the table. Hidden columns and column order stay unchanged."
       :"Redistribute the visible column widths proportionally to total 100%. Hidden columns and column order stay unchanged.",
      expectedColumns:columns.map(column=>column?{...column}:column),
      nextColumns
     });
    }
   }
  }
 });

 // Offer one safe repositioning per affected element. Structural tables and
 // locked/saved groups stay anchored; move a block only when a clear page
 // position exists without resizing it.
 for(let i=0;i<planned.length;i++){
  const first=planned[i];
  if(!first||first.visible===false||!first.id)continue;
  for(let j=i+1;j<planned.length;j++){
   const second=planned[j];
   if(!second||second.visible===false||!second.id||!getLayoutOverlap(first,second))continue;
   const mover=chooseOverlapMoveTarget(first,second);
   if(!mover||suggestions.some(item=>item.action==="move-clear-of-overlap"&&item.blockId===mover.id))continue;
   const anchor=mover.id===first.id?second:first;
   const totalsMustFollowItems=mover.type==="totals"&&anchor.type==="items_table";
   const minimumY=totalsMustFollowItems?Number(anchor.y)+Number(anchor.h)+0.8:0;
   const position=findClearLayoutPosition(mover,planned,0.8,{minimumY});
   if(!position)continue;
   suggestions.push({
    id:"overlap-clear-"+mover.id,
    action:"move-clear-of-overlap",
    blockId:mover.id,
    overlappingBlockId:anchor.id,
    title:"Give "+labelFor(mover)+" clear space",
    detail:"Move this element to the nearest clear position, keeping its size and the main invoice layout unchanged.",
    expected:{x:mover.x,y:mover.y,w:mover.w,h:mover.h},
    expectedAnchor:{x:anchor.x,y:anchor.y,w:anchor.w,h:anchor.h},
    next:position
   });
   const plannedIndex=planned.findIndex(item=>item?.id===mover.id);
   if(plannedIndex>=0)planned[plannedIndex]={...planned[plannedIndex],x:position.x,y:position.y};
  }
 }

 (Array.isArray(textWarnings)?textWarnings:[]).forEach(issue=>{
  if(issue?.fixAction!=="fit-text"||!issue.blockId)return;
  const block=source.find(item=>item?.id===issue.blockId);
  const current=Number(block?.fontSize||10),suggested=Number(issue.suggestedFontSize);
  if(!block||block.visible===false||!["field","text"].includes(block.type)||
    !Number.isFinite(current)||!Number.isFinite(suggested)||suggested<6||suggested>=current)return;
  suggestions.push({
   id:"font-"+block.id,
   action:"fit-text",
   blockId:block.id,
   title:"Fit text in "+labelFor(block),
   detail:"Reduce its font size to "+suggested+" px, the estimated size that fits the current box. Recheck the actual print preview.",
   expectedFontSize:block.fontSize??10,
   nextFontSize:suggested
  });
 });

 return suggestions;
}

/**
 * Build a reversible width preview for a single measured item-column wrapping issue.
 * The suggestion is deliberately limited to tables whose visible widths already
 * total 100%, so it never silently normalizes unrelated column settings.
 */
export function buildInvoiceColumnOptimizationPreview(block,issue,defaultColumns=[]) {
 if(!block||block.type!=="items_table"||!block.id||
   !issue?.columnKey||!Number.isFinite(Number(issue.actualLines))||
   !Number.isFinite(Number(issue.estimatedLines))||
   Number(issue.actualLines)<=Number(issue.estimatedLines)||Number(issue.estimatedLines)<1){
  return null;
 }
 const source=Array.isArray(block.columns)&&block.columns.length?block.columns:(Array.isArray(defaultColumns)?defaultColumns:[]);
 const visibleIndexes=source.map((column,index)=>column&&column.visible!==false?index:-1).filter(index=>index>=0);
 const targetIndex=source.findIndex(column=>column?.key===issue.columnKey);
 if(targetIndex<0||source[targetIndex]?.visible===false||visibleIndexes.length<2)return null;
 const widths=visibleIndexes.map(index=>Number(source[index]?.width));
 if(!widths.every(width=>Number.isFinite(width)&&width>=3))return null;
 const visibleTotal=widths.reduce((sum,width)=>sum+width,0);
 if(Math.abs(visibleTotal-100)>1)return null;

 const currentWidth=Number(source[targetIndex].width);
 const lineRatio=Number(issue.actualLines)/Number(issue.estimatedLines);
 const desiredWidth=Math.min(70,Math.max(currentWidth+1,currentWidth*lineRatio));
 const donorIndexes=visibleIndexes.filter(index=>index!==targetIndex&&Number(source[index].width)>3.001);
 const totalDonorSlack=donorIndexes.reduce((sum,index)=>sum+Number(source[index].width)-3,0);
 const availableIncrease=Math.min(desiredWidth-currentWidth,totalDonorSlack);
 if(!Number.isFinite(availableIncrease)||availableIncrease<1)return null;

 const nextColumns=source.map(column=>column?{...column}:column);
 let remaining=Number(availableIncrease.toFixed(2));
 let allocated=0;
 donorIndexes.forEach((index,position)=>{
  const slack=Number(source[index].width)-3;
  const reduction=position===donorIndexes.length-1
    ?remaining
    :Math.min(slack,Number((availableIncrease*slack/totalDonorSlack).toFixed(2)));
  const nextWidth=Math.max(3,Number((Number(source[index].width)-reduction).toFixed(2)));
  const actualReduction=Number((Number(source[index].width)-nextWidth).toFixed(2));
  nextColumns[index]={...source[index],width:nextWidth};
  allocated=Number((allocated+actualReduction).toFixed(2));
  remaining=Number((availableIncrease-allocated).toFixed(2));
 });
 const targetNextWidth=Number((currentWidth+allocated).toFixed(2));
 if(targetNextWidth<=currentWidth||targetNextWidth>70)return null;
 nextColumns[targetIndex]={...source[targetIndex],width:targetNextWidth};

 const visibleWidthAfter=visibleIndexes.reduce((sum,index)=>sum+Number(nextColumns[index].width),0);
 const correction=Number((100-visibleWidthAfter).toFixed(2));
 if(Math.abs(correction)>0.001){
  const lastDonor=donorIndexes[donorIndexes.length-1];
  if(lastDonor===undefined||Number(nextColumns[lastDonor].width)+correction<3)return null;
  nextColumns[lastDonor]={...nextColumns[lastDonor],width:Number((Number(nextColumns[lastDonor].width)+correction).toFixed(2))};
 }
 const finalTotal=visibleIndexes.reduce((sum,index)=>sum+Number(nextColumns[index].width),0);
 if(Math.abs(finalTotal-100)>0.01||visibleIndexes.some(index=>Number(nextColumns[index].width)<3))return null;

 const changedColumns=visibleIndexes
  .filter(index=>!sameNumber(source[index].width,nextColumns[index].width))
  .map(index=>({
   key:String(source[index].key||""),
   label:String(source[index].label||source[index].key||"Item detail"),
   beforeWidth:Number(source[index].width),
   afterWidth:Number(nextColumns[index].width),
   change:Number((Number(nextColumns[index].width)-Number(source[index].width)).toFixed(2))
  }));
 if(!changedColumns.some(column=>column.key===issue.columnKey&&column.change>0))return null;

 const suggestion={
  id:"optimize-column-"+block.id+"-"+issue.columnKey,
  action:"optimize-item-column",
  blockId:block.id,
  targetColumnKey:issue.columnKey,
  title:"Give "+(source[targetIndex].label||issue.columnLabel||"this column")+" more room",
  detail:"Increase this column from "+currentWidth.toFixed(1)+"% to "+targetNextWidth.toFixed(1)+"%, sharing the width reduction across other visible columns. Hidden columns and column order stay unchanged.",
  expectedColumns:source.map(column=>column?{...column}:column),
  nextColumns
 };
 return {
  suggestion,
  targetColumnKey:issue.columnKey,
  targetColumnLabel:String(source[targetIndex].label||issue.columnLabel||"Item detail"),
  beforeColumns:source.map(column=>column?{...column}:column),
  afterColumns:nextColumns.map(column=>column?{...column}:column),
  changedColumns,
  currentTargetWidth:currentWidth,
  suggestedTargetWidth:targetNextWidth,
  visibleTotalBefore:Number(visibleTotal.toFixed(2)),
  visibleTotalAfter:Number(finalTotal.toFixed(2))
 };
}

/**
 * Build a cautious column-width preview for a custom blank table by adapting
 * its stable column IDs to the shared percentage allocator. This is advisory
 * only; the apply step validates that the original columns have not changed.
 */
export function buildInvoiceBlankTableColumnOptimizationPreview(block,issue){
 if(!block||block.type!=="blank_table"||!block.id||
   !Array.isArray(block.tableColumns)||block.tableColumns.length<2||
   !Number.isInteger(Number(issue?.columnIndex))||
   !Number.isFinite(Number(issue?.actualLines))||
   !Number.isFinite(Number(issue?.estimatedLines))||
   Number(issue.actualLines)<=Number(issue.estimatedLines)||Number(issue.estimatedLines)<1){
  return null;
 }
 const source=block.tableColumns;
 const columnIds=source.map(column=>String(column?.id||"").trim());
 if(columnIds.some(id=>!id)||new Set(columnIds).size!==columnIds.length)return null;
 const targetIndex=Number(issue.columnIndex);
 if(targetIndex<0||targetIndex>=source.length)return null;
 const pseudoColumns=source.map((column,index)=>({
  ...column,
  key:columnIds[index],
  label:String(column?.label||("Column "+(index+1))),
  width:Number(column?.width),
  visible:true
 }));
 if(pseudoColumns.some(column=>!Number.isFinite(column.width)))return null;
 const target=pseudoColumns[targetIndex];
 const preview=buildInvoiceColumnOptimizationPreview(
  {...block,type:"items_table",columns:pseudoColumns},
  {...issue,columnKey:target.key,columnLabel:target.label}
 );
 if(!preview)return null;
 const beforeColumns=source.map(column=>column?{...column}:column);
 const afterColumns=source.map((column,index)=>column?{
  ...column,
  width:Number(preview.afterColumns[index].width)
 }:column);
 const changedColumns=preview.changedColumns.map(column=>{
  const index=pseudoColumns.findIndex(item=>item.key===column.key);
  const original=source[index]||{};
  return {
   ...column,
   key:String(original.id||("blank-column-"+(index+1))),
   label:String(original.label||("Column "+(index+1)))
  };
 });
 const suggestion={
  ...preview.suggestion,
  id:"optimize-blank-table-column-"+block.id+"-"+target.key,
  action:"optimize-blank-table-column",
  expectedColumns:beforeColumns,
  nextColumns:afterColumns,
  targetColumnIndex:targetIndex
 };
 return {
  ...preview,
  suggestion,
  targetColumnKey:target.key,
  targetColumnLabel:String(source[targetIndex]?.label||target.label),
  beforeColumns,
  afterColumns,
  changedColumns
 };
}

/**
 * Build coordinated recommendations from the actual rendered print audit.
 * At most one text/column strategy is chosen per item table, while table
 * capacity and safe totals placement are considered as separate layout factors.
 */
export function buildInvoiceRenderedLayoutOptimizationSuggestions(blocks=[],renderedWarnings=[],defaultColumns=[]) {
 const source=Array.isArray(blocks)?blocks:[];
 const warnings=Array.isArray(renderedWarnings)?renderedWarnings:[];
 const suggestions=[];
 const tables=source.filter(block=>block?.type==="items_table"&&block.visible!==false&&block.id);

 tables.forEach(table=>{
  const tableWarnings=warnings.filter(issue=>issue?.blockId===table.id);
  const closingCollisionIssues=tableWarnings.filter(issue=>
   issue?.title==="An item row overlaps invoice closing details"&&
   issue.overlappingBlockId&&Number.isFinite(Number(issue.suggestedShiftYPercent))&&
   Number(issue.suggestedShiftYPercent)>0
  );
  const closingTargetIds=Array.from(new Set(closingCollisionIssues.map(issue=>issue.overlappingBlockId)));
  let closingMoveSuggestion=null;
  if(closingTargetIds.length===1){
   const target=source.find(block=>block?.id===closingTargetIds[0]);
   const shifts=closingCollisionIssues.map(issue=>Number(issue.suggestedShiftYPercent));
   const shiftYPercent=Math.max(...shifts);
   if(target&&target.visible!==false&&target.locked!==true&&!target.groupId&&
      (target.type==="totals"||target.type==="field")&&
     Number.isFinite(Number(target.x))&&Number.isFinite(Number(target.y))&&
     Number.isFinite(Number(target.w))&&Number.isFinite(Number(target.h))&&
     Number.isFinite(shiftYPercent)&&shiftYPercent>0){
    const nextY=Number((Number(target.y)+shiftYPercent).toFixed(1));
    const candidate={...target,y:nextY};
    if(nextY>Number(target.y)&&nextY+Number(target.h)<=100&&
      !hasLayoutCollision(candidate,source,target.id)){
     closingMoveSuggestion={
      id:"closing-clear-"+target.id,
      action:"move-closing-clear-of-items",
      blockId:target.id,
      title:"Move "+labelFor(target)+" clear of the measured item rows",
      detail:"Move this closing element down by "+shiftYPercent.toFixed(1)+"% based on the browser-measured overlap. The proposed position stays on the page and does not collide with another visible element.",
      expected:{x:target.x,y:target.y,w:target.w,h:target.h},
      expectedTable:{id:table.id,x:table.x,y:table.y,w:table.w,h:table.h},
      nextY,
      shiftYPercent,
      measuredItemNumbers:Array.from(new Set(closingCollisionIssues.map(issue=>Number(issue.itemNumber)).filter(Number.isFinite))).sort((a,b)=>a-b)
     };
    }
   }
  }
  const wrappingIssues=tableWarnings.filter(issue=>
   issue?.title==="An invoice item row is taller than planned"&&
   issue.columnKey&&Number.isFinite(Number(issue.actualLines))&&
   Number.isFinite(Number(issue.estimatedLines))&&
   Number(issue.actualLines)>Number(issue.estimatedLines)&&Number(issue.estimatedLines)>=1
  ).sort((a,b)=>
   (Number(b.actualLines)/Number(b.estimatedLines))-
   (Number(a.actualLines)/Number(a.estimatedLines))
  );

  let columnSuggestion=null;
  for(const issue of wrappingIssues){
   const preview=buildInvoiceColumnOptimizationPreview(table,issue,defaultColumns);
   if(preview){columnSuggestion=preview.suggestion;break;}
  }
  const reducedTypographyIssue=tableWarnings.find(issue=>
   issue?.title==="An invoice item is printed with reduced text"
  );
  const preserveTypographySuggestion=reducedTypographyIssue&&table.autoFitText!==false?{
   id:"table-readable-font-"+table.id,
   action:"disable-item-table-auto-fit",
   blockId:table.id,
   title:"Keep the selected item text size",
   detail:"Turn off item-text auto-fit for this design. Long descriptions will keep the chosen font size and can move onto additional pages instead of being reduced.",
   expectedAutoFitText:true,
   expectedFontSize:table.fontSize??8
  }:null;
  if(closingMoveSuggestion){
   suggestions.push(closingMoveSuggestion);
  }
  if(preserveTypographySuggestion){
   suggestions.push(preserveTypographySuggestion);
  }else if(columnSuggestion){
   suggestions.push(columnSuggestion);
  }

  const needsMorePageCapacity=tableWarnings.some(issue=>[
   "An invoice item row is taller than planned",
   "Invoice items exceed their allocated page space",
   "Rendered item heights differ from the page estimate",
   "The final page may have room for another item",
   "An invoice item is printed with reduced text"
  ].includes(issue?.title));
  const hasTotalsPlacementIssue=warnings.some(issue=>
   ["Invoice totals appear before the final item page","The totals section overlaps invoice items"]
    .includes(issue?.title)&&issue.blockId
  );
  const x=Number(table.x),y=Number(table.y),w=Number(table.w),h=Number(table.h);
  if(needsMorePageCapacity&&!hasTotalsPlacementIssue&&
    [x,y,w,h].every(Number.isFinite)&&w>0&&h>0&&x>=0&&y>=0&&x+w<=100&&y+h<=100){
   const currentBottom=y+h;
   let allowedBottom=100;
   let currentTableHasCollision=false;
   source.forEach(other=>{
    if(!other||other.id===table.id||other.visible===false||["shape","divider"].includes(other.type))return;
    const otherX=Number(other.x),otherY=Number(other.y),otherW=Number(other.w),otherH=Number(other.h);
    if(![otherX,otherY,otherW,otherH].every(Number.isFinite)||otherW<=0||otherH<=0)return;
    const overlapWidth=Math.min(x+w,otherX+otherW)-Math.max(x,otherX);
    if(overlapWidth<=0.5)return;
    const otherBottom=otherY+otherH;
    if(otherY<currentBottom-0.5&&otherBottom>y+0.5){
     currentTableHasCollision=true;
     return;
    }
    if(otherY>=currentBottom-0.5)allowedBottom=Math.min(allowedBottom,otherY-1.5);
   });
   const nextHeight=Number(Math.min(100-y,allowedBottom-y).toFixed(1));
   if(!currentTableHasCollision&&nextHeight>=h+2.5){
    const candidate={...table,h:nextHeight};
    if(!hasLayoutCollision(candidate,source,table.id)){
     suggestions.push({
      id:"table-height-"+table.id,
      action:"increase-item-table-height",
      blockId:table.id,
      title:"Give the item table more vertical space",
      detail:"Increase the table area from "+h.toFixed(1)+"% to "+nextHeight.toFixed(1)+"% of the printable page, stopping before the next content element. The next print check will recalculate page breaks and row distribution.",
      expected:{x:table.x,y:table.y,w:table.w,h:table.h},
      nextHeight
     });
    }
   }
  }
 });

 const totalsWarnings=warnings.filter(issue=>
  ["Invoice totals appear before the final item page","The totals section overlaps invoice items"]
   .includes(issue?.title)&&issue.blockId
 );
 totalsWarnings.forEach(issue=>{
  const totals=source.find(block=>block?.id===issue.blockId&&block.type==="totals"&&block.visible!==false);
  const table=source.find(block=>block?.type==="items_table"&&block.visible!==false);
  if(!totals||totals.locked===true||totals.groupId||!table||
    suggestions.some(item=>item.blockId===totals.id&&item.action==="move-totals-after-items"))return;
  const tx=Number(totals.x),ty=Number(totals.y),tw=Number(totals.w),th=Number(totals.h);
  const tableX=Number(table.x),tableY=Number(table.y),tableW=Number(table.w),tableH=Number(table.h);
  if(![tx,ty,tw,th,tableX,tableY,tableW,tableH].every(Number.isFinite)||tw<=0||th<=0||tableW<=0||tableH<=0)return;
  const nextY=Number((tableY+tableH+1.5).toFixed(2));
  if(tx<0||nextY<0||tx+tw>100||nextY+th>100)return;
  const candidate={...totals,y:nextY};
  if(hasLayoutCollision(candidate,source,totals.id))return;
  suggestions.push({
   id:"totals-after-items-"+totals.id,
   action:"move-totals-after-items",
   blockId:totals.id,
   title:"Place invoice totals after the item table",
   detail:"Move totals below the item table with a small gap. This is offered only because the destination is clear and stays on the printable page.",
   expected:{x:totals.x,y:totals.y,w:totals.w,h:totals.h},
   expectedTable:{id:table.id,x:table.x,y:table.y,w:table.w,h:table.h},
   nextY
  });
 });

 const closingOverlapWarnings=warnings.filter(issue=>
  issue?.title==="Invoice closing details overlap"&&
  issue.blockId&&issue.overlappingBlockId&&
  Number.isFinite(Number(issue.suggestedShiftYPercent))&&Number(issue.suggestedShiftYPercent)>0
 );
 const closingMovesByTarget=new Map();
 closingOverlapWarnings.forEach(issue=>{
  const targetId=issue.overlappingBlockId;
  const group=closingMovesByTarget.get(targetId)||{shiftYPercent:0,anchors:new Map()};
  group.shiftYPercent=Math.max(group.shiftYPercent,Number(issue.suggestedShiftYPercent));
  group.anchors.set(issue.blockId,true);
  closingMovesByTarget.set(targetId,group);
 });

 // Build closing-section suggestions against a staged layout. Without this,
 // two elements can independently be assigned the same free destination;
 // the preview then applies one and has to skip the other. Simulating each
 // accepted move makes later suggestions account for the space already used.
 let plannedBlocks=source.slice();
 closingMovesByTarget.forEach((group,targetId)=>{
  const target=plannedBlocks.find(block=>block?.id===targetId);
  const anchors=Array.from(group.anchors.keys()).map(id=>
   plannedBlocks.find(block=>block?.id===id)
  );
  const shiftYPercent=group.shiftYPercent;
  if(!target||target.visible===false||target.locked===true||target.groupId||
    !["totals","field"].includes(target.type)||
    !["x","y","w","h"].every(key=>Number.isFinite(Number(target[key])))||
    !anchors.length||anchors.some(anchor=>!anchor||anchor.visible===false)||
    !Number.isFinite(shiftYPercent)||shiftYPercent<=0)return;
  const minimumY=Number(target.y)+shiftYPercent;
  const nextY=findClearVerticalLayoutPosition(target,plannedBlocks,minimumY);
  if(!Number.isFinite(nextY)||nextY<=Number(target.y))return;
  const actualShiftYPercent=Number((nextY-Number(target.y)).toFixed(2));
  const suggestion={
   id:"closing-group-clear-"+target.id,
   action:"move-closing-after-overlap",
   blockId:target.id,
   title:"Move "+labelFor(target)+" clear of other closing details",
   detail:"Move this element below the measured overlap and any content in its path, keeping its size and horizontal alignment. The proposed position stays on the page with clear spacing.",
   expected:{x:target.x,y:target.y,w:target.w,h:target.h},
   expectedAnchors:anchors.map(anchor=>({
    id:anchor.id,x:anchor.x,y:anchor.y,w:anchor.w,h:anchor.h
   })),
   anchorLabels:anchors.map(labelFor),
   nextY,
   shiftYPercent:actualShiftYPercent
  };
  const stagedResult=applyInvoiceLayoutOptimizationSuggestion(plannedBlocks,suggestion);
  if(!stagedResult.changed)return;
  plannedBlocks=stagedResult.blocks;
  suggestions.push(suggestion);
 });

 return suggestions;
}

/**
 * Apply one suggestion only while its original values still match.
 * This prevents stale suggestions from overwriting newer user edits.
 */

const sameLayoutColumnContent=(beforeColumns,afterColumns)=>{
 if(!Array.isArray(beforeColumns)||!Array.isArray(afterColumns)||
  beforeColumns.length!==afterColumns.length)return false;
 return beforeColumns.every((before,index)=>{
  const after=afterColumns[index];
  if(!before||!after)return JSON.stringify(before)===JSON.stringify(after);
  const {width:beforeWidth,...beforeContent}=before;
  const {width:afterWidth,...afterContent}=after;
  if(JSON.stringify(beforeContent)!==JSON.stringify(afterContent))return false;
  if(before.visible===false){
   return Object.is(beforeWidth,afterWidth)||
    (Number.isFinite(Number(beforeWidth))&&Number.isFinite(Number(afterWidth))&&
     Math.abs(Number(beforeWidth)-Number(afterWidth))<0.001);
  }
  return true;
 });
};

/**
 * Final allow-list guard for coordinated layout changes. A suggestion may
 * adjust geometry, font size, item-table auto-fit, or visible column widths;
 * every other persisted block field and every column's identity/content must
 * remain byte-for-byte equivalent.
 */
function isInvoiceLayoutOnlyBlockChange(before,after,defaultColumns=[]) {
 if(!before||!after||before.type!==after.type||before.id!==after.id)return false;
 const allowed=new Set(["x","y","w","h","fontSize"]);
 if(before.type==="items_table"){
  allowed.add("autoFitText");
  allowed.add("columns");
 }else if(before.type==="blank_table"){
  allowed.add("tableColumns");
 }
 const signature=block=>{
  const content={};
  Object.keys(block).sort().forEach(key=>{
   if(!allowed.has(key))content[key]=block[key];
  });
  return JSON.stringify(content);
 };
 if(signature(before)!==signature(after))return false;

 if(before.type==="items_table"){
  const fallback=Array.isArray(defaultColumns)?defaultColumns:[];
  const beforeColumns=Array.isArray(before.columns)&&before.columns.length?before.columns:fallback;
  const afterColumns=Array.isArray(after.columns)&&after.columns.length?after.columns:fallback;
  if(!sameLayoutColumnContent(beforeColumns,afterColumns))return false;
 }else if(JSON.stringify(before.columns)!==JSON.stringify(after.columns)){
  return false;
 }

 if(before.type==="blank_table"){
  if(!sameLayoutColumnContent(before.tableColumns||[],after.tableColumns||[]))return false;
 }else if(JSON.stringify(before.tableColumns)!==JSON.stringify(after.tableColumns)){
  return false;
 }
 return true;
}

export function applyInvoiceLayoutOptimizationSuggestion(blocks=[],suggestion,defaultColumns=[]) {
 const source=Array.isArray(blocks)?blocks:[];
 if(!suggestion?.blockId)return {blocks:source,changed:false,reason:"Suggestion is incomplete."};
 const index=source.findIndex(block=>block?.id===suggestion.blockId);
 if(index<0)return {blocks:source,changed:false,reason:"The element no longer exists."};
 const current=source[index];
 let patch=null;

 if(suggestion.action==="move-clear-of-overlap"){
  const expected=suggestion.expected||{},expectedAnchor=suggestion.expectedAnchor||{},nextPosition=suggestion.next||{};
  const anchor=source.find(block=>block?.id===suggestion.overlappingBlockId);
  if(current.visible===false||current.locked===true||current.groupId||
    !["x","y","w","h"].every(key=>sameNumber(current[key],expected[key]))||
    !anchor||anchor.visible===false||
    !["x","y","w","h"].every(key=>sameNumber(anchor[key],expectedAnchor[key]))||
    ![nextPosition.x,nextPosition.y].every(value=>Number.isFinite(Number(value)))||
    Number(nextPosition.x)<0||Number(nextPosition.y)<0||
    Number(nextPosition.x)+Number(current.w)>100||Number(nextPosition.y)+Number(current.h)>100){
   return {blocks:source,changed:false,reason:"The overlapping elements changed or became protected after this suggestion was created."};
  }
  if(current.type==="totals"&&anchor.type==="items_table"&&
    Number(nextPosition.y)<Number(anchor.y)+Number(anchor.h)+0.8-0.001){
   return {blocks:source,changed:false,reason:"Invoice totals must remain below the item table."};
  }
  const candidate={...current,x:Number(nextPosition.x),y:Number(nextPosition.y)};
  if(!getLayoutOverlap(current,anchor)||hasLayoutCollision(candidate,source,current.id)){
   return {blocks:source,changed:false,reason:"The suggested position is no longer needed or is no longer clear."};
  }
  patch={x:Number(nextPosition.x),y:Number(nextPosition.y)};
 }else if(suggestion.action==="move-inside-page"){
  const expected=suggestion.expected||{},next=suggestion.next||{};
  if(!["x","y","w","h"].every(key=>sameNumber(current[key],expected[key]))||
    !sameNumber(current.visible===false?0:1,1)||
    ![next.x,next.y].every(value=>Number.isFinite(Number(value)))||
    Number(next.x)<0||Number(next.y)<0||Number(next.x)+Number(current.w)>100||Number(next.y)+Number(current.h)>100){
   return {blocks:source,changed:false,reason:"The element changed after this suggestion was created."};
  }
  const candidate={...current,x:Number(next.x),y:Number(next.y)};
  if(hasLayoutCollision(candidate,source,current.id))return {blocks:source,changed:false,reason:"The suggested position now overlaps another element."};
  patch={x:Number(next.x),y:Number(next.y)};
 }else if(suggestion.action==="normalize-item-columns"){
  if(current.type!=="items_table")return {blocks:source,changed:false,reason:"This is no longer an item table."};
  const columns=Array.isArray(current.columns)?current.columns:defaultColumns;
  const expected=suggestion.expectedColumns||[];
  if(columns.length!==expected.length||columns.some((column,columnIndex)=>{
   const original=expected[columnIndex];
   return !column||!original||column.key!==original.key||column.visible!==original.visible||!sameColumnWidth(column.width,original.width);
  }))return {blocks:source,changed:false,reason:"The item columns changed after this suggestion was created."};
  if(!Array.isArray(suggestion.nextColumns)||suggestion.nextColumns.length!==columns.length)return {blocks:source,changed:false,reason:"The suggested column layout is invalid."};
  const nextColumnsMatch=suggestion.nextColumns.every((column,columnIndex)=>
   column&&columns[columnIndex]&&column.key===columns[columnIndex].key&&column.visible===columns[columnIndex].visible
  );
  const nextVisible=suggestion.nextColumns.filter(column=>column&&column.visible!==false);
  const nextWidths=nextVisible.map(column=>Number(column.width));
  const nextTotal=nextWidths.reduce((sum,width)=>sum+width,0);
  if(!nextColumnsMatch||!nextWidths.length||
    !nextWidths.every(width=>Number.isFinite(width)&&width>0)||
    Math.abs(nextTotal-100)>0.01){
   return {blocks:source,changed:false,reason:"The suggested visible columns do not form a valid 100% table layout."};
  }
  patch={columns:suggestion.nextColumns.map((column,columnIndex)=>column.visible===false?columns[columnIndex]:{...columns[columnIndex],width:Number(column.width)})};
 }else if(suggestion.action==="optimize-blank-table-column"){
  if(current.type!=="blank_table")return {blocks:source,changed:false,reason:"This is no longer a blank table."};
  const columns=Array.isArray(current.tableColumns)?current.tableColumns:[];
  const expected=suggestion.expectedColumns||[];
  if(!Array.isArray(expected)||columns.length!==expected.length||columns.some((column,columnIndex)=>{
   const original=expected[columnIndex];
   return !column||!original||column.id!==original.id||column.label!==original.label||
    !sameNumber(column.width,original.width);
  }))return {blocks:source,changed:false,reason:"The blank-table columns changed after this preview was created."};
  const nextColumns=suggestion.nextColumns;
  if(!Array.isArray(nextColumns)||nextColumns.length!==columns.length||
    nextColumns.some((column,columnIndex)=>!column||column.id!==columns[columnIndex]?.id||
      column.label!==columns[columnIndex]?.label||
      !Number.isFinite(Number(column.width))||Number(column.width)<3)){
   return {blocks:source,changed:false,reason:"The suggested blank-table column widths are invalid."};
  }
  const total=nextColumns.reduce((sum,column)=>sum+Number(column.width),0);
  if(Math.abs(total-100)>0.01)return {blocks:source,changed:false,reason:"The suggested blank-table columns do not total 100%."};
  patch={tableColumns:nextColumns.map((column,columnIndex)=>({
   ...columns[columnIndex],
   width:Number(column.width)
  }))};
 }else if(suggestion.action==="optimize-item-column"){
  if(current.type!=="items_table")return {blocks:source,changed:false,reason:"This is no longer an item table."};
  const columns=Array.isArray(current.columns)&&current.columns.length?current.columns:defaultColumns;
  const expected=suggestion.expectedColumns||[];
  if(!Array.isArray(columns)||columns.length!==expected.length||columns.some((column,columnIndex)=>{
   const original=expected[columnIndex];
   return !column||!original||column.key!==original.key||column.visible!==original.visible||!sameNumber(column.width,original.width);
  }))return {blocks:source,changed:false,reason:"The item columns changed after this preview was created."};
  const nextColumns=suggestion.nextColumns;
  if(!Array.isArray(nextColumns)||nextColumns.length!==columns.length||
    nextColumns.some((column,columnIndex)=>!column||column.key!==columns[columnIndex]?.key||
      column.visible!==columns[columnIndex]?.visible||
      !Number.isFinite(Number(column.width))||
      (column.visible!==false&&Number(column.width)<3))) {
   return {blocks:source,changed:false,reason:"The suggested column widths are invalid."};
  }
  const visibleTotal=nextColumns.filter(column=>column.visible!==false).reduce((sum,column)=>sum+Number(column.width),0);
  if(Math.abs(visibleTotal-100)>0.01)return {blocks:source,changed:false,reason:"The suggested visible columns do not fit the table width."};
  patch={columns:nextColumns.map((column,columnIndex)=>({
   ...columns[columnIndex],
   width:column.visible===false?columns[columnIndex].width:Number(column.width)
  }))};
 }else if(suggestion.action==="disable-item-table-auto-fit"){
  const currentSize=Number(current.fontSize||8);
  if(current.visible===false||current.type!=="items_table"||current.autoFitText===false||
    suggestion.expectedAutoFitText!==true||!sameNumber(currentSize,suggestion.expectedFontSize)){
   return {blocks:source,changed:false,reason:"The item-table typography setting changed after this preview was created."};
  }
  patch={autoFitText:false};
 }else if(suggestion.action==="fit-item-table-text"){
  const currentSize=Number(current.fontSize||8);
  if(current.visible===false||current.type!=="items_table"||!sameNumber(currentSize,suggestion.expectedFontSize)||
    !Number.isFinite(Number(suggestion.nextFontSize))||Number(suggestion.nextFontSize)<6||Number(suggestion.nextFontSize)>=currentSize){
   return {blocks:source,changed:false,reason:"The item-table text changed after this suggestion was created."};
  }
  patch={fontSize:Number(suggestion.nextFontSize)};
 }else if(suggestion.action==="increase-item-table-height"){
  const expected=suggestion.expected||{};
  if(current.visible===false||current.type!=="items_table"||
    !["x","y","w","h"].every(key=>sameNumber(current[key],expected[key]))||
    !Number.isFinite(Number(suggestion.nextHeight))||Number(suggestion.nextHeight)<=Number(current.h)||
    Number(current.y)+Number(suggestion.nextHeight)>100){
   return {blocks:source,changed:false,reason:"The item-table area changed after this suggestion was created."};
  }
  const candidate={...current,h:Number(suggestion.nextHeight)};
  if(hasLayoutCollision(candidate,source,current.id))return {blocks:source,changed:false,reason:"The larger item-table area would overlap another element."};
  patch={h:Number(suggestion.nextHeight)};
 }else if(suggestion.action==="move-totals-after-items"){
  const expected=suggestion.expected||{},expectedTable=suggestion.expectedTable||{};
  const table=source.find(block=>block?.id===expectedTable.id);
  if(current.visible===false||current.locked===true||current.groupId||current.type!=="totals"||
    !["x","y","w","h"].every(key=>sameNumber(current[key],expected[key]))||
    !table||table.visible===false||table.type!=="items_table"||
    !["x","y","w","h"].every(key=>sameNumber(table[key],expectedTable[key]))||
    !Number.isFinite(Number(suggestion.nextY))||Number(suggestion.nextY)<0||
    Number(suggestion.nextY)+Number(current.h)>100){
   return {blocks:source,changed:false,reason:"The totals or item-table placement changed after this suggestion was created."};
  }
  const candidate={...current,y:Number(suggestion.nextY)};
  if(hasLayoutCollision(candidate,source,current.id))return {blocks:source,changed:false,reason:"The suggested totals position is no longer clear."};
  patch={y:Number(suggestion.nextY)};
 }else if(suggestion.action==="move-closing-clear-of-items"){
  const expected=suggestion.expected||{},expectedTable=suggestion.expectedTable||{};
  const table=source.find(block=>block?.id===expectedTable.id);
  if(current.visible===false||current.locked===true||current.groupId||
    !["totals","field"].includes(current.type)||
    !["x","y","w","h"].every(key=>sameNumber(current[key],expected[key]))||
    !table||table.visible===false||table.type!=="items_table"||
    !["x","y","w","h"].every(key=>sameNumber(table[key],expectedTable[key]))||
    !Number.isFinite(Number(suggestion.nextY))||Number(suggestion.nextY)<=Number(current.y)||
    Number(suggestion.nextY)+Number(current.h)>100){
   return {blocks:source,changed:false,reason:"The closing element or item-table layout changed after this measurement."};
  }
  const candidate={...current,y:Number(suggestion.nextY)};
  if(hasLayoutCollision(candidate,source,current.id))return {blocks:source,changed:false,reason:"The proposed closing position now overlaps another element."};
  patch={y:Number(suggestion.nextY)};
 }else if(suggestion.action==="move-closing-after-overlap"){
  const expected=suggestion.expected||{};
  const expectedAnchors=Array.isArray(suggestion.expectedAnchors)?suggestion.expectedAnchors:[];
  const anchors=expectedAnchors.map(expectedAnchor=>({
   expected:expectedAnchor,
   current:source.find(block=>block?.id===expectedAnchor?.id)
  }));
  const anchorsStillMatch=anchors.length>0&&anchors.every(({expected:anchor,current:currentAnchor})=>
   currentAnchor&&currentAnchor.visible!==false&&
   ["x","y","w","h"].every(key=>sameNumber(currentAnchor[key],anchor[key]))
  );
  if(current.visible===false||current.locked===true||current.groupId||
    !["totals","field"].includes(current.type)||
    !["x","y","w","h"].every(key=>sameNumber(current[key],expected[key]))||
    !anchorsStillMatch||
    !Number.isFinite(Number(suggestion.nextY))||Number(suggestion.nextY)<=Number(current.y)||
    Number(suggestion.nextY)+Number(current.h)>100){
   return {blocks:source,changed:false,reason:"The closing elements changed or became protected after this suggestion was created."};
  }
  if(!anchors.some(({current:anchor})=>getLayoutOverlap(current,anchor))){
   return {blocks:source,changed:false,reason:"The closing elements no longer overlap, so this repositioning is not needed."};
  }
  const candidate={...current,y:Number(suggestion.nextY)};
  if(hasLayoutCollision(candidate,source,current.id))return {blocks:source,changed:false,reason:"The proposed closing position now overlaps another element."};
  patch={y:Number(suggestion.nextY)};
}else if(suggestion.action==="fit-text"){
  const currentSize=Number(current.fontSize||10);
  if(current.visible===false||!["field","text"].includes(current.type)||!sameNumber(currentSize,suggestion.expectedFontSize)||
    !Number.isFinite(Number(suggestion.nextFontSize))||Number(suggestion.nextFontSize)<6||Number(suggestion.nextFontSize)>=currentSize){
   return {blocks:source,changed:false,reason:"The text element changed after this suggestion was created."};
  }
  patch={fontSize:Number(suggestion.nextFontSize)};
 }else{
  return {blocks:source,changed:false,reason:"This suggestion type is not supported."};
 }

 const candidate={...current,...patch};
 if(!isInvoiceLayoutOnlyBlockChange(current,candidate,defaultColumns)){
  return {
   blocks:source,
   changed:false,
   reason:"This suggestion would change invoice content. Only layout and typography changes are allowed."
  };
 }
 const next=source.slice();
 next[index]=candidate;
 return {blocks:next,changed:true,reason:"Suggestion applied."};
}

export function applyInvoiceLayoutOptimizationPlan(blocks=[],suggestions=[],defaultColumns=[]) {
 let next=Array.isArray(blocks)?blocks:[];
 let applied=0;
 (Array.isArray(suggestions)?suggestions:[]).forEach(suggestion=>{
  const result=applyInvoiceLayoutOptimizationSuggestion(next,suggestion,defaultColumns);
  if(result.changed){next=result.blocks;applied+=1;}
 });
 return {blocks:next,changed:applied>0,appliedCount:applied,skippedCount:Math.max(0,(Array.isArray(suggestions)?suggestions.length:0)-applied)};
}

/**
 * Build a read-only, combined preview of the safe layout suggestions.
 * The snapshot lets the UI reject the preview if the design changes before Apply.
 */
function cloneInvoiceLayoutValue(value) {
 if(Array.isArray(value))return value.map(cloneInvoiceLayoutValue);
 if(value&&typeof value==="object"){
  return Object.fromEntries(Object.keys(value).map(key=>[
   key,cloneInvoiceLayoutValue(value[key])
  ]));
 }
 return value;
}

export function buildInvoiceLayoutOptimizationPlanPreview(blocks=[],suggestions=[],defaultColumns=[],context={}) {
 const source=Array.isArray(blocks)?blocks:[];
 const requested=Array.isArray(suggestions)?suggestions:[];
 if(!requested.length)return null;
 const contextSnapshot=JSON.stringify(context??{});

 // The proposed layout must own every nested object so preview-only changes
 // can never leak into the active, saved design.
 const working=cloneInvoiceLayoutValue(source);
 const layoutDefaults=cloneInvoiceLayoutValue(Array.isArray(defaultColumns)?defaultColumns:[]);
 let next=working;
 const appliedSuggestions=[];
 requested.forEach(suggestion=>{
  const result=applyInvoiceLayoutOptimizationSuggestion(next,suggestion,layoutDefaults);
  if(result.changed){
   next=result.blocks;
   appliedSuggestions.push(suggestion);
  }
 });
 if(!appliedSuggestions.length)return {
  baseSnapshot:JSON.stringify(source),
  suggestionsSnapshot:JSON.stringify(requested),
  contextSnapshot,
  blocks:working,
  changes:[],
  appliedCount:0,
  skippedCount:requested.length
 };

 const changes=appliedSuggestions.map(suggestion=>{
  const before=source.find(block=>block?.id===suggestion.blockId);
  const after=next.find(block=>block?.id===suggestion.blockId);
  let summary="Layout setting updated.";
  if(before&&after&&suggestion.action==="move-inside-page"){
   summary="Move from "+Number(before.x).toFixed(1)+"%, "+Number(before.y).toFixed(1)+"% to "+
    Number(after.x).toFixed(1)+"%, "+Number(after.y).toFixed(1)+"% on the page.";
  }else if(before&&after&&suggestion.action==="move-clear-of-overlap"){
   const anchor=source.find(block=>block?.id===suggestion.overlappingBlockId);
   summary="Move from "+Number(before.x).toFixed(1)+"%, "+Number(before.y).toFixed(1)+"% to "+Number(after.x).toFixed(1)+"%, "+Number(after.y).toFixed(1)+"% to clear "+labelFor(anchor)+".";
  }else if(before&&after&&suggestion.action==="fit-text"){
   summary="Text size: "+Number(before.fontSize||10).toFixed(1)+" px → "+Number(after.fontSize||10).toFixed(1)+" px.";
  }else if(before&&after&&suggestion.action==="disable-item-table-auto-fit"){
   summary="Keep the selected item text size ("+Number(before.fontSize||8).toFixed(1)+" px) and allow additional pages instead of shrinking long item descriptions.";
  }else if(before&&after&&suggestion.action==="fit-item-table-text"){
   summary="Item-table text: "+Number(before.fontSize||8).toFixed(1)+" px → "+Number(after.fontSize||8).toFixed(1)+" px.";
  }else if(before&&after&&suggestion.action==="increase-item-table-height"){
   summary="Item-table height: "+Number(before.h).toFixed(1)+"% → "+Number(after.h).toFixed(1)+"% of printable page height. Page breaks will be recalculated on the next print check.";
  }else if(before&&after&&suggestion.action==="move-totals-after-items"){
   summary="Move totals from "+Number(before.y).toFixed(1)+"% to "+Number(after.y).toFixed(1)+"% on the page, after the item table.";
  }else if(before&&after&&suggestion.action==="move-closing-clear-of-items"){
   const affected=Array.isArray(suggestion.measuredItemNumbers)?suggestion.measuredItemNumbers:[];
   summary="Move "+labelFor(before)+" from "+Number(before.y).toFixed(1)+"% to "+Number(after.y).toFixed(1)+"% (+"+Number(suggestion.shiftYPercent).toFixed(1)+"%) to clear the measured overlap"+(affected.length?" with item"+(affected.length===1?" ":"s ")+affected.join(", "):"")+".";
  }else if(before&&after&&suggestion.action==="move-closing-after-overlap"){
   const anchors=Array.isArray(suggestion.anchorLabels)?suggestion.anchorLabels:[];
   summary="Move "+labelFor(before)+" from "+Number(before.y).toFixed(1)+"% to "+Number(after.y).toFixed(1)+"% (+"+Number(suggestion.shiftYPercent).toFixed(1)+"%) below "+(anchors.join(" and ")||"the overlapping closing details")+".";
  }else if(before&&after&&["normalize-item-columns","optimize-item-column"].includes(suggestion.action)){
   const beforeColumns=Array.isArray(before.columns)&&before.columns.length?before.columns:layoutDefaults;
   const afterColumns=Array.isArray(after.columns)&&after.columns.length?after.columns:layoutDefaults;
   const changed=afterColumns.map((column,index)=>{
    const original=beforeColumns[index];
    if(!column||!original||column.visible===false||original.visible===false||
      sameNumber(column.width,original.width))return null;
    return (column.label||column.key||"Column")+" "+Number(original.width).toFixed(1)+"% → "+Number(column.width).toFixed(1)+"%";
   }).filter(Boolean);
   summary=changed.length?changed.join("; ")+".":"Item column widths updated.";
  }
  return {
   id:suggestion.id,
   blockId:suggestion.blockId,
   title:suggestion.title||labelFor(before),
   detail:suggestion.detail||"",
   summary,
   action:suggestion.action
  };
 });

 return {
  baseSnapshot:JSON.stringify(source),
  suggestionsSnapshot:JSON.stringify(requested),
  contextSnapshot,
  blocks:next,
  changes,
  appliedCount:appliedSuggestions.length,
  skippedCount:Math.max(0,requested.length-appliedSuggestions.length)
 };
}
