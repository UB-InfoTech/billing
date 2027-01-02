import test from "node:test";
import assert from "node:assert/strict";
import { analyzeInvoiceLayout, applySafeInvoiceLayoutFixes, buildInvoiceLayoutOptimizationSuggestions, buildInvoiceRenderedLayoutOptimizationSuggestions, buildInvoiceLayoutOptimizationPlanPreview, buildInvoiceColumnOptimizationPreview, applyInvoiceLayoutOptimizationSuggestion, applyInvoiceLayoutOptimizationPlan } from "./invoiceLayoutQuality.js";
import { isInvoicePointerIdMatch, getInvoiceDragCancelSnapshot, getInvoiceGridSnapPosition, getInvoiceGroupGridSnapMove, getInvoiceBlockMeasurement, getInvoiceBlockMeasurementBounds, getInvoiceBlockMeasurementPatch } from "./invoiceBlockGeometry.js";
import { getInvoiceBuilderShortcutAction } from "./invoiceBuilderKeyboard.js";
import { INVOICE_DESIGN_PRESETS, createInvoiceDesignTemplate } from "./invoiceTemplateLibrary.js";
import { analyzeInvoicePagination, buildMeasuredPageRebalancePlan } from "./invoicePaginationHints.js";
import { analyzeRenderedInvoiceMetrics, measureRenderedInvoiceDocument, countRenderedTextLinesFromRects } from "./invoiceRenderedPrintCheck.js";
import {
  estimateInvoiceTextOverflow,
  segmentInvoiceTextGraphemes,
  getInvoiceMarginWarnings,
  getInvoicePrintGeometry,
  getInvoicePrintableAreaInset,
  isInvoiceBlockWithinPrintableArea
} from "./invoicePrintFit.js";


test("invoice grid snapping supports fine intervals and keeps blocks on the page", () => {
  assert.deepEqual(getInvoiceGridSnapPosition(10.8, 22.3, 20, 12, 1), {
    x: 11,
    y: 22,
    guides: { vertical: [11], horizontal: [22] }
  });
  assert.deepEqual(getInvoiceGridSnapPosition(98, 99, 12, 10, 0.5), {
    x: 88,
    y: 90,
    guides: { vertical: [88], horizontal: [90] }
  });
  assert.deepEqual(getInvoiceGridSnapPosition(10.2, 10.2, 10, 10, 0), {
    x: 10,
    y: 10,
    guides: { vertical: [10], horizontal: [10] }
  });
});

test("group grid snapping aligns the absolute group bounds without changing its shape", () => {
  const result = getInvoiceGroupGridSnapMove([
    { id: "one", x: 10.3, y: 11.2, w: 10, h: 6 },
    { id: "two", x: 24.7, y: 20.7, w: 8, h: 8 }
  ], 0.8, -0.4, 2);
  assert.deepEqual(result, {
    deltaX: 1.6999999999999993,
    deltaY: -1.1999999999999993,
    guides: { vertical: [12], horizontal: [10] }
  });

  assert.deepEqual(getInvoiceGroupGridSnapMove([
    { id: "one", x: 10, y: 10, w: 5, h: 5 },
    { id: "two", x: 20, y: 20, w: 5, h: 5 }
  ], 1, 1, 0.5).guides, {
    vertical: [11],
    horizontal: [11]
  });
});

test("invoice element measurements display millimetres from the printable area", () => {
  const block = { x: 10, y: 12.5, w: 40, h: 25 };
  assert.equal(getInvoiceBlockMeasurement(block, "x", 202, 289), 20.2);
  assert.equal(getInvoiceBlockMeasurement(block, "y", 202, 289), 36.1);
  assert.equal(getInvoiceBlockMeasurement(block, "w", 202, 289), 80.8);
  assert.equal(getInvoiceBlockMeasurement(block, "h", 202, 289), 72.3);
  assert.equal(getInvoiceBlockMeasurement(block, "unknown", 202, 289), null);
});

test("page-map marks only elements that extend beyond the printable area",()=>{
  assert.equal(isInvoiceBlockWithinPrintableArea({x:0,y:0,w:100,h:100}),true);
  assert.equal(isInvoiceBlockWithinPrintableArea({x:-0.001,y:0,w:50,h:50}),true);
  assert.equal(isInvoiceBlockWithinPrintableArea({x:-0.01,y:0,w:50,h:50}),false);
  assert.equal(isInvoiceBlockWithinPrintableArea({x:95,y:10,w:5.01,h:10}),false);
  assert.equal(isInvoiceBlockWithinPrintableArea({x:10,y:95,w:10,h:5.01}),false);
  assert.equal(isInvoiceBlockWithinPrintableArea({x:10,y:10,w:0,h:5}),false);
  assert.equal(isInvoiceBlockWithinPrintableArea({x:10,y:10,w:"invalid",h:5}),false);
  assert.equal(isInvoiceBlockWithinPrintableArea({x:-0.1,y:0,w:50,h:50},0.2),true);
});

test("page-map printable area follows A4, A5 and landscape print margins", () => {
  assert.deepEqual(getInvoicePrintableAreaInset("A4","portrait",{
    top:4,right:2,bottom:5,left:6
  }),{
    top:"1.3468%",
    right:"0.9524%",
    bottom:"1.6835%",
    left:"2.8571%"
  });
  assert.deepEqual(getInvoicePrintableAreaInset("A4","landscape",{
    top:5,right:3,bottom:10,left:2
  }),{
    top:"2.3810%",
    right:"1.0101%",
    bottom:"4.7619%",
    left:"0.6734%"
  });
  assert.deepEqual(getInvoicePrintableAreaInset("A5","portrait",{
    top:4,right:4,bottom:4,left:4
  }),{
    top:"1.9048%",
    right:"2.7027%",
    bottom:"1.9048%",
    left:"2.7027%"
  });
  assert.deepEqual(getInvoicePrintableAreaInset("A4","portrait",{
    top:80,right:-4,bottom:"invalid",left:0
  }),{
    top:"8.4175%",
    right:"0.0000%",
    bottom:"0.0000%",
    left:"0.0000%"
  });
});

test("physical measurement bounds keep elements inside the printable page", () => {
  const block = { x: 25, y: 20, w: 40, h: 30 };
  assert.deepEqual(getInvoiceBlockMeasurementBounds(block, "x", 200, 280), {
    min: 0,
    max: 120
  });
  assert.deepEqual(getInvoiceBlockMeasurementBounds(block, "w", 200, 280), {
    min: 6,
    max: 150
  });
  assert.deepEqual(getInvoiceBlockMeasurementBounds(block, "h", 200, 280), {
    min: 5.6,
    max: 224
  });
});

test("physical measurement edits convert back to percentages and clamp safely", () => {
  const block = { x: 25, y: 20, w: 40, h: 30 };
  assert.deepEqual(getInvoiceBlockMeasurementPatch(block, "x", 500, 200, 280), {
    x: 60
  });
  assert.deepEqual(getInvoiceBlockMeasurementPatch(block, "w", 500, 200, 280), {
    w: 75
  });
  assert.deepEqual(getInvoiceBlockMeasurementPatch(block, "w", 0, 200, 280), {
    w: 3
  });
  assert.deepEqual(getInvoiceBlockMeasurementPatch(block, "h", 500, 200, 280), {
    h: 80
  });
  assert.equal(getInvoiceBlockMeasurementPatch(block, "y", "not-a-number", 200, 280), null);
  assert.equal(getInvoiceBlockMeasurementPatch(block, "unknown", 10, 200, 280), null);
  assert.equal(getInvoiceBlockMeasurementPatch(block, "x", 10, 0, 280), null);
});

test("invoice arrow-key movement uses the selected grid interval", () => {
  assert.deepEqual(getInvoiceBuilderShortcutAction({ key: "ArrowRight" }, {
    snapToGrid: true,
    snapGridStep: 0.5
  }), { type: "nudge", dx: 1, dy: 0, step: 0.5 });
  assert.deepEqual(getInvoiceBuilderShortcutAction({ key: "ArrowLeft", shiftKey: true }, {
    snapToGrid: false,
    snapGridStep: 4
  }), { type: "nudge", dx: -1, dy: 0, step: 1 });
});

test("canvas pointer gestures ignore events owned by another pointer", () => {
  assert.equal(isInvoicePointerIdMatch(7, 7), true);
  assert.equal(isInvoicePointerIdMatch(7, 8), false);
  assert.equal(isInvoicePointerIdMatch(null, 8), true);
  assert.equal(isInvoicePointerIdMatch(undefined, 8), true);
});

test("cancelled canvas drags restore the pre-gesture design and history snapshot", () => {
  const initialDesign = { templates: [{ id: "invoice", blocks: [{ id: "title", x: 10, y: 15 }] }] };
  const initialHistory = { past: [{ id: "before" }], future: [{ id: "redo" }] };
  const snapshot = getInvoiceDragCancelSnapshot({
    mode: "move",
    pointerId: 7,
    didMove: true,
    initialDesign,
    initialHistory
  });
  assert.equal(snapshot.design, initialDesign);
  assert.equal(snapshot.history, initialHistory);
});

test("unmoved drags and marquee selections do not create design rollback snapshots", () => {
  const initialDesign = { templates: [] };
  assert.equal(getInvoiceDragCancelSnapshot({
    mode: "move",
    didMove: false,
    initialDesign,
    initialHistory: { past: [] }
  }), null);
  assert.equal(getInvoiceDragCancelSnapshot({
    mode: "resize",
    didMove: true,
    initialDesign: null,
    initialHistory: { past: [] }
  }), null);
  assert.equal(getInvoiceDragCancelSnapshot({
    mode: "marquee",
    didMove: true,
    initialDesign,
    initialHistory: { past: [] }
  }), null);
  assert.equal(getInvoiceDragCancelSnapshot(null), null);
});

test("A4 and A5 geometry respects portrait and landscape orientation", () => {
  assert.deepEqual(
    [getInvoicePrintGeometry("A4", "portrait").widthMm, getInvoicePrintGeometry("A4", "portrait").heightMm],
    [210, 297]
  );
  assert.deepEqual(
    [getInvoicePrintGeometry("A4", "landscape").widthMm, getInvoicePrintGeometry("A4", "landscape").heightMm],
    [297, 210]
  );
  assert.deepEqual(
    [getInvoicePrintGeometry("A5", "portrait").widthMm, getInvoicePrintGeometry("A5", "portrait").heightMm],
    [148, 210]
  );
  assert.deepEqual(
    [getInvoicePrintGeometry("A5", "landscape").widthMm, getInvoicePrintGeometry("A5", "landscape").heightMm],
    [210, 148]
  );
});

test("print geometry clamps margins and keeps a positive content area", () => {
  const geometry = getInvoicePrintGeometry("A5", "portrait", {
    top: -4,
    right: 40,
    bottom: 4,
    left: 4
  });
  assert.deepEqual(geometry.margins, { top: 0, right: 25, bottom: 4, left: 4 });
  assert.ok(geometry.contentWidthMm > 0);
  assert.ok(geometry.contentHeightMm > 0);
});

test("printer-safe margin warning includes a one-click recommendation", () => {
  const warning = getInvoiceMarginWarnings("A4", "portrait", {
    top: 0,
    right: 2,
    bottom: 4,
    left: 4
  }).find(issue => issue.id === "printer-safe-margin");
  assert.ok(warning);
  assert.equal(warning.fixAction, "set-printer-safe-margins");
  assert.deepEqual(warning.recommendedMargins, { top: 4, right: 4, bottom: 4, left: 4 });
});

test("printer-safe margin recommendation never reduces an intentional larger margin", () => {
  const warning = getInvoiceMarginWarnings("A4", "portrait", {
    top: 8, right: 2, bottom: 12, left: 0
  }).find(issue => issue.id === "printer-safe-margin");
  assert.ok(warning);
  assert.deepEqual(warning.recommendedMargins, { top: 8, right: 4, bottom: 12, left: 4 });
});

test("invalid saved margins expose normalized values without changing the design", () => {
  const warning = getInvoiceMarginWarnings("A5", "portrait", {
    top: -2,
    right: 30,
    bottom: "not-a-number",
    left: 4
  }).find(issue => issue.id === "invalid-print-margin");
  assert.ok(warning);
  assert.equal(warning.fixAction, "normalize-print-margins");
  assert.deepEqual(warning.normalizedMargins, { top: 0, right: 25, bottom: 0, left: 4 });
});

test("text overflow offers the largest estimated font size that fits", () => {
  const block = {
    id: "business-address",
    type: "text",
    label: "Business address",
    text: "A very long customer address with multiple descriptive words that should wrap onto several lines",
    x: 0,
    y: 0,
    w: 20,
    h: 4,
    fontSize: 16,
    lineHeight: 1.25,
    letterSpacing: 0,
    padding: 0,
    visible: true
  };
  const [warning] = estimateInvoiceTextOverflow([block], {}, {
    pageSize: "A4",
    orientation: "portrait",
    printMargins: {}
  });
  assert.ok(warning);
  assert.equal(warning.fixAction, "fit-text");
  assert.ok(warning.suggestedFontSize >= 6);
  assert.ok(warning.suggestedFontSize < block.fontSize);
  assert.match(warning.detail, /px is estimated to fit/);
  assert.equal(block.fontSize, 16, "estimation must not mutate the saved design");
});

test("text fit treats joined emoji as one visible grapheme instead of several code points", () => {
  const block = {
    id: "emoji-description",
    type: "text",
    text: "👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦",
    x: 0,
    y: 0,
    w: 4,
    h: 2,
    fontSize: 10,
    lineHeight: 1.25,
    padding: 0
  };
  assert.deepEqual(estimateInvoiceTextOverflow([block], {}, {
    pageSize: "A4",
    orientation: "portrait"
  }), [], "three joined family emoji fit as three visible symbols");
});

test("fallback invoice text segmentation preserves emoji and combining grapheme clusters", () => {
  assert.deepEqual(
    segmentInvoiceTextGraphemes("👨‍👩‍👧‍👦🇮🇳1\uFE0F\u20E3e\u0301", null),
    ["👨‍👩‍👧‍👦", "🇮🇳", "1\uFE0F\u20E3", "e\u0301"]
  );
});

test("text fit measures combining marks, keycaps and flag pairs as visible graphemes", () => {
  const blocks = [
    {
      id: "combining-mark",
      type: "text",
      text: "e\u0301",
      x: 0,
      y: 0,
      w: 0.7,
      h: 2,
      fontSize: 10,
      lineHeight: 1.25,
      padding: 0
    },
    {
      id: "keycap-emoji",
      type: "text",
      text: "1\uFE0F\u20E3",
      x: 0,
      y: 0,
      w: 0.7,
      h: 2,
      fontSize: 10,
      lineHeight: 1.25,
      padding: 0
    },
    {
      id: "flag-emoji",
      type: "text",
      text: "\u{1F1EE}\u{1F1F3}",
      x: 0,
      y: 0,
      w: 0.7,
      h: 2,
      fontSize: 10,
      lineHeight: 1.25,
      padding: 0
    }
  ];
  const warnings = estimateInvoiceTextOverflow(blocks, {}, {
    pageSize: "A4",
    orientation: "portrait",
    printMargins: { top: 4, right: 4, bottom: 4, left: 4 }
  });

  assert.deepEqual(
    warnings.map(warning => warning.blockId).sort(),
    blocks.map(block => block.id).sort()
  );
  warnings.forEach(warning => assert.match(warning.detail, /estimated to need 2 lines/));
});

test("text that cannot fit at the minimum size does not get an unsafe auto-fix", () => {
  const block = {
    id: "long-code",
    type: "text",
    text: "SUPERCALIFRAGILISTICEXPIALIDOCIOUSWITHOUTBREAKS",
    x: 0,
    y: 0,
    w: 2,
    h: 1,
    fontSize: 8,
    padding: 0
  };
  const [warning] = estimateInvoiceTextOverflow([block], {}, {
    pageSize: "A5",
    orientation: "portrait"
  });
  assert.ok(warning);
  assert.equal(warning.suggestedFontSize, null);
  assert.equal(warning.fixAction, undefined);
  assert.match(warning.detail, /Even at the 6 px minimum/);
});

test("hidden and empty text elements do not produce overflow warnings", () => {
  const warnings = estimateInvoiceTextOverflow([
    { id: "hidden", type: "text", text: "Long text", fontSize: 20, w: 1, h: 1, visible: false },
    { id: "empty", type: "text", text: "   ", fontSize: 20, w: 1, h: 1 }
  ], {});
  assert.deepEqual(warnings, []);
});

test("safe layout fixes clamp visible blocks and normalize item columns only", () => {
  const hidden = { id: "hidden", visible: false, x: -10, y: 120, w: 0, h: 0 };
  const source = [
    { id: "outside", type: "field", x: -5, y: 95, w: 20, h: 10 },
    {
      id: "items",
      type: "items_table",
      x: 0,
      y: 0,
      w: 100,
      h: 20,
      columns: [
        { key: "description", width: 70 },
        { key: "amount", width: 70 },
        { key: "hidden", width: 30, visible: false }
      ]
    },
    hidden
  ];
  const result = applySafeInvoiceLayoutFixes(source);
  assert.equal(result.changed, true);
  assert.deepEqual(
    { x: result.blocks[0].x, y: result.blocks[0].y, w: result.blocks[0].w, h: result.blocks[0].h },
    { x: 0, y: 90, w: 20, h: 10 }
  );
  const visibleColumnTotal = result.blocks[1].columns
    .filter(column => column.visible !== false)
    .reduce((sum, column) => sum + column.width, 0);
  assert.ok(Math.abs(visibleColumnTotal - 100) < 0.001);
  assert.equal(result.blocks[2], hidden, "hidden blocks must remain untouched");
  assert.equal(source[0].x, -5, "the original design must not be mutated");
});

test("missing page capacity is not treated as a measured zero", () => {
  const warnings = analyzeInvoicePagination([
    {
      pageNumber: 1,
      blocks: [{ id: "items-1", type: "items_table", rows: [{ itemNumber: 1, height: 20 }, { itemNumber: 2, height: 20 }] }]
    },
    {
      pageNumber: 2,
      blocks: [{ id: "items-2", type: "items_table", rows: [{ itemNumber: 3, height: 20 }] }]
    }
  ]);
  assert.equal(warnings.some(issue => issue.id === "final-page-unused-capacity-2"), false);
});

test("final-page balancing suggestions never skip an empty physical page", () => {
  const warnings = analyzeInvoicePagination([
    {
      pageNumber: 1,
      itemCapacityMm: 100,
      blocks: [{ id: "items-1", type: "items_table", rows: [
        { itemNumber: 1, height: 20 },
        { itemNumber: 2, height: 20 }
      ] }]
    },
    {
      pageNumber: 2,
      itemCapacityMm: 100,
      blocks: [{ id: "items-2", type: "items_table", rows: [] }]
    },
    {
      pageNumber: 3,
      itemCapacityMm: 100,
      blocks: [{ id: "items-3", type: "items_table", rows: [{ itemNumber: 3, height: 20 }] }]
    }
  ]);
  assert.equal(warnings.some(issue => issue.id === "final-page-unused-capacity-3"), false,
    "a row must not be suggested for movement across an intervening empty page");
});

test("dedicated expanded tall-item pages are not reported as orphan pages or balancing candidates",()=>{
 const pages=[
  {
   pageNumber:1,itemCapacityMm:60,
   blocks:[{id:"items-1",type:"items_table",rows:[
    {itemNumber:1,height:20,top:100,bottom:120},
    {itemNumber:2,height:20,top:120,bottom:140}
   ]}]
  },
  {
   pageNumber:2,expandedTableForItem:true,itemCapacityMm:180,
   blocks:[{id:"items-2",type:"items_table",rows:[
    {itemNumber:3,height:70,top:100,bottom:170}
   ]}]
  },
  {
   pageNumber:3,closingOnly:true,
   blocks:[{id:"totals",type:"totals",bounds:{left:10,top:10,right:90,bottom:40}}]
  }
 ];
 const warnings=analyzeInvoicePagination(pages);
 assert.equal(warnings.some(issue=>issue.id==="single-item-page-2"),false,
  "a dedicated tall-item page is intentional, not an orphan page");
 assert.equal(warnings.some(issue=>issue.id==="final-page-unused-capacity-2"),false,
  "do not suggest moving another item into the expanded table page");
});


const makeMeasuredItemRow = (itemNumber, heightMm, overrides = {}) => {
  const height = heightMm * 96 / 25.4;
  const top = 100 + (itemNumber - 1) * 200;
  const left = 20;
  const right = 780;
  const bottom = top + height;
  return {
    itemNumber,
    height,
    left,
    top,
    right,
    bottom,
    geometryAvailable: true,
    layoutGeometryAvailable: true,
    renderedFragments: [{
      left,top,right,bottom,width:right-left,height:bottom-top
    }],
    renderedFragmentCount: 1,
    cellOverflowAxes: [],
    ...overrides
  };
};

const makeMeasuredItemPage = (pageNumber, itemCapacityMm, rows, overrides = {}) => ({
  pageNumber,
  itemCapacityMm,
  expandedTableForItem: false,
  closingOnly: false,
  blocks: rows.length ? [{
    id: "items-" + pageNumber,
    type: "items_table",
    bounds: { left: 0, top: 0, right: 800, bottom: 1200 },
    tableBounds: { left: 0, top: 0, right: 800, bottom: 1200 },
    headerPresent: true,
    headerVisible: true,
    headerHeightPx: 50,
    rows
  }] : [],
  ...overrides
});

test("measured page balancing moves a complete row only when actual heights improve page balance", () => {
  const pages = [
    makeMeasuredItemPage(1, 100, [
      makeMeasuredItemRow(1, 20),
      makeMeasuredItemRow(2, 20),
      makeMeasuredItemRow(3, 20)
    ]),
    makeMeasuredItemPage(2, 100, [makeMeasuredItemRow(4, 20)])
  ];
  const plan = buildMeasuredPageRebalancePlan(pages);
  assert.deepEqual(plan.moves, [{
    itemNumber: 3,
    fromPageNumber: 1,
    toPageNumber: 2,
    rowHeightMm: 20
  }]);
  assert.deepEqual(plan.pages.map(page => page.itemNumbers), [[1, 2], [3, 4]]);
  assert.deepEqual(
    pages.map(page => page.blocks[0].rows.map(row => row.itemNumber)),
    [[1, 2, 3], [4]],
    "planning must not mutate the measured source pages"
  );
});

test("measured page balancing respects reduced final capacity and leaves closing-only pages untouched", () => {
  const pages = [
    makeMeasuredItemPage(1, 100, [
      makeMeasuredItemRow(1, 30),
      makeMeasuredItemRow(2, 30),
      makeMeasuredItemRow(3, 30)
    ]),
    makeMeasuredItemPage(2, 60, [makeMeasuredItemRow(4, 10)]),
    makeMeasuredItemPage(3, null, [], {
      closingOnly: true,
      blocks: [{ id: "totals", type: "totals", rows: [] }]
    })
  ];
  const plan = buildMeasuredPageRebalancePlan(pages);
  assert.deepEqual(plan.moves.map(move => move.itemNumber), [3]);
  assert.deepEqual(plan.pages.map(page => page.itemNumbers), [[1, 2], [3, 4], []]);
  assert.equal(plan.pages[1].itemCapacityMm, 60,
    "the final item page must use its reduced capacity when closing details need space");
});

test("measured page balancing refuses expanded, split, clipped, overflowing or out-of-order rows", () => {
  const normalPages = () => [
    makeMeasuredItemPage(1, 100, [
      makeMeasuredItemRow(1, 20),
      makeMeasuredItemRow(2, 20),
      makeMeasuredItemRow(3, 20)
    ]),
    makeMeasuredItemPage(2, 100, [makeMeasuredItemRow(4, 20)])
  ];
  const expanded = normalPages();
  expanded[1].expandedTableForItem = true;
  assert.deepEqual(buildMeasuredPageRebalancePlan(expanded).moves, []);

  const fragmented = normalPages();
  fragmented[0].blocks[0].rows[2].renderedFragmentCount = 2;
  assert.deepEqual(buildMeasuredPageRebalancePlan(fragmented).moves, []);

  const clipped = normalPages();
  clipped[0].blocks[0].rows[2].cellOverflowAxes = ["height"];
  assert.deepEqual(buildMeasuredPageRebalancePlan(clipped).moves, []);

  const overflowing = normalPages();
  overflowing[0].blocks[0].rows[2].bottom = 1205;
  assert.deepEqual(buildMeasuredPageRebalancePlan(overflowing).moves, []);

  const outOfOrder = normalPages();
  outOfOrder[1].blocks[0].rows[0].itemNumber = 5;
  assert.deepEqual(buildMeasuredPageRebalancePlan(outOfOrder).moves, []);
});

