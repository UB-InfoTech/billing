const express = require("express");
const rateLimit = require("express-rate-limit");
const Quotation = require("../models/Quotation");
const ClientActivity = require("../models/ClientActivity");
const CalendarEvent = require("../models/Calendar");
const {
  hashPublicQuotationToken,
  isValidPublicQuotationToken,
  publicQuotationPayload
} = require("../utils/quotationPublicAccess");

const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store, private");
  res.set("Referrer-Policy", "no-referrer");
  res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  next();
});
const READABLE_STATUSES = new Set(["Sent", "Viewed", "Expired", "Accepted", "Rejected"]);
const RESPONDABLE_STATUSES = ["Sent", "Viewed"];
const responseLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many response attempts. Wait a few minutes and try again." }
});
const readLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 90,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many quotation page requests. Wait a few minutes and try again." }
});

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function indiaDayStart(value = new Date()) {
  const offsetMinutes = 330;
  const local = new Date(new Date(value).getTime() + offsetMinutes * 60 * 1000);
  return new Date(Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate()
  ) - offsetMinutes * 60 * 1000);
}

function tokenFilter(token, now = new Date()) {
  if (!isValidPublicQuotationToken(token)) throw fail(404, "This quotation link is unavailable or has expired.");
  return {
    publicAccessTokenHash: hashPublicQuotationToken(token),
    publicAccessTokenExpiresAt: { $gt: now },
    publicAccessTokenRevokedAt: null,
    isCurrentRevision: true
  };
}

async function loadPublicQuotation(token) {
  const filter = tokenFilter(token);
  const quote = await Quotation.findOne(filter).select("+publicAccessTokenHash").lean();
  if (!quote || !READABLE_STATUSES.has(quote.status)) {
    throw fail(404, "This quotation link is unavailable or has expired.");
  }
  return { quote, filter };
}

async function expireQuotationIfDue(quote, filter, now = new Date()) {
  if (
    !RESPONDABLE_STATUSES.includes(quote.status) ||
    !quote.expiryDate ||
    quote.expiryDate >= indiaDayStart(now)
  ) {
    return quote;
  }

  let session;
  let currentQuote = quote;
  try {
    session = await Quotation.startSession();
    await session.withTransaction(async () => {
      const expired = await Quotation.findOneAndUpdate(
        {
          ...filter,
          _id: quote._id,
          status: { $in: RESPONDABLE_STATUSES },
          isCurrentRevision: true,
          expiryDate: { $lt: indiaDayStart(now) }
        },
        {
          $set: { status: "Expired", publicViewedAt: quote.publicViewedAt || now },
          $push: {
            statusHistory: {
              status: "Expired",
              timestamp: now,
              actor: null,
              note: "Quotation expired before the customer opened the public quotation page."
            }
          }
        },
        { new: true, runValidators: true, session }
      ).select("+publicAccessTokenHash");

      if (expired) {
        // Expiry is a terminal proposal state. Close both reminder surfaces in
        // the same transaction so a failed calendar write cannot leave an
        // apparently actionable CRM follow-up behind.
        await ClientActivity.updateMany(
          {
            createdBy: expired.createdBy,
            relatedQuotationId: expired._id,
            type: "follow_up",
            status: "open"
          },
          { $set: { status: "cancelled", completedAt: null } },
          { session }
        );
        await CalendarEvent.updateMany(
          {
            createdBy: expired.createdBy,
            relatedQuotationId: expired._id,
            status: "open"
          },
          { $set: { status: "cancelled", color: "#94a3b8" } },
          { session }
        );
        currentQuote = expired.toObject();
      } else {
        // Another request may have completed the expiry transition first.
        // Read its committed state rather than returning the stale snapshot.
        currentQuote = await Quotation.findById(quote._id)
          .select("+publicAccessTokenHash")
          .session(session)
          .lean();
      }
    });
    return currentQuote;
  } finally {
    if (session) await session.endSession().catch(() => null);
  }
}

