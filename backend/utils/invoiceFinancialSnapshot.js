function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function buildInvoiceFinancialSnapshot(order = {}, invoiceTotal) {
  const total = invoiceTotal === undefined
    ? (order.roundOffFinalRevenue ?? order.totalAmount ?? order.finalRevenue ?? 0)
    : invoiceTotal;
  return {
    invoiceTotal: Math.max(0, round2(total)),
    clientId: order.clientId?._id || order.clientId || null,
    orderDate: order.orderDate ? new Date(order.orderDate) : null,
    orderNumber: String(order.orderNumber || ""),
    taxPercentage: round2(order.taxPercentage),
    discountRate: round2(order.discountRate),
    shippingCharges: round2(order.shippingCharges),
    otherCharges: round2(order.otherCharges)
  };
}

module.exports = { buildInvoiceFinancialSnapshot };
