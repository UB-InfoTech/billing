const test = require("node:test");
const assert = require("node:assert/strict");
const Quotation = require("../models/Quotation");
const {
  normalizeScheduledQuotationReminderInput,
  canScheduleQuotationEmailReminder
} = require("../utils/quotationReminder");

test("scheduled quotation reminders accept a future due time and a bounded optional message", () => {
  const now = new Date("2027-01-02T10:00:00.000Z");
  const dueAt = "2027-01-03T04:30:00.000Z";
  const result = normalizeScheduledQuotationReminderInput({
    dueAt,
    message: "  Please let us know if you have any questions.  "
  }, now);
  assert.equal(result.dueAt.toISOString(), dueAt);
  assert.equal(result.message, "Please let us know if you have any questions.");
});

test("scheduled quotation reminder input rejects invalid, near-term, past and excessive dates", () => {
  const now = new Date("2027-01-02T10:00:00.000Z");
  assert.throws(() => normalizeScheduledQuotationReminderInput({ dueAt: "invalid" }, now), /valid reminder date/i);
  assert.throws(() => normalizeScheduledQuotationReminderInput({ dueAt: "2027-01-02T10:01:00.000Z" }, now), /at least two minutes/i);
  assert.throws(() => normalizeScheduledQuotationReminderInput({ dueAt: "2027-01-01T10:00:00.000Z" }, now), /at least two minutes/i);
  assert.throws(() => normalizeScheduledQuotationReminderInput({ dueAt: "2028-02-10T10:00:00.000Z" }, now), /up to one year/i);
  assert.throws(() => normalizeScheduledQuotationReminderInput({
    dueAt: "2027-01-03T10:00:00.000Z",
    message: "x".repeat(2001)
  }, now), /2,000 characters/i);
});

test("only current sent or viewed quotations within their validity period can receive scheduled email reminders", () => {
  const now = new Date("2027-01-02T10:00:00.000Z");
  for (const status of ["Sent", "Viewed"]) {
    assert.equal(canScheduleQuotationEmailReminder({
      status,
      isCurrentRevision: true,
      expiryDate: "2027-01-05T00:00:00.000Z"
    }, now), true);
  }
  for (const quotation of [
    { status: "Draft", isCurrentRevision: true },
    { status: "Accepted", isCurrentRevision: true },
    { status: "Sent", isCurrentRevision: false },
    { status: "Sent", isCurrentRevision: true, expiryDate: "2026-12-31T00:00:00.000Z" }
  ]) {
    assert.equal(canScheduleQuotationEmailReminder(quotation, now), false);
  }
});

test("quotation reminder persistence is embedded, indexed by due time and hides worker attempt tokens", () => {
  const reminder = Quotation.schema.path("emailReminder").schema;
  assert.deepEqual(reminder.path("status").enumValues, [
    "Pending", "Sending", "Sent", "Failed", "Needs review", "Cancelled"
  ]);
  assert.equal(reminder.path("attemptToken").options.select, false);
  assert.equal(reminder.path("recipient").options.required, true);
  assert.equal(Quotation.schema.path("emailReminder").options.default, null);
  const indexes = Quotation.schema.indexes().map(([keys, options]) => ({ keys, options }));
  assert.ok(indexes.some(index =>
    index.options.name === "quotation_email_reminder_queue" &&
    index.keys["emailReminder.status"] === 1 &&
    index.keys["emailReminder.dueAt"] === 1
  ));
});
