# Credit Note numbering migration

Credit Note numbers are unique **within one business**, not globally across all business accounts. Automatic numbers keep the existing visible format CN-YYYY-00001, while each business has its own yearly counter.

## Before deploying the tenant-scoped numbering change

1. Take a verified MongoDB backup.
2. Pause Credit Note create/edit writes or put the application into maintenance mode. Do not run this migration while the old application is still creating Credit Notes.
3. From the backend directory, run:

       npm run migrate:credit-note-numbering

4. Confirm the command reports that tenant numbering is ready. Resolve any duplicate-number or index-conflict error before proceeding.
5. Deploy the application version containing the tenant-scoped Credit Note model and route changes, then resume writes.

## What the migration does

- Checks for duplicate Credit Note numbers **inside the same business**. If any are found, it stops before changing indexes or counters.
- Creates the unique compound index on business owner and Credit Note number.
- Seeds each existing user's yearly counter from the highest of their own recorded sequence and the previous global counter. This avoids reusing numbers that were previously issued or consumed by failed/removed records.
- Removes the old single-field global Credit Note number index only after the new index and counters are ready.
- Preserves the old counter documents; the new application uses business-specific counter keys.

The migration is repeatable. Running it again verifies the expected index and uses the MongoDB maximum-value update when seeding counters, so it will not reduce a counter.

## Legacy records

Records with no valid business owner are excluded from the tenant unique index and reported by the migration. They are not assigned to a business automatically. Review and repair those records separately; do not guess their owner.