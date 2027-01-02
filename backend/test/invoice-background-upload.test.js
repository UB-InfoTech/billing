const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const http=require("node:http");
const zlib=require("node:zlib");
const express=require("express");
const jwt=require("jsonwebtoken");
const invoiceConfigRoutes=require("../routes/invoiceConfigRoutes");
const InvoiceConfiguration=require("../models/InvoiceConfiguration");
const Quotation=require("../models/Quotation");
const {
  getInvoiceBackgroundImageDimensions,
  isInvoiceBackgroundImageWithinLimits,
  isInvoicePrintImageWithinLimits
}=require("../utils/invoiceBackground");

const backgroundDirectory=path.join(__dirname,"../public/uploads/invoice-designs");

function createPreviewForm(backgroundUrl,pageNumber,pngBytes,mimeType="image/png"){
  const form=new FormData();
  form.append("backgroundUrl",backgroundUrl);
  form.append("pageNumber",String(pageNumber));
  form.append("preview",new Blob([pngBytes],{type:mimeType}),"invoice-page."+(
    mimeType==="image/webp"?"webp":mimeType==="image/jpeg"?"jpg":"png"
  ));
  return form;
}


function pngCrc32(buffer){
  let crc=0xffffffff;
  for(const byte of buffer){
    crc^=byte;
    for(let bit=0;bit<8;bit+=1)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^0xffffffff)>>>0;
}

function pngChunk(type,data){
  const payload=Buffer.concat([Buffer.from(type),data]);
  const output=Buffer.alloc(payload.length+8);
  output.writeUInt32BE(data.length,0);
  payload.copy(output,4);
  output.writeUInt32BE(pngCrc32(payload),payload.length+4);
  return output;
}

function createPngFixture(width,height,fill=255){
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width,0);
  header.writeUInt32BE(height,4);
  header[8]=8;
  header[9]=2;
  const stride=width*3;
  const raw=Buffer.alloc(height*(stride+1),fill);
  for(let row=0;row<height;row+=1)raw[row*(stride+1)]=0;
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    pngChunk("IHDR",header),
    pngChunk("IDAT",zlib.deflateSync(raw)),
    pngChunk("IEND",Buffer.alloc(0))
  ]);
}


function createJpegFixture(width,height,marker=0xc0){
  const sofData=Buffer.from([
    8,(height>>8)&0xff,height&0xff,
    (width>>8)&0xff,width&0xff,
    3,1,0x11,0,2,0x11,0,3,0x11,0
  ]);
  const sof=Buffer.alloc(4+sofData.length);
  sof[0]=0xff;
  sof[1]=marker;
  sof.writeUInt16BE(sofData.length+2,2);
  sofData.copy(sof,4);
  const scan=Buffer.from([
    0xff,0xda,0x00,0x0c,3,1,0,2,0x11,3,0x11,0,0x3f,0,
    0x01,0x02,0x03
  ]);
  return Buffer.concat([
    Buffer.from([0xff,0xd8]),
    sof,
    scan,
    Buffer.from([0xff,0xd9])
  ]);
}

function createWebpVp8Fixture(width,height){
  const buffer=Buffer.alloc(30);
  buffer.write("RIFF",0,"ascii");
  buffer.writeUInt32LE(buffer.length-8,4);
  buffer.write("WEBP",8,"ascii");
  buffer.write("VP8 ",12,"ascii");
  buffer.writeUInt32LE(10,16);
  buffer[23]=0x9d;
  buffer[24]=0x01;
  buffer[25]=0x2a;
  buffer.writeUInt16LE(width,26);
  buffer.writeUInt16LE(height,28);
  return buffer;
}

