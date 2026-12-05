const test=require("node:test");
const assert=require("node:assert/strict");
const {parseStatementDate}=require("../utils/statementDate");

test("statement start dates begin at midnight India time",()=>{
  assert.equal(
    parseStatementDate("2026-12-05",false).toISOString(),
    "2026-12-04T18:30:00.000Z"
  );
});

test("statement end dates include the complete selected India calendar day",()=>{
  assert.equal(
    parseStatementDate("2026-12-05",true).toISOString(),
    "2026-12-05T18:29:59.999Z"
  );
});

test("statement date parsing accepts valid leap days and early four-digit years",()=>{
  assert.equal(parseStatementDate("2024-02-29",false).toISOString(),"2024-02-28T18:30:00.000Z");
  assert.equal(parseStatementDate("0001-01-01",false).toISOString(),"0000-12-31T18:30:00.000Z");
});

test("statement date parsing rejects impossible or malformed calendar dates",()=>{
  assert.equal(parseStatementDate("2026-02-29",false),null);
  assert.equal(parseStatementDate("2026-13-01",false),null);
  assert.equal(parseStatementDate("2026-04-31",true),null);
  assert.equal(parseStatementDate("05/12/2026",false),null);
  assert.equal(parseStatementDate("2026-12-05T12:00:00",false),null);
  assert.equal(parseStatementDate("2026-02-31T12:00:00Z",false),null);
  assert.equal(parseStatementDate("",false),null);
});

test("full timestamp filters retain their explicit timezone",()=>{
  assert.equal(
    parseStatementDate("2026-12-05T12:00:00+05:30",false).toISOString(),
    "2026-12-05T06:30:00.000Z"
  );
});
