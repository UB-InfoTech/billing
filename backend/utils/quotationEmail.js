const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

function amount(value) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function money(value) {
  return currency.format(amount(value));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function safeHeader(value, maxLength = 180) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function dateText(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata"
  }).format(date);
}

function safePublicQuotationUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (!["https:", "http:"].includes(url.protocol)) return "";
    if (url.username || url.password) return "";
    return url.href;
  } catch {
    return "";
  }
}

function buildQuotationEmail(quote, message = "", publicUrl = "", options = {}) {
  const business = quote.businessSnapshot || {};
  const customer = quote.customerSnapshot || {};
  const items = Array.isArray(quote.items) ? quote.items : [];
  const businessName = safeHeader(business.companyName || "Your supplier", 180);
  const customerName = safeHeader(customer.displayName || "Customer", 180);
  const quoteNumber = safeHeader(quote.quoteNumber || "Quotation", 60);
  const isReminder = options?.reminder === true;
  const subject = safeHeader((isReminder ? "Reminder: " : "") + "Quotation " + quoteNumber + " from " + businessName, 240);
  const customerMessage = String(message ?? "").trim().slice(0, 2000);
  const pdfAttached = options?.pdfAttached === true;
  const introduction = isReminder
    ? "This is a friendly reminder to review the quotation and let us know if you have any questions or need more time."
    : "Please find the quotation details below. Contact us if you would like any changes or clarification.";
  const safePortalUrl = safePublicQuotationUrl(publicUrl);
  const currencyCode = String(quote.currency || "INR").toUpperCase();

  const itemRowsHtml = items.map((item, index) => {
    const description = [item.name, item.description].filter(Boolean).join(" — ");
    return `<tr>
      <td style="padding:11px 10px;border-bottom:1px solid #e8edf3;color:#26364a;font-size:13px">${index + 1}. ${escapeHtml(description)}</td>
      <td style="padding:11px 10px;border-bottom:1px solid #e8edf3;text-align:right;white-space:nowrap;color:#526174;font-size:13px">${escapeHtml(amount(item.quantity))} ${escapeHtml(item.qtyUnit || "")}</td>
      <td style="padding:11px 10px;border-bottom:1px solid #e8edf3;text-align:right;white-space:nowrap;color:#26364a;font-size:13px">${escapeHtml(money(item.unitPrice))}</td>
      <td style="padding:11px 10px;border-bottom:1px solid #e8edf3;text-align:right;white-space:nowrap;color:#26364a;font-size:13px;font-weight:600">${escapeHtml(money(item.amount))}</td>
    </tr>`;
  }).join("");

  const taxRows = quote.isInterStateSupply
    ? [[`IGST (${amount(quote.taxPercentage)}%)`, money(quote.igstAmount)]]
    : [
      [`CGST (${amount(quote.taxPercentage) / 2}%)`, money(quote.cgstAmount)],
      [`SGST (${amount(quote.taxPercentage) / 2}%)`, money(quote.sgstAmount)]
    ];
  const totalRows = [
    ["Subtotal", money(quote.subTotal)],
    ["Discount", "− " + money(quote.discountAmount)],
    ["Taxable value", money(quote.taxableValue)],
    ...taxRows,
    ...(amount(quote.shippingCharges) > 0 ? [["Shipping charges", money(quote.shippingCharges)]] : []),
    ...(amount(quote.otherCharges) > 0 ? [["Other charges", money(quote.otherCharges)]] : []),
    ...(amount(quote.roundOff) !== 0 ? [["Round-off", money(quote.roundOff)]] : [])
  ];

  const totalsHtml = totalRows.map(([label, value]) => `<tr>
    <td style="padding:6px 0;color:#68778a;font-size:13px">${escapeHtml(label)}</td>
    <td style="padding:6px 0;text-align:right;color:#394b60;font-size:13px;font-weight:600">${escapeHtml(value)}</td>
  </tr>`).join("");

  const bankDetails = [
    ["Bank", business.bankName],
    ["Account no.", business.accountNo],
    ["Branch", business.branchName],
    ["IFSC", business.ifsc]
  ].filter(([, value]) => String(value || "").trim());
  const bankDetailsHtml = bankDetails.length
    ? `<div style="margin-top:22px;padding:15px 16px;border:1px solid #e8edf3;border-radius:9px;background:#f9fbfd">
      <div style="margin-bottom:8px;color:#273a50;font-size:12px;font-weight:700">Bank details</div>
      <table role="presentation" style="width:100%;border-collapse:collapse"><tbody>${bankDetails.map(([label,value]) => `<tr>
        <td style="padding:4px 12px 4px 0;color:#77869a;font-size:11px">${escapeHtml(label)}</td>
        <td style="padding:4px 0;color:#2b4058;font-size:11px;font-weight:650;overflow-wrap:anywhere">${escapeHtml(value)}</td>
      </tr>`).join("")}</tbody></table>
    </div>`
    : "";

  const bankDetailsText = bankDetails.map(([label,value]) => label + ": " + String(value).trim());

  const termsHtml = Array.isArray(quote.termsAndConditions) && quote.termsAndConditions.length
    ? `<div style="margin-top:24px;padding-top:18px;border-top:1px solid #e8edf3">
      <div style="font-size:13px;font-weight:700;color:#273a50;margin-bottom:8px">Terms and conditions</div>
      <ol style="margin:0;padding-left:20px;color:#68778a;font-size:12px;line-height:1.7">${quote.termsAndConditions.map(term => `<li>${escapeHtml(term)}</li>`).join("")}</ol>
    </div>`
    : "";

  const customerMessageHtml = customerMessage
    ? `<div style="margin:20px 0;padding:14px 16px;border-left:3px solid #b9cde2;background:#f6f9fc;color:#465a70;font-size:13px;line-height:1.7;white-space:pre-wrap">${escapeHtml(customerMessage)}</div>`
    : "";
  const customerPortalHtml = safePortalUrl
    ? `<div style="margin:22px 0;text-align:center">
      <a href="${escapeHtml(safePortalUrl)}" style="display:inline-block;padding:13px 24px;border-radius:8px;background:#1d5b91;color:#ffffff;text-decoration:none;font-size:13px;font-weight:700">Review and respond to quotation</a>
      <div style="margin-top:8px;color:#8794a5;font-size:10px">Use this secure link to review the quotation and record your response.</div>
    </div>`
    : "";
  const pdfAttachmentNoticeHtml = pdfAttached
    ? `<div style="margin:16px 0;padding:11px 14px;border:1px solid #dce8f2;border-radius:8px;background:#f5f9fc;color:#425c74;font-size:12px;line-height:1.6">A PDF copy of the saved quotation design is attached for your records.</div>`
    : "";
  const pdfAttachmentNoticeText = pdfAttached
    ? "A PDF copy of the saved quotation design is attached for your records."
    : "";

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 10px;background:#f3f6fa;font-family:Arial,Helvetica,sans-serif;color:#27384d">
  <div style="max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #e5ebf2;border-radius:14px;overflow:hidden">
    <div style="padding:26px 28px;background:#173b62;color:#ffffff">
      <div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;opacity:.8">${isReminder ? "Quotation reminder" : "Quotation"}</div>
      <div style="margin-top:8px;font-size:25px;font-weight:700">${escapeHtml(business.companyName || "Your supplier")}</div>
      ${business.address ? `<div style="margin-top:7px;font-size:12px;line-height:1.6;color:#e1eaf3">${escapeHtml(business.address)}</div>` : ""}
      ${business.gstin ? `<div style="margin-top:4px;font-size:11px;color:#e1eaf3">GSTIN: ${escapeHtml(business.gstin)}</div>` : ""}
    </div>
    <div style="padding:28px">
      <p style="margin:0 0 12px;color:#64758a;font-size:13px">Dear ${escapeHtml(customer.displayName || "Customer")},</p>
      <h1 style="margin:0 0 9px;color:#203a56;font-size:21px;line-height:1.35">${escapeHtml(quote.subject || "Your quotation is ready")}</h1>
      <p style="margin:0;color:#6d7c90;font-size:13px;line-height:1.7">${escapeHtml(introduction)}</p>
      ${customerMessageHtml}
      ${pdfAttachmentNoticeHtml}
      ${customerPortalHtml}
      <div style="display:flex;flex-wrap:wrap;gap:10px;margin:21px 0">
        <div style="flex:1;min-width:150px;padding:12px 14px;border:1px solid #e7edf4;border-radius:9px">
          <div style="font-size:10px;color:#8290a2;text-transform:uppercase;letter-spacing:.6px">Quotation number</div>
          <div style="margin-top:5px;font-size:14px;font-weight:700;color:#284563">${escapeHtml(quote.quoteNumber)}</div>
        </div>
        <div style="flex:1;min-width:120px;padding:12px 14px;border:1px solid #e7edf4;border-radius:9px">
          <div style="font-size:10px;color:#8290a2;text-transform:uppercase;letter-spacing:.6px">Date</div>
          <div style="margin-top:5px;font-size:14px;font-weight:650;color:#284563">${escapeHtml(dateText(quote.quoteDate))}</div>
        </div>
        <div style="flex:1;min-width:120px;padding:12px 14px;border:1px solid #e7edf4;border-radius:9px">
          <div style="font-size:10px;color:#8290a2;text-transform:uppercase;letter-spacing:.6px">Valid until</div>
          <div style="margin-top:5px;font-size:14px;font-weight:650;color:#284563">${escapeHtml(dateText(quote.expiryDate))}</div>
        </div>
      </div>
      <div style="margin-top:25px;font-size:13px;font-weight:700;color:#273d56">Quotation items</div>
      <div style="margin-top:10px;border:1px solid #e8edf3;border-radius:10px;overflow:hidden">
        <table role="presentation" style="width:100%;border-collapse:collapse">
          <thead><tr style="background:#f6f8fb">
            <th style="padding:10px;text-align:left;font-size:10px;letter-spacing:.5px;text-transform:uppercase;color:#7d8b9d">Item</th>
            <th style="padding:10px;text-align:right;font-size:10px;letter-spacing:.5px;text-transform:uppercase;color:#7d8b9d">Qty</th>
            <th style="padding:10px;text-align:right;font-size:10px;letter-spacing:.5px;text-transform:uppercase;color:#7d8b9d">Rate</th>
            <th style="padding:10px;text-align:right;font-size:10px;letter-spacing:.5px;text-transform:uppercase;color:#7d8b9d">Amount</th>
          </tr></thead>
          <tbody>${itemRowsHtml}</tbody>
        </table>
      </div>
      <table role="presentation" style="width:100%;max-width:340px;margin:16px 0 0 auto;border-collapse:collapse">
        <tbody>${totalsHtml}
          <tr><td style="padding:13px 0 0;border-top:1px solid #dfe7ef;color:#203b58;font-size:14px;font-weight:700">Quotation total</td>
            <td style="padding:13px 0 0;border-top:1px solid #dfe7ef;text-align:right;color:#173e67;font-size:19px;font-weight:800;white-space:nowrap">${escapeHtml(money(quote.grandTotal))}</td></tr>
        </tbody>
      </table>
      ${quote.amountInWords ? `<div style="margin-top:12px;color:#77869a;font-size:11px;line-height:1.6"><b>Amount in words:</b> ${escapeHtml(quote.amountInWords)}</div>` : ""}
      ${bankDetailsHtml}
      ${quote.customerNotes ? `<div style="margin-top:22px;padding:14px 16px;background:#f7f9fc;border-radius:9px"><div style="font-size:12px;font-weight:700;color:#364b62">Notes</div><div style="margin-top:6px;color:#66768a;font-size:12px;line-height:1.7;white-space:pre-wrap">${escapeHtml(quote.customerNotes)}</div></div>` : ""}
      ${termsHtml}
      <p style="margin:26px 0 0;color:#53657a;font-size:13px;line-height:1.7">Thank you for considering our proposal.</p>
      <div style="margin-top:4px;color:#203d5d;font-size:13px;font-weight:700">${escapeHtml(business.companyName || "Regards")}</div>
      ${business.phone ? `<div style="margin-top:4px;color:#7b899a;font-size:11px">Phone: ${escapeHtml(business.phone)}</div>` : ""}
      ${business.email ? `<div style="margin-top:3px;color:#7b899a;font-size:11px">Email: ${escapeHtml(business.email)}</div>` : ""}
    </div>
    <div style="padding:13px 28px;background:#f7f9fc;color:#96a1b0;font-size:10px;line-height:1.5">This quotation was sent by ${escapeHtml(businessName)}. Please reply directly to this email if you have questions.</div>
  </div>
</body></html>`;

  const itemLines = items.map((item, index) =>
    (index + 1) + ". " + [item.name, item.description].filter(Boolean).join(" — ") +
    " | " + amount(item.quantity) + " " + (item.qtyUnit || "") +
    " × " + money(item.unitPrice) + " = " + money(item.amount)
  );
  const textLines = [
    "Dear " + (customer.displayName || "Customer") + ",",
    "",
    ...(isReminder ? [introduction, ""] : []),
    quote.subject || "Your quotation is ready",
    "Quotation: " + quoteNumber,
    "Date: " + dateText(quote.quoteDate),
    "Valid until: " + dateText(quote.expiryDate),
    "",
    customerMessage,
    pdfAttachmentNoticeText,
    safePortalUrl ? "Review and respond securely: " + safePortalUrl : "",
    "",
    "Items:",
    ...itemLines,
    "",
    ...totalRows.map(([label, value]) => label + ": " + value),
    ...bankDetailsText,
    "Quotation total: " + money(quote.grandTotal),
    quote.amountInWords ? "Amount in words: " + quote.amountInWords : "",
    quote.customerNotes ? "Notes: " + quote.customerNotes : "",
    ...(quote.termsAndConditions || []).map((term, index) => (index + 1) + ". " + term),
    "",
    "Regards,",
    business.companyName || "Your supplier",
    business.phone || "",
    business.email || ""
  ].filter(line => line !== undefined && line !== null);

  return { subject, html, text: textLines.join("\n"), recipientName: customerName, currencyCode };
}

module.exports = { buildQuotationEmail, escapeHtml, money, safeHeader, safePublicQuotationUrl };
