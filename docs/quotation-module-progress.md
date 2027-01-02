# Quotation module implementation record

## Architecture decisions

- Extend the existing MERN application; do not create a separate project.
- Keep HTTP and business workflows in backend/routes/quotationRoutes.js. No controller layer is introduced.
- Scope every quotation and numbering counter by the authenticated createdBy business account.
- Snapshot customer, organization and item details when a quotation is saved so later master-data edits do not silently rewrite an older proposal.
- Reuse buildInvoiceLineFinancials and getInvoiceTaxBreakdown so quotation totals follow the current invoice paise-rounding and intra/inter-state GST conventions.
- Keep quotations separate from posted invoices until an accepted quotation is converted.
- Convert an accepted quotation through the existing invoice item validation, configured fields, workflows, number sequence, financial-history snapshot and stock ledger.
- Keep conversion and revision writes in MongoDB transactions. Production conversion/revision therefore requires a transaction-capable MongoDB deployment (replica set or mongos).
- Enforce one invoice per source quotation and one current revision per quotation chain with tenant-scoped unique indexes.
- Preserve shipping and other charges as separate invoice fields; do not fold them into product rows or apply GST to them again during conversion.
- Reuse the existing invoice customer and product pickers in the quotation editor.

## Requirements-to-files traceability

| Requirement area | Implementation location | Current slice |
|---|---|---|
| Tenant-scoped quotation records and commercial snapshots | backend/models/Quotation.js | Implemented |
| Independent per-business quotation numbering and defaults | backend/models/QuotationCounter.js, backend/routes/quotationRoutes.js, frontend/src/pages/Quotations.jsx, frontend/src/pages/Quotations.css | Implemented: prefix/suffix/digit padding, default validity, GST, payment terms, reusable terms, industry design, paper size and orientation; tenant-isolated, retryable and applied to new quotations |
| Server-side input allow-list and paise-safe financial calculation | backend/utils/quotationInput.js, backend/utils/quotationFinancials.js | Implemented |
| Dashboard, search, filters, summary and pagination API | backend/routes/quotationRoutes.js | Implemented |
| Draft create/edit/delete, duplicate, send-recording, accept/reject/cancel | backend/routes/quotationRoutes.js | Implemented |
| Responsive quotation workspace and customer/product selection | frontend/src/pages/Quotations.jsx, frontend/src/pages/Quotations.css | Implemented with customer-link creation/revocation, first-view date, link status, view count and delivery history |
| A4/A5 paper size and portrait/landscape quotation print output | frontend/src/utils/quotationPrintSettings.js, frontend/src/pages/Quotations.jsx, frontend/src/pages/Quotations.css | Implemented; Chromium and Edge browser tests assert physical PDF page dimensions for all four formats |
| Immutable version snapshots, version history and current-version invariant | backend/models/Quotation.js, backend/routes/quotationRoutes.js | Implemented |
| Create a revision with reason and retain superseded versions | backend/routes/quotationRoutes.js, frontend/src/pages/Quotations.jsx | Implemented |
| Accepted quotation to invoice conversion | backend/routes/quotationRoutes.js | Implemented |
| Conversion idempotency and duplicate prevention | backend/models/Order2.js, backend/server.js | Implemented with tenant-scoped unique index |
| Invoice stock movement, workflow rules and customer totals during conversion | backend/routes/quotationRoutes.js and existing invoice utilities | Implemented inside the conversion transaction |
| Carry payment terms, item, tax, discount and extra charge values into invoice | backend/routes/quotationRoutes.js, backend/models/Order2.js | Implemented |
| Invoice form preview and editable print fields for shipping / other charges | frontend/src/pages/Order2.jsx, frontend/src/components/InvoicePrintBuilder.jsx, frontend/src/utils/invoiceTemplateLibrary.js | Implemented |
| Print preview and printed invoice breakdown for extra charges | backend/utils/invoicePrintPreview.js, backend/utils/invoiceDesign.js, backend/public/invoiceTable.ejs | Implemented |
| Calculation, input, public portal, invoice-design and browser regression tests | backend/test/quotation-financials.test.js, backend/test/quotation-input.test.js, backend/test/quotation-public-access.test.js, backend/test/quotation-conversion.integration.test.js, backend/test/order-financials.test.js, backend/test/order-edit-policy.test.js, backend/test/invoice-design.test.js, backend/browser-tests/invoice-print-browser.js | Backend and frontend checks pass; browser suite includes custom quotation PDF output, all four A4/A5 layouts, multipage continuity, customer print controls and invoice-field exclusion |
| Real quotation email delivery | backend/routes/quotationRoutes.js, backend/utils/quotationEmail.js, frontend/src/pages/Quotations.jsx | Implemented through the existing server Gmail configuration; stores actual success / failure history, does not attach a PDF yet |
| Secure customer quotation link and public accept/reject portal | backend/utils/quotationPublicAccess.js, backend/routes/publicQuotationRoutes.js, frontend/src/pages/PublicQuotation.jsx | Implemented: 256-bit random bearer token, SHA-256 hash only in storage, 90-day expiry, no-login review, one-time accept/reject, allow-list serializer, CORS support, rate limiting and staff revocation |
| WhatsApp secure-link handoff | frontend/src/utils/quotationWhatsAppShare.js, frontend/src/pages/Quotations.jsx | Implemented: opens WhatsApp with a prefilled customer message and secure quotation URL; only uses a saved recipient when the phone includes an explicit international prefix; user reviews and presses Send |
| Provider-backed WhatsApp delivery and additional verified customer identity options | Automated provider delivery, delivery receipts and stronger customer identity assurance still require integration | Not complete |
| Visual before/after comparison between quotation revisions | frontend/src/utils/quotationRevisionDiff.js, frontend/src/pages/Quotations.jsx, backend/routes/quotationRoutes.js | Implemented: changed customer/supplier snapshots, item additions/removals and rate/quantity details, GST components, currency-aware amounts, charges, terms and print settings; internal notes are excluded |
| Shared industry template presets in quotation print | frontend/src/utils/quotationTemplateLibrary.js, frontend/src/pages/Quotations.jsx, frontend/src/pages/Quotations.css | Implemented: all 15 invoice industry presets are selectable; the selected preset controls item columns, labels, widths, print theme and suggested paper setup |
| Quotation visual design builder | frontend/src/components/InvoicePrintBuilder.jsx, frontend/src/utils/quotationDesign.js, backend/models/Quotation.js, backend/routes/quotationRoutes.js, backend/routes/orderRoutes2.js | Integrated the shared drag-and-drop builder in quotation-only mode, tenant-scoped preview and save routes, quotation-owned design snapshot, and custom-layout Print/PDF preview. Further browser and asset-retention QA remains |
| Quotation lifecycle in customer CRM timeline | backend/routes/clientRoutes.js, backend/utils/clientActivityTimeline.js, frontend/src/components/ClientActivityPanel.jsx, frontend/src/pages/Quotations.jsx | Implemented for draft, revision, send, view, accept, reject, expiry, cancellation, conversion and link activity; tenant-scoped lookup is indexed and converted quotations open their invoice |
| Filtered multi-page Excel export | frontend/src/utils/quotationExport.js, frontend/src/pages/Quotations.jsx | Implemented: exports every matching current quotation into separate summary and line-item sheets; two-pass consistency verification, page/ID validation, bounded 8-page concurrency, visible progress, numeric amount and percentage formats; excludes internal notes, record IDs and bearer tokens | Workbook construction is a separately tested utility; numeric amounts remain numeric, percentages/dates use Excel formats, and formula-looking text remains text. 
| Quotation follow-ups and calendar integration | backend/models/ClientActivity.js, backend/models/Calendar.js, backend/routes/quotationRoutes.js, backend/routes/clientRoutes.js, backend/routes/calendar.js, frontend/src/pages/Quotations.jsx | Implemented: quotation-specific follow-up activities, due/overdue dashboard counts, linked calendar reminders, status/date synchronization and CRM timeline integration without duplicate calendar activity |
| Quotation performance analytics | backend/routes/quotationRoutes.js, backend/utils/quotationReportMetrics.js, frontend/src/components/QuotationAnalyticsPanel.jsx | Implemented: date-range status funnel, monthly quoted value, top customers and items, acceptance/conversion rates and time-to-acceptance; report excludes realised sales/revenue |
| Advanced staff-level analytics and salesperson attribution | User role and assignment models must be confirmed before reporting salesperson comparisons | Not complete |
| Detailed permission roles and organization-level quotation preferences | Existing authorization model needs to be extended | Not complete |

