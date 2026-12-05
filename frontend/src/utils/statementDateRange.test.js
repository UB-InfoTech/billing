import test from "node:test";
import assert from "node:assert/strict";
import {getStatementDateRangeError} from "./statementDateRange.js";

test("customer statements allow the full account history when both dates are blank",()=>{
  assert.equal(getStatementDateRangeError("",""),"");
});

test("customer statements allow either date boundary to be used independently",()=>{
  assert.equal(getStatementDateRangeError("2026-01-01",""),"");
  assert.equal(getStatementDateRangeError("","2026-12-31"),"");
});

test("customer statements accept valid dates including leap day",()=>{
  assert.equal(getStatementDateRangeError("2024-02-29","2024-03-01"),"");
  assert.equal(getStatementDateRangeError("2026-12-01","2026-12-05"),"");
});

test("customer statements reject impossible calendar dates and malformed values",()=>{
  assert.equal(getStatementDateRangeError("2026-02-29",""),"Enter a valid start date.");
  assert.equal(getStatementDateRangeError("","2026-13-01"),"Enter a valid end date.");
  assert.equal(getStatementDateRangeError("05/12/2026",""),"Enter a valid start date.");
});

test("customer statements reject a start date later than the end date",()=>{
  assert.equal(
    getStatementDateRangeError("2026-12-06","2026-12-05"),
    "From date must be on or before To date."
  );
});
