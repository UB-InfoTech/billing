const crypto = require("node:crypto");
const Quotation = require("../models/Quotation");
const { createQuotationMailTransport } = require("./quotationMailTransport");
const { renderQuotationPdfBuffer, quotationAttachmentFilename } = require("./quotationPdf");
const { buildQuotationEmail } = require("./quotationEmail");
const {
  getPublicAppBaseUrl,
  createPublicQuotationTokenRecord
} = require("./quotationPublicAccess");
const orderDocumentRenderer = require("../routes/orderRoutes2");

const WORKER_INTERVAL_MS = 30000;
const STALE_ATTEMPT_MS = 10 * 60 * 1000;
const DEFAULT_BATCH_SIZE = 3;
let workerTimer = null;
let workerRunning = false;

function indiaDayStart(value = new Date()) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  const offset = 330 * 60 * 1000;
  return new Date(Math.floor((date.getTime() + offset) / 86400000) * 86400000 - offset);
}

function createRenderRequest() {
  let base = null;
  try {
    const configured = getPublicAppBaseUrl();
    if (configured) base = new URL(configured);
  } catch {
    base = null;
  }
  const host = base?.host || "localhost";
  return {
    protocol: base?.protocol.replace(/:$/, "") || "https",
    headers: { host },
    query: {},
    get(name) {
      return String(name || "").toLowerCase() === "host" ? host : undefined;
    }
  };
}

function safeReminderError(error, deliveryUnknown) {
  if (deliveryUnknown) {
    return "The email connection ended before the mail server confirmed whether it accepted the reminder. Check the sender's Sent folder and the customer's mailbox before retrying.";
  }
  const code = String(error?.code || "").toUpperCase();
  if (code === "EAUTH") return "The configured email account rejected authentication. Check the server email settings.";
  if (Number(error?.responseCode) >= 400) return "The configured email service rejected the reminder.";
  return "The reminder could not be prepared or sent. Review the email settings and quotation before scheduling another attempt.";
}

function isDefiniteMailRejection(error) {
  const responseCode = Number(error?.responseCode || 0);
  const code = String(error?.code || "").toUpperCase();
  return responseCode >= 400 || ["EAUTH", "EENVELOPE", "EMESSAGE"].includes(code);
}

async function updateReminderAttempt(quotationId, createdBy, attemptToken, update) {
  return Quotation.findOneAndUpdate(
    {
      _id: quotationId,
      createdBy,
      "emailReminder.status": "Sending",
      "emailReminder.attemptToken": attemptToken
    },
    update,
    { new: true, runValidators: true }
  );
}

async function restoreUnsentPublicLink(quotationId, createdBy, newTokenHash, previousAccess) {
  if (!newTokenHash || !previousAccess) return false;
  const current = await Quotation.findOne({
    _id: quotationId,
    createdBy,
    publicAccessTokenHash: newTokenHash
  }).select("status publicAccessTokenRevokedAt").lean();
  if (!current) return false;

  const update = {
    $set: {
      ...(previousAccess.tokenHash ? { publicAccessTokenHash: previousAccess.tokenHash } : {}),
      publicAccessTokenIssuedAt: previousAccess.issuedAt,
      publicAccessTokenExpiresAt: previousAccess.expiresAt,
      // Keep any revocation recorded by a terminal staff action that raced
      // with PDF preparation instead of accidentally reopening its link.
      publicAccessTokenRevokedAt: current.publicAccessTokenRevokedAt || previousAccess.revokedAt || null
    },
    ...(!previousAccess.tokenHash ? { $unset: { publicAccessTokenHash: "" } } : {})
  };
  const restored = await Quotation.updateOne(
    { _id: quotationId, createdBy, publicAccessTokenHash: newTokenHash },
    update
  );
  return Boolean(restored.modifiedCount);
}

async function cancelStaleReminderAttempts(now) {
  const staleBefore = new Date(now.getTime() - STALE_ATTEMPT_MS);
  return Quotation.updateMany(
    {
      "emailReminder.status": "Sending",
      "emailReminder.startedAt": { $lte: staleBefore }
    },
    {
      $set: {
        "emailReminder.status": "Needs review",
        "emailReminder.attemptToken": "",
        "emailReminder.startedAt": null,
        "emailReminder.lastError": "The server restarted or the reminder worker stopped before recording a result. Check the sender's Sent folder before scheduling another reminder."
      },
      $push: {
        sharingHistory: {
          method: "Email",
          recipient: "",
          recordedAt: now,
          recordedBy: null,
          result: "recorded",
          note: "A scheduled quotation reminder was interrupted. Delivery outcome requires manual review."
        }
      }
    }
  );
}

