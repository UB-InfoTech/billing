const { getInvoiceRevenue } = require("./syncClientData");
const { getLegacySettlementHistory } = require("./creditNoteSettlementHistory");
const round2 = value => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

function validDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
function eventDate(value, fallback) { return validDate(value) || validDate(fallback); }

function getCreditNoteEvents(note = {}) {
  const existing = Array.isArray(note.settlementHistory) && note.settlementHistory.length
    ? note.settlementHistory : getLegacySettlementHistory(note);
  const ordered = existing.map((event, index) => ({
    ...event, effectiveAt: validDate(event.effectiveAt), _index: index
  })).filter(event => event.effectiveAt).sort((a, b) =>
    a.effectiveAt.getTime() - b.effectiveAt.getTime() || a._index - b._index
  );
  let previousAdjustment = 0, previousCustomerCredit = 0, previousRefund = 0;
  let previousRefundMethod = null;
  return ordered.map(event => {
    const posted = event.status !== "Cancelled";
    const nextAdjustment = posted ? round2(event.adjustmentAmount) : 0;
    const nextCustomerCredit = posted ? round2(event.customerCreditAmount) : 0;
    const nextRefund = posted ? round2(event.refundAmount) : 0;
    const hasRefundMethodSnapshot = Object.prototype.hasOwnProperty.call(event, "refundMethod");
    const refundMethod = !posted
      ? previousRefundMethod
      : nextRefund > 0
        ? (hasRefundMethodSnapshot ? event.refundMethod : previousRefundMethod)
        : previousRefundMethod;
    const refundMethodChanged = posted && nextRefund > 0 && hasRefundMethodSnapshot
      && (event.refundMethod || null) !== (previousRefundMethod || null);
    const result = {
      eventType: event.eventType || "legacy-snapshot", effectiveAt: event.effectiveAt,
      status: posted ? "Posted" : "Cancelled",
      adjustmentDelta: round2(nextAdjustment - previousAdjustment),
      customerCreditDelta: round2(nextCustomerCredit - previousCustomerCredit),
      refundDelta: round2(nextRefund - previousRefund),
      adjustmentAmount: nextAdjustment, customerCreditAmount: nextCustomerCredit,
      refundAmount: nextRefund, refundMethod: refundMethod || null,
      refundMethodChanged,
      reconstructed: Boolean(event.reconstructed)
    };
    previousAdjustment = nextAdjustment;
    previousCustomerCredit = nextCustomerCredit;
    previousRefund = nextRefund;
    if (posted && nextRefund > 0 && hasRefundMethodSnapshot) previousRefundMethod = event.refundMethod || null;
    return result;
  });
}

function sortTransactions(events) {
  const priority = {
    Invoice: 1, "Invoice adjustment": 2, "Credit Note": 3,
    Payment: 4, "Payment adjustment": 5, "Payment reversal": 6,
    "Customer credit application": 7, "Customer credit applied to invoice": 7,
    "Manual credit adjustment": 1
  };
  return events.sort((a, b) =>
    a.date.getTime() - b.date.getTime()
    || (priority[a.type] || 9) - (priority[b.type] || 9)
    || String(a.reference || "").localeCompare(String(b.reference || ""))
    || a.sequence - b.sequence
  );
}
function calculateRunningBalance(events, opening, debitField, creditField) {
  let balance = round2(opening);
  return events.map(event => {
    balance = round2(balance + Number(event[debitField] || 0) - Number(event[creditField] || 0));
    return { ...event, balanceAfter: balance };
  });
}
function normalizeInvoiceSnapshot(snapshot = {}) {
  return {
    invoiceTotal: round2(snapshot.invoiceTotal),
    clientId: String(snapshot.clientId?._id || snapshot.clientId || ""),
    orderDate: validDate(snapshot.orderDate),
    orderNumber: String(snapshot.orderNumber || "")
  };
}

