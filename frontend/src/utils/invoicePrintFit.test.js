import test from "node:test";
import assert from "node:assert/strict";
import { estimateInvoiceTextOverflow, getInvoiceMarginWarnings, getInvoicePrintGeometry, segmentInvoiceTextGraphemes } from "./invoicePrintFit.js";

test("text-fit warnings expose an actionable fix only when a safe font size is estimated", () => {
  const [warning] = estimateInvoiceTextOverflow([
    { id: "customer-name", type: "text", text: "A very long customer name that needs multiple lines", x: 0, y: 0, w: 8, h: 8, fontSize: 14 }
  ]);
  assert.ok(warning);
  assert.equal(warning.fixAction, "fit-text");
  assert.equal(warning.fixable, true);
  assert.ok(warning.suggestedFontSize >= 6);
  assert.ok(warning.suggestedFontSize < 14);
});

test("Odia text uses full-width grapheme estimates in pre-print overflow warnings",()=>{
  const [warning]=estimateInvoiceTextOverflow([
    {id:"odia-description",type:"text",text:"ଓଡ଼ିଆ".repeat(8),x:0,y:0,w:27,h:1.5,fontSize:10}
  ]);
  assert.ok(warning,"a narrow Odia text box should be flagged before printing");
  assert.equal(warning.blockId,"odia-description");
  assert.match(warning.detail,/estimated to need 2 lines/);
  assert.equal(warning.fixable,true,
    "a smaller estimated font size may fit, but the actual preview must still be rechecked");

  assert.deepEqual(estimateInvoiceTextOverflow([
    {id:"latin-control",type:"text",text:"ODIA".repeat(8),x:0,y:0,w:27,h:1.5,fontSize:10}
  ]),[],"the same box should fit the narrower Latin control text");
});

test("margin warnings distinguish safe one-click corrections from unsupported settings", () => {
  const invalid = getInvoiceMarginWarnings("A4", "portrait", { top: -2, right: 30, bottom: 2, left: 0 });
  const normalized = invalid.find(warning => warning.id === "invalid-print-margin");
  const safe = invalid.find(warning => warning.id === "printer-safe-margin");
  assert.equal(normalized.fixable, true);
  assert.deepEqual(normalized.normalizedMargins, { top: 0, right: 25, bottom: 2, left: 0 });
  assert.equal(safe.fixable, true);
  assert.deepEqual(safe.recommendedMargins, { top: 4, right: 25, bottom: 4, left: 4 });
  assert.equal(invalid.find(warning => warning.id === "unsupported-paper-size"), undefined);
});

test("unsupported paper and orientation are reported without unsafe automatic fixes", () => {
  const warnings = getInvoiceMarginWarnings("A3", "sideways", {});
  assert.equal(warnings.find(warning => warning.id === "unsupported-paper-size").fixable, false);
  assert.equal(warnings.find(warning => warning.id === "unsupported-page-orientation").fixable, false);
});

test("text boxes too small to fit at the minimum font size do not offer an unsafe fix",()=>{
  const [warning]=estimateInvoiceTextOverflow([
    {id:"tiny-box",type:"text",text:"A very long customer name that needs multiple lines",x:0,y:0,w:8,h:2,fontSize:14}
  ]);
  assert.ok(warning);
  assert.equal(warning.fixable,false);
  assert.equal(warning.fixAction,undefined);
  assert.equal(warning.suggestedFontSize,null);
});

test("margin validation safely handles null, arrays and blank or non-numeric persisted values", () => {
  assert.doesNotThrow(() => getInvoiceMarginWarnings("A4", "portrait", null));
  assert.doesNotThrow(() => getInvoiceMarginWarnings("A4", "portrait", ["bad"]));
  const warnings = getInvoiceMarginWarnings("A5", "landscape", {
    top: "", right: "not-a-number", bottom: null, left: 3
  });
  const invalid = warnings.find(warning => warning.id === "invalid-print-margin");
  assert.ok(invalid, "malformed persisted margins should be visible as a settings warning");
  assert.equal(invalid.fixable, true);
  assert.deepEqual(invalid.normalizedMargins, { top: 0, right: 0, bottom: 0, left: 3 });
  assert.ok(warnings.some(warning => warning.id === "printer-safe-margin"));
});

test("non-scalar margin values are rejected and safely normalized instead of being coerced", () => {
  const warnings = getInvoiceMarginWarnings("A4", "portrait", {
    top: true, right: [5], bottom: { value: 3 }, left: "6"
  });
  const invalid = warnings.find(warning => warning.id === "invalid-print-margin");
  assert.ok(invalid, "booleans, arrays and objects are not valid margin measurements");
  assert.deepEqual(invalid.normalizedMargins, {
    top: 0, right: 0, bottom: 0, left: 6
  });
  assert.deepEqual(
    getInvoicePrintGeometry("A4", "portrait", { top: true, right: [5], bottom: { value: 3 }, left: "6" }).margins,
    { top: 0, right: 0, bottom: 0, left: 6 }
  );
});