test("measured page balancing never empties an item page", () => {
  const pages = [
    makeMeasuredItemPage(1, 100, [makeMeasuredItemRow(1, 20)]),
    makeMeasuredItemPage(2, 100, [makeMeasuredItemRow(2, 20)])
  ];
  assert.deepEqual(buildMeasuredPageRebalancePlan(pages).moves, []);
});

test("normal one-item middle pages still receive the orphan-page warning",()=>{
 const warnings=analyzeInvoicePagination([
  {pageNumber:1,blocks:[{id:"items-1",type:"items_table",rows:[{itemNumber:1}]}]},
  {pageNumber:2,blocks:[{id:"items-2",type:"items_table",rows:[{itemNumber:2}]}]},
  {pageNumber:3,blocks:[{id:"items-3",type:"items_table",rows:[{itemNumber:3}]}]}
 ]);
 assert.ok(warnings.some(issue=>issue.id==="single-item-page-2"));
});

test("closing-only pages are clearly identified without altering item rows", () => {
  const warnings = analyzeInvoicePagination([
    { pageNumber: 1, blocks: [{ id: "items", type: "items_table", rows: [{ itemNumber: 1 }] }] },
    { pageNumber: 2, closingOnly: true, blocks: [{ id: "totals", type: "totals", bounds: { left: 0, top: 0, right: 100, bottom: 50 } }] }
  ]);
  assert.ok(warnings.some(issue => issue.id === "closing-only-page-2"));
  assert.equal(warnings.some(issue => issue.severity === "error"), false);
});

test("actual print audit blocks output when a page has no measurable dimensions", () => {
  const audit = analyzeRenderedInvoiceMetrics({
    pages: [{ pageNumber: 1, width: 0, height: 0, blocks: [] }]
  }, { pageSize: "A4", orientation: "portrait" });
  assert.equal(audit.hasErrors, true);
  assert.ok(audit.warnings.some(issue => issue.id === "page-geometry-unmeasured-1"));
});

test("actual print audit blocks an unexpected empty item-table page", () => {
  const audit = analyzeRenderedInvoiceMetrics({
    pages: [
      {
        pageNumber: 1, width: 794, height: 1123,
        blocks: [{ id: "items-1", type: "items_table", rows: [{ itemNumber: 1 }] }]
      },
      {
        pageNumber: 2, width: 794, height: 1123,
        blocks: [{ id: "items-2", type: "items_table", rows: [] }]
      }
    ]
  });
  const issue = audit.warnings.find(item => item.id === "empty-item-table-page-2-items-2");
  assert.ok(issue);
  assert.equal(issue.severity, "error");
  assert.equal(audit.hasErrors, true);
});

test("an explicitly closing-only page is not misclassified as an empty item-table page", () => {
  const audit = analyzeRenderedInvoiceMetrics({
    pages: [
      {
        pageNumber: 1, width: 794, height: 1123,
        blocks: [{ id: "items-1", type: "items_table", rows: [{ itemNumber: 1 }] }]
      },
      {
        pageNumber: 2, width: 794, height: 1123, closingOnly: true,
        blocks: [{ id: "items-2", type: "items_table", rows: [] }]
      }
    ]
  });
  assert.equal(audit.warnings.some(item => item.id === "empty-item-table-page-2-items-2"), false);
});

test("actual print audit verifies expected page and item totals across the whole invoice",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[
      {
        pageNumber:1,expectedPageCount:3,expectedInvoiceItemCount:3,itemCount:1,
        blocks:[{id:"items-1",type:"items_table",rows:[{itemNumber:1}]}]
      },
      {
        pageNumber:2,expectedPageCount:3,expectedInvoiceItemCount:3,itemCount:1,
        blocks:[{id:"items-2",type:"items_table",rows:[{itemNumber:2}]}]
      }
    ]
  });
  assert.equal(audit.pageCount,2);
  assert.equal(audit.expectedPageCount,3);
  assert.equal(audit.expectedInvoiceItemCount,3);
  assert.equal(audit.renderedInvoiceItemCount,2);
  assert.equal(audit.hasErrors,true);
  assert.ok(audit.warnings.some(issue=>issue.id==="invoice-page-count-mismatch"));
  assert.ok(audit.warnings.some(issue=>issue.id==="invoice-item-count-mismatch"));
});

test("legacy preview measurements remain compatible when expected totals are absent",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:1,width:793.7,height:1122.5,
      blocks:[{id:"items",type:"items_table",rows:[{itemNumber:1}]}]
    }]
  });
  assert.equal(audit.expectedPageCount,null);
  assert.equal(audit.expectedInvoiceItemCount,null);
  assert.equal(audit.renderedInvoiceItemCount,1);
  assert.equal(audit.warnings.some(issue=>issue.id==="invoice-page-count-mismatch"),false);
  assert.equal(audit.warnings.some(issue=>issue.id==="invoice-item-count-mismatch"),false);
});

test("rendered page measurement reads the invoice-wide page and item totals",()=>{
  const rect={left:0,top:0,right:794,bottom:1123,width:794,height:1123};
  const sheet={
    clientWidth:794,clientHeight:1123,
    getBoundingClientRect:()=>rect,
    getAttribute:name=>({
      "data-page-number":"2",
      "data-page-total-pages":"4",
      "data-invoice-total-items":"17"
    }[name]??null),
    querySelector:()=>null,
    querySelectorAll:()=>[]
  };
  const documentRef={
    fonts:[],
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
    defaultView:{getComputedStyle:()=>({})}
  };
  const measured=measureRenderedInvoiceDocument(documentRef);
  assert.equal(measured.pages[0].pageNumber,2);
  assert.equal(measured.pages[0].expectedPageCount,4);
  assert.equal(measured.pages[0].expectedInvoiceItemCount,17);
});

test("actual print audit catches missing item rows and clipped cells", () => {
  const audit = analyzeRenderedInvoiceMetrics({
    pages: [{
      pageNumber: 1,
      width: 793.7,
      height: 1122.5,
      itemCount: 2,
      itemCapacityMm: 100,
      blocks: [{
        id: "items",
        type: "items_table",
        tablePresent: true,
        headerPresent: true,
        headerVisible: true,
        headerDisplay: "table-header-group",
        bounds: { left: 0, top: 0, right: 700, bottom: 500 },
        rows: [{
          itemNumber: 1,
          geometryAvailable: true,
          left: 0,
          top: 20,
          right: 700,
          bottom: 40,
          height: 20,
          cellOverflowAxes: ["width"],
          breakInside: "auto"
        }]
      }]
    }]
  }, { pageSize: "A4", orientation: "portrait" });
  assert.equal(audit.hasErrors, true);
  assert.ok(audit.warnings.some(issue => issue.id === "page-item-count-mismatch-1"));
  assert.ok(audit.warnings.some(issue => issue.id === "item-cell-overflow-1-items-1"));
  assert.ok(audit.warnings.some(issue => issue.id === "item-row-break-1-items-1"));
});

test("actual preview compares measured item height with the planner estimate and reports page usage", () => {
  const audit = analyzeRenderedInvoiceMetrics({
    pages: [{
      pageNumber: 1,
      width: 793.7,
      height: 1122.5,
      itemCount: 2,
      itemCapacityMm: 100,
      estimatedItemRowHeightMm: 10,
      blocks: [{
        id: "items",
        type: "items_table",
        tablePresent: true,
        headerPresent: true,
        headerVisible: true,
        headerDisplay: "table-header-group",
        bounds: { left: 0, top: 0, right: 700, bottom: 600 },
        rows: [
          { itemNumber: 1, geometryAvailable: true, left: 0, top: 20, right: 700, bottom: 50, height: 30, cellOverflowAxes: [] },
          { itemNumber: 2, geometryAvailable: true, left: 0, top: 50, right: 700, bottom: 80, height: 30, cellOverflowAxes: [] }
        ]
      }]
    }]
  }, { pageSize: "A4", orientation: "portrait" });

  const drift = audit.warnings.find(issue => issue.id === "item-row-height-estimate-drift-1-items");
  assert.ok(drift);
  assert.equal(drift.severity, "warning");
  assert.ok(drift.renderedHeightMm > drift.estimatedHeightMm);
  assert.match(drift.detail, /actual preview measurement takes priority/i);
  assert.equal(audit.pageLayouts[0].renderedItemHeightMm, 15.88);
  assert.equal(audit.pageLayouts[0].itemSpaceUsedPercent, 16);
  assert.equal(audit.pageLayouts[0].itemCapacityMm, 100);
});

test("small planner-to-preview height differences do not create noisy warnings", () => {
  const audit = analyzeRenderedInvoiceMetrics({
    pages: [{
      pageNumber: 1,
      width: 793.7,
      height: 1122.5,
      itemCount: 1,
      itemCapacityMm: 100,
      estimatedItemRowHeightMm: 10,
      blocks: [{
        id: "items",
        type: "items_table",
        bounds: { left: 0, top: 0, right: 700, bottom: 500 },
        rows: [{ itemNumber: 1, geometryAvailable: true, left: 0, top: 10, right: 700, bottom: 47, height: 37, cellOverflowAxes: [] }]
      }]
    }]
  }, { pageSize: "A4", orientation: "portrait" });

  assert.equal(audit.warnings.some(issue => issue.id === "item-row-height-estimate-drift-1-items"), false);
});


test("rendered invoice measurement captures failed web fonts and image readiness",()=>{
  const rect={left:0,top:0,right:794,bottom:1123,width:794,height:1123};
  const backgroundImage={
    complete:true,naturalWidth:0,naturalHeight:0,loading:"eager",
    getAttribute:name=>name==="alt"?"Imported letterhead":null
  };
  const logoImage={
    complete:false,naturalWidth:0,naturalHeight:0,loading:"lazy",
    getAttribute:name=>name==="alt"?"Business logo":null
  };
  const block={
    getAttribute:name=>({
      "data-block-id":"company-logo",
      "data-block-type":"image",
      "data-block-label":"Business logo"
    }[name]??null),
    getBoundingClientRect:()=>rect,
    querySelector:()=>null,
    querySelectorAll:selector=>selector==="img"?[logoImage]:[],
    scrollWidth:0,clientWidth:0,scrollHeight:0,clientHeight:0,
    textContent:""
  };
  const contentArea={getBoundingClientRect:()=>({...rect,width:760,height:1000})};
  const sheet={
    clientWidth:794,clientHeight:1123,
    getBoundingClientRect:()=>rect,
    getAttribute:name=>name==="data-page-number"?"1":null,
    querySelector:selector=>selector===".design-content-area"?contentArea:null,
    querySelectorAll:selector=>selector===".design-block"?[block]:selector===".design-background"?[backgroundImage]:[]
  };
  const documentRef={
    fonts:Object.assign([{family:"Invoice Sans",status:"error",weight:"400",style:"normal"}],{status:"loaded"}),
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
    defaultView:{getComputedStyle:element=>element===block
      ?{fontFamily:'"Invoice Sans", Arial, sans-serif',fontSize:"11px",fontWeight:"400"}
      :{display:"block"}}
  };
  const measured=measureRenderedInvoiceDocument(documentRef);
  assert.equal(measured.fontSetStatus,"loaded");
  assert.equal(measured.fontFaces[0].status,"error");
  assert.equal(measured.pages[0].blocks[0].fontFamily,'"Invoice Sans", Arial, sans-serif');
  assert.equal(measured.pages[0].blocks[0].images[0].incomplete,true);
  assert.equal(measured.pages[0].backgroundImages[0].broken,true);
});

test("actual print audit blocks unresolved invoice images but allows an explicit missing-image warning",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    fontSetStatus:"loaded",
    fontFaces:[
      {family:"Invoice Sans",status:"error"},
      {family:"Unused Font",status:"error"}
    ],
    pages:[{
      pageNumber:1,width:793.7,height:1122.5,
      backgroundImages:[{broken:true,incomplete:false,alt:"Imported letterhead"}],
      blocks:[{
        id:"logo",type:"image",label:"Business logo",
        fontFamily:'"Invoice Sans", Arial, sans-serif',
        images:[{broken:false,incomplete:true,alt:"Business logo"}],
        rows:[]
      }]
    }]
  });
  assert.ok(audit.warnings.some(issue=>issue.id==="invoice-font-load-failed-invoice-sans"));
  assert.equal(audit.warnings.some(issue=>issue.id.includes("unused-font")),false);
  const missingBackground=audit.warnings.find(issue=>issue.id==="broken-invoice-background-1-0");
  const loadingLogo=audit.warnings.find(issue=>issue.id==="incomplete-image-1-logo-0");
  assert.ok(missingBackground);
  assert.equal(missingBackground.severity,"warning");
  assert.ok(loadingLogo);
  assert.equal(loadingLogo.severity,"error");
  assert.equal(audit.hasErrors,true,"an unresolved logo must prevent printing until it has loaded");
});

test("an incomplete imported invoice background blocks printing until it is ready",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:2,width:793.7,height:1122.5,
      backgroundImages:[{broken:false,incomplete:true,alt:"Imported letterhead"}],
      blocks:[]
    }]
  },{pageSize:"A4",orientation:"portrait"});
  const issue=audit.warnings.find(item=>item.id==="incomplete-invoice-background-2-0");
  assert.ok(issue);
  assert.equal(issue.severity,"error");
  assert.equal(audit.hasErrors,true);
});

test("permanently missing invoice images remain visible warnings that do not block printing",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:1,width:793.7,height:1122.5,
      backgroundImages:[{broken:true,incomplete:false,alt:"Imported letterhead"}],
      blocks:[{
        id:"logo",type:"image",label:"Business logo",
        images:[{broken:true,incomplete:false,alt:"Business logo"}],
        rows:[]
      }]
    }]
  },{pageSize:"A4",orientation:"portrait"});
  const issues=audit.warnings.filter(item=>
    item.id==="broken-invoice-background-1-0"||item.id==="broken-image-1-logo-0"
  );
  assert.equal(issues.length,2);
  assert.ok(issues.every(issue=>issue.severity==="warning"));
  assert.equal(audit.hasErrors,false);
});

test("actual print audit blocks printing while a used invoice font is still loading",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    fontSetStatus:"loaded",
    fontFaces:[{family:"Invoice Sans",status:"loading"}],
    pages:[{
      pageNumber:1,width:793.7,height:1122.5,
      blocks:[{
        id:"company-name",type:"field",label:"Business name",
        fontFamily:'"Invoice Sans", Arial, sans-serif',
        rows:[]
      }]
    }]
  });
  const issue=audit.warnings.find(item=>item.id==="invoice-fonts-still-loading");
  assert.ok(issue);
  assert.equal(issue.severity,"error");
  assert.equal(issue.blockId,"company-name");
  assert.equal(issue.pageNumber,1);
  assert.equal(audit.hasErrors,true);
});

test("actual print audit blocks printing while the browser font set remains loading",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    fontSetStatus:"loading",
    fontFaces:[],
    pages:[{pageNumber:1,width:793.7,height:1122.5,blocks:[]}]
  });
  const issue=audit.warnings.find(item=>item.id==="invoice-fonts-still-loading");
  assert.ok(issue);
  assert.equal(issue.severity,"error");
  assert.equal(audit.hasErrors,true);
});

test("rendered page measurements read visible page counters and continuation captions",()=>{
  const rect=(left,top,width,height)=>({
    left,top,right:left+width,bottom:top+height,width,height
  });
  const page=(number,{labelElement,labelType="caption",titleElement=null,last=false}={})=>{
    const sheetRect=rect(0,0,794,1123);
    const contentArea={getBoundingClientRect:()=>rect(0,0,760,1000)};
    return {
      clientWidth:794,
      clientHeight:1123,
      classList:{contains:name=>name==="is-last-page"&&last},
      getBoundingClientRect:()=>sheetRect,
      getAttribute:name=>({
        "data-page-number":String(number),
        "data-page-total-pages":"2",
        "data-page-continuation":number===1?"false":"true"
      }[name]??null),
      querySelector:selector=>{
        if(selector===".design-content-area")return contentArea;
        if(selector===".design-item-caption-meta")return labelType==="caption"?labelElement:null;
        if(selector===".design-page-number")return labelType==="badge"?labelElement:null;
        if(selector===".design-item-caption-title")return titleElement;
        return null;
      },
      querySelectorAll:()=>[]
    };
  };
  const captionMeta={
    textContent:"Items 1–2 · Page 1 of 2",
    getBoundingClientRect:()=>rect(30,20,300,16)
  };
  const captionTitle={
    textContent:"ITEM DETAILS",
    getBoundingClientRect:()=>rect(30,0,300,18)
  };
  const pageBadge={
    textContent:"Page 2 of 2",
    getBoundingClientRect:()=>rect(700,10,70,20)
  };
  const pages=[
    page(1,{labelElement:captionMeta,titleElement:captionTitle}),
    page(2,{labelElement:pageBadge,labelType:"badge",last:true})
  ];
  const documentRef={
    fonts:Object.assign([],{status:"loaded"}),
    querySelectorAll:selector=>selector===".design-sheet"?pages:[],
    defaultView:{getComputedStyle:()=>({display:"block",visibility:"visible"})}
  };
  const measured=measureRenderedInvoiceDocument(documentRef);
  assert.deepEqual(measured.pages.map(item=>({
    source:item.pageNumberLabel.source,
    visible:item.pageNumberLabel.visible,
    pageNumber:item.pageNumberLabel.pageNumber,
    totalPages:item.pageNumberLabel.totalPages
  })),[
    {source:"caption",visible:true,pageNumber:1,totalPages:2},
    {source:"badge",visible:true,pageNumber:2,totalPages:2}
  ]);
  assert.equal(measured.pages[0].continuationCaption.exists,true);
  assert.equal(measured.pages[0].continuationCaption.containsContinuation,false);
  assert.equal(measured.pages[1].isContinuation,true);
  assert.equal(measured.pages[1].isLastPage,true);
});

test("page summaries distinguish correct badge text from safe badge placement",()=>{
  const makePage=(overrides={})=>({
    pageNumber:1,width:793.7,height:1122.5,
    pageNumberLabel:{
      measured:true,source:"badge",exists:true,visible:true,text:"Page 1 of 1",
      pageNumber:1,totalPages:1,
      bounds:{left:650,top:40,right:760,bottom:65,width:110,height:25}
    },
    blocks:[],
    ...overrides
  });
  const safe=analyzeRenderedInvoiceMetrics({pages:[makePage()]},{
    pageSize:"A4",orientation:"portrait",
    printMargins:{top:10,right:8,bottom:4,left:4}
  });
  assert.equal(safe.pageLayouts[0].pageNumberLabelCorrect,true);
  assert.equal(safe.pageLayouts[0].pageNumberBadgePositionChecked,true);
  assert.equal(safe.pageLayouts[0].pageNumberBadgePositionSafe,true);

  const unsafe=analyzeRenderedInvoiceMetrics({pages:[makePage({
    pageNumberLabel:{
      measured:true,source:"badge",exists:true,visible:true,text:"Page 1 of 1",
      pageNumber:1,totalPages:1,
      bounds:{left:700,top:10,right:780,bottom:35,width:80,height:25}
    }
  })]},{
    pageSize:"A4",orientation:"portrait",
    printMargins:{top:10,right:8,bottom:4,left:4}
  });
  assert.equal(unsafe.pageLayouts[0].pageNumberLabelCorrect,true);
  assert.equal(unsafe.pageLayouts[0].pageNumberBadgePositionChecked,true);
  assert.equal(unsafe.pageLayouts[0].pageNumberBadgePositionSafe,false);
});

test("actual print audit checks the fallback page badge against configured printer-safe margins",()=>{
  const page={
    pageNumber:1,width:793.7,height:1122.5,
    pageNumberLabel:{
      measured:true,source:"badge",exists:true,visible:true,text:"Page 1 of 2",
      pageNumber:1,totalPages:2,bounds:{left:700,top:10,right:780,bottom:35,width:80,height:25}
    },
    blocks:[]
  };
  const clipped=analyzeRenderedInvoiceMetrics({pages:[page]},{
    pageSize:"A4",orientation:"portrait",
    printMargins:{top:10,right:8,bottom:4,left:4}
  });
  const warning=clipped.warnings.find(issue=>issue.id==="page-number-badge-printer-margin-1");
  assert.ok(warning);
  assert.deepEqual(warning.edges,["top","right"]);
  assert.equal(warning.severity,"warning");

  const safe=analyzeRenderedInvoiceMetrics({pages:[{
    ...page,
    pageNumberLabel:{
      ...page.pageNumberLabel,
      bounds:{left:650,top:40,right:760,bottom:65,width:110,height:25}
    }
  }]},{
    pageSize:"A4",orientation:"portrait",
    printMargins:{top:10,right:8,bottom:4,left:4}
  });
  assert.equal(safe.warnings.some(issue=>issue.id==="page-number-badge-printer-margin-1"),false);
});

test("actual print audit detects page-number badges overlapping content or extending outside paper",()=>{
  const basePage={
    pageNumber:1,width:793.7,height:1122.5,
    pageNumberLabel:{
      measured:true,source:"badge",exists:true,visible:true,text:"Page 1 of 1",
      pageNumber:1,totalPages:1,bounds:{left:700,top:20,right:780,bottom:45,width:80,height:25}
    },
    blocks:[{
      id:"company-name",type:"field",label:"Business name",hasContent:true,
      bounds:{left:690,top:30,right:770,bottom:55}
    }]
  };
  const overlap=analyzeRenderedInvoiceMetrics({pages:[basePage]});
  const overlapWarning=overlap.warnings.find(issue=>issue.id==="page-number-badge-overlap-1-company-name");
  assert.ok(overlapWarning);
  assert.equal(overlapWarning.title,"The page number overlaps invoice content");
  assert.equal(overlapWarning.blockId,"company-name");
  assert.equal(overlapWarning.overlapWidthPx,70);
  assert.equal(overlapWarning.overlapHeightPx,15);

  const outside=analyzeRenderedInvoiceMetrics({pages:[{
    ...basePage,
    pageNumberLabel:{
      ...basePage.pageNumberLabel,
      bounds:{left:770,top:20,right:810,bottom:45,width:40,height:25}
    },
    blocks:[]
  }]});
  assert.ok(outside.warnings.some(issue=>issue.id==="page-number-badge-outside-paper-1"));

  const separated=analyzeRenderedInvoiceMetrics({pages:[{
    ...basePage,
    pageNumberLabel:{
      ...basePage.pageNumberLabel,
      bounds:{left:700,top:20,right:780,bottom:45,width:80,height:25}
    },
    blocks:[{id:"company-name",type:"field",label:"Business name",bounds:{left:20,top:70,right:300,bottom:110}}]
  }]});
  assert.equal(separated.warnings.some(issue=>issue.id.startsWith("page-number-badge-overlap-")),false);
});

test("actual print audit checks visible page counters and continuation headings only for multipage invoices",()=>{
  const page=(pageNumber,overrides={})=>({
    pageNumber,
    width:793.7,
    height:1122.5,
    pageNumberLabel:{
      measured:true,
      source:"caption",
      exists:true,
      visible:true,
      text:"Page "+pageNumber+" of 2",
      pageNumber,
      totalPages:2
    },
    continuationCaption:{
      measured:true,
      exists:true,
      visible:true,
      text:pageNumber===1?"ITEM DETAILS":"ITEM DETAILS · CONTINUED",
      containsContinuation:pageNumber>1
    },
    isContinuation:pageNumber>1,
    ...overrides
  });
  const valid=analyzeRenderedInvoiceMetrics({pages:[page(1),page(2)]});
  assert.equal(valid.warnings.some(issue=>issue.id.startsWith("page-number-label-mismatch-")),false);
  assert.equal(valid.warnings.some(issue=>issue.id.startsWith("continuation-caption-missing-")),false);

  const invalid=analyzeRenderedInvoiceMetrics({pages:[
    page(1,{pageNumberLabel:{measured:true,exists:false,visible:false,source:null,text:"",pageNumber:null,totalPages:null}}),
    page(2,{
      pageNumberLabel:{measured:true,exists:true,visible:true,source:"caption",text:"Items 3–4 · Page 3 of 4",pageNumber:3,totalPages:4},
      continuationCaption:{measured:true,exists:true,visible:true,text:"ITEM DETAILS",containsContinuation:false}
    })
  ]});
  const missing=invalid.warnings.find(issue=>issue.id==="page-number-label-mismatch-1");
  const wrong=invalid.warnings.find(issue=>issue.id==="page-number-label-mismatch-2");
  const continued=invalid.warnings.find(issue=>issue.id==="continuation-caption-missing-2");
  assert.ok(missing);
  assert.match(missing.detail,/does not show a visible/);
  assert.ok(wrong);
  assert.match(wrong.detail,/Page 3 of 4/);
  assert.ok(continued);
  assert.equal(invalid.hasErrors,false,"page labels are review warnings, not financial or item-data errors");

  const singlePage=analyzeRenderedInvoiceMetrics({pages:[{
    pageNumber:1,width:793.7,height:1122.5,
    pageNumberLabel:{measured:true,exists:false,visible:false}
  }]});
  assert.equal(singlePage.warnings.some(issue=>issue.id.startsWith("page-number-label-mismatch-")),false);
});

