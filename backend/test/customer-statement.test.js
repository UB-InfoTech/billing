const test = require("node:test");
const assert = require("node:assert/strict");
const { buildCustomerStatement } = require("../utils/customerStatement");

const date = value => new Date(value);

const client = {
  _id: "customer-1",
  createdAt: date("2026-01-01T00:00:00.000Z"),
  outstanding_balance: 45,
  creditBalance: 17,
  creditBalanceAdjustment: 3,
  creditBalanceHistory: [
    { amount: 5, balanceAfter: 5, effectiveAt: date("2026-01-02T10:00:00.000Z"), reason: "Opening adjustment" },
    { amount: -2, balanceAfter: 3, effectiveAt: date("2026-01-04T10:00:00.000Z"), reason: "Adjustment reversal" }
  ]
};

const order = {
  _id: "invoice-1",
  orderNumber: "INV-001",
  clientId: "customer-1",
  status: "Pending",
  orderDate: date("2026-01-01T09:00:00.000Z"),
  roundOffFinalRevenue: 100,
  totalAmount: 100,
  paidAmount: 40,
  dueAmount: 45,
  payments: [
    {
      _id: "payment-1",
      amount: 30,
      paymentDate: date("2026-01-02T10:00:00.000Z"),
      amountReference: "UPI-001",
      method: "UPI"
    },
    {
      _id: "payment-2",
      amount: 10,
      paymentDate: date("2026-01-04T10:00:00.000Z"),
      amountReference: "UPI-002",
      method: "UPI"
    }
  ]
};

const creditNote = {
  _id: "credit-note-1",
  creditNoteNumber: "CN-001",
  clientId: "customer-1",
  originalOrderId: "invoice-1",
  status: "Posted",
  settlementHistory: [
    {
      eventType: "posted",
      status: "Posted",
      effectiveAt: date("2026-01-03T10:00:00.000Z"),
      adjustmentAmount: 20,
      customerCreditAmount: 10,
      refundAmount: 0
    },
    {
      eventType: "edited",
      status: "Posted",
      effectiveAt: date("2026-01-05T10:00:00.000Z"),
      adjustmentAmount: 15,
      customerCreditAmount: 14,
      refundAmount: 0
    }
  ]
};

test("builds separate invoice and customer-credit running balances for a date range", () => {
  const statement = buildCustomerStatement({
    client,
    orders: [order],
    creditNotes: [creditNote],
    fromDate: date("2026-01-03T00:00:00.000Z"),
    toDate: date("2026-01-04T23:59:59.999Z"),
    now: date("2026-01-06T00:00:00.000Z")
  });

  assert.equal(statement.receivables.openingBalance, 70);
  assert.equal(statement.receivables.totalDebits, 0);
  assert.equal(statement.receivables.totalCredits, 30);
  assert.equal(statement.receivables.closingBalance, 40);
  assert.deepEqual(
    statement.receivables.transactions.map(row => row.balanceAfter),
    [50, 40]
  );

  assert.equal(statement.receivables.currentOutstanding, 45);
  assert.equal(statement.receivables.storedOutstanding, 45);
  assert.equal(statement.receivables.reconcilesWithCustomerSummary, true);

  assert.equal(statement.customerCredit.openingBalance, 5);
  assert.equal(statement.customerCredit.additions, 10);
  assert.equal(statement.customerCredit.deductions, 2);
  assert.equal(statement.customerCredit.closingBalance, 13);
  assert.equal(statement.customerCredit.currentBalance, 17);
  assert.deepEqual(
    statement.customerCredit.transactions.map(row => row.balanceAfter),
    [15, 13]
  );
  assert.equal(statement.warnings.length, 0);
});

