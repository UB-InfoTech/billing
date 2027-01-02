const test=require("node:test");
const assert=require("node:assert/strict");
const CreditNote=require("../models/CreditNote");
const {
  INDEX_NAME,
  INDEX_KEYS,
  INDEX_PARTIAL_FILTER,
  isTenantNumberIndex,
  ensureTenantUniqueIndex,
  findTenantDuplicateNumbers,
  buildCounterSeeds,
  seedTenantCounters,
  removeGlobalNumberIndexes,
  migrateCreditNoteNumbering
}=require("../scripts/migrate-credit-note-numbering");

function fakeCreditNoteCollection({indexes=[],duplicates=[]}={}){
  const state={indexes:[...indexes],creates:[],drops:[],pipelines:[]};
  return {
    state,
    collection:{
      async indexes(){return [...state.indexes];},
      aggregate(pipeline){
        state.pipelines.push(pipeline);
        return {toArray:async()=>duplicates};
      },
      async createIndex(keys,options){
        state.creates.push({keys,options});
        state.indexes.push({
          name:options.name,
          key:keys,
          unique:options.unique,
          partialFilterExpression:options.partialFilterExpression
        });
        return options.name;
      },
      async dropIndex(name){
        state.drops.push(name);
        state.indexes=state.indexes.filter(index=>index.name!==name);
      }
    }
  };
}

test("Credit Note numbering schema and migration share the same tenant-unique index",()=>{
  const declared=CreditNote.schema.indexes().find(([,options])=>options?.name===INDEX_NAME);
  assert.ok(declared);
  assert.deepEqual(declared[0],INDEX_KEYS);
  assert.equal(isTenantNumberIndex({
    name:INDEX_NAME,
    key:declared[0],
    unique:declared[1].unique,
    partialFilterExpression:declared[1].partialFilterExpression
  }),true);
});

test("tenant Credit Note index migration creates a partial unique index for business-owned notes",async()=>{
  const fake=fakeCreditNoteCollection();
  assert.equal(await ensureTenantUniqueIndex(fake.collection,{log(){}}),INDEX_NAME);
  assert.deepEqual(fake.state.creates,[{
    keys:INDEX_KEYS,
    options:{
      unique:true,
      partialFilterExpression:INDEX_PARTIAL_FILTER,
      name:INDEX_NAME
    }
  }]);
});

test("tenant Credit Note index migration is repeatable when the stable index already exists",async()=>{
  const fake=fakeCreditNoteCollection({indexes:[{
    name:INDEX_NAME,key:INDEX_KEYS,unique:true,partialFilterExpression:INDEX_PARTIAL_FILTER
  }]});
  assert.equal(await ensureTenantUniqueIndex(fake.collection,{log(){}}),INDEX_NAME);
  assert.deepEqual(fake.state.creates,[]);
  assert.deepEqual(fake.state.drops,[]);
});

test("tenant Credit Note migration rejects conflicting index options without replacing them",async()=>{
  const fake=fakeCreditNoteCollection({indexes:[{
    name:INDEX_NAME,key:INDEX_KEYS,unique:true,sparse:true
  }]});
  await assert.rejects(
    ensureTenantUniqueIndex(fake.collection,{log(){}}),
    /different keys or uniqueness rules/
  );
  assert.deepEqual(fake.state.creates,[]);
  assert.deepEqual(fake.state.drops,[]);
});

test("tenant Credit Note migration replaces a compatible index that uses a non-standard name",async()=>{
  const fake=fakeCreditNoteCollection({indexes:[{
    name:"old_tenant_number_index",
    key:INDEX_KEYS,
    unique:true,
    partialFilterExpression:INDEX_PARTIAL_FILTER
  }]});
  assert.equal(await ensureTenantUniqueIndex(fake.collection,{log(){}}),INDEX_NAME);
  assert.deepEqual(fake.state.drops,["old_tenant_number_index"]);
  assert.equal(fake.state.creates.length,1);
});

test("counter migration preserves owner-specific maxima and the legacy global high-water mark",()=>{
  const seeds=buildCounterSeeds(
    [
      {createdBy:"owner-a",creditNoteNumber:"CN-2026-00150"},
      {createdBy:"owner-b",creditNoteNumber:"CN-2026-00012"},
      {createdBy:"owner-a",creditNoteNumber:"CUSTOM-2026-99"}
    ],
    [{_id:"CN-2026",value:100},{_id:"CN-2025",value:20}],
    [{_id:"owner-a"},{_id:"owner-b"},{_id:"owner-c"}]
  );
  const byKey=new Map(seeds.map(seed=>[seed._id,seed.value]));
  assert.equal(byKey.get("CN-owner-a-2026"),150);
  assert.equal(byKey.get("CN-owner-b-2026"),100);
  assert.equal(byKey.get("CN-owner-c-2026"),100);
  assert.equal(byKey.get("CN-owner-a-2025"),20);
  assert.equal(byKey.get("CN-owner-b-2025"),20);
  assert.equal(byKey.get("CN-owner-c-2025"),20);
});

test("counter migration includes record owners missing from the user list",()=>{
  const seeds=buildCounterSeeds(
    [{createdBy:"legacy-owner",creditNoteNumber:"CN-2024-00031"}],
    [],
    []
  );
  assert.deepEqual(seeds,[{_id:"CN-legacy-owner-2024",value:31}]);
});

