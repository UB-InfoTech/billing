import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";

const REMINDER_TABS = [
  { value: "Pending", label: "Scheduled", count: "Pending" },
  { value: "Overdue", label: "Overdue", count: "overdue" },
  { value: "Failed", label: "Failed", count: "Failed" },
  { value: "Needs review", label: "Needs review", count: "Needs review" },
  { value: "Sending", label: "Sending", count: "Sending" },
  { value: "Sent", label: "Sent", count: "Sent" },
  { value: "all", label: "All activity", count: null }
];

const initialData = {
  reminders: [],
  total: 0,
  page: 1,
  limit: 10,
  pages: 1,
  counts: {},
  overdue: 0
};

function dateTimeText(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not recorded";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function amountText(value, currency) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: String(currency || "INR").toUpperCase(),
      maximumFractionDigits: 2
    }).format(amount);
  } catch {
    return amount.toLocaleString("en-IN", { maximumFractionDigits: 2 }) + " " + String(currency || "INR");
  }
}

function isOverdue(reminder, serverTime) {
  if (reminder?.status !== "Pending" || !reminder?.dueAt) return false;
  const dueAt = new Date(reminder.dueAt).getTime();
  const now = new Date(serverTime || Date.now()).getTime();
  return Number.isFinite(dueAt) && Number.isFinite(now) && dueAt < now;
}