function getInvoiceLedgerEvents(order = {}, customerId, sequence = { value: 0 }, { includeAllCustomers = false } = {}) {
  const history = Array.isArray(order.financialHistory) ? order.financialHistory : [];
  const ordered = history.map((event, index) => ({
    ...event, effectiveAt: validDate(event.effectiveAt), recordedAt: validDate(event.recordedAt), _index: index
  })).filter(event => event.effectiveAt || event.recordedAt).sort((a, b) =>
    (a.recordedAt || a.effectiveAt).getTime() - (b.recordedAt || b.effectiveAt).getTime()
    || a._index - b._index
  );
  const output = [];
  let reconstructed = false;
  const targetId = String(customerId || "");
  const addLine = ({ date, type, reference, description, debit = 0, credit = 0, snapshot }) => {
    if (!date || !snapshot || (!includeAllCustomers && snapshot.clientId !== targetId)) return;
    if (Math.abs(debit) < 0.005 && Math.abs(credit) < 0.005) return;
    output.push({
      date, type, reference: reference || snapshot.orderNumber || String(order._id || ""),
      description, debit: round2(debit), credit: round2(credit),
      invoiceTotal: round2(snapshot.invoiceTotal),
      invoiceOrderDate: validDate(snapshot.orderDate)?.toISOString() || null,
      orderId: order._id, sequence: sequence.value++
    });
  };

  if (!ordered.length) {
    const snapshot = normalizeInvoiceSnapshot({
      invoiceTotal: getInvoiceRevenue(order), clientId: order.clientId,
      orderDate: order.orderDate || order.createdAt, orderNumber: order.orderNumber
    });
    addLine({
      date: snapshot.orderDate, type: "Invoice", reference: snapshot.orderNumber,
      description: "Invoice " + snapshot.orderNumber, debit: snapshot.invoiceTotal, snapshot
    });
    return { events: output, reconstructed: false };
  }

  const first = ordered[0];
  const firstSnapshot = normalizeInvoiceSnapshot(first.eventType === "created" ? first.next : (first.previous || first.next));
  if (first.eventType !== "created") reconstructed = true;
  addLine({
    date: firstSnapshot.orderDate || order.orderDate || order.createdAt,
    type: "Invoice", reference: firstSnapshot.orderNumber,
    description: "Invoice " + firstSnapshot.orderNumber, debit: firstSnapshot.invoiceTotal, snapshot: firstSnapshot
  });

  for (const event of ordered) {
    if (event.eventType === "created") continue;
    const previous = normalizeInvoiceSnapshot(event.previous || {});
    const next = normalizeInvoiceSnapshot(event.next || {});
    const date = event.recordedAt || event.effectiveAt;
    const reference = next.orderNumber || previous.orderNumber || order.orderNumber || "";
    if (previous.clientId === next.clientId) {
      if (previous.clientId !== targetId) continue;
      const delta = round2(next.invoiceTotal - previous.invoiceTotal);
      addLine({
        date, type: "Invoice adjustment", reference,
        description: "Invoice total revised from " + previous.invoiceTotal.toFixed(2) + " to " + next.invoiceTotal.toFixed(2),
        debit: Math.max(0, delta), credit: Math.max(0, -delta), snapshot: next
      });
    } else if (!includeAllCustomers) {
      addLine({
        date, type: "Invoice adjustment", reference,
        description: "Invoice transferred to another customer", credit: previous.invoiceTotal, snapshot: previous
      });
      addLine({
        date, type: "Invoice adjustment", reference,
        description: "Invoice received from another customer", debit: next.invoiceTotal, snapshot: next
      });
    }
  }
  return { events: output, reconstructed };
}

function normalizePaymentSnapshot(payment = {}) {
  return {
    amount: round2(payment.amount), paymentDate: validDate(payment.paymentDate || payment.createdAt),
    method: String(payment.method || ""), amountReference: String(payment.amountReference || "")
  };
}
function getPaymentLedgerEvents(order = {}, sequence = { value: 0 }) {
  const history = Array.isArray(order.paymentHistory) ? order.paymentHistory : [];
  const groups = new Map();
  for (const [index, event] of history.entries()) {
    const paymentId = String(event.paymentId || "");
    if (!paymentId) continue;
    if (!groups.has(paymentId)) groups.set(paymentId, []);
    groups.get(paymentId).push({
      ...event, _index: index, effectiveAt: validDate(event.effectiveAt), recordedAt: validDate(event.recordedAt)
    });
  }
  const output = [];
  const knownIds = new Set(groups.keys());
  let reconstructed = false;
  const addPayment = ({
    date, type, reference, description, debit = 0, credit = 0,
    paymentId, amount, method, invoiceDueBefore, invoiceDueAfter
  }) => {
    if (!date || (Math.abs(debit) < 0.005 && Math.abs(credit) < 0.005)) return;
    output.push({
      date, type, reference: reference || String(paymentId || ""), description,
      debit: round2(debit), credit: round2(credit), amount: round2(amount ?? credit),
      method: String(method || ""),
      invoiceDueBefore: invoiceDueBefore === null || invoiceDueBefore === undefined ? null : round2(invoiceDueBefore),
      invoiceDueAfter: invoiceDueAfter === null || invoiceDueAfter === undefined ? null : round2(invoiceDueAfter),
      orderId: order._id, paymentId, sequence: sequence.value++
    });
  };

  for (const [paymentId, events] of groups) {
    events.sort((a, b) =>
      (a.recordedAt || a.effectiveAt || new Date(0)).getTime()
      - (b.recordedAt || b.effectiveAt || new Date(0)).getTime() || a._index - b._index
    );
    const first = events[0];
    if (first.action !== "added" && first.before) {
      const baseline = normalizePaymentSnapshot(first.before);
      addPayment({
        date: baseline.paymentDate || first.effectiveAt, type: "Payment", reference: baseline.amountReference,
        description: "Payment received" + (baseline.method ? " by " + baseline.method : ""),
        credit: baseline.amount, amount: baseline.amount, method: baseline.method,
        invoiceDueBefore: first.invoiceDueBefore, invoiceDueAfter: first.invoiceDueAfter, paymentId
      });
      reconstructed = true;
    }
    for (const event of events) {
      const date = event.recordedAt || event.effectiveAt;
      if (event.action === "added" && event.after) {
        const after = normalizePaymentSnapshot(event.after);
        addPayment({
          date: after.paymentDate || event.effectiveAt, type: "Payment", reference: after.amountReference,
          description: "Payment received" + (after.method ? " by " + after.method : ""),
          credit: after.amount, amount: after.amount, method: after.method,
          invoiceDueBefore: event.invoiceDueBefore, invoiceDueAfter: event.invoiceDueAfter, paymentId
        });
      } else if (event.action === "edited" && event.before && event.after) {
        const before = normalizePaymentSnapshot(event.before), after = normalizePaymentSnapshot(event.after);
        addPayment({
          date, type: "Payment adjustment", reference: after.amountReference || before.amountReference,
          description: "Payment updated: " + before.amount.toFixed(2) + " to " + after.amount.toFixed(2),
          debit: before.amount, credit: after.amount, paymentId
        });
      } else if (event.action === "deleted" && event.before) {
        const before = normalizePaymentSnapshot(event.before);
        addPayment({
          date, type: "Payment reversal", reference: before.amountReference,
          description: "Deleted payment reversed (" + before.amount.toFixed(2) + ")",
          debit: before.amount, paymentId
        });
      }
    }
  }

  for (const payment of Array.isArray(order.payments) ? order.payments : []) {
    const paymentId = String(payment?._id || "");
    if (paymentId && knownIds.has(paymentId)) continue;
    const snapshot = normalizePaymentSnapshot(payment);
    if (!snapshot.paymentDate || snapshot.amount <= 0) continue;
    addPayment({
      date: snapshot.paymentDate, type: "Payment", reference: snapshot.amountReference,
      description: "Payment received" + (snapshot.method ? " by " + snapshot.method : ""),
      credit: snapshot.amount, amount: snapshot.amount, method: snapshot.method, paymentId
    });
  }
  return { events: output, reconstructed };
}


