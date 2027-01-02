const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCreditNoteWalletCompensationVerificationFilter
} = require("../utils/creditNoteWalletVerification");

test("ambiguous Credit Note wallet compensation is verified by one exact embedded compensation event", () => {
  const filter = buildCreditNoteWalletCompensationVerificationFilter({
    clientId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    createdBy: "bbbbbbbbbbbbbbbbbbbbbbbb",
    operationId: "compensation-operation-1",
    compensatesOperationId: "original-operation-1"
  });

  assert.deepEqual(filter, {
    _id: "aaaaaaaaaaaaaaaaaaaaaaaa",
    createdBy: "bbbbbbbbbbbbbbbbbbbbbbbb",
    creditBalanceMutationHistory: {
      $elemMatch: {
        operationId: "compensation-operation-1",
        action: "compensate",
        compensatesOperationId: "original-operation-1"
      }
    }
  });
  assert.equal(
    Object.hasOwn(filter, "creditBalanceCompensatedOperationIds"),
    false,
    "Verification must rely on the compensation event that is actually persisted."
  );
});

test("Credit Note wallet compensation verification rejects incomplete identifiers", () => {
  const valid = {
    clientId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    createdBy: "bbbbbbbbbbbbbbbbbbbbbbbb",
    operationId: "compensation-operation-1",
    compensatesOperationId: "original-operation-1"
  };

  for (const field of Object.keys(valid)) {
    const invalid = { ...valid, [field]: " " };
    assert.throws(
      () => buildCreditNoteWalletCompensationVerificationFilter(invalid),
      new RegExp(field)
    );
  }
});
