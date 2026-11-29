const isFiniteBox=box=>{
  if(!box||box.kind!=="printed")return false;
  const values=[box.x,box.y,box.w,box.h].map(Number);
  if(!values.every(Number.isFinite))return false;
  const [x,y,w,h]=values;
  return x>=0&&y>=0&&w>0&&h>0&&x+w<=100.001&&y+h<=100.001;
};

function planInvoiceOcrBatchPlacement(lines=[],blocks=[],elementLimit=80){
  const skipped={
    missingField:0,
    missingPrintedValue:0,
    estimatedPosition:0,
    invalidPosition:0,
    alreadyPresent:0,
    lockedExisting:0,
    duplicate:0,
    elementLimit:0
  };
  const existingVisibleKeys=new Set();
  const existingHiddenByKey=new Map();
  (Array.isArray(blocks)?blocks:[]).forEach(block=>{
    if(block?.type!=="field"||!block.fieldKey)return;
    if(block.visible!==false){
      existingVisibleKeys.add(block.fieldKey);
    }else if(!existingHiddenByKey.has(block.fieldKey)
      ||(existingHiddenByKey.get(block.fieldKey)?.locked===true&&block.locked!==true)){
      existingHiddenByKey.set(block.fieldKey,block);
    }
  });
  const candidates=[];

  (Array.isArray(lines)?lines:[]).forEach(line=>{
    if(line?.applyToDesign!==true)return;
    const fieldKey=String(line.selectedField??line.fieldKey??"").trim();
    if(!fieldKey){
      skipped.missingField+=1;
      return;
    }
    const box=line.valueBox;
    if(box?.kind==="estimated"){
      skipped.estimatedPosition+=1;
      return;
    }
    if(!box){
      skipped.missingPrintedValue+=1;
      return;
    }
    if(!isFiniteBox(box)){
      skipped.invalidPosition+=1;
      return;
    }
    if(existingVisibleKeys.has(fieldKey)){
      skipped.alreadyPresent+=1;
      return;
    }
    const hiddenExisting=existingHiddenByKey.get(fieldKey);
    if(hiddenExisting?.locked===true){
      skipped.lockedExisting+=1;
      return;
    }
    candidates.push({
      lineId:line.id,
      fieldKey,
      ...(hiddenExisting?{existingBlockId:hiddenExisting.id}:{}),
      box:{x:Number(box.x),y:Number(box.y),w:Number(box.w),h:Number(box.h)},
      confidence:Math.max(0,Math.min(100,Number(line.confidence)||0))
    });
  });

  // A field can only be added or restored once. Prefer the strongest OCR
  // match, with top-to-bottom page order as a stable tie-breaker.
  candidates.sort((a,b)=>b.confidence-a.confidence||a.box.y-b.box.y||a.box.x-b.box.x);
  const chosen=[];
  const usedKeys=new Set();
  candidates.forEach(candidate=>{
    if(usedKeys.has(candidate.fieldKey)){
      skipped.duplicate+=1;
      return;
    }
    usedKeys.add(candidate.fieldKey);
    chosen.push(candidate);
  });

  const limit=Math.min(300,Math.max(80,Number(elementLimit)||80));
  const available=Math.max(0,limit-(Array.isArray(blocks)?blocks.length:0));
  const restorations=chosen.filter(item=>item.existingBlockId);
  const additions=chosen.filter(item=>!item.existingBlockId);
  const acceptedAdditions=additions.slice(0,available);
  skipped.elementLimit=Math.max(0,additions.length-acceptedAdditions.length);
  const placements=[...restorations,...acceptedAdditions]
    .sort((a,b)=>a.box.y-b.box.y||a.box.x-b.box.x);

  return {
    placements,
    restorations,
    additions:acceptedAdditions,
    selectedCount:(Array.isArray(lines)?lines:[]).filter(line=>line?.applyToDesign===true).length,
    skipped,
    skippedCount:Object.values(skipped).reduce((sum,count)=>sum+count,0),
    limit,
    available
  };
}

export {planInvoiceOcrBatchPlacement};