function getInvoiceHistoryContext(order = {}) {
  const history = Array.isArray(order.financialHistory) ? order.financialHistory : [];
  const ordered = history.map((event, index) => ({
    ...event,
    effectiveAt: validDate(event.effectiveAt),
    recordedAt: validDate(event.recordedAt),
    _index: index
  })).filter(event => event.effectiveAt || event.recordedAt).sort((a, b) =>
    (a.recordedAt || a.effectiveAt).getTime() - (b.recordedAt || b.effectiveAt).getTime()
    || a._index - b._index
  );

  const first = ordered[0];
  const baseline = first
    ? normalizeInvoiceSnapshot(first.eventType === "created" ? first.next : (first.previous || first.next))
    : normalizeInvoiceSnapshot({
      invoiceTotal: getInvoiceRevenue(order),
      clientId: order.clientId,
      orderDate: order.orderDate || order.createdAt,
      orderNumber: order.orderNumber
    });
  const baselineDate = baseline.orderDate || validDate(order.orderDate) || validDate(order.createdAt);
  const reconstructed = Boolean(first && first.eventType !== "created");

  const ownerAt = value => {
    const targetDate = validDate(value);
    if (!targetDate) return "";
    let ownerId = baseline.clientId;
    for (const event of ordered) {
      if (event.eventType === "created") continue;
      const date = event.recordedAt || event.effectiveAt;
      if (!date || date.getTime() > targetDate.getTime()) break;
      const next = normalizeInvoiceSnapshot(event.next || {});
      if (event.next && Object.prototype.hasOwnProperty.call(event.next, "clientId")) {
        ownerId = next.clientId;
      }
    }
    return ownerId;
  };

  return { ordered, baseline, baselineDate, reconstructed, ownerAt };
}

/**
 * Replay one invoice's receivable events against the customer who owned the
 * invoice at that moment. A transfer moves the invoice's net outstanding
 * balance, not its original gross total, so earlier payments and credit notes
 * are not applied to both the former and new customer.
 */
