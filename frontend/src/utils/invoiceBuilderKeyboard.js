function getInvoiceBuilderShortcutAction(event,{snapToGrid=false,snapGridStep=2,isDragging=false}={}){
  if(!event||event.altKey)return null;
  const key=String(event.key||"").toLowerCase();
  const hasModifier=Boolean(event.ctrlKey||event.metaKey);
  if(key==="escape"&&isDragging)return "cancel-drag";
  if(hasModifier){
    if(key==="s"&&!event.shiftKey)return "save";
    if(key==="z")return event.shiftKey?"redo":"undo";
    if(key==="y")return "redo";
    if(key==="d")return "duplicate";
    return null;
  }
  if(key==="delete"||key==="backspace")return "delete";
  const directions={
    arrowleft:{dx:-1,dy:0},
    arrowright:{dx:1,dy:0},
    arrowup:{dx:0,dy:-1},
    arrowdown:{dx:0,dy:1}
  };
  const direction=directions[key];
  if(!direction)return null;
  return {
    type:"nudge",
    ...direction,
    step:snapToGrid?Math.max(0.25,Math.min(10,Number(snapGridStep)||2)):event.shiftKey?1:0.25
  };
}

export {getInvoiceBuilderShortcutAction};