test("actual print audit detects meaningful paper-size scaling differences but ignores normal pixel rounding",()=>{
  const rounded=analyzeRenderedInvoiceMetrics({
    pages:[{pageNumber:1,width:794,height:1123,blocks:[]}]
  },{pageSize:"A4",orientation:"portrait"});
  assert.equal(rounded.warnings.some(issue=>issue.id==="page-size-mismatch-1"),false);

  const scaled=analyzeRenderedInvoiceMetrics({
    pages:[{pageNumber:1,width:730,height:1032,blocks:[]}]
  },{pageSize:"A4",orientation:"portrait"});
  const warning=scaled.warnings.find(issue=>issue.id==="page-size-mismatch-1");
  assert.ok(warning);
  assert.match(warning.detail,/100%/);
  assert.equal(scaled.hasErrors,true,"printing must pause when the measured paper size does not match the selected format");
});

test("actual print audit blocks continuation pages whose physical CSS dimensions drift from page one",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[
      {pageNumber:1,width:794,height:1123,blocks:[]},
      {pageNumber:2,width:794,height:1000,blocks:[]}
    ]
  },{pageSize:"A4",orientation:"portrait"});
  const issue=audit.warnings.find(item=>item.id==="inconsistent-page-size-2");
  assert.ok(issue);
  assert.equal(issue.severity,"error");
  assert.equal(audit.hasErrors,true);
});

test("rendered invoice measurements identify each cell's estimated and actual wrapped lines", () => {
  const makeRect = (width, height, top = 0, left = 0) => ({
    left, top, right: left + width, bottom: top + height, width, height
  });
  const textElement = {
    textContent: "A long fabric description that wraps",
    getBoundingClientRect: () => makeRect(120, 36, 20, 20)
  };
  const cell = {
    scrollWidth: 120, clientWidth: 120, scrollHeight: 36, clientHeight: 36,
    getAttribute: name => ({
      "data-column-key": "description",
      "data-column-label": "Description",
      "data-estimated-lines": "1"
    }[name] ?? null),
    querySelector: () => textElement,
    getBoundingClientRect: () => makeRect(130, 40, 18, 15)
  };
  const row = {
    scrollWidth: 130, clientWidth: 130, scrollHeight: 60, clientHeight: 60,
    getAttribute: name => ({
      "data-item-number": "4",
      "data-item-label": "Printed fabric",
      "data-auto-fitted": "true",
      "data-estimated-height-mm": "9",
      "data-estimated-lines": "1"
    }[name] ?? null),
    getBoundingClientRect: () => makeRect(130, 60, 18, 15),
    getClientRects: () => [
      makeRect(130, 30, 18, 15),
      makeRect(130, 30, 48, 15)
    ],
    querySelectorAll: () => [cell]
  };
  const headerCell = {
    textContent: "Description",
    getBoundingClientRect: () => makeRect(325, 24, 0, 0)
  };
  const header = {
    getBoundingClientRect: () => makeRect(760, 24, 0, 0),
    querySelectorAll: selector => selector === "th" ? [headerCell] : []
  };
  const table = {
    querySelector: selector => selector === "thead" ? header : null,
    querySelectorAll: selector => selector === "tbody tr" ? [row] : []
  };
  const block = {
    scrollWidth: 130, clientWidth: 130, scrollHeight: 100, clientHeight: 100,
    getAttribute: name => ({
      "data-block-id": "items",
      "data-block-type": "items_table",
      "data-block-label": "Items"
    }[name] ?? null),
    getBoundingClientRect: () => makeRect(500, 400, 100, 20),
    querySelector: selector => selector === ".design-items" ? table : null,
    querySelectorAll: () => []
  };
  const contentArea = { getBoundingClientRect: () => makeRect(760, 1000, 60, 17) };
  const sheet = {
    clientWidth: 794, clientHeight: 1123,
    getBoundingClientRect: () => makeRect(794, 1123),
    querySelector: selector => selector === ".design-content-area" ? contentArea : null,
    getAttribute: name => ({
      "data-page-number": "1",
      "data-page-item-count": "1",
      "data-page-item-capacity-mm": "50",
      "data-page-row-height-estimate-mm": "9",
      "data-page-closing-reserved-mm": "0",
      "data-page-closing-only": "false",
      "data-page-expanded-table": "true"
    }[name] ?? null),
    querySelectorAll: selector => selector === ".design-block" ? [block] : []
  };
  const documentRef = {
    querySelectorAll: selector => selector === ".design-sheet" ? [sheet] : [],
    defaultView: {
      getComputedStyle: element => element === textElement
        ? { fontSize: "10px", lineHeight: "12px", fontFamily: "Arial", fontWeight: "400" }
        : element === cell
          ? { textAlign: "left", verticalAlign: "middle", paddingTop: "4px", paddingRight: "5px", paddingBottom: "4px", paddingLeft: "5px" }
          : element === header
            ? { display: "table-header-group" }
            : element === headerCell
              ? { fontSize: "10px", fontFamily: "Arial", fontWeight: "700", textAlign: "center" }
              : { breakInside: "avoid", pageBreakInside: "avoid" }
    }
  };

  const measured = measureRenderedInvoiceDocument(documentRef);
  const measuredCell = measured.pages[0].blocks[0].rows[0].cells[0];
  assert.equal(measured.pages[0].blocks[0].rows[0].estimatedHeightMm, 9);
  assert.equal(measured.pages[0].blocks[0].rows[0].autoFitted, true);
  assert.equal(measured.pages[0].blocks[0].headerCells[0].widthPx, 325);
  assert.equal(measured.pages[0].blocks[0].headerCells[0].fontFamily, "Arial");
  assert.equal(measured.pages[0].blocks[0].headerLabels[0], "description");
  assert.equal(measuredCell.columnKey, "description");
  assert.equal(measuredCell.columnLabel, "Description");
  assert.equal(measuredCell.columnIndex, 0);
  assert.equal(measuredCell.fontSizePx, 10);
  assert.equal(measuredCell.fontFamily, "Arial");
  assert.equal(measuredCell.textAlign, "left");
  assert.equal(measuredCell.verticalAlign, "middle");
  assert.equal(measuredCell.paddingTopPx, 4);
  assert.equal(measuredCell.paddingRightPx, 5);
  assert.equal(measuredCell.estimatedLines, 1);
  assert.equal(measuredCell.actualLines, 3);
  assert.equal(measured.pages[0].expandedTableForItem, true);
  assert.equal(measured.pages[0].blocks[0].rows[0].renderedFragmentCount, 2);
  assert.equal(measured.pages[0].blocks[0].rows[0].renderedFragments[1].top, 48);
  assert.equal(measured.pages[0].contentAreaHeightPx, 1000);
});


 
test("continuation pages keep item-column proportions, fonts and cell spacing consistent",()=>{
  const makeTable=(id,options={})=>({
    id,type:"items_table",
    headerLabels:["description","amount"],
    headerCells:[
      {label:"Description",widthPx:options.widths?.[0]??120,fontSizePx:options.headerSize??9,fontFamily:options.headerFamily??"Arial",fontWeight:options.headerWeight??"700",textAlign:"center"},
      {label:"Amount",widthPx:options.widths?.[1]??80,fontSizePx:options.headerSize??9,fontFamily:options.headerFamily??"Arial",fontWeight:options.headerWeight??"700",textAlign:"center"}
    ],
    rows:[{
      itemNumber:options.itemNumber??1,
      autoFitted:options.autoFitted??false,
      cells:[
        {columnKey:"description",columnLabel:"Description",fontSizePx:options.bodySize??9,fontFamily:options.bodyFamily??"Arial",fontWeight:options.bodyWeight??"400",paddingLeftPx:options.padding??4,paddingRightPx:options.padding??4,paddingTopPx:options.padding??4,paddingBottomPx:options.padding??4,hasContent:true,textAlign:"left",verticalAlign:"middle"},
        {columnKey:"amount",columnLabel:"Amount",fontSizePx:options.bodySize??9,fontFamily:options.bodyFamily??"Arial",fontWeight:options.bodyWeight??"400",paddingLeftPx:options.padding??4,paddingRightPx:options.padding??4,paddingTopPx:options.padding??4,paddingBottomPx:options.padding??4,hasContent:true,textAlign:"right",verticalAlign:"middle"}
      ]
    }]
  });
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[
      {pageNumber:1,width:793.7,height:1122.5,blocks:[makeTable("items-page-1")]},
      {pageNumber:2,width:793.7,height:1122.5,blocks:[makeTable("items-page-2",{itemNumber:2,widths:[100,100],headerSize:11,bodySize:11,headerFamily:"Georgia",bodyFamily:"Georgia",headerWeight:"600",bodyWeight:"500",padding:7})]}
    ]
  });
  assert.ok(audit.warnings.some(issue=>issue.id==="continuation-column-width-mismatch-2-items-page-2"));
  const typography=audit.warnings.find(issue=>issue.id==="continuation-table-typography-mismatch-2-items-page-2");
  assert.ok(typography);
  assert.ok(typography.differences.includes("heading font family"));
  assert.ok(typography.differences.includes("item text size"));
  assert.ok(audit.warnings.some(issue=>issue.id==="continuation-table-spacing-mismatch-2-items-page-2"));
  assert.equal(audit.hasErrors,false,"cross-page style differences are review warnings");
});


test("continuation-page audit detects heading wrap, letter-spacing and padding drift",()=>{
  const makeTable=(id,options={})=>({
    id,type:"items_table",
    headerLabels:["description","amount"],
    headerCells:[
      {label:"Description",widthPx:120,fontSizePx:9,fontFamily:"Arial",fontWeight:"700",textAlign:"center",
       actualLines:options.lines?.[0]??1,lineHeightPx:11,letterSpacing:options.letterSpacing??"0.05px",textTransform:"uppercase",verticalAlign:"middle",
       paddingTopPx:options.padding??2,paddingBottomPx:options.padding??2,paddingLeftPx:options.padding??4,paddingRightPx:options.padding??4},
      {label:"Amount",widthPx:80,fontSizePx:9,fontFamily:"Arial",fontWeight:"700",textAlign:"center",
       actualLines:options.lines?.[1]??1,lineHeightPx:11,letterSpacing:options.letterSpacing??"0.05px",textTransform:"uppercase",verticalAlign:"middle",
       paddingTopPx:options.padding??2,paddingBottomPx:options.padding??2,paddingLeftPx:options.padding??4,paddingRightPx:options.padding??4}
    ],
    rows:[]
  });
  const audit=analyzeRenderedInvoiceMetrics({pages:[
    {pageNumber:1,width:793.7,height:1122.5,blocks:[makeTable("items-page-1")]},
    {pageNumber:2,width:793.7,height:1122.5,blocks:[makeTable("items-page-2",{lines:[3,1],padding:7,letterSpacing:"0.4px"})]}
  ]});
  const wrapping=audit.warnings.find(issue=>issue.id==="continuation-header-wrap-mismatch-2-items-page-2");
  assert.ok(wrapping);
  assert.deepEqual(wrapping.columns,[{
    columnIndex:0,label:"Description",firstPageLines:1,currentPageLines:3
  }]);
  const spacing=audit.warnings.find(issue=>issue.id==="continuation-table-spacing-mismatch-2-items-page-2");
  assert.ok(spacing);
  const typography=audit.warnings.find(issue=>issue.id==="continuation-table-typography-mismatch-2-items-page-2");
  assert.ok(typography);
  assert.ok(typography.differences.includes("heading letter spacing"));
  assert.equal(audit.hasErrors,false,"cross-page heading differences are review warnings");
});

test("continuation heading wrap comparison skips headings whose line count could not be measured",()=>{
  const makeTable=(id,actualLines)=>({
    id,type:"items_table",headerLabels:["description"],
    headerCells:[{label:"Description",widthPx:120,fontSizePx:9,fontFamily:"Arial",fontWeight:"700",textAlign:"center",actualLines}],
    rows:[]
  });
  const audit=analyzeRenderedInvoiceMetrics({pages:[
    {pageNumber:1,width:793.7,height:1122.5,blocks:[makeTable("items-page-1",null)]},
    {pageNumber:2,width:793.7,height:1122.5,blocks:[makeTable("items-page-2",3)]}
  ]});
  assert.equal(audit.warnings.some(issue=>issue.id==="continuation-header-wrap-mismatch-2-items-page-2"),false);
});


test("continuation pages preserve the rendered table footprint and body row spacing",()=>{
  const makeTable=(id,options={})=>({
    id,type:"items_table",
    headerLabels:["description","amount"],
    tableBounds:options.tableBounds??{left:40,top:100,right:760,bottom:400,width:720,height:300},
    headerCells:[
      {label:"Description",widthPx:120,fontSizePx:9,fontFamily:"Arial",fontWeight:"700",textAlign:"center"},
      {label:"Amount",widthPx:80,fontSizePx:9,fontFamily:"Arial",fontWeight:"700",textAlign:"center"}
    ],
    rows:[{
      itemNumber:options.itemNumber??1,
      autoFitted:false,
      cells:[
        {columnKey:"description",fontSizePx:9,fontFamily:"Arial",fontWeight:"400",lineHeightPx:options.lineHeight??11,verticalAlign:options.verticalAlign??"middle",paddingTopPx:4,paddingBottomPx:4,paddingLeftPx:4,paddingRightPx:4,hasContent:true},
        {columnKey:"amount",fontSizePx:9,fontFamily:"Arial",fontWeight:"400",lineHeightPx:options.lineHeight??11,verticalAlign:options.verticalAlign??"middle",paddingTopPx:4,paddingBottomPx:4,paddingLeftPx:4,paddingRightPx:4,hasContent:true}
      ]
    }]
  });
  const audit=analyzeRenderedInvoiceMetrics({pages:[
    {pageNumber:1,width:800,height:1123,blocks:[makeTable("items-page-1")]},
    {pageNumber:2,width:800,height:1123,blocks:[makeTable("items-page-2",{
      itemNumber:2,
      tableBounds:{left:60,top:100,right:700,bottom:400,width:640,height:300},
      lineHeight:15,
      verticalAlign:"top"
    })]}
  ]});
  const footprint=audit.warnings.find(issue=>issue.id==="continuation-table-footprint-mismatch-2-items-page-2");
  assert.ok(footprint);
  assert.deepEqual(footprint.differences.map(item=>item.label),["left position","table width"]);
  const typography=audit.warnings.find(issue=>issue.id==="continuation-table-typography-mismatch-2-items-page-2");
  assert.ok(typography);
  assert.ok(typography.differences.includes("item line height"));
  assert.ok(typography.differences.includes("item vertical alignment"));
  assert.equal(audit.hasErrors,false,"continuation layout differences should be review warnings");
});

test("continuation table footprint comparison skips pages without measurable table bounds",()=>{
  const makeTable=(id,tableBounds)=>({
    id,type:"items_table",headerLabels:["description"],
    tableBounds,
    headerCells:[{label:"Description",widthPx:120,fontSizePx:9,fontFamily:"Arial",fontWeight:"700",textAlign:"center"}],
    rows:[]
  });
  const audit=analyzeRenderedInvoiceMetrics({pages:[
    {pageNumber:1,width:800,height:1123,blocks:[makeTable("items-page-1",{left:40,width:720})]},
    {pageNumber:2,width:800,height:1123,blocks:[makeTable("items-page-2",null)]}
  ]});
  assert.equal(audit.warnings.some(issue=>issue.id==="continuation-table-footprint-mismatch-2-items-page-2"),false);
});

test("continuation table comparison ignores legitimate font fitting on unusually long rows",()=>{
  const makeTable=(id,rows)=>({
    id,type:"items_table",
    headerLabels:["description","amount"],
    headerCells:[
      {label:"Description",widthPx:120,fontSizePx:9,fontFamily:"Arial",fontWeight:"700",textAlign:"center"},
      {label:"Amount",widthPx:80,fontSizePx:9,fontFamily:"Arial",fontWeight:"700",textAlign:"center"}
    ],
    rows
  });
  const makeCells=(fontSize)=>[
    {columnKey:"description",columnLabel:"Description",fontSizePx:fontSize,fontFamily:"Arial",fontWeight:"400",paddingLeftPx:4,paddingRightPx:4,paddingTopPx:4,paddingBottomPx:4,hasContent:true,textAlign:"left",verticalAlign:"middle"},
    {columnKey:"amount",columnLabel:"Amount",fontSizePx:fontSize,fontFamily:"Arial",fontWeight:"400",paddingLeftPx:4,paddingRightPx:4,paddingTopPx:4,paddingBottomPx:4,hasContent:true,textAlign:"right",verticalAlign:"middle"}
  ];
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[
      {pageNumber:1,width:793.7,height:1122.5,blocks:[makeTable("items-page-1",[{itemNumber:1,autoFitted:false,cells:makeCells(9)}])]},
      {pageNumber:2,width:793.7,height:1122.5,blocks:[makeTable("items-page-2",[{itemNumber:2,autoFitted:true,cells:makeCells(6)}])]}
    ]
  });
  assert.equal(audit.warnings.some(issue=>issue.id==="continuation-table-typography-mismatch-2-items-page-2"),false);
  assert.equal(audit.warnings.some(issue=>issue.id==="continuation-table-spacing-mismatch-2-items-page-2"),false);
});

test("actual print audit flags inconsistent item-column alignment and misplaced numeric values",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[{pageNumber:1,width:793.7,height:1122.5,blocks:[{
      id:"items",type:"items_table",
      headerCells:[{label:"Description",fontSizePx:9},{label:"Amount",fontSizePx:9}],
      rows:[
        {itemNumber:1,cells:[
          {columnKey:"description",columnLabel:"Description",columnIndex:0,textAlign:"left",hasContent:true,fontSizePx:9},
          {columnKey:"amount",columnLabel:"Amount",columnIndex:1,textAlign:"left",hasContent:true,fontSizePx:9}
        ]},
        {itemNumber:2,cells:[
          {columnKey:"description",columnLabel:"Description",columnIndex:0,textAlign:"right",hasContent:true,fontSizePx:9},
          {columnKey:"amount",columnLabel:"Amount",columnIndex:1,textAlign:"left",hasContent:true,fontSizePx:9}
        ]}
      ]
    }]}]
  });
  assert.ok(audit.warnings.some(issue=>issue.id==="table-column-alignment-inconsistent-1-items-description"));
  const amount=audit.warnings.find(issue=>issue.id==="table-column-alignment-expected-1-items-amount");
  assert.ok(amount);
  assert.equal(amount.expectedAlignment,"right");
  assert.equal(audit.hasErrors,false,"formatting guidance must not block an otherwise valid invoice");
});

test("actual print audit blocks printing when one invoice item row is rendered as multiple fragments",()=>{
 const audit=analyzeRenderedInvoiceMetrics({
  pages:[{pageNumber:2,width:793.7,height:1122.5,blocks:[{
   id:"items-page-2",type:"items_table",
   bounds:{left:10,top:20,right:700,bottom:600},
   rows:[{
    itemNumber:14,label:"Custom embroidered fabric",geometryAvailable:true,
    left:10,top:30,right:700,bottom:510,height:480,
    breakInside:"avoid",pageBreakInside:"avoid",
    renderedFragmentCount:2,
    renderedFragments:[
     {left:10,top:30,right:700,bottom:280,width:690,height:250},
     {left:10,top:300,right:700,bottom:510,width:690,height:210}
    ],
    cells:[{columnKey:"description",columnLabel:"Description",hasContent:true,fontSizePx:10}]
   }]
  }]}]
 });
 const split=audit.warnings.find(issue=>issue.id==="item-row-split-2-items-page-2-14");
 assert.ok(split);
 assert.equal(split.severity,"error");
 assert.equal(split.itemNumber,14);
 assert.equal(split.renderedFragmentCount,2);
 assert.match(split.detail,/not staying together/i);
 assert.equal(audit.hasErrors,true,"a physically split row is a print-blocking issue");
});

test("actual print audit checks table text readability and heading-to-row typography",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[{pageNumber:2,width:793.7,height:1122.5,blocks:[{
      id:"items",type:"items_table",
      headerCells:[{label:"Description",fontSizePx:12},{label:"Amount",fontSizePx:12}],
      rows:[{itemNumber:7,cells:[
        {columnKey:"description",columnLabel:"Description",columnIndex:0,textAlign:"left",hasContent:true,fontSizePx:5.8},
        {columnKey:"amount",columnLabel:"Amount",columnIndex:1,textAlign:"right",hasContent:true,fontSizePx:5.8}
      ]}]
    }]}]
  });
  const smallText=audit.warnings.find(issue=>issue.id==="table-small-text-2-items-7");
  assert.ok(smallText);
  assert.equal(smallText.fontSizePx,5.8);
  assert.equal(smallText.columnKey,"description");
  const mismatch=audit.warnings.find(issue=>issue.id==="table-header-body-font-mismatch-2-items");
  assert.ok(mismatch);
  assert.equal(mismatch.headerFontSizePx,12);
  assert.equal(mismatch.bodyFontSizePx,5.8);
});


test("actual print audit detects uneven cell spacing and vertical alignment within a row",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[{pageNumber:1,width:793.7,height:1122.5,blocks:[{
      id:"items",type:"items_table",
      rows:[{itemNumber:3,cells:[
        {columnKey:"description",columnLabel:"Description",hasContent:true,fontSizePx:9,textAlign:"left",verticalAlign:"middle",paddingTopPx:4,paddingRightPx:4,paddingBottomPx:4,paddingLeftPx:4},
        {columnKey:"amount",columnLabel:"Amount",hasContent:true,fontSizePx:9,textAlign:"right",verticalAlign:"top",paddingTopPx:9,paddingRightPx:4,paddingBottomPx:9,paddingLeftPx:4}
      ]}]
    }]}]
  });
  assert.ok(audit.warnings.some(issue=>issue.id==="table-cell-spacing-inconsistent-1-items-3"));
  assert.ok(audit.warnings.some(issue=>issue.id==="table-cell-vertical-alignment-1-items-3"));
});

test("tall item-row warnings name the row and the column that wrapped more than estimated", () => {
  const audit = analyzeRenderedInvoiceMetrics({
    pages: [{
      pageNumber: 2,
      width: 793.7,
      height: 1122.5,
      itemCount: 1,
      itemCapacityMm: 80,
      estimatedItemRowHeightMm: 9,
      blocks: [{
        id: "items",
        type: "items_table",
        tablePresent: true,
        bounds: { left: 0, top: 0, right: 700, bottom: 600 },
        rows: [{
          itemNumber: 7,
          label: "Printed fabric",
          geometryAvailable: true,
          left: 0, top: 20, right: 700, bottom: 80,
          height: 60,
          estimatedHeightMm: 9,
          breakInside: "avoid",
          cellOverflowAxes: [],
          cells: [{
            columnKey: "description",
            columnLabel: "Description",
            estimatedLines: 1,
            actualLines: 3,
            lineCountSource: "range",
            hasContent: true
          }]
        }]
      }]
    }]
  }, { pageSize: "A4", orientation: "portrait" });

  const issue = audit.warnings.find(item => item.id === "item-row-height-estimate-2-items-7");
  assert.ok(issue);
  assert.equal(issue.title, "An invoice item row is taller than planned");
  assert.equal(issue.itemNumber, 7);
  assert.equal(issue.columnKey, "description");
  assert.equal(issue.columnLabel, "Description");
  assert.equal(issue.estimatedLines, 1);
  assert.equal(issue.actualLines, 3);
  assert.match(issue.detail, /Item 7/);
  assert.match(issue.detail, /Description column wraps to 3 lines instead of the 1 estimated/);
  assert.match(issue.detail, /Widen that column/);
});

