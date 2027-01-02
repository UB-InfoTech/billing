const test = require("node:test");
const assert = require("node:assert/strict");
const {
  QUOTATION_REMINDER_STATUSES,
  normalizeQuotationReminderQueueQuery,
  buildQuotationReminderQueueQuery
} = require("../utils/quotationReminderQueue");

test("quotation reminder queue defaults to scheduled items and clamps page size safely", () => {
  assert.deepEqual(normalizeQuotationReminderQueueQuery({}), {
    status: "Pending",
    page: 1,
    limit: 10,
    search: ""
  });
  assert.deepEqual(normalizeQuotationReminderQueueQuery({
    status: "Failed",
    page: "3.9",
    limit: "500",
    search: "  QT-42  "
  }), {
    status: "Failed",
    page: 3,
    limit: 50,
    search: "QT-42"
  });
});

test("quotation reminder queue rejects unsupported statuses rather than silently broadening results", () => {
  assert.throws(
    () => normalizeQuotationReminderQueueQuery({ status: "Sending;Cancelled" }),
    /valid quotation reminder status/i
  );
});

test("quotation reminder queue queries stay scoped to the business and current quotation revision", () => {
  const filters = normalizeQuotationReminderQueueQuery({ status: "Needs review" });
  const query = buildQuotationReminderQueueQuery("business-user-id", filters);
  assert.equal(query.createdBy, "business-user-id");
  assert.equal(query.isCurrentRevision, true);
  assert.equal(query["emailReminder.status"], "Needs review");
  assert.deepEqual(QUOTATION_REMINDER_STATUSES, [
    "Pending", "Sending", "Sent", "Failed", "Needs review", "Cancelled"
  ]);
});

test("quotation reminder queue search treats user input as literal text", () => {
  const filters = normalizeQuotationReminderQueueQuery({ status: "all", search: "QT.*[42]" });
  const query = buildQuotationReminderQueueQuery("business-user-id", filters);
  assert.deepEqual(query["emailReminder.status"].$in, QUOTATION_REMINDER_STATUSES);
  assert.equal(query.$or.length, 4);
  assert.equal(query.$or[0].quoteNumber.test("QT.*[42]"), true);
  assert.equal(query.$or[0].quoteNumber.test("QT-xx-42"), false);
});


test("overdue reminder filtering returns only pending reminders whose due time has passed", () => {
  const now = new Date("2027-01-02T12:00:00.000Z");
  const filters = normalizeQuotationReminderQueueQuery({ status: "Overdue" });
  const query = buildQuotationReminderQueueQuery("business-user-id", filters, now);
  assert.equal(query["emailReminder.status"], "Pending");
  assert.deepEqual(query.status.$in, ["Sent", "Viewed"]);
  assert.equal(query["emailReminder.dueAt"].$lt, now);
  assert.equal(query.isCurrentRevision, true);
});


test("upcoming reminder filtering excludes reminders that are already overdue", () => {
  const now = new Date("2027-01-02T12:00:00.000Z");
  const filters = normalizeQuotationReminderQueueQuery({ status: "Upcoming" });
  const query = buildQuotationReminderQueueQuery("business-user-id", filters, now);
  assert.equal(query["emailReminder.status"], "Pending");
  assert.deepEqual(query.status.$in, ["Sent", "Viewed"]);
  assert.equal(query["emailReminder.dueAt"].$gte, now);
});
