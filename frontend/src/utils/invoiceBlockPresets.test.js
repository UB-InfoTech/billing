import test from "node:test";
import assert from "node:assert/strict";
import {getInvoiceBlockPositionPresetPatch,getInvoiceTextFitHeightPatch} from "./invoiceBlockPresets.js";

const block={id:"title",x:30,y:30,w:20,h:10};

test("page position presets place the element in all nine page areas",()=>{
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"top-left"),{x:5,y:5});
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"top-center"),{x:40,y:5});
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"top-right"),{x:75,y:5});
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"middle-left"),{x:5,y:45});
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"center"),{x:40,y:45});
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"middle-right"),{x:75,y:45});
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"bottom-left"),{x:5,y:85});
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"bottom-center"),{x:40,y:85});
  assert.deepEqual(getInvoiceBlockPositionPresetPatch(block,"bottom-right"),{x:75,y:85});
});

test("position presets do not change element dimensions",()=>{
  const patch=getInvoiceBlockPositionPresetPatch(block,"bottom-right");
  assert.equal(patch.w,undefined);
  assert.equal(patch.h,undefined);
  assert.equal(block.w,20);
  assert.equal(block.h,10);
});

test("large blocks stay inside page bounds",()=>{
  assert.deepEqual(getInvoiceBlockPositionPresetPatch({x:0,y:0,w:98,h:99},"bottom-right"),{x:2,y:1});
});

test("invalid presets and geometry are ignored",()=>{
  assert.equal(getInvoiceBlockPositionPresetPatch(block,"outside"),null);
  assert.equal(getInvoiceBlockPositionPresetPatch(null,"center"),null);
  assert.equal(getInvoiceBlockPositionPresetPatch({x:0,y:0,w:0,h:10},"center"),null);
  assert.equal(getInvoiceBlockPositionPresetPatch({x:NaN,y:0,w:10,h:10},"center"),null);
});

test("text box fit expands only the height based on measured overflow",()=>{
  const patch=getInvoiceTextFitHeightPatch({x:20,y:20,w:40,h:10,fontSize:14},{overflowPx:20,canvasHeight:1000});
  assert.deepEqual(patch,{h:12.8,changed:true,capped:false});
  assert.equal(patch.fontSize,undefined);
});

test("text box fit leaves content that already fits unchanged",()=>{
  assert.deepEqual(
    getInvoiceTextFitHeightPatch({x:10,y:10,h:20},{overflowPx:1,canvasHeight:1000}),
    {h:20,changed:false,capped:false}
  );
});

test("text box fit never expands beyond the bottom page boundary",()=>{
  const patch=getInvoiceTextFitHeightPatch({x:20,y:90,h:8},{overflowPx:80,canvasHeight:1000});
  assert.deepEqual(patch,{h:10,changed:true,capped:true});
});

test("text box fit rejects invalid measurements and geometry",()=>{
  assert.equal(getInvoiceTextFitHeightPatch(null,{overflowPx:10,canvasHeight:1000}),null);
  assert.equal(getInvoiceTextFitHeightPatch({y:10,h:10},{overflowPx:10,canvasHeight:0}),null);
  assert.equal(getInvoiceTextFitHeightPatch({y:10,h:10},{overflowPx:-1,canvasHeight:1000}),null);
});