test("tracks Credit Note refunds separately from invoice receivables and customer wallet credit",()=>{
  const note={
    _id:"credit-note-refund",
    creditNoteNumber:"CN-REFUND",
    clientId:"customer-1",
    originalOrderId:"invoice-1",
    status:"Cancelled",
    settlementHistory:[
      {
        eventType:"posted",status:"Posted",
        effectiveAt:date("2026-01-02T10:00:00.000Z"),
        adjustmentAmount:0,customerCreditAmount:0,refundAmount:10,refundMethod:"UPI"
      },
      {
        eventType:"edited",status:"Posted",
        effectiveAt:date("2026-01-03T10:00:00.000Z"),
        adjustmentAmount:0,customerCreditAmount:0,refundAmount:5,refundMethod:"Bank Transfer"
      },
      {
        eventType:"edited",status:"Posted",
        effectiveAt:date("2026-01-03T12:00:00.000Z"),
        adjustmentAmount:0,customerCreditAmount:0,refundAmount:5,refundMethod:"Cheque"
      },
      {
        eventType:"cancelled",status:"Cancelled",
        effectiveAt:date("2026-01-04T10:00:00.000Z"),
        adjustmentAmount:0,customerCreditAmount:0,refundAmount:0
      }
    ]
  };
  const statement=buildCustomerStatement({
    client:{...client,outstanding_balance:100,creditBalance:0,creditBalanceAdjustment:0,creditBalanceHistory:[]},
    orders:[{...order,payments:[],paidAmount:0,dueAmount:100}],
    creditNotes:[note],
    fromDate:date("2026-01-01T00:00:00.000Z"),
    toDate:date("2026-01-04T23:59:59.999Z"),
    now:date("2026-01-05T00:00:00.000Z")
  });

  assert.equal(statement.receivables.closingBalance,100);
  assert.equal(statement.receivables.currentOutstanding,100);
  assert.equal(statement.customerCredit.closingBalance,0);
  assert.equal(statement.customerCredit.transactions.length,0);
  assert.equal(statement.refunds.openingBalance,0);
  assert.equal(statement.refunds.recorded,10);
  assert.equal(statement.refunds.reversals,10);
  assert.equal(statement.refunds.closingBalance,0);
  assert.equal(statement.refunds.currentNetRecorded,0);
  assert.deepEqual(statement.refunds.transactions.map(row=>row.balanceAfter),[10,5,5,0]);
  assert.deepEqual(statement.refunds.transactions.map(row=>row.refundMethod),["UPI","Bank Transfer","Cheque","Cheque"]);
  assert.equal(statement.refunds.transactions[2].description,"Credit Note refund method changed");
  assert.equal(statement.refunds.transactions[2].credit,0);
  assert.equal(statement.refunds.transactions[2].debit,0);
  assert.equal(statement.totals.creditNoteRefunds,10);
  assert.equal(statement.totals.creditNoteRefundReversals,10);
});

test("shows Credit Note adjustment reversals and cancellations as receivable debits", () => {
  const cancelledNote = {
    _id: "credit-note-2",
    creditNoteNumber: "CN-002",
    clientId: "customer-1",
    originalOrderId: "invoice-1",
    status: "Cancelled",
    settlementHistory: [
      {
        eventType: "posted",
        status: "Posted",
        effectiveAt: date("2026-01-02T10:00:00.000Z"),
        adjustmentAmount: 25,
        customerCreditAmount: 0,
        refundAmount: 0
      },
      {
        eventType: "cancelled",
        status: "Cancelled",
        effectiveAt: date("2026-01-04T10:00:00.000Z"),
        adjustmentAmount: 0,
        customerCreditAmount: 0,
        refundAmount: 0
      }
    ]
  };

  const statement = buildCustomerStatement({
    client: { ...client, outstanding_balance: 100, creditBalance: 3, creditBalanceAdjustment: 3, creditBalanceHistory: [] },
    orders: [{ ...order, payments: [] }],
    creditNotes: [cancelledNote],
    fromDate: date("2026-01-01T00:00:00.000Z"),
    toDate: date("2026-01-05T00:00:00.000Z"),
    now: date("2026-01-05T00:00:00.000Z")
  });

  assert.equal(statement.receivables.transactions.length, 3);
  assert.equal(statement.receivables.transactions[1].credit, 25);
  assert.equal(statement.receivables.transactions[2].debit, 25);
  assert.equal(statement.receivables.closingBalance, 100);
  assert.equal(statement.receivables.currentOutstanding, 100);
});

test("flags legacy Credit Notes whose prior settlement edits cannot be reconstructed", () => {
  const legacyNote = {
    _id: "credit-note-legacy",
    creditNoteNumber: "CN-LEGACY",
    clientId: "customer-1",
    originalOrderId: "invoice-1",
    status: "Posted",
    creditNoteDate: date("2026-01-02T10:00:00.000Z"),
    createdAt: date("2026-01-02T10:00:00.000Z"),
    updatedAt: date("2026-01-04T10:00:00.000Z"),
    settlement: { adjustmentAmount: 10, customerCreditAmount: 0, refundAmount: 0 }
  };

  const statement = buildCustomerStatement({
    client: { ...client, outstanding_balance: 90, creditBalance: 3, creditBalanceAdjustment: 3, creditBalanceHistory: [] },
    orders: [{ ...order, payments: [] }],
    creditNotes: [legacyNote],
    fromDate: date("2026-01-01T00:00:00.000Z"),
    toDate: date("2026-01-05T00:00:00.000Z"),
    now: date("2026-01-05T00:00:00.000Z")
  });

  assert.equal(statement.receivables.currentOutstanding, 90);
  assert.equal(statement.receivables.reconcilesWithCustomerSummary, true);
  assert.ok(statement.warnings.some(warning => warning.includes("incomplete settlement history")));
});