test("numeric zero margins remain valid and are only offered the printer-safe suggestion", () => {
  const warnings = getInvoiceMarginWarnings("A4", "portrait", {
    top: 0, right: 0, bottom: 0, left: 0
  });
  assert.equal(warnings.some(warning => warning.id === "invalid-print-margin"), false);
  const safe = warnings.find(warning => warning.id === "printer-safe-margin");
  assert.ok(safe);
  assert.deepEqual(safe.recommendedMargins, { top: 4, right: 4, bottom: 4, left: 4 });
});


test("print geometry safely normalizes malformed persisted margin containers", () => {
  const fromNull = getInvoicePrintGeometry("A4", "portrait", null);
  const fromArray = getInvoicePrintGeometry("A5", "landscape", ["invalid"]);
  const fromMalformedValues = getInvoicePrintGeometry("A4", "portrait", {
    top: "", right: "not-a-number", bottom: -3, left: 30
  });

  assert.deepEqual(fromNull.margins, { top: 0, right: 0, bottom: 0, left: 0 });
  assert.deepEqual(fromArray.margins, { top: 0, right: 0, bottom: 0, left: 0 });
  assert.deepEqual(fromMalformedValues.margins, { top: 0, right: 0, bottom: 0, left: 25 });
  assert.equal(fromNull.widthMm, 210);
  assert.equal(fromNull.heightMm, 297);
  assert.equal(fromArray.widthMm, 210);
  assert.equal(fromArray.heightMm, 148);
});

test("Gujarati text preflight uses the selected browser font metrics when available",()=>{
  const measuredFonts=[];
  const measurementContext={
    font:"10px sans-serif",
    measureText(value){
      measuredFonts.push(this.font);
      const fontSize=Number(this.font.match(/([0-9.]+)px/)?.[1])||10;
      return {width:segmentInvoiceTextGraphemes(value).length*fontSize*0.1};
    }
  };
  const warnings=estimateInvoiceTextOverflow([{
    id:"gujarati-description",
    type:"text",
    text:Array.from({length:8},()=>"ગુજરાતી").join(" "),
    x:0,y:0,w:8,h:8,
    fontSize:14,
    fontFamily:'"Noto Sans Gujarati"'
  }],{},{
    pageSize:"A4",
    orientation:"portrait",
    measurementContext
  });
  assert.deepEqual(warnings,[],
    "the selected font's measured glyph widths should replace the conservative script-width estimate");
  assert.ok(measuredFonts.some(font=>font.includes("Noto Sans Gujarati")),
    "the selected font family must be used for canvas measurement");
});

test("text preflight reports its measurement method and safely falls back when canvas metrics are unavailable",()=>{
  const [warning]=estimateInvoiceTextOverflow([{
    id:"fallback-text",
    type:"text",
    text:"A long description with many words that needs additional lines",
    x:0,y:0,w:8,h:8,
    fontSize:14
  }],{},{
    pageSize:"A4",
    measurementContext:false
  });
  assert.ok(warning);
  assert.equal(warning.measurementMethod,"grapheme-estimate");
});

test("text preflight measures the selected italic font style",()=>{
  const measuredFonts=[];
  const measurementContext={
    font:"10px sans-serif",
    measureText(value){
      measuredFonts.push(this.font);
      return {width:segmentInvoiceTextGraphemes(value).length*7};
    }
  };
  const warnings=estimateInvoiceTextOverflow([{
    id:"italic-heading",
    type:"text",
    text:"Italic invoice heading",
    x:0,y:0,w:95,h:30,
    fontSize:14,
    fontFamily:"Georgia",
    italic:true
  }],{},{pageSize:"A4",measurementContext});
  assert.deepEqual(warnings,[]);
  assert.ok(measuredFonts.some(font=>font.startsWith("italic ")&&font.includes("Georgia")),
    "canvas measurement must mirror the editor's italic font style");
});

test("long unbroken words wrap at grapheme boundaries like the invoice renderer",()=>{
  const measurementContext={
    font:"10px sans-serif",
    measureText(value){
      const fontSize=Number(this.font.match(/([0-9.]+)px/)?.[1])||10;
      return {width:segmentInvoiceTextGraphemes(value).length*fontSize*0.5};
    }
  };
  const block={
    id:"unbroken-reference",
    type:"text",
    text:"UnbrokenReferenceCodeWithNoSpaces",
    x:0,y:0,w:8,h:100,
    fontSize:14,
    fontFamily:"Arial",
    padding:0
  };
  assert.deepEqual(
    estimateInvoiceTextOverflow([block],{},{pageSize:"A4",measurementContext}),
    [],
    "a long token should wrap across grapheme boundaries when the box has enough height"
  );
  assert.deepEqual(
    estimateInvoiceTextOverflow([block],{},{pageSize:"A4",measurementContext:false}),
    [],
    "the fallback estimator must follow the same overflow-wrap:anywhere behavior"
  );
});

