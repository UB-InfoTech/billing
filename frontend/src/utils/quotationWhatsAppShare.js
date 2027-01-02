function safePublicUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (!["https:", "http:"].includes(url.protocol)) return "";
    if (url.username || url.password) return "";
    return url.href;
  } catch {
    return "";
  }
}

function getInternationalWhatsAppNumber(value) {
  const phone = String(value || "").trim();
  const explicitInternational = phone.startsWith("+") || phone.startsWith("00");
  if (!explicitInternational) return "";

  let digits = phone.replace(/\D/g, "");
  if (phone.startsWith("00")) digits = digits.slice(2);
  if (!/^\d{8,15}$/.test(digits)) return "";
  return digits;
}

function formatQuotationAmount(value, currencyCode) {
  const amount = Number(value ?? 0);
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const currency = /^[A-Z]{3}$/.test(String(currencyCode || "").toUpperCase())
    ? String(currencyCode).toUpperCase()
    : "INR";

  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(safeAmount);
  } catch {
    return safeAmount.toFixed(2) + " " + currency;
  }
}

function buildQuotationWhatsAppShareUrl({ quotation, publicUrl } = {}) {
  const safeUrl = safePublicUrl(publicUrl);
  if (!safeUrl || !quotation) return "";

  const quoteNumber = String(quotation.quoteNumber || "").trim();
  if (!quoteNumber) return "";

  const customerName = String(quotation.customerSnapshot?.displayName || "Customer").trim();
  const businessName = String(quotation.businessSnapshot?.companyName || "Our business").trim();
  const total = formatQuotationAmount(quotation.grandTotal, quotation.currency);
  const message = [
    "Hello " + (customerName || "Customer") + ",",
    businessName + " has shared quotation " + quoteNumber + ".",
    "Quotation value: " + total,
    "Review the quotation and submit your response securely here:",
    safeUrl
  ].join("\n");
  const phone = getInternationalWhatsAppNumber(quotation.customerSnapshot?.phone);
  const recipientPath = phone ? "/" + phone : "";
  return "https://wa.me" + recipientPath + "?text=" + encodeURIComponent(message);
}

export {
  buildQuotationWhatsAppShareUrl,
  getInternationalWhatsAppNumber
};
