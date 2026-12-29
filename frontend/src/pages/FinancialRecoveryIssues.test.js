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


test("financial recovery does not offer a dead Credit Note link when the attempted record was never saved",()=> {
 assert.ok(recoveryPage.includes("issue.creditNoteExists === true"));
 assert.ok(recoveryPage.includes("issue.creditNoteExists === false"));
 assert.ok(recoveryPage.includes("The Credit Note was not saved"));
 assert.ok(recoveryPage.includes("No saved Credit Note"));
});


test("customer wallet recovery offers ledger-verified reconciliation instead of manual closure",()=>{
 assert.ok(recoveryPage.includes('issue.operation === "customer-wallet-application"'));
 assert.ok(recoveryPage.includes("retryCustomerWallet(issue)"));
 assert.ok(recoveryPage.includes("/retry-customer-wallet"));
 assert.ok(recoveryPage.includes("Reconcile customer wallet"));
 assert.ok(recoveryPage.includes("If the records are incomplete or disagree, the alert stays open for manual review."));
});


test("customer wallet recovery only offers automatic reconciliation when exact record references are available",()=>{
 assert.ok(recoveryPage.includes("issue.canRetryCustomerWallet === true"));
 assert.ok(recoveryPage.includes("(!isCustomerWalletIssue || canRetryCustomerWallet)"));
 assert.ok(recoveryPage.includes("Automatic reconciliation is unavailable."));
});