test("replays dated invoice cancellation without erasing its earlier invoice and payment history", () => {
  const cancelledOrder = {
    ...order,
    status: "Cancelled",
    statusHistory: [
      { status: "Pending", timestamp: date("2026-01-01T09:00:00.000Z") },
      { status: "Cancelled", timestamp: date("2026-01-05T09:00:00.000Z") }
    ]
  };
  const statement = buildCustomerStatement({
    client: { ...client, outstanding_balance: 0 },
    orders: [cancelledOrder],
    creditNotes: [],
    fromDate: date("2026-01-01T00:00:00.000Z"),
    toDate: date("2026-01-06T00:00:00.000Z"),
    now: date("2026-01-06T00:00:00.000Z")
  });

  assert.deepEqual(
    statement.receivables.transactions.map(row => row.type),
    ["Invoice", "Payment", "Payment", "Invoice status"]
  );
  assert.equal(statement.receivables.transactions[3].credit, 60);
  assert.equal(statement.receivables.transactions[3].description,
    "Invoice cancelled; outstanding balance removed");
  assert.equal(statement.receivables.closingBalance, 0);
  assert.equal(statement.receivables.currentOutstanding, 0);
  assert.equal(statement.receivables.reconcilesWithCustomerSummary, true);
  assert.equal(statement.excludedCancelledInvoices, 0);
});

test("a statement ending before invoice cancellation retains the balance that existed on that date", () => {
  const cancelledOrder = {
    ...order,
    status: "Cancelled",
    statusHistory: [
      { status: "Pending", timestamp: date("2026-01-01T09:00:00.000Z") },
      { status: "Cancelled", timestamp: date("2026-01-05T09:00:00.000Z") }
    ]
  };
  const statement = buildCustomerStatement({
    client: { ...client, outstanding_balance: 0 },
    orders: [cancelledOrder],
    creditNotes: [],
    fromDate: date("2026-01-01T00:00:00.000Z"),
    toDate: date("2026-01-04T23:59:59.999Z"),
    now: date("2026-01-06T00:00:00.000Z")
  });

  assert.equal(statement.receivables.closingBalance, 60);
  assert.equal(statement.receivables.currentOutstanding, 0);
  assert.equal(statement.receivables.storedOutstanding, 0);
  assert.equal(statement.receivables.reconcilesWithCustomerSummary, true);
});

test("an invoice reactivated after cancellation restores only its remaining balance", () => {
  const reactivatedOrder = {
    ...order,
    status: "Pending",
    statusHistory: [
      { status: "Pending", timestamp: date("2026-01-01T09:00:00.000Z") },
      { status: "Cancelled", timestamp: date("2026-01-05T09:00:00.000Z") },
      { status: "Pending", timestamp: date("2026-01-07T09:00:00.000Z") }
    ]
  };
  const statement = buildCustomerStatement({
    client: { ...client, outstanding_balance: 60 },
    orders: [reactivatedOrder],
    creditNotes: [],
    fromDate: date("2026-01-01T00:00:00.000Z"),
    toDate: date("2026-01-08T00:00:00.000Z"),
    now: date("2026-01-08T00:00:00.000Z")
  });

  assert.equal(statement.receivables.transactions.at(-1).debit, 60);
  assert.equal(statement.receivables.transactions.at(-1).description,
    "Invoice reactivated; outstanding balance restored");
  assert.equal(statement.receivables.closingBalance, 60);
  assert.equal(statement.receivables.currentOutstanding, 60);
  assert.equal(statement.receivables.reconcilesWithCustomerSummary, true);
});

test("legacy cancelled invoices without a recorded cancellation date remain explicitly excluded", () => {
  const statement = buildCustomerStatement({
    client: { ...client, outstanding_balance: 0 },
    orders: [{ ...order, status: "Cancelled" }],
    creditNotes: [],
    fromDate: date("2026-01-01T00:00:00.000Z"),
    toDate: date("2026-01-05T00:00:00.000Z"),
    now: date("2026-01-05T00:00:00.000Z")
  });

  assert.equal(statement.receivables.closingBalance, 0);
  assert.equal(statement.excludedCancelledInvoices, 1);
  assert.ok(statement.warnings.some(warning => warning.includes("no reliable cancellation timestamp")));
});

