const test = require("node:test");
const assert = require("node:assert/strict");
const { buildInvoiceLedger } = require("../utils/customerStatement");

const date = value => new Date(value);
const snapshot = (invoiceTotal, orderDate = "2026-01-01T09:00:00.000Z", clientId = "customer-1") => ({
  invoiceTotal,
  clientId,
  orderDate: date(orderDate),
  orderNumber: "INV-001"
});

test("invoice history shows invoice edits, payment changes and Credit Note settlement deltas in balance order", () => {
  const order = {
    _id: "invoice-1",
    orderNumber: "INV-001",
    clientId: "customer-1",
    orderDate: date("2026-01-01T09:00:00.000Z"),
    createdAt: date("2026-01-01T09:00:00.000Z"),
    roundOffFinalRevenue: 120,
    totalAmount: 120,
    paidAmount: 30,
    creditAppliedAmount: 0,
    dueAmount: 90,
    financialHistory: [
      {
        eventType: "created",
        effectiveAt: date("2026-01-01T09:00:00.000Z"),
        next: snapshot(100)
      },
      {
        eventType: "edited",
        effectiveAt: date("2026-01-05T09:00:00.000Z"),
        recordedAt: date("2026-01-05T09:00:00.000Z"),
        previous: snapshot(100),
        next: snapshot(120)
      }
    ],
    payments: [
      {
        _id: "payment-1",
        amount: 30,
        paymentDate: date("2026-01-02T09:00:00.000Z"),
        method: "UPI"
      }
    ],
    paymentHistory: [
      {
        action: "added",
        paymentId: "payment-1",
        effectiveAt: date("2026-01-02T09:00:00.000Z"),
        recordedAt: date("2026-01-02T09:00:00.000Z"),
        after: { amount: 40, paymentDate: date("2026-01-02T09:00:00.000Z"), method: "UPI" }
      },
      {
        action: "edited",
        paymentId: "payment-1",
        effectiveAt: date("2026-01-03T09:00:00.000Z"),
        recordedAt: date("2026-01-03T09:00:00.000Z"),
        before: { amount: 40, paymentDate: date("2026-01-02T09:00:00.000Z"), method: "UPI" },
        after: { amount: 30, paymentDate: date("2026-01-02T09:00:00.000Z"), method: "UPI" }
      },
      {
        action: "added",
        paymentId: "payment-2",
        effectiveAt: date("2026-01-04T09:00:00.000Z"),
        recordedAt: date("2026-01-04T09:00:00.000Z"),
        after: { amount: 10, paymentDate: date("2026-01-04T09:00:00.000Z"), method: "Cash" }
      },
      {
        action: "deleted",
        paymentId: "payment-2",
        effectiveAt: date("2026-01-05T10:00:00.000Z"),
        recordedAt: date("2026-01-05T10:00:00.000Z"),
        before: { amount: 10, paymentDate: date("2026-01-04T09:00:00.000Z"), method: "Cash" }
      }
    ]
  };
  const creditNotes = [{
    _id: "credit-note-1",
    creditNoteNumber: "CN-001",
    status: "Cancelled",
    settlementHistory: [
      {
        eventType: "posted",
        effectiveAt: date("2026-01-06T09:00:00.000Z"),
        status: "Posted",
        adjustmentAmount: 15,
        customerCreditAmount: 5,
        refundAmount: 3
      },
      {
        eventType: "edited",
        effectiveAt: date("2026-01-07T09:00:00.000Z"),
        status: "Posted",
        adjustmentAmount: 20,
        customerCreditAmount: 7,
        refundAmount: 4
      },
      {
        eventType: "cancelled",
        effectiveAt: date("2026-01-08T09:00:00.000Z"),
        status: "Cancelled",
        adjustmentAmount: 0,
        customerCreditAmount: 0,
        refundAmount: 0
      }
    ]
  }];

  const ledger = buildInvoiceLedger({ order, creditNotes });
  const types = ledger.transactions.map(row => row.type);
  assert.deepEqual(types.filter(type => type === "Invoice"), ["Invoice"]);
  assert.equal(types.filter(type => type === "Invoice adjustment").length, 1);
  assert.equal(types.filter(type => type === "Payment").length, 2);
  assert.equal(types.filter(type => type === "Payment adjustment").length, 1);
  assert.equal(types.filter(type => type === "Payment reversal").length, 1);
  assert.equal(types.filter(type => type === "Credit Note").length, 3);

  const postedCredit = ledger.transactions.find(row =>
    row.type === "Credit Note" && row.description.includes("Credit Note issued")
  );
  assert.equal(postedCredit.credit, 15);
  assert.equal(postedCredit.description.includes("Refund recorded ₹3.00"), true);
  assert.equal(postedCredit.balanceAfter, 75);

  assert.equal(ledger.summary.invoiceTotal, 120);
  assert.equal(ledger.summary.paidAmount, 30);
  assert.equal(ledger.summary.ledgerBalance, 90);
  assert.equal(ledger.summary.savedDueAmount, 90);
  assert.equal(ledger.summary.reconcilesWithSavedDue, true);
  assert.equal(ledger.warnings.length, 0);
});

