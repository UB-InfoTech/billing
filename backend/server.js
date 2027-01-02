const express=require("express");
const mongoose=require("mongoose");
const cors=require("cors");
const dotenv=require("dotenv");
const path=require("path");
const mongoSanitize=require("express-mongo-sanitize");
const rateLimit=require("express-rate-limit");
const {getCorsPolicy,isCorsOriginAllowed}=require("./utils/corsPolicy");
const {isSafePublicUploadPath}=require("./utils/uploadFileTypes");
const {isPrivateExpenseUploadPath}=require("./utils/expenseReceiptAccess");

dotenv.config();

const app=express();
const PORT=Number(process.env.PORT||5000);

const apiLimiter=rateLimit({windowMs:15*60*1000,limit:300,standardHeaders:"draft-7",legacyHeaders:false});

const corsPolicy=getCorsPolicy();
const allowedOrigins=corsPolicy.allowedOrigins;

app.set("trust proxy",1);
app.use(cors({
  origin:(origin,callback)=>{
    if(isCorsOriginAllowed(origin,allowedOrigins))return callback(null,true);
    const error=new Error("CORS origin not allowed.");
    error.status=403;
    return callback(error);
  },
  credentials:true,
  allowedHeaders:["Content-Type","x-auth-token","Authorization"],
  exposedHeaders:["x-auth-token"]
}));
app.use(express.json({limit:"2mb"}));
app.use(express.urlencoded({extended:true,limit:"2mb"}));

/*
 * Express 5 exposes req.query through a read-only getter.
 * express-mongo-sanitize@2.x sanitizes the object correctly, but then
 * tries to assign req.query = sanitizedQuery, which throws under Express 5.
 *
 * Keep the proven sanitizer but use its programmatic API and only shadow
 * req.query with an own writable property when a prohibited query key exists.
 * Body/headers are mutated in place, so no property reassignment is needed.
 */
const sanitizeMongoRequest=(req,res,next)=>{
  try{
    ["body","headers","params"].forEach((key)=>{
      if(req[key]&&typeof req[key]==="object"){
        mongoSanitize.sanitize(req[key]);
      }
    });

    if(req.query&&typeof req.query==="object"&&mongoSanitize.has(req.query)){
      const sanitizedQuery=mongoSanitize.sanitize(req.query);
      Object.defineProperty(req,"query",{
        configurable:true,
        enumerable:true,
        writable:true,
        value:sanitizedQuery
      });
    }

    next();
  }catch(error){
    next(error);
  }
};

app.use(sanitizeMongoRequest);
app.use("/api",apiLimiter);

app.use("/uploads",(req,res,next)=>{
  // Expense receipts are private business documents. Do not let the generic
  // public static-file handler bypass the authenticated receipt endpoint.
  if(isPrivateExpenseUploadPath(req.path)){
    return res.status(404).json({message:"File not found."});
  }
  return next();
},express.static(path.join(__dirname,"public/uploads"),{
  maxAge:"7d",
  setHeaders:(res,filePath)=>{
    res.setHeader("X-Content-Type-Options","nosniff");
    // Other public uploads should be images or PDFs. Never serve any other
    // legacy upload as HTML/script content; force it to download as inert bytes.
    if(!isSafePublicUploadPath(filePath)){
      res.setHeader("Content-Type","application/octet-stream");
      res.setHeader("Content-Disposition","attachment");
      res.setHeader("Cache-Control","no-store");
    }
  }
}));

app.get("/api/health",(req,res)=>{
  res.json({
    status:"ok",
    database:mongoose.connection.readyState===1?"connected":"disconnected",
    timestamp:new Date().toISOString(),
    uptime:process.uptime(),
    version:process.env.API_VERSION||"1.0.0"
  });
});

app.use("/api/auth",require("./routes/auth"));
app.use("/api/clients",require("./routes/clientRoutes"));
app.use("/api/deals",require("./routes/dealRoutes"));
app.use("/api/order",require("./routes/orderRoutes2"));
app.use("/api/quotations",require("./routes/quotationRoutes"));
app.use("/api/public/quotations",require("./routes/publicQuotationRoutes"));
app.use("/api/events",require("./routes/calendar"));
app.use("/api/expenses",require("./routes/expenseRoutes2"));
app.use("/api/products",require("./routes/productRoute"));
app.use("/api/suppliers",require("./routes/supplierRoutes"));
app.use("/api/purchases",require("./routes/purchaseRoutes"));
app.use("/api/profile",require("./routes/profile"));
app.use("/api/ewaybill",require("./routes/ewaybillRoutes"));
app.use("/api/gstdetails",require("./routes/getGstDetailsRoutes"));
app.use("/api/payments",require("./routes/bulkPayment"));
app.use("/api/credit-notes",require("./routes/creditNoteRoutes"));
app.use("/api/reports",require("./routes/reportRoutes"));
app.use("/api/financial-metrics",require("./routes/financialMetricsRoutes"));
app.use("/api/financial-recovery-issues",require("./routes/financialRecoveryIssueRoutes"));
app.use("/api/table-config",require("./routes/tableConfigRoutes"));
app.use("/api/form-config",require("./routes/formConfigRoutes"));
app.use("/api/no-code-files",require("./routes/noCodeFileRoutes"));
app.use("/api/no-code-data",require("./routes/noCodeDataRoutes"));
app.use("/api/software-config",require("./routes/softwareConfigRoutes"));
app.use("/api/invoice-config",require("./routes/invoiceConfigRoutes"));
app.use("/api/report-config",require("./routes/reportConfigRoutes"));
app.use("/api/dashboard-config",require("./routes/dashboardConfigRoutes"));
app.use("/api/workflows",require("./routes/workflowRoutes"));

