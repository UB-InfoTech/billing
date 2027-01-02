const express=require("express");
const mongoose=require("mongoose");
const multer=require("multer");
const fs=require("fs");
const path=require("path");
const crypto=require("crypto");
const InvoiceConfiguration=require("../models/InvoiceConfiguration");
const Quotation = require("../models/Quotation");
const Order=require("../models/Order2");
const Profile=require("../models/Profile");
const Client=require("../models/Client");
const {buildInvoicePrintPreview}=require("../utils/invoicePrintPreview");
const auth=require("../middleware/auth");
const {getSafeUploadExtension}=require("../utils/uploadFileTypes");
const {
  hasInvoiceBackgroundSignature,
  getInvoiceBackgroundImageDimensions,
  isInvoiceBackgroundImageWithinLimits,
  isInvoicePrintImageWithinLimits
}=require("../utils/invoiceBackground");
const {createDefaultInvoiceDesign,sanitizeInvoiceDesign}=require("../utils/invoiceDesign");

const router=express.Router();
const owner=req=>String(req.user.id);
const clean=(value,max)=>String(value??"").trim().slice(0,max);
const backgroundDirectory=path.join(__dirname,"../public/uploads/invoice-designs");
fs.mkdirSync(backgroundDirectory,{recursive:true});

const backgroundUpload=multer({
  storage:multer.diskStorage({
    destination:(_,__,callback)=>callback(null,backgroundDirectory),
    filename:(req,file,callback)=>{
      const accountId=owner(req);
      const extension=getSafeUploadExtension(file.mimetype);
      if(!/^[a-f0-9]{24}$/i.test(accountId)||!extension||!["application/pdf","image/jpeg","image/png","image/webp"].includes(String(file.mimetype||"").toLowerCase())){
        return callback(new Error("Choose a PDF, JPG, PNG or WebP invoice design."));
      }
      callback(null,accountId+"-"+crypto.randomBytes(12).toString("hex")+extension);
    }
  }),
  limits:{files:1,fileSize:12*1024*1024},
  fileFilter:(_,file,callback)=>{
    if(!["application/pdf","image/jpeg","image/png","image/webp"].includes(String(file.mimetype||"").toLowerCase())){
      return callback(new Error("Choose a PDF, JPG, PNG or WebP invoice design."));
    }
    return callback(null,true);
  }
});


const backgroundPreviewUpload=multer({
  storage:multer.memoryStorage(),
  limits:{files:1,fileSize:10*1024*1024},
  fileFilter:(_,file,callback)=>{
    if(!["image/webp","image/png"].includes(String(file.mimetype||"").toLowerCase())){
      return callback(new Error("The print-ready PDF page must be a WebP or PNG image."));
    }
    return callback(null,true);
  }
});

const receiveBackgroundPreview=(req,res,next)=>{
  backgroundPreviewUpload.single("preview")(req,res,error=>{
    if(!error)return next();
    const status=error.code==="LIMIT_FILE_SIZE"?413:400;
    return res.status(status).json({
      message:error.code==="LIMIT_FILE_SIZE"
        ?"The print-ready invoice page must be 10 MB or smaller."
        :error.message||"Unable to upload the print-ready invoice page."
    });
  });
};

const receiveBackground=(req,res,next)=>{
  backgroundUpload.single("background")(req,res,async error=>{
    if(error){
      if(req.file?.path)await fs.promises.unlink(req.file.path).catch(()=>{});
      const status=error.code==="LIMIT_FILE_SIZE"?413:400;
      const message=error.code==="LIMIT_FILE_SIZE"
        ?"Invoice design files must be 12 MB or smaller."
        :error.message||"Unable to upload the invoice design.";
      return res.status(status).json({message});
    }
    if(!req.file)return res.status(400).json({message:"Choose a PDF or image first."});
    let valid=false;
    let validationMessage="This file does not match a supported PDF or image format.";
    try{
      const buffer=await fs.promises.readFile(req.file.path);
      valid=hasInvoiceBackgroundSignature(buffer,req.file.mimetype);
      if(valid&&String(req.file.mimetype||"").toLowerCase().startsWith("image/")){
        const dimensions=getInvoiceBackgroundImageDimensions(buffer,req.file.mimetype);
        if(!dimensions){
          valid=false;
          validationMessage="This image is incomplete or has invalid dimensions. Choose a different file.";
        }else if(!isInvoiceBackgroundImageWithinLimits(dimensions)){
          valid=false;
          validationMessage="This image is too large to process safely. Use an image up to 10,000 pixels on its long edge and 50 megapixels.";
        }
      }
    }catch(readError){
      console.warn("Unable to verify invoice background:",readError.message);
    }
    if(!valid){
      await fs.promises.unlink(req.file.path).catch(()=>{});
      return res.status(400).json({message:validationMessage});
    }
    return next();
  });
};

