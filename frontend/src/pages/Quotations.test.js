import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("./Quotations.jsx", import.meta.url), "utf8");
const templateLibrary = readFileSync(new URL("../utils/quotationTemplateLibrary.js", import.meta.url), "utf8");
const revisionDiff = readFileSync(new URL("../utils/quotationRevisionDiff.js", import.meta.url), "utf8");
const analyticsPanel = readFileSync(new URL("../components/QuotationAnalyticsPanel.jsx", import.meta.url), "utf8");

test("quotation reporting separates pipeline values from realised sales", () => {
  assert.ok(page.includes("QuotationAnalyticsPanel"));
  assert.ok(page.includes("Performance"));
  assert.ok(analyticsPanel.includes("report.reportingNote"));
  assert.ok(analyticsPanel.includes("Accepted pipeline"));
  assert.ok(analyticsPanel.includes("Converted proposals"));
});

test("saved quotation layouts use the quotation renderer for print and PDF", () => {
  assert.ok(page.includes("QuotationDesignPrintPreview"));
  assert.ok(page.includes('"/api/order/"+encodeURIComponent(quote._id)+"/quotation-design-preview"'));
  assert.ok(page.includes("frame.contentWindow.print()"));
  assert.ok(page.includes('quote?.documentDesign?.enabled'));
});

test("quotation details can open and save a quotation-specific visual layout", () => {
  assert.ok(page.includes("InvoicePrintBuilder"));
  assert.ok(page.includes("openQuotationDesign"));
  assert.ok(page.includes('API+"/api/quotations/"+encodeURIComponent(designingQuote._id)+"/design"'));
  assert.ok(page.includes('documentType="quotation"'));
  assert.ok(page.includes('samplePreviewEndpoint="/api/order/sample-quotation-design-preview"'));
  assert.ok(page.includes('recordPreviewPathSuffix="/quotation-design-preview"'));
  assert.ok(page.includes("Customize layout"));
});

test("secure customer links can be shared through WhatsApp without claiming they were sent automatically", () => {
  assert.ok(page.includes('import { buildQuotationWhatsAppShareUrl } from "../utils/quotationWhatsAppShare.js"'));
  assert.ok(page.includes("Share via WhatsApp"));
  assert.ok(page.includes("press Send in WhatsApp"));
  assert.ok(page.includes("target=\"_blank\""));
  assert.ok(page.includes("rel=\"noopener noreferrer\""));
  assert.ok(page.includes("publicUrl: publicLinkUrl"));
});

test("staff can send a customer reminder without changing the saved quotation version", () => {
  assert.ok(page.includes('const [emailIsReminder, setEmailIsReminder] = useState(false)'));
  assert.ok(page.includes('startEmailSend(viewing, true, true)'));
  assert.ok(page.includes("Send reminder"));
  assert.ok(page.includes('emailIsReminder ? "/send-reminder"'));
  assert.ok(page.includes("The quotation status, prices, taxes and terms stay unchanged."));
});

test("scheduled quotation email reminders can be scheduled, rescheduled and cancelled from quotation details", () => {
  assert.ok(page.includes('"/api/quotations/" + encodeURIComponent(emailReminderSource._id) + "/reminder"'));
  assert.ok(page.includes('"/api/quotations/" + encodeURIComponent(quote._id) + "/reminder/cancel"'));
  assert.ok(page.includes("Schedule email"));
  assert.ok(page.includes("Cancel reminder"));
  assert.ok(page.includes("A fresh response link is created at send time and replaces the earlier link."));
  assert.ok(page.includes("Failed or uncertain delivery is not automatically retried"));
});

