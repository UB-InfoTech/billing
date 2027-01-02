const { escapeRegex } = require("./escapeRegex");

const QUOTATION_REMINDER_STATUSES = [
  "Pending",
  "Sending",
  "Sent",
  "Failed",
  "Needs review",
  "Cancelled"
];

function invalidInput(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function normalizeQuotationReminderQueueQuery(input = {}) {
  const requestedStatus = String(input.status || "Pending").trim();
  if (requestedStatus !== "all" && !["Upcoming", "Overdue"].includes(requestedStatus) && !QUOTATION_REMINDER_STATUSES.includes(requestedStatus)) {
    throw invalidInput("Choose a valid quotation reminder status.");
  }

  const rawPage = Number(input.page);
  const rawLimit = Number(input.limit);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.min(100000, Math.floor(rawPage)) : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(50, Math.floor(rawLimit)) : 10;
  const search = String(input.search || "").trim().slice(0, 100);

  return { status: requestedStatus, page, limit, search };
}

function buildQuotationReminderQueueQuery(createdBy, filters, now = new Date()) {
  const query = {
    createdBy,
    isCurrentRevision: true,
    "emailReminder.status": filters.status === "all"
      ? { $in: [...QUOTATION_REMINDER_STATUSES] }
      : ["Upcoming", "Overdue"].includes(filters.status) ? "Pending" : filters.status
  };

  if (filters.status === "Overdue" || filters.status === "Upcoming") {
    query.status = { $in: ["Sent", "Viewed"] };
    query["emailReminder.dueAt"] = filters.status === "Overdue" ? { $lt: now } : { $gte: now };
  }

  if (filters.search) {
    const expression = new RegExp(escapeRegex(filters.search), "i");
    query.$or = [
      { quoteNumber: expression },
      { "customerSnapshot.displayName": expression },
      { "customerSnapshot.email": expression },
      { subject: expression }
    ];
  }

  return query;
}

module.exports = {
  QUOTATION_REMINDER_STATUSES,
  normalizeQuotationReminderQueueQuery,
  buildQuotationReminderQueueQuery
};