test("a single grapheme wider than the text box is reported as horizontal overflow",()=>{
  const measurementContext={
    font:"10px sans-serif",
    measureText(value){
      const fontSize=Number(this.font.match(/([0-9.]+)px/)?.[1])||10;
      return {width:segmentInvoiceTextGraphemes(value).length*fontSize*0.7};
    }
  };
  const block={
    id:"wide-single-glyph",
    type:"text",
    text:"M",
    x:0,y:0,w:0.1,h:100,
    fontSize:14,
    fontFamily:"Arial",
    padding:0
  };
  for(const options of [{measurementContext},{measurementContext:false}]){
    const [warning]=estimateInvoiceTextOverflow([block],{},{pageSize:"A4",...options});
    assert.ok(warning,"a single glyph cannot be split further and must be reported");
    assert.deepEqual(warning.axes,["width"]);
    assert.equal(warning.fixable,false,
      "a one-click font reduction must not be offered if even the minimum size cannot fit");
  }
});

test("CJK text retains natural grapheme line breaks in the browser text-fit estimate",()=>{
  const measurementContext={
    font:"10px sans-serif",
    measureText(value){
      const fontSize=Number(this.font.match(/([0-9.]+)px/)?.[1])||10;
      return {width:segmentInvoiceTextGraphemes(value).length*fontSize*0.5};
    }
  };
  const warnings=estimateInvoiceTextOverflow([{
    id:"cjk-description",
    type:"text",
    text:"漢字仮名".repeat(8),
    x:0,y:0,w:8,h:8,
    fontSize:14,
    fontFamily:"Arial"
  }],{},{pageSize:"A4",measurementContext});
  assert.deepEqual(warnings,[],
    "CJK text should wrap at its natural grapheme line-break opportunities");
});

test("browser text-fit measures growing Gujarati shaped runs instead of summing isolated glyph widths",()=>{
  const measuredRuns=[];
  const measurementContext={
    font:"10px sans-serif",
    measureText(value){
      measuredRuns.push(value);
      const graphemeCount=segmentInvoiceTextGraphemes(value).length;
      if(graphemeCount===1)return {width:6};
      if(value==="કષ")return {width:9};
      return {width:graphemeCount*6};
    }
  };
  const warnings=estimateInvoiceTextOverflow([{
    id:"shaped-gujarati-run",
    type:"text",
    text:"કષકષ",
    x:0,y:0,w:1.3,h:100,
    fontSize:10,
    fontFamily:"Noto Sans Gujarati",
    padding:0
  }],{},{pageSize:"A4",measurementContext});
  assert.deepEqual(warnings,[],
    "the shaped pair fits the measured line and the remaining run can wrap onto another line");
  assert.ok(measuredRuns.includes("કષ"),
    "the browser must measure the growing shaped text run rather than add isolated grapheme widths");
});

test("text preflight subtracts the actual border inset from both text-box dimensions",()=>{
  const measurementContext={
    font:"10px sans-serif",
    measureText(value){
      const fontSize=Number(this.font.match(/([0-9.]+)px/)?.[1])||10;
      return {width:segmentInvoiceTextGraphemes(value).length*fontSize*0.5};
    }
  };
  const block={
    id:"bordered-text",
    type:"text",
    text:"abcdefghij",
    x:0,y:0,w:10.5,h:3.4,
    fontSize:14,
    fontFamily:"Arial",
    padding:0
  };
  const withoutBorder=estimateInvoiceTextOverflow([block],{},{pageSize:"A4",measurementContext});
  const withBorder=estimateInvoiceTextOverflow([{...block,borderWidth:6}],{},{pageSize:"A4",measurementContext});
  assert.deepEqual(withoutBorder,[],
    "without the border the selected text run should fit on one line");
  assert.equal(withBorder.length,1,
    "the configured 6 px border on each side reduces the text width enough to wrap the text");
  assert.deepEqual(withBorder[0].axes,["height"]);
  assert.match(withBorder[0].detail,/estimated to need 2 lines/,
    "the border's horizontal inset must make the same text wrap onto a second line");
  assert.equal(withBorder[0].measurementMethod,"browser-canvas");

  const heightBlock={...block,id:"bordered-height",text:"A",w:50,h:2};
  assert.deepEqual(
    estimateInvoiceTextOverflow([heightBlock],{},{pageSize:"A4",measurementContext}),
    [],
    "without a border the one-line text fits the available height"
  );
  const [heightWarning]=estimateInvoiceTextOverflow(
    [{...heightBlock,borderWidth:6}],{},{pageSize:"A4",measurementContext}
  );
  assert.ok(heightWarning,"the border's vertical inset must also be included");
  assert.deepEqual(heightWarning.axes,["height"]);
});
