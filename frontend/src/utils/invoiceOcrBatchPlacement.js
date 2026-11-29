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
    duplicate:0,
    elementLimit:0
  };
  const existingKeys=new Set((Array.isArray(blocks)?blocks:[])
    .filter(block=>block?.type==="field"&&block.fieldKey)
    .map(block=>block.fieldKey));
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
    if(existingKeys.has(fieldKey)){
      skipped.alreadyPresent+=1;
      return;
    }
    candidates.push({
      lineId:line.id,
      fieldKey,
      box:{x:Number(box.x),y:Number(box.y),w:Number(box.w),h:Number(box.h)},
      confidence:Math.max(0,Math.min(100,Number(line.confidence)||0))
    });
  });

  // A field can only be added once. Prefer the strongest OCR match, with
  // top-to-bottom page order as a stable tie-breaker.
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
  const placements=chosen.slice(0,available).sort((a,b)=>a.box.y-b.box.y||a.box.x-b.box.x);
  skipped.elementLimit=Math.max(0,chosen.length-placements.length);

  return {
    placements,
    selectedCount:(Array.isArray(lines)?lines:[]).filter(line=>line?.applyToDesign===true).length,
    skipped,
    skippedCount:Object.values(skipped).reduce((sum,count)=>sum+count,0),
    limit,
    available
  };
}

export {planInvoiceOcrBatchPlacement};
