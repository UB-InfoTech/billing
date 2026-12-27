import test from "node:test";
import assert from "node:assert/strict";
import {
  attachInvoiceDialogFrameEscapeHandler,
  focusInvoiceDialog,
  getInvoiceDialogFocusableElements,
  handleInvoiceDialogKeyDown,
  restoreInvoiceDialogFocus
} from "./invoiceDialogFocus.js";

function makeControl({visible=true,disabled=false,hidden=false}={}){
  return {
    visible,disabled,focused:false,
    getClientRects(){return this.visible?[{}]:[];},
    getAttribute(name){return name==="aria-hidden"&&hidden?"true":null;},
    focus(){this.focused=true;if(this.ownerDocument)this.ownerDocument.activeElement=this;}
  };
}

function makeDialog(controls){
  const ownerDocument={activeElement:null};
  controls.forEach(control=>{control.ownerDocument=ownerDocument;});
  return {
    ownerDocument,
    focused:false,
    querySelectorAll(){return controls;},
    querySelector(selector){return controls.find(control=>control.selector===selector)||null;},
    contains(element){return controls.includes(element);},
    hasAttribute(){return false;},
    setAttribute(){},
    focus(){this.focused=true;ownerDocument.activeElement=this;}
  };
}

function keyboardEvent(key,{shiftKey=false}={}){
  return {
    key,shiftKey,defaultPrevented:false,propagationStopped:false,
    preventDefault(){this.defaultPrevented=true;},
    stopPropagation(){this.propagationStopped=true;}
  };
}

test("dialog focusables omit hidden, disabled and aria-hidden controls",()=>{
  const visible=makeControl();
  const hidden=makeControl({visible:false});
  const disabled=makeControl({disabled:true});
  const ariaHidden=makeControl({hidden:true});
  const dialog=makeDialog([visible,hidden,disabled,ariaHidden]);
  assert.deepEqual(getInvoiceDialogFocusableElements(dialog),[visible]);
});

test("opening a dialog focuses its preferred visible control and falls back safely",()=>{
  const first=makeControl();
  const preferred=makeControl();
  preferred.selector="[data-initial]";
  const dialog=makeDialog([first,preferred]);
  assert.equal(focusInvoiceDialog(dialog,"[data-initial]"),preferred);
  assert.equal(preferred.focused,true);

  preferred.visible=false;
  first.focused=false;
  assert.equal(focusInvoiceDialog(dialog,"[data-initial]"),first);
  assert.equal(first.focused,true);
});

test("a dialog with no usable controls receives programmatic focus",()=>{
  const dialog=makeDialog([makeControl({visible:false}),makeControl({disabled:true})]);
  assert.equal(focusInvoiceDialog(dialog),dialog);
  assert.equal(dialog.focused,true);
});

test("Tab and Shift+Tab wrap focus at the edges of a dialog",()=>{
  const first=makeControl();
  const last=makeControl();
  const dialog=makeDialog([first,last]);
  dialog.ownerDocument.activeElement=last;
  const forward=keyboardEvent("Tab");
  assert.equal(handleInvoiceDialogKeyDown(forward,dialog),true);
  assert.equal(forward.defaultPrevented,true);
  assert.equal(dialog.ownerDocument.activeElement,first);

  dialog.ownerDocument.activeElement=first;
  const backward=keyboardEvent("Tab",{shiftKey:true});
  handleInvoiceDialogKeyDown(backward,dialog);
  assert.equal(backward.defaultPrevented,true);
  assert.equal(dialog.ownerDocument.activeElement,last);
});

test("Tab returns focus to the first dialog control if focus escapes",()=>{
  const first=makeControl();
  const dialog=makeDialog([first]);
  dialog.ownerDocument.activeElement=makeControl();
  const event=keyboardEvent("Tab");
  handleInvoiceDialogKeyDown(event,dialog);
  assert.equal(event.defaultPrevented,true);
  assert.equal(dialog.ownerDocument.activeElement,first);
});

