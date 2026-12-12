import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("a successful payment exposes its saved payment ID for the receipt route",()=>{
  assert.ok(orderPage.includes("const recordedPayment=response.data?.payment"));
  assert.ok(orderPage.includes("const receiptPaymentId=recordedPayment?._id"));
  assert.ok(orderPage.includes("paymentId:receiptPaymentId"));
});

test("the payment entry panel offers a one-click receipt immediately after saving",()=>{
  assert.ok(orderPage.includes('className="invoice-payment-receipt-ready"'));
  assert.ok(orderPage.includes("Your receipt is ready to print or save as a PDF."));
  assert.ok(orderPage.includes("Print receipt"));
  assert.ok(orderPage.includes("printReceipt(recentPaymentReceipt.paymentId,recentPaymentReceipt.orderId)"));
});

test("deleting the payment clears its now-invalid receipt shortcut",()=>{
  assert.ok(orderPage.includes("if(recentPaymentReceipt?.paymentId===String(paymentId))setRecentPaymentReceipt(null)"));
});

test("the receipt action stacks into a full-width control on small screens",()=>{
  assert.ok(stylesheet.includes(".invoice-payment-receipt-ready{"));
  assert.ok(stylesheet.includes("@media(max-width:575.98px){\n  .invoice-payment-receipt-ready{"));
  assert.ok(stylesheet.includes(".invoice-payment-receipt-ready-button{width:100%}"));
});
