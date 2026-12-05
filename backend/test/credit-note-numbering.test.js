const test=require("node:test");
const assert=require("node:assert/strict");
const {
  getCreditNoteCounterKey,
  parseGeneratedCreditNoteNumber,
  formatGeneratedCreditNoteNumber
}=require("../utils/creditNoteNumbering");

test("Credit Note counters are isolated by business and year",()=>{
  assert.equal(getCreditNoteCounterKey("business-a",2026),"CN-business-a-2026");
  assert.equal(getCreditNoteCounterKey("business-b",2026),"CN-business-b-2026");
  assert.notEqual(
    getCreditNoteCounterKey("business-a",2026),
    getCreditNoteCounterKey("business-b",2026)
  );
  assert.notEqual(
    getCreditNoteCounterKey("business-a",2026),
    getCreditNoteCounterKey("business-a",2027)
  );
});

test("Credit Note counter keys require both a business owner and a four-digit year",()=>{
  assert.throws(()=>getCreditNoteCounterKey("",2026),/Business owner/);
  assert.throws(()=>getCreditNoteCounterKey("business-a","26"),/four-digit/);
  assert.throws(()=>getCreditNoteCounterKey("business-a","2026-27"),/four-digit/);
});

test("generated Credit Note numbers are parsed case-insensitively",()=>{
  assert.deepEqual(parseGeneratedCreditNoteNumber("cn-2026-00042"),{
    year:2026,sequence:42
  });
  assert.deepEqual(parseGeneratedCreditNoteNumber(" CN-2025-9 "),{
    year:2025,sequence:9
  });
});

test("custom and malformed Credit Note numbers are not treated as generated sequences",()=>{
  assert.equal(parseGeneratedCreditNoteNumber("CR/26-001"),null);
  assert.equal(parseGeneratedCreditNoteNumber("CN-26-001"),null);
  assert.equal(parseGeneratedCreditNoteNumber("CN-2026-0"),null);
  assert.equal(parseGeneratedCreditNoteNumber("CN-2026-99999999999999999999"),null);
});

test("generated Credit Note numbers keep the existing human-readable format",()=>{
  assert.equal(formatGeneratedCreditNoteNumber(2026,1),"CN-2026-00001");
  assert.equal(formatGeneratedCreditNoteNumber("2026",42),"CN-2026-00042");
  assert.throws(()=>formatGeneratedCreditNoteNumber(2026,0),/positive whole number/);
});

const CreditNote=require("../models/CreditNote");

test("Credit Note numbers are unique per business and are not globally unique",()=>{
  const indexes=CreditNote.schema.indexes();
  const tenantIndex=indexes.find(([,options])=>options?.name==="createdBy_1_creditNoteNumber_1");
  assert.ok(tenantIndex);
  assert.deepEqual(tenantIndex[0],{createdBy:1,creditNoteNumber:1});
  assert.equal(tenantIndex[1].unique,true);
  assert.deepEqual(tenantIndex[1].partialFilterExpression,{
    createdBy:{$type:"objectId"},
    creditNoteNumber:{$type:"string",$gt:""}
  });
  const globalUnique=indexes.some(([keys,options])=>
    Object.keys(keys).length===1&&keys.creditNoteNumber===1&&options?.unique===true
  );
  assert.equal(globalUnique,false);
});
