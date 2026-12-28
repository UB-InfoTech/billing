import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const recoveryPage=readFileSync(new URL("./FinancialRecoveryIssues.jsx",import.meta.url),"utf8");

test("financial recovery records link affected customers to their activity profile",()=>{
 assert.ok(recoveryPage.includes('group.key === "clientIds"'));
 assert.ok(recoveryPage.includes('/clients?openClient=${encodeURIComponent(String(id))}'));
 assert.ok(recoveryPage.includes("Open customer"));
});