const DEFAULT_COLUMNS=[
  ["sr","Sr",5],["description","Desc.",17],["designNumber","Design No.",13],["hsnCode","HSN",9],
  ["quantity","Qty",8],["qtyUnit","Unit",5],["cut","Cut",7],["MTR","MTR",7],
  ["unitPrice","Rate",8],["amount","Amount",8],["discount","Disc.",7],["taxable","Taxable",12]
];

const defaults=()=>({
  pageSize:"A4",
  accentColor:"#111827",
  invoiceTitle:"TAX INVOICE",
  header:{showHeaderTitle:true,showCompanyName:true,showGST:true,showPhones:true,showAddress:true},
  receiver:{showName:true,showAddress:true,showMobile:true,showState:true,showGSTIN:true},
  invoiceDetails:{showChallan:true,showInvoiceNo:true,showInvoiceDate:true,showDueDate:true,showPaymentTerms:true,showEwayBill:true},
  itemColumns:DEFAULT_COLUMNS.map(([key,label,width],order)=>({key,label,width,visible:true,order})),
  design:createDefaultInvoiceDesign(),
  summary:{showDiscount:true,showTax:true,showRoundOff:true,showBankDetails:true,showTerms:true,showWebCredit:true}
});

const sanitize=(input={},ownerId)=>{
  const base=defaults();
  const itemMap=new Map(base.itemColumns.map(item=>[item.key,item]));
  const incoming=Array.isArray(input.itemColumns)?input.itemColumns:[];
  incoming.slice(0,30).forEach((item,index)=>{
    const key=clean(item?.key,50);
    const original=itemMap.get(key);
    if(!original)return;
    itemMap.set(key,{
      ...original,
      label:clean(item?.label||original.label,80)||original.label,
      visible:item?.visible!==false,
      width:Math.min(30,Math.max(3,Number(item?.width)||original.width)),
      order:Number.isFinite(Number(item?.order))?Math.max(0,Number(item.order)):index
    });
  });
  return {
    pageSize:["A4","A5","Letter"].includes(input?.pageSize)?input.pageSize:base.pageSize,
    accentColor:/^#[0-9A-F]{6}$/i.test(String(input?.accentColor||""))?String(input.accentColor):base.accentColor,
    invoiceTitle:clean(input?.invoiceTitle||base.invoiceTitle,80)||base.invoiceTitle,
    header:{...base.header,...(input?.header||{})},
    receiver:{...base.receiver,...(input?.receiver||{})},
    invoiceDetails:{...base.invoiceDetails,...(input?.invoiceDetails||{})},
    itemColumns:[...itemMap.values()].sort((a,b)=>(a.order||0)-(b.order||0)).map((item,index)=>({...item,order:index})),
    design:sanitizeInvoiceDesign(input?.design,ownerId),
    summary:{...base.summary,...(input?.summary||{})}
  };
};

router.post("/background",auth,receiveBackground,async(req,res)=>{
  const extension=getSafeUploadExtension(req.file.mimetype);
  const type=extension===".pdf"?"pdf":"image";
  return res.status(201).json({
    url:"/uploads/invoice-designs/"+req.file.filename,
    type,
    name:clean(req.file.originalname,120)||"Imported invoice design"
  });
});



