const mongoose=require("mongoose");
const Product=require("../models/Product");
const StockMovement=require("../models/StockMovement");
const FinancialRecoveryIssue=require("../models/FinancialRecoveryIssue");
const {recordFinancialRecoveryIssue}=require("./financialRecovery");
const {getMeasuredMetres}=require("./orderLineFinancials");

function stockError(message,status=400){
 const error=new Error(message);
 error.status=status;
 return error;
}

function movementQuantity(item={}){
 const unit=item.unit||item.qtyUnit||"PCS";
 const entered=unit==="MTR"?getMeasuredMetres(item):Number(item.quantity||0);
 const short=Math.max(0,Number(item.shortPcs||0));
 return {
  unit,
  quantity:Math.max(0,Math.round((entered-short+Number.EPSILON)*10000)/10000)
 };
}

async function readProductForStockMutation(filter,session){
 const query=Product.findOne(filter).select("+pendingStockMutations +lastStockMutationId");
 if(session)query.session(session);
 return query.lean();
}

function stockQuantitySnapshotFilter(filter,current){
 const clauses=[];
 for(const field of ["quantity","stockUnit","trackInventory"]){
  if(Object.prototype.hasOwnProperty.call(current,field)){
   filter[field]=current[field];
  }else{
   clauses.push({$or:[{[field]:{$exists:false}},{[field]:null}]});
  }
 }
 if(clauses.length)filter.$and=clauses;
 return filter;
}

async function removePendingStockMutation(productId,createdBy,operationId,session=null){
 const filter={_id:productId,createdBy,"pendingStockMutations.operationId":operationId};
 const update={$pull:{pendingStockMutations:{operationId}}};
 if(session){
  await Product.updateOne(filter,update,{session});
  return;
 }
 try{
  await Product.updateOne(filter,update);
 }catch(primaryError){
  try{
   await Product.collection.updateOne(
    {_id:new mongoose.Types.ObjectId(String(productId)),createdBy:new mongoose.Types.ObjectId(String(createdBy))},
    update
   );
  }catch(fallbackError){
   console.error("[STOCK_MOVEMENT_PENDING_MARKER_CLEANUP_FAILED]",JSON.stringify({
    productId:String(productId),
    operationId,
    primaryError:String(primaryError?.message||primaryError),
    fallbackError:String(fallbackError?.message||fallbackError)
   }));
  }
 }
}

async function rollbackPendingStockMutation({productId,createdBy,entry}){
 const filter={
  _id:productId,
  createdBy,
  "pendingStockMutations.operationId":entry.operationId
 };
 if(Number(entry.quantityChange)>0)filter.quantity={$gte:Number(entry.quantityChange)};
 const restored=await Product.findOneAndUpdate(
  filter,
  {
   $inc:{quantity:-Number(entry.quantityChange)},
   $pull:{pendingStockMutations:{operationId:entry.operationId}}
  },
  {new:true,runValidators:true}
 );
 if(!restored){
  throw stockError("The stock quantity changed before the failed movement could be reversed. Check this product's stock history.",409);
 }
 if(entry.activateTracking){
  // Preserve tracking if another stock operation has already adopted the setting.
  await Product.findOneAndUpdate(
   {_id:productId,createdBy,lastStockMutationId:entry.operationId},
   {$set:{
    trackInventory:Boolean(entry.previousTrackInventory),
    stockUnit:entry.previousStockUnit||"PCS",
    trackInventoryStartedAt:entry.previousTrackInventoryStartedAt||null,
    lastStockMutationId:entry.previousLastStockMutationId||""
   }},
   {new:true,runValidators:true}
  );
 }
}

async function stockRecoveryError({createdBy,productId,entry,originalError,rollbackError}){
 const failures=[{
  step:"restore-stock-quantity",
  entityType:"product",
  entityId:String(productId),
  message:String(rollbackError?.message||rollbackError||"Stock rollback did not complete.")
 }];
 const issue=await recordFinancialRecoveryIssue({
  createdBy,
  operation:"stock-movement",
  requestId:String(entry?.operationId||""),
  summary:"A stock movement could not be saved and the product quantity could not be safely restored.",
  originalError:originalError?.message||originalError,
  productIds:[productId],
  recoveryFailures:failures
 });
 const message=issue
  ?"Stock history could not be saved and the quantity could not be fully restored. A stock recovery item has been recorded. Do not repeat this stock change; review Financial Recovery."
  :"Stock history could not be saved and the quantity could not be fully restored. The recovery alert could not be saved. Do not repeat this stock change; contact support.";
 const error=stockError(message,500);
 error.recoveryActionRequired=true;
 error.recoveryLogged=Boolean(issue?._id);
 if(issue?._id)error.recoveryIssueId=String(issue._id);
 return error;
}

