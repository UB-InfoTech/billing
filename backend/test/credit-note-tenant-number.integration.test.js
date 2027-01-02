const test=require("node:test");
const assert=require("node:assert/strict");
const mongoose=require("mongoose");
const CreditNote=require("../models/CreditNote");

const mongoUri=process.env.MONGO_URI;

test("Credit Note number uniqueness is isolated by business in MongoDB",{
  skip:!mongoUri?"Set MONGO_URI to run MongoDB integration tests.":false
},async()=>{
  const ownerA=new mongoose.Types.ObjectId();
  const ownerB=new mongoose.Types.ObjectId();
  const suffix=new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase();
  const number="CN-2026-"+suffix;

  await mongoose.connect(mongoUri,{serverSelectionTimeoutMS:10000});
  try{
    await CreditNote.init();
    const indexes=await CreditNote.collection.indexes();
    const tenantIndex=indexes.find(index=>
      index.name==="createdBy_1_creditNoteNumber_1"
      &&index.unique===true
    );
    assert.ok(tenantIndex,"MongoDB must have the tenant-scoped unique Credit Note number index.");
    assert.deepEqual(tenantIndex.key,{createdBy:1,creditNoteNumber:1});
    assert.equal(indexes.some(index=>
      Object.keys(index.key||{}).length===1
      &&index.key.creditNoteNumber===1
      &&index.unique===true
    ),false,"A global Credit Note number unique index must not remain.");

    const createNote=createdBy=>({
      createdBy,
      creditNoteNumber:number,
      creditNoteDate:new Date("2026-12-05T00:00:00.000Z"),
      originalOrderId:new mongoose.Types.ObjectId(),
      reason:"Other",
      creditMode:"AMOUNT",
      stockAffecting:false,
      items:[],
      totals:{grandTotal:0}
    });

    const first=await CreditNote.create(createNote(ownerA));
    const second=await CreditNote.create(createNote(ownerB));
    assert.equal(first.creditNoteNumber,number);
    assert.equal(second.creditNoteNumber,number);
    assert.notEqual(String(first.createdBy),String(second.createdBy));

    await assert.rejects(
      CreditNote.create(createNote(ownerA)),
      error=>error?.code===11000
    );
  }finally{
    await CreditNote.deleteMany({createdBy:{$in:[ownerA,ownerB]}});
    await mongoose.disconnect();
  }
});
