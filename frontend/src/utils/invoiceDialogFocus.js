const FOCUSABLE_SELECTOR=[
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])"
].join(",");

function isVisibleInvoiceDialogControl(element){
  return Boolean(
    element&&
    element.isConnected!==false&&
    !element.disabled&&
    element.getAttribute?.("aria-hidden")!=="true"&&
    (typeof element.getClientRects!=="function"||element.getClientRects().length>0)
  );
}

export function getInvoiceDialogFocusableElements(dialog){
  if(!dialog?.querySelectorAll)return [];
  return Array.from(dialog.querySelectorAll(FOCUSABLE_SELECTOR))
    .filter(isVisibleInvoiceDialogControl);
}

export function focusInvoiceDialog(dialog,preferredSelector){
  if(!dialog)return null;
  const preferred=preferredSelector?dialog.querySelector?.(preferredSelector):null;
  const target=isVisibleInvoiceDialogControl(preferred)
    ?preferred
    :getInvoiceDialogFocusableElements(dialog)[0];
  if(target?.focus){
    target.focus();
    return target;
  }
  if(!dialog.hasAttribute?.("tabindex"))dialog.setAttribute?.("tabindex","-1");
  dialog.focus?.();
  return dialog;
}

/**
 * Relay Escape from a same-origin preview iframe to its owning dialog.
 * Keyboard events inside an iframe do not bubble to the parent window.
 * The returned disposer must be called when the preview closes or reloads.
 */
export function attachInvoiceDialogFrameEscapeHandler(frame,dialog,onClose){
  let frameDocument=null;
  try{
    frameDocument=frame?.contentDocument||null;
  }catch{
    return ()=>false;
  }
  if(!frameDocument?.addEventListener||typeof frameDocument.removeEventListener!=="function")return ()=>false;
  const handleFrameKeyDown=event=>{
    if(event?.key!=="Escape")return false;
    return handleInvoiceDialogKeyDown(event,dialog,onClose);
  };
  frameDocument.addEventListener("keydown",handleFrameKeyDown);
  let attached=true;
  return ()=>{
    if(!attached)return false;
    attached=false;
    frameDocument.removeEventListener?.("keydown",handleFrameKeyDown);
    return true;
  };
}

export function restoreInvoiceDialogFocus(target,fallback){
  const destination=isVisibleInvoiceDialogControl(target)
    ?target
    :isVisibleInvoiceDialogControl(fallback)?fallback:null;
  destination?.focus?.();
  return destination||null;
}

export function handleInvoiceDialogKeyDown(event,dialog,onClose){
  if(!dialog||!event)return false;
  if(event.key==="Escape"){
    event.preventDefault?.();
    event.stopPropagation?.();
    onClose?.();
    return true;
  }
  if(event.key!=="Tab")return false;
  const focusable=getInvoiceDialogFocusableElements(dialog);
  if(!focusable.length){
    event.preventDefault?.();
    focusInvoiceDialog(dialog);
    return true;
  }
  const first=focusable[0];
  const last=focusable[focusable.length-1];
  const active=dialog.ownerDocument?.activeElement;
  if(!dialog.contains?.(active)){
    event.preventDefault?.();
    first.focus?.();
  }else if(event.shiftKey&&active===first){
    event.preventDefault?.();
    last.focus?.();
  }else if(!event.shiftKey&&active===last){
    event.preventDefault?.();
    first.focus?.();
  }
  return true;
}