test("scheduled quotation email reminders can be scheduled, rescheduled and cancelled from quotation details", () => {
  assert.ok(page.includes('"/api/quotations/" + encodeURIComponent(emailReminderSource._id) + "/reminder"'));
  assert.ok(page.includes('"/api/quotations/" + encodeURIComponent(quote._id) + "/reminder/cancel"'));
  assert.ok(page.includes("Schedule email"));
  assert.ok(page.includes("Cancel reminder"));
  assert.ok(page.includes("fresh response link is created at send time and replaces the earlier link."));
  assert.ok(page.includes("Failed or uncertain delivery is not automatically retried"));
});

test("quotation settings are accessible from the main quotation toolbar", () => {
  assert.ok(page.includes("onClick={openSettings}"));
  assert.ok(page.includes("Settings</button>"));
  assert.ok(page.includes('axios.patch(API + "/api/quotations/settings"'));
  assert.ok(page.includes('role="dialog" aria-modal="true" aria-labelledby="quotation-settings-title"'));
  assert.ok(page.includes("Quotation settings"));
});

test("business owners can configure quotation numbering and see a live example", () => {
  assert.ok(page.includes('id="quotation-settings-prefix"'));
  assert.ok(page.includes('id="quotation-settings-suffix"'));
  assert.ok(page.includes('id="quotation-settings-padding"'));
  assert.ok(page.includes("maxLength={20}"));
  assert.ok(page.includes('min="3" max="10" step="1"'));
  assert.ok(page.includes("Example quotation number"));
  assert.ok(page.includes('String(settingsDraft.prefix ?? "")'));
  assert.ok(page.includes('"1".padStart('));
  assert.ok(page.includes('String(settingsDraft.suffix ?? "")'));
});

test("new quotation defaults include validity, GST and reusable terms", () => {
  assert.ok(page.includes("settings.defaultValidityDays || 15"));
  assert.ok(page.includes("settings.defaultTaxPercentage ?? 5"));
  assert.ok(page.includes("termsAndConditions: settings.defaultTerms || []"));
  assert.ok(page.includes('id="quotation-settings-validity"'));
  assert.ok(page.includes('min="1" max="365"'));
  assert.ok(page.includes('id="quotation-settings-tax"'));
  assert.ok(page.includes('min="0" max="100" step="0.01"'));
  assert.ok(page.includes('id="quotation-settings-terms"'));
  assert.ok(page.includes("slice(0, 50)"));
});

test("quotation settings are loaded independently and can be retried after a failed request", () => {
  assert.ok(page.includes("const loadQuotationSettings = useCallback(async"));
  assert.ok(page.includes("Promise.allSettled(["));
  assert.ok(page.includes("setSettingsLoaded(true)"));
  assert.ok(page.includes("setSettingsLoadError(true)"));
  assert.ok(page.includes("onClick={settingsLoaded ? openSettings : loadQuotationSettings}"));
  assert.ok(page.includes("settingsLoading ? \"Loading settings…\" : settingsLoadError ? \"Retry settings\""));
  assert.ok(page.includes("disabled={loading || settingsSaving || settingsLoading}"));
});

test("quotation design picker exposes the shared invoice template gallery and responsive print fields", () => {
  assert.ok(page.includes('import {\n  QUOTATION_DESIGN_PRESETS,'));
  assert.ok(page.includes('role="group" aria-label="Quotation design"'));
  assert.ok(page.includes('aria-pressed={(form.documentTemplate || "modern-business") === preset.key}'));
  assert.ok(page.includes("documentTemplate: preset.key"));
  assert.ok(page.includes("pageSize: preset.pageSize"));
  assert.ok(page.includes("orientation: preset.orientation"));
  assert.ok(page.includes("selected design:"));
  assert.ok(templateLibrary.includes('import { INVOICE_DESIGN_PRESETS } from "./invoiceTemplateLibrary.js"'));
  assert.ok(templateLibrary.includes("QUOTATION_DESIGN_PRESETS"));
  assert.ok(page.includes('quotation-print-theme-" + template.header'));
  assert.ok(page.includes("columns.map(column => ("));
  assert.ok(page.includes("cellValue(item, index, column.key)"));
});