const errorHandler=(err,req,res,next)=>{
  console.error("API error:",err);
  if(res.headersSent)return next(err);
  const status=Number(err.status||err.statusCode)||500;
  res.status(status).json({message:err.message||"Something went wrong.",requestId:req.id||undefined});
};
app.use(errorHandler);

async function start(){
  if(corsPolicy.configurationError)throw new Error(corsPolicy.configurationError);
  if(!process.env.MONGO_URI)throw new Error("MONGO_URI is required.");
  if(!process.env.JWT_SECRET)throw new Error("JWT_SECRET is required.");
  await mongoose.connect(process.env.MONGO_URI,{serverSelectionTimeoutMS:10000});
  await Promise.all([
    require("./models/Quotation").createIndexes(),
    require("./models/QuotationCounter").createIndexes()
  ]);
  await Promise.all([
    require("./models/CustomerWalletMutation").createIndexes(),
    require("./models/ClientActivityEvent").createIndexes(),
    require("./models/ClientActivityFeedSnapshot").createIndexes()
  ]);
  const walletLedgerBackfill=await require("./utils/customerWalletMutationLedger").backfillLegacyCustomerWalletMutations();
  if(walletLedgerBackfill.eventsArchived){
    console.log("Customer wallet audit ledger backfill:",JSON.stringify(walletLedgerBackfill));
  }
  // Wallet request IDs are a financial-integrity constraint. Create the
  // tenant-scoped unique index before the API accepts invoice wallet writes,
  // including deployments that disable Mongoose automatic index creation.
  await require("./models/Order2").collection.createIndex(
    {createdBy:1,"customerCreditHistory.requestId":1},
    {
      unique:true,
      name:"unique_customer_wallet_request_per_business",
      partialFilterExpression:{"customerCreditHistory.requestId":{$type:"string"}}
    }
  );
  await require("./models/Order2").collection.createIndex(
    {createdBy:1,"customerCreditHistory.operationId":1},
    {
      unique:true,
      name:"unique_customer_wallet_operation_per_business",
      partialFilterExpression:{"customerCreditHistory.operationId":{$type:"string"}}
    }
  );
  // A quotation can produce at most one invoice, even when two conversion
  // requests arrive concurrently or one request is retried after a timeout.
  await require("./models/Order2").collection.createIndex(
    {createdBy:1,sourceQuotationId:1},
    {
      unique:true,
      name:"unique_invoice_source_quotation_per_business",
      partialFilterExpression:{sourceQuotationId:{$type:"objectId"}}
    }
  );
  await require("./models/Client").collection.createIndex(
    {createdBy:1,"creditBalanceMutationHistory.operationId":1},
    {
      unique:true,
      name:"unique_customer_wallet_operation_per_business",
      partialFilterExpression:{"creditBalanceMutationHistory.operationId":{$type:"string"}}
    }
  );
  // Payment reference uniqueness is a financial-integrity constraint. Ensure
  // the unique index exists before the HTTP server can accept payment writes.
  await require("./models/PaymentReference").createIndexes();
  await require("./models/Product").collection.createIndex(
    {"pendingStockMutations.operationId":1},
    {name:"pending_stock_mutation_recovery"}
  );
  await require("./models/StockMovement").createIndexes();
  try{
    const stockRecovery=await require("./utils/stockMovement").reconcilePendingStockMovements();
    if(stockRecovery.pendingMovementsChecked){
      console.log("Stock movement startup reconciliation:",JSON.stringify(stockRecovery));
    }
  }catch(error){
    console.error("Stock movement startup reconciliation could not finish:",error);
  }
  console.log("MongoDB Connected");
  require("./utils/quotationReminderWorker").startQuotationReminderWorker();
  app.listen(PORT,()=>console.log("Server running on port "+PORT));
}
// Importing the app for tests or tooling must not open a database connection
// or terminate the importing process. Only start the HTTP server when run directly.
if (require.main === module) {
  start().catch(error => {
    console.error("Server startup failed:", error);
    process.exit(1);
  });
}

module.exports = app;
