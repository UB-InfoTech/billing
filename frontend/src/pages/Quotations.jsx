import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { getQuotationPrintPageSetup } from "../utils/quotationPrintSettings.js";
import { useNavigate, useSearchParams } from "react-router-dom";
import { buildQuotationRevisionComparison } from "../utils/quotationRevisionDiff.js";
import { buildQuotationWhatsAppShareUrl } from "../utils/quotationWhatsAppShare.js";
import {
  QUOTATION_DESIGN_PRESETS,
  getQuotationTemplatePreset
} from "../utils/quotationTemplateLibrary.js";
import {
  buildQuotationWorkbook,
  collectConsistentQuotationExport
} from "../utils/quotationExport.js";
import * as XLSX from "xlsx";
import BusinessPageHeader from "../components/BusinessPageHeader";
import InvoiceCustomerPicker from "../components/InvoiceCustomerPicker";
import InvoiceProductPicker from "../components/InvoiceProductPicker";
import QuotationAnalyticsPanel from "../components/QuotationAnalyticsPanel";
import QuotationReminderDashboard from "../components/QuotationReminderDashboard";
import InvoicePrintBuilder from "../components/InvoicePrintBuilder";
import {
  QUOTATION_DESIGN_FIELD_GROUPS,
  buildQuotationDesignerSampleValues,
  createQuotationDesignDraft
} from "../utils/quotationDesign.js";
import "./Quotations.css";

const API = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");
const today = () => {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const blankItem = () => ({
  productId: "", sku: "", name: "", description: "", hsnSac: "",
  qtyUnit: "PCS", quantity: 1, unitPrice: 0, customFields: {}
});
const blankForm = settings => ({
  quoteDate: today(),
  expiryDate: "",
  validityDays: settings.defaultValidityDays || 15,
  subject: "",
  referenceNumber: "",
  projectReference: "",
  enquiryReference: "",
  paymentTerms: settings.defaultPaymentTerms || "30",
  clientId: "",
  customer: {
    companyName: "", customerName: "", contactName: "", email: "", phone: "",
    gstNumber: "", billingAddress: "", shippingAddress: "", state: "", city: "",
    pinCode: "", stateCode: ""
  },
  items: [blankItem()],
  taxPercentage: settings.defaultTaxPercentage ?? 5,
  discountRate: 0,
  shippingCharges: 0,
  otherCharges: 0,
  internalNotes: "",
  customerNotes: settings.defaultCustomerNotes || "",
  showSignature: settings.defaultShowSignature === true,
  signatureLabel: settings.defaultSignatureLabel || "Authorized Signatory",
  termsAndConditions: settings.defaultTerms || [],
  documentTemplate: settings.defaultDocumentTemplate || "modern-business",
  pageSize: settings.defaultPageSize || "A4",
  orientation: settings.defaultOrientation || "portrait"
});
const money = value => "₹" + Number(value || 0).toLocaleString("en-IN", {
  minimumFractionDigits: 2, maximumFractionDigits: 2
});
const dateText = value => value ? new Date(value).toLocaleDateString("en-IN") : "—";
const dateTimeText = value => value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
const dateTimeInputValue = value => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const paymentTermsText = value => ({
  "30": "30 days",
  "60": "60 days",
  "90": "90 days",
  Advance: "Advance payment"
}[String(value || "30")] || "30 days");
const statusClass = status => "quotation-status quotation-status-" + String(status || "draft").toLowerCase();

function calculatePreview(form) {
  const number = value => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const cents = value => Math.max(0, Math.round((number(value) + Number.EPSILON) * 100));
  const moneyFromCents = value => Math.max(0, Math.round(Number(value) || 0)) / 100;
  const allocateCents = (totalCents, weights) => {
    const safeWeights = weights.map(weight => Math.max(0, number(weight)));
    const totalWeight = safeWeights.reduce((sum, weight) => sum + weight, 0);
    if (!safeWeights.length) return [];
    if (totalWeight <= 0) {
      const result = safeWeights.map(() => 0);
      if (totalCents > 0) result[result.length - 1] = totalCents;
      return result;
    }
    const quotas = safeWeights.map(weight => totalCents * weight / totalWeight);
    const shares = quotas.map(value => Math.floor(value));
    const remainder = Math.max(0, totalCents - shares.reduce((sum, value) => sum + value, 0));
    const priority = quotas.map((value, index) => ({
      index,
      remainder: value - shares[index]
    })).sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    for (let index = 0; index < remainder; index += 1) {
      shares[priority[index % priority.length].index] += 1;
    }
    return shares;
  };

  const rawLines = (Array.isArray(form.items) ? form.items : []).map(item => {
    const unit = String(item.qtyUnit || "PCS").toUpperCase();
    const quantity = Math.max(0, number(item.quantity));
    const cut = Math.max(0, number(item.cut));
    const storedMetres = Math.max(0, number(item.MTR));
    const entered = unit === "MTR"
      ? (storedMetres > 0 ? storedMetres : quantity * (cut > 0 ? cut : 1))
      : quantity;
    const billableQuantity = Math.max(0, entered - Math.max(0, number(item.shortPcs)));
    const unitPrice = Math.max(0, number(item.unitPrice));
    const rawAmount = billableQuantity * unitPrice;
    return {
      item,
      unit,
      billableQuantity,
      amountCents: cents(rawAmount),
      rawAmount
    };
  });

  const subtotalCents = rawLines.reduce((sum, line) => sum + line.amountCents, 0);
  const discountRate = Math.min(100, Math.max(0, number(form.discountRate)));
  const taxRate = Math.min(100, Math.max(0, number(form.taxPercentage)));
  const requestedDiscountCents = cents(subtotalCents / 100 * discountRate / 100);
  const taxableCents = Math.max(0, subtotalCents - requestedDiscountCents);
  const discountCents = subtotalCents - taxableCents;
  const itemDiscountCents = allocateCents(discountCents, rawLines.map(line => line.amountCents));
  const lines = rawLines.map((line, index) => ({
    item: line.item,
    unit: line.unit,
    billableQuantity: line.billableQuantity,
    amount: moneyFromCents(line.amountCents),
    discountAmount: moneyFromCents(itemDiscountCents[index]),
    taxableAmount: moneyFromCents(line.amountCents - itemDiscountCents[index])
  }));

  const subtotal = moneyFromCents(subtotalCents);
  const discount = moneyFromCents(discountCents);
  const taxable = moneyFromCents(taxableCents);
  const tax = Math.round((taxable * taxRate / 100 + Number.EPSILON) * 100) / 100;
  const shippingCharges = Math.round((Math.max(0, number(form.shippingCharges)) + Number.EPSILON) * 100) / 100;
  const otherCharges = Math.round((Math.max(0, number(form.otherCharges)) + Number.EPSILON) * 100) / 100;
  const beforeRound = Math.round((taxable + tax + shippingCharges + otherCharges + Number.EPSILON) * 100) / 100;
  const total = Math.max(0, Math.round(beforeRound));
  return {
    lines,
    subtotal,
    discount,
    taxable,
    tax,
    shippingCharges,
    otherCharges,
    total,
    roundOff: Math.round((total - beforeRound + Number.EPSILON) * 100) / 100
  };
}

function QuotationDesignPrintPreview({quote,onClose}) {
  const frameRef=useRef(null);
  const [html,setHtml]=useState("");
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    const token=localStorage.getItem("token")||"";
    axios.post(
      API+"/api/order/"+encodeURIComponent(quote._id)+"/quotation-design-preview",
      {design:quote.documentDesign},
      {headers:{"x-auth-token":token}}
    ).then(response=>{
      if(!active)return;
      const markup=typeof response.data==="string"?response.data:(response.data?.html||"");
      if(!markup)throw new Error("The quotation renderer did not return a printable document.");
      setHtml(markup);
    }).catch(requestError=>{
      if(active)setError(requestError.response?.data?.message||requestError.message||"The quotation design preview could not be opened.");
    }).finally(()=>{
      if(active)setLoading(false);
    });
    return()=>{active=false;};
  },[quote._id,quote.documentDesign]);
  const print=()=>{
    const frame=frameRef.current;
    if(!frame?.contentWindow)return;
    frame.contentWindow.focus();
    frame.contentWindow.print();
  };
  return (
    <div className="quotation-print-overlay quotation-designed-print-overlay">
      <div className="quotation-print-toolbar">
        <div className="quotation-designed-print-title"><strong>{quote.quoteNumber}</strong><span>Custom quotation layout</span></div>
        <button type="button" className="btn btn-primary" onClick={print} disabled={!html||loading}><i className="bi bi-printer me-1" aria-hidden="true"/>Print / Save as PDF</button>
        <button type="button" className="btn btn-light border" onClick={onClose}>Close</button>
      </div>
      {loading
        ? <div className="quotation-designed-print-status"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Preparing your quotation…</div>
        : error
          ? <div className="quotation-designed-print-error" role="alert">{error}</div>
          : <iframe ref={frameRef} className="quotation-designed-print-frame" title="Custom quotation print preview" srcDoc={html}/>}
    </div>
  );
}

function PrintQuotation({ quote, onClose }) {
  if (quote?.documentDesign?.enabled) {
    return <QuotationDesignPrintPreview quote={quote} onClose={onClose}/>;
  }
  const template = getQuotationTemplatePreset(quote.documentTemplate);
  const columns = template.columns.length
    ? template.columns
    : getQuotationTemplatePreset("modern-business").columns;
  const pageSetup = getQuotationPrintPageSetup(quote.pageSize, quote.orientation);
  const templateStyle = {
    "--quotation-accent": template.accent,
    "--quotation-deep": template.deep,
    "--quotation-soft": template.soft,
    "--quotation-border": template.border
  };
  const cellValue = (item, index, key) => {
    switch (key) {
      case "sr": return index + 1;
      case "designNumber": return item.sku || "—";
      case "description": return item.name || "—";
      case "hsnCode": return item.hsnSac || "—";
      case "quantity": return item.quantity ?? "—";
      case "qtyUnit": return item.qtyUnit || "—";
      case "cut": return Number(item.cut || 0) > 0 ? Number(item.cut).toLocaleString("en-IN") : "—";
      case "MTR": return Number(item.MTR || 0) > 0 ? Number(item.MTR).toLocaleString("en-IN", { maximumFractionDigits: 3 }) : "—";
      case "shortPcs": return Number(item.shortPcs || 0) > 0 ? Number(item.shortPcs).toLocaleString("en-IN", { maximumFractionDigits: 3 }) : "—";
      case "unitPrice": return money(item.unitPrice);
      case "discount": return Number(item.discountAmount || 0) > 0 ? money(item.discountAmount) : "—";
      case "taxable": return money(item.taxableAmount);
      case "amount": return money(item.amount);
      default: return "—";
    }
  };
  const logoPath = String(quote.businessSnapshot?.logoUrl || "");
  const logoUrl = /^\/uploads\/organization-logos\/[a-f0-9]{24}-[a-f0-9]{24}\.(?:jpg|png|webp)$/i.test(logoPath)
    ? API + logoPath
    : "";
  const totals = {
    subTotal: quote.subTotal || 0,
    discountAmount: quote.discountAmount || 0,
    taxableValue: quote.taxableValue || 0,
    taxAmount: quote.taxAmount || 0,
    grandTotal: quote.grandTotal || 0
  };
  const bankDetails = [
    ["Bank", quote.businessSnapshot?.bankName],
    ["Account no.", quote.businessSnapshot?.accountNo],
    ["Branch", quote.businessSnapshot?.branchName],
    ["IFSC", quote.businessSnapshot?.ifsc]
  ].filter(([, value]) => String(value || "").trim());
  return (
    <div className="quotation-print-overlay">
      <style>{pageSetup.pageRule}</style>
      <div className="quotation-print-toolbar">
        <button type="button" className="btn btn-light border" onClick={onClose}>Back</button>
        <button type="button" className="btn btn-primary" onClick={() => window.print()}>
          <i className="bi bi-printer me-2" aria-hidden="true"/>Print / Save PDF
        </button>
      </div>
      <article
        className={"quotation-print-document " + pageSetup.className + " quotation-print-theme-" + template.header}
        style={templateStyle}
        data-quotation-template={template.key}
      >
        <header className="quotation-print-header">
          <div>
            {logoUrl && <img className="quotation-print-logo" src={logoUrl} alt="" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = "none"; }}/>}
            <h1>{quote.businessSnapshot?.companyName || "Quotation"}</h1>
            <p>{quote.businessSnapshot?.address || ""}</p>
            <p>{quote.businessSnapshot?.phone || ""}{quote.businessSnapshot?.email ? " · " + quote.businessSnapshot.email : ""}</p>
            {quote.businessSnapshot?.gstin && <p>GSTIN: {quote.businessSnapshot.gstin}</p>}
          </div>
          <div className="quotation-print-title">
            <strong>QUOTATION</strong>
            <span>{quote.quoteNumber}</span>
            <small>Date: {dateText(quote.quoteDate)}</small>
            <small>Valid until: {dateText(quote.expiryDate)}</small>
            <small>Payment terms: {paymentTermsText(quote.paymentTerms)}</small>
          </div>
        </header>
        <section className="quotation-print-customer">
          <strong>Prepared for</strong>
          <h2>{quote.customerSnapshot?.displayName || "Customer"}</h2>
          {quote.customerSnapshot?.contactName && <p>{quote.customerSnapshot.contactName}</p>}
          {quote.customerSnapshot?.billingAddress && <p>{quote.customerSnapshot.billingAddress}</p>}
          {quote.customerSnapshot?.phone && <p>{quote.customerSnapshot.phone}</p>}
          {quote.customerSnapshot?.gstNumber && <p>GSTIN: {quote.customerSnapshot.gstNumber}</p>}
          {quote.subject && <p className="mt-2"><strong>Subject:</strong> {quote.subject}</p>}
        </section>
        <table className="quotation-print-table">
          <colgroup>{columns.map(column => <col key={column.key} style={{ width: column.width + "%" }}/>)}</colgroup>
          <thead><tr>{columns.map(column => (
            <th key={column.key} className={["amount", "unitPrice", "taxable"].includes(column.key) ? "text-end" : ""}>{column.label}</th>
          ))}</tr></thead>
          <tbody>{(quote.items || []).map((item, index) => (
            <tr key={item._id || index}>
              {columns.map(column => (
                <td key={column.key} className={["amount", "unitPrice", "taxable", "discount"].includes(column.key) ? "text-end" : ""}>
                  {column.key === "description"
                    ? <><strong>{item.name || "—"}</strong>{item.description && <small>{item.description}</small>}</>
                    : cellValue(item, index, column.key)}
                </td>
              ))}
            </tr>
          ))}</tbody>
        </table>
        <section className="quotation-print-totals">
          <div><span>Subtotal</span><strong>{money(totals.subTotal)}</strong></div>
          <div><span>Discount</span><strong>− {money(totals.discountAmount)}</strong></div>
          <div><span>Taxable value</span><strong>{money(totals.taxableValue)}</strong></div>
          {quote.isInterStateSupply
            ? <div><span>IGST ({quote.taxPercentage}%)</span><strong>{money(quote.igstAmount)}</strong></div>
            : <><div><span>CGST ({Number(quote.taxPercentage || 0) / 2}%)</span><strong>{money(quote.cgstAmount)}</strong></div><div><span>SGST ({Number(quote.taxPercentage || 0) / 2}%)</span><strong>{money(quote.sgstAmount)}</strong></div></>}
          {Number(quote.shippingCharges || 0) > 0 && <div><span>Shipping</span><strong>{money(quote.shippingCharges)}</strong></div>}
          {Number(quote.otherCharges || 0) > 0 && <div><span>Other charges</span><strong>{money(quote.otherCharges)}</strong></div>}
          <div className="quotation-print-grand"><span>Quotation total</span><strong>{money(totals.grandTotal)}</strong></div>
        </section>
        {bankDetails.length > 0 && (
          <section className="quotation-print-notes quotation-print-bank-details" data-quotation-section="bank-details">
            <strong>Bank details</strong>
            <dl className="quotation-print-bank-grid">
              {bankDetails.map(([label, value]) => (
                <div key={label}><dt>{label}:</dt><dd>{value}</dd></div>
              ))}
            </dl>
          </section>
        )}
        {Number(quote.roundOff || 0) !== 0 && <div className="quotation-print-round-off"><span>Round-off</span><strong>{money(quote.roundOff)}</strong></div>}
        {quote.amountInWords && <div className="quotation-print-amount-words"><strong>Amount in words:</strong> {quote.amountInWords}</div>}
        {quote.customerNotes && <section className="quotation-print-notes"><strong>Notes</strong><p>{quote.customerNotes}</p></section>}
        {!!quote.termsAndConditions?.length && <section className="quotation-print-notes"><strong>Terms & conditions</strong><ol>{quote.termsAndConditions.map((term, index) => <li key={index}>{term}</li>)}</ol></section>}
        {quote.showSignature === true && (
          <section className="quotation-print-signature" aria-label="Authorised signatory">
            <div>
              <strong>For, {quote.businessSnapshot?.companyName || quote.businessSnapshot?.legalName || "Supplier"}</strong>
              <span className="quotation-print-signature-line"/>
              {quote.businessSnapshot?.contactPerson && <span>{quote.businessSnapshot.contactPerson}</span>}
              <small>{quote.signatureLabel || "Authorized Signatory"}</small>
            </div>
          </section>
        )}
        <footer className="quotation-print-footer">Thank you for considering our proposal.</footer>
      </article>
    </div>
  );
}