test("actual print audit blocks printing when rendered item rows overlap invoice totals",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:2,
      width:793.7,
      height:1122.5,
      contentAreaHeightPx:1000,
      blocks:[
        {
          id:"items",type:"items_table",
          bounds:{left:30,top:180,right:760,bottom:780},
          rows:[{
            itemNumber:8,label:"Premium cotton fabric",
            geometryAvailable:true,left:30,top:520,right:760,bottom:566,
            height:46,estimatedHeightMm:9,cells:[]
          }]
        },
        {
          id:"totals",type:"totals",label:"Invoice totals",hasContent:true,
          bounds:{left:580,top:548,right:760,bottom:720},
          rows:[]
        },
        {
          id:"signature",type:"field",fieldKey:"signature",label:"Authorised signature",
          hasContent:true,bounds:{left:580,top:740,right:760,bottom:790},rows:[]
        }
      ]
    }]
  });
  const issue=audit.warnings.find(item=>item.id==="item-closing-overlap-2-items-8-totals");
  assert.ok(issue);
  assert.equal(issue.severity,"error");
  assert.equal(issue.title,"An item row overlaps invoice closing details");
  assert.equal(issue.itemNumber,8);
  assert.equal(issue.blockId,"items");
  assert.equal(issue.overlappingBlockId,"totals");
  assert.ok(issue.overlapWidthPx>0);
  assert.ok(issue.overlapHeightPx>0);
  assert.equal(issue.suggestedShiftYPercent,2.4,"the measured shift includes a small safety gap and uses printable-area height");
  assert.equal(audit.hasErrors,true);
});

test("actual print audit warns when an item row enters the printer-safe area and blocks rows beyond paper",()=>{
  const page={
    pageNumber:1,width:793.7,height:1122.5,
    blocks:[{id:"items",type:"items_table",rows:[
      {itemNumber:1,geometryAvailable:true,left:30,top:100,right:760,bottom:1110,height:35},
      {itemNumber:2,geometryAvailable:true,left:30,top:1110,right:760,bottom:1135,height:25}
    ]}]
  };
  const audit=analyzeRenderedInvoiceMetrics({pages:[page]},{printMargins:{top:0,right:0,bottom:0,left:0}});
  const safe=audit.warnings.find(issue=>issue.id==="item-row-printer-safe-margin-1-items-1");
  assert.ok(safe);
  assert.equal(safe.severity,"warning");
  assert.deepEqual(safe.edges,["bottom"]);
  const beyond=audit.warnings.find(issue=>issue.id==="item-row-page-boundary-1-items-2");
  assert.ok(beyond);
  assert.equal(beyond.severity,"error");
  assert.deepEqual(beyond.edges,["bottom"]);
  assert.equal(audit.hasErrors,true);
});

test("closing-detail overlap audit provides a measured safe repositioning distance",()=>{
  const audit=analyzeRenderedInvoiceMetrics({pages:[{
    pageNumber:1,width:793.7,height:1122.5,contentAreaHeightPx:1000,
    blocks:[
      {id:"totals",type:"totals",label:"Invoice totals",hasContent:true,bounds:{left:500,top:700,right:760,bottom:810}},
      {id:"bank",type:"field",fieldKey:"bank_details",label:"Bank details",hasContent:true,bounds:{left:520,top:790,right:760,bottom:900}}
    ]
  }]});
  const issue=audit.warnings.find(item=>item.id==="closing-block-overlap-1-totals-bank");
  assert.ok(issue);
  assert.equal(issue.suggestedShiftYPercent,2.6);
});

test("actual print audit blocks overlapping totals, bank details and signature boxes",()=>{
  const audit=analyzeRenderedInvoiceMetrics({pages:[{
    pageNumber:2,width:793.7,height:1122.5,
    blocks:[
      {id:"totals",type:"totals",label:"Invoice totals",hasContent:true,bounds:{left:500,top:700,right:760,bottom:810}},
      {id:"bank",type:"field",fieldKey:"bank_details",label:"Bank details",hasContent:true,bounds:{left:520,top:780,right:760,bottom:900}},
      {id:"signature",type:"field",fieldKey:"signature",label:"Signature",hasContent:true,bounds:{left:600,top:860,right:760,bottom:940}},
      {id:"grand-total",type:"field",fieldKey:"grand_total",label:"Invoice total",hasContent:true,bounds:{left:500,top:790,right:740,bottom:835}}
    ]
  }]});
  const totalsBank=audit.warnings.find(issue=>issue.id==="closing-block-overlap-2-totals-bank");
  const bankSignature=audit.warnings.find(issue=>issue.id==="closing-block-overlap-2-bank-signature");
  const totalsField=audit.warnings.find(issue=>issue.id==="closing-block-overlap-2-totals-grand-total");
  assert.ok(totalsBank);
  assert.ok(bankSignature);
  assert.ok(totalsField);
  assert.equal(totalsBank.severity,"error");
  assert.ok(totalsBank.overlapHeightPx>0);
  assert.equal(audit.hasErrors,true);
});

test("actual print audit treats a standalone grand-total field as invoice closing content",()=>{
 const audit=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,width:793.7,height:1122.5,contentAreaHeightPx:1000,
  blocks:[
   {
    id:"items",type:"items_table",rows:[{
     itemNumber:4,label:"Printed fabric",visible:true,geometryAvailable:true,
     left:30,top:500,right:760,bottom:560,height:60
    }]
   },
   {
    id:"grand-total",type:"field",fieldKey:"grand_total",label:"Invoice total",hasContent:true,
    bounds:{left:500,top:540,right:760,bottom:600}
   }
  ]
 }]});
 const issue=audit.warnings.find(item=>item.id==="item-closing-overlap-1-items-4-grand-total");
 assert.ok(issue);
 assert.equal(issue.severity,"error");
 assert.equal(issue.overlappingBlockId,"grand-total");
 assert.equal(audit.hasErrors,true);
});

test("actual print audit does not flag separated closing details or rows inside safe margins",()=>{
  const audit=analyzeRenderedInvoiceMetrics({pages:[{
    pageNumber:1,width:793.7,height:1122.5,
    blocks:[
      {id:"items",type:"items_table",rows:[
        {itemNumber:1,geometryAvailable:true,left:30,top:100,right:760,bottom:600,height:500}
      ]},
      {id:"totals",type:"totals",label:"Invoice totals",hasContent:true,bounds:{left:500,top:700,right:760,bottom:790}},
      {id:"signature",type:"field",fieldKey:"signature",label:"Signature",hasContent:true,bounds:{left:500,top:820,right:760,bottom:870}}
    ]
  }]});
  assert.equal(audit.warnings.some(issue=>issue.id.startsWith("item-row-printer-safe-margin-")),false);
  assert.equal(audit.warnings.some(issue=>issue.id.startsWith("closing-block-overlap-")),false);
  assert.equal(audit.hasErrors,false);
});

test("actual print audit ignores closing elements that do not overlap item rows or have no content",()=>{
  const audit=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:1,
      width:793.7,
      height:1122.5,
      blocks:[
        {
          id:"items",type:"items_table",
          bounds:{left:30,top:180,right:760,bottom:780},
          rows:[{
            itemNumber:1,label:"Cotton fabric",
            geometryAvailable:true,left:30,top:520,right:760,bottom:548,
            height:28,estimatedHeightMm:9,cells:[]
          }]
        },
        {
          id:"totals",type:"totals",label:"Invoice totals",hasContent:true,
          bounds:{left:580,top:552,right:760,bottom:720},rows:[]
        },
        {
          id:"terms",type:"field",fieldKey:"terms",label:"Terms",hasContent:false,
          bounds:{left:30,top:525,right:500,bottom:580},rows:[]
        }
      ]
    }]
  });
  assert.equal(audit.warnings.some(item=>item.title==="An item row overlaps invoice closing details"),false);
});

test("tall item-row warnings still give a useful fallback when no single cell is responsible", () => {
  const audit = analyzeRenderedInvoiceMetrics({
    pages: [{
      pageNumber: 1,
      width: 793.7,
      height: 1122.5,
      blocks: [{
        id: "items",
        type: "items_table",
        bounds: { left: 0, top: 0, right: 700, bottom: 600 },
        rows: [{
          itemNumber: 2,
          geometryAvailable: true,
          top: 20, bottom: 80, left: 0, right: 700,
          height: 60,
          estimatedHeightMm: 9,
          cells: []
        }]
      }]
    }]
  });
  const issue = audit.warnings.find(item => item.id === "item-row-height-estimate-1-items-2");
  assert.ok(issue);
  assert.equal(issue.columnKey, null);
  assert.match(issue.detail, /font size, line spacing and cell padding/);
});

test("layout analysis reports overlapping elements without proposing an unsafe move", () => {
  const warnings = analyzeInvoiceLayout([
    { id: "one", type: "field", label: "Customer", x: 10, y: 10, w: 30, h: 10 },
    { id: "two", type: "text", label: "Address", x: 20, y: 12, w: 30, h: 10 }
  ]);
  const overlap = warnings.find(issue => issue.title === "Possible element overlap");
  assert.ok(overlap);
  assert.equal(overlap.blockId,"one");
  assert.equal(overlap.overlappingBlockId,"two");
  assert.equal(overlap.fixable, false);
});


test("page navigation groups page-specific warnings without counting global warnings", async () => {
  const { buildInvoicePageNavigation } = await import("./invoicePreviewNavigation.js");
  const pages = buildInvoicePageNavigation([
    { pageNumber: 1, itemCount: 8 },
    { pageNumber: 2, itemCount: 2, reservedClosingSpaceMm: 24 },
    { pageNumber: 3, itemCount: 0, closingOnly: true }
  ], [
    { pageNumber: 1, severity: "warning" },
    { pageNumber: 2, severity: "error" },
    { pageNumber: 2, severity: "warning" },
    { severity: "warning", title: "Global preview warning" }
  ]);

  assert.deepEqual(pages, [
    { pageNumber: 1, itemCount: 8, closingOnly: false, expandedTableForItem: false, reservedClosingSpaceMm: 0, itemCapacityMm: null, renderedItemHeightMm: null, itemSpaceUsedPercent: null, errorCount: 0, warningCount: 1, issueCount: 1 },
    { pageNumber: 2, itemCount: 2, closingOnly: false, expandedTableForItem: false, reservedClosingSpaceMm: 24, itemCapacityMm: null, renderedItemHeightMm: null, itemSpaceUsedPercent: null, errorCount: 1, warningCount: 1, issueCount: 2 },
    { pageNumber: 3, itemCount: 0, closingOnly: true, expandedTableForItem: false, reservedClosingSpaceMm: 0, itemCapacityMm: null, renderedItemHeightMm: null, itemSpaceUsedPercent: null, errorCount: 0, warningCount: 0, issueCount: 0 }
  ]);
});

test("page navigation shows verified or missing printed page labels without inventing checks",async()=>{
  const {buildInvoicePageNavigation}=await import("./invoicePreviewNavigation.js");
  const pages=buildInvoicePageNavigation([
    {
      pageNumber:1,itemCount:4,pageNumberLabelChecked:true,pageNumberLabelCorrect:true,
      pageNumberLabelText:"Items 1–4 · Page 1 of 2"
    },
    {
      pageNumber:2,itemCount:2,pageNumberLabelChecked:true,pageNumberLabelCorrect:false,
      pageNumberLabelText:"Items 5–6 · Page 3 of 4",
      continuationCaptionChecked:true,continuationCaptionCorrect:false
    },
    {pageNumber:3,itemCount:1}
  ]);
  assert.deepEqual(pages.map(page=>({
    pageNumberLabelChecked:page.pageNumberLabelChecked,
    pageNumberLabelCorrect:page.pageNumberLabelCorrect,
    pageNumberLabelText:page.pageNumberLabelText,
    pageNumberBadgePositionChecked:page.pageNumberBadgePositionChecked,
    pageNumberBadgePositionSafe:page.pageNumberBadgePositionSafe,
    continuationCaptionChecked:page.continuationCaptionChecked,
    continuationCaptionCorrect:page.continuationCaptionCorrect
  })),[
    {pageNumberLabelChecked:true,pageNumberLabelCorrect:true,pageNumberLabelText:"Items 1–4 · Page 1 of 2",pageNumberBadgePositionChecked:undefined,pageNumberBadgePositionSafe:undefined,continuationCaptionChecked:undefined,continuationCaptionCorrect:undefined},
    {pageNumberLabelChecked:true,pageNumberLabelCorrect:false,pageNumberLabelText:"Items 5–6 · Page 3 of 4",pageNumberBadgePositionChecked:undefined,pageNumberBadgePositionSafe:undefined,continuationCaptionChecked:true,continuationCaptionCorrect:false},
    {pageNumberLabelChecked:undefined,pageNumberLabelCorrect:undefined,pageNumberLabelText:undefined,pageNumberBadgePositionChecked:undefined,pageNumberBadgePositionSafe:undefined,continuationCaptionChecked:undefined,continuationCaptionCorrect:undefined}
  ]);
});

test("page navigation passes through measured row height and capacity without inventing missing values", async () => {
  const { buildInvoicePageNavigation } = await import("./invoicePreviewNavigation.js");
  const pages = buildInvoicePageNavigation([
    { pageNumber: 1, itemCount: 4, itemCapacityMm: 40, renderedItemHeightMm: 30, itemSpaceUsedPercent: 75 },
    { pageNumber: 2, itemCount: 0, closingOnly: true, itemCapacityMm: null, renderedItemHeightMm: null, itemSpaceUsedPercent: null }
  ]);
  assert.deepEqual(pages.map(page => ({
    itemCapacityMm: page.itemCapacityMm,
    renderedItemHeightMm: page.renderedItemHeightMm,
    itemSpaceUsedPercent: page.itemSpaceUsedPercent
  })), [
    { itemCapacityMm: 40, renderedItemHeightMm: 30, itemSpaceUsedPercent: 75 },
    { itemCapacityMm: null, renderedItemHeightMm: null, itemSpaceUsedPercent: null }
  ]);
});


test("page navigation exposes readable invoice item ranges without guessing missing values", async () => {
  const { buildInvoicePageNavigation } = await import("./invoicePreviewNavigation.js");
  const pages = buildInvoicePageNavigation([
    { pageNumber: 1, itemCount: 4, firstItemNumber: 1, lastItemNumber: 4 },
    { pageNumber: 2, itemCount: 1, firstItemNumber: 5, lastItemNumber: 5 },
    { pageNumber: 3, itemCount: 0, closingOnly: true, firstItemNumber: null, lastItemNumber: null },
    { pageNumber: 4, itemCount: 2, firstItemNumber: 0, lastItemNumber: 2 }
  ]);
  assert.deepEqual(pages.map(page => page.itemRangeLabel), [
    "Items 1–4",
    "Item 5",
    undefined,
    undefined
  ]);
  assert.equal(pages[0].firstItemNumber, 1);
  assert.equal(pages[0].lastItemNumber, 4);
  assert.equal(Object.hasOwn(pages[2], "itemRangeLabel"), false);

  const affectedPageSummaries = buildInvoicePageNavigation([
    { pageNumber: 1, itemCount: 1 },
    { pageNumber: 2, itemCount: 1 }
  ], [{ affectedPages: [1, 2], severity: "error" }]);
  assert.deepEqual(
    affectedPageSummaries.map(page => [page.errorCount, page.issueCount]),
    [[1, 1], [1, 1]]
  );
});

test("page-specific print review keeps global and multi-page findings visible", async () => {
  const { filterInvoicePreviewWarnings } = await import("./invoicePreviewNavigation.js");
  const warnings = [
    { id: "page-one", pageNumber: 1 },
    { id: "page-two", pageNumber: 2 },
    { id: "global", title: "Whole invoice" },
    { id: "both-pages", affectedPages: [1, 2] },
    { id: "unrelated-page", affectedPages: [3, 4] }
  ];
  assert.deepEqual(
    filterInvoicePreviewWarnings(warnings, 2).map(issue => issue.id),
    ["page-two", "global", "both-pages"]
  );
  assert.deepEqual(
    filterInvoicePreviewWarnings(warnings, 1).map(issue => issue.id),
    ["page-one", "global", "both-pages"]
  );
  assert.deepEqual(
    filterInvoicePreviewWarnings(warnings).map(issue => issue.id),
    warnings.map(issue => issue.id)
  );
  assert.deepEqual(filterInvoicePreviewWarnings(null, 2), []);
});

test("page navigation tolerates missing page data and malformed warnings", async () => {
  const { buildInvoicePageNavigation } = await import("./invoicePreviewNavigation.js");
  assert.deepEqual(buildInvoicePageNavigation(null, null), []);
  assert.deepEqual(buildInvoicePageNavigation([{}, { pageNumber: "4", itemCount: -3 }], [null, { pageNumber: 4, severity: "error" }]), [
    { pageNumber: 1, itemCount: 0, closingOnly: false, expandedTableForItem: false, reservedClosingSpaceMm: 0, itemCapacityMm: null, renderedItemHeightMm: null, itemSpaceUsedPercent: null, errorCount: 0, warningCount: 0, issueCount: 0 },
    { pageNumber: 4, itemCount: 0, closingOnly: false, expandedTableForItem: false, reservedClosingSpaceMm: 0, itemCapacityMm: null, renderedItemHeightMm: null, itemSpaceUsedPercent: null, errorCount: 1, warningCount: 0, issueCount: 1 }
  ]);
});


test("layout assistant suggests an off-page position correction only when it is collision-free", () => {
  const blocks = [
    { id: "outside", type: "field", label: "Customer", x: 95, y: 10, w: 10, h: 10 },
    { id: "other", type: "field", label: "Date", x: 10, y: 10, w: 20, h: 10 }
  ];
  const [suggestion] = buildInvoiceLayoutOptimizationSuggestions(blocks);
  assert.equal(suggestion.action, "move-inside-page");
  assert.deepEqual(suggestion.next, { x: 90, y: 10 });

  const applied = applyInvoiceLayoutOptimizationSuggestion(blocks, suggestion);
  assert.equal(applied.changed, true);
  assert.deepEqual(
    { x: applied.blocks[0].x, y: applied.blocks[0].y, w: applied.blocks[0].w, h: applied.blocks[0].h },
    { x: 90, y: 10, w: 10, h: 10 }
  );
  assert.equal(blocks[0].x, 95, "the original design remains unchanged");
});

test("layout assistant does not propose a position that would overlap another element", () => {
  const blocks = [
    { id: "outside", type: "field", x: 95, y: 10, w: 10, h: 10 },
    { id: "edge", type: "field", x: 90, y: 10, w: 10, h: 10 }
  ];
  const suggestions = buildInvoiceLayoutOptimizationSuggestions(blocks);
  assert.equal(suggestions.some(issue => issue.action === "move-inside-page"), false);
});

test("layout assistant normalizes visible item columns and preserves hidden columns", () => {
  const hidden = { key: "internal", width: 37, visible: false, label: "Hidden" };
  const blocks = [{
    id: "items",
    type: "items_table",
    x: 0, y: 20, w: 100, h: 40,
    columns: [
      { key: "description", width: 60, label: "Description" },
      { key: "amount", width: 60, label: "Amount" },
      hidden
    ]
  }];
  const [suggestion] = buildInvoiceLayoutOptimizationSuggestions(blocks);
  assert.equal(suggestion.action, "normalize-item-columns");
  const applied = applyInvoiceLayoutOptimizationSuggestion(blocks, suggestion);
  assert.equal(applied.changed, true);
  const updated = applied.blocks[0].columns;
  assert.ok(Math.abs(updated.filter(column => column.visible !== false).reduce((sum, column) => sum + column.width, 0) - 100) < 0.001);
  assert.deepEqual(updated[2], hidden);
  assert.equal(updated[0].key, "description");
  assert.equal(updated[1].key, "amount");
});

test("column optimizer previews a wider diagnostic column while preserving the 100% table width", () => {
  const hidden = { key: "legacy", label: "Hidden detail", width: 23, visible: false, order: 8 };
  const block = {
    id: "items",
    type: "items_table",
    columns: [
      { key: "sr", label: "#", width: 8, order: 0, visible: true },
      { key: "description", label: "Description", width: 18, order: 1, visible: true },
      { key: "designNumber", label: "Design No.", width: 12, order: 2, visible: true },
      { key: "hsnCode", label: "HSN", width: 8, order: 3, visible: true },
      { key: "quantity", label: "Qty", width: 8, order: 4, visible: true },
      { key: "unitPrice", label: "Rate", width: 18, order: 5, visible: true },
      { key: "amount", label: "Amount", width: 28, order: 6, visible: true },
      hidden
    ]
  };
  const issue = {
    blockId: "items",
    columnKey: "description",
    columnLabel: "Description",
    estimatedLines: 1,
    actualLines: 3
  };
  const preview = buildInvoiceColumnOptimizationPreview(block, issue);
  assert.ok(preview);
  assert.equal(preview.suggestion.action, "optimize-item-column");
  assert.equal(preview.currentTargetWidth, 18);
  assert.equal(preview.suggestedTargetWidth, 54);
  assert.equal(preview.visibleTotalBefore, 100);
  assert.equal(preview.visibleTotalAfter, 100);
  assert.deepEqual(preview.beforeColumns.map(column=>column.key),block.columns.map(column=>column.key));
  assert.deepEqual(preview.afterColumns[7],hidden);
  assert.ok(preview.afterColumns.filter(column=>column.visible!==false).every(column=>column.width>=3));
  assert.ok(preview.changedColumns.some(column=>column.key==="description"&&column.change>0));
  assert.ok(preview.changedColumns.filter(column=>column.key!=="description").every(column=>column.change<=0));
  assert.equal(block.columns[1].width,18,"preview generation does not mutate the saved table");
});

test("column optimizer refuses unsafe or ambiguous width layouts", () => {
  const base = {
    id: "items",
    type: "items_table",
    columns: [
      { key: "description", label: "Description", width: 50, visible: true },
      { key: "amount", label: "Amount", width: 50, visible: true }
    ]
  };
  const issue = { columnKey: "description", estimatedLines: 1, actualLines: 2 };
  assert.equal(buildInvoiceColumnOptimizationPreview(base,{...issue,actualLines:1}),null);
  assert.equal(buildInvoiceColumnOptimizationPreview(base,{...issue,columnKey:"missing"}),null);
  assert.equal(buildInvoiceColumnOptimizationPreview({...base,columns:[
    {key:"description",width:40,visible:true},
    {key:"amount",width:40,visible:true}
  ]},issue),null,"non-100% layouts must be normalized before optimization");
  assert.equal(buildInvoiceColumnOptimizationPreview({...base,columns:[
    {key:"description",width:97,visible:true},
    {key:"amount",width:3,visible:true}
  ]},issue),null,"there must be enough width to redistribute safely");
});

test("applying a column preview is reversible, preserves hidden columns and rejects stale widths", () => {
  const block = {
    id: "items",
    type: "items_table",
    columns: [
      { key: "description", label: "Description", width: 30, visible: true, order: 0 },
      { key: "designNumber", label: "Design No.", width: 30, visible: true, order: 1 },
      { key: "amount", label: "Amount", width: 40, visible: true, order: 2 },
      { key: "hidden", label: "Hidden", width: 17, visible: false, order: 3 }
    ]
  };
  const issue = { columnKey: "description", columnLabel: "Description", estimatedLines: 1, actualLines: 2 };
  const preview = buildInvoiceColumnOptimizationPreview(block,issue);
  assert.ok(preview);
  const applied = applyInvoiceLayoutOptimizationSuggestion([block],preview.suggestion);
  assert.equal(applied.changed,true);
  const updated = applied.blocks[0].columns;
  assert.ok(updated[0].width>block.columns[0].width);
  assert.deepEqual(updated[3],block.columns[3]);
  assert.equal(updated.reduce((sum,column)=>sum+(column.visible===false?0:column.width),0),100);
  assert.equal(block.columns[0].width,30,"the original block remains unchanged");

  const stale = [{...block,columns:block.columns.map((column,index)=>index===0?{...column,width:31}:column)}];
  const rejected = applyInvoiceLayoutOptimizationSuggestion(stale,preview.suggestion);
  assert.equal(rejected.changed,false);
  assert.match(rejected.reason,/changed after this preview/);
  assert.equal(stale[0].columns[0].width,31);
});

