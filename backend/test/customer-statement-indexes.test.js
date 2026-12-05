const test=require("node:test");
const assert=require("node:assert/strict");
const Order=require("../models/Order2");

test("customer timelines retain tenant-scoped indexes for current and historical invoice ownership",()=>{
  const indexes=Order.schema.indexes();
  const required=[
    ["timeline_customer_updated",{
      createdBy:1,
      clientId:1,
      updatedAt:-1,
      createdAt:-1
    }],
    ["timeline_previous_customer_updated",{
      createdBy:1,
      "financialHistory.previous.clientId":1,
      updatedAt:-1,
      createdAt:-1
    }],
    ["timeline_next_customer_updated",{
      createdBy:1,
      "financialHistory.next.clientId":1,
      updatedAt:-1,
      createdAt:-1
    }]
  ];

  for(const [name,expectedKeys] of required){
    const match=indexes.find(([keys,options])=>options?.name===name);
    assert.ok(match,"Expected customer timeline index \""+name+"\" to remain declared.");
    assert.deepEqual(match[0],expectedKeys);
    assert.equal(match[0].createdBy,1,"Index \""+name+"\" must begin with the business owner.");
  }
});
