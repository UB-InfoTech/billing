function buildCreditNoteWalletCompensationVerificationFilter({
  clientId,
  createdBy,
  operationId,
  compensatesOperationId
} = {}) {
  const requiredValues = {
    clientId,
    createdBy,
    operationId,
    compensatesOperationId
  };
  for (const [field, value] of Object.entries(requiredValues)) {
    if (value === undefined || value === null || String(value).trim() === "") {
      throw new TypeError("Credit Note wallet compensation verification requires " + field + ".");
    }
  }

  return {
    _id: clientId,
    createdBy,
    creditBalanceMutationHistory: {
      $elemMatch: {
        operationId: String(operationId),
        action: "compensate",
        compensatesOperationId: String(compensatesOperationId)
      }
    }
  };
}

module.exports = { buildCreditNoteWalletCompensationVerificationFilter };
