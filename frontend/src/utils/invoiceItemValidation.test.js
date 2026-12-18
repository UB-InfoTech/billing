import test from "node:test";
import assert from "node:assert/strict";
import {getInvoiceItemValidationIssue,getInvoiceItemLiveIssue,isUnchangedExistingRequiredValue} from "./invoiceItemValidation.js";

const validItem=overrides=>({
  orderName:"Premium cotton fabric",
  productId:"product-1",
  qtyUnit:"PCS",
  quantity:10,
  cut:0,
  MTR:0,
  unitPrice:125,
  shortPcs:2,
  ...overrides
});

test("legacy MTR lines can validate using quantity × cut when MTR is zero",()=>{
  const line=validItem({qtyUnit:"MTR",quantity:2.5,cut:1.25,MTR:0,shortPcs:0.5});
  assert.equal(getInvoiceItemValidationIssue([line]),null);
  assert.equal(getInvoiceItemValidationIssue([{...line,shortPcs:3.2}]).fieldKey,"shortPcs");
});

test("complete invoice item lines are accepted, including zero-priced samples",()=>{
  assert.equal(getInvoiceItemValidationIssue([validItem()]),null);
  assert.equal(getInvoiceItemValidationIssue([validItem({unitPrice:0})]),null);
});

test("missing names and positive quantities are caught with the correct field",()=>{
  assert.deepEqual(getInvoiceItemValidationIssue([validItem({orderName:""})]),{
    index:0,fieldKey:"orderName",message:"Item 1: Enter a product or service name."
  });
  assert.equal(getInvoiceItemValidationIssue([validItem({quantity:0})]).fieldKey,"quantity");
  assert.equal(getInvoiceItemValidationIssue([validItem({qtyUnit:"MTR",MTR:0})]).fieldKey,"MTR");
  assert.equal(getInvoiceItemValidationIssue([]).fieldKey,"orderName");
});

test("missing, non-numeric and negative rates are blocked",()=>{
  assert.equal(getInvoiceItemValidationIssue([validItem({unitPrice:""})]).fieldKey,"unitPrice");
  assert.equal(getInvoiceItemValidationIssue([validItem({unitPrice:"invalid"})]).fieldKey,"unitPrice");
  assert.equal(getInvoiceItemValidationIssue([validItem({unitPrice:-1})]).fieldKey,"unitPrice");
});

test("short quantity cannot exceed the entered quantity in the selected unit",()=>{
  assert.equal(getInvoiceItemValidationIssue([validItem({shortPcs:11})]).fieldKey,"shortPcs");
  assert.equal(getInvoiceItemValidationIssue([validItem({shortPcs:-1})]).fieldKey,"shortPcs");
  assert.equal(getInvoiceItemValidationIssue([validItem({qtyUnit:"MTR",quantity:10,MTR:48,shortPcs:2})]),null);
});

test("tracked products must be invoiced in the same stock unit",()=>{
  const product={_id:"product-1",stockUnit:"MTR",trackInventory:true,quantity:0};
  const issue=getInvoiceItemValidationIssue([validItem()],[product]);
  assert.equal(issue.fieldKey,"qtyUnit");
  assert.match(issue.message,/tracked in MTR/);
  assert.equal(getInvoiceItemValidationIssue([validItem({qtyUnit:"MTR",MTR:48})],[product]),null);
});

test("untracked products can use a different billing unit even when they have stock",()=>{
  const product={_id:"product-1",stockUnit:"PCS",trackInventory:false,quantity:20};
  assert.equal(getInvoiceItemValidationIssue([validItem({qtyUnit:"MTR",MTR:48})],[product]),null);
});

test("editing other invoice details does not reject an unchanged historical product unit",()=>{
  const savedItem=validItem({_id:"line-1",qtyUnit:"PCS"});
  const updatedItem={...savedItem,customFields:{memo:"Invoice note updated"}};
  const product={_id:"product-1",stockUnit:"MTR",trackInventory:true};
  assert.equal(getInvoiceItemValidationIssue([updatedItem],[product],[savedItem]),null);
});

test("a changed product link or billing unit is still checked against current stock settings",()=>{
  const savedItem=validItem({_id:"line-1",qtyUnit:"PCS"});
  const meterProduct={_id:"product-1",stockUnit:"MTR",trackInventory:true};
  const nextMeterProduct={_id:"product-2",stockUnit:"MTR",trackInventory:true};
  assert.equal(getInvoiceItemValidationIssue([{...savedItem,qtyUnit:"MTR",MTR:20}],[meterProduct],[savedItem]),null);
  const issue=getInvoiceItemValidationIssue(
    [{...savedItem,productId:"product-2",qtyUnit:"PCS"}],
    [meterProduct,nextMeterProduct],
    [savedItem]
  );
  assert.equal(issue?.fieldKey,"qtyUnit");
});

test("changing financial values on a historical invoice line requires the current product unit",()=>{
  const savedItem=validItem({_id:"line-3",qtyUnit:"PCS",quantity:10,unitPrice:100});
  const product={_id:"product-1",stockUnit:"MTR",trackInventory:true};
  assert.equal(getInvoiceItemValidationIssue([{...savedItem,quantity:12}],[product],[savedItem])?.fieldKey,"qtyUnit");
  assert.equal(getInvoiceItemValidationIssue([{...savedItem,unitPrice:120}],[product],[savedItem])?.fieldKey,"qtyUnit");
  assert.equal(getInvoiceItemValidationIssue([{...savedItem,shortPcs:1}],[product],[savedItem])?.fieldKey,"qtyUnit");
});