test("a lone cancelled status entry is not treated as a reliable cancellation transition",()=>{
  const statement=buildCustomerStatement({
    client:{...client,outstanding_balance:0},
    orders:[{
      ...order,
      status:"Cancelled",
      statusHistory:[{status:"Cancelled",timestamp:date("2026-01-05T09:00:00.000Z")}]
    }],
    creditNotes:[],
    fromDate:date("2026-01-01T00:00:00.000Z"),
    toDate:date("2026-01-06T00:00:00.000Z"),
    now:date("2026-01-06T00:00:00.000Z")
  });
  assert.equal(statement.receivables.closingBalance,0);
  assert.equal(statement.excludedCancelledInvoices,1);
  assert.ok(statement.warnings.some(warning=>warning.includes("no reliable cancellation timestamp")));
});

test("rejects a date range that ends before it starts", () => {
  assert.throws(() => buildCustomerStatement({
    client,
    fromDate: date("2026-01-06T00:00:00.000Z"),
    toDate: date("2026-01-05T00:00:00.000Z")
  }), /start date must be on or before/);
});

test("replays invoice edits as dated adjustments without rewriting the original invoice line", () => {
  const editedInvoice = {
    ...order, roundOffFinalRevenue: 120, totalAmount: 120, payments: [],
    financialHistory: [
      {
        eventType: "created", effectiveAt: date("2026-01-01T09:00:00.000Z"),
        recordedAt: date("2026-01-01T09:00:00.000Z"),
        next: { invoiceTotal: 100, clientId: "customer-1", orderDate: date("2026-01-01T09:00:00.000Z"), orderNumber: "INV-001" }
      },
      {
        eventType: "edited", effectiveAt: date("2026-01-06T09:00:00.000Z"),
        recordedAt: date("2026-01-06T09:00:00.000Z"),
        previous: { invoiceTotal: 100, clientId: "customer-1", orderDate: date("2026-01-01T09:00:00.000Z"), orderNumber: "INV-001" },
        next: { invoiceTotal: 120, clientId: "customer-1", orderDate: date("2026-01-01T09:00:00.000Z"), orderNumber: "INV-001" }
      }
    ]
  };
  const statement = buildCustomerStatement({
    client: { ...client, outstanding_balance: 120, creditBalance: 3, creditBalanceAdjustment: 3, creditBalanceHistory: [] },
    orders: [editedInvoice], creditNotes: [],
    fromDate: date("2026-01-01T00:00:00.000Z"), toDate: date("2026-01-06T23:59:59.999Z"),
    now: date("2026-01-07T00:00:00.000Z")
  });
  assert.equal(statement.receivables.totalDebits, 120);
  assert.equal(statement.receivables.totalCredits, 0);
  assert.equal(statement.receivables.closingBalance, 120);
  assert.equal(statement.receivables.transactions[0].debit, 100);
  assert.equal(statement.receivables.transactions[1].debit, 20);
  assert.equal(statement.receivables.transactions[1].type, "Invoice adjustment");
  assert.equal(statement.receivables.reconcilesWithCustomerSummary, true);
});

test("records payment edits and deletions as dated adjustments while retaining prior payment events", () => {
  const changedOrder = {
    ...order, roundOffFinalRevenue: 100, totalAmount: 100, payments: [],
    paymentHistory: [
      {
        action: "added", paymentId: "payment-old",
        effectiveAt: date("2026-01-02T10:00:00.000Z"), recordedAt: date("2026-01-02T10:00:00.000Z"),
        after: { amount: 30, paymentDate: date("2026-01-02T10:00:00.000Z"), method: "UPI", amountReference: "UPI-OLD" }
      },
      {
        action: "edited", paymentId: "payment-old",
        effectiveAt: date("2026-01-05T10:00:00.000Z"), recordedAt: date("2026-01-05T10:00:00.000Z"),
        before: { amount: 30, paymentDate: date("2026-01-02T10:00:00.000Z"), method: "UPI", amountReference: "UPI-OLD" },
        after: { amount: 25, paymentDate: date("2026-01-04T10:00:00.000Z"), method: "Cash", amountReference: "RCPT-NEW" }
      },
      {
        action: "deleted", paymentId: "payment-old",
        effectiveAt: date("2026-01-06T10:00:00.000Z"), recordedAt: date("2026-01-06T10:00:00.000Z"),
        before: { amount: 25, paymentDate: date("2026-01-04T10:00:00.000Z"), method: "Cash", amountReference: "RCPT-NEW" }
      }
    ]
  };
  const statement = buildCustomerStatement({
    client: { ...client, outstanding_balance: 100, creditBalance: 3, creditBalanceAdjustment: 3, creditBalanceHistory: [] },
    orders: [changedOrder], creditNotes: [],
    fromDate: date("2026-01-01T00:00:00.000Z"), toDate: date("2026-01-06T23:59:59.999Z"),
    now: date("2026-01-07T00:00:00.000Z")
  });
  assert.equal(statement.receivables.currentOutstanding, 100);
  assert.equal(statement.receivables.closingBalance, 100);
  assert.equal(statement.receivables.transactions.find(row => row.type === "Payment adjustment").debit, 30);
  assert.equal(statement.receivables.transactions.find(row => row.type === "Payment adjustment").credit, 25);
  assert.equal(statement.receivables.transactions.find(row => row.type === "Payment reversal").debit, 25);
});