function buildInvoiceReceivableEvents(order = {}, creditNotes = [], sequence = { value: 0 }) {
  const context = getInvoiceHistoryContext(order);
  const { ordered, baseline, baselineDate } = context;
  const entries = [];

  if (baselineDate) {
    entries.push({
      date: baselineDate,
      type: "Invoice",
      kind: "opening",
      reference: baseline.orderNumber || order.orderNumber || "",
      description: "Invoice " + (baseline.orderNumber || order.orderNumber || ""),
      amount: baseline.invoiceTotal,
      sequence: sequence.value++
    });
  }

  for (const event of ordered) {
    if (event.eventType === "created") continue;
    const date = event.recordedAt || event.effectiveAt;
    if (!date) continue;
    entries.push({
      date,
      type: "Invoice adjustment",
      kind: "invoice",
      reference: event.next?.orderNumber || event.previous?.orderNumber || order.orderNumber || "",
      next: normalizeInvoiceSnapshot(event.next || {}),
      hasNextOwner: Boolean(event.next && Object.prototype.hasOwnProperty.call(event.next, "clientId")),
      sequence: sequence.value++
    });
  }

  const paymentLedger = getPaymentLedgerEvents(order, sequence);
  entries.push(...paymentLedger.events.map(event => ({ ...event, kind: "financial" })));

  for (const allocation of Array.isArray(order.customerCreditHistory) ? order.customerCreditHistory : []) {
    const action = String(allocation?.action || "");
    const amount = round2(allocation?.amount);
    const date = validDate(allocation?.recordedAt) || validDate(allocation?.effectiveAt);
    if (!date || amount < 0.005 || !["applied", "reversed"].includes(action)) continue;
    entries.push({
      date,
      type: "Customer credit application",
      kind: "financial",
      reference: String(order.orderNumber || "Invoice"),
      description: action === "applied"
        ? "Customer wallet credit applied to invoice"
        : "Customer wallet credit returned from invoice",
      debit: action === "reversed" ? amount : 0,
      credit: action === "applied" ? amount : 0,
      orderId: order._id,
      customerId: String(allocation.clientId || context.ownerAt(date) || ""),
      customerCreditAction: action,
      sequence: sequence.value++
    });
  }

  const statusHistory = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  let previousStatus = "";
  statusHistory.forEach((entry, index) => {
    const status = String(entry?.status || "").trim();
    const date = validDate(entry?.timestamp);
    if (!status || !date) return;
    const changed = index > 0 && status !== previousStatus;
    const initiallyCancelled = index === 0 && status === "Cancelled";
    previousStatus = status;
    if (!changed && !initiallyCancelled) return;
    entries.push({
      date,
      type: "Invoice status",
      kind: "status",
      status,
      description: status === "Cancelled"
        ? "Invoice cancelled; outstanding balance removed"
        : "Invoice reactivated; outstanding balance restored",
      sequence: sequence.value++
    });
  });

  let reconstructedCreditNotes = 0;
  for (const note of Array.isArray(creditNotes) ? creditNotes : []) {
    const noteEvents = getCreditNoteEvents(note);
    if (noteEvents.some(event => event.reconstructed)) reconstructedCreditNotes += 1;
    const reference = String(note.creditNoteNumber || note._id || "Credit Note");
    for (const event of noteEvents) {
      const adjustmentDelta = round2(event.adjustmentDelta);
      if (Math.abs(adjustmentDelta) < 0.005) continue;
      entries.push({
        date: event.effectiveAt,
        type: "Credit Note",
        kind: "financial",
        reference,
        description: [
          event.eventType === "cancelled" ? "Credit Note cancelled"
            : event.eventType === "edited" ? "Credit Note settlement edited" : "Credit Note issued",
          "Invoice balance " + (adjustmentDelta > 0 ? "reduced" : "increased")
            + " by ₹" + Math.abs(adjustmentDelta).toFixed(2)
        ].join(" · "),
        debit: Math.max(0, round2(-adjustmentDelta)),
        credit: Math.max(0, adjustmentDelta),
        orderId: order._id,
        creditNoteId: note._id,
        status: event.status,
        reconstructed: event.reconstructed,
        sequence: sequence.value++
      });
    }
  }

  const priority = {
    Invoice: 1,
    "Invoice adjustment": 2,
    "Credit Note": 3,
    Payment: 4,
    "Payment adjustment": 5,
    "Payment reversal": 6,
    "Customer credit application": 7,
    "Invoice status": 8
  };
  entries.sort((a, b) =>
    a.date.getTime() - b.date.getTime()
    || (priority[a.type] || 9) - (priority[b.type] || 9)
    || String(a.reference || "").localeCompare(String(b.reference || ""))
    || a.sequence - b.sequence
  );

  const output = [];
  let currentOwner = baseline.clientId;
  let invoiceTotal = baseline.invoiceTotal;
  let balance = 0;
  let cancelledBalance = 0;
  let isCancelled = false;
  const addLine = (ownerId, event, debit, credit, description) => {
    if (!ownerId || (Math.abs(debit) < 0.005 && Math.abs(credit) < 0.005)) return;
    output.push({
      ...event,
      customerId: ownerId,
      debit: round2(debit),
      credit: round2(credit),
      description: description || event.description || "",
      sequence: sequence.value++
    });
  };

  for (const event of entries) {
    if (event.kind === "opening") {
      balance = round2(event.amount);
      addLine(currentOwner, event, balance, 0, event.description);
      continue;
    }

    if (event.kind === "status") {
      if (event.status === "Cancelled" && !isCancelled) {
        cancelledBalance = balance;
        addLine(
          currentOwner,
          event,
          Math.max(0, -balance),
          Math.max(0, balance),
          "Invoice cancelled; outstanding balance removed"
        );
        balance = 0;
        isCancelled = true;
      } else if (event.status !== "Cancelled" && isCancelled) {
        balance = cancelledBalance;
        addLine(
          currentOwner,
          event,
          Math.max(0, balance),
          Math.max(0, -balance),
          "Invoice reactivated; outstanding balance restored"
        );
        cancelledBalance = 0;
        isCancelled = false;
      }
      continue;
    }

    if (event.kind === "invoice") {
      const nextTotal = event.next.invoiceTotal;
      const nextOwner = event.hasNextOwner ? event.next.clientId : currentOwner;
      const delta = round2(nextTotal - invoiceTotal);
      const currentBalance = isCancelled ? cancelledBalance : balance;
      if (nextOwner !== currentOwner) {
        const nextBalance = round2(currentBalance + delta);
        if (!isCancelled) {
          addLine(
            currentOwner,
            event,
            Math.max(0, -currentBalance),
            Math.max(0, currentBalance),
            "Invoice transferred to another customer"
          );
          addLine(
            nextOwner,
            event,
            Math.max(0, nextBalance),
            Math.max(0, -nextBalance),
            "Invoice received from another customer"
          );
        }
        currentOwner = nextOwner;
        if (isCancelled) cancelledBalance = nextBalance;
        else balance = nextBalance;
      } else {
        if (!isCancelled) {
          addLine(
            currentOwner,
            event,
            Math.max(0, delta),
            Math.max(0, -delta),
            "Invoice total revised"
          );
          balance = round2(balance + delta);
        } else {
          cancelledBalance = round2(cancelledBalance + delta);
        }
      }
      invoiceTotal = nextTotal;
      continue;
    }

    const eventDebit = Number(event.debit || 0);
    const eventCredit = Number(event.credit || 0);
    if (isCancelled) {
      // Keep the parked balance accurate without showing receivables while the
      // invoice is void. This matters if an authorised user later reactivates it.
      cancelledBalance = round2(cancelledBalance + eventDebit - eventCredit);
    } else {
      addLine(currentOwner, event, eventDebit, eventCredit, event.description);
      balance = round2(balance + eventDebit - eventCredit);
    }
  }

  return {
    events: output,
    reconstructedInvoice: context.reconstructed,
    reconstructedPayment: paymentLedger.reconstructed,
    reconstructedCreditNotes,
    ownerAt: context.ownerAt
  };
}


/**
 * Build the dated financial history for one invoice. This deliberately reuses
 * the statement event reconstruction so payments and Credit Note settlements
 * have the same accounting treatment in both views.
 */