test("retains original payment amount, date, method and reference after a later edit",()=>{
  const originalDate=date("2026-01-02T09:00:00.000Z");
  const editedDate=date("2026-01-05T09:00:00.000Z");
  const invoiceEditDate=date("2026-01-06T09:00:00.000Z");
  const order={
    _id:"invoice-original-payment-snapshot",
    orderNumber:"INV-SNAPSHOT",
    clientId:"customer-1",
    orderDate:date("2026-01-01T09:00:00.000Z"),
    roundOffFinalRevenue:100,
    totalAmount:100,
    paidAmount:60,
    dueAmount:40,
    financialHistory:[{
      eventType:"created",
      effectiveAt:date("2026-01-01T09:00:00.000Z"),
      next:snapshot(100)
    },{
      eventType:"edited",
      effectiveAt:date("2026-01-06T09:00:00.000Z"),
      recordedAt:date("2026-01-06T09:00:00.000Z"),
      previous:snapshot(100),
      next:snapshot(120)
    }],
    payments:[{
      _id:"payment-snapshot",
      amount:60,
      paymentDate:editedDate,
      method:"Cash",
      amountReference:"REF-EDITED"
    }],
    paymentHistory:[{
      action:"added",paymentId:"payment-snapshot",
      effectiveAt:originalDate,recordedAt:originalDate,
      after:{amount:40,paymentDate:originalDate,method:"UPI",amountReference:"REF-ORIGINAL"}
    },{
      action:"edited",paymentId:"payment-snapshot",
      effectiveAt:editedDate,recordedAt:editedDate,
      before:{amount:40,paymentDate:originalDate,method:"UPI",amountReference:"REF-ORIGINAL"},
      after:{amount:60,paymentDate:editedDate,method:"Cash",amountReference:"REF-EDITED"}
    }]
  };
  const ledger=buildInvoiceLedger({order,creditNotes:[]});
  const originalPayment=ledger.transactions.find(row=>
    row.type==="Payment"&&String(row.paymentId)==="payment-snapshot"
  );
  const originalInvoice=ledger.transactions.find(row=>
    row.type==="Invoice"&&new Date(row.date)<=originalDate
  );
  const invoiceRowsAtPayment=ledger.transactions.filter(row=>
    (row.type==="Invoice"||row.type==="Invoice adjustment")
    &&new Date(row.date).getTime()<=originalDate.getTime()
  );
  const invoiceRowsAfterEdit=ledger.transactions.filter(row=>
    (row.type==="Invoice"||row.type==="Invoice adjustment")
    &&new Date(row.date).getTime()<=invoiceEditDate.getTime()
  );
  assert.equal(originalPayment.amount,40);
  assert.equal(originalPayment.credit,40);
  assert.equal(new Date(originalPayment.date).toISOString(),originalDate.toISOString());
  assert.equal(originalPayment.method,"UPI");
  assert.equal(originalPayment.reference,"REF-ORIGINAL");
  assert.equal(originalInvoice.invoiceTotal,100);
  assert.equal(invoiceRowsAtPayment.at(-1).invoiceTotal,100,
    "Receipt invoice total must use the amount in effect on the original payment date.");
  assert.equal(invoiceRowsAfterEdit.at(-1).invoiceTotal,120,
    "The financial ledger must still show the later revised invoice total.");
  assert.equal(ledger.transactions.some(row=>
    row.type==="Payment adjustment"&&row.debit===40&&row.credit===60
  ),true);
});