test("invoice print raster dimensions are read safely for PNG and WebP and capped to the PDF renderer output",()=>{
  const portrait=createPngFixture(2480,3508);
  const landscape=createPngFixture(3508,2480);
  const webp=createWebpVp8Fixture(3508,2480);
  assert.deepEqual(getInvoiceBackgroundImageDimensions(portrait,"image/png"),{width:2480,height:3508});
  assert.deepEqual(getInvoiceBackgroundImageDimensions(landscape,"image/png"),{width:3508,height:2480});
  assert.deepEqual(getInvoiceBackgroundImageDimensions(webp,"image/webp"),{width:3508,height:2480});
  assert.equal(isInvoicePrintImageWithinLimits({width:3508,height:2480}),true);
  assert.equal(isInvoicePrintImageWithinLimits({width:3601,height:1000}),false);
  assert.equal(isInvoicePrintImageWithinLimits({width:2700,height:2701}),false);
  assert.equal(getInvoiceBackgroundImageDimensions(Buffer.from("not an image"),"image/png"),null);
  assert.equal(getInvoiceBackgroundImageDimensions(createPngFixture(0,100),"image/png"),null);
  const baselineJpeg=createJpegFixture(4960,7016);
  const progressiveJpeg=createJpegFixture(4960,7016,0xc2);
  assert.deepEqual(getInvoiceBackgroundImageDimensions(baselineJpeg,"image/jpeg"),{width:4960,height:7016});
  assert.deepEqual(getInvoiceBackgroundImageDimensions(progressiveJpeg,"image/jpeg"),{width:4960,height:7016});
  assert.equal(getInvoiceBackgroundImageDimensions(baselineJpeg.subarray(0,baselineJpeg.length-2),"image/jpeg"),null,
    "a JPEG without its terminal marker must not be accepted as complete");
  assert.equal(getInvoiceBackgroundImageDimensions(createJpegFixture(0,7016),"image/jpeg"),null,
    "zero-width JPEG frames must be rejected");
  assert.equal(isInvoiceBackgroundImageWithinLimits({width:4960,height:7016}),true,
    "an A4 reference at 600 DPI must remain importable");
  assert.equal(isInvoiceBackgroundImageWithinLimits({width:10001,height:1000}),false,
    "extremely long images must be rejected before the browser decodes them");
  assert.equal(isInvoiceBackgroundImageWithinLimits({width:8000,height:7000}),false,
    "images above 50 megapixels must be rejected before browser decoding");
  assert.equal(getInvoiceBackgroundImageDimensions(portrait.subarray(0,33),"image/png"),null,
    "an incomplete PNG with a valid IHDR must not be accepted as a printable image");
  const corruptedPng=Buffer.from(portrait);
  corruptedPng[29]^=1;
  assert.equal(getInvoiceBackgroundImageDimensions(corruptedPng,"image/png"),null,
    "PNG chunk CRCs must be validated before trusting the image header");
  const corruptedWebp=Buffer.from(webp);
  corruptedWebp.writeUInt32LE(corruptedWebp.length-7,4);
  assert.equal(getInvoiceBackgroundImageDimensions(corruptedWebp,"image/webp"),null,
    "WebP RIFF length must match its uploaded byte length");
});


test("original invoice image uploads validate dimensions before keeping the reference file",{
  timeout:30000
},async t=>{
  const previousSecret=process.env.JWT_SECRET;
  const secret=previousSecret||"invoice-background-image-upload-test-secret";
  const ownerId=crypto.randomBytes(12).toString("hex");
  const uploadedPaths=[];
  process.env.JWT_SECRET=secret;

  const app=express();
  app.use("/api/invoice-config",invoiceConfigRoutes);
  const server=http.createServer(app);
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  const address=server.address();
  const token=jwt.sign({user:{id:ownerId}},secret,{expiresIn:"5m"});
  const request=async bytes=>{
    const form=new FormData();
    form.append("background",new Blob([bytes],{type:"image/jpeg"}),"invoice-reference.jpg");
    const response=await fetch("http://127.0.0.1:"+address.port+"/api/invoice-config/background",{
      method:"POST",
      headers:{"x-auth-token":token},
      body:form
    });
    const data=await response.json();
    if(data.url)uploadedPaths.push(path.join(backgroundDirectory,path.basename(data.url)));
    return {response,data};
  };

  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await Promise.all(uploadedPaths.map(file=>fs.promises.unlink(file).catch(()=>{})));
    if(previousSecret===undefined)delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET=previousSecret;
  });

  const accepted=await request(createJpegFixture(4960,7016));
  assert.equal(accepted.response.status,201,
    "a standard A4 reference at 600 DPI must remain usable");
  assert.equal(accepted.data.type,"image");
  assert.ok(fs.existsSync(uploadedPaths[0]),
    "a validated original reference should remain available to the builder");

  const oversized=await request(createJpegFixture(10001,1000));
  assert.equal(oversized.response.status,400,
    "an image with an excessive long edge must be rejected before browser decoding");
  assert.match(oversized.data.message,/too large to process safely/i);

  const incomplete=await request(createJpegFixture(1600,1200).subarray(0,24));
  assert.equal(incomplete.response.status,400,
    "a truncated JPEG that only contains an image header must not be stored");
  assert.match(incomplete.data.message,/incomplete or has invalid dimensions/i);

  const ownerFiles=(await fs.promises.readdir(backgroundDirectory))
    .filter(name=>name.startsWith(ownerId+"-"));
  assert.deepEqual(ownerFiles,[
    path.basename(uploadedPaths[0])
  ],"rejected images must be deleted, while the accepted reference remains intact");
});

