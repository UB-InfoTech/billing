import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ORDER_ITEM_FIELDS} from "../config/noCodeCatalog.js";
import {applyAutoFill} from "../hooks/useFormConfiguration.js";

const productField=ORDER_ITEM_FIELDS.find(field=>field.key==="orderName");
const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");

test("selecting an MTR product fills its product details and its inventory unit",()=>{
  const item=applyAutoFill(productField,{
    _id:"product-mtr",productName:"Premium Cotton Fabric",designNo:"CF-120",rate:325,stockUnit:"MTR"
  },{orderName:"",designNumber:"",unitPrice:0,qtyUnit:"PCS",productId:null});

  assert.equal(item.productId,"product-mtr");
  assert.equal(item.orderName,"Premium Cotton Fabric");
  assert.equal(item.designNumber,"CF-120");
  assert.equal(item.unitPrice,325);
  assert.equal(item.qtyUnit,"MTR");
});

test("selecting a PCS product after an MTR product replaces the previous unit and details",()=>{
  const item=applyAutoFill(productField,{
    _id:"product-pcs",productName:"Embroidered Dress Material",designNo:"ED-14",rate:700,stockUnit:"PCS"
  },{orderName:"Premium Cotton Fabric",designNumber:"CF-120",unitPrice:325,qtyUnit:"MTR",productId:"product-mtr"});

  assert.equal(item.productId,"product-pcs");
  assert.equal(item.designNumber,"ED-14");
  assert.equal(item.unitPrice,700);
  assert.equal(item.qtyUnit,"PCS");
});

test("clearing a product clears all product-linked default values",()=>{
  const item=applyAutoFill(productField,null,{
    orderName:"Premium Cotton Fabric",designNumber:"CF-120",unitPrice:325,qtyUnit:"MTR",productId:"product-mtr"
  });

  assert.equal(item.productId,"");
  assert.equal(item.orderName,"");
  assert.equal(item.designNumber,"");
  assert.equal(item.unitPrice,"");
  assert.equal(item.qtyUnit,"");
});

test("invoice quantity, cut, metres, unit and short quantity fields are grouped and explained together",()=>{
  const fields=ORDER_ITEM_FIELDS.filter(field=>["quantity","cut","MTR","qtyUnit","shortPcs"].includes(field.key));
  assert.equal(fields.length,5);
  assert.ok(fields.every(field=>field.section==="items"));
  assert.ok(fields.every(field=>field.helpText));
  assert.equal(ORDER_ITEM_FIELDS.find(field=>field.key==="MTR").formula,"quantity * cut");
  assert.equal(ORDER_ITEM_FIELDS.find(field=>field.key==="shortPcs").visible,true);
});

test("selected product unit remains an explicit inventory-aligned rule in the invoice form",()=>{
  assert.match(orderPage,/next\.qtyUnit=\["PCS","MTR"\]\.includes\(stockUnit\)\?stockUnit:"PCS"/);
});
