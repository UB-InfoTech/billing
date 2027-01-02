const test=require("node:test");
const assert=require("node:assert/strict");
const Order=require("../models/Order2");
const Expense=require("../models/Expense");

function findNamedIndex(schema,name){
  return schema.indexes().find(([,options])=>options?.name===name);
}

test("customer timeline invoice queries are indexed by owner, customer, and recent update",()=>{
  const expected=[
    {
      name:"timeline_customer_updated",
      keys:{createdBy:1,clientId:1,updatedAt:-1,createdAt:-1}
    },
    {
      name:"timeline_previous_customer_updated",
      keys:{createdBy:1,"financialHistory.previous.clientId":1,updatedAt:-1,createdAt:-1}
    },
    {
      name:"timeline_next_customer_updated",
      keys:{createdBy:1,"financialHistory.next.clientId":1,updatedAt:-1,createdAt:-1}
    }
  ];

  for(const index of expected){
    const entry=findNamedIndex(Order.schema,index.name);
    assert.ok(entry,"Missing index "+index.name);
    assert.deepEqual(entry[0],index.keys);
  }
});

test("customer timeline expense queries are indexed by owner, customer and date",()=>{
  const entry=findNamedIndex(Expense.schema,"timeline_customer_expense_date");
  assert.ok(entry,"Missing tenant-scoped customer expense index");
  assert.deepEqual(entry[0],{
    createdBy:1,clientId:1,date:-1,createdAt:-1
  });
});
