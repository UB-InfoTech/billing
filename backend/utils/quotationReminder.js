function inputError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

const ACTIVE_QUOTATION_STATUSES = new Set(["Sent", "Viewed"]);
const MAX_REMINDER_SCHEDULE_DAYS = 365;
const MIN_REMINDER_LEAD_MS = 2 * 60 * 1000;

function normalizeScheduledQuotationReminderInput(input = {}, now = new Date()) {
  const current = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  const dueAt = input.dueAt instanceof Date ? new Date(input.dueAt.getTime()) : new Date(input.dueAt);
  if (Number.isNaN(current.getTime()) || Number.isNaN(dueAt.getTime())) {
    throw inputError("Choose a valid reminder date and time.");
  }
  if (dueAt.getTime() < current.getTime() + MIN_REMINDER_LEAD_MS) {
    throw inputError("Schedule the customer email reminder at least two minutes from now.");
  }
  if (dueAt.getTime() > current.getTime() + MAX_REMINDER_SCHEDULE_DAYS * 86400000) {
    throw inputError("A customer email reminder can be scheduled up to one year ahead.");
  }
  const message = String(input.message || "").trim();
  if (message.length > 2000) {
    throw inputError("The reminder message must be 2,000 characters or fewer.");
  }
  return { dueAt, message };
}

function canScheduleQuotationEmailReminder(quotation, now = new Date()) {
  if (!quotation || quotation.isCurrentRevision === false ||
      !ACTIVE_QUOTATION_STATUSES.has(String(quotation.status || ""))) return false;
  const current = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(current.getTime())) return false;
  const expiryDate = quotation.expiryDate ? new Date(quotation.expiryDate) : null;
  if (!expiryDate || Number.isNaN(expiryDate.getTime())) return !quotation.expiryDate;
  const todayStart = new Date(current.getTime());
  const istOffset = 330 * 60000;
  todayStart.setTime(Math.floor((todayStart.getTime() + istOffset) / 86400000) * 86400000 - istOffset);
  return expiryDate >= todayStart;
}

function getReminderCancellationReason(status) {
  const value = String(status || "");
  if (value === "Accepted") return "The customer accepted the quotation.";
  if (value === "Rejected") return "The customer rejected the quotation.";
  if (value === "Expired") return "The quotation expired.";
  if (value === "Cancelled") return "The quotation was cancelled.";
  if (value === "Converted") return "The quotation was converted into an invoice.";
  return "The quotation is no longer active.";
}

module.exports = {
  ACTIVE_QUOTATION_STATUSES,
  MAX_REMINDER_SCHEDULE_DAYS,
  normalizeScheduledQuotationReminderInput,
  canScheduleQuotationEmailReminder,
  getReminderCancellationReason
};
