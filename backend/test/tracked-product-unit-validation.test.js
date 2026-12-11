const test=require("node:test");
const assert=require("node:assert/strict");
const {getTrackedProductUnitError}=require("../utils/trackedProductUnitValidation");

test("a tracked product can be invoiced in its stock unit",()=>{
  assert.equal(getTrackedProductUnitError({qtyUnit:"MTR"},{stockUnit:"MTR",trackInventory:true}),"");
  assert.equal(getTrackedProductUnitError({qtyUnit:"PCS"},{stockUnit:"PCS",trackInventory:true}),"");
});

test("a tracked product cannot be invoiced in a different unit",()=>{
  const error=getTrackedProductUnitError(
    {orderName:"Printed fabric",qtyUnit:"PCS"},
    {productName:"Printed fabric",stockUnit:"MTR",trackInventory:true}
  );
  assert.equal(error.status,400);
  assert.match(error.message,/tracked in MTR/);
  assert.match(error.message,/Change the billing unit to MTR/);
});

test("a product with inventory tracking turned off is not unit-restricted by its stock balance",()=>{
  assert.equal(getTrackedProductUnitError({qtyUnit:"MTR"},{stockUnit:"PCS",trackInventory:false,quantity:50}),"");
  assert.equal(getTrackedProductUnitError({qtyUnit:"MTR"},{stockUnit:"PCS",trackInventory:false,quantity:0}),"");
});

test("missing tracking settings preserve legacy untracked behavior",()=>{
  assert.equal(getTrackedProductUnitError({qtyUnit:"MTR"},{stockUnit:"PCS",quantity:80}),"");
});

test("an unchanged historical invoice line keeps its saved unit if product settings later change",()=>{
  assert.equal(getTrackedProductUnitError(
    {_id:"line-1",productId:"product-1",qtyUnit:"PCS"},
    {stockUnit:"MTR",trackInventory:true},
    {_id:"line-1",productId:"product-1",qtyUnit:"PCS"}
  ),"");
});

test("changing the product link or billing unit does not use the historical exception",()=>{
  assert.equal(getTrackedProductUnitError(
    {_id:"line-1",productId:"product-2",qtyUnit:"PCS"},
    {stockUnit:"MTR",trackInventory:true},
    {_id:"line-1",productId:"product-1",qtyUnit:"PCS"}
  ).status,400);
  assert.equal(getTrackedProductUnitError(
    {_id:"line-1",productId:"product-1",qtyUnit:"MTR"},
    {stockUnit:"PCS",trackInventory:true},
    {_id:"line-1",productId:"product-1",qtyUnit:"PCS"}
  ).status,400);
});

test("changing quantities or rates on historical lines must follow the current stock unit",()=>{
  const previous={_id:"line-2",productId:"product-1",qtyUnit:"PCS",quantity:10,cut:0,MTR:0,unitPrice:100,shortPcs:0};
  const product={productName:"Fabric",stockUnit:"MTR",trackInventory:true};
  const changedQuantity=getTrackedProductUnitError({...previous,quantity:12},product,previous);
  const changedRate=getTrackedProductUnitError({...previous,unitPrice:125},product,previous);
  const changedShortQuantity=getTrackedProductUnitError({...previous,shortPcs:1},product,previous);
  assert.equal(changedQuantity.status,400);
  assert.equal(changedRate.status,400);
  assert.equal(changedShortQuantity.status,400);
});