async function cancelNoLongerEligibleReminders(now) {
  const todayStart = indiaDayStart(now);
  return Quotation.updateMany(
    {
      "emailReminder.status": "Pending",
      $or: [
        { status: { $nin: ["Sent", "Viewed"] } },
        { isCurrentRevision: { $ne: true } },
        { expiryDate: { $lt: todayStart } }
      ]
    },
    {
      $set: {
        "emailReminder.status": "Cancelled",
        "emailReminder.cancelledAt": now,
        "emailReminder.cancelledReason": "The quotation is no longer current, awaiting a customer response, or within its validity period."
      }
    }
  );
}

async function processClaimedReminder(quotation, attemptToken, dependencies = {}) {
  const reminder = quotation.emailReminder || {};
  const quotationId = quotation._id;
  const createdBy = quotation.createdBy;
  let transporter = null;
  let mailAttemptStarted = false;
  let newPublicToken = null;
  let newPublicTokenPersisted = false;
  let previousPublicAccess = null;
  let recipient = String(reminder.recipient || quotation.customerSnapshot?.email || "").trim().toLowerCase();

  try {
    const todayStart = indiaDayStart(new Date());
    const fresh = await Quotation.findOne({
      _id: quotationId,
      createdBy,
      status: { $in: ["Sent", "Viewed"] },
      isCurrentRevision: true,
      "emailReminder.status": "Sending",
      "emailReminder.attemptToken": attemptToken,
      emailDeliveryStatus: { $ne: "Sending" },
      $or: [{ expiryDate: null }, { expiryDate: { $gte: todayStart } }]
    }).select("+emailReminder.attemptToken +publicAccessTokenHash").lean();

    if (!fresh) {
      const manualEmailInProgress = await Quotation.exists({
        _id: quotationId,
        createdBy,
        status: { $in: ["Sent", "Viewed"] },
        isCurrentRevision: true,
        emailDeliveryStatus: "Sending",
        "emailReminder.status": "Sending",
        "emailReminder.attemptToken": attemptToken
      });
      if (manualEmailInProgress) {
        await updateReminderAttempt(quotationId, createdBy, attemptToken, {
          $set: {
            "emailReminder.status": "Pending",
            "emailReminder.attemptToken": "",
            "emailReminder.startedAt": null,
            "emailReminder.lastError": ""
          }
        });
        return { status: "deferred" };
      }
      await updateReminderAttempt(quotationId, createdBy, attemptToken, {
        $set: {
          "emailReminder.status": "Cancelled",
          "emailReminder.attemptToken": "",
          "emailReminder.startedAt": null,
          "emailReminder.cancelledAt": new Date(),
          "emailReminder.cancelledReason": "The quotation changed or expired before the reminder could be sent."
        }
      });
      return { status: "cancelled" };
    }

    previousPublicAccess = {
      tokenHash: fresh.publicAccessTokenHash || "",
      issuedAt: fresh.publicAccessTokenIssuedAt || null,
      expiresAt: fresh.publicAccessTokenExpiresAt || null,
      revokedAt: fresh.publicAccessTokenRevokedAt || null
    };
    recipient = String(fresh.emailReminder?.recipient || fresh.customerSnapshot?.email || "").trim().toLowerCase();
    if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      throw new Error("The quotation no longer has a valid customer email address.");
    }

    let publicUrl = "";
    const publicTokenRecord = dependencies.createPublicLink
      ? dependencies.createPublicLink()
      : (getPublicAppBaseUrl() ? createPublicQuotationTokenRecord() : null);
    if (publicTokenRecord?.url) {
      newPublicToken = publicTokenRecord;
    }

    const htmlRequest = dependencies.createRenderRequest
      ? dependencies.createRenderRequest(fresh)
      : createRenderRequest();
    const html = dependencies.renderHtml
      ? await dependencies.renderHtml(fresh, htmlRequest)
      : await orderDocumentRenderer.renderQuotationHtmlForEmail(fresh, htmlRequest);
    const pdf = dependencies.renderPdf
      ? await dependencies.renderPdf(html)
      : await renderQuotationPdfBuffer(html);
    if (!Buffer.isBuffer(pdf) || pdf.length < 512 || pdf.subarray(0, 5).toString() !== "%PDF-") {
      throw new Error("The reminder PDF could not be prepared.");
    }

    if (newPublicToken) {
      const linked = await Quotation.findOneAndUpdate(
        {
          _id: quotationId,
          createdBy,
          status: { $in: ["Sent", "Viewed"] },
          isCurrentRevision: true,
          "emailReminder.status": "Sending",
          "emailReminder.attemptToken": attemptToken,
          emailDeliveryStatus: { $ne: "Sending" }
        },
        {
          $set: {
            publicAccessTokenHash: newPublicToken.tokenHash,
            publicAccessTokenIssuedAt: new Date(),
            publicAccessTokenExpiresAt: new Date(Date.now() + 90 * 86400000),
            publicAccessTokenRevokedAt: null
          }
        },
        { new: true, runValidators: true }
      ).lean();
      if (!linked) {
        throw new Error("The quotation changed before its reminder could be sent.");
      }
      publicUrl = newPublicToken.url;
      newPublicTokenPersisted = true;
      if (typeof dependencies.afterPublicLinkPersisted === "function") {
        await dependencies.afterPublicLinkPersisted(fresh, newPublicToken);
      }
    }

    const finalSendDayStart = indiaDayStart(new Date());
    const stillSendable = await Quotation.exists({
      _id: quotationId,
      createdBy,
      status: { $in: ["Sent", "Viewed"] },
      isCurrentRevision: true,
      emailDeliveryStatus: { $ne: "Sending" },
      "emailReminder.status": "Sending",
      "emailReminder.attemptToken": attemptToken,
      $or: [{ expiryDate: null }, { expiryDate: { $gte: finalSendDayStart } }]
    });
    if (!stillSendable) {
      if (newPublicTokenPersisted && newPublicToken) {
        await restoreUnsentPublicLink(
          quotationId,
          createdBy,
          newPublicToken.tokenHash,
          previousPublicAccess
        ).catch(restoreError => {
          console.error("Unable to restore the previous customer quotation link after an unsent reminder:", restoreError?.message || "Unknown restoration error");
        });
        newPublicTokenPersisted = false;
      }
      const manualEmailInProgress = await Quotation.exists({
        _id: quotationId,
        createdBy,
        status: { $in: ["Sent", "Viewed"] },
        isCurrentRevision: true,
        emailDeliveryStatus: "Sending",
        "emailReminder.status": "Sending",
        "emailReminder.attemptToken": attemptToken
      });
      if (manualEmailInProgress) {
        await updateReminderAttempt(quotationId, createdBy, attemptToken, {
          $set: {
            "emailReminder.status": "Pending",
            "emailReminder.attemptToken": "",
            "emailReminder.startedAt": null,
            "emailReminder.lastError": ""
          }
        });
        return { status: "deferred" };
      }
      await updateReminderAttempt(quotationId, createdBy, attemptToken, {
        $set: {
          "emailReminder.status": "Cancelled",
          "emailReminder.attemptToken": "",
          "emailReminder.startedAt": null,
          "emailReminder.cancelledAt": new Date(),
          "emailReminder.cancelledReason": "The quotation changed or expired before the reminder could be sent."
        }
      });
      return { status: "cancelled" };
    }

    const message = String(fresh.emailReminder?.message || "").trim() ||
      "Just following up on quotation " + fresh.quoteNumber + ". Please let us know if you have any questions or would like any changes.";
    const email = buildQuotationEmail(
      fresh,
      message,
      publicUrl,
      { pdfAttached: true, reminder: true }
    );
    const createTransport = dependencies.createTransport || createQuotationMailTransport;
    transporter = dependencies.sendMail ? null : createTransport();
    mailAttemptStarted = true;

    const mail = {
      from: process.env.EMAIL_USER,
      replyTo: process.env.EMAIL_USER,
      to: recipient,
      subject: email.subject,
      text: email.text,
      html: email.html,
      attachments: [{
        filename: quotationAttachmentFilename(fresh),
        content: pdf,
        contentType: "application/pdf"
      }]
    };
    const delivery = dependencies.sendMail
      ? await dependencies.sendMail(mail, fresh)
      : await transporter.sendMail(mail);
    const sentAt = new Date();
    const updated = await updateReminderAttempt(quotationId, createdBy, attemptToken, {
      $set: {
        "emailReminder.status": "Sent",
        "emailReminder.attemptToken": "",
        "emailReminder.startedAt": null,
        "emailReminder.sentAt": sentAt,
        "emailReminder.lastError": "",
        "emailReminder.messageId": String(delivery?.messageId || "").slice(0, 240)
      },
      $push: {
        sharingHistory: {
          method: "Email",
          recipient,
          recordedAt: sentAt,
          recordedBy: null,
          result: "sent",
          note: "Scheduled quotation reminder accepted by the configured mail server; quotation totals and current status were preserved."
        }
      }
    });
    if (!updated) {
      console.error("Scheduled quotation reminder was accepted but its status could not be saved:", String(quotationId));
      return { status: "needs-review" };
    }
    return { status: "sent" };
  } catch (error) {
    const definiteRejection = isDefiniteMailRejection(error);
    const deliveryUnknown = mailAttemptStarted && !definiteRejection;
    const nextStatus = deliveryUnknown ? "Needs review" : "Failed";
    const failedAt = new Date();
    const failureMessage = safeReminderError(error, deliveryUnknown);
    const update = {
      $set: {
        "emailReminder.status": nextStatus,
        "emailReminder.attemptToken": "",
        "emailReminder.startedAt": null,
        "emailReminder.lastError": failureMessage,
        ...(newPublicTokenPersisted && !deliveryUnknown && previousPublicAccess ? {
          ...(previousPublicAccess.tokenHash ? { publicAccessTokenHash: previousPublicAccess.tokenHash } : {}),
          publicAccessTokenIssuedAt: previousPublicAccess.issuedAt,
          publicAccessTokenExpiresAt: previousPublicAccess.expiresAt,
          publicAccessTokenRevokedAt: previousPublicAccess.revokedAt
        } : {})
      },
      ...(newPublicTokenPersisted && !deliveryUnknown && previousPublicAccess && !previousPublicAccess.tokenHash
        ? { $unset: { publicAccessTokenHash: "" } }
        : {}),
      $push: {
        sharingHistory: {
          method: "Email",
          recipient,
          recordedAt: failedAt,
          recordedBy: null,
          result: deliveryUnknown ? "recorded" : "failed",
          note: deliveryUnknown
            ? "Scheduled reminder delivery is unconfirmed. Check the sender's Sent folder and customer's mailbox before retrying."
            : "Scheduled quotation reminder failed: " + failureMessage
        }
      }
    };
    await updateReminderAttempt(quotationId, createdBy, attemptToken, update).catch(persistenceError => {
      console.error("Scheduled quotation reminder failure state could not be saved:", persistenceError?.message || "Unknown persistence error");
    });
    console.error("Scheduled quotation reminder failed:", {
      quotationId: String(quotationId),
      status: nextStatus,
      error: error?.message || "Unknown reminder error"
    });
    return { status: nextStatus === "Needs review" ? "needs-review" : "failed" };
  } finally {
    if (transporter) transporter.close();
  }
}