test("business-level quotation defaults can save design, page size and orientation", () => {
  for (const field of ["defaultDocumentTemplate", "defaultPageSize", "defaultOrientation"]) {
    assert.ok(page.includes(field), field);
  }
  assert.ok(page.includes('id="quotation-settings-template"'));
  assert.ok(page.includes('id="quotation-settings-payment-terms"'));
  assert.ok(page.includes('defaultPaymentTerms: "30"'));
  assert.ok(page.includes('paymentTerms: settings.defaultPaymentTerms || "30"'));
  assert.ok(page.includes('disabled={!settingsLoaded || settingsLoading}'));
  assert.ok(page.includes('id="quotation-settings-page-size"'));
  assert.ok(page.includes('id="quotation-settings-orientation"'));
  assert.ok(page.includes('settings.defaultDocumentTemplate || "modern-business"'));
  assert.ok(page.includes('settings.defaultPageSize || "A4"'));
  assert.ok(page.includes('settings.defaultOrientation || "portrait"'));
});

test("revision comparison reports the saved document design name", () => {
  assert.ok(revisionDiff.includes('add("Terms and document", "Document design"'));
  assert.ok(revisionDiff.includes("getQuotationTemplatePreset(previous.documentTemplate)"));
});

test("quotation design picker uses shared industry presets and renders item-column designs", () => {
  assert.ok(page.includes('import {\n  QUOTATION_DESIGN_PRESETS,'));
  assert.ok(page.includes('getQuotationTemplatePreset(form.documentTemplate)'));
  assert.ok(page.includes('className="quotation-template-gallery" role="group"'));
  assert.ok(page.includes('aria-pressed={(form.documentTemplate || "modern-business") === preset.key}'));
  assert.ok(page.includes("preset.columns"));
  assert.ok(page.includes('documentTemplate: preset.key'));
  assert.ok(page.includes("pageSize: preset.pageSize"));
  assert.ok(page.includes("orientation: preset.orientation"));
  assert.ok(page.includes('className={"quotation-print-document " + pageSetup.className + " quotation-print-theme-" + template.header}'));
  assert.ok(page.includes('columns.map(column => ('));
  assert.ok(page.includes('case "MTR"'));
  assert.ok(page.includes('case "shortPcs"'));
});

test("business quotation defaults include template, paper size and orientation", () => {
  assert.ok(page.includes('defaultDocumentTemplate: "modern-business"'));
  assert.ok(page.includes('defaultPageSize: "A4"'));
  assert.ok(page.includes('defaultOrientation: "portrait"'));
  assert.ok(page.includes('id="quotation-settings-template"'));
  assert.ok(page.includes('id="quotation-settings-page-size"'));
  assert.ok(page.includes('id="quotation-settings-orientation"'));
  assert.ok(page.includes("settings.defaultDocumentTemplate || \"modern-business\""));
  assert.ok(page.includes("settings.defaultPageSize || \"A4\""));
  assert.ok(page.includes("settings.defaultOrientation || \"portrait\""));
  assert.ok(page.includes("settings.defaultPaymentTerms || \"30\""));
});

test("quotation settings expose optional customer email verification on new quotations", () => {
  assert.ok(page.includes("defaultRequireEmailVerification: false"));
  assert.ok(page.includes("defaultRequireEmailVerification: settingsDraft.defaultRequireEmailVerification === true"));
  assert.ok(page.includes('id="quotation-settings-email-verification"'));
  assert.ok(page.includes("one-time code sent to the saved customer email"));
  assert.ok(page.includes("Existing quotations are unchanged."));
  const publicPage = readFileSync(new URL("./PublicQuotation.jsx", import.meta.url), "utf8");
  assert.ok(publicPage.includes("/email-verification/send"));
  assert.ok(publicPage.includes("/email-verification/verify"));
  assert.ok(publicPage.includes("six-digit code will be sent"));
  assert.ok(publicPage.includes("emailVerified"));
  assert.ok(publicPage.includes("quotation.requiresEmailVerification && !emailVerified"));
  assert.ok(publicPage.includes("body.challengeId = emailChallengeId"));
});