test("counter migration ignores custom numbers and malformed legacy counter ids",()=>{
  const seeds=buildCounterSeeds(
    [{createdBy:"owner-a",creditNoteNumber:"CRN/2026/001"}],
    [{_id:"CN-current",value:90},{_id:"CN-2026",value:-1}],
    [{_id:"owner-a"}]
  );
  assert.deepEqual(seeds,[]);
});

test("counter seeding uses max so rerunning migration never reduces a counter",async()=>{
  const updates=[];
  const collection={async updateOne(filter,update,options){
    updates.push({filter,update,options});
  }};
  const count=await seedTenantCounters(collection,[{_id:"CN-owner-a-2026",value:150}],{log(){}});
  assert.equal(count,1);
  assert.deepEqual(updates,[{
    filter:{_id:"CN-owner-a-2026"},
    update:{$max:{value:150}},
    options:{upsert:true}
  }]);
});

test("global credit note number indexes are removed without touching tenant or other indexes",async()=>{
  const fake=fakeCreditNoteCollection({indexes:[
    {name:"creditNoteNumber_1",key:{creditNoteNumber:1},unique:true},
    {name:INDEX_NAME,key:INDEX_KEYS,unique:true,partialFilterExpression:INDEX_PARTIAL_FILTER},
    {name:"createdBy_1_creditNoteDate_1",key:{createdBy:1,creditNoteDate:1}}
  ]});
  assert.deepEqual(
    await removeGlobalNumberIndexes(fake.collection,{log(){}}),
    ["creditNoteNumber_1"]
  );
  assert.deepEqual(fake.state.drops,["creditNoteNumber_1"]);
  assert.equal(fake.state.indexes.some(index=>index.name===INDEX_NAME),true);
});

test("duplicate numbers within one business stop migration before index or counter changes",async()=>{
  const duplicates=[{_id:{createdBy:"owner-a",creditNoteNumber:"CN-2026-00001"},count:2,ids:["one","two"]}];
  const fake=fakeCreditNoteCollection({duplicates});
  const counterCalls=[];
  const creditCounters={
    find(){throw new Error("Counter scan must not run after duplicate detection.");},
    async updateOne(...args){counterCalls.push(args);}
  };
  const users={find(){throw new Error("User scan must not run after duplicate detection.");}};
  await assert.rejects(
    migrateCreditNoteNumbering({
      creditNoteCollection:fake.collection,
      counterCollection:creditCounters,
      userCollection:users,
      logger:{log(){},warn(){}}
    }),
    /Duplicate Credit Note numbers already exist within a business/
  );
  assert.deepEqual(fake.state.creates,[]);
  assert.deepEqual(fake.state.drops,[]);
  assert.deepEqual(counterCalls,[]);
});

test("duplicate scan is restricted to business-owned, non-empty credit note numbers",async()=>{
  const fake=fakeCreditNoteCollection();
  await findTenantDuplicateNumbers(fake.collection);
  assert.deepEqual(fake.state.pipelines[0][0],{
    $match:{
      createdBy:{$type:"objectId"},
      creditNoteNumber:{$type:"string",$gt:""}
    }
  });
});

test("full Credit Note migration creates tenant index and seeds counters before dropping the global index",async()=>{
  const operations=[];
  let indexes=[
    {name:"creditNoteNumber_1",key:{creditNoteNumber:1},unique:true}
  ];
  const notes=[
    {createdBy:"owner-a",creditNoteNumber:"CN-2026-00042"}
  ];
  const legacyCounters=[
    {_id:"CN-2026",value:100}
  ];
  const users=[
    {_id:"owner-a"},
    {_id:"owner-b"}
  ];

  const creditCollection={
    async indexes(){return [...indexes];},
    aggregate(){return {toArray:async()=>[]};},
    async createIndex(keys,options){
      operations.push("create-tenant-index");
      indexes.push({
        name:options.name,key:keys,unique:options.unique,
        partialFilterExpression:options.partialFilterExpression
      });
      return options.name;
    },
    async dropIndex(name){
      operations.push("drop:"+name);
      indexes=indexes.filter(index=>index.name!==name);
    },
    find(){
      return {
        project(){
          return {toArray:async()=>notes};
        }
      };
    },
    async countDocuments(){return 0;}
  };
  const counterCollection={
    find(){
      return {
        project(){
          return {toArray:async()=>legacyCounters};
        }
      };
    },
    async updateOne(filter,update,options){
      operations.push("seed:"+filter._id);
      assert.equal(options.upsert,true);
      assert.ok(update.$max.value>=100);
    }
  };
  const userCollection={
    find(){
      return {
        project(){
          return {toArray:async()=>users};
        }
      };
    }
  };

  const result=await migrateCreditNoteNumbering({
    creditNoteCollection:creditCollection,
    counterCollection,
    userCollection,
    logger:{log(){},warn(){}}
  });

  assert.deepEqual(operations,[
    "create-tenant-index",
    "seed:CN-owner-a-2026",
    "seed:CN-owner-b-2026",
    "drop:creditNoteNumber_1"
  ]);
  assert.equal(result.seededCounters,2);
  assert.deepEqual(result.removedIndexes,["creditNoteNumber_1"]);
  assert.equal(indexes.some(index=>index.name===INDEX_NAME),true);
  assert.equal(indexes.some(index=>index.name==="creditNoteNumber_1"),false);
});