test("moves invoice receivables from the previous customer to the new customer at edit time", () => {
  const transferOrder = {
    ...order, clientId: "customer-2", payments: [],
    financialHistory: [
      {
        eventType: "created", effectiveAt: date("2026-01-01T09:00:00.000Z"),
        next: { invoiceTotal: 100, clientId: "customer-1", orderDate: date("2026-01-01T09:00:00.000Z"), orderNumber: "INV-001" }
      },
      {
        eventType: "edited", effectiveAt: date("2026-01-06T09:00:00.000Z"), recordedAt: date("2026-01-06T09:00:00.000Z"),
        previous: { invoiceTotal: 100, clientId: "customer-1", orderDate: date("2026-01-01T09:00:00.000Z"), orderNumber: "INV-001" },
        next: { invoiceTotal: 100, clientId: "customer-2", orderDate: date("2026-01-01T09:00:00.000Z"), orderNumber: "INV-001" }
      }
    ]
  };
  const formerCustomer = buildCustomerStatement({
    client: { ...client, outstanding_balance: 0, creditBalance: 3, creditBalanceAdjustment: 3, creditBalanceHistory: [] },
    orders: [transferOrder], fromDate: date("2026-01-01T00:00:00.000Z"), toDate: date("2026-01-07T00:00:00.000Z"),
    now: date("2026-01-07T00:00:00.000Z")
  });
  const newCustomer = buildCustomerStatement({
    client: { ...client, _id: "customer-2", outstanding_balance: 100, creditBalance: 3, creditBalanceAdjustment: 3, creditBalanceHistory: [] },
    orders: [transferOrder], fromDate: date("2026-01-01T00:00:00.000Z"), toDate: date("2026-01-07T00:00:00.000Z"),
    now: date("2026-01-07T00:00:00.000Z")
  });
  assert.equal(formerCustomer.receivables.closingBalance, 0);
  assert.equal(newCustomer.receivables.closingBalance, 100);
});

