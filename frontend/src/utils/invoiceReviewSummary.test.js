import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildInvoiceReviewSummary} from "./invoiceReviewSummary.js";

const orderPage = readFileSync(new URL("../pages/Order2.jsx", import.meta.url), "utf8");
const stylesheet = readFileSync(new URL("../index.css", import.meta.url), "utf8");

test("invoice review shows valid payment entries newest first and reconciles their total", () => {
  const summary = buildInvoiceReviewSummary({
    payments: [
      {_id:"older", amount:"250.00", method:"UPI", paymentDate:"2026-11-02", amountReference:"UPI-OLD"},
      {_id:"newer", amount:750, method:"Bank Transfer", paymentDate:"2026-12-10", amountReference:"NEFT-NEW"},
      {_id:"zero", amount:0, method:"Cash", paymentDate:"2026-12-11"},
      {_id:"invalid", amount:"not-a-number", method:"Cash"}
    ],
    paidAmount:1000,
    creditAppliedAmount:125,
    dueAmount:375,
    customer:{creditBalance:450.5, outstanding_balance:1200.75}
  });

  assert.deepEqual(summary.paymentEntries.map(entry => entry.id), ["newer", "older"]);
  assert.deepEqual(summary.paymentEntries.map(entry => entry.amount), [750, 250]);
  assert.equal(summary.paymentEntryCount, 2);
  assert.equal(summary.paymentEntryTotal, 1000);
  assert.equal(summary.paymentAmountsMatch, true);
  assert.equal(summary.creditAppliedAmount, 125);
  assert.equal(summary.dueAmount, 375);
  assert.equal(summary.customerCreditBalance, 450.5);
  assert.equal(summary.customerOutstandingBalance, 1200.75);
});

test("invoice review flags a difference between payment entries and the paid summary", () => {
  const summary = buildInvoiceReviewSummary({
    payments:[{_id:"p1", amount:900, paymentDate:"2026-12-01"}],
    paidAmount:950
  });

  assert.equal(summary.paymentEntryTotal, 900);
  assert.equal(summary.paymentAmountsMatch, false);
});

test("invoice review preserves a saved paid total when detailed payment entries are unavailable", () => {
  const summary = buildInvoiceReviewSummary({
    payments:[],
    paidAmount:1250.5,
    dueAmount:750
  });

  assert.equal(summary.paymentEntryCount, 0);
  assert.equal(summary.paymentEntryTotal, 0);
  assert.equal(summary.paidAmount, 1250.5);
  assert.equal(summary.paymentAmountsMatch, null);
  assert.equal(summary.customerCreditBalance, null);
  assert.equal(summary.customerOutstandingBalance, null);
});

test("invoice review safely normalizes missing, invalid and negative account values", () => {
  const summary = buildInvoiceReviewSummary({
    payments:[{amount:-25},{amount:"bad"},{amount:0.005, method:"Cash"}],
    paidAmount:-100,
    creditAppliedAmount:Infinity,
    dueAmount:"bad",
    customer:{creditBalance:-50, outstanding_balance:"bad"}
  });

  assert.equal(summary.paymentEntryCount, 1);
  assert.equal(summary.paymentEntryTotal, 0.01);
  assert.equal(summary.paidAmount, 0);
  assert.equal(summary.creditAppliedAmount, 0);
  assert.equal(summary.dueAmount, 0);
  assert.equal(summary.customerCreditBalance, 0);
  assert.equal(summary.customerOutstandingBalance, 0);
});

test("invoice review keeps customer wallet credit separate from Credit Note adjustments and applied wallet amount", () => {
  const summary = buildInvoiceReviewSummary({
    customer:{creditBalance:500, outstanding_balance:2000},
    creditAppliedAmount:125,
    customerCreditAppliedAmount:75,
    dueAmount:800
  });

  assert.equal(summary.customerCreditBalance, 500);
  assert.equal(summary.creditAppliedAmount, 125);
  assert.equal(summary.customerCreditAppliedAmount, 75);
  assert.equal(summary.dueAmount, 800);
});

test("invoice review includes payment details and account balances without changing invoice calculations", () => {
  assert.ok(orderPage.includes("buildInvoiceReviewSummary"));
  assert.ok(orderPage.includes("Payment records"));
  assert.ok(orderPage.includes("Credit Note adjustments applied"));
  assert.ok(orderPage.includes("Credit available in customer account"));
  assert.ok(orderPage.includes("Reduces this invoice's due; separate from wallet credit."));
  assert.ok(orderPage.includes("Available wallet credit is shown separately from Credit Note adjustments"));
  assert.ok(orderPage.includes("Outstanding across customer invoices"));
  assert.ok(orderPage.includes("orderTotals.due"));
});

test("invoice review uses a single-column layout on small screens", () => {
  assert.match(stylesheet, /\.invoice-review-grid\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1\.12fr\)/);
  assert.match(stylesheet, /@media\(max-width:767\.98px\)[\s\S]*?\.invoice-review-grid\{grid-template-columns:minmax\(0,1fr\)/);
});