test("blank legacy numeric fields are treated like zero when preserving an unchanged historical line",()=>{
  const savedItem=validItem({_id:"line-4",qtyUnit:"PCS",quantity:10,cut:"",MTR:"",unitPrice:100,shortPcs:""});
  const updatedItem={...savedItem,cut:0,MTR:0,shortPcs:0};
  const product={_id:"product-1",stockUnit:"MTR",trackInventory:true};
  assert.equal(getInvoiceItemValidationIssue([updatedItem],[product],[savedItem]),null);
});

test("negative quantity, cut or metre components are rejected before saving",()=>{
  assert.equal(getInvoiceItemValidationIssue([validItem({cut:-1,qtyUnit:"MTR",MTR:10})]).fieldKey,"cut");
  assert.equal(getInvoiceItemValidationIssue([validItem({MTR:-1})]).fieldKey,"MTR");
  assert.equal(getInvoiceItemValidationIssue([validItem({quantity:"invalid"})]).fieldKey,"quantity");
  assert.equal(getInvoiceItemValidationIssue([validItem({cut:"",MTR:0,qtyUnit:"PCS"})]),null);
});

test("unchanged incomplete legacy invoice lines can still be saved",()=>{
  const legacyItem={
    _id:"legacy-line-1",
    orderName:"",
    productId:"",
    designNumber:"",
    qtyUnit:"PCS",
    quantity:0,
    cut:0,
    MTR:0,
    unitPrice:0,
    shortPcs:0,
    hsnCode:0
  };
  assert.equal(getInvoiceItemValidationIssue([legacyItem],[],[legacyItem]),null);
  assert.equal(getInvoiceItemValidationIssue([{...legacyItem,_id:undefined}],[],[legacyItem])?.fieldKey,"orderName");
});

test("editing a legacy line activates current validation",()=>{
  const legacyItem={
    _id:"legacy-line-2",
    orderName:"Historic item",
    productId:"product-1",
    designNumber:"OLD-1",
    qtyUnit:"PCS",
    quantity:0,
    cut:0,
    MTR:0,
    unitPrice:0,
    shortPcs:0,
    hsnCode:0
  };
  assert.equal(getInvoiceItemValidationIssue([legacyItem],[],[legacyItem]),null);
  const changed=getInvoiceItemValidationIssue([{...legacyItem,orderName:"Updated item"}],[],[legacyItem]);
  assert.equal(changed?.fieldKey,"quantity");
});

test("unchanged blank required fields are retained only on existing invoice items",()=>{
  assert.equal(isUnchangedExistingRequiredValue("","",true),true);
  assert.equal(isUnchangedExistingRequiredValue(undefined,"",true),true);
  assert.equal(isUnchangedExistingRequiredValue("","Previously entered",true),false);
  assert.equal(isUnchangedExistingRequiredValue("","",false),false);
  assert.equal(isUnchangedExistingRequiredValue("value","value",true),false);
});

test("empty new invoice rows stay quiet until the user enters an item",()=>{
  assert.equal(getInvoiceItemLiveIssue({
    orderName:"",productId:null,designNumber:"",qtyUnit:"PCS",
    quantity:0,cut:0,MTR:0,unitPrice:0,shortPcs:0
  }),null);
});

test("a selected product immediately shows a missing-quantity warning",()=>{
  const issue=getInvoiceItemLiveIssue(validItem({quantity:0,MTR:0}));
  assert.equal(issue?.fieldKey,"quantity");
  assert.match(issue?.message,/quantity greater than zero/i);
});

test("a short deduction larger than the entered quantity is shown before saving",()=>{
  const issue=getInvoiceItemLiveIssue(validItem({quantity:5,shortPcs:6}));
  assert.equal(issue?.fieldKey,"shortPcs");
  assert.match(issue?.message,/Short quantity cannot be greater than the entered quantity/i);
});

test("tracked product unit mismatches appear during entry, before invoice submission",()=>{
  const product={_id:"product-1",stockUnit:"MTR",trackInventory:true};
  const issue=getInvoiceItemLiveIssue(validItem({qtyUnit:"PCS"}),[product]);
  assert.equal(issue?.fieldKey,"qtyUnit");
  assert.match(issue?.message,/tracked in MTR/i);
});

test("unchanged blank legacy invoice rows do not show a live validation warning",()=>{
  const legacy={_id:"legacy-3",orderName:"",productId:"",designNumber:"",qtyUnit:"PCS",quantity:0,cut:0,MTR:0,unitPrice:0,shortPcs:0,hsnCode:0};
  assert.equal(getInvoiceItemLiveIssue(legacy,[],[legacy]),null);
});

test("clearing an existing item still shows its required product warning",()=>{
  const previous=validItem({_id:"line-4"});
  const cleared={...previous,orderName:""};
  const issue=getInvoiceItemLiveIssue(cleared,[],[previous]);
  assert.equal(issue?.fieldKey,"orderName");
  assert.match(issue?.message,/product or service name/i);
});
