const express = require("express");
const rateLimit = require("express-rate-limit");
const { createQuotationMailTransport } = require("../utils/quotationMailTransport");
const { escapeHtml, safeHeader } = require("../utils/quotationEmail");
const {
  CODE_TTL_MS,
  VERIFIED_TTL_MS,
  RESEND_COOLDOWN_MS,
  MAX_ATTEMPTS,
  createEmailVerificationChallenge,
  hashEmailVerificationChallenge,
  hashEmailVerificationCode,
  isValidEmailVerificationChallengeId,
  isValidEmailVerificationCode,
  maskCustomerEmail
} = require("../utils/publicQuotationEmailVerification");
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
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many response attempts. Wait a few minutes and try again." }
});
const verificationSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 4,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many verification-code requests. Wait a few minutes and try again." }
});
const verificationCheckLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many verification attempts. Wait a few minutes and try again." }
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

function getEmailVerificationContext(quote, challengeId, now = new Date()) {
  if (quote.requireEmailVerification !== true) return null;
  if (!isValidPublicQuotationChallengeId(challengeId)) {
    throw fail(403, "Verify the customer email address before submitting this response.");
  }
  const verifiedAt = quote.publicResponseOtpVerifiedAt
    ? new Date(quote.publicResponseOtpVerifiedAt)
    : null;
  if (!verifiedAt || !Number.isFinite(verifiedAt.getTime()) ||
    verifiedAt.getTime() < now.getTime() - VERIFIED_TTL_MS) {
    throw fail(403, "Verify the customer email address before submitting this response.");
  }
  const challengeHash = hashEmailVerificationChallenge(challengeId);
  if (quote.publicResponseOtpChallengeHash !== challengeHash) {
    throw fail(403, "Your email verification has expired. Request a new code and try again.");
  }
  return { challengeHash, verifiedAt };
}

function isValidPublicQuotationChallengeId(value) {
  return isValidEmailVerificationChallengeId(value);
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
  const quote = await Quotation.findOne(filter)
    .select("+publicAccessTokenHash +publicResponseOtpChallengeHash +publicResponseOtpVerifiedAt")
    .lean();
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
          $set: {
            status: "Expired",
            publicViewedAt: quote.publicViewedAt || now,
            publicResponseOtpChallengeHash: "",
            publicResponseOtpHash: "",
            publicResponseOtpExpiresAt: null,
            publicResponseOtpAttempts: 0,
            publicResponseOtpLastSentAt: null,
            publicResponseOtpVerifiedAt: null
          },
          $unset: { emailReminder: "" },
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

router.post("/:token/email-verification/send", verificationSendLimiter, async (req, res) => {
  let transporter = null;
  let challenge = null;
  let quotationId = null;
  try {
    const now = new Date();
    const loaded = await loadPublicQuotation(req.params.token);
    const quote = await expireQuotationIfDue(loaded.quote, loaded.filter, now);
    if (!quote || !RESPONDABLE_STATUSES.includes(quote.status)) {
      throw fail(409, "This quotation can no longer receive a response.");
    }
    quotationId = quote._id;
    if (quote.expiryDate && quote.expiryDate < indiaDayStart(now)) {
      throw fail(409, "This quotation has expired and can no longer receive a response.");
    }
    if (quote.requireEmailVerification !== true) {
      throw fail(409, "Email verification is not required for this quotation.");
    }
    const recipient = String(quote.customerSnapshot?.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      throw fail(409, "The supplier needs to add a valid customer email address before verification can be used.");
    }
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      throw fail(503, "Customer email verification is not configured on this server. Contact the supplier.");
    }

    challenge = createEmailVerificationChallenge(quote._id, now);
    const issued = await Quotation.findOneAndUpdate(
      {
        ...loaded.filter,
        _id: quote._id,
        status: { $in: RESPONDABLE_STATUSES },
        isCurrentRevision: true,
        $or: [
          { publicResponseOtpLastSentAt: null },
          { publicResponseOtpLastSentAt: { $exists: false } },
          { publicResponseOtpLastSentAt: { $lte: new Date(now.getTime() - RESEND_COOLDOWN_MS) } }
        ]
      },
      {
        $set: {
          publicResponseOtpChallengeHash: challenge.challengeHash,
          publicResponseOtpHash: challenge.codeHash,
          publicResponseOtpExpiresAt: challenge.expiresAt,
          publicResponseOtpAttempts: 0,
          publicResponseOtpLastSentAt: now,
          publicResponseOtpVerifiedAt: null
        }
      },
      { new: true, runValidators: true }
    );
    if (!issued) throw fail(429, "A verification code was sent recently. Wait one minute before requesting another.");

    transporter = createQuotationMailTransport();
    const quoteNumber = escapeHtml(String(quote.quoteNumber || "Quotation"));
    const safeCode = escapeHtml(challenge.code);
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      replyTo: process.env.EMAIL_USER,
      to: recipient,
      subject: safeHeader("Email verification for quotation " + String(quote.quoteNumber || ""), 240),
      text: [
        "Your email verification code for quotation " + String(quote.quoteNumber || "") + " is " + challenge.code + ".",
        "This code expires in 10 minutes and can be used once.",
        "Do not share this code with anyone. The supplier will never ask you to read it over the phone."
      ].join("\n\n"),
      html: "<div style=\"font-family:Arial,sans-serif;color:#26384d;max-width:520px;margin:auto\">" +
        "<h2 style=\"font-size:18px\">Verify your email address</h2>" +
        "<p>Use this code to respond to quotation <strong>" + quoteNumber + "</strong>.</p>" +
        "<p style=\"font-size:28px;font-weight:700;letter-spacing:5px;padding:12px 16px;background:#f3f6fa;border-radius:8px;display:inline-block\">" + safeCode + "</p>" +
        "<p>This code expires in 10 minutes and can be used once.</p>" +
        "<p style=\"color:#718096;font-size:12px\">Do not share this code with anyone. The supplier will never ask you to read it over the phone.</p></div>"
    });

    return res.json({
      success: true,
      challengeId: challenge.challengeId,
      emailHint: maskCustomerEmail(recipient),
      expiresInSeconds: Math.floor(CODE_TTL_MS / 1000),
      message: "A verification code was sent to " + maskCustomerEmail(recipient) + "."
    });
  } catch (error) {
    if (challenge?.challengeHash && quotationId) {
      await Quotation.updateOne(
        { _id: quotationId, publicResponseOtpChallengeHash: challenge.challengeHash },
        {
          $unset: {
            publicResponseOtpChallengeHash: "",
            publicResponseOtpHash: "",
            publicResponseOtpExpiresAt: "",
            publicResponseOtpAttempts: "",
            publicResponseOtpLastSentAt: "",
            publicResponseOtpVerifiedAt: ""
          }
        }
      ).catch(() => null);
    }
    return res.status(error.status || 502).json({
      success: false,
      message: error.message || "Unable to send the verification code. Try again later."
    });
  } finally {
    if (transporter?.close) {
      try { transporter.close(); } catch { /* SMTP cleanup is best-effort. */ }
    }
  }
});

