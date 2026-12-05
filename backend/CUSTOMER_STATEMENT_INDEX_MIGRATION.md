# Customer statement and timeline index migration

The customer statement and customer activity timeline query paths use tenant-scoped compound indexes. The application declares these indexes in the Mongoose models, and this migration creates or verifies them in an existing MongoDB database.

The application does **not** build these eight indexes as part of every server startup. Run the migration deliberately as part of deployment.

## Before running

1. Confirm a recent MongoDB backup exists and that it can be restored.
2. Deploy the application revision containing the customer statement and timeline index definitions.
3. Use the same MongoDB connection string and database that the application uses. Do not point the migration at a staging or empty database by mistake.
4. Schedule the index build for a period when the database can tolerate additional disk I/O and CPU use. The migration does not modify customer, invoice, payment, Credit Note, or expense records.

## Run

From the backend directory:

~~~bash
npm run migrate:customer-statement-indexes
~~~

The command is repeatable. For each index it reports whether a compatible index already exists or a new one was created.

The migration stops with an actionable error when a stable index name is already attached to a different key pattern, or when that named index is hidden, sparse, or partial. Resolve that conflict deliberately; do not drop an index just to make the migration pass. An unrelated index with the same key pattern is not considered sufficient when it is hidden, sparse, or partial, because it may not serve every customer query.

## Indexes managed

| Collection model | Index name | Key pattern |
|---|---|---|
| Order2 | stmt_prev_customer_history | createdBy, financialHistory.previous.clientId, orderDate, createdAt |
| Order2 | stmt_next_customer_history | createdBy, financialHistory.next.clientId, orderDate, createdAt |
| CreditNote | stmt_creditnote_customer_date | createdBy, clientId, creditNoteDate, createdAt |
| CreditNote | stmt_creditnote_invoice_date | createdBy, originalOrderId, creditNoteDate, createdAt |
| Order2 | timeline_customer_updated | createdBy, clientId, updatedAt, createdAt |
| Order2 | timeline_previous_customer_updated | createdBy, financialHistory.previous.clientId, updatedAt, createdAt |
| Order2 | timeline_next_customer_updated | createdBy, financialHistory.next.clientId, updatedAt, createdAt |
| Expense | timeline_customer_expense_date | createdBy, clientId, date, createdAt |

The owner field is first in each compound key so records from different business accounts are not mixed by these query paths.

## Verify

- Confirm the command completes with the message: Customer statement indexes are ready.
- Run the same command once more. It should report the indexes as already present instead of rebuilding them.
- Check the MongoDB server logs for index-build errors or resource pressure before declaring the deployment complete.
- Run the backend test suite and the financial workflow integration test after deployment.

This migration does not rebuild financial summaries or alter balances. It only creates or verifies query indexes.