test("layout assistant offers text fitting for visible text blocks and ignores hidden or non-text elements", () => {
  const blocks = [
    { id: "address", type: "text", text: "Long address", fontSize: 16, visible: true },
    { id: "hidden", type: "text", text: "Hidden", fontSize: 16, visible: false },
    { id: "logo", type: "logo", fieldKey: "logo", fontSize: 12, visible: true }
  ];
  const suggestions = buildInvoiceLayoutOptimizationSuggestions(blocks, [], [
    { fixAction: "fit-text", blockId: "address", suggestedFontSize: 9 },
    { fixAction: "fit-text", blockId: "hidden", suggestedFontSize: 9 },
    { fixAction: "fit-text", blockId: "logo", suggestedFontSize: 9 }
  ]);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].action, "fit-text");
  const applied = applyInvoiceLayoutOptimizationSuggestion(blocks, suggestions[0]);
  assert.equal(applied.changed, true);
  assert.equal(applied.blocks[0].fontSize, 9);
  assert.equal(blocks[0].fontSize, 16);
});

test("stale layout suggestions do not overwrite newer element edits", () => {
  const blocks = [{ id: "outside", type: "field", x: 95, y: 10, w: 10, h: 10 }];
  const [suggestion] = buildInvoiceLayoutOptimizationSuggestions(blocks);
  const edited = [{ ...blocks[0], x: 80 }];
  const result = applyInvoiceLayoutOptimizationSuggestion(edited, suggestion);
  assert.equal(result.changed, false);
  assert.match(result.reason, /changed after this suggestion/);
  assert.equal(result.blocks[0].x, 80);
});

test("applying the optimization plan changes layout only and keeps financial fields untouched", () => {
  const blocks = [
    { id: "outside", type: "field", x: 95, y: 10, w: 10, h: 10, amount: 1200, tax: 18, due: 500 },
    { id: "items", type: "items_table", x: 0, y: 20, w: 100, h: 40, columns: [{ key: "description", width: 70 }, { key: "amount", width: 70 }] }
  ];
  const suggestions = buildInvoiceLayoutOptimizationSuggestions(blocks);
  const result = applyInvoiceLayoutOptimizationPlan(blocks, suggestions);
  assert.equal(result.changed, true);
  assert.equal(result.appliedCount, 2);
  assert.equal(result.blocks[0].amount, 1200);
  assert.equal(result.blocks[0].tax, 18);
  assert.equal(result.blocks[0].due, 500);
  assert.equal(blocks[0].x, 95);
});


test("coordinated layout optimizations preserve every invoice content and financial field",()=>{
  const hiddenColumn={key:"internal",label:"Internal note",width:17,visible:false,order:4,custom:"preserve"};
  const blocks=[
    {
      id:"business",type:"field",fieldKey:"company_name",label:"Business name",
      text:"Bhanderi InfoTech",value:"Bhanderi InfoTech",
      x:95,y:8,w:10,h:8,fontSize:12,
      amount:1200,tax:18,due:500,
      customFields:{registeredName:"Bhanderi InfoTech Pvt Ltd",reference:"GST-27"}
    },
    {
      id:"items",type:"items_table",label:"Invoice items",x:0,y:20,w:100,h:40,
      columns:[
        {key:"description",label:"Description",fieldKey:"orderName",width:60,visible:true,order:0,custom:"keep description"},
        {key:"amount",label:"Amount",fieldKey:"amount",width:60,visible:true,order:1,custom:"keep amount"},
        hiddenColumn
      ],
      rows:[{
        itemNumber:1,description:"ગુજરાતી કાપડ",quantity:2,unitPrice:125,
        lineAmount:250,taxPercentage:18,discountRate:5,
        customFields:{designNumber:"D-001",hsn:"5208"}
      }],
      taxPercentage:18,discountRate:5
    },
    {
      id:"totals",type:"totals",label:"Invoice totals",
      x:60,y:60,w:35,h:10,
      subtotal:250,tax:45,grandTotal:295,amountPaid:100,balanceDue:195,
      paymentReference:"PAY-001",notes:"Do not rewrite settlement content"
    }
  ];
  const sourceSnapshot=JSON.stringify(blocks);
  const suggestions=buildInvoiceLayoutOptimizationSuggestions(blocks,[],[
    {fixAction:"fit-text",blockId:"business",suggestedFontSize:9}
  ]);
  const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,suggestions);
  const applied=applyInvoiceLayoutOptimizationPlan(blocks,suggestions);
  assert.ok(preview?.appliedCount>0);
  assert.equal(applied.changed,true);

  const layoutKeys=new Set(["x","y","w","h","fontSize","autoFitText","columns","tableColumns"]);
  const contentSignature=items=>items.map(block=>{
    const content={};
    Object.keys(block).sort().forEach(key=>{
      if(!layoutKeys.has(key))content[key]=block[key];
    });
    return content;
  });
  assert.deepEqual(contentSignature(preview.blocks),contentSignature(blocks),
    "the coordinated review preview must not rewrite any stored field, text, row or financial content");
  assert.deepEqual(contentSignature(applied.blocks),contentSignature(blocks),
    "applying the plan must change layout only");
  assert.deepEqual(preview.blocks[1].columns.map(({width,...column})=>column),
    blocks[1].columns.map(({width,...column})=>column),
    "visible column identity and metadata must be preserved");
  assert.deepEqual(preview.blocks[1].columns[2],hiddenColumn,
    "hidden column width and metadata must remain unchanged");
  assert.deepEqual(blocks.map(block=>block.id),["business","items","totals"]);
  assert.equal(JSON.stringify(blocks),sourceSnapshot,
    "preview and application must not mutate the original design");
});

test("combined layout review previews positions, text size and table columns without mutating the design", () => {
  const hidden = { key: "internal", label: "Hidden", width: 18, visible: false };
  const blocks = [
    { id: "customer", type: "field", label: "Customer", x: 95, y: 10, w: 10, h: 10, fontSize: 12, amount: 900, tax: 18 },
    {
      id: "items",
      type: "items_table",
      label: "Invoice items",
      x: 0, y: 20, w: 100, h: 40,
      columns: [
        { key: "description", label: "Description", width: 60 },
        { key: "amount", label: "Amount", width: 60 },
        hidden
      ]
    }
  ];
  const suggestions = buildInvoiceLayoutOptimizationSuggestions(blocks, [], [
    { fixAction: "fit-text", blockId: "customer", suggestedFontSize: 9 }
  ]);
  const preview = buildInvoiceLayoutOptimizationPlanPreview(blocks, suggestions);

  assert.ok(preview);
  assert.equal(preview.appliedCount, 3);
  assert.equal(preview.skippedCount, 0);
  assert.equal(preview.changes.length, 3);
  assert.equal(preview.blocks[0].x, 90);
  assert.equal(preview.blocks[0].fontSize, 9);
  assert.equal(preview.blocks[0].amount, 900);
  assert.equal(preview.blocks[0].tax, 18);
  assert.equal(preview.blocks[1].columns.filter(column => column.visible !== false).reduce((sum, column) => sum + column.width, 0), 100);
  assert.deepEqual(preview.blocks[1].columns[2], hidden);
  assert.match(preview.changes.find(change => change.action === "move-inside-page").summary, /95\.0%, 10\.0% to 90\.0%, 10\.0%/);
  assert.match(preview.changes.find(change => change.action === "fit-text").summary, /12\.0 px → 9\.0 px/);
  assert.match(preview.changes.find(change => change.action === "normalize-item-columns").summary, /Description 60\.0% → 50\.0%/);
  assert.equal(blocks[0].x, 95);
  assert.equal(blocks[0].fontSize, 12);
  assert.equal(blocks[1].columns[0].width, 60);
  assert.equal(preview.baseSnapshot, JSON.stringify(blocks));
});

test("combined layout review counts stale suggestions as skipped and leaves source blocks unchanged", () => {
  const blocks = [{ id: "customer", type: "field", label: "Customer", x: 95, y: 10, w: 10, h: 10 }];
  const suggestions = buildInvoiceLayoutOptimizationSuggestions(blocks);
  suggestions.push({
    id: "stale-font",
    action: "fit-text",
    blockId: "customer",
    title: "Fit text in Customer",
    expectedFontSize: 99,
    nextFontSize: 8
  });
  const preview = buildInvoiceLayoutOptimizationPlanPreview(blocks, suggestions);
  assert.equal(preview.appliedCount, 1);
  assert.equal(preview.skippedCount, 1);
  assert.equal(preview.changes.length, 1);
  assert.equal(preview.blocks[0].x, 90);
  assert.equal(preview.blocks[0].fontSize, undefined);
  assert.equal(blocks[0].x, 95);
});

test("combined layout preview owns detached nested blocks for applied and stale plans",()=>{
  const blocks=[
    {
      id:"stable",type:"field",label:"Customer address",
      x:10,y:10,w:30,h:10,
      customContent:{
        text:"Keep this wording",
        values:[{key:"address-line",value:"Ring Road, Surat"}]
      }
    },
    {
      id:"edge",type:"field",label:"Customer",
      x:95,y:10,w:10,h:10,
      data:{amount:900,tax:18,items:[{description:"Preserve this item",quantity:2}]}
    }
  ];
  const sourceSnapshot=JSON.stringify(blocks);
  const suggestion={
    id:"move-edge-inside",
    action:"move-inside-page",
    blockId:"edge",
    title:"Move Customer inside the page",
    expected:{x:95,y:10,w:10,h:10},
    next:{x:90,y:10}
  };
  const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,[suggestion]);
  assert.equal(preview.appliedCount,1);
  assert.equal(preview.blocks[1].x,90);
  assert.notEqual(preview.blocks,blocks);
  assert.notEqual(preview.blocks[0],blocks[0],
    "even unchanged preview elements must be separate objects");
  assert.notEqual(preview.blocks[0].customContent,blocks[0].customContent);
  assert.notEqual(preview.blocks[0].customContent.values,blocks[0].customContent.values);
  assert.notEqual(preview.blocks[1].data.items,blocks[1].data.items);

  preview.blocks[0].customContent.values[0].value="Changed only inside the preview";
  preview.blocks[1].data.items[0].description="Changed preview wording";
  preview.blocks[1].data.amount=1;
  assert.equal(JSON.stringify(blocks),sourceSnapshot,
    "editing preview-only data must not mutate source text, item values or financial fields");
  assert.equal(preview.baseSnapshot,sourceSnapshot,
    "the stale-design guard must retain the original design snapshot");

  const staleSuggestion={
    ...suggestion,
    expected:{x:12,y:10,w:30,h:10}
  };
  const stalePreview=buildInvoiceLayoutOptimizationPlanPreview(blocks,[staleSuggestion]);
  assert.equal(stalePreview.appliedCount,0);
  assert.equal(stalePreview.skippedCount,1);
  assert.notEqual(stalePreview.blocks[0],blocks[0],
    "a preview with no applicable fixes must still be detached");
  stalePreview.blocks[0].customContent.text="Stale preview edit";
  assert.equal(JSON.stringify(blocks),sourceSnapshot);
});

test("combined layout preview records page geometry and template context",()=>{
  const blocks=[{
    id:"customer",type:"field",label:"Customer",x:95,y:10,w:10,h:10
  }];
  const suggestions=[{
    id:"move-customer",action:"move-inside-page",blockId:"customer",
    expected:{x:95,y:10,w:10,h:10},next:{x:90,y:10}
  }];
  const portraitContext={
    templateId:"template-a",
    pageSize:"A4",
    orientation:"portrait",
    printMargins:{top:5,right:5,bottom:5,left:5},
    background:{url:"/invoice-bg.png",fit:"contain"},
    defaultColumns:[{key:"description",width:60},{key:"amount",width:40}]
  };
  const portrait=buildInvoiceLayoutOptimizationPlanPreview(
    blocks,suggestions,portraitContext.defaultColumns,portraitContext
  );
  const landscape=buildInvoiceLayoutOptimizationPlanPreview(
    blocks,suggestions,portraitContext.defaultColumns,
    {...portraitContext,orientation:"landscape"}
  );
  const differentMargins=buildInvoiceLayoutOptimizationPlanPreview(
    blocks,suggestions,portraitContext.defaultColumns,
    {...portraitContext,printMargins:{...portraitContext.printMargins,left:12}}
  );
  const differentBackground=buildInvoiceLayoutOptimizationPlanPreview(
    blocks,suggestions,portraitContext.defaultColumns,
    {...portraitContext,background:{...portraitContext.background,url:"/new-bg.png"}}
  );
  assert.equal(portrait.contextSnapshot,JSON.stringify(portraitContext));
  assert.notEqual(portrait.contextSnapshot,landscape.contextSnapshot,
    "orientation changes invalidate a proposal made for another page geometry");
  assert.notEqual(portrait.contextSnapshot,differentMargins.contextSnapshot,
    "print-margin changes invalidate a proposal measured against the old printable area");
  assert.notEqual(portrait.contextSnapshot,differentBackground.contextSnapshot,
    "changing the page background invalidates the old rendered overlap/asset context");
});

test("combined layout review returns no plan when no suggestions are supplied", () => {
  assert.equal(buildInvoiceLayoutOptimizationPlanPreview([], []), null);
});


test("rendered layout optimizer widens a measured wrapping column and expands the table only into clear space", () => {
  const blocks = [
    {
      id: "items",
      type: "items_table",
      x: 5, y: 20, w: 90, h: 40, fontSize: 8,
      columns: [
        { key: "description", label: "Description", width: 20, visible: true },
        { key: "amount", label: "Amount", width: 80, visible: true }
      ]
    },
    { id: "totals", type: "totals", x: 60, y: 70, w: 35, h: 20 }
  ];
  const suggestions = buildInvoiceRenderedLayoutOptimizationSuggestions(blocks, [
    {
      id: "row-height",
      title: "An invoice item row is taller than planned",
      blockId: "items",
      columnKey: "description",
      columnLabel: "Description",
      estimatedLines: 1,
      actualLines: 2
    },
    {
      id: "capacity",
      title: "Invoice items exceed their allocated page space",
      blockId: "items"
    }
  ]);

  assert.equal(suggestions.length, 2);
  assert.equal(suggestions[0].action, "optimize-item-column");
  assert.equal(suggestions[1].action, "increase-item-table-height");
  assert.equal(suggestions[1].nextHeight, 48.5);

  const preview = buildInvoiceLayoutOptimizationPlanPreview(blocks, suggestions);
  assert.equal(preview.appliedCount, 2);
  assert.equal(preview.blocks[0].h, 48.5);
  assert.ok(preview.blocks[0].columns[0].width > 20);
  assert.equal(preview.blocks[0].columns.reduce((sum, column) => sum + column.width, 0), 100);
  assert.equal(preview.blocks[1].y, 70);
  assert.equal(blocks[0].h, 40);
  assert.equal(blocks[0].columns[0].width, 20);
  assert.match(preview.changes.find(change => change.action === "increase-item-table-height").summary, /40\.0% → 48\.5%/);
});

test("rendered layout optimizer previews and applies a safe closing-element shift from measured row overlap",()=>{
  const blocks=[
    {
      id:"items",type:"items_table",label:"Items",
      x:5,y:20,w:90,h:40,fontSize:8,
      columns:[
        {key:"description",label:"Description",width:60,visible:true},
        {key:"amount",label:"Amount",width:40,visible:true}
      ]
    },
    {id:"totals",type:"totals",label:"Invoice totals",x:60,y:61,w:35,h:20},
    {id:"signature",type:"field",fieldKey:"signature",label:"Signature",x:60,y:84,w:35,h:8}
  ];
  const warnings=[{
    id:"item-closing-overlap-2-items-8-totals",
    title:"An item row overlaps invoice closing details",
    blockId:"items",
    overlappingBlockId:"totals",
    itemNumber:8,
    suggestedShiftYPercent:2.4
  }];
  const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(blocks,warnings);
  assert.equal(suggestions.length,1);
  const suggestion=suggestions[0];
  assert.equal(suggestion.action,"move-closing-clear-of-items");
  assert.equal(suggestion.blockId,"totals");
  assert.equal(suggestion.nextY,63.4);
  assert.deepEqual(suggestion.measuredItemNumbers,[8]);

  const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,suggestions);
  assert.equal(preview.appliedCount,1);
  assert.equal(preview.skippedCount,0);
  assert.equal(preview.blocks[1].y,63.4);
  assert.match(preview.changes[0].summary,/Invoice totals from 61\.0% to 63\.4% \(\+2\.4%\)/);
  assert.match(preview.changes[0].summary,/item 8/);
  assert.equal(blocks[1].y,61,"preview creation must not mutate the saved design");

  const applied=applyInvoiceLayoutOptimizationSuggestion(blocks,suggestion);
  assert.equal(applied.changed,true);
  assert.equal(applied.blocks[1].y,63.4);
  assert.equal(blocks[1].y,61);

  const stale=[blocks[0],{...blocks[1],y:62},blocks[2]];
  const rejected=applyInvoiceLayoutOptimizationSuggestion(stale,suggestion);
  assert.equal(rejected.changed,false);
  assert.match(rejected.reason,/changed after this measurement/);
});


test("moving closing details clear of measured rows cannot leave them inside the item-table area or alter invoice content",()=>{
 const table={
  id:"items",type:"items_table",label:"Invoice items",x:5,y:20,w:90,h:40,visible:true,
  rows:[{
   itemNumber:1,description:"ગુજરાતી કાપડની અસલ વિગતો",quantity:2,unitPrice:125,
   lineAmount:250,taxPercentage:18,discountRate:5
  }],
  taxPercentage:18,discountRate:5
 };
 const totals={
  id:"totals",type:"totals",label:"Invoice totals",x:60,y:61,w:35,h:20,visible:true,
  subtotal:250,tax:45,grandTotal:295,amountPaid:100,balanceDue:195,
  paymentReference:"PAY-001",notes:"Keep settlement text exactly as saved"
 };
 const blocks=[table,totals];
 const warning={
  title:"An item row overlaps invoice closing details",
  blockId:"items",overlappingBlockId:"totals",itemNumber:1,suggestedShiftYPercent:2.4
 };

 // This movement would still overlap the 20–60% item-table rectangle. A
 // warning about a row alone must not authorize that unsafe placement.
 const stillInside=blocks.map(block=>block.id==="totals"?{...block,y:39}:block);
 const unsafeSuggestion={
  id:"closing-clear-totals",action:"move-closing-clear-of-items",blockId:"totals",
  expected:{x:60,y:39,w:35,h:20},
  expectedTable:{id:"items",x:5,y:20,w:90,h:40},
  nextY:42,shiftYPercent:3,measuredItemNumbers:[1]
 };
 const rejected=applyInvoiceLayoutOptimizationSuggestion(stillInside,unsafeSuggestion);
 assert.equal(rejected.changed,false);
 assert.match(rejected.reason,/overlaps another element/);

 // A valid movement clears the table rectangle and changes only the block's
 // position; item rows, tax, totals, payment references and notes stay intact.
 const safeBlocks=[table,{...totals,y:59,h:20}];
 const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(safeBlocks,[{
  ...warning,suggestedShiftYPercent:2.4
 }]);
 const suggestion=suggestions.find(item=>item.action==="move-closing-clear-of-items");
 assert.ok(suggestion);
 assert.ok(suggestion.nextY>=60,"the proposed closing element must sit below the item-table area");
 const beforeContent=JSON.stringify({
  rows:safeBlocks[0].rows,
  tableTax:safeBlocks[0].taxPercentage,
  tableDiscount:safeBlocks[0].discountRate,
  subtotal:safeBlocks[1].subtotal,
  tax:safeBlocks[1].tax,
  grandTotal:safeBlocks[1].grandTotal,
  amountPaid:safeBlocks[1].amountPaid,
  balanceDue:safeBlocks[1].balanceDue,
  paymentReference:safeBlocks[1].paymentReference,
  notes:safeBlocks[1].notes
 });
 const applied=applyInvoiceLayoutOptimizationSuggestion(safeBlocks,suggestion);
 assert.equal(applied.changed,true);
 assert.equal(applied.blocks[1].y,suggestion.nextY);
 assert.equal(JSON.stringify({
  rows:applied.blocks[0].rows,
  tableTax:applied.blocks[0].taxPercentage,
  tableDiscount:applied.blocks[0].discountRate,
  subtotal:applied.blocks[1].subtotal,
  tax:applied.blocks[1].tax,
  grandTotal:applied.blocks[1].grandTotal,
  amountPaid:applied.blocks[1].amountPaid,
  balanceDue:applied.blocks[1].balanceDue,
  paymentReference:applied.blocks[1].paymentReference,
  notes:applied.blocks[1].notes
 }),beforeContent);
 assert.equal(safeBlocks[1].y,59,"the source design remains unchanged until the caller applies the returned blocks");
});

test("rendered layout optimizer safely separates overlapping invoice closing details",()=>{
  const blocks=[
    {id:"totals",type:"totals",label:"Invoice totals",x:60,y:60,w:35,h:10},
    {id:"bank",type:"field",fieldKey:"bank_details",label:"Bank details",x:60,y:68,w:35,h:12},
    {id:"signature",type:"field",fieldKey:"signature",label:"Signature",x:60,y:84,w:35,h:8}
  ];
  const warnings=[{
    id:"closing-block-overlap-1-totals-bank",
    title:"Invoice closing details overlap",
    blockId:"totals",
    overlappingBlockId:"bank",
    suggestedShiftYPercent:2.6
  }];
  const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(blocks,warnings);
  assert.equal(suggestions.length,1);
  const suggestion=suggestions[0];
  assert.equal(suggestion.action,"move-closing-after-overlap");
  assert.equal(suggestion.blockId,"bank");
  assert.equal(suggestion.nextY,70.6);
  assert.deepEqual(suggestion.anchorLabels,["Invoice totals"]);

  const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,suggestions);
  assert.equal(preview.appliedCount,1);
  assert.equal(preview.skippedCount,0);
  assert.equal(preview.blocks[1].y,70.6);
  assert.match(preview.changes[0].summary,/Bank details from 68\.0% to 70\.6%/);
  assert.match(preview.changes[0].summary,/below Invoice totals/);
  assert.equal(blocks[1].y,68,"reviewing the proposed layout must not alter the saved design");

  const applied=applyInvoiceLayoutOptimizationSuggestion(blocks,suggestion);
  assert.equal(applied.changed,true);
  assert.equal(applied.blocks[1].y,70.6);
  assert.equal(blocks[1].y,68);

  const changedAnchor=blocks.map(block=>block.id==="totals"?{...block,y:59}:block);
  const stale=applyInvoiceLayoutOptimizationSuggestion(changedAnchor,suggestion);
  assert.equal(stale.changed,false);
  assert.match(stale.reason,/changed or became protected/);
});

test("closing-detail layout optimizer moves below a blocking element and declines when no page space remains",()=>{
  const makeBlocks=(signature)=>[
    {id:"totals",type:"totals",x:60,y:60,w:35,h:10},
    {id:"bank",type:"field",fieldKey:"bank_details",x:60,y:68,w:35,h:12},
    signature
  ];
  const warning=[{
    title:"Invoice closing details overlap",blockId:"totals",overlappingBlockId:"bank",
    suggestedShiftYPercent:2.6
  }];
  const blockedAtFirstPosition=buildInvoiceRenderedLayoutOptimizationSuggestions(
    makeBlocks({id:"signature",type:"field",fieldKey:"signature",x:60,y:72,w:35,h:10}),
    warning
  );
  const safeAlternative=blockedAtFirstPosition.find(item=>item.action==="move-closing-after-overlap");
  assert.ok(safeAlternative,"the optimizer should look below the signature rather than abandoning a safe move");
  assert.equal(safeAlternative.nextY,82.6);

  const offPage=buildInvoiceRenderedLayoutOptimizationSuggestions([
    {id:"totals",type:"totals",x:60,y:60,w:35,h:10},
    {id:"bank",type:"field",fieldKey:"bank_details",x:60,y:68,w:35,h:12},
    {id:"signature",type:"field",fieldKey:"signature",x:60,y:80,w:35,h:15}
  ],warning);
  assert.equal(offPage.some(item=>item.action==="move-closing-after-overlap"),false,
    "a move that clears the signature but pushes bank details beyond the page must be declined");
});