async function processDueQuotationReminders({ now = new Date(), batchSize = DEFAULT_BATCH_SIZE, dependencies = {} } = {}) {
  const current = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (Number.isNaN(current.getTime())) throw new Error("A valid reminder processing time is required.");
  await cancelStaleReminderAttempts(current);
  await cancelNoLongerEligibleReminders(current);

  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
    return { claimed: 0, sent: 0, failed: 0, skipped: "Email sending is not configured." };
  }

  const limit = Math.max(1, Math.min(20, Math.floor(Number(batchSize) || DEFAULT_BATCH_SIZE)));
  const summary = { claimed: 0, sent: 0, failed: 0, needsReview: 0, cancelled: 0, deferred: 0 };
  const todayStart = indiaDayStart(current);

  for (let index = 0; index < limit; index += 1) {
    const attemptToken = crypto.randomBytes(32).toString("hex");
    const claimed = await Quotation.findOneAndUpdate(
      {
        status: { $in: ["Sent", "Viewed"] },
        isCurrentRevision: true,
        "emailReminder.status": "Pending",
        "emailReminder.dueAt": { $lte: current },
        emailDeliveryStatus: { $ne: "Sending" },
        $or: [{ expiryDate: null }, { expiryDate: { $gte: todayStart } }]
      },
      {
        $set: {
          "emailReminder.status": "Sending",
          "emailReminder.startedAt": current,
          "emailReminder.attemptToken": attemptToken,
          "emailReminder.lastError": ""
        },
        $inc: { "emailReminder.attempts": 1 }
      },
      { new: true, sort: { "emailReminder.dueAt": 1 } }
    ).select("+emailReminder.attemptToken").lean();

    if (!claimed) break;
    summary.claimed += 1;
    const result = await processClaimedReminder(claimed, attemptToken, dependencies);
    if (result.status === "sent") summary.sent += 1;
    else if (result.status === "failed") summary.failed += 1;
    else if (result.status === "needs-review") summary.needsReview += 1;
    else if (result.status === "cancelled") summary.cancelled += 1;
    else if (result.status === "deferred") {
      summary.deferred += 1;
      break;
    }
  }
  return summary;
}

function startQuotationReminderWorker({ intervalMs = WORKER_INTERVAL_MS, logger = console } = {}) {
  if (workerTimer) return workerTimer;
  const tick = async () => {
    if (workerRunning) return;
    workerRunning = true;
    try {
      const result = await processDueQuotationReminders();
      if (result.claimed) {
        logger.info?.("Quotation reminder worker:", JSON.stringify(result));
      }
    } catch (error) {
      logger.error?.("Quotation reminder worker failed:", error?.message || "Unknown worker error");
    } finally {
      workerRunning = false;
    }
  };
  void tick();
  workerTimer = setInterval(tick, Math.max(5000, Number(intervalMs) || WORKER_INTERVAL_MS));
  workerTimer.unref?.();
  return workerTimer;
}

module.exports = {
  WORKER_INTERVAL_MS,
  STALE_ATTEMPT_MS,
  indiaDayStart,
  processDueQuotationReminders,
  startQuotationReminderWorker
};
