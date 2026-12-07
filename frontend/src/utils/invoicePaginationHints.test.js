import test from "node:test";
import assert from "node:assert/strict";
import { buildMeasuredPageRebalancePlan } from "./invoicePaginationHints.js";

const px = mm => mm * 96 / 25.4;
const row = (itemNumber, heightMm) => ({
  itemNumber,
  height: px(heightMm),
  geometryAvailable: true,
  renderedFragmentCount: 1,
  cellOverflowAxes: []
});
const page = (pageNumber, capacityMm, itemRows) => ({
  pageNumber,
  itemCapacityMm: capacityMm,
  blocks: [{
    id: "items-" + pageNumber,
    type: "items_table",
    bounds: { left: 0, top: 0, right: 700, bottom: 900 },
    rows: itemRows
  }]
});

test("measured page rebalance can move a boundary row backward into earlier unused space", () => {
  const plan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 30)]),
    page(2, 100, [row(2, 25), row(3, 35)])
  ]);

  assert.deepEqual(plan.moves.map(move => ({
    itemNumber: move.itemNumber,
    from: move.fromPageNumber,
    to: move.toPageNumber,
    targetPosition: move.targetPosition
  })), [{
    itemNumber: 2,
    from: 2,
    to: 1,
    targetPosition: "end"
  }]);
  assert.deepEqual(plan.pages.map(itemPage => itemPage.itemNumbers), [[1, 2], [3]]);
  assert.deepEqual(plan.pages.flatMap(itemPage => itemPage.itemNumbers), [1, 2, 3]);
});

test("measured page rebalance still moves rows forward when the earlier page is fuller", () => {
  const plan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 50), row(2, 20)]),
    page(2, 100, [row(3, 40)])
  ]);

  assert.equal(plan.moves.length, 1);
  assert.deepEqual(plan.moves[0], {
    itemNumber: 2,
    fromPageNumber: 1,
    toPageNumber: 2,
    rowHeightMm: 20
  });
  assert.deepEqual(plan.pages.map(itemPage => itemPage.itemNumbers), [[1], [2, 3]]);
});

test("bidirectional balancing never empties a page or splits the invoice item sequence", () => {
  const plan = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 20), row(2, 20)]),
    page(2, 100, [row(3, 20), row(4, 50)]),
    page(3, 100, [row(5, 25), row(6, 25)])
  ]);

  const itemNumbers = plan.pages.flatMap(itemPage => itemPage.itemNumbers);
  assert.deepEqual(itemNumbers, [1, 2, 3, 4, 5, 6]);
  assert.ok(plan.pages.every(itemPage => itemPage.itemNumbers.length > 0));
  assert.ok(plan.moves.every(move =>
    Math.abs(move.fromPageNumber - move.toPageNumber) === 1 &&
    ["start", "end"].includes(move.targetPosition || "start")
  ));
});

test("measured page rebalance refuses pages with invalid numbering or incomplete row measurements", () => {
  const outOfSequencePages = [
    page(1, 100, [row(1, 30), row(2, 20)]),
    page(3, 100, [row(3, 20), row(4, 30)])
  ];
  assert.deepEqual(
    buildMeasuredPageRebalancePlan(outOfSequencePages).moves,
    []
  );

  const incomplete = row(2, 20);
  incomplete.geometryAvailable = false;
  const unsafe = buildMeasuredPageRebalancePlan([
    page(1, 100, [row(1, 30), incomplete]),
    page(2, 100, [row(3, 20), row(4, 30)])
  ]);
  assert.deepEqual(unsafe.moves, []);
});


test("measured page rebalance refuses multiple item tables even when a move would otherwise improve balance", () => {
  const first = page(1, 100, [row(1, 65), row(2, 20)]);
  first.blocks.push({ id: "items-extra", type: "items_table", rows: [] });
  const plan = buildMeasuredPageRebalancePlan([
    first,
    page(2, 100, [row(3, 10), row(4, 10)])
  ]);

  assert.deepEqual(plan.moves, []);
  assert.deepEqual(plan.movedItemNumbers, []);
});