test("transferred invoice payments and Credit Note adjustments stay with the current customer",()=>{
  const transferOrder = {
    ...order,
    clientId: "customer-2",
    payments: [{
      _id: "payment-before-transfer",
      amount: 30,
      paymentDate: date("2026-01-02T10:00:00.000Z"),
      amountReference: "UPI-TRANSFER",
      method: "UPI"
    }],
    financialHistory: [
      {
        eventType: "created",
        effectiveAt: date("2026-01-01T09:00:00.000Z"),
        next: {
          invoiceTotal: 100,
          clientId: "customer-1",
          orderDate: date("2026-01-01T09:00:00.000Z"),
          orderNumber: "INV-001"
        }
      },
      {
        eventType: "edited",
        effectiveAt: date("2026-01-06T09:00:00.000Z"),
        recordedAt: date("2026-01-06T09:00:00.000Z"),
        previous: {
          invoiceTotal: 100,
          clientId: "customer-1",
          orderDate: date("2026-01-01T09:00:00.000Z"),
          orderNumber: "INV-001"
        },
        next: {
          invoiceTotal: 100,
          clientId: "customer-2",
          orderDate: date("2026-01-01T09:00:00.000Z"),
          orderNumber: "INV-001"
        }
      }
    ]
  };
  const transferredCreditNote = {
    _id: "credit-note-transfer",
    creditNoteNumber: "CN-TRANSFER",
    clientId: "customer-1",
    originalOrderId: "invoice-1",
    status: "Posted",
    settlementHistory: [{
      eventType: "posted",
      status: "Posted",
      effectiveAt: date("2026-01-03T10:00:00.000Z"),
      adjustmentAmount: 10,
      customerCreditAmount: 0,
      refundAmount: 0
    }]
  };
  const common = {
    orders: [transferOrder],
    creditNotes: [transferredCreditNote],
    fromDate: date("2026-01-01T00:00:00.000Z"),
    toDate: date("2026-01-07T00:00:00.000Z"),
    now: date("2026-01-07T00:00:00.000Z")
  };
  const formerCustomer = buildCustomerStatement({
    ...common,
    client: {
      ...client,
      outstanding_balance: 0,
      creditBalance: 3,
      creditBalanceAdjustment: 3,
      creditBalanceHistory: []
    }
  });
  const newCustomer = buildCustomerStatement({
    ...common,
    client: {
      ...client,
      _id: "customer-2",
      outstanding_balance: 60,
      creditBalance: 3,
      creditBalanceAdjustment: 3,
      creditBalanceHistory: []
    }
  });

  assert.equal(formerCustomer.receivables.closingBalance, 0);
  assert.equal(formerCustomer.receivables.currentOutstanding, 0);
  assert.equal(formerCustomer.receivables.transactions.some(row => row.type === "Payment"), true);
  assert.equal(formerCustomer.receivables.transactions.some(row => row.type === "Credit Note"), true);
  assert.equal(formerCustomer.totals.paymentCredits, 30);
  assert.equal(formerCustomer.totals.creditNoteCredits, 10);

  assert.equal(newCustomer.receivables.closingBalance, 60);
  assert.equal(newCustomer.receivables.currentOutstanding, 60);
  assert.equal(newCustomer.totals.paymentCredits, 0);
  assert.equal(newCustomer.totals.creditNoteCredits, 0);
  assert.equal(newCustomer.receivables.reconcilesWithCustomerSummary, true);

  const formerBeforeTransfer = buildCustomerStatement({
    ...common,
    client: {
      ...client,
      outstanding_balance: 0,
      creditBalance: 3,
      creditBalanceAdjustment: 3,
      creditBalanceHistory: []
    },
    toDate: date("2026-01-05T23:59:59.999Z")
  });
  const newBeforeTransfer = buildCustomerStatement({
    ...common,
    client: {
      ...client,
      _id: "customer-2",
      outstanding_balance: 60,
      creditBalance: 3,
      creditBalanceAdjustment: 3,
      creditBalanceHistory: []
    },
    toDate: date("2026-01-05T23:59:59.999Z")
  });
  assert.equal(formerBeforeTransfer.receivables.closingBalance, 60);
  assert.equal(formerBeforeTransfer.totals.paymentCredits, 30);
  assert.equal(formerBeforeTransfer.totals.creditNoteCredits, 10);
  assert.equal(newBeforeTransfer.receivables.openingBalance, 0);
  assert.equal(newBeforeTransfer.receivables.closingBalance, 0);
  assert.equal(newBeforeTransfer.receivables.transactions.length, 0);
  assert.equal(newBeforeTransfer.receivables.currentOutstanding, 60);
  
  const formerAfterTransfer = buildCustomerStatement({
    ...common,
    client: {
      ...client,
      outstanding_balance: 0,
      creditBalance: 3,
      creditBalanceAdjustment: 3,
      creditBalanceHistory: []
    },
    fromDate: date("2026-01-06T00:00:00.000Z")
  });
  const newAfterTransfer = buildCustomerStatement({
    ...common,
    client: {
      ...client,
      _id: "customer-2",
      outstanding_balance: 60,
      creditBalance: 3,
      creditBalanceAdjustment: 3,
      creditBalanceHistory: []
    },
    fromDate: date("2026-01-06T00:00:00.000Z")
  });
  assert.equal(formerAfterTransfer.receivables.openingBalance, 60);
  assert.equal(formerAfterTransfer.receivables.closingBalance, 0);
  assert.equal(newAfterTransfer.receivables.openingBalance, 0);
  assert.equal(newAfterTransfer.receivables.closingBalance, 60);
  assert.equal(newAfterTransfer.receivables.transactions[0].debit, 60);
});