router.post("/:token/email-verification/verify", verificationCheckLimiter, async (req, res) => {
  try {
    const challengeId = String(req.body?.challengeId || "").trim();
    const code = String(req.body?.code || "").trim();
    if (!isValidEmailVerificationChallengeId(challengeId) || !isValidEmailVerificationCode(code)) {
      throw fail(400, "Enter the six-digit code sent to the saved customer email address.");
    }
    const now = new Date();
    const loaded = await loadPublicQuotation(req.params.token);
    const quote = await expireQuotationIfDue(loaded.quote, loaded.filter, now);
    if (!quote || !RESPONDABLE_STATUSES.includes(quote.status) ||
      (quote.expiryDate && quote.expiryDate < indiaDayStart(now))) {
      throw fail(409, "This quotation can no longer receive a response.");
    }
    if (quote.requireEmailVerification !== true) {
      throw fail(409, "Email verification is not required for this quotation.");
    }

    const challengeHash = hashEmailVerificationChallenge(challengeId);
    const alreadyVerifiedAt = quote.publicResponseOtpVerifiedAt
      ? new Date(quote.publicResponseOtpVerifiedAt)
      : null;
    if (quote.publicResponseOtpChallengeHash === challengeHash &&
      alreadyVerifiedAt && Number.isFinite(alreadyVerifiedAt.getTime()) &&
      alreadyVerifiedAt.getTime() >= now.getTime() - VERIFIED_TTL_MS) {
      return res.json({
        success: true,
        verified: true,
        message: "Email verified. You can now submit one response to this quotation."
      });
    }
    const codeHash = hashEmailVerificationCode(quote._id, challengeId, code);
    const activeChallenge = {
      ...loaded.filter,
      _id: quote._id,
      status: { $in: RESPONDABLE_STATUSES },
      isCurrentRevision: true,
      publicResponseOtpChallengeHash: challengeHash,
      publicResponseOtpExpiresAt: { $gt: now },
      publicResponseOtpAttempts: { $lt: MAX_ATTEMPTS },
      publicResponseOtpVerifiedAt: null
    };
    const verified = await Quotation.findOneAndUpdate(
      { ...activeChallenge, publicResponseOtpHash: codeHash },
      { $set: { publicResponseOtpVerifiedAt: now } },
      { new: true, runValidators: true }
    );
    if (!verified) {
      await Quotation.updateOne(activeChallenge, { $inc: { publicResponseOtpAttempts: 1 } });
      throw fail(400, "The verification code is incorrect or has expired. Request a new code if needed.");
    }

    return res.json({
      success: true,
      verified: true,
      message: "Email verified. You can now submit one response to this quotation."
    });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.message || "Unable to verify this email address."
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
    const verification = getEmailVerificationContext(quote, req.body?.challengeId, now);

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
          ...(verification ? {
            publicResponseOtpChallengeHash: verification.challengeHash,
            publicResponseOtpVerifiedAt: { $gte: new Date(now.getTime() - VERIFIED_TTL_MS) }
          } : {}),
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
          $unset: {
            publicResponseOtpChallengeHash: "",
            publicResponseOtpHash: "",
            publicResponseOtpExpiresAt: "",
            publicResponseOtpAttempts: "",
            publicResponseOtpLastSentAt: "",
            publicResponseOtpVerifiedAt: "",
            emailReminder: ""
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
    const verification = getEmailVerificationContext(quote, req.body?.challengeId, now);

    session = await Quotation.startSession();
    let updated = null;
    await session.withTransaction(async () => {
      updated = await Quotation.findOneAndUpdate(
        {
          ...loaded.filter,
          _id: quote._id,
          status: { $in: RESPONDABLE_STATUSES },
          isCurrentRevision: true,
          ...(verification ? {
            publicResponseOtpChallengeHash: verification.challengeHash,
            publicResponseOtpVerifiedAt: { $gte: new Date(now.getTime() - VERIFIED_TTL_MS) }
          } : {}),
          $and: [{
            $or: [
              { expiryDate: null },
              { expiryDate: { $gte: indiaDayStart(now) } }
            ]
          }]
        },
        {
          $unset: {
            publicResponseOtpChallengeHash: "",
            publicResponseOtpHash: "",
            publicResponseOtpExpiresAt: "",
            publicResponseOtpAttempts: "",
            publicResponseOtpLastSentAt: "",
            publicResponseOtpVerifiedAt: "",
            emailReminder: ""
          },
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
