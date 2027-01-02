import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dashboard = readFileSync(
  new URL("../components/QuotationReminderDashboard.jsx", import.meta.url),
  "utf8"
);

test("quotation reminder centre provides actionable queue filters and safe delivery guidance", () => {
  assert.ok(dashboard.includes("/api/quotations/reminders?"));
  assert.ok(dashboard.includes('value: "Pending", label: "Scheduled"'));
  assert.ok(dashboard.includes('value: "Overdue", label: "Overdue"'));
  assert.ok(dashboard.includes('{ label: "Upcoming", value: upcoming, status: "Upcoming" }'));
  assert.ok(dashboard.includes('value: "Needs review", label: "Needs review"'));
  assert.ok(dashboard.includes('value: "Failed", label: "Failed"'));
  assert.ok(dashboard.includes("onOpenQuotation?.(reminder)"));
  assert.ok(dashboard.includes("/reminder/cancel"));
  assert.ok(dashboard.includes("Check the sender’s Sent folder"));
});

test("quotation reminder centre includes mobile-safe search, pagination and accessible states", () => {
  assert.ok(dashboard.includes('type="search"'));
  assert.ok(dashboard.includes('aria-pressed={status === tab.value}'));
  assert.ok(dashboard.includes("setPage(value => Math.max(1, value - 1))"));
  assert.ok(dashboard.includes('role="alert"'));
  assert.ok(dashboard.includes("quotation-reminder-pagination"));
});
