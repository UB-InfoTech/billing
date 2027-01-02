const test = require("node:test");
const assert = require("node:assert/strict");
const { buildClientCreditBalanceSyncFilter } = require("../utils/clientCreditBalance");
const {buildClientSummaryLookupFilter}=require("../utils/syncClientData");

test("customer summary filter matches the revision that was read", () => {
  const filter = buildClientCreditBalanceSyncFilter({
    _id: "client-1",
    createdBy: "business-1",
    creditBalance: 120,
    creditBalanceAdjustment: 20,
    financialSummaryVersion: 7
  });

  assert.equal(filter.financialSummaryVersion, 7);
  assert.equal(filter.creditBalance, 120);
  assert.equal(filter.creditBalanceAdjustment, 20);
});

test("legacy customers without a summary revision can be upgraded atomically", () => {
  const filter = buildClientCreditBalanceSyncFilter({
    _id: "client-1",
    createdBy: "business-1",
    creditBalance: 0,
    creditBalanceAdjustment: 0
  });

  assert.ok(
    filter.$and.some(clause =>
      Array.isArray(clause.$or) &&
      clause.$or.some(option => option.financialSummaryVersion?.$exists === false) &&
      clause.$or.some(option => option.financialSummaryVersion === null) &&
      clause.$or.some(option => option.financialSummaryVersion === 0)
    )
  );
});

test("summary revisions do not remove existing credit-balance conflict guards", () => {
  const filter = buildClientCreditBalanceSyncFilter({
    _id: "client-1",
    createdBy: "business-1",
    creditBalance: 40,
    creditBalanceAdjustment: 10,
    financialSummaryVersion: 2
  });

  assert.equal(filter.creditBalance, 40);
  assert.equal(filter.creditBalanceAdjustment, 10);
  assert.equal(filter.financialSummaryVersion, 2);
});

test("customer summary lookup requires both a valid customer and its business owner",()=>{
  const clientId="64b000000000000000000001";
  const ownerId="64b000000000000000000002";
  assert.deepEqual(buildClientSummaryLookupFilter(clientId,ownerId),{
    _id:clientId,
    createdBy:ownerId
  });
  assert.throws(
    ()=>buildClientSummaryLookupFilter(clientId,null),
    /valid business owner/
  );
  assert.throws(
    ()=>buildClientSummaryLookupFilter("not-a-customer",ownerId),
    /valid customer ID/
  );
});

test("customer summary lookup never falls back to an ID-only customer query",()=>{
  const filter=buildClientSummaryLookupFilter(
    "64b000000000000000000003",
    "64b000000000000000000004"
  );
  assert.deepEqual(Object.keys(filter).sort(),["_id","createdBy"]);
  assert.equal(filter.createdBy,"64b000000000000000000004");
});
