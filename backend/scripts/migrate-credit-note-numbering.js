require("dotenv").config();
const mongoose=require("mongoose");
const CreditNote=require("../models/CreditNote");
const CreditNoteCounter=require("../models/CreditNoteCounter");
const User=require("../models/User");
const {isDeepStrictEqual}=require("node:util");
const {
  getCreditNoteCounterKey,
  parseGeneratedCreditNoteNumber
}=require("../utils/creditNoteNumbering");

const INDEX_NAME="createdBy_1_creditNoteNumber_1";
const INDEX_KEYS={createdBy:1,creditNoteNumber:1};
const INDEX_PARTIAL_FILTER={
  createdBy:{$type:"objectId"},
  creditNoteNumber:{$type:"string",$gt:""}
};

function sameKeys(left,right){
  const leftKeys=Object.keys(left||{});
  const rightKeys=Object.keys(right||{});
  return leftKeys.length===rightKeys.length
    &&leftKeys.every((key,index)=>key===rightKeys[index]&&left[key]===right[key]);
}

function isTenantNumberIndex(index){
  return sameKeys(index?.key,INDEX_KEYS)
    &&index.unique===true
    &&isDeepStrictEqual(index.partialFilterExpression,INDEX_PARTIAL_FILTER);
}

async function readIndexes(collection){
  return collection.indexes().catch(error=>{
    if(error.codeName==="NamespaceNotFound"||error.code===26)return [];
    throw error;
  });
}

async function ensureTenantUniqueIndex(collection,logger=console){
  const indexes=await readIndexes(collection);
  const named=indexes.find(index=>index.name===INDEX_NAME);
  if(named&&!isTenantNumberIndex(named)){
    throw new Error(
      "Index \""+INDEX_NAME+"\" already exists with different keys or uniqueness rules. Resolve it before rerunning this migration."
    );
  }
  if(named){
    logger.log("Already present:",INDEX_NAME);
    return INDEX_NAME;
  }

  const samePattern=indexes.filter(index=>sameKeys(index.key,INDEX_KEYS));
  const usable=samePattern.find(isTenantNumberIndex);
  if(samePattern.length&&!usable){
    throw new Error(
      "A Credit Note owner-and-number index already exists with incompatible options. Review it before rerunning this migration."
    );
  }
  if(usable){
    await collection.dropIndex(usable.name);
    logger.log("Rebuilding tenant Credit Note index with stable name:",usable.name);
  }

  const name=await collection.createIndex(INDEX_KEYS,{
    unique:true,
    partialFilterExpression:INDEX_PARTIAL_FILTER,
    name:INDEX_NAME
  });
  logger.log("Created tenant Credit Note number index:",name);
  return name;
}

async function findTenantDuplicateNumbers(collection){
  return collection.aggregate([
    {$match:{
      createdBy:{$type:"objectId"},
      creditNoteNumber:{$type:"string",$gt:""}
    }},
    {$group:{
      _id:{createdBy:"$createdBy",creditNoteNumber:"$creditNoteNumber"},
      count:{$sum:1},
      ids:{$push:"$_id"}
    }},
    {$match:{count:{$gt:1}}},
    {$limit:20}
  ]).toArray().catch(error=>{
    if(error.codeName==="NamespaceNotFound"||error.code===26)return [];
    throw error;
  });
}

function buildCounterSeeds(notes=[],legacyCounters=[],users=[]){
  const maximaByOwnerYear=new Map();
  const maximaByYear=new Map();
  const owners=new Set();
  const years=new Set();

  for(const user of Array.isArray(users)?users:[]){
    const ownerId=String(user?._id??"").trim();
    if(ownerId)owners.add(ownerId);
  }

  for(const note of Array.isArray(notes)?notes:[]){
    const ownerId=String(note?.createdBy?._id??note?.createdBy??"").trim();
    if(!ownerId)continue;
    owners.add(ownerId);
    const parsed=parseGeneratedCreditNoteNumber(note.creditNoteNumber);
    if(!parsed)continue;
    const ownerYear=ownerId+"|"+parsed.year;
    maximaByOwnerYear.set(ownerYear,Math.max(maximaByOwnerYear.get(ownerYear)||0,parsed.sequence));
    years.add(parsed.year);
  }

  for(const counter of Array.isArray(legacyCounters)?legacyCounters:[]){
    const match=String(counter?._id||"").match(/^CN-(\d{4})$/);
    if(!match)continue;
    const year=Number(match[1]);
    const value=Math.max(0,Math.floor(Number(counter.value)||0));
    maximaByYear.set(year,Math.max(maximaByYear.get(year)||0,value));
    years.add(year);
  }

  const seeds=[];
  for(const ownerId of owners){
    for(const year of years){
      const key=getCreditNoteCounterKey(ownerId,year);
      const value=Math.max(
        maximaByOwnerYear.get(ownerId+"|"+year)||0,
        maximaByYear.get(year)||0
      );
      if(value>0)seeds.push({_id:key,value});
    }
  }
  return seeds;
}