test("invoice total changes and payments after a customer transfer stay with the new owner",()=>{
  const transferredOrder={
    ...order,
    clientId:"customer-2",
    roundOffFinalRevenue:120,
    totalAmount:120,
    paidAmount:45,
    dueAmount:65,
    payments:[
      {
        _id:"payment-before-transfer",
        amount:30,
        paymentDate:date("2026-01-02T10:00:00.000Z"),
        method:"UPI",
        amountReference:"UPI-BEFORE"
      },
      {
        _id:"payment-after-transfer",
        amount:15,
        paymentDate:date("2026-01-07T10:00:00.000Z"),
        method:"Cash",
        amountReference:"CASH-AFTER"
      }
    ],
    paymentHistory:[{
      action:"added",
      paymentId:"payment-after-transfer",
      effectiveAt:date("2026-01-07T10:00:00.000Z"),
      recordedAt:date("2026-01-07T10:00:00.000Z"),
      after:{
        amount:15,
        paymentDate:date("2026-01-07T10:00:00.000Z"),
        method:"Cash",
        amountReference:"CASH-AFTER"
      }
    }],
    financialHistory:[
      {
        eventType:"created",
        effectiveAt:date("2026-01-01T09:00:00.000Z"),
        next:{
          invoiceTotal:100,
          clientId:"customer-1",
          orderDate:date("2026-01-01T09:00:00.000Z"),
          orderNumber:"INV-001"
        }
      },
      {
        eventType:"edited",
        effectiveAt:date("2026-01-06T09:00:00.000Z"),
        recordedAt:date("2026-01-06T09:00:00.000Z"),
        previous:{
          invoiceTotal:100,
          clientId:"customer-1",
          orderDate:date("2026-01-01T09:00:00.000Z"),
          orderNumber:"INV-001"
        },
        next:{
          invoiceTotal:120,
          clientId:"customer-2",
          orderDate:date("2026-01-01T09:00:00.000Z"),
          orderNumber:"INV-001"
        }
      }
    ]
  };
  const note={
    _id:"credit-note-transfer-total-change",
    creditNoteNumber:"CN-TRANSFER-EDIT",
    clientId:"customer-1",
    originalOrderId:"invoice-1",
    status:"Posted",
    settlementHistory:[{
      eventType:"posted",
      status:"Posted",
      effectiveAt:date("2026-01-03T10:00:00.000Z"),
      adjustmentAmount:10,
      customerCreditAmount:0,
      refundAmount:0
    }]
  };
  const common={
    orders:[transferredOrder],
    creditNotes:[note],
    fromDate:date("2026-01-01T00:00:00.000Z"),
    toDate:date("2026-01-08T00:00:00.000Z"),
    now:date("2026-01-08T00:00:00.000Z")
  };
  const former=buildCustomerStatement({
    ...common,
    client:{...client,outstanding_balance:0,creditBalance:3,creditBalanceAdjustment:3,creditBalanceHistory:[]}
  });
  const current=buildCustomerStatement({
    ...common,
    client:{...client,_id:"customer-2",outstanding_balance:65,creditBalance:3,creditBalanceAdjustment:3,creditBalanceHistory:[]}
  });

  assert.equal(former.receivables.closingBalance,0);
  assert.equal(former.receivables.currentOutstanding,0);
  assert.equal(former.totals.paymentCredits,30);
  assert.equal(former.totals.creditNoteCredits,10);
  assert.equal(current.receivables.openingBalance,0);
  assert.equal(current.receivables.closingBalance,65);
  assert.equal(current.receivables.currentOutstanding,65);
  assert.equal(current.totals.invoiceAdjustmentDebits,80);
  assert.equal(current.totals.paymentCredits,15);
  assert.equal(current.totals.creditNoteCredits,0);
  assert.equal(current.receivables.reconcilesWithCustomerSummary,true);
});


test("replays chained invoice transfers in recorded order when effective dates are backdated",()=>{
  const transferOrder={
    ...order,
    _id:"invoice-transfer-chain",
    clientId:"customer-3",
    roundOffFinalRevenue:100,
    totalAmount:100,
    payments:[],
    financialHistory:[
      {
        eventType:"created",
        effectiveAt:date("2026-01-01T09:00:00.000Z"),
        recordedAt:date("2026-01-01T09:00:00.000Z"),
        next:{
          invoiceTotal:100,
          clientId:"customer-1",
          orderDate:date("2026-01-01T09:00:00.000Z"),
          orderNumber:"INV-TRANSFER"
        }
      },
      {
        eventType:"edited",
        // This audit event is recorded first even though its effective date
        // was backdated to after the next transfer.
        effectiveAt:date("2026-01-07T09:00:00.000Z"),
        recordedAt:date("2026-01-05T09:00:00.000Z"),
        previous:{
          invoiceTotal:100,
          clientId:"customer-1",
          orderDate:date("2026-01-01T09:00:00.000Z"),
          orderNumber:"INV-TRANSFER"
        },
        next:{
          invoiceTotal:100,
          clientId:"customer-2",
          orderDate:date("2026-01-01T09:00:00.000Z"),
          orderNumber:"INV-TRANSFER"
        }
      },
      {
        eventType:"edited",
        effectiveAt:date("2026-01-04T09:00:00.000Z"),
        recordedAt:date("2026-01-06T09:00:00.000Z"),
        previous:{
          invoiceTotal:100,
          clientId:"customer-2",
          orderDate:date("2026-01-01T09:00:00.000Z"),
          orderNumber:"INV-TRANSFER"
        },
        next:{
          invoiceTotal:100,
          clientId:"customer-3",
          orderDate:date("2026-01-01T09:00:00.000Z"),
          orderNumber:"INV-TRANSFER"
        }
      }
    ]
  };
  const statementFor=(customerId,outstanding,to="2026-01-08T00:00:00.000Z")=>
    buildCustomerStatement({
      client:{
        ...client,
        _id:customerId,
        outstanding_balance:outstanding,
        creditBalance:3,
        creditBalanceAdjustment:3,
        creditBalanceHistory:[]
      },
      orders:[transferOrder],
      creditNotes:[],
      fromDate:date("2026-01-01T00:00:00.000Z"),
      toDate:date(to),
      now:date("2026-01-08T00:00:00.000Z")
    });

  const firstCustomer=statementFor("customer-1",0);
  const secondCustomer=statementFor("customer-2",0);
  const thirdCustomer=statementFor("customer-3",100);
  assert.equal(firstCustomer.receivables.closingBalance,0);
  assert.equal(secondCustomer.receivables.closingBalance,0);
  assert.equal(thirdCustomer.receivables.openingBalance,0);
  assert.equal(thirdCustomer.receivables.closingBalance,100);
  assert.equal(thirdCustomer.receivables.currentOutstanding,100);
  assert.equal(thirdCustomer.receivables.reconcilesWithCustomerSummary,true);

  const secondBeforeFinalTransfer=statementFor("customer-2",0,"2026-01-05T23:59:59.999Z");
  const thirdBeforeFinalTransfer=statementFor("customer-3",100,"2026-01-05T23:59:59.999Z");
  assert.equal(secondBeforeFinalTransfer.receivables.closingBalance,100);
  assert.equal(thirdBeforeFinalTransfer.receivables.closingBalance,0);
});

