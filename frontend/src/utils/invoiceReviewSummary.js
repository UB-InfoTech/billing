const roundMoney = value => {
  const amount = Number(value ?? 0);
  if (!Number.isFinite(amount)) return 0;
  return Math.max(0, Math.round((amount + Number.EPSILON) * 100) / 100);
};

const optionalMoney = (record, key) => {
  const value = record?.[key];
  if (value === null || value === undefined || String(value).trim() === "") return null;
  return roundMoney(value);
};

const dateTimestamp = value => {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
};

export function buildInvoiceReviewSummary({
  customer = null,
  payments = [],
  paidAmount = 0,
  creditAppliedAmount = 0,
  customerCreditAppliedAmount = 0,
  dueAmount = 0
} = {}) {
  const paymentEntries = (Array.isArray(payments) ? payments : [])
    .map((payment, index) => {
      const amount = Number(payment?.amount);
      if (!Number.isFinite(amount) || amount <= 0) return null;

      const paymentDate = payment?.paymentDate ?? payment?.createdAt ?? null;
      return {
        id: String(payment?._id ?? payment?.id ?? "payment-" + index),
        method: String(payment?.method || "Payment"),
        date: paymentDate,
        reference: String(payment?.amountReference || "").trim(),
        amount: roundMoney(amount),
        originalIndex: index,
        timestamp: dateTimestamp(paymentDate)
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.timestamp !== null && b.timestamp !== null && a.timestamp !== b.timestamp) {
        return b.timestamp - a.timestamp;
      }
      if (a.timestamp !== null && b.timestamp === null) return -1;
      if (a.timestamp === null && b.timestamp !== null) return 1;
      return b.originalIndex - a.originalIndex;
    })
    .map(payment=>{
      const visiblePayment={...payment};
      delete visiblePayment.originalIndex;
      delete visiblePayment.timestamp;
      return visiblePayment;
    });

  const paymentEntryTotal = roundMoney(
    paymentEntries.reduce((total, payment) => total + payment.amount, 0)
  );
  const normalizedPaidAmount = roundMoney(paidAmount);

  return {
    paymentEntries,
    paymentEntryCount: paymentEntries.length,
    paymentEntryTotal,
    paidAmount: normalizedPaidAmount,
    paymentAmountsMatch: paymentEntries.length
      ? Math.abs(paymentEntryTotal - normalizedPaidAmount) <= 0.01
      : null,
    creditAppliedAmount: roundMoney(creditAppliedAmount),
    customerCreditAppliedAmount: roundMoney(customerCreditAppliedAmount),
    dueAmount: roundMoney(dueAmount),
    customerCreditBalance: optionalMoney(customer, "creditBalance"),
    customerOutstandingBalance: optionalMoney(customer, "outstanding_balance")
  };
}
