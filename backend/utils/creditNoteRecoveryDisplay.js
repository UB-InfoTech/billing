function annotateCreditNoteRecoveryIssues(issues = [], savedCreditNotes = []) {
  const savedIds = new Set((Array.isArray(savedCreditNotes) ? savedCreditNotes : [])
    .map(note => String(note?._id || ""))
    .filter(Boolean));

  return (Array.isArray(issues) ? issues : []).map(issue => {
    const creditNoteId = issue?.creditNoteId;
    return {
      ...issue,
      creditNoteExists: creditNoteId
        ? savedIds.has(String(creditNoteId))
        : null
    };
  });
}

module.exports = { annotateCreditNoteRecoveryIssues };
