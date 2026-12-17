const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getBillableQuantity,
  getLineRevenue,
  buildMongoBillableQuantityExpression,
  buildMongoLineRevenueExpression
} = require("../utils/orderLineFinancials");
const {getInvoiceItemCellValue}=require("../utils/invoiceDesignPagination");

test("piece-based items deduct short pieces without going negative", () => {
  assert.equal(getBillableQuantity({
    qtyUnit: "PCS",
    quantity: 10,
    shortPcs: 2
  }), 8);
  assert.equal(getBillableQuantity({
    qtyUnit: "PCS",
    quantity: 2,
    shortPcs: 5
  }), 0);
});

test("metre-based items bill from MTR rather than piece quantity", () => {
  assert.equal(getBillableQuantity({
    qtyUnit: "MTR",
    quantity: 1,
    MTR: 12,
    shortPcs: 2
  }), 10);
});

test("line revenue uses billable quantity and never a negative rate", () => {
  assert.equal(getLineRevenue({
    qtyUnit: "MTR",
    MTR: 10,
    shortPcs: 1,
    unitPrice: 25
  }), 225);
  assert.equal(getLineRevenue({
    qtyUnit: "PCS",
    quantity: 5,
    shortPcs: 5,
    unitPrice: 100
  }), 0);
  assert.equal(getLineRevenue({
    qtyUnit: "PCS",
    quantity: 2,
    unitPrice: -10
  }), 0);
});

test("Mongo analytics expression switches quantity field by unit and clamps at zero", () => {
  const expression = buildMongoBillableQuantityExpression();
  assert.deepEqual(expression, {
    $max: [
      0,
      {
        $subtract: [
          {
            $cond: [
              { $eq: [{ $ifNull: ["$subOrders.qtyUnit", "PCS"] }, "MTR"] },
              { $ifNull: ["$subOrders.MTR", 0] },
              { $ifNull: ["$subOrders.quantity", 0] }
            ]
          },
          { $ifNull: ["$subOrders.shortPcs", 0] }
        ]
      }
    ]
  });
});


test("keeps fractional metre precision and rounds each line amount to cents",()=>{
  const item={qtyUnit:"MTR",MTR:1.234,shortPcs:0,unitPrice:12.34};
  assert.equal(getBillableQuantity(item),1.234);
  assert.equal(getLineRevenue(item),15.23);
});

test("Mongo line revenue expression rounds each product line before aggregation",()=>{
  assert.deepEqual(buildMongoLineRevenueExpression(),{
    $round:[
      {
        $multiply:[
          buildMongoBillableQuantityExpression(),
          {$max:[0,{$ifNull:["$subOrders.unitPrice",0]}]}
        ]
      },
      2
    ]
  });
});


test("invoice pagination displays the same rounded unit rate and line amount",()=>{
  const item={qtyUnit:"PCS",quantity:1,shortPcs:0,unitPrice:1.005};
  assert.equal(getInvoiceItemCellValue(item,{key:"unitPrice"}),"1.01");
  assert.equal(getInvoiceItemCellValue(item,{key:"amount"}),"1.01");
  assert.equal(getInvoiceItemCellValue(item,{key:"taxable"},0),"1.01");
});
