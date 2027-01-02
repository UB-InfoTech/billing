import test from "node:test";
import assert from "node:assert/strict";
import {getInvoiceCanvasScaleSettings,getInvoiceCanvasZoomForMode} from "./invoiceCanvasScale.js";

test("narrow desktop workspaces scale the page down instead of forcing a full-width horizontal scroll",()=>{
  const scale=getInvoiceCanvasScaleSettings(420,794,{isMobile:false,orientation:"portrait"});
  assert.equal(scale.fitScale,420/794);
  assert.equal(scale.readableScale,0.82);
  assert.ok(scale.readableScale<1);
  assert.ok(scale.readableScale>scale.fitScale);
});

test("desktop pages use the available width when it remains comfortably readable",()=>{
  const scale=getInvoiceCanvasScaleSettings(700,794,{isMobile:false,orientation:"portrait"});
  assert.equal(scale.fitScale,700/794);
  assert.equal(scale.readableScale,700/794);
});

test("desktop landscape uses its own readable minimum",()=>{
  const scale=getInvoiceCanvasScaleSettings(500,1123,{isMobile:false,orientation:"landscape"});
  assert.equal(scale.fitScale,500/1123);
  assert.equal(scale.readableScale,0.68);
});

test("mobile portrait keeps readable text and offers fit width as a separate option",()=>{
  const scale=getInvoiceCanvasScaleSettings(360,794,{isMobile:true,orientation:"portrait"});
  assert.equal(scale.fitScale,360/794);
  assert.equal(scale.readableScale,0.76);
  assert.ok(scale.readableScale>scale.fitScale);
});

test("mobile landscape uses a stable readable floor without forcing the full page into a tiny view",()=>{
  const scale=getInvoiceCanvasScaleSettings(360,1123,{isMobile:true,orientation:"landscape"});
  assert.equal(scale.fitScale,360/1123);
  assert.equal(scale.readableScale,0.62);
  assert.ok(scale.readableScale>scale.fitScale);
});

test("wide mobile viewports use the larger natural scale",()=>{
  const scale=getInvoiceCanvasScaleSettings(900,794,{isMobile:true,orientation:"portrait"});
  assert.deepEqual(scale,{fitScale:1,readableScale:1});
});

test("invalid sizes fall back to safe dimensions and a readable desktop scale",()=>{
  assert.deepEqual(
    getInvoiceCanvasScaleSettings(0,0,{isMobile:false}),
    {fitScale:320/794,readableScale:0.82}
  );
});


test("mobile auto zoom fits the full invoice page to the available width",()=>{
  const scale=getInvoiceCanvasScaleSettings(336,794,{isMobile:true,orientation:"portrait"});
  const zoom=getInvoiceCanvasZoomForMode(scale,"auto",true);
  assert.ok(Math.abs(scale.readableScale*zoom-scale.fitScale)<0.000001);
});

test("desktop auto zoom keeps the readable canvas size",()=>{
  const scale=getInvoiceCanvasScaleSettings(420,794,{isMobile:false,orientation:"portrait"});
  assert.equal(getInvoiceCanvasZoomForMode(scale,"auto",false),1);
});

test("explicit fit and readable modes remain available on mobile",()=>{
  const scale=getInvoiceCanvasScaleSettings(336,794,{isMobile:true,orientation:"portrait"});
  assert.equal(getInvoiceCanvasZoomForMode(scale,"fit",true),scale.fitScale/scale.readableScale);
  assert.equal(getInvoiceCanvasZoomForMode(scale,"readable",true),1);
});

test("manual zoom is preserved when the viewport is resized",()=>{
  const scale=getInvoiceCanvasScaleSettings(320,794,{isMobile:true,orientation:"portrait"});
  assert.equal(getInvoiceCanvasZoomForMode(scale,"custom",true),null);
});

test("invalid zoom measurements do not replace a user's current zoom",()=>{
  assert.equal(getInvoiceCanvasZoomForMode({fitScale:0,readableScale:0.76},"auto",true),null);
});


test("mobile landscape auto zoom also fits the full page to the available width",()=>{
  const scale=getInvoiceCanvasScaleSettings(336,1123,{isMobile:true,orientation:"landscape"});
  const zoom=getInvoiceCanvasZoomForMode(scale,"auto",true);
  assert.ok(Math.abs(scale.readableScale*zoom-scale.fitScale)<0.000001);
});