export default function Quotations() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedQuotationId = searchParams.get("openQuotation") || "";
  const openingQuotationRef = useRef("");
  const token = localStorage.getItem("token") || "";
  const authConfig = useMemo(() => ({ headers: { "x-auth-token": token } }), [token]);
  const [quotations, setQuotations] = useState([]);
  const [summary, setSummary] = useState({});
  const [reminderQueueRefresh, setReminderQueueRefresh] = useState(0);
  const [clients, setClients] = useState([]);
  const [products, setProducts] = useState([]);
  const defaultQuotationSettings = {
    prefix: "QT-", suffix: "", padding: 5,
    defaultValidityDays: 15, defaultTaxPercentage: 5,
    defaultTerms: [], defaultCustomerNotes: "", defaultShowSignature: false,
    defaultSignatureLabel: "Authorized Signatory", defaultRequireEmailVerification: false, defaultDocumentTemplate: "modern-business",
    defaultPageSize: "A4", defaultOrientation: "portrait"
  };
  const [settings, setSettings] = useState(defaultQuotationSettings);
  const [settingsDraft, setSettingsDraft] = useState(defaultQuotationSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsLoadError, setSettingsLoadError] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [changeRequestsOnly, setChangeRequestsOnly] = useState(false);
  const [clientFilter, setClientFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [reportsOpen, setReportsOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(() => blankForm(settings));
  const detailRequestRef = useRef(0);
  const [viewing, setViewing] = useState(null);
  const [revisions, setRevisions] = useState([]);
  const [revisionLoading, setRevisionLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState("");
  const [exportProgressPercent, setExportProgressPercent] = useState(0);
  const [revisionSource, setRevisionSource] = useState(null);
  const [revisionReason, setRevisionReason] = useState("");
  const [revisionComparisonOpen, setRevisionComparisonOpen] = useState(false);
  const [emailSource, setEmailSource] = useState(null);
  const [emailIsResend, setEmailIsResend] = useState(false);
  const [emailIsReminder, setEmailIsReminder] = useState(false);
  const [emailRetryConfirmed, setEmailRetryConfirmed] = useState(false);
  const [emailRecipient, setEmailRecipient] = useState("");
  const [emailMessage, setEmailMessage] = useState("");
  const [emailSending, setEmailSending] = useState(false);
  const [publicLinkSource, setPublicLinkSource] = useState(null);
  const [publicLinkUrl, setPublicLinkUrl] = useState("");
  const [publicLinkExpiresAt, setPublicLinkExpiresAt] = useState(null);
  const [publicLinkCreating, setPublicLinkCreating] = useState(false);
  const [publicLinkCopied, setPublicLinkCopied] = useState(false);
  const [printing, setPrinting] = useState(null);
  const [designingQuote, setDesigningQuote] = useState(null);
  const [designDraft, setDesignDraft] = useState(null);
  const [designSaving, setDesignSaving] = useState(false);
  const [designSaveError, setDesignSaveError] = useState("");
  const [rejecting, setRejecting] = useState(null);
  const [followUpSource, setFollowUpSource] = useState(null);
  const [followUpEditingId, setFollowUpEditingId] = useState("");
  const [followUpSubject, setFollowUpSubject] = useState("");
  const [followUpDescription, setFollowUpDescription] = useState("");
  const [followUpDueAt, setFollowUpDueAt] = useState("");
  const [followUpSaving, setFollowUpSaving] = useState(false);
  const [followUpUpdatingIds, setFollowUpUpdatingIds] = useState([]);
  const [emailReminderSource, setEmailReminderSource] = useState(null);
  const [emailReminderDueAt, setEmailReminderDueAt] = useState("");
  const [emailReminderMessage, setEmailReminderMessage] = useState("");
  const [emailReminderSaving, setEmailReminderSaving] = useState(false);
  const totals = useMemo(() => calculatePreview(form), [form]);
  const previousRevision = useMemo(() => {
    const previousId = String(viewing?.revisionOf || "");
    return previousId
      ? revisions.find(item => String(item._id) === previousId) || null
      : null;
  }, [revisions, viewing?.revisionOf]);
  const revisionComparisonRows = useMemo(
    () => previousRevision && viewing
      ? buildQuotationRevisionComparison(previousRevision, viewing)
      : [],
    [previousRevision, viewing]
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page), limit: "20", sort: "quoteDate", order: "desc" });
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      if (changeRequestsOnly) params.set("changeRequests", "true");
      if (clientFilter) params.set("clientId", clientFilter);
      if (dateFrom) params.set("from", dateFrom);
      if (dateTo) params.set("to", dateTo);
      const [listResponse, summaryResponse] = await Promise.all([
        axios.get(API + "/api/quotations?" + params.toString(), authConfig),
        axios.get(API + "/api/quotations/summary", authConfig)
      ]);
      setQuotations(listResponse.data?.quotations || []);
      setTotalPages(listResponse.data?.pages || 1);
      setSummary(summaryResponse.data || {});
      setReminderQueueRefresh(current => current + 1);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Quotations could not be loaded. Try again.");
    } finally {
      setLoading(false);
    }
  }, [authConfig, changeRequestsOnly, clientFilter, dateFrom, dateTo, page, search, status]);

  const openSettings = () => {
    setSettingsDraft({
      ...settings,
      defaultTerms: Array.isArray(settings.defaultTerms) ? [...settings.defaultTerms] : []
    });
    setError("");
    setSettingsOpen(true);
  };

  const saveSettings = async event => {
    event.preventDefault();
    if (settingsSaving) return;
    setSettingsSaving(true);
    setError("");
    try {
      const payload = {
        prefix: String(settingsDraft.prefix ?? "").trim().slice(0, 20),
        suffix: String(settingsDraft.suffix ?? "").trim().slice(0, 20),
        padding: Number(settingsDraft.padding),
        defaultValidityDays: Number(settingsDraft.defaultValidityDays),
        defaultTaxPercentage: Number(settingsDraft.defaultTaxPercentage),
        defaultPaymentTerms: settingsDraft.defaultPaymentTerms || "30",
        defaultTerms: (Array.isArray(settingsDraft.defaultTerms) ? settingsDraft.defaultTerms : [])
          .map(value => String(value || "").trim().slice(0, 1000))
          .filter(Boolean)
          .slice(0, 50),
        defaultCustomerNotes: String(settingsDraft.defaultCustomerNotes || "").trim().slice(0, 5000),
        defaultShowSignature: settingsDraft.defaultShowSignature === true,
        defaultSignatureLabel: String(settingsDraft.defaultSignatureLabel || "Authorized Signatory").trim().slice(0, 80) || "Authorized Signatory",
        defaultRequireEmailVerification: settingsDraft.defaultRequireEmailVerification === true,
        defaultDocumentTemplate: settingsDraft.defaultDocumentTemplate || "modern-business",
        defaultPageSize: settingsDraft.defaultPageSize || "A4",
        defaultOrientation: settingsDraft.defaultOrientation || "portrait"
      };
      const response = await axios.patch(API + "/api/quotations/settings", payload, authConfig);
      const saved = response.data || payload;
      setSettings(saved);
      setSettingsDraft(saved);
      setSettingsLoaded(true);
      setSettingsLoadError(false);
      setSettingsOpen(false);
      setMessage("Quotation settings saved. They will apply to new quotations; existing quotations are unchanged.");
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Quotation settings could not be saved. Check the values and try again.");
    } finally {
      setSettingsSaving(false);
    }
  };

  const exportQuotations = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setExportProgress("Preparing your filtered quotation export…");
    setExportProgressPercent(0);
    setError("");
    try {
      const limit = 100;
      const params = new URLSearchParams({
        page: "1",
        limit: String(limit),
        sort: "quoteDate",
        order: "desc"
      });
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      if (changeRequestsOnly) params.set("changeRequests", "true");
      if (clientFilter) params.set("clientId", clientFilter);
      if (dateFrom) params.set("from", dateFrom);
      if (dateTo) params.set("to", dateTo);

      const { quotations: allMatchingQuotations } = await collectConsistentQuotationExport({
        limit,
        maximumRecords: 20000,
        concurrency: 8,
        fetchPage: async currentPage => {
          const pageParams = new URLSearchParams(params);
          pageParams.set("page", String(currentPage));
          const response = await axios.get(API + "/api/quotations?" + pageParams.toString(), authConfig);
          return response.data;
        },
        onProgress: progress => {
          setExportProgress(progress.message);
          setExportProgressPercent(progress.percent);
        }
      });

      if (!allMatchingQuotations.length) {
        setMessage("There are no quotations matching the current filters.");
        return;
      }

      const { workbook, summaryCount, lineItemCount } = buildQuotationWorkbook(allMatchingQuotations);
      const stamp = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(workbook, "quotations_" + stamp + ".xlsx", { compression: true });
      setExportProgressPercent(100);
      setMessage(
        summaryCount.toLocaleString("en-IN") + " quotations and " +
        lineItemCount.toLocaleString("en-IN") + " line items exported successfully."
      );
    } catch (exportError) {
      setError(exportError.response?.data?.message || exportError.message || "The quotation export could not be created.");
    } finally {
      setExporting(false);
      setExportProgress("");
      setExportProgressPercent(0);
    }
  }, [authConfig, changeRequestsOnly, clientFilter, dateFrom, dateTo, exporting, search, status]);

  useEffect(() => { refresh(); }, [refresh]);

  const loadQuotationSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsLoadError(false);
    try {
      const response = await axios.get(API + "/api/quotations/settings", authConfig);
      const saved = response.data || {};
      setSettings(previous => ({ ...previous, ...saved }));
      setSettingsLoaded(true);
      setMessage("");
    } catch (requestError) {
      setSettingsLoadError(true);
      setMessage(requestError.response?.data?.message || "Quotation settings could not be loaded. Retry before changing your defaults.");
    } finally {
      setSettingsLoading(false);
    }
  }, [authConfig]);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      axios.get(API + "/api/clients", authConfig),
      axios.get(API + "/api/products?page=1&limit=100", authConfig)
    ]).then(([clientResult, productResult]) => {
      if (!active) return;
      if (clientResult.status === "fulfilled") {
        setClients(Array.isArray(clientResult.value.data) ? clientResult.value.data : []);
      } else {
        setMessage("Customer suggestions could not be fully loaded. You can still search when creating a quotation.");
      }
      if (productResult.status === "fulfilled") {
        setProducts(productResult.value.data?.products || []);
      } else {
        setMessage("Product suggestions could not be fully loaded. You can still retry from the product selector.");
      }
    });
    loadQuotationSettings();
    return () => { active = false; };
  }, [authConfig, loadQuotationSettings]);

  const productSearch = useCallback(async query => {
    const response = await axios.get(API + "/api/products?search=" + encodeURIComponent(query) + "&page=1&limit=20", authConfig);
    return response.data?.products || [];
  }, [authConfig]);

  const openView = useCallback(async quote => {
    const requestId = ++detailRequestRef.current;
    setViewing(quote);
    setRevisionComparisonOpen(false);
    setRevisions([]);
    setRevisionLoading(true);
    try {
      const [detailResponse, revisionResponse] = await Promise.all([
        axios.get(API + "/api/quotations/" + quote._id, authConfig),
        axios.get(API + "/api/quotations/" + quote._id + "/revisions", authConfig)
      ]);
      if (requestId !== detailRequestRef.current) return;
      setViewing(detailResponse.data);
      setRevisions(revisionResponse.data?.revisions || []);
    } catch (requestError) {
      if (requestId === detailRequestRef.current) {
        setMessage(requestError.response?.data?.message || "Quotation details could not be fully loaded.");
      }
    } finally {
      if (requestId === detailRequestRef.current) setRevisionLoading(false);
    }
  }, [authConfig]);

  useEffect(() => {
    if (!requestedQuotationId || openingQuotationRef.current === requestedQuotationId) return;
    openingQuotationRef.current = requestedQuotationId;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("openQuotation");
    setSearchParams(nextParams, { replace: true });
    openView({ _id: requestedQuotationId });
  }, [openView, requestedQuotationId, searchParams, setSearchParams]);

  const openNew = () => {
    setEditingId("");
    setForm(blankForm(settings));
    setError("");
    setMessage("");
    setEditorOpen(true);
  };

  const openEdit = async quote => {
    try {
      const response = await axios.get(API + "/api/quotations/" + quote._id, authConfig);
      const data = response.data;
      const customer = data.customerSnapshot || {};
      setEditingId(data._id);
      setForm({
        quoteDate: data.quoteDate ? new Date(new Date(data.quoteDate).getTime() - new Date(data.quoteDate).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : today(),
        expiryDate: data.expiryDate ? new Date(new Date(data.expiryDate).getTime() - new Date(data.expiryDate).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "",
        validityDays: data.validityDays || 15,
        subject: data.subject || "",
        referenceNumber: data.referenceNumber || "",
        projectReference: data.projectReference || "",
        enquiryReference: data.enquiryReference || "",
        paymentTerms: data.paymentTerms || settings.defaultPaymentTerms || "30",
        clientId: data.clientId || "",
        customer: {
          companyName: customer.companyName || customer.displayName || "",
          customerName: customer.contactName || "",
          contactName: customer.contactName || "",
          email: customer.email || "", phone: customer.phone || "", gstNumber: customer.gstNumber || "",
          billingAddress: customer.billingAddress || "", shippingAddress: customer.shippingAddress || "",
          state: customer.state || "", city: customer.city || "", pinCode: customer.pinCode || "", stateCode: customer.stateCode || ""
        },
        items: (data.items || []).map(item => ({
          productId: item.productId || "", sku: item.sku || "", name: item.name || "",
          description: item.description || "", hsnSac: item.hsnSac || "",
          qtyUnit: item.qtyUnit || "PCS", quantity: item.quantity ?? 1,
          cut: item.cut ?? 0, MTR: item.MTR ?? 0, shortPcs: item.shortPcs ?? 0,
          unitPrice: item.unitPrice ?? 0, customFields: item.customFields || {}
        })),
        taxPercentage: data.taxPercentage ?? 5,
        discountRate: data.discountRate ?? 0,
        shippingCharges: data.shippingCharges || 0,
        otherCharges: data.otherCharges || 0,
        internalNotes: data.internalNotes || "",
        customerNotes: data.customerNotes || "",
        showSignature: data.showSignature === true,
        signatureLabel: data.signatureLabel || "Authorized Signatory",
        termsAndConditions: data.termsAndConditions || [],
        documentTemplate: data.documentTemplate || settings.defaultDocumentTemplate || "modern-business",
        pageSize: data.pageSize || settings.defaultPageSize || "A4",
        orientation: data.orientation || settings.defaultOrientation || "portrait"
      });
      setError("");
      setEditorOpen(true);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "This quotation could not be opened.");
    }
  };

  const chooseCustomer = client => {
    setForm(previous => ({
      ...previous,
      clientId: client?._id || "",
      discountRate: client?.discountRate ?? 0,
      paymentTerms: client?.paymentTerms || settings.defaultPaymentTerms || "30",
      customer: client ? {
        companyName: client.companyName || client.name || "",
        customerName: client.name || "",
        contactName: client.name || "",
        email: client.email || "", phone: client.phone || "", gstNumber: client.gstNumber || "",
        billingAddress: client.address || "", shippingAddress: client.address || "",
        state: client.state || "", city: client.city || "", pinCode: client.pinCode || "", stateCode: client.stateCode || ""
      } : blankForm(settings).customer
    }));
  };

  const createCustomer = async input => {
    const response = await axios.post(API + "/api/clients", {
      companyName: input.companyName,
      name: input.name,
      phone: input.phone,
      email: input.email,
      gstNumber: input.gstNumber,
      accountStatus: "Active",
      paymentTerms: settings.defaultPaymentTerms || "30",
      discountRate: 0
    }, authConfig);
    const client = response.data;
    setClients(previous => [...previous.filter(item => String(item._id) !== String(client._id)), client]);
    return client;
  };

  const updateItem = (index, key, value) => {
    setForm(previous => ({
      ...previous,
      items: previous.items.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item)
    }));
  };

  const chooseProduct = (index, product) => {
    if (!product) {
      setForm(previous => ({
        ...previous,
        items: previous.items.map((item, itemIndex) => itemIndex === index ? { ...item, productId: "" } : item)
      }));
      return;
    }
    setForm(previous => ({
      ...previous,
      items: previous.items.map((item, itemIndex) => itemIndex === index ? {
        ...item,
        productId: product._id || "",
        sku: product.productCode || "",
        name: product.productName || "",
        description: product.description || "",
        qtyUnit: product.stockUnit || "PCS",
        unitPrice: product.rate ?? 0
      } : item)
    }));
  };

  const saveQuotation = async event => {
    event.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    const payload = {
      ...form,
      clientId: form.clientId || undefined,
      ...form.customer,
      quoteDate: form.quoteDate,
      taxPercentage: form.taxPercentage === "" ? 0 : Number(form.taxPercentage),
      discountRate: form.discountRate === "" ? 0 : Number(form.discountRate),
      shippingCharges: form.shippingCharges === "" ? 0 : Number(form.shippingCharges),
      otherCharges: form.otherCharges === "" ? 0 : Number(form.otherCharges),
      items: form.items.map(item => ({
        ...item,
        quantity: item.quantity === "" ? 0 : Number(item.quantity),
        unitPrice: item.unitPrice === "" ? 0 : Number(item.unitPrice)
      }))
    };
    try {
      const response = editingId
        ? await axios.put(API + "/api/quotations/" + editingId, payload, authConfig)
        : await axios.post(API + "/api/quotations", payload, authConfig);
      setMessage("Quotation " + (editingId ? "updated" : "saved") + " successfully.");
      setEditorOpen(false);
      setEditingId("");
      await refresh();
      if (response.data?.quotation) setViewing(response.data.quotation);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The quotation could not be saved. Check the details and try again.");
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (quote, action, body = {}) => {
    setError("");
    setMessage("");
    try {
      let response;
      if (action === "delete") {
        if (!window.confirm("Delete this draft quotation? This cannot be undone.")) return;
        response = await axios.delete(API + "/api/quotations/" + quote._id, authConfig);
      } else {
        response = await axios.post(API + "/api/quotations/" + quote._id + "/" + action, body, authConfig);
      }
      if (response?.data?.quotation) setViewing(response.data.quotation);
      if (action === "delete") setViewing(null);
      setMessage(action === "send"
        ? "The quotation is marked as sent. Actual email or WhatsApp delivery has not been verified."
        : action === "duplicate"
          ? "A new draft was created from the quotation."
          : action === "convert"
            ? (response.data?.alreadyConverted
              ? "This quotation was already converted to invoice " + (response.data?.order?.orderNumber || "") + "."
              : "Invoice " + (response.data?.order?.orderNumber || "") + " created from this quotation.")
            : action === "delete"
              ? "Draft quotation deleted."
              : "Quotation updated successfully.");
      await refresh();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "This action could not be completed.");
    }
  };

  const duplicateQuote = quote => runAction(quote, "duplicate");
  const startRevision = quote => {
    setRevisionSource(quote);
    setRevisionReason("");
  };
  const saveRevision = async () => {
    if (!revisionSource || !revisionReason.trim()) return;
    try {
      const response = await axios.post(
        API + "/api/quotations/" + revisionSource._id + "/revisions",
        { reason: revisionReason.trim() },
        authConfig
      );
      setRevisionSource(null);
      setRevisionReason("");
      setMessage("Revision " + response.data.quotation.quoteNumber + " created. The previous version remains in the history.");
      await refresh();
      await openView(response.data.quotation);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "A new revision could not be created.");
    }
  };
  const createCustomerLink = async quote => {
    const existingExpiry = quote.publicAccessTokenExpiresAt
      ? new Date(quote.publicAccessTokenExpiresAt).getTime()
      : 0;
    const existingLinkActive = existingExpiry > Date.now() && !quote.publicAccessTokenRevokedAt;
    if (existingLinkActive && !window.confirm(
      "A customer link is already active. Creating a new link will immediately invalidate the earlier link, including one already sent by email. Continue?"
    )) return;
    setError("");
    setMessage("");
    setPublicLinkSource(quote);
    setPublicLinkUrl("");
    setPublicLinkExpiresAt(null);
    setPublicLinkCopied(false);
    setPublicLinkCreating(true);
    try {
      const response = await axios.post(
        API + "/api/quotations/" + quote._id + "/share-link",
        {},
        authConfig
      );
      setPublicLinkUrl(response.data?.publicUrl || "");
      setPublicLinkExpiresAt(response.data?.expiresAt || null);
      if (response.data?.quotation) setViewing(response.data.quotation);
      await refresh();
    } catch (requestError) {
      setPublicLinkSource(null);
      setError(requestError.response?.data?.message || "A customer link could not be created.");
    } finally {
      setPublicLinkCreating(false);
    }
  };

  const copyCustomerLink = async () => {
    if (!publicLinkUrl) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(publicLinkUrl);
      } else {
        const field = document.getElementById("quotation-public-link");
        field?.focus();
        field?.select();
        const copied = document.execCommand?.("copy");
        if (!copied) {
          setMessage("Select the link above and copy it to share with your customer.");
          return;
        }
      }
      setPublicLinkCopied(true);
    } catch {
      setMessage("Select the link above and copy it to share with your customer.");
    }
  };

  const revokeCustomerLink = async quote => {
    if (!window.confirm(
      "Revoke this customer link now? Anyone who already received it will no longer be able to open the quotation with that link. The quotation itself will remain unchanged."
    )) return;
    setPublicLinkCreating(true);
    setError("");
    setMessage("");
    try {
      const response = await axios.post(
        API + "/api/quotations/" + quote._id + "/revoke-link",
        {},
        authConfig
      );
      if (response.data?.quotation) setViewing(response.data.quotation);
      setMessage(response.data?.message || "Customer link revoked.");
      await refresh();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The customer link could not be revoked.");
    } finally {
      setPublicLinkCreating(false);
    }
  };

  const startEmailSend = (quote, resend = false, reminder = false) => {
    const retryConfirmed = quote.emailDeliveryStatus === "Needs review";
    if (retryConfirmed && !window.confirm(
      "The previous attempt may already have reached the customer. Check the sender's Sent folder and the customer's mailbox before retrying. Continue with another email attempt?"
    )) return;
    setError("");
    setEmailSource(quote);
    setEmailIsResend(resend);
    setEmailIsReminder(reminder);
    setEmailRetryConfirmed(retryConfirmed);
    setEmailRecipient(quote.customerSnapshot?.email || "");
    setEmailMessage("");
  };

  const submitEmailSend = async event => {
    event?.preventDefault?.();
    if (!emailSource || !emailRecipient.trim() || emailSending) return;
    setEmailSending(true);
    setError("");
    const source = emailSource;
    try {
      const endpoint = emailIsReminder ? "/send-reminder" : emailIsResend ? "/resend-email" : "/send-email";
      const response = await axios.post(
        API + "/api/quotations/" + source._id + endpoint,
        { recipient: emailRecipient.trim(), message: emailMessage, confirmUncertain: emailRetryConfirmed },
        authConfig
      );
      if (response.data?.quotation) setViewing(response.data.quotation);
      setEmailSource(null);
      setEmailIsResend(false);
      setEmailIsReminder(false);
      setEmailRetryConfirmed(false);
      setEmailRecipient("");
      setEmailMessage("");
      setMessage(response.data?.message || "Quotation email request completed.");
      if (!response.data?.quotation && response.data?.emailSent) {
        await openView(source);
      }
      await refresh();
    } catch (requestError) {
      const responseData = requestError.response?.data || {};
      if (responseData.quotation) setViewing(responseData.quotation);
      if (responseData.deliveryUnknown) {
        setEmailSource(null);
        setEmailIsResend(false);
        setEmailIsReminder(false);
        setEmailRetryConfirmed(false);
        setEmailRecipient("");
        setEmailMessage("");
        setMessage(responseData.message || "Email delivery is unconfirmed. Check your Sent folder before retrying.");
        if (!responseData.quotation) await openView(source);
      } else {
        setError(responseData.message || "The quotation email could not be sent.");
      }
      await refresh();
    } finally {
      setEmailSending(false);
    }
  };

  const recoverEmailStatus = async quote => {
    if (!window.confirm(
      "This email attempt has been stuck for more than two minutes. Its delivery outcome is unknown. Mark it for review? You must check the sender's Sent folder before retrying."
    )) return;
    setEmailSending(true);
    setError("");
    try {
      const response = await axios.post(
        API + "/api/quotations/" + quote._id + "/recover-email",
        {},
        authConfig
      );
      if (response.data?.quotation) setViewing(response.data.quotation);
      setMessage(response.data?.message || "The interrupted email attempt is marked for review.");
      await refresh();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The email attempt could not be recovered.");
    } finally {
      setEmailSending(false);
    }
  };

  const submitReject = async () => {
    if (!rejecting) return;
    await runAction(rejecting, "reject", { reason: rejecting.reason || "Customer declined the proposal." });
    setRejecting(null);
  };

  const openQuotationDesign = quote => {
    if (!quote || quote.status !== "Draft" || quote.isCurrentRevision === false) return;
    setDesignSaveError("");
    setDesignDraft(quote.documentDesign || createQuotationDesignDraft(quote.documentTemplate || "modern-business"));
    setDesigningQuote(quote);
  };

  const closeQuotationDesign = () => {
    if (designSaving) return;
    setDesigningQuote(null);
    setDesignDraft(null);
    setDesignSaveError("");
  };

  const saveQuotationDesign = async nextDesign => {
    if (!designingQuote || designSaving) return;
    setDesignSaving(true);
    setDesignSaveError("");
    try {
      const response=await axios.patch(
        API+"/api/quotations/"+encodeURIComponent(designingQuote._id)+"/design",
        {design:nextDesign},
        authConfig
      );
      const savedDesign=response.data?.quotation?.documentDesign||nextDesign;
      setViewing(previous=>previous&&String(previous._id)===String(designingQuote._id)
        ?{...previous,documentDesign:savedDesign}
        :previous);
      setMessage("Quotation layout saved. It is stored only on this quotation.");
      setDesigningQuote(null);
      setDesignDraft(null);
      await refresh();
    } catch(requestError) {
      const message=requestError.response?.data?.message||"The quotation layout could not be saved.";
      setDesignSaveError(message);
      setError(message);
    } finally {
      setDesignSaving(false);
    }
  };

  const closeFollowUpDialog = () => {
    setFollowUpSource(null);
    setFollowUpEditingId("");
  };

  const startFollowUp = quote => {
    setFollowUpSource(quote);
    setFollowUpEditingId("");
    setFollowUpSubject("Follow up on " + String(quote.quoteNumber || "quotation"));
    setFollowUpDescription("");
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    tomorrow.setHours(10, 0, 0, 0);
    setFollowUpDueAt(dateTimeInputValue(tomorrow));
  };

  const editFollowUp = activity => {
    if (!viewing || activity.status === "cancelled") return;
    setFollowUpSource(viewing);
    setFollowUpEditingId(String(activity._id));
    setFollowUpSubject(activity.subject || "");
    setFollowUpDescription(activity.description || "");
    setFollowUpDueAt(dateTimeInputValue(activity.dueAt));
  };

  const openEmailReminderDialog = quote => {
    setEmailReminderSource(quote);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    tomorrow.setHours(10, 0, 0, 0);
    setEmailReminderDueAt(dateTimeInputValue(tomorrow));
    setEmailReminderMessage("");
    setError("");
  };

  const submitScheduledEmailReminder = async event => {
    event.preventDefault();
    if (!emailReminderSource || emailReminderSaving) return;
    const dueAt = emailReminderDueAt ? new Date(emailReminderDueAt) : null;
    if (!dueAt || Number.isNaN(dueAt.getTime())) {
      setError("Choose a valid reminder date and time.");
      return;
    }
    setEmailReminderSaving(true);
    setError("");
    try {
      const response = await axios.post(
        API + "/api/quotations/" + encodeURIComponent(emailReminderSource._id) + "/reminder",
        { dueAt: dueAt.toISOString(), message: emailReminderMessage.trim() },
        authConfig
      );
      setViewing(response.data.quotation);
      setEmailReminderSource(null);
      setMessage(response.data.message || "Customer email reminder scheduled.");
      await refresh();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The customer email reminder could not be scheduled.");
    } finally {
      setEmailReminderSaving(false);
    }
  };

  const cancelScheduledEmailReminder = async quote => {
    if (!quote?.emailReminder || quote.emailReminder.status !== "Pending") return;
    if (!window.confirm("Cancel the scheduled customer email reminder? The quotation itself will remain unchanged.")) return;
    setEmailReminderSaving(true);
    setError("");
    try {
      const response = await axios.post(
        API + "/api/quotations/" + encodeURIComponent(quote._id) + "/reminder/cancel",
        {},
        authConfig
      );
      setViewing(response.data.quotation);
      setMessage(response.data.message || "Scheduled customer email reminder cancelled.");
      await refresh();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The scheduled reminder could not be cancelled.");
    } finally {
      setEmailReminderSaving(false);
    }
  };

  const submitFollowUp = async event => {
    event.preventDefault();
    if (!followUpSource || followUpSaving) return;
    const dueAt = followUpDueAt ? new Date(followUpDueAt) : null;
    if (!dueAt || Number.isNaN(dueAt.getTime())) {
      setError("Choose a valid follow-up date and time.");
      return;
    }
    setFollowUpSaving(true);
    setError("");
    try {
      const url = API + "/api/quotations/" + encodeURIComponent(followUpSource._id) + "/follow-ups";
      const payload = {
        subject: followUpSubject.trim(),
        description: followUpDescription.trim(),
        dueAt: dueAt.toISOString()
      };
      const response = followUpEditingId
        ? await axios.patch(url + "/" + encodeURIComponent(followUpEditingId), payload, authConfig)
        : await axios.post(url, payload, authConfig);
      if (viewing && String(viewing._id) === String(followUpSource._id)) {
        setViewing(previous => {
          const current = previous.followUps || [];
          const next = followUpEditingId
            ? current.map(item => String(item._id) === followUpEditingId ? response.data.activity : item)
            : [...current, response.data.activity];
          return {
            ...previous,
            followUps: next.sort((left, right) => new Date(left.dueAt) - new Date(right.dueAt))
          };
        });
      }
      setMessage(followUpEditingId
        ? "Follow-up updated in the customer timeline and calendar."
        : "Follow-up scheduled and added to the customer timeline and calendar.");
      closeFollowUpDialog();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The quotation follow-up could not be saved.");
    } finally {
      setFollowUpSaving(false);
    }
  };

  const updateQuotationFollowUp = async (activity, status) => {
    const key = String(activity._id);
    if (followUpUpdatingIds.includes(key)) return;
    setFollowUpUpdatingIds(previous => [...previous, key]);
    setError("");
    try {
      const response = await axios.patch(
        API + "/api/quotations/" + encodeURIComponent(viewing._id) + "/follow-ups/" + encodeURIComponent(activity._id),
        { status }, authConfig
      );
      setViewing(previous => ({
        ...previous,
        followUps: (previous.followUps || []).map(item => String(item._id) === key ? response.data.activity : item)
      }));
      setMessage(status === "completed" ? "Follow-up marked as done." : "Follow-up reopened.");
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The follow-up could not be updated.");
    } finally {
      setFollowUpUpdatingIds(previous => previous.filter(id => id !== key));
    }
  };

  const summaryCards = [
    ["All quotations", summary.total || 0, "bi-file-earmark-text"],
    ["Drafts", summary.draft || 0, "bi-pencil-square"],
    ["Sent", summary.sent || 0, "bi-send"],
    ["Viewed", summary.viewed || 0, "bi-eye"],
    ["Awaiting reply", summary.pendingResponse || 0, "bi-hourglass-split"],
    ["Needs revision", summary.customerChangeRequests || 0, "bi-chat-left-text"],
    ["Accepted", summary.accepted || 0, "bi-check-circle"],
    ["Rejected", summary.rejected || 0, "bi-x-circle"],
    ["Expired", summary.expired || 0, "bi-calendar-x"],
    ["Converted", summary.converted || 0, "bi-arrow-left-right"],
    ["Expiring soon", summary.approachingExpiry || 0, "bi-alarm"],
    ["Follow-ups due", summary.followUpsDue || 0, "bi-bell"],
    ["Overdue follow-ups", summary.overdueFollowUps || 0, "bi-calendar2-x"],
    ["Quoted value", money(summary.quotedValue), "bi-currency-rupee"],
    ["Accepted value", money(summary.acceptedValue), "bi-graph-up-arrow"]
  ];

  if (designingQuote && designDraft) {
    return (
      <InvoicePrintBuilder
        key={designingQuote._id}
        design={designDraft}
        onChange={setDesignDraft}
        onSave={saveQuotationDesign}
        onClose={closeQuotationDesign}
        saving={designSaving}
        saveError={designSaveError}
        documentType="quotation"
        builderTitle="Quotation design builder"
        builderSubtitle="Arrange your business, customer, items and quotation details. This layout is saved only to this quotation."
        fieldGroupsOverride={QUOTATION_DESIGN_FIELD_GROUPS}
        sampleValuesOverride={buildQuotationDesignerSampleValues(designingQuote)}
        previewRecordsEndpoint="/api/order/quotation-design/preview-records"
        previewDetailBaseUrl="/api/order/quotation-design/preview"
        samplePreviewEndpoint="/api/order/sample-quotation-design-preview"
        recordPreviewBaseUrl="/api/order"
        recordPreviewPathSuffix="/quotation-design-preview"
      />
    );
  }
  if (printing) return <PrintQuotation quote={printing} onClose={() => setPrinting(null)} />;

  return (
    <div className="quotation-page container-fluid px-0">
      <BusinessPageHeader
        eyebrow="SALES WORKSPACE"
        title="Quotations"
        description="Prepare clear proposals, follow customer decisions and keep every draft in one place."
        className="mb-3"
      >
        <button type="button" className="btn btn-primary" onClick={openNew} disabled={!settingsLoaded || settingsLoading} title={!settingsLoaded ? "Quotation defaults are still loading. Retry settings if this takes too long." : undefined}>
          <i className="bi bi-plus-lg me-2" aria-hidden="true"/>New quotation
        </button>
      </BusinessPageHeader>

      {message && <div className="alert alert-success py-2" role="status">{message}</div>}
      {error && !editorOpen && <div className="alert alert-danger py-2" role="alert">{error}</div>}

      {!editorOpen ? (
        <>
          <QuotationReminderDashboard
            apiBase={API}
            authConfig={authConfig}
            onOpenQuotation={openView}
            refreshToken={reminderQueueRefresh}
          />

      <div className="quotation-summary-grid">
            {summaryCards.map(([label, value, icon]) => (
              <div className="quotation-summary-card" key={label}>
                <span className="quotation-summary-icon"><i className={"bi " + icon} aria-hidden="true"/></span>
                <div><small>{label}</small><strong>{value}</strong></div>
              </div>
            ))}
          </div>

          {reportsOpen && <QuotationAnalyticsPanel apiBase={API} authConfig={authConfig} fromDate={dateFrom} toDate={dateTo}/>}
          <section className="quotation-list-panel">
            <div className="quotation-list-heading">
              <div><h2>All quotations</h2><p>Search proposals and keep track of the next action.</p></div>
              <div className="quotation-list-heading-actions">
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm"
                  onClick={settingsLoaded ? openSettings : loadQuotationSettings}
                  disabled={loading || settingsSaving || settingsLoading}
                  aria-label={settingsLoaded ? "Open quotation settings" : settingsLoadError ? "Retry loading quotation settings" : "Loading quotation settings"}
                >
                  <i className={"bi " + (settingsLoaded ? "bi-gear" : settingsLoading ? "bi-arrow-repeat" : settingsLoadError ? "bi-arrow-clockwise" : "bi-gear") + " me-1"} aria-hidden="true"/>
                  {settingsLoaded ? "Settings" : settingsLoading ? "Loading settings…" : settingsLoadError ? "Retry settings" : "Settings"}
                </button>
                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setReportsOpen(value => !value)} aria-expanded={reportsOpen}>
                  <i className="bi bi-graph-up me-1" aria-hidden="true"/>{reportsOpen ? "Hide report" : "Performance"}
                </button>
                <button type="button" className="btn btn-outline-primary btn-sm" onClick={exportQuotations} disabled={loading || exporting}>
                  {exporting
                    ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true"/>Exporting…</>
                    : <><i className="bi bi-file-earmark-excel me-1" aria-hidden="true"/>Export Excel</>}
                </button>
                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={refresh} disabled={loading || exporting}>
                  <i className="bi bi-arrow-clockwise me-1" aria-hidden="true"/>Refresh
                </button>
              </div>
            </div>
            <div className="row g-2 mb-3">
              <div className="col-12 col-md-6">
                <div className="input-group">
                  <span className="input-group-text bg-white"><i className="bi bi-search" aria-hidden="true"/></span>
                  <input className="form-control" type="search" value={search} placeholder="Search quotation, customer, subject or item" onChange={event => { setSearch(event.target.value); setPage(1); }}/>
                  {search && <button type="button" className="btn btn-light border" onClick={() => setSearch("")}>Clear</button>}
                </div>
              </div>
              <div className="col-12 col-md-3">
                <select className="form-select" value={status} onChange={event => { setStatus(event.target.value); if (event.target.value && !["Sent", "Viewed"].includes(event.target.value)) setChangeRequestsOnly(false); setPage(1); }} aria-label="Filter by quotation status">
                  <option value="">All statuses</option>
                  {["Draft", "Sent", "Viewed", "Accepted", "Rejected", "Expired", "Cancelled", "Converted"].map(value => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div className="col-12 col-md-3">
                <select className="form-select" value={clientFilter} onChange={event => { setClientFilter(event.target.value); setPage(1); }} aria-label="Filter by customer">
                  <option value="">All customers</option>
                  {clients.map(client => <option key={client._id} value={client._id}>{client.companyName || client.name}</option>)}
                </select>
              </div>
              <div className="col-6 col-md-3"><label className="form-label small" htmlFor="quotation-from-date">From date</label><input id="quotation-from-date" className="form-control" type="date" value={dateFrom} onChange={event => { setDateFrom(event.target.value); setPage(1); }}/></div>
              <div className="col-6 col-md-3"><label className="form-label small" htmlFor="quotation-to-date">To date</label><input id="quotation-to-date" className="form-control" type="date" value={dateTo} onChange={event => { setDateTo(event.target.value); setPage(1); }}/></div>
              <div className="col-12">
                <button
                  type="button"
                  className={"btn btn-sm " + (changeRequestsOnly ? "btn-primary" : "btn-outline-primary")}
                  onClick={() => {
                    if (!changeRequestsOnly) setStatus("");
                    setChangeRequestsOnly(previous => !previous);
                    setPage(1);
                  }}
                  aria-pressed={changeRequestsOnly}
                  aria-label="Filter quotations with customer change requests"
                >
                  <i className="bi bi-chat-left-text me-1" aria-hidden="true"/>
                  Needs revision
                  <span className="quotation-change-request-count">{summary.customerChangeRequests || 0}</span>
                </button>
                {changeRequestsOnly && <small className="quotation-change-request-filter-hint">Showing current sent or viewed quotations awaiting your response to a customer change request.</small>}
              </div>
            </div>
            {exportProgress && <div className="quotation-export-progress" role="status">
              <div className="quotation-export-progress-label"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>{exportProgress}</div>
              <div className="progress quotation-export-progress-track" role="progressbar" aria-label="Quotation export progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={exportProgressPercent}>
                <div className="progress-bar" style={{ width: exportProgressPercent + "%" }}/>
              </div>
            </div>}

            {loading ? <div className="quotation-empty"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Loading quotations…</div>
              : quotations.length ? (
                <>
                  <div className="table-responsive quotation-table-wrap">
                    <table className="table align-middle quotation-table">
                      <thead><tr><th>Quotation</th><th>Customer</th><th>Date</th><th>Valid until</th><th className="text-end">Amount</th><th>Status</th><th className="text-end">Actions</th></tr></thead>
                      <tbody>{quotations.map(quote => (
                        <tr key={quote._id}>
                          <td><button type="button" className="quotation-link-button" onClick={() => openView(quote)}>{quote.quoteNumber}</button><small>{quote.subject || "—"}</small></td>
                          <td><strong>{quote.customerSnapshot?.displayName || "—"}</strong><small>{quote.customerSnapshot?.phone || quote.customerSnapshot?.email || ""}</small></td>
                          <td>{dateText(quote.quoteDate)}</td>
                          <td>{dateText(quote.expiryDate)}</td>
                          <td className="text-end fw-semibold">{money(quote.grandTotal)}</td>
                          <td><span className={statusClass(quote.status)}>{quote.status}</span>{["Sent", "Viewed"].includes(quote.status) && quote.revisionRequests?.length > 0 && <small className="quotation-change-request-badge"><i className="bi bi-chat-left-text me-1" aria-hidden="true"/>Needs revision · {quote.revisionRequests.length}</small>}</td>
                          <td>
                            <div className="quotation-row-actions">
                              <button type="button" className="btn btn-sm btn-light border" title="View quotation" onClick={() => openView(quote)}><i className="bi bi-eye" aria-hidden="true"/></button>
                              <button type="button" className="btn btn-sm btn-light border" title="Duplicate" onClick={() => duplicateQuote(quote)}><i className="bi bi-copy" aria-hidden="true"/></button>
                              {quote.status === "Draft" && <button type="button" className="btn btn-sm btn-light border" title="Edit draft" onClick={() => openEdit(quote)}><i className="bi bi-pencil" aria-hidden="true"/></button>}
                              <button type="button" className="btn btn-sm btn-light border" title="Print / Save PDF" onClick={() => setPrinting(quote)}><i className="bi bi-printer" aria-hidden="true"/></button>
                            </div>
                          </td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                  <div className="quotation-pagination">
                    <span>Page {page} of {totalPages}</span>
                    <div><button type="button" className="btn btn-sm btn-outline-secondary" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" className="btn btn-sm btn-outline-secondary" disabled={page >= totalPages} onClick={() => setPage(value => value + 1)}>Next</button></div>
                  </div>
                </>
              ) : (
                <div className="quotation-empty-state">
                  <span><i className="bi bi-file-earmark-text" aria-hidden="true"/></span>
                  <h3>{changeRequestsOnly ? "No customer change requests need attention" : search || status ? "No matching quotations" : "Your quotation workspace is ready"}</h3>
                  <p>{changeRequestsOnly ? "New requests will appear here while the quotation is current and awaiting a customer decision." : search || status ? "Try another search or clear the status filter." : "Create your first proposal and keep customer pricing separate from invoices and payments."}</p>
                  {!search && !status && !changeRequestsOnly && <button type="button" className="btn btn-primary" onClick={openNew}>Create your first quotation</button>}
                </div>
              )}
          </section>
        </>
      ) : (
        <form className="quotation-editor" onSubmit={saveQuotation}>
          <div className="quotation-editor-topbar">
            <div><small>{editingId ? "EDIT DRAFT" : "NEW PROPOSAL"}</small><h2>{editingId ? "Edit quotation" : "Create quotation"}</h2><p>Fill in the customer, items and proposal details. You can save this as a draft.</p></div>
            <div className="quotation-editor-actions">
              <button type="button" className="btn btn-light border" onClick={() => setEditorOpen(false)} disabled={saving}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Saving…</> : "Save draft"}</button>
            </div>
          </div>
          {error && <div className="alert alert-danger py-2" role="alert">{error}</div>}
          <section className="quotation-editor-section">
            <div className="quotation-section-title"><span>01</span><div><h3>Customer and proposal</h3><p>Choose a saved customer or add one without leaving this page.</p></div></div>
            <div className="row g-3">
              <div className="col-12 col-lg-6">
                <label className="form-label">Customer <span className="text-danger">*</span></label>
                <InvoiceCustomerPicker
                  field={{ label: "Customer" }}
                  clients={clients}
                  required
                  documentLabel="quotation"
                  selectedClientId={form.clientId}
                  selectedLabel={form.customer.companyName}
                  onSelect={chooseCustomer}
                  onCreateCustomer={createCustomer}
                />
              </div>
              <div className="col-12 col-lg-6"><label className="form-label">Subject / title</label><input className="form-control" value={form.subject} onChange={event => setForm(previous => ({ ...previous, subject: event.target.value }))} placeholder="e.g. Office furniture supply"/></div>
              <div className="col-12 col-sm-6 col-lg-3"><label className="form-label">Quotation date</label><input className="form-control" type="date" value={form.quoteDate} onChange={event => setForm(previous => ({ ...previous, quoteDate: event.target.value }))} required/></div>
              <div className="col-12 col-sm-6 col-lg-3"><label className="form-label">Valid for (days)</label><input className="form-control" type="number" min="1" max="365" value={form.validityDays} onChange={event => setForm(previous => ({ ...previous, validityDays: event.target.value, expiryDate: "" }))}/></div>
              <div className="col-12 col-sm-6 col-lg-3"><label className="form-label">Expiry date (optional)</label><input className="form-control" type="date" value={form.expiryDate} onChange={event => setForm(previous => ({ ...previous, expiryDate: event.target.value }))}/></div>
              <div className="col-12 col-sm-6 col-lg-3"><label className="form-label">Reference no.</label><input className="form-control" value={form.referenceNumber} onChange={event => setForm(previous => ({ ...previous, referenceNumber: event.target.value }))} placeholder="Customer reference"/></div>
              <div className="col-12 col-md-4"><label className="form-label">Payment terms</label><select className="form-select" value={form.paymentTerms} onChange={event => setForm(previous => ({ ...previous, paymentTerms: event.target.value }))}><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option><option value="Advance">Pay in advance</option></select></div>
              <div className="col-12 col-md-4"><label className="form-label">Project / job reference</label><input className="form-control" value={form.projectReference} onChange={event => setForm(previous => ({ ...previous, projectReference: event.target.value }))}/></div>
              <div className="col-12 col-md-4"><label className="form-label">Enquiry reference</label><input className="form-control" value={form.enquiryReference} onChange={event => setForm(previous => ({ ...previous, enquiryReference: event.target.value }))}/></div>
              <div className="col-12 col-md-6"><label className="form-label">Contact person</label><input className="form-control" value={form.customer.contactName} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, contactName: event.target.value, customerName: event.target.value } }))} placeholder="Contact name"/></div>
              <div className="col-12 col-md-6"><label className="form-label">Email address</label><input className="form-control" type="email" value={form.customer.email} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, email: event.target.value } }))}/></div>
              <div className="col-12 col-md-6"><label className="form-label">Phone number</label><input className="form-control" type="tel" value={form.customer.phone} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, phone: event.target.value } }))}/></div>
              <div className="col-12 col-md-6"><label className="form-label">GSTIN</label><input className="form-control" value={form.customer.gstNumber} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, gstNumber: event.target.value.toUpperCase() } }))} maxLength="15"/></div>
              <div className="col-12 col-sm-4"><label className="form-label">State</label><input className="form-control" value={form.customer.state} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, state: event.target.value } }))}/></div>
              <div className="col-12 col-sm-4"><label className="form-label">City</label><input className="form-control" value={form.customer.city} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, city: event.target.value } }))}/></div>
              <div className="col-12 col-sm-4"><label className="form-label">PIN code</label><input className="form-control" value={form.customer.pinCode} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, pinCode: event.target.value } }))}/></div>
              <div className="col-12 col-md-6"><label className="form-label">Billing address</label><textarea className="form-control" rows="2" value={form.customer.billingAddress} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, billingAddress: event.target.value } }))}/></div>
              <div className="col-12 col-md-6"><label className="form-label">Delivery address</label><textarea className="form-control" rows="2" value={form.customer.shippingAddress} onChange={event => setForm(previous => ({ ...previous, customer: { ...previous.customer, shippingAddress: event.target.value } }))}/></div>
            </div>
          </section>

          <section className="quotation-editor-section">
            <div className="quotation-section-title"><span>02</span><div><h3>Products and services</h3><p>Search your saved products or enter a custom item. Changes here apply only to this quotation; saved product details stay untouched.</p></div></div>
            <div className="quotation-item-list">
              {form.items.map((item, index) => (
                <div className="quotation-item-card" key={index}>
                  <div className="quotation-item-card-heading"><strong>Item {index + 1}</strong><button type="button" className="btn btn-sm btn-link text-danger" disabled={form.items.length === 1} onClick={() => setForm(previous => ({ ...previous, items: previous.items.filter((_, itemIndex) => itemIndex !== index) }))}>Remove</button></div>
                  <div className="row g-2">
                    <div className="col-12 col-lg-5"><label className="form-label">Product or service</label><InvoiceProductPicker id={"quotation-product-" + index} label="Product or service" value={item.productId} records={products} onSearch={productSearch} onSelect={product => chooseProduct(index, product)}/></div>
                    <div className="col-12 col-lg-7"><label className="form-label">Description</label><input className="form-control" value={item.name} onChange={event => updateItem(index, "name", event.target.value)} placeholder="Enter item or service name" required/></div>
                    <div className="col-12"><label className="form-label">Additional details</label><input className="form-control" value={item.description} onChange={event => updateItem(index, "description", event.target.value)} placeholder="Specification, size, scope or description"/></div>
                    <div className="col-6 col-md-2"><label className="form-label">HSN / SAC</label><input className="form-control" value={item.hsnSac} onChange={event => updateItem(index, "hsnSac", event.target.value)}/></div>
                    <div className="col-6 col-md-2"><label className="form-label">Unit</label><input className="form-control" value={item.qtyUnit} onChange={event => updateItem(index, "qtyUnit", event.target.value)} placeholder="PCS"/></div>
                    <div className="col-6 col-md-2"><label className="form-label">Quantity</label><input className="form-control" type="number" min="0" step="0.001" value={item.quantity} onChange={event => updateItem(index, "quantity", event.target.value)} required/></div>
                    <div className="col-6 col-md-3"><label className="form-label">Rate (₹)</label><input className="form-control" type="number" min="0" step="0.01" value={item.unitPrice} onChange={event => updateItem(index, "unitPrice", event.target.value)} required/></div>
                    <div className="col-12 col-md-3"><label className="form-label">Line amount</label><div className="quotation-line-amount">{money((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))}</div></div>
                  </div>
                </div>
              ))}
            </div>
            <button type="button" className="btn btn-outline-primary" onClick={() => setForm(previous => ({ ...previous, items: [...previous.items, blankItem()] }))}><i className="bi bi-plus-lg me-2" aria-hidden="true"/>Add another item</button>
          </section>

          <section className="quotation-editor-section">
            <div className="quotation-section-title"><span>03</span><div><h3>Pricing and taxes</h3><p>These are proposal values only. Saving a quotation does not post an invoice or collect payment.</p></div></div>
            <div className="row g-3">
              <div className="col-6 col-md-3"><label className="form-label">Discount (%)</label><input className="form-control" type="number" min="0" max="100" step="0.01" value={form.discountRate} onChange={event => setForm(previous => ({ ...previous, discountRate: event.target.value }))}/></div>
              <div className="col-6 col-md-3"><label className="form-label">GST (%)</label><input className="form-control" type="number" min="0" max="100" step="0.01" value={form.taxPercentage} onChange={event => setForm(previous => ({ ...previous, taxPercentage: event.target.value }))}/></div>
              <div className="col-6 col-md-3"><label className="form-label">Shipping (₹)</label><input className="form-control" type="number" min="0" step="0.01" value={form.shippingCharges} onChange={event => setForm(previous => ({ ...previous, shippingCharges: event.target.value }))}/></div>
              <div className="col-6 col-md-3"><label className="form-label">Other charges (₹)</label><input className="form-control" type="number" min="0" step="0.01" value={form.otherCharges} onChange={event => setForm(previous => ({ ...previous, otherCharges: event.target.value }))}/></div>
            </div>
            <div className="quotation-total-preview">
              <div><span>Subtotal</span><strong>{money(totals.subtotal)}</strong></div>
              <div><span>Discount</span><strong>− {money(totals.discount)}</strong></div>
              <div><span>Taxable value</span><strong>{money(totals.taxable)}</strong></div>
              <div><span>GST (preview)</span><strong>{money(totals.tax)}</strong></div>
              {totals.shippingCharges > 0 && <div><span>Shipping charges</span><strong>{money(totals.shippingCharges)}</strong></div>}
              {totals.otherCharges > 0 && <div><span>Other charges</span><strong>{money(totals.otherCharges)}</strong></div>}
              <div><span>Round-off</span><strong>{money(totals.roundOff)}</strong></div>
              <div className="quotation-total-grand"><span>Quotation total</span><strong>{money(totals.total)}</strong></div>
            </div>
          </section>

          <section className="quotation-editor-section">
            <div className="quotation-section-title"><span>04</span><div><h3>Notes and terms</h3><p>Keep internal notes separate from anything your customer will see.</p></div></div>
            <div className="row g-3">
              <div className="col-12 col-md-6"><label className="form-label">Customer-facing notes</label><textarea className="form-control" rows="3" value={form.customerNotes} onChange={event => setForm(previous => ({ ...previous, customerNotes: event.target.value }))} placeholder="Delivery, scope or other customer information"/></div>
              <div className="col-12 col-md-6"><label className="form-label">Internal notes (not printed)</label><textarea className="form-control" rows="3" value={form.internalNotes} onChange={event => setForm(previous => ({ ...previous, internalNotes: event.target.value }))} placeholder="Notes for your team only"/></div>
              <div className="col-12"><label className="form-label">Terms and conditions (one per line)</label><textarea className="form-control" rows="4" value={(form.termsAndConditions || []).join("\n")} onChange={event => setForm(previous => ({ ...previous, termsAndConditions: event.target.value.split("\n").map(value => value.trim()).filter(Boolean) }))} placeholder={"Payment terms\nDelivery schedule\nWarranty details"}/></div>
              <div className="col-12 col-md-6">
                <div className="form-check mt-2">
                  <input id="quotation-show-signature" className="form-check-input" type="checkbox" checked={form.showSignature === true} onChange={event => setForm(previous => ({ ...previous, showSignature: event.target.checked }))}/>
                  <label className="form-check-label" htmlFor="quotation-show-signature">Include an authorised signatory block</label>
                </div>
                <small className="quotation-settings-help">Uses the signatory name saved in your business profile. Add a handwritten signature separately if required.</small>
              </div>
              <div className="col-12 col-md-6">
                <label className="form-label" htmlFor="quotation-signature-label">Signatory label</label>
                <input id="quotation-signature-label" className="form-control" type="text" maxLength={80} value={form.signatureLabel || "Authorized Signatory"} disabled={!form.showSignature} onChange={event => setForm(previous => ({ ...previous, signatureLabel: event.target.value }))}/>
              </div>
            </div>
          </section>
          <section className="quotation-editor-section quotation-template-section">
            <div className="quotation-section-title"><span>05</span><div><h3>Choose a quotation design</h3><p>Start with a professionally designed layout for your industry. You can still change the paper size below.</p></div></div>
            <div className="quotation-template-gallery" role="group" aria-label="Quotation design">
              {QUOTATION_DESIGN_PRESETS.map(preset => (
                <button
                  key={preset.key}
                  type="button"
                  aria-pressed={(form.documentTemplate || "modern-business") === preset.key}
                  className={"quotation-template-card" + ((form.documentTemplate || "modern-business") === preset.key ? " is-selected" : "")}
                  style={{
                    "--quotation-template-accent": preset.accent,
                    "--quotation-template-deep": preset.deep,
                    "--quotation-template-soft": preset.soft,
                    "--quotation-template-border": preset.border
                  }}
                  onClick={() => setForm(previous => ({
                    ...previous,
                    documentTemplate: preset.key,
                    pageSize: preset.pageSize,
                    orientation: preset.orientation
                  }))}
                >
                  <span className={"quotation-template-card-preview quotation-template-preview-" + preset.header}>
                    <span className="quotation-template-preview-brand"/>
                    <span className="quotation-template-preview-meta"/>
                    <span className="quotation-template-preview-table"><i/><i/><i/></span>
                    <span className="quotation-template-preview-total"/>
                  </span>
                  <span className="quotation-template-card-copy">
                    <strong>{preset.name}</strong>
                    <small>{preset.category}</small>
                  </span>
                  <span className="quotation-template-selected"><i className="bi bi-check2-circle" aria-hidden="true"/></span>
                </button>
              ))}
            </div>
            <div className="quotation-template-current">
              <i className="bi bi-palette2" aria-hidden="true"/>
              <span><strong>{getQuotationTemplatePreset(form.documentTemplate).name}</strong> — {getQuotationTemplatePreset(form.documentTemplate).description} The print layout uses this design’s colours and item columns.</span>
            </div>
          </section>
          <section className="quotation-editor-section quotation-page-setup-section">
            <div className="quotation-section-title"><span>06</span><div><h3>Page setup</h3><p>Choose the paper size and page orientation for print and Save as PDF.</p></div></div>
            <div className="row g-3">
              <div className="col-12 col-sm-6">
                <label className="form-label" htmlFor="quotation-page-size">Paper size</label>
                <select id="quotation-page-size" className="form-select" value={form.pageSize || "A4"} onChange={event => setForm(previous => ({ ...previous, pageSize: event.target.value }))}>
                  <option value="A4">A4 · 210 × 297 mm</option>
                  <option value="A5">A5 · 148 × 210 mm</option>
                </select>
              </div>
              <div className="col-12 col-sm-6">
                <label className="form-label" htmlFor="quotation-page-orientation">Page orientation</label>
                <select id="quotation-page-orientation" className="form-select" value={form.orientation || "portrait"} onChange={event => setForm(previous => ({ ...previous, orientation: event.target.value }))}>
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </div>
              <div className="col-12">
                <div className="quotation-page-setup-hint"><i className="bi bi-printer" aria-hidden="true"/><span>Print preview and Save as PDF will use <strong>{form.pageSize || "A4"} {form.orientation || "portrait"}</strong>. Customer quotations keep this setting when a new revision is created.</span></div>
              </div>
            </div>
          </section>
          <div className="quotation-editor-footer">
            <span>The quotation number is assigned when you save, and the totals are checked automatically.</span>
            <div className="d-flex gap-2"><button type="button" className="btn btn-light border" onClick={() => setEditorOpen(false)} disabled={saving}>Cancel</button><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save draft"}</button></div>
          </div>
        </form>
      )}

      {viewing && (
        <div className="quotation-detail-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setViewing(null); }}>
          <section className="quotation-detail-panel" role="dialog" aria-modal="true" aria-labelledby="quotation-detail-title">
            <div className="quotation-detail-header"><div><small>QUOTATION DETAILS</small><h2 id="quotation-detail-title">{viewing.quoteNumber}</h2><div className="d-flex align-items-center flex-wrap gap-2"><span className={statusClass(viewing.status)}>{viewing.status}</span><span className="quotation-version-label">Version {Number(viewing.revisionNumber || 0) + 1}{viewing.isCurrentRevision === false ? " · Superseded" : " · Current"}</span></div></div><button type="button" className="btn btn-light border" onClick={() => setViewing(null)} aria-label="Close details"><i className="bi bi-x-lg" aria-hidden="true"/></button></div>
            <div className="quotation-detail-body">
              <div className="quotation-detail-customer"><small>Customer</small><strong>{viewing.customerSnapshot?.displayName}</strong><span>{viewing.customerSnapshot?.phone || viewing.customerSnapshot?.email || ""}</span><span>{viewing.subject || "No subject"}</span>{viewing.emailDeliveryStatus && <span className="quotation-email-status">Email delivery: {viewing.emailDeliveryStatus}{viewing.emailSentAt ? " · " + dateText(viewing.emailSentAt) : ""}</span>}{viewing.publicAccessTokenIssuedAt && <span className="quotation-email-status">Customer link: {viewing.publicAccessTokenRevokedAt ? "Revoked" : viewing.publicAccessTokenExpiresAt && new Date(viewing.publicAccessTokenExpiresAt).getTime() <= Date.now() ? "Expired" : "Active until " + dateText(viewing.publicAccessTokenExpiresAt)}</span>}{Number(viewing.publicViewCount || 0) > 0 && <span className="quotation-email-status">First viewed {viewing.publicViewedAt ? dateText(viewing.publicViewedAt) : "—"} · {Number(viewing.publicViewCount || 0)} opens</span>}</div>
              <div className="row g-2 my-3"><div className="col-6"><small>Quotation date</small><strong>{dateText(viewing.quoteDate)}</strong></div><div className="col-6"><small>Valid until</small><strong>{dateText(viewing.expiryDate)}</strong></div><div className="col-12"><small>Quotation value</small><strong className="quotation-detail-value">{money(viewing.grandTotal)}</strong></div></div>
              <div className="table-responsive"><table className="table table-sm"><thead><tr><th>Item</th><th className="text-end">Qty</th><th className="text-end">Amount</th></tr></thead><tbody>{(viewing.items || []).map((item, index) => <tr key={item._id || index}><td>{item.name}{item.description && <small className="d-block text-secondary">{item.description}</small>}</td><td className="text-end">{item.quantity} {item.qtyUnit}</td><td className="text-end">{money(item.amount)}</td></tr>)}</tbody></table></div>
              <section className="quotation-detail-financials" aria-label="Quotation price breakdown">
                <div><span>Subtotal</span><strong>{money(viewing.subTotal)}</strong></div>
                <div><span>Discount</span><strong>− {money(viewing.discountAmount)}</strong></div>
                <div><span>Taxable value</span><strong>{money(viewing.taxableValue)}</strong></div>
                {viewing.isInterStateSupply
                  ? <div><span>IGST ({viewing.taxPercentage}%)</span><strong>{money(viewing.igstAmount)}</strong></div>
                  : <><div><span>CGST ({Number(viewing.taxPercentage || 0) / 2}%)</span><strong>{money(viewing.cgstAmount)}</strong></div><div><span>SGST ({Number(viewing.taxPercentage || 0) / 2}%)</span><strong>{money(viewing.sgstAmount)}</strong></div></>}
                {Number(viewing.shippingCharges || 0) > 0 && <div><span>Shipping charges</span><strong>{money(viewing.shippingCharges)}</strong></div>}
                {Number(viewing.otherCharges || 0) > 0 && <div><span>Other charges</span><strong>{money(viewing.otherCharges)}</strong></div>}
                {Number(viewing.roundOff || 0) !== 0 && <div><span>Round-off</span><strong>{money(viewing.roundOff)}</strong></div>}
                <div className="quotation-detail-financial-total"><span>Quotation total</span><strong>{money(viewing.grandTotal)}</strong></div>
              </section>
              {viewing.customerNotes && <div className="quotation-internal-note"><strong>Customer-facing notes</strong><p>{viewing.customerNotes}</p></div>}
              {!!viewing.termsAndConditions?.length && <div className="quotation-internal-note"><strong>Terms and conditions</strong><ol>{viewing.termsAndConditions.map((term, index) => <li key={index}>{term}</li>)}</ol></div>}
              {viewing.internalNotes && <div className="quotation-internal-note"><strong>Internal note</strong><p>{viewing.internalNotes}</p></div>}
              <section className="quotation-revision-history"><div className="quotation-revision-heading"><strong>Version history</strong><div className="quotation-revision-heading-actions">{previousRevision && <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setRevisionComparisonOpen(true)}>Compare with previous</button>}{revisionLoading && <span className="spinner-border spinner-border-sm" aria-label="Loading versions"/>}</div></div>{!revisionLoading && revisions.map(item => <button type="button" className={"quotation-revision-row" + (String(item._id) === String(viewing._id) ? " is-active" : "")} key={item._id} onClick={() => openView(item)}><span className="quotation-revision-number">V{Number(item.revisionNumber || 0) + 1}</span><span className="quotation-revision-copy"><b>{item.quoteNumber}</b><small>{dateText(item.quoteDate)} · {item.status}{item.revisionReason ? " · " + item.revisionReason : ""}</small></span>{item.isCurrentRevision && <span className="quotation-revision-current">Current</span>}</button>)}{!revisionLoading && !revisions.length && <small className="text-secondary">No previous versions.</small>}</section>
              <section className="quotation-follow-up-panel">
                <div className="quotation-follow-up-heading">
                  <div><strong>Customer follow-ups</strong><small>Schedule the next conversation and keep it visible in the customer timeline and calendar.</small></div>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => startFollowUp(viewing)} disabled={!viewing.clientId || viewing.isCurrentRevision === false || !["Draft", "Sent", "Viewed"].includes(viewing.status)}>
                    <i className="bi bi-calendar-plus me-1" aria-hidden="true"/>Schedule follow-up
                  </button>
                </div>
                {(viewing.followUps || []).length ? <div className="quotation-follow-up-list">
                  {(viewing.followUps || []).map(activity => {
                    const overdue = activity.status === "open" && activity.dueAt && new Date(activity.dueAt).getTime() < Date.now();
                    const updating = followUpUpdatingIds.includes(String(activity._id));
                    return <article className="quotation-follow-up-item" key={activity._id}>
                      <div className="quotation-follow-up-copy">
                        <strong>{activity.subject}</strong>
                        {activity.description && <p>{activity.description}</p>}
                        <small className={overdue ? "is-overdue" : ""}>{overdue ? "Overdue · " : activity.status === "completed" ? "Completed · " : activity.status === "cancelled" ? "Cancelled · " : "Due · "}{dateTimeText(activity.dueAt)}</small>
                      </div>
                      <div className="quotation-follow-up-actions">
                        {activity.relatedCalendarEventId && <button type="button" className="btn btn-sm btn-light border" onClick={() => { setViewing(null); navigate("/calendar?openEvent=" + encodeURIComponent(activity.relatedCalendarEventId)); }}>Calendar</button>}
                        {activity.status !== "cancelled" && ["Draft", "Sent", "Viewed"].includes(viewing.status) && <>
                          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => editFollowUp(activity)} disabled={updating}>Edit</button>
                          <button type="button" className={"btn btn-sm " + (activity.status === "completed" ? "btn-light border" : "btn-outline-success")} disabled={updating} onClick={() => updateQuotationFollowUp(activity, activity.status === "completed" ? "open" : "completed")}>{updating ? "Saving…" : activity.status === "completed" ? "Reopen" : "Mark done"}</button>
                        </>}
                      </div>
                    </article>;
                  })}
                </div> : <p className="quotation-follow-up-empty">No follow-ups scheduled for this quotation yet.</p>}
              </section>
              {["Sent", "Viewed"].includes(viewing.status) && viewing.isCurrentRevision !== false && (
                <section className="quotation-follow-up-panel quotation-email-reminder-panel">
                  <div className="quotation-follow-up-heading">
                    <div>
                      <strong>Automatic customer email</strong>
                      <small>Send the saved quotation PDF by email at a chosen date and time.</small>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary"
                      onClick={() => openEmailReminderDialog(viewing)}
                      disabled={emailReminderSaving || viewing.emailDeliveryStatus === "Sending" || viewing.emailReminder?.status === "Sending" || !viewing.customerSnapshot?.email}
                    >
                      <i className="bi bi-envelope-clock me-1" aria-hidden="true"/>
                      {viewing.emailReminder?.status === "Pending" ? "Reschedule" : "Schedule email"}
                    </button>
                  </div>
                  {viewing.emailReminder ? (
                    <article className="quotation-follow-up-item">
                      <div className="quotation-follow-up-copy">
                        <strong>{viewing.emailReminder.status === "Pending" ? "Reminder scheduled" : "Reminder " + String(viewing.emailReminder.status || "").toLowerCase()}</strong>
                        <small>{dateTimeText(viewing.emailReminder.dueAt)} · {viewing.emailReminder.recipient || viewing.customerSnapshot?.email}</small>
                        {viewing.emailReminder.sentAt && <small>Accepted by email server {dateTimeText(viewing.emailReminder.sentAt)}</small>}
                        {viewing.emailReminder.lastError && <p className="text-danger mb-0">{viewing.emailReminder.lastError}</p>}
                        {viewing.emailReminder.status === "Needs review" && <small>Check the sender’s Sent folder and the customer’s mailbox before scheduling another attempt.</small>}
                      </div>
                      {viewing.emailReminder.status === "Pending" && (
                        <div className="quotation-follow-up-actions">
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => cancelScheduledEmailReminder(viewing)} disabled={emailReminderSaving}>
                            {emailReminderSaving ? "Saving…" : "Cancel reminder"}
                          </button>
                        </div>
                      )}
                    </article>
                  ) : (
                    <p className="quotation-follow-up-empty">No automatic email reminder is scheduled.</p>
                  )}
                  {!viewing.customerSnapshot?.email && <small className="text-danger">Add an email address to the customer’s saved details to schedule an email reminder.</small>}
                </section>
              )}
              {!!viewing.statusHistory?.length && <div className="quotation-history"><strong>Activity</strong>{viewing.statusHistory.slice().reverse().map((item, index) => <div key={index}><span className="quotation-history-dot"/><span><b>{item.status}</b><small>{dateText(item.timestamp)} · {item.note || ""}</small></span></div>)}</div>}
              {!!viewing.revisionRequests?.length && <div className="quotation-history quotation-revision-requests"><strong>Customer change requests</strong>{viewing.revisionRequests.slice().reverse().map((item, index) => <div key={index}><span className="quotation-history-dot"/><span><b>Requested by {item.name || "Customer"}</b><small>{dateTimeText(item.requestedAt)} · {item.note || ""}</small></span></div>)}</div>}
              {!!viewing.sharingHistory?.length && <div className="quotation-history quotation-sharing-history"><strong>Sharing and delivery history</strong>{viewing.sharingHistory.slice().reverse().map((item, index) => <div key={index}><span className="quotation-history-dot"/><span><b>{item.method} · {item.result === "sent" ? "Delivered to mail server" : item.result === "failed" ? "Failed" : "Recorded / needs verification"}</b><small>{dateText(item.recordedAt)}{item.recipient ? " · " + item.recipient : ""}{item.note ? " · " + item.note : ""}</small></span></div>)}</div>}
            </div>
            <div className="quotation-detail-actions">
              {viewing.status === "Draft" && viewing.isCurrentRevision !== false && <button type="button" className="btn btn-outline-primary" onClick={() => openQuotationDesign(viewing)} disabled={viewing.emailDeliveryStatus === "Sending"}><i className="bi bi-magic me-1" aria-hidden="true"/>Customize layout</button>}
              <button type="button" className="btn btn-outline-secondary" onClick={() => setPrinting(viewing)}><i className="bi bi-printer me-1" aria-hidden="true"/>Print / PDF</button>
              <button type="button" className="btn btn-outline-secondary" onClick={() => duplicateQuote(viewing)}><i className="bi bi-copy me-1" aria-hidden="true"/>Duplicate</button>
              {viewing.status === "Draft" && <><button type="button" className="btn btn-outline-secondary" onClick={() => { const q = viewing; setViewing(null); openEdit(q); }} disabled={viewing.emailDeliveryStatus === "Sending"}>Edit</button><button type="button" className="btn btn-primary" onClick={() => startEmailSend(viewing)} disabled={viewing.emailDeliveryStatus === "Sending"}>{viewing.emailDeliveryStatus === "Failed" || viewing.emailDeliveryStatus === "Needs review" ? "Retry email" : "Send email"}</button><button type="button" className="btn btn-outline-secondary" onClick={() => runAction(viewing, "send", { method: "Other" })} disabled={viewing.emailDeliveryStatus === "Sending"}>Mark sent manually</button><button type="button" className="btn btn-outline-danger" onClick={() => runAction(viewing, "delete")} disabled={viewing.emailDeliveryStatus === "Sending"}>Delete draft</button></>}
              {["Draft", "Sent", "Viewed"].includes(viewing.status) && viewing.emailDeliveryStatus === "Sending" && viewing.emailSendingAt && (Date.now() - new Date(viewing.emailSendingAt).getTime() > 120000) && <button type="button" className="btn btn-warning" onClick={() => recoverEmailStatus(viewing)} disabled={emailSending}>Resolve interrupted email</button>}
              {["Sent", "Viewed"].includes(viewing.status) && <><button type="button" className="btn btn-outline-primary" onClick={() => createCustomerLink(viewing)} disabled={publicLinkCreating}><i className="bi bi-link-45deg me-1" aria-hidden="true"/>{publicLinkCreating ? "Creating link…" : "Create customer link"}</button><button type="button" className="btn btn-outline-primary" onClick={() => startEmailSend(viewing, true, true)} disabled={viewing.emailDeliveryStatus === "Sending" || viewing.emailReminder?.status === "Pending" || viewing.emailReminder?.status === "Sending"} title={viewing.emailReminder?.status === "Pending" ? "Cancel the scheduled reminder before sending one immediately." : undefined}><i className="bi bi-envelope-paper me-1" aria-hidden="true"/>Send reminder</button><button type="button" className="btn btn-outline-secondary" onClick={() => startEmailSend(viewing, true)} disabled={viewing.emailDeliveryStatus === "Sending"}>{viewing.emailDeliveryStatus === "Sent" ? "Resend email" : viewing.emailDeliveryStatus === "Needs review" || viewing.emailDeliveryStatus === "Failed" ? "Retry email" : "Send email"}</button><button type="button" className="btn btn-outline-danger" onClick={() => setRejecting(viewing)}>Reject</button><button type="button" className="btn btn-success" onClick={() => runAction(viewing, "accept")}>Mark accepted</button></>}
              {viewing.publicAccessTokenIssuedAt && !viewing.publicAccessTokenRevokedAt && viewing.publicAccessTokenExpiresAt && new Date(viewing.publicAccessTokenExpiresAt).getTime() > Date.now() && <button type="button" className="btn btn-outline-danger" onClick={() => revokeCustomerLink(viewing)} disabled={publicLinkCreating}><i className="bi bi-shield-x me-1" aria-hidden="true"/>{publicLinkCreating ? "Revoking…" : "Revoke customer link"}</button>}
              {viewing.status === "Accepted" && <button type="button" className="btn btn-success" onClick={() => runAction(viewing, "convert")}>Create invoice</button>}
              {viewing.status === "Converted" && viewing.convertedOrderId && <a className="btn btn-success" href={"/orders?openInvoice=" + encodeURIComponent(viewing.convertedOrderId)}>Open invoice</a>}
              {viewing.status !== "Converted" && viewing.status !== "Cancelled" && viewing.isCurrentRevision !== false && <button type="button" className="btn btn-outline-primary" onClick={() => startRevision(viewing)}>Create revision</button>}
              {!["Cancelled", "Converted"].includes(viewing.status) && <button type="button" className="btn btn-light border" onClick={() => { const reason = window.prompt("Why are you cancelling this quotation?"); if (reason?.trim()) runAction(viewing, "cancel", { reason }); }}>Cancel quotation</button>}
            </div>
          </section>
        </div>
      )}

      {emailReminderSource && (
        <div className="quotation-detail-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !emailReminderSaving) setEmailReminderSource(null); }}>
          <form className="quotation-reject-dialog quotation-follow-up-dialog" role="dialog" aria-modal="true" aria-labelledby="quotation-email-reminder-title" onSubmit={submitScheduledEmailReminder}>
            <h2 id="quotation-email-reminder-title">Schedule customer email reminder</h2>
            <p>The customer will receive the saved quotation PDF at the selected time. The quotation status, prices, taxes and terms will not change.</p>
            <div className="quotation-email-sender-note mb-3">To: {emailReminderSource.customerSnapshot?.email || "Customer email not set"}. The reminder uses the server email account. When secure customer links are enabled, a fresh response link is created at send time and replaces the earlier link.</div>
            <label className="form-label" htmlFor="quotation-email-reminder-due">Send reminder on</label>
            <input
              id="quotation-email-reminder-due"
              className="form-control mb-3"
              type="datetime-local"
              value={emailReminderDueAt}
              onChange={event => setEmailReminderDueAt(event.target.value)}
              required
              autoFocus
            />
            <label className="form-label" htmlFor="quotation-email-reminder-message">Personal message (optional)</label>
            <textarea
              id="quotation-email-reminder-message"
              className="form-control mb-3"
              rows={3}
              maxLength={2000}
              value={emailReminderMessage}
              onChange={event => setEmailReminderMessage(event.target.value)}
              placeholder="Add a short follow-up note for the customer."
            />
            <div className="quotation-email-sender-note">The reminder is sent once. Failed or uncertain delivery is not automatically retried; uncertain attempts require checking the sender’s Sent folder first.</div>
            <div className="d-flex justify-content-end gap-2 mt-3">
              <button type="button" className="btn btn-light border" onClick={() => setEmailReminderSource(null)} disabled={emailReminderSaving}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={emailReminderSaving || !emailReminderDueAt || !emailReminderSource.customerSnapshot?.email}>
                {emailReminderSaving ? "Scheduling…" : "Schedule reminder"}
              </button>
            </div>
          </form>
        </div>
      )}
      {followUpSource && (
        <div className="quotation-detail-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !followUpSaving) closeFollowUpDialog(); }}>
          <form className="quotation-reject-dialog quotation-follow-up-dialog" role="dialog" aria-modal="true" aria-labelledby="quotation-follow-up-title" onSubmit={submitFollowUp}>
            <h2 id="quotation-follow-up-title">{followUpEditingId ? "Edit customer follow-up" : "Schedule a customer follow-up"}</h2>
            <p>This reminder will appear in the customer activity timeline and the event calendar.</p>
            <label className="form-label" htmlFor="quotation-follow-up-subject">What should you follow up about?</label>
            <input id="quotation-follow-up-subject" className="form-control mb-3" maxLength={160} value={followUpSubject} onChange={event => setFollowUpSubject(event.target.value)} required autoFocus/>
            <label className="form-label" htmlFor="quotation-follow-up-due">Reminder date and time</label>
            <input id="quotation-follow-up-due" className="form-control mb-3" type="datetime-local" value={followUpDueAt} onChange={event => setFollowUpDueAt(event.target.value)} required/>
            <label className="form-label" htmlFor="quotation-follow-up-description">Details (optional)</label>
            <textarea id="quotation-follow-up-description" className="form-control mb-3" rows={3} maxLength={4000} value={followUpDescription} onChange={event => setFollowUpDescription(event.target.value)} placeholder="Add the question, commitment or next step to remember."/>
            <div className="d-flex justify-content-end gap-2 mt-3">
              <button type="button" className="btn btn-light border" onClick={closeFollowUpDialog} disabled={followUpSaving}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={followUpSaving || !followUpSubject.trim() || !followUpDueAt}>{followUpSaving ? "Saving…" : followUpEditingId ? "Save changes" : "Schedule follow-up"}</button>
            </div>
          </form>
        </div>
      )}
      {settingsOpen && (
        <div className="quotation-detail-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !settingsSaving) setSettingsOpen(false); }}>
          <form className="quotation-reject-dialog quotation-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="quotation-settings-title" onSubmit={saveSettings}>
            <div className="quotation-settings-header">
              <div>
                <span className="quotation-comparison-kicker">BUSINESS DEFAULTS</span>
                <h2 id="quotation-settings-title">Quotation settings</h2>
                <p>Set the numbering format and defaults used when you create a new quotation.</p>
              </div>
              <button type="button" className="btn-close" aria-label="Close settings" onClick={() => setSettingsOpen(false)} disabled={settingsSaving}/>
            </div>
            <section className="quotation-settings-section">
              <div className="quotation-settings-section-heading">
                <i className="bi bi-hash" aria-hidden="true"/>
                <div><strong>Quotation numbering</strong><small>Keep your quotation references consistent and easy to recognise.</small></div>
              </div>
              <div className="row g-3">
                <div className="col-12 col-sm-5">
                  <label className="form-label" htmlFor="quotation-settings-prefix">Prefix</label>
                  <input id="quotation-settings-prefix" className="form-control" type="text" maxLength={20} value={settingsDraft.prefix ?? ""} onChange={event => setSettingsDraft(previous => ({ ...previous, prefix: event.target.value }))} placeholder="QT-"/>
                </div>
                <div className="col-12 col-sm-4">
                  <label className="form-label" htmlFor="quotation-settings-suffix">Suffix</label>
                  <input id="quotation-settings-suffix" className="form-control" type="text" maxLength={20} value={settingsDraft.suffix ?? ""} onChange={event => setSettingsDraft(previous => ({ ...previous, suffix: event.target.value }))} placeholder="Optional"/>
                </div>
                <div className="col-12 col-sm-3">
                  <label className="form-label" htmlFor="quotation-settings-padding">Digits</label>
                  <input id="quotation-settings-padding" className="form-control" type="number" min="3" max="10" step="1" required value={settingsDraft.padding ?? 5} onChange={event => setSettingsDraft(previous => ({ ...previous, padding: event.target.value === "" ? "" : Number(event.target.value) }))}/>
                </div>
                <div className="col-12">
                  <div className="quotation-number-preview">
                    <small>Example quotation number</small>
                    <strong>{String(settingsDraft.prefix ?? "") + "1".padStart(Math.max(1, Math.min(10, Number(settingsDraft.padding) || 5)), "0") + String(settingsDraft.suffix ?? "")}</strong>
                  </div>
                </div>
              </div>
            </section>
            <section className="quotation-settings-section">
              <div className="quotation-settings-section-heading">
                <i className="bi bi-sliders" aria-hidden="true"/>
                <div><strong>New quotation defaults</strong><small>These defaults can still be changed on each quotation.</small></div>
              </div>
              <div className="row g-3">
                <div className="col-12 col-sm-6">
                  <label className="form-label" htmlFor="quotation-settings-validity">Default validity (days)</label>
                  <input id="quotation-settings-validity" className="form-control" type="number" min="1" max="365" step="1" required value={settingsDraft.defaultValidityDays ?? 15} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultValidityDays: event.target.value === "" ? "" : Number(event.target.value) }))}/>
                </div>
                <div className="col-12 col-sm-6">
                  <label className="form-label" htmlFor="quotation-settings-tax">Default GST rate (%)</label>
                  <input id="quotation-settings-tax" className="form-control" type="number" min="0" max="100" step="0.01" required value={settingsDraft.defaultTaxPercentage ?? 5} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultTaxPercentage: event.target.value === "" ? "" : Number(event.target.value) }))}/>
                </div>

                <div className="col-12 col-sm-6">
                  <label className="form-label" htmlFor="quotation-settings-payment-terms">Default payment terms</label>
                  <select id="quotation-settings-payment-terms" className="form-select" value={settingsDraft.defaultPaymentTerms || "30"} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultPaymentTerms: event.target.value }))}>
                    <option value="30">30 days</option>
                    <option value="60">60 days</option>
                    <option value="90">90 days</option>
                    <option value="Advance">Advance payment</option>
                  </select>
                  <small className="quotation-settings-help">A customer’s own payment terms take priority when available.</small>
                </div>
                <div className="col-12">
                  <label className="form-label" htmlFor="quotation-settings-template">Default quotation design</label>
                  <select id="quotation-settings-template" className="form-select" value={settingsDraft.defaultDocumentTemplate || "modern-business"} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultDocumentTemplate: event.target.value }))}>
                    {QUOTATION_DESIGN_PRESETS.map(preset => <option key={preset.key} value={preset.key}>{preset.name} · {preset.category}</option>)}
                  </select>
                  <small className="quotation-settings-help">This design is preselected on new quotations. You can change it on each quotation.</small>
                </div>
                <div className="col-12 col-sm-6">
                  <label className="form-label" htmlFor="quotation-settings-page-size">Default paper size</label>
                  <select id="quotation-settings-page-size" className="form-select" value={settingsDraft.defaultPageSize || "A4"} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultPageSize: event.target.value }))}>
                    <option value="A4">A4</option><option value="A5">A5</option>
                  </select>
                </div>
                <div className="col-12 col-sm-6">
                  <label className="form-label" htmlFor="quotation-settings-orientation">Default page orientation</label>
                  <select id="quotation-settings-orientation" className="form-select" value={settingsDraft.defaultOrientation || "portrait"} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultOrientation: event.target.value }))}>
                    <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
                  </select>
                </div>
                <div className="col-12">
                  <label className="form-label" htmlFor="quotation-settings-notes">Default customer-facing notes</label>
                  <textarea id="quotation-settings-notes" className="form-control" rows="3" maxLength={5000} value={settingsDraft.defaultCustomerNotes || ""} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultCustomerNotes: event.target.value }))} placeholder="Delivery scope, pricing notes or other information customers should see"/>
                  <small className="quotation-settings-help">Added to new quotations automatically. You can edit or clear the note on each quotation.</small>
                </div>
                <div className="col-12 col-md-6">
                  <div className="form-check mt-2">
                    <input id="quotation-settings-signature" className="form-check-input" type="checkbox" checked={settingsDraft.defaultShowSignature === true} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultShowSignature: event.target.checked }))}/>
                    <label className="form-check-label" htmlFor="quotation-settings-signature">Include a signatory block by default</label>
                  </div>
                </div>
                <div className="col-12 col-md-6">
                  <label className="form-label" htmlFor="quotation-settings-signature-label">Default signatory label</label>
                  <input id="quotation-settings-signature-label" className="form-control" type="text" maxLength={80} value={settingsDraft.defaultSignatureLabel || "Authorized Signatory"} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultSignatureLabel: event.target.value }))}/>
                  <small className="quotation-settings-help">The signatory name is taken from your business profile.</small>
                </div>
                <div className="col-12">
                  <div className="form-check mt-2">
                    <input id="quotation-settings-email-verification" className="form-check-input" type="checkbox" checked={settingsDraft.defaultRequireEmailVerification === true} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultRequireEmailVerification: event.target.checked }))}/>
                    <label className="form-check-label" htmlFor="quotation-settings-email-verification">Require a customer email code before a response</label>
                  </div>
                  <small className="quotation-settings-help">New quotations will require a one-time code sent to the saved customer email before they can be accepted, declined or have a revision request submitted. A valid customer email and server email settings are required. Existing quotations are unchanged.</small>
                </div>
                <div className="col-12">
                  <label className="form-label" htmlFor="quotation-settings-terms">Default terms and conditions</label>
                  <textarea id="quotation-settings-terms" className="form-control" rows="5" maxLength={50000} value={(settingsDraft.defaultTerms || []).join("\n")} onChange={event => setSettingsDraft(previous => ({ ...previous, defaultTerms: event.target.value.split("\n").slice(0, 50) }))} placeholder={"Payment due within 30 days\nDelivery as per agreed schedule\nPrices are valid until the quotation expiry date."}/>
                  <small className="quotation-settings-help">Enter one term per line. You can edit or remove these terms on any individual quotation.</small>
                </div>
              </div>
            </section>
            <div className="quotation-settings-footer">
              <span>Existing quotation numbers and saved values will not be changed.</span>
              <div className="d-flex justify-content-end gap-2">
                <button type="button" className="btn btn-light border" onClick={() => setSettingsOpen(false)} disabled={settingsSaving}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={settingsSaving}>
                  {settingsSaving ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Saving…</> : "Save settings"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
      {revisionComparisonOpen && viewing && previousRevision && (
        <div className="quotation-detail-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setRevisionComparisonOpen(false); }}>
          <section className="quotation-reject-dialog quotation-comparison-dialog" role="dialog" aria-modal="true" aria-labelledby="quotation-comparison-title">
            <div className="quotation-comparison-header">
              <div>
                <span className="quotation-comparison-kicker">REVISION COMPARISON</span>
                <h2 id="quotation-comparison-title">What changed?</h2>
                <p>V{Number(previousRevision.revisionNumber || 0) + 1} · {previousRevision.quoteNumber} <i className="bi bi-arrow-right" aria-hidden="true"/> V{Number(viewing.revisionNumber || 0) + 1} · {viewing.quoteNumber}</p>
              </div>
              <button type="button" className="btn-close" aria-label="Close comparison" onClick={() => setRevisionComparisonOpen(false)}/>
            </div>
            {viewing.revisionReason && <div className="quotation-comparison-reason"><strong>Reason for this revision</strong><p>{viewing.revisionReason}</p></div>}
            {revisionComparisonRows.length ? (
              <div className="quotation-comparison-table-wrap">
                <table className="quotation-comparison-table">
                  <thead><tr><th>Changed field</th><th>Previous version</th><th>Current version</th></tr></thead>
                  <tbody>
                    {revisionComparisonRows.map((row, index) => (
                      <tr key={row.group + "-" + row.label + "-" + index}>
                        <th scope="row"><small>{row.group}</small><strong>{row.label}</strong></th>
                        <td>{row.before}</td>
                        <td>{row.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="quotation-comparison-empty"><i className="bi bi-check2-circle" aria-hidden="true"/><strong>No field changes were detected.</strong><span>The two saved quotation versions have the same customer and commercial details.</span></div>
            )}
            <div className="quotation-comparison-footer">
              <span>{revisionComparisonRows.length} changed field{revisionComparisonRows.length === 1 ? "" : "s"}</span>
              <div className="d-flex justify-content-end gap-2">
                <button type="button" className="btn btn-light border" onClick={() => setRevisionComparisonOpen(false)}>Close</button>
                <button type="button" className="btn btn-outline-primary" onClick={() => openView(previousRevision)}>Open previous version</button>
              </div>
            </div>
          </section>
        </div>
      )}
      {revisionSource && (
        <div className="quotation-detail-backdrop">
          <section className="quotation-reject-dialog" role="dialog" aria-modal="true" aria-labelledby="quotation-revision-title">
            <h2 id="quotation-revision-title">Create a new revision</h2>
            <p>A new quotation version will be created from {revisionSource.quoteNumber}. The current version will remain available in its history.</p>
            <label className="form-label" htmlFor="quotation-revision-reason">Reason for revision</label>
            <textarea id="quotation-revision-reason" className="form-control mb-3" rows="3" value={revisionReason} onChange={event => setRevisionReason(event.target.value)} placeholder="e.g. Customer requested a revised quantity or price." maxLength="1000"/>
            <div className="d-flex justify-content-end gap-2"><button type="button" className="btn btn-light border" onClick={() => setRevisionSource(null)}>Back</button><button type="button" className="btn btn-primary" onClick={saveRevision} disabled={!revisionReason.trim()}>Create revision</button></div>
          </section>
        </div>
      )}
      {emailSource && (
        <div className="quotation-detail-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !emailSending) setEmailSource(null); }}>
          <form className="quotation-reject-dialog quotation-email-dialog" role="dialog" aria-modal="true" aria-labelledby="quotation-email-title" onSubmit={submitEmailSend}>
            <h2 id="quotation-email-title">{emailIsReminder ? "Send quotation reminder" : emailIsResend ? "Resend quotation by email" : "Send quotation by email"}</h2>
            <p>{emailIsReminder
              ? "Send a friendly follow-up with the same saved quotation and PDF. The quotation status, prices, taxes and terms stay unchanged. An active customer link is preserved, or a new secure link is included when needed."
              : emailIsResend
                ? "This sends the same saved quotation version again with its PDF copy attached; prices, taxes and terms are not changed. An active customer link stays valid, or a new secure link is included when needed."
                : "The customer will receive the quotation and a PDF copy of the saved design. When customer links are configured, the email also includes a secure link to review and respond."}</p>
            <label className="form-label" htmlFor="quotation-email-recipient">Customer email address</label>
            <input
              id="quotation-email-recipient"
              className="form-control mb-3"
              type="email"
              value={emailRecipient}
              onChange={event => setEmailRecipient(event.target.value)}
              maxLength={254}
              placeholder="customer@example.com"
              autoComplete="email"
              required
            />
            <label className="form-label" htmlFor="quotation-email-message">Personal message (optional)</label>
            <textarea
              id="quotation-email-message"
              className="form-control mb-3"
              rows="4"
              value={emailMessage}
              onChange={event => setEmailMessage(event.target.value)}
              placeholder={emailIsReminder ? "Add a short reminder or follow-up note." : "Add a short note for your customer."}
              maxLength={2000}
            />
            <div className="quotation-email-sender-note">Sent from the email account configured by your software administrator.</div>
            <div className="d-flex justify-content-end gap-2 mt-3">
              <button type="button" className="btn btn-light border" onClick={() => setEmailSource(null)} disabled={emailSending}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={emailSending || !emailRecipient.trim()}>
                {emailSending ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Sending…</> : emailIsReminder ? "Send reminder" : emailIsResend ? "Resend quotation" : "Send quotation"}
              </button>
            </div>
          </form>
        </div>
      )}
      {publicLinkSource && (
        <div className="quotation-detail-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !publicLinkCreating) setPublicLinkSource(null); }}>
          <section className="quotation-reject-dialog quotation-link-dialog" role="dialog" aria-modal="true" aria-labelledby="quotation-link-title">
            <h2 id="quotation-link-title">Secure customer link created</h2>
            <p>Share this private link with the customer. Anyone with the link can view this quotation and submit one response. Creating a newer link will invalidate this one.</p>
            {publicLinkCreating ? (
              <div className="py-3 text-center"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Creating secure link…</div>
            ) : (
              <>
                <label className="form-label" htmlFor="quotation-public-link">Customer quotation link</label>
                <div className="input-group mb-2">
                  <input id="quotation-public-link" className="form-control" type="text" value={publicLinkUrl} readOnly onFocus={event => event.target.select()}/>
                  <button type="button" className="btn btn-outline-primary" onClick={copyCustomerLink} disabled={!publicLinkUrl}><i className={"bi " + (publicLinkCopied ? "bi-check2" : "bi-copy") + " me-1"} aria-hidden="true"/>{publicLinkCopied ? "Copied" : "Copy link"}</button>
                </div>
                {publicLinkUrl && <div className="quotation-whatsapp-share">
                  <a
                    className="btn btn-success"
                    href={buildQuotationWhatsAppShareUrl({ quotation: publicLinkSource, publicUrl: publicLinkUrl })}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <i className="bi bi-whatsapp me-2" aria-hidden="true"/>Share via WhatsApp
                  </a>
                  <small>WhatsApp opens with a prefilled message and secure quotation link. Review the message and press Send in WhatsApp.</small>
                </div>}
                <small className="text-secondary">Valid until {dateText(publicLinkExpiresAt)}. The quotation’s own expiry date still controls whether the customer can accept or decline.</small>
                <div className="quotation-link-dialog-note"><i className="bi bi-shield-lock me-2" aria-hidden="true"/>Keep this link private. It does not require the customer to create an account.</div>
              </>
            )}
            <div className="d-flex justify-content-end gap-2 mt-3">
              <button type="button" className="btn btn-light border" onClick={() => setPublicLinkSource(null)} disabled={publicLinkCreating}>Close</button>
            </div>
          </section>
        </div>
      )}
      {rejecting && (
        <div className="quotation-detail-backdrop">
          <section className="quotation-reject-dialog" role="dialog" aria-modal="true" aria-labelledby="quotation-reject-title">
            <h2 id="quotation-reject-title">Record customer rejection</h2>
            <p>Add the reason so your team has the right context.</p>
            <textarea className="form-control mb-3" rows="3" value={rejecting.reason || ""} onChange={event => setRejecting(previous => ({ ...previous, reason: event.target.value }))} placeholder="Customer's reason"/>
            <div className="d-flex justify-content-end gap-2"><button type="button" className="btn btn-light border" onClick={() => setRejecting(null)}>Back</button><button type="button" className="btn btn-danger" onClick={submitReject} disabled={!String(rejecting.reason || "").trim()}>Record rejection</button></div>
          </section>
        </div>
      )}
    </div>
  );
}