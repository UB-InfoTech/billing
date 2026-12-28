const express=require("express");
const mongoose=require("mongoose");
const auth=require("../middleware/auth");

const router=express.Router();

const isReplicaSetAvailable=()=>{
  const client=mongoose.connection.getClient?.();
  const topology=client?.topology?.description;
  if(!topology)return false;
  return Object.values(topology.servers||{}).some(
    server=>server.type==="RSPrimary"||server.type==="RSSecondary"||server.type==="Mongos"
  );
};

// Keep the legacy URL working, but route all bulk payment writes through the
// canonical implementation. A 307 preserves both the PUT method and JSON body.
router.put("/orders/payments/bulk",auth,(req,res)=>{
  return res.redirect(307,"/api/order/orders/payments/bulk");
});

router.get("/health",auth,(req,res)=>res.json({
  status:"healthy",
  timestamp:new Date().toISOString(),
  transactionMode:isReplicaSetAvailable()?"mongodb-transaction":"standalone-compensation"
}));

module.exports=router;
