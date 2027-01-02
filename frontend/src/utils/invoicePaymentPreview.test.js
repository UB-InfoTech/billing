import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {getInvoicePaymentPreview} from "./invoicePaymentPreview.js";

const orderPage=readFileSync(new URL("../pages/Order2.jsx",import.meta.url),"utf8");
const stylesheet=readFileSync(new URL("../index.css",import.meta.url),"utf8");

test("payment preview keeps the full due unchanged before an amount is entered",()=>{
    assert.deepEqual(getInvoicePaymentPreview({dueAmount:1250.5,enteredAmount:""}),{
        dueAmount:1250.5,
        enteredAmount:0,
        remainingDue:1250.5,
        overpaymentAmount:0,
        isOverpayment:false,
        willSettle:false,
        status:"empty"
    });
});

test("payment preview calculates the remaining amount for a partial payment",()=>{
    const preview=getInvoicePaymentPreview({dueAmount:1250.5,enteredAmount:"350.25"});
    assert.equal(preview.remainingDue,900.25);
    assert.equal(preview.status,"partial");
    assert.equal(preview.isOverpayment,false);
    assert.equal(preview.willSettle,false);
});

test("payment preview recognizes a full settlement at cent precision",()=>{
    const preview=getInvoicePaymentPreview({dueAmount:"1250.50",enteredAmount:"1250.504"});
    assert.equal(preview.remainingDue,0);
    assert.equal(preview.status,"settled");
    assert.equal(preview.willSettle,true);
    assert.equal(preview.isOverpayment,false);
});

test("payment preview flags an overpayment without showing a negative balance",()=>{
    const preview=getInvoicePaymentPreview({dueAmount:500,enteredAmount:600.25});
    assert.equal(preview.remainingDue,500);
    assert.equal(preview.overpaymentAmount,100.25);
    assert.equal(preview.status,"overpayment");
    assert.equal(preview.isOverpayment,true);
});

test("payment preview safely handles invalid and negative values",()=>{
    const preview=getInvoicePaymentPreview({dueAmount:"not money",enteredAmount:-20});
    assert.equal(preview.dueAmount,0);
    assert.equal(preview.enteredAmount,0);
    assert.equal(preview.remainingDue,0);
    assert.equal(preview.status,"empty");
});

test("payment entry offers a full-balance shortcut and previews settlement before submission",()=>{
    assert.ok(orderPage.includes("Use full due"));
    assert.ok(orderPage.includes("Balance after this payment"));
    assert.ok(orderPage.includes("paymentEntryPreview.isOverpayment"));
    assert.ok(orderPage.includes("paymentEntryPreview.remainingDue"));
});

test("payment preview remains compact and readable on narrow screens",()=>{
    assert.ok(stylesheet.includes(".invoice-payment-preview{"));
    assert.ok(stylesheet.includes("@media(max-width:575.98px){\n  .invoice-payment-preview{align-items:flex-start;flex-direction:column;"));
});