## Quality and verification notes

- Base commit inspected before this implementation phase: 053561a450477683705e6bd367b52c41b33fbaa3 on main.
- CI run 53258701423 completed successfully for commit 91889d2c18e5f7a559aa95e39222c00d458b8a9d: 642 backend regression tests passed, the standalone MongoDB compensation integration test passed, frontend lint/tests/build passed, and Chromium plus Microsoft Edge invoice-print checks passed.
- Conversion and revision routes intentionally use MongoDB transactions. Do not deploy these workflows against a standalone MongoDB server.
- The Send email action uses the existing server EMAIL_USER / EMAIL_PASS Gmail configuration. It sends a formatted HTML and plain-text quotation body, records the mail-server result, and deliberately does not attach a PDF yet.
- PUBLIC_APP_URL must be configured as the deployed frontend base URL to enable customer links and the email's response button. Its origin is automatically included in API CORS; production links require HTTPS and FRONTEND_URLS remains explicitly required.
- Public links use 32 random bytes; only their SHA-256 hashes are stored. Links expire after 90 days, rotate when a new link is generated, and are revoked by staff or when a quotation is superseded, cancelled or converted. Customer responses are atomically limited to one accept or reject action.
- Staff can revoke an active customer link without cancelling the quotation; the quotation detail panel also shows first-view time and link-open count.
- Public customer pages expose a field allow-list, never the internal notes, tenant/user IDs, product IDs, custom fields or mail-send lock. Opening a link records Viewed; one customer response is accepted atomically and recorded with the submitted name and comment. Organization logo images are returned only when the stored image path belongs to the same business account and are loaded from the configured API origin, not from the customer frontend origin. WhatsApp sharing is a user-initiated handoff to wa.me with a prefilled message; the app does not claim that WhatsApp has sent or delivered the message.
- The Mark sent manually action only records the staff member's report; it does not claim external delivery occurred.
- An interrupted SMTP attempt is marked Needs review rather than automatically retried. Staff must check the sender's Sent folder and customer's mailbox before retrying, because SMTP may have accepted a message before a connection was lost.
- The quotation print page supports A4/A5 and portrait/landscape with browser-generated named page rules. Automated Chromium and Edge tests compare actual PDF MediaBox dimensions for all four formats. The shared custom quotation renderer is also exercised in real browsers for all four layouts, long multilingual item tables, continuation pages, PDF page geometry and exclusion of injected invoice settlement fields.
- Revision comparison uses immutable saved revision snapshots and a restricted response projection. It compares supplier bank name, account number, branch and IFSC as well as business identity, while excluding internal notes and retaining each revision's currency.
- The quotation detail workspace now opens the shared visual print builder in quotation mode, with a quotation-only field palette and a saved design snapshot per quotation. The secure customer portal now detects that saved layout and displays the same server-rendered quotation document; its browser-tested standalone print view has a Print / Save PDF control and rejects rotated or revoked customer tokens. The backend enforces the quotation-only field allow-list when creating, saving, revising, duplicating, and previewing layouts, so invoice settlement fields cannot be injected through a crafted API request. Invoice-only settlement fields remain excluded from the quotation canvas and print output. Real-browser customer-portal parity and saved background-asset retention remain explicit verification items.

- Quotation numbering and new-document defaults are configurable per business; settings changes do not rewrite existing quotation snapshots or numbers.

- Follow-up quality refinement: only the current Draft/Sent/Viewed quotation can schedule or reopen proposal follow-ups; accepted and terminal proposals preserve follow-up history as read-only. The dashboard separates upcoming reminders from overdue ones.
