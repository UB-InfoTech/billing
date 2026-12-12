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
