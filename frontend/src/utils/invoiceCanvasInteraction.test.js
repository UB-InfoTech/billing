import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {canStartInvoiceBlockDrag,getInvoicePointerDragThreshold,getInvoiceBlockSelectionMode} from "./invoiceCanvasInteraction.js";

test("Escape cancels the active canvas pointer interaction and ignores nested dialogs",()=>{
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  assert.ok(builder.includes("const activeDialog=event.target?.closest?."));
  assert.ok(builder.includes('[role="dialog"],[role="alertdialog"]'));
  assert.ok(builder.includes("if(activeDialog&&activeDialog!==builderOverlay)return;"));
  assert.ok(builder.includes("const isActiveCanvasDrag=Boolean(shortcuts.isDragging);"));
  assert.ok(builder.includes('if(!builderOverlay&&!(event.key==="Escape"&&isActiveCanvasDrag))return;'));
  assert.ok(builder.includes("isDragging:shortcuts.isDragging"));
  assert.ok(builder.includes("isDragging:Boolean(draggingRef.current||marqueeRef.current)"));
  assert.ok(builder.includes("if(active)cancelBlockDrag({pointerId:active.pointerId});"));
  assert.ok(builder.includes("<kbd>Esc</kbd> Cancel a move, resize or selection"));
  assert.ok(builder.includes("onPointerCancel={cancelBlockDrag}"));
});

test("touch selection and page scrolling do not start an element drag by default",()=>{
  assert.equal(canStartInvoiceBlockDrag("touch",false),false);
});

test("touch dragging is available after the user explicitly enables Move elements",()=>{
  assert.equal(canStartInvoiceBlockDrag("touch",true),true);
});

test("mouse and pen dragging remain directly available",()=>{
  assert.equal(canStartInvoiceBlockDrag("mouse",false),true);
  assert.equal(canStartInvoiceBlockDrag("pen",false),true);
  assert.equal(canStartInvoiceBlockDrag(undefined,false),true);
});

test("touch drags use a larger movement threshold to avoid accidental nudges",()=>{
  assert.equal(getInvoicePointerDragThreshold("touch"),5);
});

test("mouse and pen drags remain precise",()=>{
  assert.equal(getInvoicePointerDragThreshold("mouse"),1.5);
  assert.equal(getInvoicePointerDragThreshold("pen"),1.5);
});

test("group resize handles keep a practical touch target on mobile",()=>{
  const styles=readFileSync(new URL("../components/InvoicePrintBuilder.css",import.meta.url),"utf8");
  assert.ok(styles.includes(".invoice-builder-group-resize-overlay .invoice-builder-resize-handle{width:28px;height:28px}"));
});

test("selected element editing controls appear before imported reference tools",()=>{
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  const editControls=builder.indexOf('className="invoice-builder-quick-geometry"');
  const referenceTools=builder.indexOf('className="invoice-builder-import-guide-heading"');
  assert.ok(editControls>=0,"selected element controls should be present");
  assert.ok(referenceTools>=0,"imported reference tools should remain available");
  assert.ok(editControls<referenceTools,"editing controls should come before the imported reference guide");
});

test("mobile multi-select mode allows tap selection without keyboard modifiers",()=>{
  assert.equal(getInvoiceBlockSelectionMode({multiSelectMode:true}),"toggle");
});

test("single selection remains the default and keyboard modifiers still enable multi-selection",()=>{
  assert.equal(getInvoiceBlockSelectionMode({}),"single");
  assert.equal(getInvoiceBlockSelectionMode({shiftKey:true}),"toggle");
  assert.equal(getInvoiceBlockSelectionMode({ctrlKey:true}),"toggle");
  assert.equal(getInvoiceBlockSelectionMode({metaKey:true}),"toggle");
});
test("mobile multi-select control is touch-sized and hidden outside the mobile editor",()=>{
  const styles=readFileSync(new URL("../components/InvoicePrintBuilder.css",import.meta.url),"utf8");
  assert.ok(styles.includes(".invoice-builder-touch-multi-select-toggle,"));
  assert.ok(styles.includes(".invoice-builder-touch-multi-select-toggle,\n  .invoice-builder-touch-selection-finish{"));
  assert.ok(styles.includes("min-height:42px;"));
});

test("mobile multi-selection offers a direct handoff to edit the selected group",()=>{
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  const finishButton=builder.indexOf('className="invoice-builder-touch-selection-finish"');
  const selectionFinish=builder.indexOf('onClick={()=>switchMobilePanel("settings")}',finishButton);
  assert.ok(finishButton>=0,"the mobile selection finish action should be available");
  assert.ok(selectionFinish>finishButton,"finishing selection should open the edit panel through the shared mode reset");
  const resetHelper=builder.indexOf("const switchMobilePanel=panel=>{");
  const stopMoving=builder.indexOf("setTouchMoveMode(false);",resetHelper);
  const stopSelecting=builder.indexOf("setMultiSelectMode(false);",resetHelper);
  const changePanel=builder.indexOf("setMobilePanel(panel);",resetHelper);
  assert.ok(resetHelper>=0&&stopMoving>resetHelper&&stopSelecting>stopMoving&&changePanel>stopSelecting,
    "the shared panel transition must exit both temporary modes before changing panels");
  assert.ok(builder.includes("Edit {selectedBlocks.length} selected"),"the action should show how many elements are selected");
});

test("mobile selection finish action has a usable touch target",()=>{
  const styles=readFileSync(new URL("../components/InvoicePrintBuilder.css",import.meta.url),"utf8");
  const finishRule=styles.slice(styles.indexOf(".invoice-builder-touch-selection-finish{"),styles.indexOf(".invoice-builder-touch-selection-finish{")+500);
  assert.ok(finishRule.includes("min-height:42px;"));
  assert.ok(finishRule.includes("touch-action:manipulation;"));
});
