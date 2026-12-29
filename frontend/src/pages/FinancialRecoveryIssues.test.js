import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const recoveryPage=readFileSync(new URL("./FinancialRecoveryIssues.jsx",import.meta.url),"utf8");

test("financial recovery records link affected customers to their activity profile",()=>{
 assert.ok(recoveryPage.includes('group.key === "clientIds"'));
 assert.ok(recoveryPage.includes('/clients?openClient=${encodeURIComponent(String(id))}'));
 assert.ok(recoveryPage.includes("Open customer"));
});


test("bulk payment recovery exposes automatic retry only when the server confirms a complete snapshot",()=>{
 assert.ok(recoveryPage.includes("issue.canRetryBulkPayment === true"));
 assert.ok(recoveryPage.includes('const isLegacyBulkPaymentIssue = issue.operation === "bulk-payment" && !isBulkPaymentIssue;'));
 assert.ok(recoveryPage.includes("complete original payment details needed for safe automatic cleanup"));
});
