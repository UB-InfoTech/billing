const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const orderRoute=fs.readFileSync(require.resolve("../routes/orderRoutes2"),"utf8");
const {
 getInvoiceItemValidationError,
 assertValidInvoiceItemRows
}=require("../utils/invoiceItemValidation");

const validItem=overrides=>({
 orderName:"Premium cotton fabric",
 qtyUnit:"PCS",
 quantity:10,
 cut:0,
 MTR:0,
 unitPrice:125,
 shortPcs:2,
 ...overrides
});

test("invoice item validation accepts a complete piece-based line and zero-priced samples",()=>{
 assert.equal(getInvoiceItemValidationError([validItem()]),"");
 assert.equal(getInvoiceItemValidationError([validItem({unitPrice:0})]),"");
});

test("invoice item validation requires an item name and a positive billable-unit quantity",()=>{
 assert.match(getInvoiceItemValidationError([validItem({orderName:""})]),/product or service name/);
 assert.match(getInvoiceItemValidationError([validItem({quantity:0})]),/quantity greater than zero/);
 assert.match(getInvoiceItemValidationError([validItem({qtyUnit:"MTR",MTR:0})]),/quantity greater than zero/);
 assert.match(getInvoiceItemValidationError([]),/at least one product or service/);
});

test("invoice item validation rejects missing, negative or non-numeric rates",()=>{
 assert.match(getInvoiceItemValidationError([validItem({unitPrice:""})]),/valid rate/);
 assert.match(getInvoiceItemValidationError([validItem({unitPrice:-1})]),/valid rate/);
 assert.match(getInvoiceItemValidationError([validItem({unitPrice:"abc"})]),/valid rate/);
});

test("invoice item validation checks short quantity against the selected billing unit",()=>{
 assert.match(getInvoiceItemValidationError([validItem({shortPcs:11})]),/cannot be greater than the entered quantity/);
 assert.match(getInvoiceItemValidationError([validItem({shortPcs:-1})]),/cannot be negative/);
 assert.equal(getInvoiceItemValidationError([validItem({qtyUnit:"MTR",quantity:10,MTR:48,shortPcs:2})]),"");
});

test("invoice item validation reports the specific line and unit error",()=>{
 assert.match(getInvoiceItemValidationError([
  validItem(),
  validItem({qtyUnit:"ROLL"})
 ]),/^Item 2: Choose a valid billing unit\.$/);
 assert.throws(()=>assertValidInvoiceItemRows([validItem({quantity:0})]),error=>{
  assert.equal(error.status,400);
  assert.match(error.message,/Item 1: Enter a quantity greater than zero/);
  return true;
 });
});

test("the invoice API validates product units after resolving configured product defaults",()=>{
 assert.ok(orderRoute.includes("assertValidInvoiceItemRows(body.subOrders)"));
 assert.ok(orderRoute.includes("assertValidInvoiceItemRows(preparedItems)"));
 const createPreparedItems=orderRoute.indexOf("body.subOrders=preparedItems;");
 const createProductCheck=orderRoute.indexOf("await validateProductReferences(body.subOrders,userId(req));");
 assert.ok(createProductCheck>createPreparedItems,"new invoice product validation must run after configured item values are prepared");
 assert.ok(orderRoute.includes("await validateProductReferences(preparedItems,userId(req),originalOrder.subOrders);"));
 assert.equal(orderRoute.includes("await validateProductReferences(req.body.subOrders,userId(req),originalOrder.subOrders);"),false);
});

test("invoice item validation rejects negative or invalid quantity components",()=>{
 assert.match(getInvoiceItemValidationError([validItem({cut:-1,qtyUnit:"MTR",MTR:10})]),/Cut cannot be negative/);
 assert.match(getInvoiceItemValidationError([validItem({MTR:-1})]),/Metres cannot be negative/);
 assert.match(getInvoiceItemValidationError([validItem({quantity:"invalid"})]),/valid quantity/);
 assert.equal(getInvoiceItemValidationError([validItem({cut:"",MTR:0,qtyUnit:"PCS"})]),"");
});
