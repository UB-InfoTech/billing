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
| Independent per-business quotation numbering and defaults | backend/models/QuotationCounter.js, backend/routes/quotationRoutes.js | Implemented |
| Server-side input allow-list and paise-safe financial calculation | backend/utils/quotationInput.js, backend/utils/quotationFinancials.js | Implemented |
| Dashboard, search, filters, summary and pagination API | backend/routes/quotationRoutes.js | Implemented |
| Draft create/edit/delete, duplicate, send-recording, accept/reject/cancel | backend/routes/quotationRoutes.js | Implemented |
| Responsive quotation workspace and customer/product selection | frontend/src/pages/Quotations.jsx, frontend/src/pages/Quotations.css | Initial version implemented; further usability polish remains |
| Immutable version snapshots, version history and current-version invariant | backend/models/Quotation.js, backend/routes/quotationRoutes.js | Implemented |
| Create a revision with reason and retain superseded versions | backend/routes/quotationRoutes.js, frontend/src/pages/Quotations.jsx | Implemented |
| Accepted quotation to invoice conversion | backend/routes/quotationRoutes.js | Implemented |
| Conversion idempotency and duplicate prevention | backend/models/Order2.js, backend/server.js | Implemented with tenant-scoped unique index |
| Invoice stock movement, workflow rules and customer totals during conversion | backend/routes/quotationRoutes.js and existing invoice utilities | Implemented inside the conversion transaction |
| Carry payment terms, item, tax, discount and extra charge values into invoice | backend/routes/quotationRoutes.js, backend/models/Order2.js | Implemented |
| Invoice form preview and editable print fields for shipping / other charges | frontend/src/pages/Order2.jsx, frontend/src/components/InvoicePrintBuilder.jsx, frontend/src/utils/invoiceTemplateLibrary.js | Implemented |
| Print preview and printed invoice breakdown for extra charges | backend/utils/invoicePrintPreview.js, backend/utils/invoiceDesign.js, backend/public/invoiceTable.ejs | Implemented |
| Calculation, input and invoice-design regression tests | backend/test/quotation-financials.test.js, backend/test/quotation-input.test.js, backend/test/order-financials.test.js, backend/test/order-edit-policy.test.js, backend/test/invoice-design.test.js | Added; new CI run pending |
| Real email / WhatsApp provider delivery and delivery receipts | Provider-backed workflow still required; current send action only records a user-reported share | Not complete |
| Secure public customer view, external acceptance and audit proof | Tokenized customer-facing workflow still required | Not complete |
| Visual before/after comparison between quotation revisions | Version history is available; a field-level comparison view remains | Not complete |
| Shared invoice visual builder and professionally designed quotation templates | Quotation still uses its own print layout; full invoice-builder/template-library integration remains | Not complete |
| Follow-ups, CRM timeline, calendar automation, exports and advanced quotation analytics | Integration with current CRM/calendar/report conventions remains | Not complete |
| Detailed permission roles and organization-level quotation preferences | Existing authorization model needs to be extended | Not complete |

## Quality and verification notes

- Base commit inspected before this implementation phase: 053561a450477683705e6bd367b52c41b33fbaa3 on main.
- The prior CI run for that base commit completed successfully across backend checks, frontend checks, Chromium print checks and Microsoft Edge print checks.
- The current implementation has not been verified by its new CI run yet. Dependency installation, automated tests, MongoDB replica-set integration tests, lint, production build and browser checks must all pass before this phase can be considered verified.
- Conversion and revision routes intentionally use MongoDB transactions. Do not deploy these workflows against a standalone MongoDB server.
- Quotation sending still records the staff member's report of sending; it does not claim email or WhatsApp delivery occurred.
- The quotation print page is still a dedicated quotation layout. It is not yet a fully editable quotation version of the invoice visual builder.
