import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const responsiveStyles=readFileSync(new URL("../responsive.css",import.meta.url),"utf8");

test("mobile invoice cards make outstanding and settled balances easy to distinguish",()=>{
  assert.ok(orderPage.includes('key:"dueAmount",label:"Due Amount"'));
  assert.ok(orderPage.includes("const rawDue=Number(order.dueAmount||0);"));
  assert.ok(orderPage.includes("const due=Number.isFinite(rawDue)?Math.max(0,rawDue):0;"));
  assert.ok(orderPage.includes('due>0?"is-outstanding":"is-settled"'));
  assert.ok(responsiveStyles.includes(".dynamic-table-mobile-cards .invoice-mobile-due-value.is-outstanding{color:#a65a09}"));
  assert.ok(responsiveStyles.includes(".dynamic-table-mobile-cards .invoice-mobile-due-value.is-settled{color:#218356}"));
});

test("the invoice list keeps compact mobile cards with invoice number as the primary heading",()=>{
  assert.ok(orderPage.includes('mobileCardView'));
  assert.ok(orderPage.includes('mobilePrimaryColumnKey="orderNumber"'));
  assert.ok(orderPage.includes('className={"invoice-mobile-due-value "'));
});

test("mobile invoice cards keep status and row actions at the 44-pixel touch target",()=>{
  const mobileControls=responsiveStyles.slice(responsiveStyles.lastIndexOf("/* Keep invoice status and actions easy to use"));
  assert.ok(mobileControls.includes('td[data-label="Status"] .form-select{'));
  assert.ok(mobileControls.includes("min-height:44px;"));
  assert.ok(mobileControls.includes(".dynamic-table-actions-cell .invoice-row-actions>.btn{"));
  assert.ok(mobileControls.includes(".invoice-row-more>summary{"));
  assert.ok(mobileControls.includes("width:44px;"));
  assert.ok(mobileControls.includes(".invoice-row-more-menu button{"));
});
