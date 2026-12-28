import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const panel=readFileSync(new URL("./ClientActivityPanel.jsx",import.meta.url),"utf8");

test("customer activity timeline gives wallet applications and returns clear finance labels",()=>{
 assert.ok(panel.includes('customer_credit_applied:"Wallet credit applied"'));
 assert.ok(panel.includes('customer_credit_reversed:"Wallet credit returned"'));
 assert.ok(panel.includes('customer_credit_applied:"bi-wallet2"'));
 assert.ok(panel.includes('customer_credit_reversed:"bi-wallet"'));
 assert.ok(panel.includes('{value:"finance",label:"Financial activity"}'));
});