async function stockPendingRecoveryError({createdBy,productId,entry,originalError}){
 const message=String(originalError?.message||originalError||"The stock ledger write could not be verified.");
 const issue=await recordFinancialRecoveryIssue({
  createdBy,
  operation:"stock-movement",
  requestId:String(entry?.operationId||""),
  summary:"A stock update was saved, but its matching stock history entry could not be verified.",
  originalError:message,
  productIds:[productId],
  recoveryFailures:[{
   step:"verify-stock-movement",
   entityType:"product",
   entityId:String(productId),
   message
  }]
 });
 const responseMessage=issue
  ?"The product quantity change has been retained, but its stock history could not be confirmed. A recovery item has been recorded. Do not repeat this stock change; retry it from Financial Recovery."
  :"The product quantity change has been retained, but its stock history could not be confirmed and the recovery alert could not be saved. Do not repeat this stock change; contact support.";
 const error=stockError(responseMessage,500);
 error.recoveryActionRequired=true;
 error.recoveryLogged=Boolean(issue?._id);
 if(issue?._id)error.recoveryIssueId=String(issue._id);
 return error;
}

async function recordStockMovement({
 createdBy,productId,quantityChange,unit,sourceType,sourceId=null,sourceItemId=null,
 movementType,reference="",note="",activateTracking=false,session=null
}){
 const delta=Math.round((Number(quantityChange)+Number.EPSILON)*10000)/10000;
 if(!mongoose.isValidObjectId(productId))throw stockError("A valid product is required for this stock movement.");
 if(!Number.isFinite(delta)||Math.abs(delta)<0.0000001)throw stockError("Stock movement quantity must be greater than zero.");
 if(!["PCS","MTR"].includes(unit))throw stockError("Choose a valid stock unit.");

 const filter={_id:productId,createdBy};
 const operationId=new mongoose.Types.ObjectId().toString();
 const movementId=new mongoose.Types.ObjectId();
 const movementRecordedAt=new Date();
 let current=null,updated=null,entry=null,concurrentlyPersistedMovement=null;
 for(let attempt=0;attempt<5;attempt+=1){
  current=await readProductForStockMutation(filter,session);
  if(!current)throw stockError("A selected product is no longer available in this business.",404);
  if(current.trackInventory&&current.stockUnit!==unit){
   throw stockError((current.productName||"This product")+" is tracked in "+current.stockUnit+". Use the same unit on this record.");
  }
  if(!current.trackInventory&&Number(current.quantity||0)>0&&current.stockUnit!==unit){
   throw stockError((current.productName||"This product")+" already has "+current.stockUnit+" stock. Change the stock unit on the product before receiving it in "+unit+".");
  }
  const before=Math.round((Number(current.quantity||0)+Number.EPSILON)*10000)/10000;
  const after=Math.round((before+delta+Number.EPSILON)*10000)/10000;
  if(delta<0&&before+0.0000001<Math.abs(delta)){
   throw stockError("Not enough stock, or stock changed while it was being updated. Refresh and try again.",409);
  }
  if(after<0)throw stockError("Stock cannot become negative.",409);

  entry={
   operationId,
   quantityChange:delta,
   quantityBefore:before,
   quantityAfter:after,
   activateTracking:Boolean(activateTracking&&!current.trackInventory),
   previousTrackInventory:Boolean(current.trackInventory),
   previousStockUnit:current.stockUnit||"PCS",
   previousTrackInventoryStartedAt:current.trackInventoryStartedAt||null,
   previousLastStockMutationId:current.lastStockMutationId||"",
   movementId,
   productName:current.productName||"",
   productCode:current.productCode||"",
   movementType,
   sourceType,
   sourceId,
   sourceItemId,
   reference:String(reference||"").slice(0,120),
   unit,
   note:String(note||"").slice(0,500),
   recordedAt:movementRecordedAt
  };
  const atomicFilter=stockQuantitySnapshotFilter({...filter},current);
  const update={$push:{pendingStockMutations:entry}};
  if(current.quantity===undefined||current.quantity===null){
   update.$set={quantity:delta};
  }else{
   update.$inc={quantity:delta};
  }
  const setFields={...(update.$set||{}),lastStockMutationId:operationId};
  if(entry.activateTracking){
   setFields.trackInventory=true;
   setFields.stockUnit=unit;
   setFields.trackInventoryStartedAt=new Date();
  }
  update.$set=setFields;
  try{
   updated=await Product.findOneAndUpdate(
    atomicFilter,
    update,
    {new:true,runValidators:true,session:session||undefined}
   );
  }catch(writeError){
   if(session)throw writeError;
   let committed=null,verificationError=null;
   try{
    const query=Product.findOne({
     ...filter,
     "pendingStockMutations.operationId":operationId
    }).select("+pendingStockMutations +lastStockMutationId");
    committed=await query.lean();
   }catch(error){
    verificationError=error;
   }
   if(!committed){
    try{
     committed=await Product.collection.findOne({
      _id:new mongoose.Types.ObjectId(String(productId)),
      createdBy:new mongoose.Types.ObjectId(String(createdBy)),
      "pendingStockMutations.operationId":operationId
     });
    }catch(rawVerificationError){
     verificationError=rawVerificationError;
    }
   }
   if(!committed){
    // A second application instance may have reconstructed this movement and
    // removed the marker while this request was still waiting on its update
    // acknowledgement. The preallocated movement ID proves that this exact
    // stock operation committed; do not report failure or apply it again.
    try{
     concurrentlyPersistedMovement=await StockMovement.findOne({
      _id:movementId,
      productId,
      createdBy
     }).lean();
    }catch(movementVerificationError){
     verificationError=movementVerificationError;
    }
    if(concurrentlyPersistedMovement){
     const latestProductQuery=Product.findOne(filter).select("+lastStockMutationId");
     updated=await latestProductQuery.lean();
     if(!updated)throw writeError;
     break;
    }
    if(verificationError)writeError.message+=" Product-write verification also failed: "+String(verificationError.message||verificationError);
    throw writeError;
   }
   const committedEntry=(committed.pendingStockMutations||[]).find(item=>item.operationId===operationId);
   if(!committedEntry)throw writeError;
   entry=committedEntry;
   updated=committed;
   break;
  }
  if(updated)break;
 }
 if(!updated)throw stockError("Stock changed while it was being updated. Refresh and try again.",409);
 if(concurrentlyPersistedMovement){
  return {movement:concurrentlyPersistedMovement,product:updated};
 }

 const movement=new StockMovement({
  _id:movementId,
  operationId:entry.operationId,
  productId:updated._id,
  productName:entry.productName,
  productCode:entry.productCode,
  movementType:entry.movementType,
  sourceType:entry.sourceType,
  sourceId:entry.sourceId,
  sourceItemId:entry.sourceItemId,
  reference:entry.reference,
  unit:entry.unit,
  quantityChange:entry.quantityChange,
  quantityBefore:entry.quantityBefore,
  quantityAfter:entry.quantityAfter,
  note:entry.note,
  createdBy,
  createdAt:entry.recordedAt,
  updatedAt:entry.recordedAt
 });
 try{
  await movement.validate();
  await movement.save(session?{session}:undefined);
 }catch(saveError){
  if(session)throw saveError;
  let persisted=null;
  try{
   persisted=await StockMovement.findOne({_id:movementId,createdBy,productId,operationId}).lean();
  }catch(verificationError){
   console.error("[STOCK_MOVEMENT_SAVE_VERIFICATION_FAILED]",JSON.stringify({
    movementId:String(movementId),
    productId:String(productId),
    verificationError:String(verificationError?.message||verificationError)
   }));
  }
  if(persisted){
   await removePendingStockMutation(productId,createdBy,operationId);
   return {movement:persisted,product:updated};
  }

  let fallbackWriteError=null;
  if(saveError?.name!=="ValidationError"&&saveError?.name!=="CastError"){
   try{
    const record=movement.toObject({depopulate:true,flattenMaps:true});
    await StockMovement.collection.insertOne(record);
    await removePendingStockMutation(productId,createdBy,operationId);
    return {movement:StockMovement.hydrate(record),product:updated};
   }catch(error){
    fallbackWriteError=error;
    if(Number(error?.code)===11000){
     let existing=null;
     try{
      existing=await StockMovement.collection.findOne({
       _id:movementId,
       productId:new mongoose.Types.ObjectId(String(productId)),
       createdBy:new mongoose.Types.ObjectId(String(createdBy)),
       operationId
      });
     }catch(verificationError){
      console.error("[STOCK_MOVEMENT_DUPLICATE_VERIFICATION_FAILED]",JSON.stringify({
       movementId:String(movementId),
       operationId,
       verificationError:String(verificationError?.message||verificationError)
      }));
     }
     if(existing){
      await removePendingStockMutation(productId,createdBy,operationId);
      return {movement:StockMovement.hydrate(existing),product:updated};
     }
     // A duplicate response without the exact matching row is not proof of
     // success. Keep the pending marker and surface a recovery item instead
     // of returning a synthetic movement or clearing the marker.
     throw await stockPendingRecoveryError({
      createdBy,productId,entry,
      originalError:fallbackWriteError||error
     });
    }
   }
  }

  try{
   await rollbackPendingStockMutation({productId,createdBy,entry});
  }catch(rollbackError){
   console.error("Stock quantity rollback failed after movement persistence failure:",rollbackError);
   const recoveryError=await stockRecoveryError({
    createdBy,productId,entry,
    originalError:fallbackWriteError
     ?new Error(String(saveError?.message||saveError)+"; fallback: "+String(fallbackWriteError?.message||fallbackWriteError))
     :saveError,
    rollbackError
   });
   throw recoveryError;
  }
  throw saveError;
 }
 await removePendingStockMutation(productId,createdBy,operationId,session);
 return {movement,product:updated};
}