async function recordPublicView(quote, filter, now = new Date()) {
  if (quote.status === "Sent") {
    const viewed = await Quotation.findOneAndUpdate(
      { ...filter, _id: quote._id, status: "Sent", isCurrentRevision: true },
      {
        $set: { status: "Viewed", publicViewedAt: quote.publicViewedAt || now },
        $inc: { publicViewCount: 1 },
        $push: {
          statusHistory: {
            status: "Viewed",
            timestamp: now,
            actor: null,
            note: "Customer opened the secure quotation link."
          }
        }
      },
      { new: true }
    );
    if (viewed) return viewed.toObject();
  }

  const viewed = await Quotation.findOneAndUpdate(
    {
      ...filter,
      _id: quote._id,
      status: { $in: ["Viewed", "Expired", "Accepted", "Rejected"] },
      isCurrentRevision: true
    },
    {
      $set: { publicViewedAt: quote.publicViewedAt || now },
      $inc: { publicViewCount: 1 }
    },
    { new: true }
  );
  return viewed ? viewed.toObject() : null;
}

router.get("/:token", readLimiter, async (req, res) => {
  try {
    const now = new Date();
    const loaded = await loadPublicQuotation(req.params.token);
    let quote = await expireQuotationIfDue(loaded.quote, loaded.filter, now);
    if (!quote || !READABLE_STATUSES.has(quote.status)) {
      throw fail(404, "This quotation link is unavailable or has expired.");
    }
    quote = await recordPublicView(quote, loaded.filter, now);
    if (!quote || !READABLE_STATUSES.has(quote.status)) {
      throw fail(404, "This quotation link is unavailable or has expired.");
    }

    res.set("Cache-Control", "no-store, private");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    return res.json({
      success: true,
      quotation: publicQuotationPayload(quote),
      canRespond: RESPONDABLE_STATUSES.includes(quote.status) &&
        (!quote.expiryDate || quote.expiryDate >= indiaDayStart(now))
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Unable to open this quotation."
    });
  }
});

router.post("/:token/respond", responseLimiter, async (req, res) => {
  let session;
  try {
    const response = String(req.body?.response || "").trim().toLowerCase();
    if (!["accepted", "rejected"].includes(response)) {
      throw fail(400, "Choose whether you accept or reject this quotation.");
    }

    const responseName = String(req.body?.name || "").trim().replace(/\s+/g, " ").slice(0, 120);
    if (!responseName) throw fail(400, "Enter your name before submitting your response.");
    const responseNote = String(req.body?.note || "").trim().slice(0, 1000);
    if (response === "rejected" && !responseNote) {
      throw fail(400, "Add a short reason so the supplier understands your decision.");
    }

    const now = new Date();
    const loaded = await loadPublicQuotation(req.params.token);
    const quote = await expireQuotationIfDue(loaded.quote, loaded.filter, now);
    if (!quote || !RESPONDABLE_STATUSES.includes(quote.status)) {
      throw fail(409, "This quotation can no longer receive a response. Contact the supplier if you need help.");
    }
    if (quote.expiryDate && quote.expiryDate < indiaDayStart(now)) {
      throw fail(409, "This quotation has expired and can no longer be accepted or rejected.");
    }

    const accepted = response === "accepted";
    const status = accepted ? "Accepted" : "Rejected";
    const historyNote = accepted
      ? "Customer accepted through the secure quotation link. Name: " + responseName + "."
      : "Customer rejected through the secure quotation link. Name: " + responseName + ". " + responseNote;
    session = await Quotation.startSession();
    let updated = null;

    await session.withTransaction(async () => {
      updated = await Quotation.findOneAndUpdate(
        {
          ...loaded.filter,
          _id: quote._id,
          status: { $in: RESPONDABLE_STATUSES },
          isCurrentRevision: true,
          $and: [{
            $or: [
              { expiryDate: null },
              { expiryDate: { $gte: indiaDayStart(now) } }
            ]
          }]
        },
        {
          $set: {
            status,
            publicResponseAt: now,
            publicResponseName: responseName,
            publicResponseNote: responseNote,
            ...(accepted ? {
              acceptedAt: now,
              acceptedBy: null,
              acceptanceMethod: "Customer portal"
            } : {
              rejectedAt: now,
              rejectionReason: responseNote
            })
          },
          $push: {
            statusHistory: {
              status,
              timestamp: now,
              actor: null,
              note: historyNote.slice(0, 500)
            },
            sharingHistory: {
              method: "Link",
              recipient: quote.customerSnapshot?.email || "",
              recordedAt: now,
              recordedBy: null,
              result: "recorded",
              note: status + " response submitted by " + responseName + " through the secure quotation page."
            }
          }
        },
        { new: true, runValidators: true, session }
      );

      if (!updated) {
        throw fail(409, "Another response was already recorded or this quotation has expired. Refresh the page for the latest status.");
      }

      // These writes share the quotation status transition's transaction. A
      // failed reminder update therefore cannot leave an Accepted/Rejected
      // quotation with reminders that still appear active.
      await ClientActivity.updateMany(
        { createdBy: updated.createdBy, relatedQuotationId: updated._id, type: "follow_up", status: "open" },
        { $set: { status: "cancelled", completedAt: null } },
        { session }
      );
      await CalendarEvent.updateMany(
        { createdBy: updated.createdBy, relatedQuotationId: updated._id, status: "open" },
        { $set: { status: "cancelled", color: "#94a3b8" } },
        { session }
      );
    });

    res.set("Cache-Control", "no-store, private");
    res.set("Referrer-Policy", "no-referrer");
    return res.json({
      success: true,
      quotation: publicQuotationPayload(updated),
      canRespond: false,
      message: accepted
        ? "Your acceptance has been recorded. Thank you."
        : "Your response has been recorded. Thank you for letting the supplier know."
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Unable to record your response."
    });
  } finally {
    if (session) await session.endSession().catch(() => null);
  }
});

