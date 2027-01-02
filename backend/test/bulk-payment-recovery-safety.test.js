const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isValidBulkPaymentRecoveryAllocation,
  hasUniqueBulkPaymentRecoveryAllocations,
  matchesBulkPaymentRecoveryAllocation
} = require("../utils/bulkPaymentRecoverySafety");

const allocation = () => ({
  invoiceId: "aaaaaaaaaaaaaaaaaaaaaaaa",
  paymentId: "bbbbbbbbbbbbbbbbbbbbbbbb",
  appliedAmount: 125.5,
  paymentSnapshot: {
    amount: 125.5,
    paymentDate: new Date("2026-12-28T08:30:00.000Z"),
    method: "UPI",
    amountReference: "BATCH-2026-001",
    processedBy: "cccccccccccccccccccccccc",
    customFields: { terminal: "COUNTER-1", note: "Original entry" }
  }
});

const payment = (source = allocation()) => ({
  _id: source.paymentId,
  ...source.paymentSnapshot
});

test("a complete batch allocation retains an exact original payment snapshot", () => {
  const item = allocation();
  assert.equal(isValidBulkPaymentRecoveryAllocation(item), true);
  assert.equal(
    matchesBulkPaymentRecoveryAllocation(payment(item), item, "BATCH-2026-001"),
    true
  );
});

test("recovery refuses a payment whose amount, date, method, reference, processor or custom fields changed", () => {
  const item = allocation();
  const changes = [
    { amount: 125 },
    { paymentDate: new Date("2026-12-29T08:30:00.000Z") },
    { method: "Cash" },
    { amountReference: "ANOTHER-BATCH" },
    { processedBy: "dddddddddddddddddddddddd" },
    { customFields: { terminal: "COUNTER-2", note: "Edited entry" } }
  ];

  for (const change of changes) {
    assert.equal(
      matchesBulkPaymentRecoveryAllocation({ ...payment(item), ...change }, item, "BATCH-2026-001"),
      false,
      "Changed payment details must be preserved for manual review."
    );
  }
});

test("older recovery allocations without original snapshots are not eligible for automatic retry", () => {
  const item = allocation();
  delete item.paymentSnapshot;
  assert.equal(isValidBulkPaymentRecoveryAllocation(item), false);
  assert.equal(matchesBulkPaymentRecoveryAllocation(payment(), item, "BATCH-2026-001"), false);
});

test("the stored snapshot amount must agree with the recorded invoice allocation", () => {
  const item = allocation();
  item.paymentSnapshot.amount = 125.49;
  assert.equal(isValidBulkPaymentRecoveryAllocation(item), false);
});

test("duplicate payment IDs cannot be retried as separate allocations", () => {
  const first = allocation();
  const second = { ...allocation(), invoiceId: "eeeeeeeeeeeeeeeeeeeeeeee" };
  assert.equal(hasUniqueBulkPaymentRecoveryAllocations([first, second]), false);
  assert.equal(hasUniqueBulkPaymentRecoveryAllocations([first]), true);
  assert.equal(hasUniqueBulkPaymentRecoveryAllocations([]), false);
});

test("payment processor IDs compare consistently before and after MongoDB ObjectId casting", () => {
  const item = allocation();
  const storedPayment = payment(item);
  storedPayment.processedBy = {
    toHexString: () => "cccccccccccccccccccccccc",
    toString: () => "cccccccccccccccccccccccc"
  };
  assert.equal(
    matchesBulkPaymentRecoveryAllocation(storedPayment, item, "BATCH-2026-001"),
    true
  );
});