test("rendered layout optimizer refuses a closing-element shift that would collide or leave the page",()=>{
  const table={id:"items",type:"items_table",x:5,y:20,w:90,h:40,fontSize:8};
  const totals={id:"totals",type:"totals",x:60,y:61,w:35,h:20};
  const signature={id:"signature",type:"field",fieldKey:"signature",x:60,y:82,w:35,h:10};
  const blocked=buildInvoiceRenderedLayoutOptimizationSuggestions([table,totals,signature],[{
    title:"An item row overlaps invoice closing details",
    blockId:"items",overlappingBlockId:"totals",itemNumber:3,suggestedShiftYPercent:2.4
  }]);
  assert.equal(blocked.some(suggestion=>suggestion.action==="move-closing-clear-of-items"),false);
  const offPage=buildInvoiceRenderedLayoutOptimizationSuggestions([
    table,{...totals,y:80,h:18}
  ],[{
    title:"An item row overlaps invoice closing details",
    blockId:"items",overlappingBlockId:"totals",itemNumber:3,suggestedShiftYPercent:2.4
  }]);
  assert.equal(offPage.some(suggestion=>suggestion.action==="move-closing-clear-of-items"),false);
});

test("rendered layout optimizer keeps item typography fixed when actual preview detects auto-fit reduction",()=>{
  const table={
   id:"items",type:"items_table",x:0,y:10,w:100,h:40,fontSize:8,autoFitText:true,
   columns:[
    {key:"description",label:"Description",width:97,visible:true},
    {key:"amount",label:"Amount",width:3,visible:true}
   ],
   unitPrice:1200,taxPercentage:18
  };
  const blocks=[table,{id:"footer",type:"text",x:0,y:52,w:100,h:10}];
  const warnings=[{
   id:"reduced-font",
   title:"An invoice item is printed with reduced text",
   blockId:"items",
   blockType:"items_table",
   itemNumber:4,
   selectedFontSizePx:8,
   renderedFontSizePx:6
  }];
  const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(blocks,warnings);
  assert.equal(suggestions.length,1);
  assert.equal(suggestions[0].action,"disable-item-table-auto-fit");
  assert.equal(suggestions[0].expectedAutoFitText,true);
  const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,suggestions);
  assert.equal(preview.appliedCount,1);
  assert.equal(preview.blocks[0].autoFitText,false);
  assert.equal(preview.blocks[0].fontSize,8);
  assert.match(preview.changes[0].summary,/allow additional pages instead of shrinking/);
  const applied=applyInvoiceLayoutOptimizationSuggestion(blocks,suggestions[0]);
  assert.equal(applied.changed,true);
  assert.equal(applied.blocks[0].autoFitText,false);
  assert.equal(applied.blocks[0].fontSize,8,"the selected font size is preserved");
  assert.equal(applied.blocks[0].unitPrice,1200);
  assert.equal(applied.blocks[0].taxPercentage,18);
  assert.equal(blocks[0].autoFitText,true,"suggestion preview and application do not mutate the original design");
  assert.equal(table.fontSize,8);
});

test("item typography preservation suggestion rejects stale or already fixed table settings",()=>{
 const table={id:"items",type:"items_table",x:0,y:10,w:100,h:40,fontSize:8,autoFitText:true};
 const suggestion={
  id:"table-readable-font-items",
  action:"disable-item-table-auto-fit",
  blockId:"items",
  expectedAutoFitText:true,
  expectedFontSize:8
 };
 const stale=applyInvoiceLayoutOptimizationSuggestion([{...table,fontSize:9}],suggestion);
 assert.equal(stale.changed,false);
 assert.match(stale.reason,/changed after this preview/);
 const alreadyFixed=applyInvoiceLayoutOptimizationSuggestion([{...table,autoFitText:false}],suggestion);
 assert.equal(alreadyFixed.changed,false);
 assert.match(alreadyFixed.reason,/changed after this preview/);
});

test("rendered layout optimizer does not propose shrinking item-table text for ordinary row overflow",()=>{
 const table={
  id:"items",type:"items_table",x:0,y:10,w:100,h:40,fontSize:8,autoFitText:false,
  columns:[
   {key:"description",label:"Description",width:97,visible:true},
   {key:"amount",label:"Amount",width:3,visible:true}
  ]
 };
 const blocks=[table,{id:"footer",type:"text",x:0,y:52,w:100,h:10}];
 const warnings=[{
  id:"row-height",title:"An invoice item row is taller than planned",
  blockId:"items",columnKey:"description",columnLabel:"Description",
  estimatedLines:1,actualLines:2
 }];
 const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(blocks,warnings);
 assert.equal(suggestions.some(item=>item.action==="fit-item-table-text"),false);
 assert.equal(suggestions.some(item=>item.action==="disable-item-table-auto-fit"),false);
});

test("rendered layout optimizer moves totals only to a clear, on-page position after the item table", () => {
  const blocks = [
    { id: "items", type: "items_table", x: 0, y: 20, w: 100, h: 40 },
    { id: "totals", type: "totals", x: 65, y: 45, w: 30, h: 15 }
  ];
  const suggestions = buildInvoiceRenderedLayoutOptimizationSuggestions(blocks, [{
    id: "totals-overlap",
    title: "The totals section overlaps invoice items",
    blockId: "totals"
  }]);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].action, "move-totals-after-items");
  assert.equal(suggestions[0].nextY, 61.5);

  const applied = applyInvoiceLayoutOptimizationSuggestion(blocks, suggestions[0]);
  assert.equal(applied.changed, true);
  assert.equal(applied.blocks[1].y, 61.5);
  assert.equal(blocks[1].y, 45);

  const stale = [{ ...blocks[0], h: 42 }, blocks[1]];
  const rejected = applyInvoiceLayoutOptimizationSuggestion(stale, suggestions[0]);
  assert.equal(rejected.changed, false);
  assert.match(rejected.reason, /placement changed/);
});

test("rendered layout optimizer never grows the item table into another element or moves totals off the page", () => {
  const crowded = [
    { id: "items", type: "items_table", x: 0, y: 20, w: 100, h: 40 },
    { id: "notes", type: "text", x: 0, y: 62, w: 100, h: 15 },
    { id: "totals", type: "totals", x: 65, y: 80, w: 30, h: 15 }
  ];
  const heightSuggestions = buildInvoiceRenderedLayoutOptimizationSuggestions(crowded, [{
    id: "capacity",
    title: "Invoice items exceed their allocated page space",
    blockId: "items"
  }]);
  assert.equal(heightSuggestions.some(item => item.action === "increase-item-table-height"), false);

  const totalsTooLow = [
    { id: "items", type: "items_table", x: 0, y: 20, w: 100, h: 65 },
    { id: "totals", type: "totals", x: 65, y: 80, w: 30, h: 20 }
  ];
  const totalsSuggestions = buildInvoiceRenderedLayoutOptimizationSuggestions(totalsTooLow, [{
    id: "totals-overlap",
    title: "The totals section overlaps invoice items",
    blockId: "totals"
  }]);
  assert.equal(totalsSuggestions.some(item => item.action === "move-totals-after-items"), false);
});

test("combined rendered layout plan keeps invoice financial values untouched", () => {
  const blocks = [
    {
      id: "items", type: "items_table", x: 0, y: 10, w: 100, h: 45,
      fontSize: 8, amount: 2400, tax: 18, due: 500,
      columns: [
        { key: "description", label: "Description", width: 25, visible: true },
        { key: "amount", label: "Amount", width: 75, visible: true }
      ]
    },
    { id: "totals", type: "totals", x: 65, y: 50, w: 30, h: 15, grandTotal: 2400 }
  ];
  const suggestions = buildInvoiceRenderedLayoutOptimizationSuggestions(blocks, [{
    id: "row-height",
    title: "An invoice item row is taller than planned",
    blockId: "items",
    columnKey: "description",
    estimatedLines: 1,
    actualLines: 2
  }]);
  const preview = buildInvoiceLayoutOptimizationPlanPreview(blocks, suggestions);
  assert.equal(preview.blocks[0].amount, 2400);
  assert.equal(preview.blocks[0].tax, 18);
  assert.equal(preview.blocks[0].due, 500);
  assert.equal(preview.blocks[1].grandTotal, 2400);
  assert.equal(blocks[0].fontSize, 8);
  assert.equal(blocks[0].columns[0].width, 25);
});

test("all ready-made invoice templates stay inside the page and keep their closing areas clear", () => {
  assert.equal(INVOICE_DESIGN_PRESETS.length, 15);

  INVOICE_DESIGN_PRESETS.forEach(preset => {
    const design = createInvoiceDesignTemplate("qa-" + preset.key, preset.key);
    const ids = design.blocks.map(block => block.id);
    assert.equal(new Set(ids).size, ids.length, preset.name + " must use unique element IDs");

    design.blocks.filter(block => block.visible !== false).forEach(block => {
      assert.ok(Number.isFinite(block.x) && Number.isFinite(block.y), preset.name + " has finite element positions");
      assert.ok(Number.isFinite(block.w) && Number.isFinite(block.h), preset.name + " has finite element sizes");
      assert.ok(block.w > 0 && block.h > 0, preset.name + " has non-zero visible element sizes");
      assert.ok(block.x >= 0 && block.y >= 0, preset.name + " keeps visible elements within the page origin");
      assert.ok(block.x + block.w <= 100.001, preset.name + " keeps visible elements within the page width");
      assert.ok(block.y + block.h <= 100.001, preset.name + " keeps visible elements within the page height");
    });

    const fieldKeys = new Set(design.blocks.filter(block => block.type === "field").map(block => block.fieldKey));
    ["company_name", "customer_name", "invoice_title", "invoice_no", "invoice_date"].forEach(key => {
      assert.ok(fieldKeys.has(key), preset.name + " includes " + key);
    });

    const tables = design.blocks.filter(block => block.type === "items_table");
    assert.equal(tables.length, 1, preset.name + " has exactly one line-item table");
    const visibleColumns = tables[0].columns.filter(column => column.visible !== false);
    assert.ok(visibleColumns.length > 0, preset.name + " has visible item columns");
    const visibleColumnWidth = visibleColumns.reduce((sum, column) => sum + Number(column.width || 0), 0);
    assert.ok(Math.abs(visibleColumnWidth - 100) < 0.001, preset.name + " item columns fill exactly 100%");

    const totalsPanel = design.blocks.find(block => block.id === "totals-panel");
    const signatureRule = design.blocks.find(block => block.id === "signature-rule");
    const signature = design.blocks.find(block => block.id === "signature");
    assert.ok(totalsPanel && signatureRule && signature, preset.name + " reserves both totals and signatory areas");
    const verticallySeparated =
      totalsPanel.y + totalsPanel.h <= signatureRule.y + 0.001 ||
      signatureRule.y + signatureRule.h <= totalsPanel.y + 0.001;
    const horizontallySeparated =
      totalsPanel.x + totalsPanel.w <= signatureRule.x + 0.001 ||
      signatureRule.x + signatureRule.w <= totalsPanel.x + 0.001;
    assert.ok(
      verticallySeparated || horizontallySeparated,
      preset.name + " keeps the signatory area separate from the totals panel"
    );
    assert.ok(
      signature.x >= 0 && signature.y >= 0 &&
      signature.x + signature.w <= 100.001 && signature.y + signature.h <= 100.001,
      preset.name + " keeps the signatory text inside the printable page"
    );
    assert.ok(design.blocks.some(block => block.type === "totals"), preset.name + " includes invoice totals");
  });
});

test("embroidery job-work template includes its real production and fabric billing columns", () => {
  const preset = INVOICE_DESIGN_PRESETS.find(item => item.key === "embroidery-job-work");
  assert.ok(preset);
  assert.equal(preset.category, "Textile & manufacturing");
  assert.equal(preset.pageSize, "A4");
  assert.equal(preset.orientation, "landscape");
  assert.deepEqual(
    preset.columns.map(column => column.key),
    ["sr", "designNumber", "description", "hsnCode", "quantity", "qtyUnit", "cut", "MTR", "shortPcs", "unitPrice", "taxable", "amount"]
  );
  assert.equal(preset.columns.reduce((sum, column) => sum + column.width, 0), 100);
  const design = createInvoiceDesignTemplate("qa-embroidery", preset.key);
  assert.ok(design.blocks.some(block => block.id === "items-caption" && block.text === "EMBROIDERY & JOB WORK DETAILS"));
});


test("ready-made invoice templates use more legible print sizes for tables, totals and supporting details",()=>{
  INVOICE_DESIGN_PRESETS.forEach(preset=>{
    const design=createInvoiceDesignTemplate("type-qa-"+preset.key,preset.key);
    const itemTable=design.blocks.find(block=>block.type==="items_table");
    const totals=design.blocks.find(block=>block.type==="totals");
    const amountWords=design.blocks.find(block=>block.id==="amount-in-words");
    const terms=design.blocks.find(block=>block.id==="terms");
    assert.ok(itemTable.fontSize>=11.5,preset.name+" keeps item text readable at print size");
    assert.ok(totals.fontSize>=10.8,preset.name+" keeps totals readable at print size");
    assert.ok(amountWords.fontSize>=10.8,preset.name+" keeps amount words legible");
    assert.ok(terms.fontSize>=9.5,preset.name+" keeps terms legible");
  });
});


test("decorative invoice accents and divider lines are not treated as unreadable text",()=>{
 const decorations=[
  {id:"stripe",type:"shape",x:0,y:0,w:1.4,h:1,backgroundColor:"#315ba0",visible:true},
  {id:"rule",type:"divider",x:5,y:15,w:90,h:.55,color:"#cbd5e1",visible:true}
 ];
 const warnings=analyzeInvoiceLayout(decorations);
 assert.equal(warnings.some(issue=>issue.title==="Element may be too small"),false);
});

test("safe layout fixes preserve intentional decorative shape and divider dimensions",()=>{
 const decorations=[
  {id:"stripe",type:"shape",x:0,y:0,w:1.4,h:1,backgroundColor:"#315ba0",visible:true},
  {id:"rule",type:"divider",x:5,y:15,w:90,h:.55,color:"#cbd5e1",visible:true}
 ];
 const result=applySafeInvoiceLayoutFixes(decorations);
 assert.equal(result.changed,false);
 assert.equal(result.blocks[0].w,1.4);
 assert.equal(result.blocks[0].h,1);
 assert.equal(result.blocks[1].h,.55);
});

test("text and field readability checks respect compact label boxes",()=>{
 const warnings=analyzeInvoiceLayout([
  {id:"tiny-text",type:"text",x:5,y:5,w:20,h:1,fontSize:8,visible:true},
  {id:"tiny-field",type:"field",fieldKey:"invoice_no",x:30,y:5,w:2.5,h:3,fontSize:8,visible:true},
  {id:"compact-label",type:"text",x:5,y:12,w:20,h:1.5,fontSize:8,visible:true}
 ]);
 const small=warnings.filter(issue=>issue.title==="Element may be too small");
 assert.deepEqual(small.map(issue=>issue.blockId),["tiny-text","tiny-field"]);
});

test("safe layout fixes do not enlarge text boxes that are already suitable for compact labels",()=>{
 const blocks=[
  {id:"compact-meta",type:"text",x:5,y:5,w:30,h:1.5,fontSize:8,visible:true},
  {id:"too-short",type:"field",fieldKey:"invoice_no",x:40,y:5,w:30,h:1,fontSize:8,visible:true}
 ];
 const result=applySafeInvoiceLayoutFixes(blocks);
 assert.equal(result.blocks[0].h,1.5);
 assert.equal(result.blocks[1].h,1.2);
});

test("all built-in templates avoid false small-element warnings for their default text and fields",()=>{
 INVOICE_DESIGN_PRESETS.forEach(preset=>{
  const design=createInvoiceDesignTemplate("compact-label-qa-"+preset.key,preset.key);
  const small=analyzeInvoiceLayout(design.blocks,preset.columns)
    .filter(issue=>issue.title==="Element may be too small");
  assert.deepEqual(small,[],preset.key+" keeps all default content boxes readable without a spurious size warning");
 });
});

test("all built-in decorative accents keep their exact dimensions after safe layout review",()=>{
 INVOICE_DESIGN_PRESETS.forEach(preset=>{
  const design=createInvoiceDesignTemplate("decoration-qa-"+preset.key,preset.key);
  const decorations=design.blocks.filter(block=>["shape","divider"].includes(block.type));
  const warnings=analyzeInvoiceLayout(design.blocks,preset.columns);
  const smallDecorationIds=new Set(warnings
    .filter(issue=>issue.title==="Element may be too small")
    .map(issue=>issue.blockId));
  decorations.forEach(block=>{
   assert.equal(smallDecorationIds.has(block.id),false,preset.key+" does not warn that "+block.id+" is unreadable text");
  });
  const fixed=applySafeInvoiceLayoutFixes(design.blocks,preset.columns);
  decorations.forEach(block=>{
   const after=fixed.blocks.find(item=>item.id===block.id);
   assert.equal(after.w,block.w,preset.key+" preserves "+block.id+" width");
   assert.equal(after.h,block.h,preset.key+" preserves "+block.id+" height");
  });
 });
});

test("every built-in invoice template has non-overlapping default foreground elements",()=>{
 INVOICE_DESIGN_PRESETS.forEach(preset=>{
  const design=createInvoiceDesignTemplate("overlap-qa-"+preset.key,preset.key);
  const overlaps=analyzeInvoiceLayout(design.blocks,preset.columns)
    .filter(issue=>issue.title==="Possible element overlap");
  assert.deepEqual(overlaps,[],preset.key+" keeps the default text, fields, table and totals separated");
 });
});

test("overlap findings identify both affected elements without treating overlap as auto-fixable",()=>{
 const warnings=analyzeInvoiceLayout([
  {id:"first",type:"text",label:"Invoice title",x:5,y:5,w:40,h:12,visible:true},
  {id:"second",type:"field",label:"Invoice number",x:20,y:8,w:30,h:10,visible:true}
 ]);
 const overlap=warnings.find(issue=>issue.title==="Possible element overlap");
 assert.ok(overlap);
 assert.equal(overlap.blockId,"first");
 assert.equal(overlap.overlappingBlockId,"second");
 assert.equal(overlap.fixable,false);
});


test("layout assistant proposes the nearest safe move for a field overlapping the invoice item table",()=>{
 const blocks=[
  {id:"items",type:"items_table",label:"Item table",x:0,y:20,w:100,h:40,visible:true},
  {id:"address",type:"field",label:"Customer address",x:8,y:30,w:38,h:8,visible:true,fontSize:12}
 ];
 const suggestions=buildInvoiceLayoutOptimizationSuggestions(blocks);
 const suggestion=suggestions.find(issue=>issue.action==="move-clear-of-overlap"&&issue.blockId==="address");
 assert.ok(suggestion);
 assert.equal(suggestion.overlappingBlockId,"items");
 assert.ok(suggestion.next.y+blocks[1].h<=20);
 const applied=applyInvoiceLayoutOptimizationSuggestion(blocks,suggestion);
 assert.equal(applied.changed,true);
 assert.equal(applied.blocks[1].fontSize,12);
 assert.ok(applied.blocks[1].y+applied.blocks[1].h<=20);
 assert.equal(blocks[1].y,30,"the original design is not mutated");
});

test("totals are only moved below the item table and stay untouched when no room remains",()=>{
 const blocks=[
  {id:"items",type:"items_table",label:"Item table",x:0,y:20,w:100,h:50,visible:true},
  {id:"totals",type:"totals",label:"Invoice totals",x:65,y:45,w:30,h:10,visible:true}
 ];
 const suggestion=buildInvoiceLayoutOptimizationSuggestions(blocks).find(issue=>issue.action==="move-clear-of-overlap");
 assert.ok(suggestion);
 assert.ok(suggestion.next.y>=70.8);
 const applied=applyInvoiceLayoutOptimizationSuggestion(blocks,suggestion);
 assert.equal(applied.changed,true);
 assert.ok(applied.blocks[1].y>=70.8);
 const unsafe=applyInvoiceLayoutOptimizationSuggestion(blocks,{...suggestion,next:{x:65,y:10}});
 assert.equal(unsafe.changed,false);
 assert.match(unsafe.reason,/must remain below/);

 const noRoom=[
  {id:"items",type:"items_table",label:"Item table",x:0,y:20,w:100,h:65,visible:true},
  {id:"totals",type:"totals",label:"Invoice totals",x:65,y:80,w:30,h:15,visible:true}
 ];
 assert.equal(buildInvoiceLayoutOptimizationSuggestions(noRoom).some(issue=>issue.action==="move-clear-of-overlap"),false);
});

test("overlap spacing respects locked elements and does not move saved groups",()=>{
 const blocks=[
  {id:"locked",type:"field",x:10,y:10,w:30,h:10,visible:true,locked:true},
  {id:"move",type:"text",x:20,y:12,w:30,h:10,visible:true}
 ];
 const suggestions=buildInvoiceLayoutOptimizationSuggestions(blocks);
 const move=suggestions.find(issue=>issue.action==="move-clear-of-overlap");
 assert.ok(move);
 assert.equal(move.blockId,"move");

 const grouped=[
  {id:"group-a",type:"field",x:10,y:10,w:30,h:10,visible:true,groupId:"g1"},
  {id:"group-b",type:"text",x:20,y:12,w:30,h:10,visible:true,groupId:"g1"}
 ];
 assert.equal(buildInvoiceLayoutOptimizationSuggestions(grouped).some(issue=>issue.action==="move-clear-of-overlap"),false);

 const bothLocked=blocks.map(block=>({...block,locked:true}));
 assert.equal(buildInvoiceLayoutOptimizationSuggestions(bothLocked).some(issue=>issue.action==="move-clear-of-overlap"),false);
});

test("overlap spacing rejects stale anchors and positions that became occupied",()=>{
 const blocks=[
  {id:"table",type:"items_table",x:0,y:20,w:100,h:40,visible:true},
  {id:"field",type:"field",x:8,y:30,w:38,h:8,visible:true}
 ];
 const suggestion=buildInvoiceLayoutOptimizationSuggestions(blocks).find(issue=>issue.action==="move-clear-of-overlap");
 assert.ok(suggestion);
 const staleAnchor=[{...blocks[0],y:21},blocks[1]];
 const staleResult=applyInvoiceLayoutOptimizationSuggestion(staleAnchor,suggestion);
 assert.equal(staleResult.changed,false);
 assert.match(staleResult.reason,/changed or became protected/);

 const occupied=[blocks[0],blocks[1],{id:"occupier",type:"field",x:suggestion.next.x,y:suggestion.next.y,w:38,h:8,visible:true}];
 const occupiedResult=applyInvoiceLayoutOptimizationSuggestion(occupied,suggestion);
 assert.equal(occupiedResult.changed,false);
 assert.match(occupiedResult.reason,/no longer needed or is no longer clear/);
});


test("combined review includes safe overlap spacing and leaves invoice values unchanged",()=>{
 const blocks=[
  {id:"items",type:"items_table",label:"Item table",x:0,y:20,w:100,h:40,visible:true,amount:2400,tax:18},
  {id:"address",type:"field",label:"Customer address",x:8,y:30,w:38,h:8,visible:true,value:"Surat",amount:900}
 ];
 const suggestions=buildInvoiceLayoutOptimizationSuggestions(blocks);
 const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,suggestions);
 assert.equal(preview.appliedCount,1);
 assert.equal(preview.skippedCount,0);
 const change=preview.changes.find(item=>item.action==="move-clear-of-overlap");
 assert.ok(change);
 assert.match(change.summary,/clear Item table/);
 assert.ok(preview.blocks[1].y+preview.blocks[1].h<=20);
 assert.equal(preview.blocks[0].amount,2400);
 assert.equal(preview.blocks[0].tax,18);
 assert.equal(preview.blocks[1].value,"Surat");
 assert.equal(preview.blocks[1].amount,900);
 assert.equal(blocks[1].y,30,"preview generation does not mutate the saved design");
});


test("industry templates use distinct visual compositions rather than recoloured copies",()=>{
 const make=key=>createInvoiceDesignTemplate("composition-"+key,key);
 const textile=make("textile-wholesale");
 const split=make("modern-business");
 const premium=make("jewellery-premium");
 const warm=make("food-catering");
 const minimal=make("professional-services");
 const center=make("fashion-retail");
 const find=(design,id)=>design.blocks.find(block=>block.id===id);
 assert.ok(find(textile,"brand-band"),"textile uses a full-width brand band");
 assert.ok(find(split,"invoice-identity-card"),"split layouts get a separate invoice identity card");
 assert.ok(find(split,"invoice-heading")?.x>70,"split layouts place the invoice title in the top-right card");
 assert.ok(find(premium,"premium-accent-stripe"),"premium jewellery uses a distinct accent stripe");
 assert.ok(find(warm,"warm-header-panel"),"food uses a soft warm header instead of a dark banner");
 assert.equal(find(minimal,"company-name").fontFamily,"Georgia","professional services use a restrained serif brand style");
 assert.ok(find(center,"header-rule"),"fashion uses the centred identity treatment");
 const landscape=make("electronics-distribution");
 const table=find(landscape,"item-table");
 assert.ok(table.y<42,"landscape line items start earlier");
 assert.ok(table.h>=35,"landscape line items get a larger share of the page");
 assert.equal(Math.round(table.columns.reduce((sum,column)=>sum+column.width,0)*10)/10,100);
});

