const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const http=require("node:http");
const express=require("express");
const jwt=require("jsonwebtoken");
const invoiceConfigRoutes=require("../routes/invoiceConfigRoutes");

const backgroundDirectory=path.join(__dirname,"../public/uploads/invoice-designs");

function createPreviewForm(backgroundUrl,pageNumber,pngBytes){
  const form=new FormData();
  form.append("backgroundUrl",backgroundUrl);
  form.append("pageNumber",String(pageNumber));
  form.append("preview",new Blob([pngBytes],{type:"image/png"}),"invoice-page.png");
  return form;
}

test("PDF print-page upload accepts only an authenticated owner's original PDF and writes an atomic page sidecar",{
  timeout:30000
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
  const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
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
  const request=async(backgroundUrl,pageNumber,bytes=pngSignature)=>{
    const response=await fetch("http://127.0.0.1:"+address.port+"/api/invoice-config/background-preview",{
      method:"POST",
      headers:{"x-auth-token":token},
      body:createPreviewForm(backgroundUrl,pageNumber,bytes)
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
  const accepted=await request(backgroundUrl,2);
  assert.equal(accepted.response.status,201);
  assert.deepEqual(accepted.data,{
    url:"/uploads/invoice-designs/"+previewName,
    type:"png",
    pageNumber:2
  });
  assert.deepEqual(await fs.promises.readFile(previewPath),pngSignature,
    "the page-specific sidecar must be written to the public invoice-design folder");

  const replacement=Buffer.concat([pngSignature,Buffer.from("replacement-preview")]);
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

  const missingPdf=await request(
    "/uploads/invoice-designs/"+ownerId+"-"+crypto.randomBytes(12).toString("hex")+".pdf",
    2
  );
  assert.equal(missingPdf.response.status,404,
    "a sidecar cannot be created without the original uploaded PDF");
});