test("PDF print-page upload accepts only an authenticated owner's original PDF and writes an atomic page sidecar",{
  timeout:60000
},async t=>{
  const previousSecret=process.env.JWT_SECRET;
  const secret=previousSecret||"invoice-print-sidecar-test-secret";
  process.env.JWT_SECRET=secret;
  const ownerId=crypto.randomBytes(12).toString("hex");
  const otherOwnerId=crypto.randomBytes(12).toString("hex");
  const fileToken=crypto.randomBytes(12).toString("hex");
  const sourceName=ownerId+"-"+fileToken+".pdf";
  const sourcePath=path.join(backgroundDirectory,sourceName);
  const previewName=ownerId+"-"+fileToken+"-p2-print.png";
  const previewPath=path.join(backgroundDirectory,previewName);
  const pngSignature=createPngFixture(1,1);
  await fs.promises.mkdir(backgroundDirectory,{recursive:true});
  await fs.promises.writeFile(sourcePath,Buffer.from("%PDF-1.4\nfixture\n"));

  const app=express();
  app.use("/api/invoice-config",invoiceConfigRoutes);
  const server=http.createServer(app);
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  const address=server.address();
  const token=jwt.sign({user:{id:ownerId}},secret,{expiresIn:"5m"});
  const request=async(backgroundUrl,pageNumber,bytes=pngSignature,options={})=>{
    const headers={};
    if(options.token!==null)headers["x-auth-token"]=options.token===undefined?token:options.token;
    const response=await fetch("http://127.0.0.1:"+address.port+"/api/invoice-config/background-preview",{
      method:"POST",
      headers,
      body:createPreviewForm(backgroundUrl,pageNumber,bytes,options.mimeType||"image/png")
    });
    return {response,data:await response.json()};
  };

  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    await fs.promises.unlink(sourcePath).catch(()=>{});
    await fs.promises.unlink(previewPath).catch(()=>{});
    if(previousSecret===undefined)delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET=previousSecret;
  });

  const backgroundUrl="/uploads/invoice-designs/"+sourceName;
  const unauthenticated=await request(backgroundUrl,2,pngSignature,{token:null});
  assert.equal(unauthenticated.response.status,401,
    "the print sidecar endpoint must require authentication");

  const invalidSignature=await request(backgroundUrl,2,Buffer.from("not a PNG"));
  assert.equal(invalidSignature.response.status,400,
    "a PNG content-type must not bypass the file-signature check");

  const spoofedMime=await request(backgroundUrl,2,pngSignature,{mimeType:"image/jpeg"});
  assert.equal(spoofedMime.response.status,400,
    "unsupported image MIME types must be rejected before writing a sidecar");

  const oversized=await request(
    backgroundUrl,2,Buffer.alloc(10*1024*1024+1)
  );
  assert.equal(oversized.response.status,413,
    "print sidecars larger than the 10 MB limit must be rejected cleanly");

  const oversizedDimensions=await request(backgroundUrl,2,createPngFixture(3601,1));
  assert.equal(oversizedDimensions.response.status,400,
    "image dimensions beyond the 300-DPI print renderer limit must be rejected");

  const accepted=await request(backgroundUrl,2);
  assert.equal(accepted.response.status,201);
  assert.deepEqual(accepted.data,{
    url:"/uploads/invoice-designs/"+previewName,
    type:"png",
    pageNumber:2
  });
  assert.deepEqual(await fs.promises.readFile(previewPath),pngSignature,
    "the page-specific sidecar must be written to the public invoice-design folder");

  const replacement=createPngFixture(2,1,180);
  const replaced=await request(backgroundUrl,2,replacement);
  assert.equal(replaced.response.status,201,"replacing a selected page must be supported");
  assert.deepEqual(await fs.promises.readFile(previewPath),replacement,
    "a new image for the same PDF page should atomically replace its earlier sidecar");

  const foreign=await request(
    "/uploads/invoice-designs/"+otherOwnerId+"-"+fileToken+".pdf",
    2
  );
  assert.equal(foreign.response.status,400,
    "a user must not attach a print image to a PDF owned by another account");

  const invalidPage=await request(backgroundUrl,0);
  assert.equal(invalidPage.response.status,400,
    "page numbers must be positive integers");
  const fractionalPage=await request(backgroundUrl,2.5);
  assert.equal(fractionalPage.response.status,400,
    "page numbers must be integers");
  const excessivePage=await request(backgroundUrl,10000);
  assert.equal(excessivePage.response.status,400,
    "page numbers must stay within the supported range");

  const missingPdf=await request(
    "/uploads/invoice-designs/"+ownerId+"-"+crypto.randomBytes(12).toString("hex")+".pdf",
    2
  );
  assert.equal(missingPdf.response.status,404,
    "a sidecar cannot be created without the original uploaded PDF");
});