async function seedTenantCounters(counterCollection,seeds,logger=console){
  let seeded=0;
  for(const seed of seeds){
    await counterCollection.updateOne(
      {_id:seed._id},
      {$max:{value:seed.value}},
      {upsert:true}
    );
    seeded+=1;
  }
  logger.log("Seeded or verified",seeded,"business-specific Credit Note counters.");
  return seeded;
}

async function removeGlobalNumberIndexes(collection,logger=console){
  const indexes=await readIndexes(collection);
  const globalIndexes=indexes.filter(index=>
    sameKeys(index.key,{creditNoteNumber:1})
  );
  for(const index of globalIndexes){
    await collection.dropIndex(index.name);
    logger.log("Removed global Credit Note number index:",index.name);
  }
  return globalIndexes.map(index=>index.name);
}

async function migrateCreditNoteNumbering({
  creditNoteCollection,
  counterCollection,
  userCollection,
  logger=console
}){
  if(!creditNoteCollection||!counterCollection||!userCollection){
    throw new Error("Credit Note, counter, and user collections are required.");
  }

  const duplicates=await findTenantDuplicateNumbers(creditNoteCollection);
  if(duplicates.length){
    throw new Error(
      "Duplicate Credit Note numbers already exist within a business. Resolve these records before changing the index: "+
      JSON.stringify(duplicates)
    );
  }

  await ensureTenantUniqueIndex(creditNoteCollection,logger);

  const [notes,legacyCounters,users]=await Promise.all([
    creditNoteCollection.find({
      createdBy:{$type:"objectId"},
      creditNoteNumber:{$type:"string",$gt:""}
    }).project({createdBy:1,creditNoteNumber:1}).toArray(),
    counterCollection.find({_id:/^CN-\d{4}$/}).project({_id:1,value:1}).toArray(),
    userCollection.find({}).project({_id:1}).toArray()
  ]);

  const seeds=buildCounterSeeds(notes,legacyCounters,users);
  await seedTenantCounters(counterCollection,seeds,logger);

  const removedIndexes=await removeGlobalNumberIndexes(creditNoteCollection,logger);
  const finalIndexes=await readIndexes(creditNoteCollection);
  if(!finalIndexes.some(isTenantNumberIndex)){
    throw new Error("Tenant Credit Note number index could not be verified after migration.");
  }
  if(finalIndexes.some(index=>sameKeys(index.key,{creditNoteNumber:1}))){
    throw new Error("A global Credit Note number index remains after migration.");
  }

  const unownedCount=await creditNoteCollection.countDocuments({
    $or:[
      {createdBy:{$exists:false}},
      {createdBy:{$not:{$type:"objectId"}}}
    ]
  });
  if(unownedCount){
    logger.warn(
      unownedCount+" legacy Credit Note record(s) have no valid business owner. They remain outside the tenant index and must be reviewed separately."
    );
  }

  logger.log("Credit Note numbering is now tenant-scoped.");
  return {seededCounters:seeds.length,removedIndexes,unownedCount};
}

async function main(){
  const uri=process.env.MONGO_URI||process.env.MONGODB_URI;
  if(!uri)throw new Error("Set MONGO_URI or MONGODB_URI before running this migration.");
  await mongoose.connect(uri,{serverSelectionTimeoutMS:10000});
  await migrateCreditNoteNumbering({
    creditNoteCollection:CreditNote.collection,
    counterCollection:CreditNoteCounter.collection,
    userCollection:User.collection
  });
}

if(require.main===module){
  main().catch(error=>{
    console.error("Credit Note tenant-number migration failed:",error.message||error);
    process.exitCode=1;
  }).finally(async()=>{
    if(mongoose.connection.readyState)await mongoose.disconnect();
  });
}

module.exports={
  INDEX_NAME,
  INDEX_KEYS,
  INDEX_PARTIAL_FILTER,
  sameKeys,
  isTenantNumberIndex,
  ensureTenantUniqueIndex,
  findTenantDuplicateNumbers,
  buildCounterSeeds,
  seedTenantCounters,
  removeGlobalNumberIndexes,
  migrateCreditNoteNumbering
};
