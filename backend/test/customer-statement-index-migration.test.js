const test=require("node:test");
const assert=require("node:assert/strict");
const Order=require("../models/Order2");
const CreditNote=require("../models/CreditNote");
const Expense=require("../models/Expense");
const {
  INDEXES,
  sameKeys,
  ensureIndex
}=require("../scripts/migrate-customer-statement-indexes");

const silentLogger={log(){}};

function fakeCollection({indexes=[],listError=null,createdName="created-index"}={}){
  const calls={list:0,create:[]};
  return {
    calls,
    collection:{
      collectionName:"fake",
      listIndexes(){
        calls.list+=1;
        return {
          toArray:async()=>{
            if(listError)throw listError;
            return indexes;
          }
        };
      },
      async createIndex(keys,options){
        calls.create.push({keys,options});
        return createdName;
      }
    }
  };
}

test("statement migration defines the two invoice-history and two Credit Note query indexes",()=>{
  assert.equal(INDEXES.length,8);
  assert.deepEqual(INDEXES.map(spec=>spec.name),[
    "stmt_prev_customer_history",
    "stmt_next_customer_history",
    "stmt_creditnote_customer_date",
    "stmt_creditnote_invoice_date",
    "timeline_customer_updated",
    "timeline_previous_customer_updated",
    "timeline_next_customer_updated",
    "timeline_customer_expense_date"
  ]);
});

test("every migrated customer statement and timeline index is declared by its Mongoose model",()=>{
  const schemas=[Order.schema,CreditNote.schema,Expense.schema];
  for(const spec of INDEXES){
    const matches=schemas.flatMap(schema=>schema.indexes())
      .filter(([,options])=>options?.name===spec.name);
    assert.equal(matches.length,1,"Expected exactly one model declaration for "+spec.name);
    assert.deepEqual(matches[0][0],spec.keys,"Model index does not match migration for "+spec.name);
  }
});

test("index key comparison requires the same ordered fields and directions",()=>{
  assert.equal(sameKeys({createdBy:1,clientId:1},{createdBy:1,clientId:1}),true);
  assert.equal(sameKeys({createdBy:1,clientId:1},{clientId:1,createdBy:1}),false);
  assert.equal(sameKeys({createdBy:1},{createdBy:1,clientId:1}),false);
  assert.equal(sameKeys({createdBy:1},{createdBy:-1}),false);
});

test("migration skips an already-existing index with the same key pattern",async()=>{
  const spec={name:"new-name",keys:{createdBy:1,clientId:1}};
  const fake=fakeCollection({
    indexes:[{name:"existing-index",key:{createdBy:1,clientId:1}}]
  });
  const name=await ensureIndex({...spec,collection:fake.collection},silentLogger);
  assert.equal(name,"existing-index");
  assert.equal(fake.calls.list,1);
  assert.deepEqual(fake.calls.create,[]);
});

test("migration replaces same-key hidden, sparse and partial indexes with a usable index",async()=>{
  const spec={name:"statement-index",keys:{createdBy:1,clientId:1}};
  for(const unsafeIndex of [
    {name:"hidden-index",key:spec.keys,hidden:true},
    {name:"sparse-index",key:spec.keys,sparse:true},
    {name:"partial-index",key:spec.keys,partialFilterExpression:{clientId:{$exists:true}}}
  ]){
    const fake=fakeCollection({indexes:[unsafeIndex],createdName:spec.name});
    assert.equal(await ensureIndex({...spec,collection:fake.collection},silentLogger),spec.name);
    assert.equal(fake.calls.create.length,1);
  }
});

test("migration stops with a clear error when its stable index name is already used for different keys",async()=>{
  const spec={name:"statement-index",keys:{createdBy:1,clientId:1}};
  const fake=fakeCollection({
    indexes:[{name:spec.name,key:{createdBy:1,orderDate:-1}}]
  });
  await assert.rejects(
    ensureIndex({...spec,collection:fake.collection},silentLogger),
    /already exists with a different key pattern/
  );
  assert.deepEqual(fake.calls.create,[]);
});

test("migration refuses an unusable index when it occupies the stable name",async()=>{
  const spec={name:"statement-index",keys:{createdBy:1,clientId:1}};
  const fake=fakeCollection({
    indexes:[{name:spec.name,key:spec.keys,hidden:true}]
  });
  await assert.rejects(
    ensureIndex({...spec,collection:fake.collection},silentLogger),
    /hidden, sparse or partial/
  );
  assert.deepEqual(fake.calls.create,[]);
});

test("migration creates a missing index with its stable name",async()=>{
  const spec={name:"statement-index",keys:{createdBy:1,clientId:1,orderDate:1}};
  const fake=fakeCollection({createdName:"statement-index"});
  const name=await ensureIndex({...spec,collection:fake.collection},silentLogger);
  assert.equal(name,"statement-index");
  assert.deepEqual(fake.calls.create,[{
    keys:spec.keys,
    options:{name:"statement-index"}
  }]);
});

test("migration creates indexes when a collection does not exist yet",async()=>{
  const missingCollection=Object.assign(new Error("namespace missing"),{
    code:26,codeName:"NamespaceNotFound"
  });
  const spec={name:"first-index",keys:{createdBy:1,clientId:1}};
  const fake=fakeCollection({listError:missingCollection,createdName:"first-index"});
  assert.equal(await ensureIndex({...spec,collection:fake.collection},silentLogger),"first-index");
  assert.equal(fake.calls.create.length,1);
});

test("migration propagates database errors instead of hiding them",async()=>{
  const spec={name:"statement-index",keys:{createdBy:1,clientId:1}};
  const databaseError=new Error("permission denied");
  const fake=fakeCollection({listError:databaseError});
  await assert.rejects(
    ensureIndex({...spec,collection:fake.collection},silentLogger),
    /permission denied/
  );
  assert.deepEqual(fake.calls.create,[]);
});