test("a later-entered backdated payment cannot rewrite an earlier receipt due snapshot",()=>{
  const firstPaymentDate=date("2026-01-20T09:00:00.000Z");
  const backdatedPaymentDate=date("2026-01-10T09:00:00.000Z");
  const order={
    _id:"invoice-backdated-receipt",
    orderNumber:"INV-BACKDATED",
    clientId:"customer-1",
    orderDate:date("2026-01-01T09:00:00.000Z"),
    roundOffFinalRevenue:100,
    totalAmount:100,
    paidAmount:60,
    dueAmount:40,
    financialHistory:[{
      eventType:"created",
      effectiveAt:date("2026-01-01T09:00:00.000Z"),
      next:snapshot(100)
    }],
    payments:[
      {_id:"payment-first",amount:40,paymentDate:firstPaymentDate,method:"UPI"},
      {_id:"payment-backdated",amount:20,paymentDate:backdatedPaymentDate,method:"Cash"}
    ],
    paymentHistory:[
      {
        action:"added",paymentId:"payment-first",
        effectiveAt:firstPaymentDate,recordedAt:firstPaymentDate,
        invoiceDueBefore:100,invoiceDueAfter:60,
        after:{amount:40,paymentDate:firstPaymentDate,method:"UPI",amountReference:"FIRST"}
      },
      {
        action:"added",paymentId:"payment-backdated",
        effectiveAt:backdatedPaymentDate,recordedAt:date("2026-01-25T09:00:00.000Z"),
        invoiceDueBefore:60,invoiceDueAfter:40,
        after:{amount:20,paymentDate:backdatedPaymentDate,method:"Cash",amountReference:"BACKDATED"}
      }
    ]
  };
  const ledger=buildInvoiceLedger({order,creditNotes:[]});
  const originalPayment=ledger.transactions.find(row=>
    row.type==="Payment"&&String(row.paymentId)==="payment-first"
  );
  assert.equal(originalPayment.balanceAfter,40,
    "Effective-date replay includes the later-entered backdated payment before the first payment.");
  assert.equal(originalPayment.invoiceDueBefore,100,
    "The saved receipt due-before amount remains the value at the time the payment was recorded.");
  assert.equal(originalPayment.invoiceDueAfter,60,
    "The saved receipt due-after amount remains the value at the time the payment was recorded.");
});