router.post("/background-discard",auth,async(req,res)=>{
  const accountId=owner(req);
  const backgroundUrl=String(req.body?.backgroundUrl||"");
  const sourceMatch=backgroundUrl.match(/^\/uploads\/invoice-designs\/([a-f0-9]{24})-([a-f0-9]{24})\.(pdf|jpe?g|png|webp)$/i);
  const pageMatch=backgroundUrl.match(/^\/uploads\/invoice-designs\/([a-f0-9]{24})-([a-f0-9]{24})-p([1-9][0-9]{0,3})-print\.(png|webp)$/i);
  const match=sourceMatch||pageMatch;
  if(!/^[a-f0-9]{24}$/i.test(accountId)||!match||match[1].toLowerCase()!==accountId.toLowerCase()){
    return res.status(400).json({message:"Choose an uploaded reference from this business first."});
  }
  const token=match[2].toLowerCase();
  const sourcePrefix="/uploads/invoice-designs/"+accountId+"-"+token;
  const requestedPath=backgroundUrl;
  try{
    const saved=await InvoiceConfiguration.findOne({
      createdBy:new mongoose.Types.ObjectId(accountId)
    }).select("design").lean();
    const templates=Array.isArray(saved?.design?.templates)?saved.design.templates:[];
    const references=templates.flatMap(template=>[
      template?.background?.url,
      template?.background?.printImageUrl
    ]).map(value=>{
      try{return new URL(String(value||""),"http://invoice-local").pathname;}
      catch{return "";}
    }).filter(Boolean);

    if(pageMatch){
      if(references.includes(requestedPath)){
        return res.status(409).json({message:"This PDF page image is still used by a saved invoice design and cannot be removed yet."});
      }
      const pageNumber=Number(pageMatch[3]);
      const extension=pageMatch[4].toLowerCase();
      const filename=accountId+"-"+token+"-p"+pageNumber+"-print."+extension;
      const filePath=path.join(backgroundDirectory,filename);
      let deleted=false;
      try{
        const quotationAssetCandidates = Object.values(req.body || {})
          .filter(value => typeof value === "string" && value.trim() && /[\\/.]/.test(value))
          .map(value => require("path").basename(value.trim()).toLowerCase())
          .filter(Boolean);
        const quotationDesignReferences = quotationAssetCandidates.length
          ? await Quotation.find({ createdBy: req.user?.id || req.user?._id, documentDesign: { $ne: null } })
              .select("documentDesign").lean()
          : [];
        const hasSavedQuotationAsset = (value) => {
          if (typeof value === "string") return quotationAssetCandidates.some(name => value.toLowerCase().includes(name));
          if (Array.isArray(value)) return value.some(hasSavedQuotationAsset);
          if (value && typeof value === "object") return Object.values(value).some(hasSavedQuotationAsset);
          return false;
        };
        if (quotationDesignReferences.some(record => hasSavedQuotationAsset(record.documentDesign))) {
          return res.json({ success: true, retained: true });
        }
        await fs.promises.unlink(filePath);
        deleted=true;
      }catch(error){
        if(error.code!=="ENOENT")throw error;
      }
      return res.json({deleted,deletedPrintPages:0});
    }

    if(references.some(reference=>reference===requestedPath||reference.startsWith(sourcePrefix+"-p"))){
      return res.status(409).json({message:"This reference is still used by a saved invoice design and cannot be removed yet."});
    }

    const filename=accountId+"-"+token+"."+sourceMatch[3].toLowerCase();
    const sourcePath=path.join(backgroundDirectory,filename);
    let deleted=false;
    try{
      await fs.promises.unlink(sourcePath);
      deleted=true;
    }catch(error){
      if(error.code!=="ENOENT")throw error;
    }

    let deletedPrintPages=0;
    if(sourceMatch[3].toLowerCase()==="pdf"){
      const pagePattern=new RegExp("^"+accountId+"-"+token+"-p[1-9][0-9]{0,3}-print\\.(?:png|webp)$","i");
      const files=await fs.promises.readdir(backgroundDirectory);
      const sidecars=files.filter(name=>pagePattern.test(name));
      for(const sidecar of sidecars){
        await fs.promises.unlink(path.join(backgroundDirectory,sidecar)).catch(error=>{
          if(error.code!=="ENOENT")throw error;
        });
        deletedPrintPages+=1;
      }
    }
    return res.json({deleted,deletedPrintPages});
  }catch(error){
    console.error("Unable to discard unused invoice reference:",error.message);
    return res.status(500).json({message:"Unable to remove this unused invoice reference."});
  }
});