async function reconcilePendingStockMovements({
 createdBy=null,
 productIds=null,
 operationIds=null
}={}){
 if(createdBy&&!mongoose.isValidObjectId(createdBy)){
  throw new TypeError("A valid business owner is required for stock reconciliation.");
 }
 const ownerFilter=createdBy
  ?new mongoose.Types.ObjectId(String(createdBy))
  :null;
 const productIdSet=Array.isArray(productIds)
  ?new Set(productIds.map(id=>String(id)).filter(mongoose.isValidObjectId))
  :null;
 const operationIdSet=Array.isArray(operationIds)
  ?new Set(operationIds.map(id=>String(id||"").trim()).filter(Boolean))
  :null;
 if(productIdSet&&productIdSet.size===0)return {
  productsChecked:0,pendingMovementsChecked:0,movementsRebuilt:0,markersCleared:0,failures:0
 };
 if(operationIdSet&&operationIdSet.size===0)return {
  productsChecked:0,pendingMovementsChecked:0,movementsRebuilt:0,markersCleared:0,failures:0
 };
 const pendingFilter={"pendingStockMutations.operationId":{$exists:true}};
 if(ownerFilter)pendingFilter.createdBy=ownerFilter;
 if(productIdSet)pendingFilter._id={$in:[...productIdSet].map(id=>new mongoose.Types.ObjectId(id))};
 if(operationIdSet)pendingFilter["pendingStockMutations.operationId"]={$in:[...operationIdSet]};
 const summary={productsChecked:0,pendingMovementsChecked:0,movementsRebuilt:0,markersCleared:0,failures:0};
 const cursor=Product.collection.find(pendingFilter).batchSize(100);
 try{
  while(await cursor.hasNext()){
   const product=await cursor.next();
   summary.productsChecked+=1;
   for(const entry of Array.isArray(product.pendingStockMutations)?product.pendingStockMutations:[]){
    if(productIdSet&&!productIdSet.has(String(product._id)))continue;
    if(operationIdSet&&!operationIdSet.has(String(entry.operationId||"")))continue;
    summary.pendingMovementsChecked+=1;
    try{
     if(!entry.movementId||!entry.operationId)throw new Error("The pending stock marker is missing its operation or movement ID.");
     const movementFilter={_id:entry.movementId,createdBy:product.createdBy};
     let existing=await StockMovement.collection.findOne(movementFilter);
     if(existing){
      if(String(existing.productId)!==String(product._id))throw new Error("The saved stock movement ID belongs to a different product.");
     }else{
      const record={
       _id:entry.movementId,
       operationId:entry.operationId,
       productId:product._id,
       productName:String(entry.productName||product.productName||""),
       productCode:String(entry.productCode||product.productCode||""),
       movementType:entry.movementType,
       sourceType:entry.sourceType,
       sourceId:entry.sourceId||null,
       sourceItemId:entry.sourceItemId||null,
       reference:String(entry.reference||""),
       unit:entry.unit,
       quantityChange:Number(entry.quantityChange),
       quantityBefore:Number(entry.quantityBefore),
       quantityAfter:Number(entry.quantityAfter),
       note:String(entry.note||""),
       createdBy:product.createdBy,
       createdAt:entry.recordedAt||new Date(),
       updatedAt:entry.recordedAt||new Date()
      };
      const candidate=new StockMovement(record);
      await candidate.validate();
      try{
       await StockMovement.collection.insertOne(record);
       summary.movementsRebuilt+=1;
      }catch(insertError){
       if(Number(insertError?.code)!==11000)throw insertError;
       existing=await StockMovement.collection.findOne(movementFilter);
       if(!existing||String(existing.productId)!==String(product._id)){
        throw new Error("The stock movement insert reported a duplicate ID, but the matching saved movement could not be verified.");
       }
      }
     }
     const cleared=await Product.collection.updateOne(
      {
       _id:product._id,
       createdBy:product.createdBy,
       "pendingStockMutations.operationId":entry.operationId
      },
      {$pull:{pendingStockMutations:{operationId:entry.operationId}}}
     );
     if(cleared.matchedCount===1)summary.markersCleared+=1;
     // Resolve this exact operation once its preallocated ledger entry exists
     // and its own pending marker has been cleared. Other product operations
     // may still be pending independently.
     try{
      await FinancialRecoveryIssue.updateMany(
       {
        createdBy:product.createdBy,
        operation:"stock-movement",
        status:"Open",
        requestId:entry.operationId,
        productIds:product._id
       },
       {$set:{
        status:"Resolved",
        resolutionNote:"The pending stock change was reconciled and its missing movement history was restored.",
        resolvedAt:new Date(),
        resolvedBy:product.createdBy
       }}
      );
     }catch(resolveError){
      console.error("[STOCK_MOVEMENT_RECOVERY_ISSUE_RESOLUTION_FAILED]",JSON.stringify({
       productId:String(product._id),
       operationId:String(entry.operationId||""),
       error:String(resolveError?.message||resolveError)
      }));
     }
    }catch(error){
     summary.failures+=1;
     console.error("[STOCK_MOVEMENT_STARTUP_RECONCILIATION_FAILED]",JSON.stringify({
      productId:String(product._id),
      operationId:String(entry.operationId||""),
      movementId:String(entry.movementId||""),
      error:String(error?.message||error)
     }));
     const existingIssue=await FinancialRecoveryIssue.findOne({
      createdBy:product.createdBy,
      operation:"stock-movement",
      status:"Open",
      requestId:entry.operationId
     }).lean();
     const failureMessage=String(error?.message||error);
     if(existingIssue){
      await FinancialRecoveryIssue.updateOne(
       {_id:existingIssue._id,createdBy:product.createdBy,status:"Open"},
       {$set:{
        originalError:failureMessage,
        productIds:[product._id],
        recoveryFailures:[{
         step:"reconcile-pending-stock-movement",
         entityType:"product",
         entityId:String(product._id),
         message:failureMessage
        }]
       }}
      );
     }else{
      await recordFinancialRecoveryIssue({
       createdBy:product.createdBy,
       operation:"stock-movement",
       requestId:String(entry.operationId||""),
       summary:"An interrupted stock update could not be reconstructed automatically during startup.",
      originalError:error?.message||error,
      productIds:[product._id],
      recoveryFailures:[{
       step:"reconcile-pending-stock-movement",
       entityType:"product",
       entityId:String(product._id),
       message:String(error?.message||error)
       }]
      });
     }
    }
   }
  }
 }finally{
  await cursor.close();
 }
 return summary;
}

