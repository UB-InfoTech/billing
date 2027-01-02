# Quotation module implementation record

## Architecture decisions

- Extend the existing MERN application; do not create a separate project.
- Keep HTTP and business workflows in backend/routes/quotationRoutes.js. No controller layer is introduced.
- Scope every quotation and numbering counter by the authenticated createdBy business account.
- Snapshot customer, organization and item details when a quotation is saved so later master-data edits do not silently rewrite an older proposal.
- Reuse buildInvoiceLineFinancials and getInvoiceTaxBreakdown so quotation totals follow the current invoice paise-rounding and intra/inter-state GST conventions.
- Keep quotations separate from posted invoices. Quotation create, edit and status operations do not call invoice creation, payment, customer-ledger, inventory, e-way bill or credit-note workflows.
- Reuse the existing invoice customer and product pickers in the quotation editor.

## Requirements-to-files traceability

| Requirement area | Implementation location | Current slice |
|---|---|---|
| Tenant-scoped quotation records and snapshots | backend/models/Quotation.js | Implemented |
| Independent per-business numbering and defaults | backend/models/QuotationCounter.js, backend/routes/quotationRoutes.js | Implemented |
| Server-side input allow-list and financial calculation | backend/utils/quotationInput.js, backend/utils/quotationFinancials.js | Implemented |
| Dashboard, search, filtering and pagination API | backend/routes/quotationRoutes.js | Implemented |
| Draft creation/edit/delete, duplicate, send-recording, accept/reject/cancel | backend/routes/quotationRoutes.js | Implemented |
| Quotation dashboard/editor and print-to-browser view | frontend/src/pages/Quotations.jsx, frontend/src/pages/Quotations.css | Initial version implemented |
| Customer and product lookup | frontend/src/pages/Quotations.jsx and existing invoice picker components | Implemented |
| Route registration and navigation | backend/server.js, frontend/src/App.jsx, frontend/src/config/noCodeCatalog.js, frontend/src/components/Navbar.jsx | Implemented |
| Calculation and input regression tests | backend/test/quotation-financials.test.js, backend/test/quotation-input.test.js | Added; execution pending CI |
| Revision history and comparison | Quotation schema reserves relationship fields; revision workflow still required | Not complete |
| Order conversion with idempotency and financial safeguards | Requires downstream Order creation integration | Not complete |
| Shared invoice visual builder and professionally designed template library | Existing builder integration still required | Not complete |
| Real email / WhatsApp provider delivery and delivery receipts | Provider-backed workflow still required; current send action only records a user-reported share | Not complete |
| Secure public customer view and acceptance | Token and customer-facing workflow still required | Not complete |
| Follow-ups, CRM timeline and quotation analytics/export | Integration with current CRM/calendar/report conventions still required | Not complete |
| Detailed permission roles and organization-level quotation preferences | Existing authorization model needs to be extended | Not complete |

## Quality and verification notes

- Base commit inspected: 25eab8580b0b1769e152e515c476bd2fc3f7a959 on main.
- The connected GitHub interface exposes committed repository state, not a local uncommitted working tree.
- Full dependency installation, automated test execution, lint, production builds, MongoDB integration tests and real-browser print checks must be verified by CI before this module can be considered production complete.
- The print view is an initial browser print layout. It is not yet the invoice visual builder and has not been verified against generated PDF dimensions, page breaks or Gujarati sample content.