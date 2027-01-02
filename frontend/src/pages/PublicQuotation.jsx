import React, { useCallback, useEffect, useMemo, useState } from "react";
import axios from "axios";
import { useParams } from "react-router-dom";
import "bootstrap/dist/css/bootstrap.min.css";
import "./PublicQuotation.css";

const API = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");

const formatDate = value => {
  if (!value) return "—";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata"
  }).format(parsed);
};

const statusLabel = status => ({
  Sent: "Awaiting your response",
  Viewed: "Awaiting your response",
  Accepted: "Accepted",
  Rejected: "Declined",
  Expired: "Expired"
}[status] || status || "Quotation");

function formatMoney(value, currency = "INR") {
  const amount = Number(value ?? 0);
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: String(currency || "INR").toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(Number.isFinite(amount) ? amount : 0);
  } catch {
    return "₹" + (Number.isFinite(amount) ? amount : 0).toFixed(2);
  }
}

export default function PublicQuotation() {
  const { token = "" } = useParams();
  const [quotation, setQuotation] = useState(null);
  const [canRespond, setCanRespond] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [responseType, setResponseType] = useState("");
  const [responseName, setResponseName] = useState("");
  const [responseNote, setResponseNote] = useState("");
  const [confirmation, setConfirmation] = useState(false);
  const [customPrintReady,setCustomPrintReady]=useState(false);
  const [customPrintError,setCustomPrintError]=useState(false);
  const [emailChallengeId, setEmailChallengeId] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [emailCodeSending, setEmailCodeSending] = useState(false);
  const [emailCodeChecking, setEmailCodeChecking] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);

  const loadQuotation = useCallback(async () => {
    if (!token) {
      setError("This quotation link is incomplete.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    setCustomPrintReady(false);
    setCustomPrintError(false);
    setEmailChallengeId("");
    setEmailCode("");
    setEmailVerified(false);
    try {
      const result = await axios.get(
        API + "/api/public/quotations/" + encodeURIComponent(token),
        { headers: { "Cache-Control": "no-store" } }
      );
      setQuotation(result.data?.quotation || null);
      setCanRespond(Boolean(result.data?.canRespond));
    } catch (requestError) {
      setQuotation(null);
      setError(requestError.response?.data?.message || "This quotation link is unavailable.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadQuotation();
  }, [loadQuotation]);

  useEffect(() => {
    if (quotation?.quoteNumber) {
      document.title = "Quotation " + quotation.quoteNumber;
    } else {
      document.title = "Customer quotation";
    }
  }, [quotation?.quoteNumber]);

  const currency = quotation?.currency || "INR";
  const totals = useMemo(() => {
    if (!quotation) return [];
    const rows = [
      ["Subtotal", quotation.subTotal],
      ["Discount", -Number(quotation.discountAmount || 0)],
      ["Taxable value", quotation.taxableValue]
    ];
    if (quotation.isInterStateSupply) {
      rows.push(["IGST (" + Number(quotation.taxPercentage || 0) + "%)", quotation.igstAmount]);
    } else {
      rows.push(
        ["CGST (" + Number(quotation.taxPercentage || 0) / 2 + "%)", quotation.cgstAmount],
        ["SGST (" + Number(quotation.taxPercentage || 0) / 2 + "%)", quotation.sgstAmount]
      );
    }
    if (Number(quotation.shippingCharges || 0) > 0) rows.push(["Shipping charges", quotation.shippingCharges]);
    if (Number(quotation.otherCharges || 0) > 0) rows.push(["Other charges", quotation.otherCharges]);
    if (Number(quotation.roundOff || 0) !== 0) rows.push(["Round-off", quotation.roundOff]);
    return rows;
  }, [quotation]);

  const sendEmailVerificationCode = async () => {
    if (!quotation?.requiresEmailVerification || emailCodeSending) return;
    setEmailCodeSending(true);
    setError("");
    setMessage("");
    try {
      const result = await axios.post(
        API + "/api/public/quotations/" + encodeURIComponent(token) + "/email-verification/send",
        {}
      );
      setEmailChallengeId(String(result.data?.challengeId || ""));
      setEmailCode("");
      setEmailVerified(false);
      setMessage(result.data?.message || "A verification code was sent to the saved customer email address.");
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The verification code could not be sent.");
    } finally {
      setEmailCodeSending(false);
    }
  };

  const verifyCustomerEmail = async () => {
    if (!emailChallengeId || !/^\d{6}$/.test(emailCode) || emailCodeChecking) return;
    setEmailCodeChecking(true);
    setError("");
    setMessage("");
    try {
      const result = await axios.post(
        API + "/api/public/quotations/" + encodeURIComponent(token) + "/email-verification/verify",
        { challengeId: emailChallengeId, code: emailCode }
      );
      setEmailVerified(result.data?.verified === true);
      setMessage(result.data?.message || "Email verified. You can now submit one response.");
    } catch (requestError) {
      setEmailVerified(false);
      setError(requestError.response?.data?.message || "The verification code could not be confirmed.");
    } finally {
      setEmailCodeChecking(false);
    }
  };

  const submitResponse = async event => {
    event.preventDefault();
    if (!quotation || !canRespond || submitting) return;
    if (!responseType) {
      setError("Choose whether you accept or decline this quotation.");
      return;
    }
    if (!responseName.trim()) {
      setError("Enter your name before submitting your response.");
      return;
    }
    if (responseType === "rejected" && !responseNote.trim()) {
      setError("Add a short reason so the supplier understands your decision.");
      return;
    }
    if (responseType === "revision" && !responseNote.trim()) {
      setError("Describe the changes you would like the supplier to consider.");
      return;
    }
    if (!confirmation) {
      setError("Confirm that you are authorised to respond to this quotation.");
      return;
    }
    if (quotation.requiresEmailVerification && (!emailVerified || !emailChallengeId)) {
      setError("Verify the saved customer email address before submitting this response.");
      return;
    }

    setSubmitting(true);
    setError("");
    setMessage("");
    try {
      const isRevisionRequest = responseType === "revision";
      const endpoint = isRevisionRequest ? "/request-revision" : "/respond";
      const body = isRevisionRequest
        ? { name: responseName.trim(), note: responseNote.trim() }
        : { response: responseType, name: responseName.trim(), note: responseNote.trim() };
      if (quotation.requiresEmailVerification) body.challengeId = emailChallengeId;
      const result = await axios.post(
        API + "/api/public/quotations/" + encodeURIComponent(token) + endpoint,
        body
      );
      setQuotation(result.data?.quotation || null);
      setCanRespond(isRevisionRequest ? Boolean(result.data?.canRespond) : false);
      setMessage(result.data?.message || "Your response has been recorded.");
      setResponseType("");
      setResponseNote("");
      setConfirmation(false);
      setEmailChallengeId("");
      setEmailCode("");
      setEmailVerified(false);
    } catch (requestError) {
      if (requestError.response?.status === 409) {
        await loadQuotation();
      } else if (requestError.response?.status === 403) {
        setEmailVerified(false);
      }
      setError(requestError.response?.data?.message || "Your response could not be recorded.");
    } finally {
      setSubmitting(false);
    }
  };

  const business = quotation?.business || {};
  const customer = quotation?.customer || {};
  const organizationLogoPath = String(business.logoUrl || "");
  const organizationLogoUrl = organizationLogoPath.startsWith("/uploads/organization-logos/")
    ? API + organizationLogoPath
    : "";
  const customPrintUrl=API+"/api/order/public-quotation-print/"+encodeURIComponent(token);
  const printQuotation=()=>{
    if(quotation?.hasCustomPrintDesign){
      if(customPrintReady)window.open(customPrintUrl,"_blank","noopener,noreferrer");
      return;
    }
    window.print();
  };

  return (
    <main className="public-quotation-page">
      <meta name="referrer" content="no-referrer"/>
      <meta name="robots" content="noindex,nofollow,noarchive"/>
      <header className="public-quotation-topbar">
        <span className="public-quotation-brand">Quotation</span>
        <span className="public-quotation-secure"><i className="bi bi-shield-check" aria-hidden="true"/> Secure customer link</span>
      </header>

      {loading ? (
        <div className="public-quotation-loading" role="status">
          <span className="spinner-border text-primary" aria-hidden="true"/>
          <span>Opening your quotation…</span>
        </div>
      ) : error && !quotation ? (
        <section className="public-quotation-message-card" role="alert">
          <div className="public-quotation-message-icon"><i className="bi bi-file-earmark-lock" aria-hidden="true"/></div>
          <h1>This quotation link is unavailable</h1>
          <p>{error}</p>
          <p className="public-quotation-muted">The link may have expired, been replaced by a newer version, or been withdrawn by the supplier. Contact the supplier for a fresh link.</p>
        </section>
      ) : quotation ? (
        <div className="public-quotation-layout">
          <article className={"public-quotation-document"+(quotation.hasCustomPrintDesign?" has-custom-print":"")}>
            {quotation.hasCustomPrintDesign ? (
              <div className="public-quotation-designed-frame-wrap">
                {!customPrintReady&&!customPrintError&&<div className="public-quotation-designed-frame-loading" role="status"><span className="spinner-border spinner-border-sm" aria-hidden="true"/>Preparing the saved quotation layout…</div>}
                {customPrintError&&<div className="public-quotation-designed-frame-error" role="alert">The saved print layout could not be opened. Contact the supplier for help.</div>}
                <iframe
                  className="public-quotation-designed-frame"
                  title="Saved quotation print layout"
                  src={customPrintUrl}
                  loading="eager"
                  onLoad={()=>setCustomPrintReady(true)}
                  onError={()=>setCustomPrintError(true)}
                />
              </div>
            ) : (
              <>
            <header className="public-quotation-document-header">
              <div className="public-quotation-business">
                {organizationLogoUrl && <img src={organizationLogoUrl} alt="" className="public-quotation-logo" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = "none"; }}/>}
                <div>
                  <h1>{business.companyName || "Quotation"}</h1>
                  {business.address && <p>{business.address}</p>}
                  {(business.phone || business.email) && <p>{[business.phone, business.email].filter(Boolean).join(" · ")}</p>}
                  {business.gstin && <p>GSTIN: {business.gstin}</p>}
                </div>
              </div>
              <div className="public-quotation-document-number">
                <span>QUOTATION</span>
                <strong>{quotation.quoteNumber}</strong>
                <small>Date: {formatDate(quotation.quoteDate)}</small>
                <small>Valid until: {formatDate(quotation.expiryDate)}</small>
                <span className={"public-quotation-status public-quotation-status-" + String(quotation.status || "").toLowerCase()}>{statusLabel(quotation.status)}</span>
              </div>
            </header>

            <section className="public-quotation-customer-block">
              <div>
                <span className="public-quotation-section-kicker">PREPARED FOR</span>
                <h2>{customer.displayName || "Customer"}</h2>
                {customer.contactName && <p>{customer.contactName}</p>}
                {customer.billingAddress && <p>{customer.billingAddress}</p>}
                {customer.shippingAddress && customer.shippingAddress !== customer.billingAddress && <p>Delivery: {customer.shippingAddress}</p>}
                {(customer.city || customer.state || customer.pinCode) && <p>{[customer.city, customer.state, customer.pinCode].filter(Boolean).join(", ")}</p>}
                {customer.gstNumber && <p>GSTIN: {customer.gstNumber}</p>}
              </div>
              <div className="public-quotation-reference">
                {quotation.subject && <><span className="public-quotation-section-kicker">SUBJECT</span><strong>{quotation.subject}</strong></>}
                {quotation.referenceNumber && <small>Reference: {quotation.referenceNumber}</small>}
                {quotation.projectReference && <small>Project: {quotation.projectReference}</small>}
              </div>
            </section>

            <section className="public-quotation-items-section">
              <div className="public-quotation-section-heading">
                <h2>Items and services</h2>
                <span>{quotation.items?.length || 0} item{quotation.items?.length === 1 ? "" : "s"}</span>
              </div>
              <div className="public-quotation-table-wrap">
                <table className="public-quotation-table">
                  <thead><tr><th>#</th><th>Item / description</th><th>HSN/SAC</th><th className="numeric">Quantity</th><th className="numeric">Rate</th><th className="numeric">Amount</th></tr></thead>
                  <tbody>
                    {(quotation.items || []).map((item, index) => (
                      <tr key={index}>
                        <td>{index + 1}</td>
                        <td><strong>{item.name}</strong>{item.description && <small>{item.description}</small>}{item.sku && <small>Code: {item.sku}</small>}</td>
                        <td>{item.hsnSac || "—"}</td>
                        <td className="numeric">{Number(item.quantity || 0).toLocaleString("en-IN")} {item.qtyUnit || ""}</td>
                        <td className="numeric">{formatMoney(item.unitPrice, currency)}</td>
                        <td className="numeric">{formatMoney(item.amount, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="public-quotation-total-area">
              <div className="public-quotation-tax-note">
                {quotation.taxPercentage > 0 && <small>GST rate: {Number(quotation.taxPercentage).toLocaleString("en-IN")}%</small>}
                {quotation.amountInWords && <p><strong>Amount in words:</strong> {quotation.amountInWords}</p>}
              </div>
              <div className="public-quotation-totals">
                {totals.map(([label, value]) => (
                  <div key={label}><span>{label}</span><strong className={Number(value) < 0 ? "negative" : ""}>{formatMoney(value, currency)}</strong></div>
                ))}
                <div className="public-quotation-grand-total"><span>Quotation total</span><strong>{formatMoney(quotation.grandTotal, currency)}</strong></div>
              </div>
            </section>

            {quotation.customerNotes && <section className="public-quotation-notes"><h3>Notes</h3><p>{quotation.customerNotes}</p></section>}
            {!!quotation.termsAndConditions?.length && <section className="public-quotation-notes"><h3>Terms and conditions</h3><ol>{quotation.termsAndConditions.map((term, index) => <li key={index}>{term}</li>)}</ol></section>}
            {quotation.showSignature === true && (
              <section className="public-quotation-signature" aria-label="Authorised signatory">
                <div>
                  <strong>For, {business.companyName || business.legalName || "Supplier"}</strong>
                  <span className="public-quotation-signature-line"/>
                  {business.contactPerson && <span>{business.contactPerson}</span>}
                  <small>{quotation.signatureLabel || "Authorized Signatory"}</small>
                </div>
              </section>
            )}

            {quotation.status === "Accepted" && <div className="public-quotation-result is-accepted"><i className="bi bi-check-circle-fill" aria-hidden="true"/><div><strong>{quotation.publicResponseAt ? "You accepted this quotation" : "This quotation has been marked as accepted"}</strong><span>{quotation.publicResponseName ? "Response recorded from " + quotation.publicResponseName : ""}{quotation.publicResponseAt ? " · " + formatDate(quotation.publicResponseAt) : ""}</span>{quotation.publicResponseNote && <p>{quotation.publicResponseNote}</p>}</div></div>}
            {quotation.status === "Rejected" && <div className="public-quotation-result is-rejected"><i className="bi bi-info-circle-fill" aria-hidden="true"/><div><strong>{quotation.publicResponseAt ? "You declined this quotation" : "This quotation has been marked as declined"}</strong><span>{quotation.publicResponseName ? "Response recorded from " + quotation.publicResponseName : ""}{quotation.publicResponseAt ? " · " + formatDate(quotation.publicResponseAt) : ""}</span>{quotation.publicResponseNote && <p>{quotation.publicResponseNote}</p>}</div></div>}
            {quotation.status === "Expired" && <div className="public-quotation-result is-expired"><i className="bi bi-clock-history" aria-hidden="true"/><div><strong>This quotation has expired</strong><span>Contact the supplier if you need an updated quotation.</span></div></div>}

            <footer className="public-quotation-document-footer">
              <span>Thank you for considering this proposal.</span>
              <strong>{business.companyName || "Supplier"}</strong>
            </footer>
              </>
            )}
          </article>

          <aside className="public-quotation-response-panel">
            {message && <div className="public-quotation-alert is-success" role="status">{message}</div>}
            {error && <div className="public-quotation-alert is-error" role="alert">{error}</div>}

            {canRespond ? (
              <form onSubmit={submitResponse}>
                <span className="public-quotation-section-kicker">YOUR RESPONSE</span>
                <h2>What would you like to do?</h2>
                <p className="public-quotation-response-intro">Review the quotation above. Your response will be recorded against this quotation version.</p>
                <div className="public-quotation-response-options">
                  <button type="button" aria-pressed={responseType === "accepted"} className={responseType === "accepted" ? "is-selected is-accept" : ""} onClick={() => { setResponseType("accepted"); setResponseNote(""); setConfirmation(false); setError(""); }}>
                    <i className="bi bi-check-circle" aria-hidden="true"/><span>Accept quotation</span>
                  </button>
                  <button type="button" aria-pressed={responseType === "rejected"} className={responseType === "rejected" ? "is-selected is-reject" : ""} onClick={() => { setResponseType("rejected"); setResponseNote(""); setConfirmation(false); setError(""); }}>
                    <i className="bi bi-x-circle" aria-hidden="true"/><span>Decline quotation</span>
                  </button>
                  <button type="button" aria-pressed={responseType === "revision"} className={responseType === "revision" ? "is-selected is-revision" : ""} onClick={() => { setResponseType("revision"); setResponseNote(""); setConfirmation(false); setError(""); }}>
                    <i className="bi bi-pencil-square" aria-hidden="true"/><span>Request a revision</span>
                  </button>
                </div>
                {quotation.requiresEmailVerification && (
                  <section className="public-quotation-email-verification" aria-labelledby="public-quotation-email-verification-title">
                    <strong id="public-quotation-email-verification-title">Verify your email address</strong>
                    <p>A six-digit code will be sent to {quotation.customerEmailHint || "the email saved for this quotation"}. It is valid for 10 minutes and can be used once.</p>
                    {!emailVerified ? (
                      <>
                        <button type="button" className="btn btn-outline-primary public-quotation-code-send" onClick={sendEmailVerificationCode} disabled={emailCodeSending}>
                          {emailCodeSending ? "Sending code…" : emailChallengeId ? "Send a new code" : "Send verification code"}
                        </button>
                        {emailChallengeId && (
                          <div className="public-quotation-code-entry">
                            <label className="form-label" htmlFor="public-quotation-email-code">Six-digit code</label>
                            <input id="public-quotation-email-code" className="form-control" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={emailCode} onChange={event => setEmailCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000"/>
                            <button type="button" className="btn btn-primary" onClick={verifyCustomerEmail} disabled={emailCodeChecking || !/^\d{6}$/.test(emailCode)}>
                              {emailCodeChecking ? "Checking…" : "Verify email"}
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      <span className="public-quotation-email-verified" role="status"><i className="bi bi-check-circle-fill" aria-hidden="true"/> Email verified for this response.</span>
                    )}
                  </section>
                )}
                {responseType && <>
                  <label className="form-label" htmlFor="public-quotation-name">Your full name</label>
                  <input id="public-quotation-name" className="form-control" value={responseName} onChange={event => setResponseName(event.target.value)} maxLength={120} autoComplete="name" required/>
                  {responseType === "rejected" && <>
                    <label className="form-label mt-3" htmlFor="public-quotation-reason">Reason for declining</label>
                    <textarea id="public-quotation-reason" className="form-control" rows="4" maxLength={1000} value={responseNote} onChange={event => setResponseNote(event.target.value)} placeholder="Please tell the supplier why this proposal does not work for you." required/>
                  </>}
                  {responseType === "revision" && <>
                    <label className="form-label mt-3" htmlFor="public-quotation-revision-note">Changes requested</label>
                    <textarea id="public-quotation-revision-note" className="form-control" rows="4" maxLength={1000} value={responseNote} onChange={event => setResponseNote(event.target.value)} placeholder="Describe the changes you would like the supplier to consider, such as quantities, delivery, scope or terms." required/>
                  </>}
                  {responseType === "accepted" && <>
                    <label className="form-label mt-3" htmlFor="public-quotation-note">Message to supplier (optional)</label>
                    <textarea id="public-quotation-note" className="form-control" rows="3" maxLength={1000} value={responseNote} onChange={event => setResponseNote(event.target.value)} placeholder="Add delivery details or a short message."/>
                  </>}
                  <label className="public-quotation-confirm">
                    <input type="checkbox" checked={confirmation} onChange={event => setConfirmation(event.target.checked)}/>
                    <span>I confirm that I am authorised to submit this response on behalf of the customer.</span>
                  </label>
                  <button type="submit" className={"btn public-quotation-submit " + (responseType === "accepted" ? "btn-success" : responseType === "revision" ? "btn-outline-primary" : "btn-danger")} disabled={submitting || !confirmation || !responseName.trim() || (responseType !== "accepted" && !responseNote.trim()) || (quotation.requiresEmailVerification && !emailVerified)}>
                    {submitting
                      ? <><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Submitting…</>
                      : responseType === "accepted" ? "Confirm acceptance" : responseType === "revision" ? "Send change request" : "Confirm decline"}
                  </button>
                  <p className="public-quotation-response-disclaimer">
                    {responseType === "revision"
                      ? "A change request does not accept or decline this quotation. The supplier will review your comments and can send an updated version."
                      : "This response is final for this quotation version. Contact the supplier if you need to change your decision."}
                  </p>
                </>}
              </form>
            ) : (
              <div className="public-quotation-readonly">
                <span className="public-quotation-section-kicker">QUOTATION STATUS</span>
                <h2>{statusLabel(quotation.status)}</h2>
                <p>{quotation.status === "Accepted" || quotation.status === "Rejected"
                  ? "Your response has already been recorded. This page remains available for you to review the quotation."
                  : quotation.status === "Expired"
                    ? "The validity date has passed. Ask the supplier for a new version if you still need this proposal."
                    : "This quotation is available for review but is not currently accepting a response."}</p>
              </div>
            )}
            <div className="public-quotation-help">
              <i className="bi bi-shield-lock" aria-hidden="true"/>
              <span>This private link is intended for the customer named in the quotation. Anyone with this link may be able to view it.</span>
            </div>
          </aside>
        </div>
      ) : null}

      <div className="public-quotation-bottom-bar">
        <span>Secure quotation review</span>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={printQuotation} disabled={!quotation||(quotation.hasCustomPrintDesign&&!customPrintReady)}>
          <i className="bi bi-printer me-1" aria-hidden="true"/>{quotation?.hasCustomPrintDesign?"Open print / Save PDF":"Print / Save PDF"}
        </button>
      </div>
    </main>
  );
}
