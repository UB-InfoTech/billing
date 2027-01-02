const crypto = require("node:crypto");

const CODE_LENGTH = 6;
const CODE_TTL_MS = 10 * 60 * 1000;
const VERIFIED_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CODE_PATTERN = /^\d{6}$/;

function getVerificationSecret(secret) {
  const value = String(secret || process.env.PUBLIC_QUOTATION_OTP_SECRET || process.env.JWT_SECRET || "");
  if (value.length < 32) throw new Error("A strong quotation email-verification secret is required.");
  return value;
}

function hashEmailVerificationChallenge(challengeId) {
  return crypto.createHash("sha256").update(String(challengeId || ""), "utf8").digest("hex");
}

function hashEmailVerificationCode(quotationId, challengeId, code, secret) {
  const value = [String(quotationId || ""), String(challengeId || ""), String(code || "")].join(":");
  return crypto.createHmac("sha256", getVerificationSecret(secret)).update(value, "utf8").digest("hex");
}

function createEmailVerificationChallenge(quotationId, now = new Date(), secret) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(CODE_LENGTH, "0");
  const challengeId = crypto.randomBytes(32).toString("base64url");
  return {
    code,
    challengeId,
    challengeHash: hashEmailVerificationChallenge(challengeId),
    codeHash: hashEmailVerificationCode(quotationId, challengeId, code, secret),
    expiresAt: new Date(now.getTime() + CODE_TTL_MS)
  };
}

function isValidEmailVerificationChallengeId(value) {
  return typeof value === "string" && CHALLENGE_PATTERN.test(value);
}

function isValidEmailVerificationCode(value) {
  return typeof value === "string" && CODE_PATTERN.test(value);
}

function maskCustomerEmail(value) {
  const email = String(value || "").trim();
  const match = email.match(/^([^@]+)@(.+)$/);
  if (!match) return "";
  const local = match[1];
  const visible = local.slice(0, local.length <= 2 ? 1 : 2);
  return visible + "•••@" + match[2];
}

module.exports = {
  CODE_LENGTH,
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
};
