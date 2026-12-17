const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getBillableQuantity,
  getLineRevenue,
  buildMongoBillableQuantityExpression,
  buildMongoLineRevenueExpression,
  buildInvoiceLineFinancials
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

test("Mongo line revenue expression matches JavaScript cent rounding before aggregation",()=>{
  const rawAmount={
    $multiply:[
      buildMongoBillableQuantityExpression(),
      {$max:[0,{$ifNull:["$subOrders.unitPrice",0]}]}
    ]
  };
  assert.deepEqual(buildMongoLineRevenueExpression(),{
    $divide:[
      {
        $floor:{
          $add:[
            {$multiply:[{$add:[rawAmount,Number.EPSILON]},100]},
            0.5
          ]
        }
      },
      100
    ]
  });
});


test("invoice pagination displays the same rounded unit rate and line amount",()=>{
  const item={qtyUnit:"PCS",quantity:1,shortPcs:0,unitPrice:1.005};
  assert.equal(getInvoiceItemCellValue(item,{key:"unitPrice"}),"1.01");
  assert.equal(getInvoiceItemCellValue(item,{key:"amount"}),"1.01");
  assert.equal(getInvoiceItemCellValue(item,{key:"taxable"},0),"1.01");
});


test("allocates discount paise across lines so taxable values add to the invoice total",()=>{
  const items=Array.from({length:3},()=>({qtyUnit:"PCS",quantity:1,shortPcs:0,unitPrice:0.05}));
  const result=buildInvoiceLineFinancials(items,10);
  assert.equal(result.subtotal,0.15);
  assert.equal(result.discountAmount,0.02);
  assert.equal(result.taxableTotal,0.13);
  assert.deepEqual(result.lines.map(line=>line.amount),[0.05,0.05,0.05]);
  assert.deepEqual(result.lines.map(line=>line.discountAmount),[0.01,0.01,0]);
  assert.deepEqual(result.lines.map(line=>line.taxableAmount),[0.04,0.04,0.05]);
  assert.equal(Number(result.lines.reduce((sum,line)=>sum+line.taxableAmount,0).toFixed(2)),result.taxableTotal);
});

test("preserves stored subtotal and taxable totals for older invoices",()=>{
  const items=[
    {qtyUnit:"PCS",quantity:1,shortPcs:0,unitPrice:10.01},
    {qtyUnit:"PCS",quantity:1,shortPcs:0,unitPrice:20.02}
  ];
  const result=buildInvoiceLineFinancials(items,7.5,{targetSubtotal:30.04,targetTaxableTotal:27.78});
  assert.equal(result.subtotal,30.04);
  assert.equal(result.discountAmount,2.26);
  assert.equal(result.taxableTotal,27.78);
  assert.equal(Number(result.lines.reduce((sum,line)=>sum+line.amount,0).toFixed(2)),30.04);
  assert.equal(Number(result.lines.reduce((sum,line)=>sum+line.discountAmount,0).toFixed(2)),2.26);
  assert.equal(Number(result.lines.reduce((sum,line)=>sum+line.taxableAmount,0).toFixed(2)),27.78);
});
