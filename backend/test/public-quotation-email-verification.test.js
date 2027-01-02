const test = require("node:test");
const assert = require("node:assert/strict");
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

test("email verification challenge uses a random six-digit code and a separate high-entropy challenge ID", () => {
  const now = new Date("2027-01-02T10:00:00.000Z");
  const first = createEmailVerificationChallenge("quotation-one", now, "x".repeat(48));
  const second = createEmailVerificationChallenge("quotation-one", now, "x".repeat(48));

  assert.match(first.code, /^\d{6}$/);
  assert.equal(first.challengeId.length, 43);
  assert.equal(isValidEmailVerificationChallengeId(first.challengeId), true);
  assert.equal(isValidEmailVerificationCode(first.code), true);
  assert.notEqual(first.challengeId, second.challengeId);
  assert.notEqual(first.codeHash, first.code);
  assert.match(first.codeHash, /^[a-f0-9]{64}$/);
  assert.match(first.challengeHash, /^[a-f0-9]{64}$/);
  assert.equal(first.expiresAt.getTime() - now.getTime(), CODE_TTL_MS);
  assert.equal(VERIFIED_TTL_MS, 10 * 60 * 1000);
  assert.equal(RESEND_COOLDOWN_MS, 60 * 1000);
  assert.equal(MAX_ATTEMPTS, 5);
});

test("email verification hashes are bound to quotation, challenge, code and server secret", () => {
  const challengeId = "A".repeat(43);
  const hash = hashEmailVerificationCode("quote-1", challengeId, "012345", "s".repeat(48));

  assert.equal(hash, hashEmailVerificationCode("quote-1", challengeId, "012345", "s".repeat(48)));
  assert.notEqual(hash, hashEmailVerificationCode("quote-2", challengeId, "012345", "s".repeat(48)));
  assert.notEqual(hash, hashEmailVerificationCode("quote-1", challengeId, "012346", "s".repeat(48)));
  assert.notEqual(hash, hashEmailVerificationCode("quote-1", challengeId, "012345", "t".repeat(48)));
  assert.equal(hashEmailVerificationChallenge(challengeId), hashEmailVerificationChallenge(challengeId));
});

test("email challenge validators reject malformed IDs and codes", () => {
  assert.equal(isValidEmailVerificationChallengeId("A".repeat(43)), true);
  assert.equal(isValidEmailVerificationChallengeId("A".repeat(42)), false);
  assert.equal(isValidEmailVerificationChallengeId("A".repeat(43) + "!"), false);
  assert.equal(isValidEmailVerificationCode("012345"), true);
  assert.equal(isValidEmailVerificationCode("12345"), false);
  assert.equal(isValidEmailVerificationCode("12345a"), false);
  assert.equal(isValidEmailVerificationCode(123456), false);
});

test("masked customer email reveals only a small prefix and the destination domain", () => {
  assert.equal(maskCustomerEmail("customer@example.test"), "cu•••@example.test");
  assert.equal(maskCustomerEmail("a@example.test"), "a•••@example.test");
  assert.equal(maskCustomerEmail("invalid-email"), "");
});