export default function QuotationReminderDashboard({
  apiBase,
  authConfig,
  onOpenQuotation,
  refreshToken = 0
}) {
  const [data, setData] = useState(initialData);
  const [status, setStatus] = useState("Pending");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        status,
        search,
        page: String(page),
        limit: "10"
      });
      const response = await axios.get(
        apiBase + "/api/quotations/reminders?" + params.toString(),
        authConfig
      );
      if (requestId !== requestRef.current) return;
      setData({ ...initialData, ...(response.data || {}) });
      if (response.data?.pages && page > response.data.pages) {
        setPage(response.data.pages);
      }
    } catch (requestError) {
      if (requestId === requestRef.current) {
        setError(requestError.response?.data?.message || "Scheduled reminders could not be loaded.");
      }
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [apiBase, authConfig, page, search, status]);

  useEffect(() => {
    load();
    return () => {
      requestRef.current += 1;
    };
  }, [load, refreshToken]);

  const selectStatus = value => {
    setStatus(value);
    setPage(1);
  };

  const submitSearch = event => {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const clearSearch = () => {
    setSearchInput("");
    setSearch("");
    setPage(1);
  };

  const cancelReminder = async reminder => {
    if (!reminder?._id || reminder.emailReminder?.status !== "Pending" || busyId) return;
    const quoteNumber = reminder.quoteNumber || "this quotation";
    if (!window.confirm("Cancel the scheduled email reminder for " + quoteNumber + "? The quotation itself will remain unchanged.")) return;
    const key = String(reminder._id);
    setBusyId(key);
    setError("");
    try {
      await axios.post(
        apiBase + "/api/quotations/" + encodeURIComponent(key) + "/reminder/cancel",
        {},
        authConfig
      );
      await load();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "The scheduled reminder could not be cancelled.");
    } finally {
      setBusyId("");
    }
  };

  const counts = data.counts || {};
  const upcoming = Math.max(0, Number(counts.Pending || 0) - Number(data.overdue || 0));
  const metrics = [
    { label: "Upcoming", value: upcoming, status: "Upcoming" },
    { label: "Overdue", value: Number(data.overdue || 0), status: "Overdue", overdue: true },
    { label: "Failed", value: Number(counts.Failed || 0), status: "Failed" },
    { label: "Needs review", value: Number(counts["Needs review"] || 0), status: "Needs review" }
  ];

  return (
    <section className="quotation-reminder-dashboard" aria-labelledby="quotation-reminder-dashboard-title">
      <div className="quotation-reminder-dashboard-heading">
        <div>
          <span className="quotation-reminder-eyebrow">CUSTOMER COMMUNICATION</span>
          <h2 id="quotation-reminder-dashboard-title">Email reminder centre</h2>
          <p>See what is scheduled, what needs attention and what has already been sent.</p>
        </div>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={load} disabled={loading}>
          <i className={"bi " + (loading ? "bi-arrow-repeat" : "bi-arrow-clockwise") + " me-1"} aria-hidden="true"/>
          Refresh
        </button>
      </div>

      <div className="quotation-reminder-metrics">
        {metrics.map(metric => (
          <button
            type="button"
            key={metric.label}
            className={"quotation-reminder-metric" + (metric.overdue ? " is-overdue" : "")}
            onClick={() => selectStatus(metric.status)}
            aria-label={"Show " + metric.label.toLowerCase() + " email reminders"}
          >
            <span>{metric.label}</span>
            <strong>{metric.value.toLocaleString("en-IN")}</strong>
          </button>
        ))}
      </div>

      <div className="quotation-reminder-toolbar">
        <div className="quotation-reminder-tabs" role="group" aria-label="Filter email reminders">
          {REMINDER_TABS.map(tab => (
            <button
              type="button"
              key={tab.value}
              className={"quotation-reminder-tab" + (status === tab.value ? " is-active" : "")}
              onClick={() => selectStatus(tab.value)}
              aria-pressed={status === tab.value}
            >
              {tab.label}
              {tab.count && <span>{Number(tab.count === "overdue" ? data.overdue || 0 : counts[tab.count] || 0).toLocaleString("en-IN")}</span>}
            </button>
          ))}
        </div>
        <form className="quotation-reminder-search" onSubmit={submitSearch}>
          <label className="visually-hidden" htmlFor="quotation-reminder-search">Search email reminders</label>
          <input
            id="quotation-reminder-search"
            type="search"
            className="form-control form-control-sm"
            value={searchInput}
            onChange={event => setSearchInput(event.target.value)}
            placeholder="Search quotation or customer"
          />
          {search && <button type="button" className="btn btn-sm btn-light border" onClick={clearSearch}>Clear</button>}
          <button type="submit" className="btn btn-sm btn-outline-primary">Search</button>
        </form>
      </div>

      {error && <div className="alert alert-danger py-2 mb-2" role="alert">{error}</div>}
      {loading ? (
        <div className="quotation-reminder-empty" role="status">
          <span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Loading reminders…
        </div>
      ) : data.reminders.length ? (
        <>
          <div className="quotation-reminder-list">
            {data.reminders.map(reminder => {
              const emailReminder = reminder.emailReminder || {};
              const overdue = isOverdue(emailReminder, data.serverTime);
              const busy = busyId === String(reminder._id);
              const stateClass = String(emailReminder.status || "").toLowerCase().replace(/[^a-z]+/g, "-");
              return (
                <article className="quotation-reminder-item" key={reminder._id}>
                  <div className="quotation-reminder-main">
                    <div className="quotation-reminder-copy">
                      <div className="quotation-reminder-title-row">
                        <button
                          type="button"
                          className="quotation-link-button"
                          onClick={() => onOpenQuotation?.(reminder)}
                        >
                          {reminder.quoteNumber || "Quotation"}
                        </button>
                        <span className={"quotation-reminder-status " + stateClass}>{emailReminder.status}</span>
                        {overdue && <span className="quotation-reminder-overdue">Overdue</span>}
                      </div>
                      <strong>{reminder.customerSnapshot?.displayName || "Customer not set"}</strong>
                      <small>{emailReminder.recipient || reminder.customerSnapshot?.email || "No email address recorded"}</small>
                    </div>
                    <strong className="quotation-reminder-amount">{amountText(reminder.grandTotal, reminder.currency)}</strong>
                  </div>
                  <div className="quotation-reminder-meta">
                    <span>{emailReminder.status === "Sent" ? "Sent" : emailReminder.status === "Cancelled" ? "Cancelled" : "Scheduled"}: {dateTimeText(emailReminder.status === "Sent" ? emailReminder.sentAt : emailReminder.status === "Cancelled" ? emailReminder.cancelledAt : emailReminder.dueAt)}</span>
                    <span>Quotation: {reminder.status}</span>
                    {Number(emailReminder.attempts || 0) > 0 && <span>Attempts: {Number(emailReminder.attempts)}</span>}
                  </div>
                  {emailReminder.lastError && (
                    <p className={"quotation-reminder-error" + (emailReminder.status === "Needs review" ? " is-review" : "")}>
                      {emailReminder.lastError}
                    </p>
                  )}
                  {emailReminder.status === "Needs review" && (
                    <p className="quotation-reminder-guidance">Check the sender’s Sent folder and the customer’s mailbox before scheduling another attempt.</p>
                  )}
                  <div className="quotation-reminder-actions">
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => onOpenQuotation?.(reminder)}>
                      Open quotation
                    </button>
                    {emailReminder.status === "Pending" && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger"
                        onClick={() => cancelReminder(reminder)}
                        disabled={Boolean(busyId)}
                      >
                        {busy ? "Cancelling…" : "Cancel reminder"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <div className="quotation-reminder-pagination">
            <span>Showing {((data.page - 1) * data.limit) + 1}–{Math.min(data.page * data.limit, data.total)} of {Number(data.total || 0).toLocaleString("en-IN")}</span>
            <div>
              <button type="button" className="btn btn-sm btn-light border" onClick={() => setPage(value => Math.max(1, value - 1))} disabled={page <= 1}>Previous</button>
              <span>Page {data.page} of {data.pages}</span>
              <button type="button" className="btn btn-sm btn-light border" onClick={() => setPage(value => Math.min(data.pages, value + 1))} disabled={page >= data.pages}>Next</button>
            </div>
          </div>
        </>
      ) : (
        <div className="quotation-reminder-empty">
          {search
            ? "No reminders match this search. Try a quotation number or a different customer name."
            : status === "Pending"
              ? "No customer email reminders are currently scheduled."
              : "There are no reminders in this category yet."}
        </div>
      )}
    </section>
  );
}