async function undoStockMovement(movement,createdBy){
 if(!movement)return;
 const delta=Number(movement.quantityChange||0);
 const filter={_id:movement.productId,createdBy};
 if(delta>0)filter.quantity={$gte:delta};
 const restored=await Product.findOneAndUpdate(
  filter,{$inc:{quantity:-delta}},{new:true,runValidators:true}
 );
 if(!restored){
  throw stockError("Stock changed before the operation could be rolled back. Check the product stock history.",409);
 }
 await StockMovement.deleteOne({_id:movement._id,createdBy});
}

async function rollbackStockMovements(movements,createdBy){
 const failures=[];
 for(const entry of [...(movements||[])].reverse()){
  try{await undoStockMovement(entry.movement||entry,createdBy);}
  catch(error){failures.push(error.message);}
 }
 if(failures.length)throw stockError("Some stock changes could not be rolled back: "+failures.join("; "),500);
}

async function synchronizeInvoiceStock({createdBy,order,session=null}){
 if(!order?._id)throw stockError("Save the invoice record before recording its stock movement.");
 const orderId=order._id;
 const existingQuery=StockMovement.find({
  createdBy,sourceType:"invoice",sourceId:orderId
 });
 if(session)existingQuery.session(session);
 const existing=await existingQuery.lean();
 const existingNet=new Map();
 const existingMeta=new Map();
 for(const movement of existing){
  const productId=String(movement.productId);
  const itemId=String(movement.sourceItemId||"");
  const key=productId+"|"+itemId;
  existingNet.set(key,(existingNet.get(key)||0)+Number(movement.quantityChange||0));
  existingMeta.set(key,{productId,itemId,unit:movement.unit});
 }

 const currentItems=Array.isArray(order.subOrders)?order.subOrders:[];
 const desired=new Map();
 const productIds=new Set(existing.map(item=>String(item.productId)));
 for(const item of currentItems){
  const productId=String(item.productId?._id||item.productId||"").trim();
  if(productId&&mongoose.isValidObjectId(productId))productIds.add(productId);
 }
 if(!productIds.size)return [];

 const productsQuery=Product.find({_id:{$in:[...productIds]},createdBy})
  .select("_id productName stockUnit trackInventory trackInventoryStartedAt");
 if(session)productsQuery.session(session);
 const products=await productsQuery.lean();
 const productById=new Map(products.map(item=>[String(item._id),item]));

 for(const item of currentItems){
  const productId=String(item.productId?._id||item.productId||"").trim();
  if(!productId)continue;
  const itemId=String(item._id||"");
  if(!itemId)throw stockError("An invoice item is missing its record ID. Refresh the invoice and try again.");
  const key=productId+"|"+itemId;
  const product=productById.get(productId);
  if(!product)throw stockError("A product on this invoice is no longer available in this business.",404);
  const wasRecorded=existingNet.has(key);
  if(!product.trackInventory&&!wasRecorded)continue;
  const createdAt=order.createdAt?new Date(order.createdAt):new Date();
  const trackingStartedAt=product.trackInventoryStartedAt?new Date(product.trackInventoryStartedAt):null;
  // Existing invoices created before a product began being tracked are not
  // retroactively deducted when someone merely edits the invoice later.
  const predatesTracking=trackingStartedAt&&createdAt<trackingStartedAt&&!wasRecorded;
  const amounts=movementQuantity(item);
  if(product.trackInventory&&!predatesTracking&&product.stockUnit!==amounts.unit){
   throw stockError(product.productName+" is tracked in "+product.stockUnit+". Change the invoice item unit to match the product.");
  }
  const sold=predatesTracking?0:amounts.quantity;
  desired.set(key,{
   productId,itemId,
   unit:product.stockUnit||amounts.unit,
   desiredNet:order.status==="Cancelled"?0:-sold,
   productName:product.productName||item.orderName||"product"
  });
 }

 for(const [key,meta] of existingMeta){
  if(!desired.has(key))desired.set(key,{...meta,desiredNet:0,productName:productById.get(meta.productId)?.productName||"product"});
 }

 const applied=[];
 try{
  for(const [key,target] of desired){
   const previous=Number(existingNet.get(key)||0);
   const delta=Math.round((Number(target.desiredNet||0)-previous+Number.EPSILON)*10000)/10000;
   if(Math.abs(delta)<0.0001)continue;
   const result=await recordStockMovement({
    createdBy,productId:target.productId,quantityChange:delta,unit:target.unit,
    sourceType:"invoice",sourceId:orderId,
    sourceItemId:target.itemId||null,
    movementType:delta<0?"invoice_sale":"invoice_cancelled",
    reference:String(order.orderNumber||"Invoice"),
    note:delta<0?"Stock issued for invoice":"Stock returned after invoice change or cancellation",
    session
   });
   applied.push(result.movement);
  }
  return applied;
 }catch(error){
  if(!session&&applied.length){
   try{await rollbackStockMovements(applied,createdBy);}
   catch(rollbackError){error.message+=" Stock rollback also needs attention: "+rollbackError.message;}
  }
  throw error;
 }
}

module.exports={
 stockError,movementQuantity,recordStockMovement,reconcilePendingStockMovements,undoStockMovement,
 rollbackStockMovements,synchronizeInvoiceStock
};