test("Escape closes the dialog and stops the key from reaching the underlying editor",()=>{
  const dialog=makeDialog([makeControl()]);
  const event=keyboardEvent("Escape");
  let closed=0;
  assert.equal(handleInvoiceDialogKeyDown(event,dialog,()=>{closed+=1;}),true);
  assert.equal(closed,1);
  assert.equal(event.defaultPrevented,true);
  assert.equal(event.propagationStopped,true);
});

test("Escape inside a same-origin preview iframe closes its owning dialog and can be disposed",()=>{
  const first=makeControl();
  const dialog=makeDialog([first]);
  const listeners=new Map();
  const frameDocument={
    addEventListener(type,handler){listeners.set(type,handler);},
    removeEventListener(type,handler){
      if(listeners.get(type)===handler)listeners.delete(type);
    }
  };
  const frame={contentDocument:frameDocument};
  let closed=0;
  const dispose=attachInvoiceDialogFrameEscapeHandler(frame,dialog,()=>{closed+=1;});
  assert.equal(listeners.has("keydown"),true);
  const handler=listeners.get("keydown");
  const unrelated=keyboardEvent("Tab");
  assert.equal(handler(unrelated),false);
  assert.equal(unrelated.defaultPrevented,false);
  const escape=keyboardEvent("Escape");
  assert.equal(handler(escape),true);
  assert.equal(closed,1);
  assert.equal(escape.defaultPrevented,true);
  assert.equal(escape.propagationStopped,true);
  assert.equal(dispose(),true);
  assert.equal(listeners.has("keydown"),false);
  assert.equal(dispose(),false);
});

test("iframe Escape binding safely handles an unavailable or cross-origin document",()=>{
  const dialog=makeDialog([]);
  const dispose=attachInvoiceDialogFrameEscapeHandler({},dialog,()=>{});
  assert.equal(dispose(),false);
  assert.equal(attachInvoiceDialogFrameEscapeHandler({contentDocument:null},dialog,()=>{})(),false);
});

test("reloading a preview replaces the old document Escape listener",()=>{
  const dialog=makeDialog([makeControl()]);
  const createDocument=()=>{
    const listeners=new Map();
    return {
      listeners,
      addEventListener(type,handler){listeners.set(type,handler);},
      removeEventListener(type,handler){
        if(listeners.get(type)===handler)listeners.delete(type);
      }
    };
  };
  const firstDocument=createDocument();
  const secondDocument=createDocument();
  const frame={contentDocument:firstDocument};
  let closed=0;
  const removeFirst=attachInvoiceDialogFrameEscapeHandler(frame,dialog,()=>{closed+=1;});
  assert.equal(firstDocument.listeners.size,1);
  removeFirst();
  frame.contentDocument=secondDocument;
  const removeSecond=attachInvoiceDialogFrameEscapeHandler(frame,dialog,()=>{closed+=1;});
  assert.equal(firstDocument.listeners.size,0);
  assert.equal(secondDocument.listeners.size,1);
  const escape=keyboardEvent("Escape");
  secondDocument.listeners.get("keydown")(escape);
  assert.equal(closed,1);
  removeSecond();
  assert.equal(secondDocument.listeners.size,0);
});

test("an inaccessible iframe document fails closed without throwing",()=>{
  const frame=Object.defineProperty({}, "contentDocument", {
    get(){throw new Error("cross-origin document access");}
  });
  assert.equal(attachInvoiceDialogFrameEscapeHandler(frame,makeDialog([]),()=>{})(),false);
});

test("closing a dialog restores focus to its visible opener or a visible fallback",()=>{
  const opener=makeControl({visible:false});
  const fallback=makeControl();
  const restored=restoreInvoiceDialogFocus(opener,fallback);
  assert.equal(restored,fallback);
  assert.equal(fallback.focused,true);
  assert.equal(restoreInvoiceDialogFocus(opener),null);
});

test("focus restoration never targets a detached control",()=>{
  const detached=makeControl();
  detached.isConnected=false;
  const fallback=makeControl();
  assert.equal(restoreInvoiceDialogFocus(detached,fallback),fallback);
  assert.equal(fallback.focused,true);
  assert.equal(detached.focused,false);
});
