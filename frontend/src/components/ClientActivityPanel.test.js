import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const panel=readFileSync(new URL("./ClientActivityPanel.jsx",import.meta.url),"utf8");

test("customer activity timeline gives wallet applications and returns clear finance labels",()=>{
 assert.ok(panel.includes('customer_credit_applied:"Wallet credit applied"'));
 assert.ok(panel.includes('customer_credit_reversed:"Wallet credit returned"'));
 assert.ok(panel.includes('customer_credit_applied:"bi-wallet2"'));
 assert.ok(panel.includes('customer_credit_reversed:"bi-wallet"'));
 assert.ok(panel.includes('credit_note_wallet_added:"Credit Note wallet credit added"'));
 assert.ok(panel.includes('credit_note_wallet_reduced:"Credit Note wallet credit reduced"'));
 assert.ok(panel.includes('credit_note_wallet_compensated:"Credit Note wallet movement restored"'));
 assert.ok(panel.includes('credit_note_wallet_added:"bi-wallet2"'));
 assert.ok(panel.includes('credit_note_wallet_reduced:"bi-wallet"'));
 assert.ok(panel.includes('credit_note_wallet_compensated:"bi-arrow-counterclockwise"'));
 assert.ok(panel.includes('customer_wallet_mutation_added:"Customer wallet balance increased"'));
 assert.ok(panel.includes('customer_wallet_mutation_reduced:"Customer wallet balance reduced"'));
 assert.ok(panel.includes('customer_wallet_mutation_compensated:"Customer wallet movement restored"'));
 assert.ok(panel.includes('{value:"finance",label:"Financial activity"}'));
 assert.ok(panel.includes("ACTIVITY_PAGE_SIZE=100"));
 assert.ok(panel.includes("limit:ACTIVITY_PAGE_SIZE"));
 assert.ok(panel.includes("category:filter"));
 assert.ok(panel.includes("mode,"));
 assert.ok(panel.includes("setActivityCursor(nextCursor)"));
 assert.ok(panel.includes("setCursorHistory"));
 assert.ok(panel.includes("Older activity"));
 assert.ok(panel.includes("Newer activity"));
 assert.ok(panel.includes("Search further back"));
 assert.ok(panel.includes("expandActivityHistory"));
 assert.ok(panel.includes("historyWindowLimitReached"));
 assert.ok(panel.includes("loadError.response?.status===410"));
 assert.ok(panel.includes("Refreshing the latest history"));
 assert.ok(panel.includes("previousViewRef"));
 assert.ok(panel.includes("setHistoryWindowLimited(false)"));
 assert.ok(!panel.includes("Math.min(5000,current+500)"));
 assert.ok(!panel.includes("Showing the latest 5,000 activities"));
});