test("an earlier payment deletion does not change the balance after a later payment",()=>{
  const order={
    _id:"invoice-receipt-history",
    orderNumber:"INV-RECEIPT",
    clientId:"customer-1",
    orderDate:date("2026-01-01T09:00:00.000Z"),
    createdAt:date("2026-01-01T09:00:00.000Z"),
    roundOffFinalRevenue:100,
    totalAmount:100,
    paidAmount:10,
    dueAmount:90,
    financialHistory:[{
      eventType:"created",
      effectiveAt:date("2026-01-01T09:00:00.000Z"),
      next:snapshot(100)
    }],
    payments:[{
      _id:"payment-2",amount:10,paymentDate:date("2026-01-03T09:00:00.000Z"),method:"UPI"
    }],
    paymentHistory:[
      {
        action:"added",paymentId:"payment-1",
        effectiveAt:date("2026-01-02T09:00:00.000Z"),
        recordedAt:date("2026-01-02T09:00:00.000Z"),
        after:{amount:40,paymentDate:date("2026-01-02T09:00:00.000Z"),method:"Cash"}
      },
      {
        action:"added",paymentId:"payment-2",
        effectiveAt:date("2026-01-03T09:00:00.000Z"),
        recordedAt:date("2026-01-03T09:00:00.000Z"),
        after:{amount:10,paymentDate:date("2026-01-03T09:00:00.000Z"),method:"UPI"}
      },
      {
        action:"deleted",paymentId:"payment-1",
        effectiveAt:date("2026-01-04T09:00:00.000Z"),
        recordedAt:date("2026-01-04T09:00:00.000Z"),
        before:{amount:40,paymentDate:date("2026-01-02T09:00:00.000Z"),method:"Cash"}
      }
    ]
  };
  const ledger=buildInvoiceLedger({order,creditNotes:[]});
  const laterPayment=ledger.transactions.find(row=>
    row.type==="Payment" && String(row.paymentId)==="payment-2"
  );
  assert.equal(laterPayment.balanceAfter,50);
  assert.equal(Math.round((laterPayment.balanceAfter+laterPayment.credit)*100)/100,60);
  assert.equal(ledger.summary.ledgerBalance,90);
  assert.equal(ledger.summary.reconcilesWithSavedDue,true);
});

test("legacy invoices and unaudited payments disclose reconstructed history", () => {
  const ledger = buildInvoiceLedger({
    order: {
      _id: "legacy-invoice",
      orderNumber: "OLD-001",
      clientId: "customer-1",
      orderDate: date("2025-01-01T09:00:00.000Z"),
      roundOffFinalRevenue: 100,
      paidAmount: 20,
      creditAppliedAmount: 0,
      dueAmount: 80,
      payments: [{
        _id: "legacy-payment",
        amount: 20,
        paymentDate: date("2025-01-02T09:00:00.000Z"),
        method: "Cash"
      }],
      paymentHistory: [],
      financialHistory: []
    },
    creditNotes: []
  });

  assert.equal(ledger.summary.ledgerBalance, 80);
  assert.equal(ledger.summary.reconcilesWithSavedDue, true);
  assert.equal(ledger.warnings.length, 2);
  assert.match(ledger.warnings[0], /no detailed total-change history/);
  assert.match(ledger.warnings[1], /no detailed change history/);
});

test("invoice total edits after a customer transfer remain visible without changing the invoice balance on transfer", () => {
  const order = {
    _id: "transferred-invoice",
    orderNumber: "INV-TRANSFER",
    clientId: "customer-2",
    orderDate: date("2026-02-01T09:00:00.000Z"),
    roundOffFinalRevenue: 110,
    paidAmount: 0,
    dueAmount: 110,
    financialHistory: [
      {
        eventType: "created",
        effectiveAt: date("2026-02-01T09:00:00.000Z"),
        next: snapshot(100, "2026-02-01T09:00:00.000Z", "customer-1")
      },
      {
        eventType: "edited",
        effectiveAt: date("2026-02-03T09:00:00.000Z"),
        recordedAt: date("2026-02-03T09:00:00.000Z"),
        previous: snapshot(100, "2026-02-01T09:00:00.000Z", "customer-1"),
        next: snapshot(100, "2026-02-01T09:00:00.000Z", "customer-2")
      },
      {
        eventType: "edited",
        effectiveAt: date("2026-02-04T09:00:00.000Z"),
        recordedAt: date("2026-02-04T09:00:00.000Z"),
        previous: snapshot(100, "2026-02-01T09:00:00.000Z", "customer-2"),
        next: snapshot(110, "2026-02-01T09:00:00.000Z", "customer-2")
      }
    ],
    payments: [],
    paymentHistory: []
  };

  const ledger = buildInvoiceLedger({ order, creditNotes: [] });
  assert.deepEqual(ledger.transactions.map(row => row.type), ["Invoice", "Invoice adjustment"]);
  assert.equal(ledger.summary.ledgerBalance, 110);
  assert.equal(ledger.summary.reconcilesWithSavedDue, true);
});