test("ready-made designs keep all foreground content within the page after layout balancing",()=>{
 for(const preset of INVOICE_DESIGN_PRESETS){
  const design=createInvoiceDesignTemplate("bounds-"+preset.key,preset.key);
  const foreground=design.blocks.filter(block=>block.visible!==false&&!["shape","divider"].includes(block.type));
  foreground.forEach(block=>{
   assert.ok(block.x>=0&&block.y>=0,preset.key+" keeps "+block.id+" above and inside the page origin");
   assert.ok(block.x+block.w<=100.001,preset.key+" keeps "+block.id+" inside the right page edge");
   assert.ok(block.y+block.h<=100.001,preset.key+" keeps "+block.id+" inside the bottom page edge");
  });
  const table=findTemplateBlock(design,"item-table");
  assert.ok(table.h>=27,preset.key+" reserves space for invoice rows");
 }
});

function findTemplateBlock(template,id){
 return template.blocks.find(block=>block.id===id);
}


test("every built-in invoice preview uses its own industry-specific sample details",async()=>{
 const {getInvoiceTemplatePreviewData}=await import("./invoiceTemplatePreviewData.js");
 for(const preset of INVOICE_DESIGN_PRESETS){
  const preview=getInvoiceTemplatePreviewData(preset.key);
  assert.ok(preview.fields.company_name,preset.key+" has a sample business name");
  assert.ok(preview.fields.customer_name,preset.key+" has a sample customer");
  assert.equal(preview.items.length,2,preset.key+" has two sample item rows");
  assert.notEqual(preview.items[0].description,preview.items[1].description,preset.key+" has distinct item examples");
  assert.ok(preview.totals.grand_total,preset.key+" has a sample total");
  const columns=preset.columns.filter(column=>column.visible!==false);
  columns.forEach(column=>{
   assert.ok(preview.items.some(row=>String(row[column.key]??"").trim()),preset.key+" has a visible sample for "+column.key);
  });
 }
});


test("all ready-made and blank invoice designs start with printer-safe margins",()=>{
 const safeMargins={top:4,right:4,bottom:4,left:4};
 INVOICE_DESIGN_PRESETS.forEach(preset=>{
  const design=createInvoiceDesignTemplate("safe-margin-"+preset.key,preset.key);
  assert.deepEqual(design.printMargins,safeMargins,preset.key+" starts with 4 mm margins");
  assert.equal(getInvoiceMarginWarnings(design.pageSize,design.orientation,design.printMargins).some(issue=>issue.id==="printer-safe-margin"),false,preset.key+" does not show a default printer-safe-margin warning");
 });
});


test("actual print audit blocks a row that extends below its item-table area",()=>{
 const audit=analyzeRenderedInvoiceMetrics({
  pages:[{
   pageNumber:1,
   width:793.7,
   height:1122.5,
   blocks:[{
    id:"items",type:"items_table",
    bounds:{left:30,top:180,right:760,bottom:780},
    rows:[{
     itemNumber:4,label:"Premium embroidered fabric",
     geometryAvailable:true,
     left:30,top:742,right:760,bottom:824,height:82,
     cells:[]
    }]
   }]
  }]
 });
 const issue=audit.warnings.find(item=>item.id==="item-row-table-overflow-1-items-4");
 assert.ok(issue);
 assert.equal(issue.severity,"error");
 assert.equal(issue.title,"An item row extends beyond the table area");
 assert.equal(issue.itemNumber,4);
 assert.equal(issue.blockId,"items");
 assert.equal(issue.overflowPx,44);
 assert.match(issue.detail,/Increase the table height or enable auto-fit/);
 assert.equal(audit.hasErrors,true);
});

test("actual print audit warns when auto-fit reduces an item row below its selected font size",()=>{
 const pageFor=(rowFontSize,autoFitted=true)=>({
  pageNumber:1,width:794,height:1123,blocks:[{
   id:"items",type:"items_table",fontSizePx:8,
   bounds:{left:0,top:100,right:794,bottom:900},
   rows:[{
    itemNumber:1,label:"Premium fabric",
    autoFitted,fontSizePx:rowFontSize,
    geometryAvailable:true,left:0,top:120,right:794,bottom:160,height:40,
    cells:[]
   }]
  }]
 });
 const reduced=analyzeRenderedInvoiceMetrics({pages:[pageFor(6,true)]});
 const warning=reduced.warnings.find(issue=>issue.id==="item-font-auto-fit-1-items-1");
 assert.ok(warning);
 assert.equal(warning.severity,"warning");
 assert.equal(warning.selectedFontSizePx,8);
 assert.equal(warning.renderedFontSizePx,6);
 assert.equal(reduced.hasErrors,false,"readability is a warning; page integrity checks remain responsible for print blocking");

 const paddingOnly=analyzeRenderedInvoiceMetrics({pages:[pageFor(8,true)]});
 assert.equal(paddingOnly.warnings.some(issue=>issue.id==="item-font-auto-fit-1-items-1"),false,
  "auto-fitting only cell padding must not be reported as a reduced font");

 const fixed=analyzeRenderedInvoiceMetrics({pages:[pageFor(6,false)]});
 assert.equal(fixed.warnings.some(issue=>issue.id==="item-font-auto-fit-1-items-1"),false,
  "a row that did not use auto-fit is not described as auto-shrunk");
});

test("actual print audit tolerates the small row-to-table geometry measurement margin",()=>{
 const audit=analyzeRenderedInvoiceMetrics({
  pages:[{
   pageNumber:1,width:793.7,height:1122.5,
   blocks:[{
    id:"items",type:"items_table",
    bounds:{left:30,top:180,right:760,bottom:780},
    rows:[{
     itemNumber:1,geometryAvailable:true,
     left:30,top:740,right:760,bottom:781.5,height:41.5,cells:[]
    }]
   }]
  }]
 });
 assert.equal(audit.warnings.some(item=>item.id==="item-row-table-overflow-1-items-1"),false);
});

test("visual line counting groups mixed-size inline fragments on the same line",()=>{
  assert.equal(countRenderedTextLinesFromRects([
    {top:120,height:14},
    {top:124,height:10},
    {top:136,height:14},
    {top:140,height:10},
    {top:152,height:10}
  ]),3,"different font sizes on one visual line must count as one line");
  assert.equal(countRenderedTextLinesFromRects([
    {top:100,height:10},
    {top:90,height:10},
    {top:110,height:10},
    {top:110.3,height:9},
    {top:Infinity,height:10},
    {top:120,height:0}
  ]),3,"input order and invalid rectangles must not change the visual line count");
  assert.equal(countRenderedTextLinesFromRects([]),0);
});

test("actual preview counts visual text lines from Range fragments instead of rounded element height",()=>{
 const rect=(left,top,width,height)=>({left,top,right:left+width,bottom:top+height,width,height});
 const headerText={textContent:"Description",getBoundingClientRect:()=>rect(20,90,200,20)};
 const headerCell={
  textContent:"Description",getBoundingClientRect:()=>rect(10,88,220,24),
  querySelector:selector=>selector===".design-cell-text"?headerText:null
 };
 const header={getBoundingClientRect:()=>rect(10,88,760,24),querySelectorAll:selector=>selector==="th"?[headerCell]:[]};
 const bodyText={
  textContent:"Long embroidered fabric description with several wrapped lines",
  getBoundingClientRect:()=>rect(20,120,350,24)
 };
 const cell={
  scrollWidth:760,clientWidth:760,scrollHeight:50,clientHeight:50,
  getAttribute:name=>({"data-column-key":"description","data-column-label":"Description","data-estimated-lines":"1"}[name]??null),
  getBoundingClientRect:()=>rect(10,115,760,50),
  querySelector:selector=>selector===".design-cell-text"?bodyText:null
 };
 const row={
  getAttribute:name=>({"data-item-number":"1","data-item-label":"Long embroidered fabric","data-estimated-height-mm":"9","data-estimated-lines":"1"}[name]??null),
  getBoundingClientRect:()=>rect(10,115,760,50),
  querySelectorAll:selector=>selector==="th,td"?[cell]:[]
 };
 const table={
  querySelector:selector=>selector==="thead"?header:null,
  querySelectorAll:selector=>selector==="tbody tr"?[row]:[]
 };
 const block={
  textContent:"Items",scrollWidth:760,clientWidth:760,scrollHeight:400,clientHeight:400,
  getAttribute:name=>({"data-block-id":"items","data-block-type":"items_table","data-block-label":"Items"}[name]??null),
  getBoundingClientRect:()=>rect(10,80,760,420),
  querySelector:selector=>selector===".design-items"?table:null,
  querySelectorAll:()=>[]
 };
 const sheet={
  clientWidth:794,clientHeight:1123,getBoundingClientRect:()=>rect(0,0,794,1123),
  getAttribute:name=>name==="data-page-item-count"?"1":null,
  querySelector:()=>null,
  querySelectorAll:selector=>selector===".design-block"?[block]:[]
 };
 const rangeRects=new Map([
  [headerText,[rect(20,90,70,10),rect(20,100,80,10)]],
  [bodyText,[
    rect(20,120,85,14),rect(20,124,45,10),
    rect(20,136,110,14),rect(20,140,95,10),
    rect(20,152,95,10)
   ]]
 ]);
 const documentRef={
  querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
  createRange:()=>{
   let selected=null;
   return {
    selectNodeContents:element=>{selected=element;},
    getClientRects:()=>rangeRects.get(selected)||[],
    detach:()=>{}
   };
  },
  defaultView:{
   getComputedStyle:element=>{
    if(element===block)return {fontSize:"10px",fontFamily:"Arial",fontWeight:"400"};
    if(element===header)return {display:"table-header-group"};
    if(element===headerCell)return {fontSize:"8px",lineHeight:"10px",fontFamily:"Arial",fontWeight:"700",textAlign:"center"};
    if(element===headerText||element===bodyText)return {fontSize:"10px",lineHeight:"10px",fontFamily:"Arial",fontWeight:"400"};
    if(element===cell)return {textAlign:"left",verticalAlign:"middle",paddingTop:"4px",paddingRight:"4px",paddingBottom:"4px",paddingLeft:"4px"};
    if(element===row)return {breakInside:"avoid",pageBreakInside:"avoid",fontSize:"10px"};
    return {overflowX:"visible",overflowY:"visible"};
   }
  }
 };
 const measured=measureRenderedInvoiceDocument(documentRef);
 const measuredBlock=measured.pages[0].blocks[0];
 assert.equal(measuredBlock.headerCells[0].actualLines,2);
 assert.equal(measuredBlock.headerCells[0].lineCountSource,"range");
 assert.equal(measuredBlock.rows[0].cells[0].actualLines,3,
  "five mixed-size Range fragments on three visual lines must count as three lines");
 assert.equal(measuredBlock.rows[0].cells[0].lineCountSource,"range");
 const audit=analyzeRenderedInvoiceMetrics(measured);
 const rowWarning=audit.warnings.find(issue=>issue.id==="item-row-height-estimate-1-items-1");
 assert.ok(rowWarning);
 assert.equal(rowWarning.actualLines,3);
 assert.equal(rowWarning.estimatedLines,1);
 assert.equal(rowWarning.columnKey,"description");
});

test("actual preview falls back to rendered text height when Range measurements are unavailable",()=>{
 const textElement={textContent:"Wrapped text",getBoundingClientRect:()=>({left:0,top:0,right:80,bottom:24,width:80,height:24})};
 const cell={
  scrollWidth:80,clientWidth:80,scrollHeight:24,clientHeight:24,getAttribute:()=>null,
  getBoundingClientRect:()=>({left:0,top:0,right:80,bottom:24,width:80,height:24}),
  querySelector:selector=>selector===".design-cell-text"?textElement:null
 };
 const row={
  getAttribute:name=>name==="data-item-number"?"1":null,
  getBoundingClientRect:()=>({left:0,top:0,right:80,bottom:24,width:80,height:24}),
  querySelectorAll:selector=>selector==="th,td"?[cell]:[]
 };
 const table={querySelector:()=>null,querySelectorAll:selector=>selector==="tbody tr"?[row]:[]};
 const block={
  getAttribute:name=>name==="data-block-type"?"items_table":name==="data-block-id"?"items":null,
  getBoundingClientRect:()=>({left:0,top:0,right:80,bottom:100,width:80,height:100}),
  querySelector:selector=>selector===".design-items"?table:null,
  querySelectorAll:()=>[]
 };
 const sheet={
  getBoundingClientRect:()=>({left:0,top:0,right:794,bottom:1123,width:794,height:1123}),
  clientWidth:794,clientHeight:1123,getAttribute:()=>null,querySelector:()=>null,
  querySelectorAll:selector=>selector===".design-block"?[block]:[]
 };
 const documentRef={
  querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
  defaultView:{getComputedStyle:element=>element===textElement
   ?{fontSize:"10px",lineHeight:"12px"}:element===block?{fontSize:"10px"}:{display:"table-header-group"}}
 };
 const measured=measureRenderedInvoiceDocument(documentRef);
 assert.equal(measured.pages[0].blocks[0].rows[0].cells[0].actualLines,2);
 assert.equal(measured.pages[0].blocks[0].rows[0].cells[0].lineCountSource,"height");
});

test("actual browser measurement detects nested text clipped by ellipsis and reports it in the print audit",()=>{
 const pageRect={left:0,top:0,right:794,bottom:1123,width:794,height:1123};
 const clippedTitle={
  tagName:"SPAN",
  textContent:"A very long continuation page heading that is visually shortened",
  scrollWidth:246,
  clientWidth:118,
  scrollHeight:16,
  clientHeight:16,
  getAttribute:name=>name==="class"?"design-item-caption-title":null,
  getBoundingClientRect:()=>({left:40,top:30,right:158,bottom:46,width:118,height:16})
 };
 const block={
  textContent:"A very long continuation page heading that is visually shortened",
  scrollWidth:700,clientWidth:700,scrollHeight:28,clientHeight:28,
  getAttribute:name=>({
   "data-block-id":"items-caption",
   "data-block-type":"text",
   "data-block-label":"Item heading"
  }[name]??null),
  getBoundingClientRect:()=>({left:30,top:20,right:730,bottom:48,width:700,height:28}),
  querySelector:()=>null,
  querySelectorAll:selector=>selector==="*"?[clippedTitle]:[],
 };
 const sheet={
  clientWidth:794,clientHeight:1123,
  getBoundingClientRect:()=>pageRect,
  getAttribute:name=>name==="data-page-number"?"1":null,
  classList:{contains:name=>name==="is-last-page"},
  querySelector:()=>null,
  querySelectorAll:selector=>selector===".design-block"?[block]:[]
 };
 const documentRef={
  querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
  defaultView:{
   getComputedStyle:element=>element===clippedTitle
    ?{overflowX:"hidden",overflowY:"visible",textOverflow:"ellipsis"}
    :{fontSize:"9px",overflowX:"visible",overflowY:"visible"}
  }
 };
 const measured=measureRenderedInvoiceDocument(documentRef);
 assert.deepEqual(measured.pages[0].blocks[0].clippedTextElements,[{
  elementIndex:0,
  tagName:"span",
  className:"design-item-caption-title",
  axes:["width"],
  textLength:64,
  scrollWidth:246,
  clientWidth:118,
  scrollHeight:16,
  clientHeight:16
 }]);

 const audit=analyzeRenderedInvoiceMetrics(measured);
 const warning=audit.warnings.find(issue=>issue.id==="truncated-text-1-items-caption-0");
 assert.ok(warning);
 assert.equal(warning.severity,"warning");
 assert.equal(warning.blockId,"items-caption");
 assert.deepEqual(warning.axes,["width"]);
 assert.match(warning.detail,/design-item-caption-title/);
 assert.equal(audit.hasErrors,false,"truncated text is a review warning, not a financial or page-integrity failure");
});

test("actual print audit blocks clipped financial content but keeps descriptive text as a warning",()=>{
 const clipped=(className)=>[{
  elementIndex:0,tagName:"span",className,axes:["width"],
  textLength:24,scrollWidth:240,clientWidth:120,scrollHeight:16,clientHeight:16
 }];
 const audit=analyzeRenderedInvoiceMetrics({
  pages:[{
   pageNumber:1,width:793.7,height:1122.5,
   blocks:[
    {id:"totals",type:"totals",label:"Invoice totals",hasContent:true,clippedTextElements:clipped("design-totals-value")},
    {id:"balance-due",type:"field",fieldKey:"balance_due",label:"Balance due",hasContent:true,clippedTextElements:clipped("design-field-value")},
    {id:"description",type:"text",label:"Additional note",hasContent:true,clippedTextElements:clipped("design-text-content")}
   ]
  }]
 });
 const totals=audit.warnings.find(issue=>issue.id==="truncated-text-1-totals-0");
 const balance=audit.warnings.find(issue=>issue.id==="truncated-text-1-balance-due-0");
 const description=audit.warnings.find(issue=>issue.id==="truncated-text-1-description-0");
 assert.ok(totals);
 assert.equal(totals.severity,"error");
 assert.ok(balance);
 assert.equal(balance.severity,"error");
 assert.equal(balance.fieldKey,"balance_due");
 assert.ok(description);
 assert.equal(description.severity,"warning");
 assert.equal(audit.hasErrors,true,"clipped invoice totals and balance due must pause printing");

 const descriptiveOnly=analyzeRenderedInvoiceMetrics({
  pages:[{
   pageNumber:1,width:793.7,height:1122.5,
   blocks:[{
    id:"description",type:"text",label:"Additional note",hasContent:true,
    clippedTextElements:clipped("design-text-content")
   }]
  }]
 });
 assert.equal(descriptiveOnly.hasErrors,false,
  "ordinary descriptive clipping remains a review warning rather than a print blocker");
});

test("actual print audit blocks an invoice item row whose geometry cannot be measured",()=>{
 const audit=analyzeRenderedInvoiceMetrics({
  pages:[{
   pageNumber:1,width:793.7,height:1122.5,
   blocks:[{
    id:"items",type:"items_table",tablePresent:true,
    rows:[{
     itemNumber:1,label:"Embroidery job work",geometryAvailable:false,
     left:null,top:null,right:null,bottom:null,height:null,cells:[]
    }]
   }]
  }]
 });
 const issue=audit.warnings.find(item=>item.id==="item-row-unmeasured-1-items-1");
 assert.ok(issue);
 assert.equal(issue.severity,"error");
 assert.equal(issue.itemNumber,1);
 assert.match(issue.detail,/text fit, page position and clipping cannot be verified/i);
 assert.equal(audit.hasErrors,true,
  "a visible line item that cannot be measured must not pass the actual print check");
});

test("actual browser measurement captures declared page numbers and the final-page marker",()=>{
 const rect={left:0,top:0,right:794,bottom:1123,width:794,height:1123};
 const sheet=(pageNumber,isLastPage)=>({
  getBoundingClientRect:()=>rect,
  getAttribute:name=>name==="data-page-number"?String(pageNumber):null,
  classList:{contains:name=>name==="is-last-page"&&isLastPage},
  querySelectorAll:()=>[],
  clientWidth:794,
  clientHeight:1123
 });
 const documentRef={
  querySelectorAll:selector=>selector===".design-sheet"?[sheet(1,false),sheet(2,true)]:[]
 };
 const measured=measureRenderedInvoiceDocument(documentRef);
 assert.deepEqual(measured.pages.map(page=>({
  pageNumber:page.pageNumber,
  declaredPageNumber:page.declaredPageNumber,
  hasDeclaredPageNumber:page.hasDeclaredPageNumber,
  isLastPage:page.isLastPage
 })),[
  {pageNumber:1,declaredPageNumber:1,hasDeclaredPageNumber:true,isLastPage:false},
  {pageNumber:2,declaredPageNumber:2,hasDeclaredPageNumber:true,isLastPage:true}
 ]);
});

test("actual print audit blocks page-number gaps even when the total page count matches",()=>{
 const page=(pageNumber,isLastPage)=>({
  pageNumber,declaredPageNumber:pageNumber,hasDeclaredPageNumber:true,isLastPage,
  expectedPageCount:2,width:794,height:1123,blocks:[]
 });
 const result=analyzeRenderedInvoiceMetrics({pages:[page(1,false),page(3,true)]});
 const issue=result.warnings.find(item=>item.id==="invoice-page-number-sequence");
 assert.ok(issue);
 assert.equal(issue.severity,"error");
 assert.deepEqual(issue.affectedPages,[2]);
 assert.equal(result.warnings.some(item=>item.id==="invoice-page-count-mismatch"),false);
 assert.equal(result.hasErrors,true);
});

test("actual print audit blocks a missing or misplaced final-page marker",()=>{
 const page=(pageNumber,isLastPage)=>({
  pageNumber,declaredPageNumber:pageNumber,hasDeclaredPageNumber:true,isLastPage,
  expectedPageCount:2,width:794,height:1123,blocks:[]
 });
 const valid=analyzeRenderedInvoiceMetrics({pages:[page(1,false),page(2,true)]});
 assert.deepEqual(valid.warnings,[]);

 const missing=analyzeRenderedInvoiceMetrics({pages:[page(1,false),page(2,false)]});
 const issue=missing.warnings.find(item=>item.id==="invoice-final-page-marker-mismatch");
 assert.ok(issue);
 assert.equal(issue.severity,"error");
 assert.match(issue.detail,/unwanted blank page/);
 assert.equal(missing.hasErrors,true);

 const misplaced=analyzeRenderedInvoiceMetrics({pages:[page(1,true),page(2,false)]});
 assert.ok(misplaced.warnings.some(item=>item.id==="invoice-final-page-marker-mismatch"));
});


function createPageDistributionAuditFixture(pageNumber,itemNumbers,{expectedItemCount=itemNumbers.length,firstItemNumber=itemNumbers[0]??0,lastItemNumber=itemNumbers[itemNumbers.length-1]??0}={}){
  const rows=itemNumbers.map((itemNumber,index)=>({
    itemNumber,
    label:"Item "+itemNumber,
    geometryAvailable:true,
    left:0,
    right:700,
    top:index*24,
    bottom:(index+1)*24,
    height:24,
    breakInside:"avoid",
    pageBreakInside:"avoid",
    cells:[]
  }));
  return {
    pageNumber,
    declaredPageNumber:pageNumber,
    hasDeclaredPageNumber:true,
    isLastPage:pageNumber===2,
    expectedPageCount:2,
    expectedInvoiceItemCount:4,
    itemCount:expectedItemCount,
    firstItemNumber,
    lastItemNumber,
    width:794,
    height:1123,
    blocks:[{
      id:"items-"+pageNumber,
      type:"items_table",
      bounds:{left:0,top:0,right:794,bottom:1100},
      rows
    }]
  };
}

test("actual print audit catches per-page row allocation drift even when the invoice-wide item count matches",()=>{
  const pages=[
    createPageDistributionAuditFixture(1,[1,2],{expectedItemCount:1,firstItemNumber:1,lastItemNumber:2}),
    createPageDistributionAuditFixture(2,[3,4],{expectedItemCount:3,firstItemNumber:3,lastItemNumber:4})
  ];
  const result=analyzeRenderedInvoiceMetrics({pages},{pageSize:"A4",orientation:"portrait"});
  assert.equal(result.renderedInvoiceItemCount,4);
  assert.equal(result.expectedInvoiceItemCount,4);
  assert.ok(result.warnings.some(issue=>issue.id==="page-item-count-mismatch-1"));
  assert.ok(result.warnings.some(issue=>issue.id==="page-item-count-mismatch-2"));
  assert.equal(result.hasErrors,true);
});

test("actual print audit catches incorrect first and last item ranges on an individual page",()=>{
  const pages=[
    createPageDistributionAuditFixture(1,[1,2],{expectedItemCount:2,firstItemNumber:1,lastItemNumber:1}),
    createPageDistributionAuditFixture(2,[3,4],{expectedItemCount:2,firstItemNumber:3,lastItemNumber:4})
  ];
  const result=analyzeRenderedInvoiceMetrics({pages},{pageSize:"A4",orientation:"portrait"});
  const issue=result.warnings.find(item=>item.id==="page-item-range-mismatch-1");
  assert.ok(issue);
  assert.equal(issue.expectedFirstItemNumber,1);
  assert.equal(issue.expectedLastItemNumber,1);
  assert.equal(issue.measuredFirstItemNumber,1);
  assert.equal(issue.measuredLastItemNumber,2);
  assert.equal(result.hasErrors,true);
});