test("customer statement invoice transfer query branches have tenant-scoped date indexes",()=>{
  const Order=require("../models/Order2");
  const indexes=Order.schema.indexes().map(([keys,options])=>({keys,options}));
  const previous=indexes.find(index=>index.options?.name==="stmt_prev_customer_history");
  const next=indexes.find(index=>index.options?.name==="stmt_next_customer_history");
  assert.deepEqual(previous?.keys,{
    createdBy:1,
    "financialHistory.previous.clientId":1,
    orderDate:1,
    createdAt:1
  });
  assert.deepEqual(next?.keys,{
    createdBy:1,
    "financialHistory.next.clientId":1,
    orderDate:1,
    createdAt:1
  });
});

test("customer statement Credit Note lookups have owner-scoped date indexes",()=>{
  const CreditNote=require("../models/CreditNote");
  const indexes=CreditNote.schema.indexes().map(([keys,options])=>({keys,options}));
  const customer=indexes.find(index=>index.options?.name==="stmt_creditnote_customer_date");
  const invoice=indexes.find(index=>index.options?.name==="stmt_creditnote_invoice_date");
  assert.deepEqual(customer?.keys,{
    createdBy:1,clientId:1,creditNoteDate:1,createdAt:1
  });
  assert.deepEqual(invoice?.keys,{
    createdBy:1,originalOrderId:1,creditNoteDate:1,createdAt:1
  });
});


test("customer wallet applications and reversals create matching invoice and wallet ledger movements",()=>{
 const walletOrder={
  ...order,
  payments:[],
  paidAmount:0,
  dueAmount:60,
  customerCreditAppliedAmount:40,
  customerCreditHistory:[
   {
    action:"applied",amount:60,
    effectiveAt:date("2026-01-02T10:00:00.000Z"),
    recordedAt:date("2026-01-02T10:00:00.000Z"),
    clientId:"customer-1",reason:"Use available customer credit"
   },
   {
    action:"reversed",amount:20,
    effectiveAt:date("2026-01-03T10:00:00.000Z"),
    recordedAt:date("2026-01-03T10:00:00.000Z"),
    clientId:"customer-1",reason:"Return unused allocation"
   }
  ]
 };
 const walletClient={
  ...client,
  outstanding_balance:60,
  creditBalance:40,
  creditBalanceAdjustment:80,
  creditBalanceApplied:40,
  creditBalanceHistory:[]
 };
 const statement=buildCustomerStatement({
  client:walletClient,orders:[walletOrder],creditNotes:[],
  fromDate:date("2026-01-01T00:00:00.000Z"),
  toDate:date("2026-01-04T23:59:59.999Z"),
  now:date("2026-01-05T00:00:00.000Z")
 });
 assert.equal(statement.receivables.closingBalance,60);
 assert.equal(statement.receivables.currentOutstanding,60);
 assert.equal(statement.receivables.reconcilesWithCustomerSummary,true);
 assert.deepEqual(statement.receivables.transactions.map(row=>row.balanceAfter),[100,40,60]);
 assert.equal(statement.customerCredit.closingBalance,40);
 assert.equal(statement.customerCredit.currentBalance,40);
 assert.equal(statement.customerCredit.deductions,60);
 assert.equal(statement.customerCredit.additions,20);
 assert.deepEqual(statement.customerCredit.transactions.map(row=>row.balanceAfter),[20,40]);
 assert.equal(statement.totals.customerCreditApplications,60);
 assert.equal(statement.totals.customerCreditApplicationReversals,20);
});