test("quotation defaults support customer notes and snapshotted signatory blocks", () => {
  assert.ok(page.includes('customerNotes: settings.defaultCustomerNotes || ""'));
  assert.ok(page.includes("showSignature: settings.defaultShowSignature === true"));
  assert.ok(page.includes('signatureLabel: settings.defaultSignatureLabel || "Authorized Signatory"'));
  assert.ok(page.includes('id="quotation-settings-notes"'));
  assert.ok(page.includes('id="quotation-settings-signature"'));
  assert.ok(page.includes('id="quotation-settings-signature-label"'));
  assert.ok(page.includes('id="quotation-show-signature"'));
  assert.ok(page.includes('id="quotation-signature-label"'));
  assert.ok(page.includes("quote.businessSnapshot?.contactPerson"));
  assert.ok(page.includes("quotation-print-signature"));
  const publicPage = readFileSync(new URL("./PublicQuotation.jsx", import.meta.url), "utf8");
  assert.ok(publicPage.includes("public-quotation-signature"));
  assert.ok(publicPage.includes("business.contactPerson"));
});

test("payment terms defaults respect customer-specific preferences", () => {
  assert.ok(page.includes("paymentTerms: settings.defaultPaymentTerms || \"30\""));
  assert.ok(page.includes("paymentTerms: client?.paymentTerms || settings.defaultPaymentTerms || \"30\""));
  assert.ok(page.includes('id="quotation-settings-payment-terms"'));
  assert.ok(page.includes("customer’s own payment terms take priority"));
  assert.ok(page.includes('disabled={!settingsLoaded || settingsLoading}'));
});

test("quotation print shows the saved payment terms", () => {
  assert.ok(page.includes('const paymentTermsText = value =>'));
  assert.ok(page.includes('Payment terms: {paymentTermsText(quote.paymentTerms)}'));
  assert.ok(page.includes('"Advance": "Advance payment"'));
});

test("saving quotation settings does not silently overwrite existing quotation records", () => {
  assert.ok(page.includes("Existing quotation numbers and saved values will not be changed."));
  assert.ok(page.includes("They will apply to new quotations; existing quotations are unchanged."));
  assert.ok(page.includes("setSettings(saved)"));
  assert.ok(page.includes("setSettingsDraft(saved)"));
});

 
test("quotation follow-ups can be edited from the customer detail workspace", () => {
  assert.ok(page.includes("const editFollowUp = activity =>"));
  assert.ok(page.includes('onClick={() => editFollowUp(activity)}'));
  assert.ok(page.includes('axios.patch(url + "/" + encodeURIComponent(followUpEditingId), payload, authConfig)'));
  assert.ok(page.includes('followUpEditingId ? "Edit customer follow-up" : "Schedule a customer follow-up"'));
  assert.ok(page.includes('followUpEditingId ? "Save changes" : "Schedule follow-up"'));
  assert.ok(page.includes("Follow-up updated in the customer timeline and calendar."));
  assert.ok(page.includes('followUps: next.sort((left, right) => new Date(left.dueAt) - new Date(right.dueAt))'));
});

test("customer change requests are visible, countable and filterable from the quotation workspace", () => {
  assert.ok(page.includes('const [changeRequestsOnly, setChangeRequestsOnly] = useState(false)'));
  assert.ok(page.includes('params.set("changeRequests", "true")'));
  assert.ok(page.includes('["Needs revision", summary.customerChangeRequests || 0, "bi-chat-left-text"]'));
  assert.ok(page.includes("Filter quotations with customer change requests"));
  assert.ok(page.includes("quotation-change-request-badge"));
  assert.ok(page.includes("No customer change requests need attention"));
});