function buildInvoiceLedger({ order = {}, creditNotes = [] } = {}) {
  const sequence = { value: 0 };
  const invoiceLedger = getInvoiceLedgerEvents(
    order,
    order.clientId,
    sequence,
    { includeAllCustomers: true }
  );
  const paymentLedger = getPaymentLedgerEvents(order, sequence);
  const events = [...invoiceLedger.events, ...paymentLedger.events];
  for (const allocation of Array.isArray(order.customerCreditHistory) ? order.customerCreditHistory : []) {
    const action = String(allocation?.action || "");
    const amount = round2(allocation?.amount);
    const date = validDate(allocation?.recordedAt) || validDate(allocation?.effectiveAt);
    if (!date || amount < 0.005 || !["applied", "reversed"].includes(action)) continue;
    events.push({
      date,
      type: "Customer credit application",
      reference: String(order.orderNumber || "Invoice"),
      description: action === "applied"
        ? "Customer wallet credit applied to invoice"
        : "Customer wallet credit returned from invoice",
      debit: action === "reversed" ? amount : 0,
      credit: action === "applied" ? amount : 0,
      orderId: order._id,
      customerCreditAction: action,
      sequence: sequence.value++
    });
  }
  let reconstructedCreditNotes = 0;

  for (const note of Array.isArray(creditNotes) ? creditNotes : []) {
    const noteEvents = getCreditNoteEvents(note);
    if (noteEvents.some(event => event.reconstructed)) reconstructedCreditNotes += 1;
    const reference = String(note.creditNoteNumber || note._id || "Credit Note");

    for (const event of noteEvents) {
      const adjustmentDelta = round2(event.adjustmentDelta);
      const customerCreditDelta = round2(event.customerCreditDelta);
      const refundDelta = round2(event.refundDelta);
      if (
        Math.abs(adjustmentDelta) < 0.005
        && Math.abs(customerCreditDelta) < 0.005
        && Math.abs(refundDelta) < 0.005
        && event.eventType !== "cancelled"
      ) continue;

      const details = [];
      if (Math.abs(adjustmentDelta) >= 0.005) {
        details.push(
          adjustmentDelta > 0
            ? "Invoice balance reduced by ₹" + Math.abs(adjustmentDelta).toFixed(2)
            : "Invoice balance increased by ₹" + Math.abs(adjustmentDelta).toFixed(2)
        );
      }
      if (Math.abs(refundDelta) >= 0.005) {
        details.push(
          refundDelta > 0
            ? "Refund recorded ₹" + Math.abs(refundDelta).toFixed(2)
            : "Refund reversed ₹" + Math.abs(refundDelta).toFixed(2)
        );
      }
      if (Math.abs(customerCreditDelta) >= 0.005) {
        details.push(
          customerCreditDelta > 0
            ? "Customer credit added ₹" + Math.abs(customerCreditDelta).toFixed(2)
            : "Customer credit reversed ₹" + Math.abs(customerCreditDelta).toFixed(2)
        );
      }

      const action = event.eventType === "cancelled"
        ? "Credit Note cancelled"
        : event.eventType === "edited"
          ? "Credit Note settlement changed"
          : "Credit Note issued";
      events.push({
        date: event.effectiveAt,
        type: "Credit Note",
        reference,
        description: [action, ...details].join(" · ") || action,
        debit: Math.max(0, round2(-adjustmentDelta)),
        credit: Math.max(0, adjustmentDelta),
        orderId: order._id,
        creditNoteId: note._id,
        status: event.status || note.status || "",
        reconstructed: Boolean(event.reconstructed),
        sequence: sequence.value++
      });
    }
  }

  sortTransactions(events);
  const transactions = calculateRunningBalance(events, 0, "debit", "credit")
    .map(row => ({ ...row, date: row.date.toISOString() }));
  const ledgerBalance = transactions.length
    ? round2(transactions[transactions.length - 1].balanceAfter)
    : 0;
  const invoiceHistory = Array.isArray(order.financialHistory) ? order.financialHistory : [];
  const paymentHistory = Array.isArray(order.paymentHistory) ? order.paymentHistory : [];
  const auditedPaymentIds = new Set(paymentHistory.map(event => String(event.paymentId || "")));
  const unauditedActivePayments = (Array.isArray(order.payments) ? order.payments : [])
    .filter(payment => payment?._id && !auditedPaymentIds.has(String(payment._id))).length;
  const notesWithoutSettlementHistory = (Array.isArray(creditNotes) ? creditNotes : [])
    .filter(note => note.status !== "Draft" && (!Array.isArray(note.settlementHistory) || note.settlementHistory.length === 0))
    .length;
  const warnings = [];

  if (!invoiceHistory.length) {
    warnings.push(
      "This invoice has no detailed total-change history. Its saved total is shown as the starting amount; earlier edits cannot be reconstructed."
    );
  } else if (invoiceLedger.reconstructed) {
    warnings.push(
      "The invoice's earliest saved total-change record is an edit, not its creation. The saved pre-edit amount is used as the starting point."
    );
  }
  if (paymentLedger.reconstructed) {
    warnings.push(
      "Some payment history starts with an edit or removal. The earliest saved payment value is used to reconstruct the opening balance."
    );
  }
  if (unauditedActivePayments > 0) {
    warnings.push(
      unauditedActivePayments + " existing payment(s) have no detailed change history. Their current saved amounts are shown; earlier edits may not be available."
    );
  }
  if (notesWithoutSettlementHistory > 0) {
    warnings.push(
      notesWithoutSettlementHistory + " older Credit Note(s) have no detailed settlement history. Their saved settlement values are shown; earlier edits may not be available."
    );
  } else if (reconstructedCreditNotes > 0) {
    warnings.push(
      reconstructedCreditNotes + " Credit Note(s) contain reconstructed settlement events. Review their original records before relying on older changes."
    );
  }

  const invoiceTotal = round2(getInvoiceRevenue(order));
  const paidAmount = round2(order.paidAmount);
  const creditAppliedAmount = round2(order.creditAppliedAmount);
  const customerCreditAppliedAmount = round2(order.customerCreditAppliedAmount);
  const savedDueAmount = round2(order.dueAmount);
  const balanceDifference = round2(ledgerBalance - savedDueAmount);
  const reconcilesWithSavedDue = Math.abs(balanceDifference) < 0.01;

  if (!reconcilesWithSavedDue) {
    warnings.push(
      "The history balance differs from the invoice's saved outstanding amount by ₹"
        + Math.abs(balanceDifference).toFixed(2)
        + ". Review older invoice, payment or Credit Note records."
    );
  }

  return {
    summary: {
      invoiceTotal,
      paidAmount,
      creditAppliedAmount,
      customerCreditAppliedAmount,
      savedDueAmount,
      ledgerBalance,
      balanceDifference,
      reconcilesWithSavedDue
    },
    transactions,
    warnings,
    limitations: [
      "Payments, Credit Note adjustments and customer wallet allocations change this invoice balance. Refunds and credit added to the customer's account remain separate unless explicitly applied to an invoice.",
      "Changes made before detailed audit history was introduced cannot be recovered unless an earlier saved value was preserved."
    ]
  };
}

