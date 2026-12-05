const test=require("node:test");
const assert=require("node:assert/strict");
const Order=require("../models/Order2");

const indexes=Order.schema.indexes();

function namedIndex(name,expectedKeys){
  const match=indexes.find(([keys,options])=>options?.name===name);
  assert.ok(match,\`Expected the customer-history index "\${name}" to remain declared.\`);
  assert.deepEqual(match[0],expectedKeys);
  return match;
}

test("customer statements have tenant-scoped indexes for previous and next invoice ownership",()=>{
  namedIndex("stmt_prev_customer_history",{
    createdBy:1,
    "financialHistory.previous.clientId":1,
    orderDate:1,
    createdAt:1
  });
  namedIndex("stmt_next_customer_history",{
    createdBy:1,
    "financialHistory.next.clientId":1,
    orderDate:1,
    createdAt:1
  });
});

test("customer timelines have tenant-scoped indexes for current and historical invoice ownership",()=>{
  namedIndex("timeline_customer_updated",{
    createdBy:1,
    clientId:1,
    updatedAt:-1,
    createdAt:-1
  });
  namedIndex("timeline_previous_customer_updated",{
    createdBy:1,
    "financialHistory.previous.clientId":1,
    updatedAt:-1,
    createdAt:-1
  });
  namedIndex("timeline_next_customer_updated",{
    createdBy:1,
    "financialHistory.next.clientId":1,
    updatedAt:-1,
    createdAt:-1
  });
});

test("statement ownership indexes are not globally scoped to a customer id",()=>{
  for(const name of [
    "stmt_prev_customer_history",
    "stmt_next_customer_history",
    "timeline_customer_updated",
    "timeline_previous_customer_updated",
    "timeline_next_customer_updated"
  ]){
    const index=indexes.find(([,options])=>options?.name===name);
    assert.equal(index[0].createdBy,1,\`Index \"\${name}\" must begin with the business owner.\`);
  }
});
