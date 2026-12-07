function canStartInvoiceBlockDrag(pointerType,touchMoveMode=false){
  return pointerType!=="touch"||touchMoveMode===true;
}

function getInvoicePointerDragThreshold(pointerType){
  return pointerType==="touch"?5:1.5;
}

function getInvoiceBlockSelectionMode({multiSelectMode=false,shiftKey=false,ctrlKey=false,metaKey=false}={}){
  return multiSelectMode||shiftKey||ctrlKey||metaKey?"toggle":"single";
}

export {canStartInvoiceBlockDrag,getInvoicePointerDragThreshold,getInvoiceBlockSelectionMode};