test("discarding a failed PDF import removes only its own unused source and page sidecars",{
  timeout:30000
},async t=>{
  const previousSecret=process.env.JWT_SECRET;
  const secret=previousSecret||"invoice-background-discard-test-secret";
  const originalFindOne=InvoiceConfiguration.findOne;
  const originalQuotationFind=Quotation.find;
  process.env.JWT_SECRET=secret;
  const ownerId=crypto.randomBytes(12).toString("hex");
  const otherOwnerId=crypto.randomBytes(12).toString("hex");
  const fileToken=crypto.randomBytes(12).toString("hex");
  const sourceName=ownerId+"-"+fileToken+".pdf";
  const sourcePath=path.join(backgroundDirectory,sourceName);
  const sidecarNames=[
    ownerId+"-"+fileToken+"-p1-print.png",
    ownerId+"-"+fileToken+"-p2-print.webp"
  ];
  const quotationOnlyToken=crypto.randomBytes(12).toString("hex");
  const quotationOnlySourceName=ownerId+"-"+quotationOnlyToken+".pdf";
  const quotationOnlySidecar=ownerId+"-"+quotationOnlyToken+"-p1-print.png";
  let quotationDesignRecords=[];
  const otherSidecar=ownerId+"-"+crypto.randomBytes(12).toString("hex")+"-p1-print.png";
  const foreignSidecar=otherOwnerId+"-"+fileToken+"-p1-print.png";
  const allPaths=[
    sourcePath,
    ...sidecarNames.map(name=>path.join(backgroundDirectory,name)),
    path.join(backgroundDirectory,otherSidecar),
    path.join(backgroundDirectory,foreignSidecar),
    path.join(backgroundDirectory,quotationOnlySourceName),
    path.join(backgroundDirectory,quotationOnlySidecar)
  ];
  await fs.promises.mkdir(backgroundDirectory,{recursive:true});
  await fs.promises.writeFile(sourcePath,Buffer.from("%PDF-1.4\\nfixture\\n"));
  for(const pathName of allPaths.slice(1))await fs.promises.writeFile(pathName,Buffer.from("fixture"));

  const app=express();
  app.use(express.json());
  app.use("/api/invoice-config",invoiceConfigRoutes);
  const server=http.createServer(app);
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  const address=server.address();
  const token=jwt.sign({user:{id:ownerId}},secret,{expiresIn:"5m"});
  const request=async(backgroundUrl,authToken=token)=>{
    const response=await fetch("http://127.0.0.1:"+address.port+"/api/invoice-config/background-discard",{
      method:"POST",
      headers:{"content-type":"application/json","x-auth-token":authToken},
      body:JSON.stringify({backgroundUrl})
    });
    return {response,data:await response.json()};
  };

  t.after(async()=>{
    InvoiceConfiguration.findOne=originalFindOne;
    Quotation.find=originalQuotationFind;
    await new Promise(resolve=>server.close(resolve));
    await Promise.all(allPaths.map(file=>fs.promises.unlink(file).catch(()=>{})));
    if(previousSecret===undefined)delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET=previousSecret;
  });

  Quotation.find=()=>({select:()=>({lean:async()=>quotationDesignRecords})});
  quotationDesignRecords=[];
  InvoiceConfiguration.findOne=()=>({
    select:()=>({lean:async()=>({design:{templates:[{
      background:{url:"/uploads/invoice-designs/"+sourceName,printImageUrl:""}
    }]}})})
  });
  const referenced=await request("/uploads/invoice-designs/"+sourceName);
  assert.equal(referenced.response.status,409,
    "an import that has become part of a saved design must not be discarded");
  assert.equal(fs.existsSync(sourcePath),true);
  assert.equal(fs.existsSync(path.join(backgroundDirectory,sidecarNames[0])),true);

  InvoiceConfiguration.findOne=()=>({
    select:()=>({lean:async()=>({design:{templates:[{
      background:{url:"/uploads/invoice-designs/"+sourceName,
        printImageUrl:"/uploads/invoice-designs/"+sidecarNames[1]}
    }]}})})
  });
  const referencedSidecar=await request("/uploads/invoice-designs/"+sidecarNames[1]);
  assert.equal(referencedSidecar.response.status,409,
    "a page image used by a saved design must not be discarded");
  const staleSidecar=await request("/uploads/invoice-designs/"+sidecarNames[0]);
  assert.equal(staleSidecar.response.status,200,
    "a page image no longer used by any saved design can be cleaned up separately");
  assert.deepEqual(staleSidecar.data,{deleted:true,deletedPrintPages:0});
  assert.equal(fs.existsSync(path.join(backgroundDirectory,sidecarNames[0])),false);
  assert.equal(fs.existsSync(sourcePath),true,
    "removing one old page image must not remove the original PDF");

  InvoiceConfiguration.findOne=()=>({
    select:()=>({lean:async()=>({design:{templates:[]}})})
  });
  const discarded=await request("/uploads/invoice-designs/"+sourceName);
  assert.equal(discarded.response.status,200);
  assert.deepEqual(discarded.data,{deleted:true,deletedPrintPages:1},
    "discarding the unused PDF should also remove its remaining page images");
  quotationDesignRecords=[{
    documentDesign:{enabled:true,templates:[{
      background:{
        url:"/uploads/invoice-designs/"+quotationOnlySourceName,
        printImageUrl:"/uploads/invoice-designs/"+quotationOnlySidecar
      }
    }]}
  }];
  const protectedQuotationSource=await request("/uploads/invoice-designs/"+quotationOnlySourceName);
  assert.equal(protectedQuotationSource.response.status,409,
    "the original PDF reference used by a saved quotation must be retained");
  assert.equal(fs.existsSync(path.join(backgroundDirectory,quotationOnlySourceName)),true);
  const protectedQuotationSidecar=await request("/uploads/invoice-designs/"+quotationOnlySidecar);
  assert.equal(protectedQuotationSidecar.response.status,409,
    "the print-ready page image used by a saved quotation must be retained");
  assert.equal(fs.existsSync(path.join(backgroundDirectory,quotationOnlySidecar)),true);

  quotationDesignRecords=[];
  const wrongOwner=await request(
    "/uploads/invoice-designs/"+otherOwnerId+"-"+fileToken+".pdf"
  );
  assert.equal(wrongOwner.response.status,400,
    "an owner cannot use this endpoint to delete another business's upload");

  assert.equal(fs.existsSync(sourcePath),false,"the failed PDF source should be removed");
  assert.equal(fs.existsSync(path.join(backgroundDirectory,sidecarNames[0])),false);
  assert.equal(fs.existsSync(path.join(backgroundDirectory,sidecarNames[1])),false);
  assert.equal(fs.existsSync(path.join(backgroundDirectory,otherSidecar)),true,
    "other PDF references belonging to this business must remain untouched");
  assert.equal(fs.existsSync(path.join(backgroundDirectory,foreignSidecar)),true,
    "another business's PDF sidecars must remain untouched");
});