router.post("/background-preview",auth,receiveBackgroundPreview,async(req,res)=>{
  const accountId=owner(req);
  const backgroundUrl=String(req.body?.backgroundUrl||"");
  const match=backgroundUrl.match(/^\/uploads\/invoice-designs\/([a-f0-9]{24})-([a-f0-9]{24})\.pdf$/i);
  if(!/^[a-f0-9]{24}$/i.test(accountId)||!match||match[1].toLowerCase()!==accountId.toLowerCase()){
    return res.status(400).json({message:"Choose a saved PDF reference from this business first."});
  }
  if(!req.file||!Buffer.isBuffer(req.file.buffer)){
    return res.status(400).json({message:"A print-ready page image is required."});
  }
  const mimeType=String(req.file.mimetype||"").toLowerCase();
  if(!hasInvoiceBackgroundSignature(req.file.buffer,mimeType)){
    return res.status(400).json({message:"The print-ready page is not a valid WebP or PNG image."});
  }
  const imageDimensions=getInvoiceBackgroundImageDimensions(req.file.buffer,mimeType);
  if(!imageDimensions){
    return res.status(400).json({message:"The print-ready page is incomplete or has invalid image dimensions."});
  }
  if(!isInvoicePrintImageWithinLimits(imageDimensions)){
    return res.status(400).json({message:"The print-ready page must fit within 3600 pixels on its long edge and 2600 pixels on its short edge."});
  }
  const pageNumber=Number(req.body?.pageNumber);
  if(!Number.isInteger(pageNumber)||pageNumber<1||pageNumber>9999){
    return res.status(400).json({message:"Choose a valid PDF page number."});
  }
  const sourceName=accountId+"-"+match[2]+".pdf";
  const sourcePath=path.join(backgroundDirectory,sourceName);
  try{
    const sourceStat=await fs.promises.stat(sourcePath);
    if(!sourceStat.isFile()||sourceStat.size<5||sourceStat.size>12*1024*1024){
      return res.status(404).json({message:"The saved PDF reference could not be found."});
    }
  }catch{
    return res.status(404).json({message:"The saved PDF reference could not be found."});
  }
  const extension=mimeType==="image/webp"?".webp":".png";
  const previewName=accountId+"-"+match[2]+"-p"+pageNumber+"-print"+extension;
  const destination=path.join(backgroundDirectory,previewName);
  const temporary=destination+"."+crypto.randomBytes(6).toString("hex")+".tmp";
  try{
    await fs.promises.writeFile(temporary,req.file.buffer,{flag:"wx",mode:0o644});
    await fs.promises.rename(temporary,destination);
    return res.status(201).json({
      url:"/uploads/invoice-designs/"+previewName,
      type:extension.slice(1),
      pageNumber
    });
  }catch(error){
    await fs.promises.unlink(temporary).catch(()=>{});
    console.error("Unable to save invoice print reference:",error.message);
    return res.status(500).json({message:"Unable to save the print-ready PDF page."});
  }
});

router.get("/preview-records",auth,async(req,res)=>{
  try{
    const orders=await Order.find({createdBy:owner(req)})
      .select("_id orderNumber companyName orderDate roundOffFinalRevenue totalAmount finalRevenue")
      .sort({orderDate:-1})
      .limit(40)
      .lean();
    return res.json({records:orders.map(order=>({
      id:String(order._id),
      orderNumber:String(order.orderNumber||"Invoice"),
      companyName:String(order.companyName||"Customer"),
      orderDate:order.orderDate?new Date(order.orderDate).toLocaleDateString("en-IN"):"",
      total:"₹ "+Number(order.roundOffFinalRevenue||order.totalAmount||order.finalRevenue||0).toFixed(2)
    }))});
  }catch(error){return res.status(500).json({message:"Unable to load invoice preview records."});}
});

router.get("/preview/:orderId",auth,async(req,res)=>{
  try{
    if(!mongoose.isValidObjectId(req.params.orderId)){
      return res.status(400).json({message:"Choose a valid invoice to preview."});
    }
    const order=await Order.findOne({_id:req.params.orderId,createdBy:owner(req)}).lean();
    if(!order)return res.status(404).json({message:"This invoice was not found in your business."});
    const [profile,client,invoiceConfig]=await Promise.all([
      Profile.findOne({createdBy:owner(req)}).lean(),
      order.clientId?Client.findOne({_id:order.clientId,createdBy:owner(req)}).lean():null,
      InvoiceConfiguration.findOne({createdBy:owner(req)}).lean()
    ]);
    const preview=buildInvoicePrintPreview({
      order,
      profile:profile||{},
      client,
      invoiceConfig:invoiceConfig||{},
      ownerId:owner(req)
    });
    return res.json({preview});
  }catch(error){
    return res.status(500).json({message:"Unable to prepare this invoice preview."});
  }
});

router.get("/",auth,async(req,res)=>{
  try{
    const saved=await InvoiceConfiguration.findOne({createdBy:owner(req)}).lean();
    return res.json(saved?sanitize(saved,owner(req)):sanitize({},owner(req)));
  }catch(error){return res.status(500).json({message:error.message});}
});

router.put("/",auth,async(req,res)=>{
  try{
    const config=sanitize(req.body||{},owner(req));
    const saved=await InvoiceConfiguration.findOneAndUpdate(
      {createdBy:new mongoose.Types.ObjectId(owner(req))},
      {$set:config},
      {new:true,upsert:true,runValidators:true,setDefaultsOnInsert:true}
    ).lean();
    return res.json(sanitize(saved,owner(req)));
  }catch(error){return res.status(400).json({message:error.message});}
});

router.post("/reset",auth,async(req,res)=>{
  try{
    const saved=await InvoiceConfiguration.findOneAndUpdate(
      {createdBy:new mongoose.Types.ObjectId(owner(req))},
      {$set:defaults()},
      {new:true,upsert:true,runValidators:true,setDefaultsOnInsert:true}
    ).lean();
    return res.json(sanitize(saved,owner(req)));
  }catch(error){return res.status(400).json({message:error.message});}
});

module.exports=router;
