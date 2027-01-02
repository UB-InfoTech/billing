import test from "node:test";
import assert from "node:assert/strict";
import {getInvoiceBuilderShortcutAction} from "./invoiceBuilderKeyboard.js";

test("save keyboard shortcut supports Windows and Mac without hijacking Save As",()=>{
  assert.equal(getInvoiceBuilderShortcutAction({key:"s",ctrlKey:true}),"save");
  assert.equal(getInvoiceBuilderShortcutAction({key:"S",metaKey:true}),"save");
  assert.equal(getInvoiceBuilderShortcutAction({key:"s",ctrlKey:true,shiftKey:true}),null);
  assert.equal(getInvoiceBuilderShortcutAction({key:"s",ctrlKey:true,altKey:true}),null);
});

test("undo and redo keyboard shortcuts support Windows and Mac modifiers",()=>{
  assert.equal(getInvoiceBuilderShortcutAction({key:"z",ctrlKey:true}),"undo");
  assert.equal(getInvoiceBuilderShortcutAction({key:"z",metaKey:true}),"undo");
  assert.equal(getInvoiceBuilderShortcutAction({key:"z",metaKey:true,shiftKey:true}),"redo");
  assert.equal(getInvoiceBuilderShortcutAction({key:"y",ctrlKey:true}),"redo");
});

test("copy and delete shortcuts are mapped without stealing text field editing",()=>{
  assert.equal(getInvoiceBuilderShortcutAction({key:"d",ctrlKey:true}),"duplicate");
  assert.equal(getInvoiceBuilderShortcutAction({key:"Delete"}),"delete");
  assert.equal(getInvoiceBuilderShortcutAction({key:"Backspace"}),"delete");
});

test("arrow keys nudge gently and Shift provides a larger movement",()=>{
  assert.deepEqual(getInvoiceBuilderShortcutAction({key:"ArrowRight"}),{type:"nudge",dx:1,dy:0,step:0.25});
  assert.deepEqual(getInvoiceBuilderShortcutAction({key:"ArrowUp",shiftKey:true}),{type:"nudge",dx:0,dy:-1,step:1});
  assert.deepEqual(getInvoiceBuilderShortcutAction({key:"ArrowLeft"},{snapToGrid:true}),{type:"nudge",dx:-1,dy:0,step:2});
});

test("Escape cancels only an active canvas move, resize or marquee selection",()=>{
  assert.equal(getInvoiceBuilderShortcutAction({key:"Escape"}),null);
  assert.equal(getInvoiceBuilderShortcutAction({key:"Escape"},{isDragging:false}),null);
  assert.equal(getInvoiceBuilderShortcutAction({key:"Escape"},{isDragging:true}),"cancel-drag");
  assert.equal(getInvoiceBuilderShortcutAction({key:"Escape",altKey:true},{isDragging:true}),null);
});

test("unsupported, Alt-modified and unrelated shortcuts are ignored",()=>{
  assert.equal(getInvoiceBuilderShortcutAction({key:"ArrowLeft",altKey:true}),null);
  assert.equal(getInvoiceBuilderShortcutAction({key:"x"}),null);
  assert.equal(getInvoiceBuilderShortcutAction({key:"d"}),null);
});
