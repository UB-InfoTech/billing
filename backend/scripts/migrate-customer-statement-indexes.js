require("dotenv").config();
const mongoose=require("mongoose");
const Order=require("../models/Order2");
const CreditNote=require("../models/CreditNote");
const Expense=require("../models/Expense");

const INDEXES=[
  {
    collection:Order.collection,
    name:"stmt_prev_customer_history",
    keys:{createdBy:1,"financialHistory.previous.clientId":1,orderDate:1,createdAt:1}
  },
  {
    collection:Order.collection,
    name:"stmt_next_customer_history",
    keys:{createdBy:1,"financialHistory.next.clientId":1,orderDate:1,createdAt:1}
  },
  {
    collection:CreditNote.collection,
    name:"stmt_creditnote_customer_date",
    keys:{createdBy:1,clientId:1,creditNoteDate:1,createdAt:1}
  },
  {
    collection:CreditNote.collection,
    name:"stmt_creditnote_invoice_date",
    keys:{createdBy:1,originalOrderId:1,creditNoteDate:1,createdAt:1}
  },
  {
    collection:Order.collection,
    name:"timeline_customer_updated",
    keys:{createdBy:1,clientId:1,updatedAt:-1,createdAt:-1}
  },
  {
    collection:Order.collection,
    name:"timeline_previous_customer_updated",
    keys:{createdBy:1,"financialHistory.previous.clientId":1,updatedAt:-1,createdAt:-1}
  },
  {
    collection:Order.collection,
    name:"timeline_next_customer_updated",
    keys:{createdBy:1,"financialHistory.next.clientId":1,updatedAt:-1,createdAt:-1}
  },
  {
    collection:Expense.collection,
    name:"timeline_customer_expense_date",
    keys:{createdBy:1,clientId:1,date:-1,createdAt:-1}
  },
];

function sameKeys(left,right){
  const leftKeys=Object.keys(left||{});
  const rightKeys=Object.keys(right||{});
  return leftKeys.length===rightKeys.length
    &&leftKeys.every((key,index)=>key===rightKeys[index]&&left[key]===right[key]);
}

async function ensureIndex(spec,logger=console){
  const existing=await spec.collection.listIndexes().toArray().catch(error=>{
    if(error.codeName==="NamespaceNotFound"||error.code===26)return [];
    throw error;
  });
  const matching=existing.find(index=>sameKeys(index.key,spec.keys));
  if(matching){
    logger.log("Already present:",spec.collection.collectionName,matching.name);
    return matching.name;
  }
  const name=await spec.collection.createIndex(spec.keys,{name:spec.name});
  logger.log("Created:",spec.collection.collectionName,name);
  return name;
}

async function main(){
  const uri=process.env.MONGO_URI||process.env.MONGODB_URI;
  if(!uri)throw new Error("Set MONGO_URI or MONGODB_URI before running this migration.");
  await mongoose.connect(uri,{serverSelectionTimeoutMS:10000});
  for(const spec of INDEXES)await ensureIndex(spec);
  console.log("Customer statement indexes are ready.");
}

if(require.main===module){
  main().catch(error=>{
    console.error("Customer statement index migration failed:",error.message||error);
    process.exitCode=1;
  }).finally(async()=>{
    if(mongoose.connection.readyState)await mongoose.disconnect();
  });
}

module.exports={INDEXES,sameKeys,ensureIndex};