test("actual print audit accepts a valid page-by-page item distribution",()=>{
  const pages=[
    createPageDistributionAuditFixture(1,[1,2]),
    createPageDistributionAuditFixture(2,[3,4])
  ];
  const result=analyzeRenderedInvoiceMetrics({pages},{pageSize:"A4",orientation:"portrait"});
  assert.deepEqual(result.pageLayouts.map(page=>[page.firstItemNumber,page.lastItemNumber]),[[1,2],[3,4]]);
  assert.equal(result.warnings.some(issue=>issue.id.startsWith("page-item-count-mismatch-")),false);
  assert.equal(result.warnings.some(issue=>issue.id.startsWith("page-item-range-mismatch-")),false);
  assert.equal(result.hasErrors,false);
});

test("actual print audit blocks duplicated and missing item numbers when the row total still matches",()=>{
  const pages=[
    createPageDistributionAuditFixture(1,[1,2]),
    createPageDistributionAuditFixture(2,[2,4],{expectedItemCount:2,firstItemNumber:2,lastItemNumber:4})
  ];
  const result=analyzeRenderedInvoiceMetrics({pages},{pageSize:"A4",orientation:"portrait"});
  const issue=result.warnings.find(item=>item.id==="invoice-item-sequence-mismatch");
  assert.ok(issue);
  assert.deepEqual(issue.renderedItemNumbers,[1,2,2,4]);
  assert.deepEqual(issue.duplicateItemNumbers,[2]);
  assert.deepEqual(issue.missingItemNumbers,[3]);
  assert.equal(result.renderedInvoiceItemCount,result.expectedInvoiceItemCount);
  assert.equal(result.hasErrors,true);
});

test("actual print audit blocks item rows rendered out of order across otherwise valid pages",()=>{
  const pages=[
    createPageDistributionAuditFixture(1,[1,3],{expectedItemCount:2,firstItemNumber:1,lastItemNumber:3}),
    createPageDistributionAuditFixture(2,[2,4],{expectedItemCount:2,firstItemNumber:2,lastItemNumber:4})
  ];
  const result=analyzeRenderedInvoiceMetrics({pages},{pageSize:"A4",orientation:"portrait"});
  const issue=result.warnings.find(item=>item.id==="invoice-item-sequence-mismatch");
  assert.ok(issue);
  assert.deepEqual(issue.renderedItemNumbers,[1,3,2,4]);
  assert.deepEqual(issue.duplicateItemNumbers,[]);
  assert.deepEqual(issue.missingItemNumbers,[]);
  assert.equal(result.hasErrors,true);
});

test("rendered closing-layout fixes never move locked or grouped elements",()=>{
 const makeBlocks=targetOverrides=>[
  {id:"items",type:"items_table",x:5,y:20,w:90,h:40},
  {id:"totals",type:"totals",label:"Invoice totals",x:60,y:61,w:35,h:20,...targetOverrides}
 ];
 const warnings=[{
  title:"An item row overlaps invoice closing details",
  blockId:"items",
  overlappingBlockId:"totals",
  itemNumber:3,
  suggestedShiftYPercent:2.4
 }];
 const movable=makeBlocks({});
 const suggestion=buildInvoiceRenderedLayoutOptimizationSuggestions(movable,warnings)
  .find(item=>item.action==="move-closing-clear-of-items");
 assert.ok(suggestion,"an unlocked standalone totals block should have a safe measured suggestion");

 for(const protectedState of [{locked:true},{groupId:"closing-details"}]){
  const protectedBlocks=makeBlocks(protectedState);
  const proposals=buildInvoiceRenderedLayoutOptimizationSuggestions(protectedBlocks,warnings);
  assert.equal(proposals.some(item=>item.action==="move-closing-clear-of-items"),false,
   "locked or grouped closing details must not be offered as individual moves");

  const stalePreview=movable.map(block=>block.id==="totals"
   ?{...block,...protectedState}
   :block);
  const applied=applyInvoiceLayoutOptimizationSuggestion(stalePreview,suggestion);
  assert.equal(applied.changed,false,
   "apply-time validation must also protect elements locked or grouped after preview");
  assert.match(applied.reason,/changed after this measurement/);
 }
});

test("closing payment and signature fields are not shown before the final invoice item page",()=>{
 const warnings=analyzeInvoicePagination([
  {
   pageNumber:1,
   blocks:[
    {id:"items-1",type:"items_table",rows:[{itemNumber:1}]},
    {id:"bank",type:"field",fieldKey:"bank_details",label:"Bank details"},
    {id:"paid",type:"field",fieldKey:"amount_paid",label:"Amount paid"},
    {id:"grand-total",type:"field",fieldKey:"grand_total",label:"Invoice total"},
    {id:"cgst",type:"field",fieldKey:"cgst",label:"CGST"},
    {id:"customer",type:"field",fieldKey:"customer_name",label:"Customer"}
   ]
  },
  {
   pageNumber:2,
   blocks:[
    {id:"items-2",type:"items_table",rows:[{itemNumber:2}]},
    {id:"signature",type:"field",fieldKey:"signature",label:"Authorised signature"}
   ]
  }
 ]);
 const earlyFields=warnings.filter(issue=>issue.id.startsWith("closing-field-before-final-items-"));
 assert.equal(earlyFields.length,4);
 assert.deepEqual(earlyFields.map(issue=>issue.blockId),["bank","paid","grand-total","cgst"]);
 earlyFields.forEach(issue=>{
  assert.equal(issue.severity,"warning");
  assert.equal(issue.finalItemPageNumber,2);
  assert.equal(issue.fixable,false,"the audit should explain the layout issue without moving user content");
 });
 assert.equal(warnings.some(issue=>issue.blockId==="customer"),false,
  "ordinary customer information is not closing content");
 assert.equal(warnings.some(issue=>issue.blockId==="signature"),false,
  "closing details on the final item page are not premature");
});

test("empty or hidden closing fields do not trigger an early closing-detail warning",()=>{
 const warnings=analyzeInvoicePagination([
  {
   pageNumber:1,
   blocks:[
    {id:"items-1",type:"items_table",rows:[{itemNumber:1}]},
    {id:"empty-bank",type:"field",fieldKey:"bank_details",hasContent:false},
    {id:"hidden-signature",type:"field",fieldKey:"signature",visible:false}
   ]
  },
  {pageNumber:2,blocks:[{id:"items-2",type:"items_table",rows:[{itemNumber:2}]}]}
 ]);
 assert.equal(warnings.some(issue=>issue.id.startsWith("closing-field-before-final-items-")),false);
});

test("totals-after-items fixes respect locked and grouped layout elements",()=>{
 const makeBlocks=overrides=>[
  {id:"items",type:"items_table",x:0,y:20,w:100,h:40},
  {id:"totals",type:"totals",x:65,y:45,w:30,h:15,...overrides}
 ];
 const warning=[{id:"totals-early",title:"The totals section overlaps invoice items",blockId:"totals"}];
 const base=makeBlocks({});
 const suggestion=buildInvoiceRenderedLayoutOptimizationSuggestions(base,warning)
  .find(item=>item.action==="move-totals-after-items");
 assert.ok(suggestion,"unlocked standalone totals should still receive the existing safe suggestion");

 for(const protection of [{locked:true},{groupId:"invoice-closing"}]){
  const protectedBlocks=makeBlocks(protection);
  const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(protectedBlocks,warning);
  assert.equal(suggestions.some(item=>item.action==="move-totals-after-items"),false,
   "a locked or grouped totals block must not receive an individual move suggestion");

  const newlyProtected=base.map(block=>block.id==="totals"
   ?{...block,...protection}
   :block);
  const applied=applyInvoiceLayoutOptimizationSuggestion(newlyProtected,suggestion);
  assert.equal(applied.changed,false,
   "a prepared totals suggestion must be rejected if the element becomes protected");
  assert.match(applied.reason,/placement changed/);
 }
});

test("closing-detail repositioning finds a clear lower position when a second element blocks the first move",()=>{
 const blocks=[
  {id:"totals",type:"totals",label:"Invoice totals",x:60,y:60,w:35,h:10},
  {id:"bank",type:"field",fieldKey:"bank_details",label:"Bank details",x:60,y:68,w:35,h:12},
  {id:"signature",type:"field",fieldKey:"signature",label:"Signature",x:60,y:72,w:35,h:10}
 ];
 const warnings=[{
  title:"Invoice closing details overlap",
  blockId:"totals",
  overlappingBlockId:"bank",
  suggestedShiftYPercent:2.6
 }];
 const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(blocks,warnings);
 const suggestion=suggestions.find(item=>item.action==="move-closing-after-overlap");
 assert.ok(suggestion,"a safe lower position exists after the signature");
 assert.equal(suggestion.nextY,82.6);
 assert.equal(suggestion.shiftYPercent,14.6);
 assert.equal(suggestion.expected.w,35,"the fix must preserve the original width");
 assert.equal(suggestion.expected.h,12,"the fix must preserve the original height");

 const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,[suggestion]);
 assert.equal(preview.appliedCount,1);
 assert.equal(preview.blocks[1].y,82.6);
 assert.equal(blocks[1].y,68,"the preview must not alter the source design");

 const applied=applyInvoiceLayoutOptimizationSuggestion(blocks,suggestion);
 assert.equal(applied.changed,true);
 assert.equal(applied.blocks[1].y,82.6);

 const newlyOccupied=blocks.map(block=>block.id==="signature"?{...block,y:82}:block);
 const rejected=applyInvoiceLayoutOptimizationSuggestion(newlyOccupied,suggestion);
 assert.equal(rejected.changed,false,"apply-time validation must recheck every new collision");
 assert.match(rejected.reason,/overlaps another element/);
});

test("closing-detail repositioning is declined when clearing all blockers would exceed the page",()=>{
 const blocks=[
  {id:"totals",type:"totals",x:60,y:60,w:35,h:10},
  {id:"bank",type:"field",fieldKey:"bank_details",x:60,y:68,w:35,h:12},
  {id:"signature",type:"field",fieldKey:"signature",x:60,y:80,w:35,h:15}
 ];
 const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(blocks,[{
  title:"Invoice closing details overlap",
  blockId:"totals",
  overlappingBlockId:"bank",
  suggestedShiftYPercent:2.6
 }]);
 assert.equal(suggestions.some(item=>item.action==="move-closing-after-overlap"),false,
  "never propose a closing element position outside the page");
});

test("coordinated closing suggestions reserve destinations as each element is planned",()=>{
 const blocks=[
  {id:"totals",type:"totals",label:"Invoice totals",x:60,y:20,w:35,h:20},
  {id:"bank",type:"field",fieldKey:"bank_details",label:"Bank details",x:60,y:24,w:35,h:12},
  {id:"terms",type:"field",fieldKey:"terms",label:"Payment terms",x:60,y:30,w:35,h:10},
  {id:"signature",type:"field",fieldKey:"signature",label:"Signature",x:60,y:50,w:35,h:10}
 ];
 const warnings=[
  {title:"Invoice closing details overlap",blockId:"totals",overlappingBlockId:"bank",suggestedShiftYPercent:2.6},
  {title:"Invoice closing details overlap",blockId:"totals",overlappingBlockId:"terms",suggestedShiftYPercent:2.6}
 ];
 const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(blocks,warnings)
  .filter(item=>item.action==="move-closing-after-overlap");
 assert.equal(suggestions.length,2,"both movable closing elements should receive a coordinated safe position");
 assert.equal(suggestions[0].blockId,"bank");
 assert.equal(suggestions[1].blockId,"terms");
 assert.ok(suggestions[1].nextY>suggestions[0].nextY,
  "the later suggestion must account for the space reserved by the first move");

 const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,suggestions);
 assert.equal(preview.appliedCount,2);
 assert.equal(preview.skippedCount,0);
 const bank=preview.blocks.find(block=>block.id==="bank");
 const terms=preview.blocks.find(block=>block.id==="terms");
 assert.ok(bank.y+bank.h<=terms.y+0.001,
  "the planned bank and terms blocks must not overlap");
 assert.equal(bank.x,60);
 assert.equal(terms.x,60);
 assert.equal(bank.w,35);
 assert.equal(terms.w,35);
 assert.equal(bank.h,12);
 assert.equal(terms.h,10);
 assert.equal(blocks.find(block=>block.id==="bank").y,24,
  "planning must not mutate the original design");
 assert.equal(blocks.find(block=>block.id==="terms").y,30);
});

test("coordinated closing suggestions keep locked and grouped elements out of the move plan",()=>{
 const blocks=[
  {id:"totals",type:"totals",x:60,y:20,w:35,h:20},
  {id:"locked-bank",type:"field",fieldKey:"bank_details",x:60,y:24,w:35,h:12,locked:true},
  {id:"grouped-terms",type:"field",fieldKey:"terms",x:60,y:30,w:35,h:10,groupId:"closing"},
  {id:"signature",type:"field",fieldKey:"signature",x:60,y:50,w:35,h:10}
 ];
 const warnings=[
  {title:"Invoice closing details overlap",blockId:"totals",overlappingBlockId:"locked-bank",suggestedShiftYPercent:2.6},
  {title:"Invoice closing details overlap",blockId:"totals",overlappingBlockId:"grouped-terms",suggestedShiftYPercent:2.6}
 ];
 const suggestions=buildInvoiceRenderedLayoutOptimizationSuggestions(blocks,warnings);
 assert.equal(suggestions.some(item=>item.action==="move-closing-after-overlap"),false);
});


test("PDF paper geometry recognizes portrait A4, A5 and Letter dimensions",async()=>{
  const {getInvoicePdfPageGeometry}=await import("./invoicePaperMatching.js");
  assert.deepEqual(getInvoicePdfPageGeometry({width:595.28,height:841.89}),{
    widthMm:210,heightMm:297,orientation:"portrait",pageSize:"A4"
  });
  assert.deepEqual(getInvoicePdfPageGeometry({width:419.53,height:595.28}),{
    widthMm:148,heightMm:210,orientation:"portrait",pageSize:"A5"
  });
  assert.deepEqual(getInvoicePdfPageGeometry({width:612,height:792}),{
    widthMm:215.9,heightMm:279.4,orientation:"portrait",pageSize:"Letter"
  });
});

test("PDF paper matching does not silently classify noticeably custom dimensions as A4",async()=>{
  const {getInvoicePdfPageGeometry,getInvoiceImportedPaperSettings,getInvoiceImportedPaperWarning}=await import("./invoicePaperMatching.js");
  const nearStandard=getInvoicePdfPageGeometry({
    width:595.28*1.01,
    height:841.89*1.01
  });
  assert.equal(nearStandard.pageSize,"A4",
    "small PDF coordinate rounding differences should still match standard paper");

  const custom=getInvoicePdfPageGeometry({
    width:595.28*1.05,
    height:841.89*1.05
  });
  assert.equal(custom.pageSize,null,
    "a page enlarged by five percent must not be labelled as A4");
  assert.equal(custom.orientation,"portrait");
  assert.deepEqual(getInvoiceImportedPaperSettings({
    isUntouchedStarter:true,
    currentPageSize:"A4",
    currentOrientation:"portrait",
    pageGeometry:custom
  }),{pageSize:"A4",orientation:"portrait"},
  "keep the supported canvas size but do not claim the PDF itself matched A4");
  assert.match(getInvoiceImportedPaperWarning(custom,"A4"),/custom-sized \(220\.50 × 311\.85 mm, portrait\)/);
});

test("PDF paper geometry honors rotated pages and recognizes their landscape paper size",async()=>{
  const {getInvoicePdfPageGeometry}=await import("./invoicePaperMatching.js");
  assert.deepEqual(getInvoicePdfPageGeometry({width:841.89,height:595.28}),{
    widthMm:297,heightMm:210,orientation:"landscape",pageSize:"A4"
  });
  assert.deepEqual(getInvoicePdfPageGeometry({width:792,height:612}),{
    widthMm:279.4,heightMm:215.9,orientation:"landscape",pageSize:"Letter"
  });
});

test("custom imported paper dimensions retain the current paper size but still identify page orientation",async()=>{
  const {getInvoicePdfPageGeometry,getInvoiceImportedPaperSettings}=await import("./invoicePaperMatching.js");
  const custom=getInvoicePdfPageGeometry({width:720,height:540});
  assert.equal(custom.pageSize,null);
  assert.equal(custom.orientation,"landscape");
  assert.deepEqual(getInvoiceImportedPaperSettings({
    isUntouchedStarter:true,
    currentPageSize:"A5",
    currentOrientation:"portrait",
    pageGeometry:custom
  }),{pageSize:"A5",orientation:"landscape"});
  assert.deepEqual(getInvoiceImportedPaperSettings({
    isUntouchedStarter:true,
    currentPageSize:"Letter",
    currentOrientation:"portrait",
    scanPage:{width:1400,height:900}
  }),{pageSize:"Letter",orientation:"landscape"});
});

test("custom-size PDF imports explain when the locked reference is scaled to supported paper",async()=>{
  const {getInvoicePdfPageGeometry,getInvoiceImportedPaperWarning,isInvoiceImportedPaperWarning}=await import("./invoicePaperMatching.js");
  const custom=getInvoicePdfPageGeometry({width:1190,height:1684});
  assert.deepEqual(custom,{
    widthMm:419.81,heightMm:594.08,orientation:"portrait",pageSize:null
  });
  assert.equal(getInvoiceImportedPaperWarning(custom,"A4","portrait"),
    "The imported PDF page is custom-sized (419.81 × 594.08 mm, portrait). The editable design remains on A4 portrait paper and the locked reference is scaled proportionally to fit. Check the physical print dimensions before printing.");
  assert.equal(getInvoiceImportedPaperWarning(custom,"A5","landscape"),
    "The imported PDF page is custom-sized (419.81 × 594.08 mm, portrait). The editable design remains on A5 landscape paper and the locked reference is scaled proportionally to fit. Check the physical print dimensions before printing.",
    "the warning must distinguish the source orientation from the editable design orientation");

  const standardA4=getInvoicePdfPageGeometry({width:595.28,height:841.89});
  assert.equal(getInvoiceImportedPaperWarning(standardA4,"A5","landscape"),
    "The imported PDF page uses A4 portrait paper (210.00 × 297.00 mm). The editable design remains on A5 landscape paper and the locked reference is scaled proportionally to fit. Check the physical print dimensions before printing.",
    "standard source paper that differs from the existing design must not be silently scaled");
  assert.equal(isInvoiceImportedPaperWarning(getInvoiceImportedPaperWarning(standardA4,"A5","landscape")),true);
  assert.equal(getInvoiceImportedPaperWarning(standardA4,"A4","portrait"),"",
    "matching standard paper size and orientation should not show a warning");
  assert.equal(isInvoiceImportedPaperWarning(getInvoiceImportedPaperWarning(custom,"A4")),true,
    "a custom-size import warning must use the warning presentation instead of the normal success style");
  assert.equal(isInvoiceImportedPaperWarning("Scan complete. Editable fields were placed."),false,
    "ordinary import success messages must remain informational");
  assert.equal(getInvoiceImportedPaperWarning(
    getInvoicePdfPageGeometry({width:595.28,height:841.89}),"A4"
  ),"","supported paper sizes should not show a custom-size warning");
  assert.equal(getInvoiceImportedPaperWarning({
    widthMm:null,heightMm:null,orientation:null,pageSize:null
  },"A4"),"","unmeasurable page sizes must not generate guessed dimensions");
});

test("imported PDF geometry never overwrites a user-customized paper size or orientation",async()=>{
  const {getInvoicePdfPageGeometry,getInvoiceImportedPaperSettings}=await import("./invoicePaperMatching.js");
  const imported=getInvoicePdfPageGeometry({width:841.89,height:595.28});
  assert.deepEqual(getInvoiceImportedPaperSettings({
    isUntouchedStarter:false,
    currentPageSize:"A5",
    currentOrientation:"portrait",
    pageGeometry:imported,
    scanPage:{width:2000,height:1000}
  }),{});
});

test("invalid PDF page dimensions do not create guessed paper settings",async()=>{
  const {getInvoicePdfPageGeometry,getInvoiceImportedPaperSettings}=await import("./invoicePaperMatching.js");
  for(const viewport of [{width:0,height:0},{width:-595,height:842},{width:NaN,height:842}]){
    const geometry=getInvoicePdfPageGeometry(viewport);
    assert.deepEqual(geometry,{widthMm:null,heightMm:null,orientation:null,pageSize:null});
    assert.deepEqual(getInvoiceImportedPaperSettings({
      isUntouchedStarter:true,currentPageSize:"A4",currentOrientation:"portrait",
      pageGeometry:geometry,scanPage:null
    }),{});
  }
});


test("zero and non-numeric visible item-column widths are warned and safely repaired even when the other widths total 100%",()=>{
 const hidden={key:"internal",label:"Internal",width:0,visible:false,order:4};
 const blocks=[{
  id:"items",type:"items_table",x:0,y:20,w:100,h:40,visible:true,
  amount:1250,tax:18,due:500,
  columns:[
   {key:"quantity",label:"Quantity",width:0,visible:true,order:0},
   {key:"description",label:"Description",width:"invalid",visible:true,order:1},
   {key:"rate",label:"Rate",width:60,visible:true,order:2},
   {key:"amount",label:"Amount",width:40,visible:true,order:3},
   hidden
  ]
 }];
 const warnings=analyzeInvoiceLayout(blocks);
 const warning=warnings.find(issue=>issue.title==="Visible item columns have invalid widths");
 assert.ok(warning);
 assert.equal(warning.severity,"warning");
 assert.equal(warning.fixable,true);
 assert.deepEqual(warning.columnKeys,["quantity","description"]);

 const suggestions=buildInvoiceLayoutOptimizationSuggestions(blocks);
 const suggestion=suggestions.find(issue=>issue.action==="normalize-item-columns");
 assert.ok(suggestion);
 assert.match(suggestion.title,/Repair invalid/);
 const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,[suggestion]);
 assert.ok(preview);
 assert.equal(preview.appliedCount,1);
 const repaired=preview.blocks[0].columns;
 const visible=repaired.filter(column=>column.visible!==false);
 assert.ok(visible.every(column=>Number.isFinite(Number(column.width))&&Number(column.width)>0));
 assert.ok(visible.every(column=>Number(column.width)>=3));
 assert.ok(Math.abs(visible.reduce((sum,column)=>sum+Number(column.width),0)-100)<=0.01);
 assert.deepEqual(repaired.map(column=>column.key),blocks[0].columns.map(column=>column.key));
 assert.deepEqual(repaired[4],hidden,"hidden columns and their width are preserved");
 assert.equal(preview.blocks[0].amount,1250);
 assert.equal(preview.blocks[0].tax,18);
 assert.equal(preview.blocks[0].due,500);
 assert.equal(blocks[0].columns[0].width,0,"preview does not mutate the saved design");
 assert.equal(blocks[0].columns[1].width,"invalid");
});

test("safe bulk layout repair fixes zero-width columns but leaves hidden and stale columns untouched",()=>{
 const blocks=[{
  id:"items",type:"items_table",visible:true,
  columns:[
   {key:"description",width:0,visible:true},
   {key:"rate",width:60,visible:true},
   {key:"amount",width:40,visible:true},
   {key:"hidden",width:0,visible:false}
  ]
 }];
 const fixed=applySafeInvoiceLayoutFixes(blocks);
 assert.equal(fixed.changed,true);
 const visible=fixed.blocks[0].columns.filter(column=>column.visible!==false);
 assert.ok(visible.every(column=>Number.isFinite(Number(column.width))&&Number(column.width)>0));
 assert.ok(Math.abs(visible.reduce((sum,column)=>sum+Number(column.width),0)-100)<=0.01);
 assert.equal(fixed.blocks[0].columns[3].width,0);
 assert.equal(blocks[0].columns[0].width,0,"bulk repair does not mutate the source design");

 const suggestion=buildInvoiceLayoutOptimizationSuggestions(blocks).find(issue=>issue.action==="normalize-item-columns");
 assert.ok(suggestion);
 const edited=[{...blocks[0],columns:blocks[0].columns.map((column,index)=>index===0?{...column,width:1}:column)}];
 const stale=applyInvoiceLayoutOptimizationSuggestion(edited,suggestion);
 assert.equal(stale.changed,false);
 assert.match(stale.reason,/changed after this suggestion/);
 assert.equal(edited[0].columns[0].width,1);
});
