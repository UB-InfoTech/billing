const test = require("node:test");
const assert = require("node:assert/strict");
const {
  annotateCreditNoteRecoveryIssues
} = require("../utils/creditNoteRecoveryDisplay");

test("Credit Note recovery issues distinguish saved notes from generated but unsaved references", () => {
  const issues = [
    { _id: "issue-1", operation: "credit-note-create", creditNoteId: "note-saved" },
    { _id: "issue-2", operation: "credit-note-create", creditNoteId: "note-not-saved" },
    { _id: "issue-3", operation: "credit-note-edit", creditNoteId: null }
  ];

  const annotated = annotateCreditNoteRecoveryIssues(issues, [{ _id: "note-saved" }]);

  assert.deepEqual(annotated.map(issue => issue.creditNoteExists), [true, false, null]);
  assert.deepEqual(issues.map(issue => Object.hasOwn(issue, "creditNoteExists")), [false, false, false],
    "The display helper must not mutate the original recovery issue records.");
});

test("Credit Note recovery display treats absent saved-record results as unsaved without guessing", () => {
  const annotated = annotateCreditNoteRecoveryIssues([
    { _id: "issue-1", creditNoteId: "note-1" },
    { _id: "issue-2" }
  ], []);

  assert.deepEqual(annotated.map(issue => issue.creditNoteExists), [false, null]);
});