/**
 * Builds separate invoice-receivables and available-customer-credit ledgers.
 * Payment edits and deletions are posted when recorded, rather than silently
 * rewriting an earlier statement.
 */
function buildCustomerStatement({ client = {}, orders = [], creditNotes = [], fromDate, toDate, now = new Date() } = {}) {
  const from = validDate(fromDate) || validDate(client.createdAt) || new Date(0);
  const to = validDate(toDate) || validDate(now) || new Date();
  const nowDate = validDate(now) || new Date();
  if (from.getTime() > to.getTime()) throw new RangeError("Statement start date must be on or before the end date.");

  const sequence = { value: 0 }, receivableEvents = [], walletEvents = [], refundEvents = [], warnings = [];
  let excludedCancelledInvoices = 0, reconstructedCreditNotes = 0;
  let reconstructedInvoiceHistory = 0, reconstructedPaymentHistory = 0;
  const currentCustomerId = String(client._id || "");
  const invoiceOwnershipByOrderId = new Map();
  const creditNotesByOrderId = new Map();
  const creditNoteEventsById = new Map();

  for (const note of Array.isArray(creditNotes) ? creditNotes : []) {
    const noteId = String(note._id || note.creditNoteNumber || "");
    const noteEvents = getCreditNoteEvents(note);
    creditNoteEventsById.set(noteId, noteEvents);
    if (noteEvents.some(event => event.reconstructed)) reconstructedCreditNotes += 1;
    const originalOrderId = String(note.originalOrderId || "");
    if (originalOrderId) {
      if (!creditNotesByOrderId.has(originalOrderId)) creditNotesByOrderId.set(originalOrderId, []);
      creditNotesByOrderId.get(originalOrderId).push(note);
    }
  }

  for (const order of Array.isArray(orders) ? orders : []) {
    const orderId = String(order._id);
    const ownership = getInvoiceHistoryContext(order);
    invoiceOwnershipByOrderId.set(orderId, ownership);
    const hasDatedCancellation = Array.isArray(order.statusHistory)
      && order.statusHistory.some((entry, index) => {
        if (entry?.status !== "Cancelled" || !validDate(entry?.timestamp) || index === 0) return false;
        return order.statusHistory.slice(0,index).some(previous=>
          previous?.status && previous.status !== "Cancelled"
        );
      });
    if (order.status === "Cancelled" && !hasDatedCancellation) {
      // Legacy cancelled invoices without a reliable transition timestamp
      // stay excluded so an unknown cancellation date is never invented.
      excludedCancelledInvoices += 1;
      continue;
    }

    const invoiceLedger = buildInvoiceReceivableEvents(
      order,
      creditNotesByOrderId.get(orderId) || [],
      sequence
    );
    receivableEvents.push(...invoiceLedger.events.filter(
      event => String(event.customerId || "") === currentCustomerId
    ));
    for (const allocation of Array.isArray(order.customerCreditHistory) ? order.customerCreditHistory : []) {
      const action = String(allocation?.action || "");
      const amount = round2(allocation?.amount);
      const date = validDate(allocation?.recordedAt) || validDate(allocation?.effectiveAt);
      const walletOwner = String(allocation?.clientId || ownership.ownerAt(date) || "");
      if (!date || amount < 0.005 || walletOwner !== currentCustomerId || !["applied", "reversed"].includes(action)) continue;
      walletEvents.push({
        date,
        type: "Customer credit applied to invoice",
        reference: String(order.orderNumber || "Invoice"),
        description: action === "applied"
          ? "Customer wallet credit applied to invoice " + String(order.orderNumber || "")
          : "Customer wallet credit returned from invoice " + String(order.orderNumber || ""),
        debit: action === "applied" ? amount : 0,
        credit: action === "reversed" ? amount : 0,
        orderId: order._id,
        sequence: sequence.value++
      });
    }
    if (invoiceLedger.reconstructedInvoice) reconstructedInvoiceHistory += 1;
    if (invoiceLedger.reconstructedPayment) reconstructedPaymentHistory += 1;
  }

  // Invoice adjustments belong to the customer who owned the invoice when
  // the Credit Note event was recorded. Wallet credit remains on the
  // explicitly selected customer account, independently of invoice ownership.
  for (const note of Array.isArray(creditNotes) ? creditNotes : []) {
    const noteId = String(note._id || note.creditNoteNumber || "");
    const noteEvents = creditNoteEventsById.get(noteId) || [];
    const noteNumber = String(note.creditNoteNumber || note._id || "Credit Note");
    const originalOrderId = String(note.originalOrderId || "");
    const ownership = invoiceOwnershipByOrderId.get(originalOrderId);

    for (const event of noteEvents) {
      const accountOwner = note.clientId
        ? String(note.clientId)
        : ownership?.ownerAt(event.effectiveAt) || "";
      if (accountOwner !== currentCustomerId) continue;

      if (Math.abs(event.customerCreditDelta) >= 0.005) {
        walletEvents.push({
          date: event.effectiveAt,
          type: "Credit Note credit",
          reference: noteNumber,
          description: event.eventType === "cancelled" ? "Customer credit reversed from cancelled Credit Note"
            : event.eventType === "edited" ? "Customer credit changed by Credit Note edit"
              : "Customer credit added from Credit Note",
          debit: Math.max(0, round2(-event.customerCreditDelta)),
          credit: Math.max(0, round2(event.customerCreditDelta)),
          creditNoteId: note._id,
          reconstructed: event.reconstructed,
          sequence: sequence.value++
        });
      }

      if (Math.abs(event.refundDelta) >= 0.005 || event.refundMethodChanged) {
        refundEvents.push({
          date: event.effectiveAt,
          type: "Credit Note refund",
          reference: noteNumber,
          description: event.eventType === "cancelled" ? "Credit Note refund reversed on cancellation"
            : event.refundMethodChanged && Math.abs(event.refundDelta) < 0.005
              ? "Credit Note refund method changed"
              : event.eventType === "edited"
                ? (event.refundDelta > 0 ? "Credit Note refund increased by edit" : "Credit Note refund reduced by edit")
                : "Credit Note refund recorded",
          debit: Math.max(0, round2(-event.refundDelta)),
          credit: Math.max(0, round2(event.refundDelta)),
          creditNoteId: note._id,
          refundMethod: event.refundMethod || null,
          reconstructed: event.reconstructed,
          sequence: sequence.value++
        });
      }
    }
  }

  for (const adjustment of Array.isArray(client.creditBalanceHistory) ? client.creditBalanceHistory : []) {
    const date = eventDate(adjustment.effectiveAt, adjustment.createdAt);
    const amount = round2(adjustment.amount);
    if (!date || Math.abs(amount) < 0.005) continue;
    walletEvents.push({
      date, type: "Manual credit adjustment", reference: "Manual adjustment",
      description: String(adjustment.reason || "Manual customer-credit adjustment"),
      debit: Math.max(0, round2(-amount)), credit: Math.max(0, amount), sequence: sequence.value++
    });
  }

  sortTransactions(receivableEvents); sortTransactions(walletEvents); sortTransactions(refundEvents);
  const inPeriod = rows => rows.filter(row => row.date.getTime() >= from.getTime() && row.date.getTime() <= to.getTime());
  const beforePeriod = rows => rows.filter(row => row.date.getTime() < from.getTime())
    .reduce((sum, row) => sum + Number(row.debit || 0) - Number(row.credit || 0), 0);
  const receivableOpening = round2(beforePeriod(receivableEvents));
  const walletKnownDeltas = walletEvents.reduce((sum, row) => sum + Number(row.credit || 0) - Number(row.debit || 0), 0);
  const storedCreditBalance = Math.max(0, round2(client.creditBalance));
  const walletBaseBalance = round2(storedCreditBalance - walletKnownDeltas);
  const walletOpening = round2(walletBaseBalance + walletEvents.filter(row => row.date.getTime() < from.getTime())
    .reduce((sum, row) => sum + Number(row.credit || 0) - Number(row.debit || 0), 0));
  const refundOpening = round2(refundEvents.filter(row => row.date.getTime() < from.getTime())
    .reduce((sum, row) => sum + Number(row.credit || 0) - Number(row.debit || 0), 0));

  const periodReceivableEvents = inPeriod(receivableEvents), periodWalletEvents = inPeriod(walletEvents);
  const periodRefundEvents = inPeriod(refundEvents);
  const receivableRows = calculateRunningBalance(periodReceivableEvents, receivableOpening, "debit", "credit")
    .map(row => ({ ...row, date: row.date.toISOString() }));
  const walletRows = calculateRunningBalance(periodWalletEvents, walletOpening, "credit", "debit")
    .map(row => ({ ...row, date: row.date.toISOString() }));
  const refundRows = calculateRunningBalance(periodRefundEvents, refundOpening, "credit", "debit")
    .map(row => ({ ...row, date: row.date.toISOString() }));
  const receivableDebits = round2(periodReceivableEvents.reduce((sum, row) => sum + Number(row.debit || 0), 0));
  const receivableCredits = round2(periodReceivableEvents.reduce((sum, row) => sum + Number(row.credit || 0), 0));
  const walletDebits = round2(periodWalletEvents.reduce((sum, row) => sum + Number(row.debit || 0), 0));
  const walletCredits = round2(periodWalletEvents.reduce((sum, row) => sum + Number(row.credit || 0), 0));
  const refundDebits = round2(periodRefundEvents.reduce((sum, row) => sum + Number(row.debit || 0), 0));
  const refundCredits = round2(periodRefundEvents.reduce((sum, row) => sum + Number(row.credit || 0), 0));
  const receivableClosing = round2(receivableOpening + receivableDebits - receivableCredits);
  const walletClosing = round2(walletOpening + walletCredits - walletDebits);
  const refundClosing = round2(refundOpening + refundCredits - refundDebits);
  const currentNetRecordedRefunds = round2(refundEvents.filter(row => row.date.getTime() <= nowDate.getTime())
    .reduce((sum, row) => sum + Number(row.credit || 0) - Number(row.debit || 0), 0));
  const currentOutstanding = round2(receivableEvents.filter(row => row.date.getTime() <= nowDate.getTime())
    .reduce((sum, row) => sum + Number(row.debit || 0) - Number(row.credit || 0), 0));
  const storedOutstanding = round2(client.outstanding_balance);
  const balanceDifference = round2(currentOutstanding - storedOutstanding);

  if (reconstructedCreditNotes > 0) warnings.push(
    reconstructedCreditNotes + " older Credit Note(s) have incomplete settlement history. Their earlier edits are estimated from the saved records."
  );
  if (reconstructedInvoiceHistory > 0) warnings.push(
    reconstructedInvoiceHistory + " invoice(s) started audit history after an earlier edit. The saved pre-edit total is used as the reconstructed starting point."
  );
  if (reconstructedPaymentHistory > 0) warnings.push(
    reconstructedPaymentHistory + " payment history item(s) were first audited during an edit or deletion. Their earlier saved values are used as the reconstructed starting point."
  );
  const trackedManualAdjustments = round2((client.creditBalanceHistory || []).reduce((sum, row) => sum + Number(row.amount || 0), 0));
  const legacyManualAdjustment = round2(Number(client.creditBalanceAdjustment || 0) - trackedManualAdjustments);
  if (Math.abs(legacyManualAdjustment) >= 0.005) warnings.push(
    "Some manual customer-credit adjustments pre-date detailed history. The undated amount is included in the opening customer-credit balance."
  );
  if (excludedCancelledInvoices > 0) warnings.push(
    excludedCancelledInvoices + " legacy cancelled invoice(s) have no reliable cancellation timestamp and are excluded from dated receivables history."
  );
  if (Math.abs(balanceDifference) >= 0.01) warnings.push(
    "The reconstructed receivables balance differs from the saved customer outstanding total by "
      + balanceDifference.toFixed(2) + ". Review legacy invoice edits, payment changes, or unrecorded adjustments."
  );

  return {
    period: { from: from.toISOString(), to: to.toISOString(), timezone: "Asia/Kolkata" },
    receivables: {
      openingBalance: receivableOpening, totalDebits: receivableDebits, totalCredits: receivableCredits,
      closingBalance: receivableClosing, currentOutstanding, storedOutstanding,
      reconcilesWithCustomerSummary: Math.abs(balanceDifference) < 0.01,
      transactions: receivableRows
    },
    customerCredit: {
      openingBalance: walletOpening, additions: walletCredits, deductions: walletDebits,
      closingBalance: walletClosing, currentBalance: storedCreditBalance,
      legacyOpeningComponent: walletBaseBalance, transactions: walletRows
    },
    refunds: {
      openingBalance: refundOpening,
      recorded: refundCredits,
      reversals: refundDebits,
      closingBalance: refundClosing,
      currentNetRecorded: currentNetRecordedRefunds,
      transactions: refundRows
    },
    totals: {
      invoiceDebits: round2(periodReceivableEvents.filter(row => row.type === "Invoice").reduce((sum, row) => sum + row.debit, 0)),
      invoiceAdjustmentDebits: round2(periodReceivableEvents.filter(row => row.type === "Invoice adjustment").reduce((sum, row) => sum + row.debit, 0)),
      invoiceAdjustmentCredits: round2(periodReceivableEvents.filter(row => row.type === "Invoice adjustment").reduce((sum, row) => sum + row.credit, 0)),
      paymentCredits: round2(periodReceivableEvents.filter(row => row.type === "Payment").reduce((sum, row) => sum + row.credit, 0)),
      paymentAdjustmentDebits: round2(periodReceivableEvents.filter(row => row.type === "Payment adjustment").reduce((sum, row) => sum + row.debit, 0)),
      paymentAdjustmentCredits: round2(periodReceivableEvents.filter(row => row.type === "Payment adjustment").reduce((sum, row) => sum + row.credit, 0)),
      paymentReversalDebits: round2(periodReceivableEvents.filter(row => row.type === "Payment reversal").reduce((sum, row) => sum + row.debit, 0)),
      creditNoteCredits: round2(periodReceivableEvents.filter(row => row.type === "Credit Note").reduce((sum, row) => sum + row.credit, 0)),
      creditNoteReversals: round2(periodReceivableEvents.filter(row => row.type === "Credit Note").reduce((sum, row) => sum + row.debit, 0)),
      creditNoteRefunds: refundCredits,
      creditNoteRefundReversals: refundDebits,
      customerCreditApplications: round2(periodWalletEvents.filter(row=>row.type==="Customer credit applied to invoice").reduce((sum,row)=>sum+Number(row.debit||0),0)),
      customerCreditApplicationReversals: round2(periodWalletEvents.filter(row=>row.type==="Customer credit applied to invoice").reduce((sum,row)=>sum+Number(row.credit||0),0))
    },
    warnings,
    limitations: [
      "The first captured invoice edit records the saved pre-edit total as the starting point. Invoice edits made before audit history began cannot be reconstructed exactly.",
      "Payment additions, edits and deletions are now preserved. Changes made before this history was introduced cannot be reconstructed unless a later edit or deletion preserved the earlier saved value.",
      "Credit Note refunds have a separate dated history. Wallet credit applied to invoices is recorded as a matching invoice credit and customer-wallet deduction; it remains separate from Credit Note adjustments."
    ],
    excludedCancelledInvoices
  };
}
module.exports = {
  buildCustomerStatement, buildInvoiceLedger, getCreditNoteEvents, getInvoiceLedgerEvents, getPaymentLedgerEvents
};