router.post("/:token/request-revision", responseLimiter, async (req, res) => {
  let session;
  try {
    const responseName = String(req.body?.name || "")
      .trim()
      .replace(/\s+/g, " ");
    const responseNote = String(req.body?.note || "")
      .replace(/\r\n?/g, "\n")
      .trim();

    if (!responseName) throw fail(400, "Enter your name before requesting changes.");
    if (responseName.length > 120) throw fail(400, "Your name must be 120 characters or fewer.");
    if (!responseNote) throw fail(400, "Describe the changes you would like the supplier to consider.");
    if (responseNote.length > 1000) throw fail(400, "Your change request must be 1,000 characters or fewer.");

    const now = new Date();
    const loaded = await loadPublicQuotation(req.params.token);
    const quote = await expireQuotationIfDue(loaded.quote, loaded.filter, now);
    if (!quote || !RESPONDABLE_STATUSES.includes(quote.status)) {
      throw fail(409, "This quotation can no longer receive a change request. Contact the supplier if you need help.");
    }
    if (quote.expiryDate && quote.expiryDate < indiaDayStart(now)) {
      throw fail(409, "This quotation has expired. Ask the supplier for an updated proposal.");
    }

    session = await Quotation.startSession();
    let updated = null;
    await session.withTransaction(async () => {
      updated = await Quotation.findOneAndUpdate(
        {
          ...loaded.filter,
          _id: quote._id,
          status: { $in: RESPONDABLE_STATUSES },
          isCurrentRevision: true,
          $and: [{
            $or: [
              { expiryDate: null },
              { expiryDate: { $gte: indiaDayStart(now) } }
            ]
          }]
        },
        {
          $push: {
            revisionRequests: { name: responseName, note: responseNote, requestedAt: now },
            sharingHistory: {
              method: "Link",
              recipient: quote.customerSnapshot?.email || "",
              recordedAt: now,
              recordedBy: null,
              result: "recorded",
              note: "Customer requested quotation changes: " + responseName + "."
            }
          }
        },
        { new: true, runValidators: true, session }
      );

      if (!updated) {
        throw fail(409, "This quotation changed before your request could be saved. Refresh the page and try again.");
      }

      if (updated.clientId) {
        await ClientActivity.create([{
          clientId: updated.clientId,
          createdBy: updated.createdBy,
          relatedQuotationId: updated._id,
          type: "other",
          subject: "Customer requested a quotation revision",
          description: "Requested by " + responseName + ":\n" + responseNote,
          occurredAt: now,
          status: "completed"
        }], { session });
      }
    });

    res.set("Cache-Control", "no-store, private");
    res.set("Referrer-Policy", "no-referrer");
    return res.json({
      success: true,
      quotation: publicQuotationPayload(updated),
      canRespond: true,
      message: "Your change request has been sent to the supplier. You can still respond to this quotation while you wait for an updated proposal."
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Unable to send your change request."
    });
  } finally {
    if (session) await session.endSession().catch(() => null);
  }
});
module.exports = router;
