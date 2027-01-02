const test=require("node:test");
const assert=require("node:assert/strict");
const http=require("node:http");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawn,execFileSync}=require("node:child_process");
const zlib=require("node:zlib");
const ejs=require("ejs");
const {chromium}=require("playwright");

async function launchPrintBrowser(){
  const options={headless:true};
  if(process.env.INVOICE_PRINT_BROWSER_CHANNEL){
    options.channel=process.env.INVOICE_PRINT_BROWSER_CHANNEL;
  }
  return chromium.launch(options);
}

const {buildInvoiceDesignPages}=require("../utils/invoiceDesignPagination");
const {sanitizeQuotationDesign}=require("../utils/quotationDesign");

const templatePath=path.join(__dirname,"../public/invoiceTable.ejs");
const baseConfig={
  pageSize:"A4",accentColor:"#172335",invoiceTitle:"TAX INVOICE",
  header:{showHeaderTitle:true,showCompanyName:true,showGST:true,showPhones:true,showAddress:true},
  receiver:{showName:true,showAddress:true,showMobile:true,showState:true,showGSTIN:true},
  invoiceDetails:{showChallan:true,showInvoiceNo:true,showInvoiceDate:true,showDueDate:true,showPaymentTerms:true,showEwayBill:true},
  itemColumns:[
    {key:"sr",label:"#",visible:true,order:0,width:5},
    {key:"description",label:"Description",visible:true,order:1,width:35},
    {key:"quantity",label:"Qty",visible:true,order:2,width:10},
    {key:"unitPrice",label:"Rate",visible:true,order:3,width:15},
    {key:"amount",label:"Amount",visible:true,order:4,width:15}
  ],
  summary:{showDiscount:true,showTax:true,showRoundOff:true,showBankDetails:true,showTerms:true,showWebCredit:true}
};
const locals={
  publicUploadBaseUrl:"",
  profileLogoUrl:"data:image/svg+xml;base64,"+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="256" viewBox="0 0 512 256"><rect width="512" height="256" fill="#214a70"/><circle cx="128" cy="128" r="70" fill="#ffffff"/><text x="230" y="150" font-size="90" fill="#ffffff">B</text></svg>').toString("base64"),
  profileHeaderTitle:"TAX INVOICE",profileCompanyName:"Sample Business",profileCompanyAddress:"Surat, Gujarat",
  profileEmailAddress:"office@example.com",profileWebsite:"example.com",profilePhoneNumber1:"9876543210",profilePhoneNumber2:"",
  profileGstNumber:"24ABCDE1234F1Z5",profilePanNumber:"ABCDE1234F",profileBankName:"Sample Bank",profileAccountNo:"1234567890",
  profileBranchName:"Surat",profileIfsc:"BANK0001234",clientChallanNumber:"CH-01",clientCompanyName:"Sample Customer",
  clientAddress:"Customer address",clientPhoneNumber:"9876543211",clientGstNumber:"24XYZDE1234F1Z5",clientState:"Gujarat",
  orderNumber:"INV-PRINT-001",createdAt:"14/12/2026",dueDate:"21/12/2026",paymentTerm:7,ewayBillNo:"N/A",
  orderPaidAmount:50,orderTotalCost:200,orderSubTotal:200,orderDisRate:0,orderDiscountAmount:0,orderTax:9,
  orderTaxAmount:9,orderIgstTax:0,orderIgstTaxAmount:0,orderFinalRevenue:236,orderFinalRevenueRoundOff:0,
  orderFinalRevenueAfterRoundOff:236,orderFinalRevenueInWords:"Two hundred thirty six only",paymentStatus:"Partial",
  dueAmount:186,creditAppliedAmount:0,payments:[]
};

function makeItems(count,{longDescriptions=false,multilingual=false}={}){
  return Array.from({length:count},(_,index)=>({
    orderName:(longDescriptions
      ?"Premium embroidered cotton fabric with custom finishing and measurement notes ".repeat(2)+" #"+(index+1)
      :"Product "+(index+1))+(multilingual
        ?" · ગુજરાતી કાપડની વિગતો અને માપણી નોંધ · हिन्दी में उत्पाद विवरण"
        :""),
    designNumber:"D-"+String(index+1).padStart(3,"0"),
    hsnCode:"5208",
    quantity:1+(index%4),
    qtyUnit:"PCS",
    unitPrice:100+(index*5),
    shortPcs:0
  }));
}

function makeTemplate(pageSize="A4",orientation="portrait"){
  return {
    id:"browser-print-"+pageSize+"-"+orientation,
    name:"Browser print regression",
    pageSize,
    orientation,
    printMargins:{top:8,right:8,bottom:8,left:8},
    blocks:[
      {id:"logo",type:"logo",x:5,y:4,w:14,h:8,fontSize:10,visible:true},
      {id:"business",type:"field",fieldKey:"company_name",label:"Business",x:22,y:4,w:45,h:7,fontSize:16,bold:true,align:"left",color:"#172335",visible:true},
      {id:"invoice-no",type:"field",fieldKey:"invoice_no",label:"Invoice No.",x:72,y:4,w:23,h:7,fontSize:9,bold:true,align:"right",color:"#172335",visible:true},
      {id:"items-caption",type:"text",text:"ITEM DETAILS",label:"Item details",x:5,y:16,w:90,h:3,fontSize:9,bold:true,align:"left",color:"#172335",visible:true},
      {
        id:"items",type:"items_table",x:5,y:20,w:90,h:52,fontSize:8,
        tableCellPadding:3,visible:true,
        columns:[
          {key:"description",label:"વસ્તુ / विवरण",width:70,visible:true},
          {key:"quantity",label:"Qty",width:10,visible:true},
          {key:"amount",label:"Amount",width:20,visible:true}
        ]
      },
      {
        id:"multilingual-grid",type:"blank_table",x:5,y:73,w:55,h:9,fontSize:8,visible:true,
        tableColumns:[
          {id:"gujarati-heading",label:"નોંધ",width:33.33},
          {id:"hindi-heading",label:"टिप्पणी",width:33.33},
          {id:"odia-heading",label:"ଟିପ୍ପଣୀ",width:33.34}
        ],
        tableRows:[["ગુજરાતી નમૂનો","हिन्दी नमूना","ଓଡ଼ିଆ ନମୁନା"],["বাংলা / ਪੰਜਾਬੀ","தமிழ் / తెలుగు","ಕನ್ನಡ / മലയാളം / සිංහල"]]
      },
      {id:"totals",type:"totals",x:65,y:78,w:30,h:12,fontSize:9,visible:true},
      {id:"amount-words",type:"field",fieldKey:"amount_words",label:"Amount in words",x:5,y:83,w:55,h:7,fontSize:8,visible:true},
      {id:"gujarati-note",type:"text",text:"ગુજરાતી નોંધ · Thank you for your business",label:"Note",x:5,y:93,w:58,h:4,fontSize:9,visible:true}
    ]
  };
}

async function renderInvoice(template,items){
  const pages=buildInvoiceDesignPages(template,items,{
    itemColumns:baseConfig.itemColumns,
    discountRate:0
  });
  const invoiceConfig={
    ...baseConfig,
    pageSize:template.pageSize,
    design:{enabled:true,activeTemplateId:template.id,templates:[template]}
  };
  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:items,
    invoiceConfig,
    invoicePages:pages
  });
  return {html,pages};
}

function countPdfPages(pdfBuffer){
  const source=pdfBuffer.toString("latin1");
  return (source.match(/\/Type\s*\/Page\b/g)||[]).length;
}

function readAllPdfBoxes(pdfBuffer,boxName){
  if(!["MediaBox","CropBox"].includes(String(boxName||""))){
    throw new Error("Unsupported PDF page box: "+boxName);
  }
  const source=pdfBuffer.toString("latin1");
  const indirectReference=new RegExp("\\/"+boxName+"\\s+\\d+\\s+\\d+\\s+R");
  if(indirectReference.test(source)){
    throw new Error("Unable to verify indirect PDF "+boxName+" object references safely");
  }
  const pattern=new RegExp("\\/"+boxName+"\\s*\\[([^\\]]+)\\]","gu");
  return Array.from(source.matchAll(pattern)).map(match=>{
    const values=match[1].trim().split(/\s+/u).map(Number);
    if(values.length!==4||values.some(value=>!Number.isFinite(value))){
      throw new Error("Unable to parse declared PDF "+boxName+" coordinates: "+match[1]);
    }
    return {
      left:values[0],
      bottom:values[1],
      right:values[2],
      top:values[3],
      widthPt:Math.abs(values[2]-values[0]),
      heightPt:Math.abs(values[3]-values[1])
    };
  });
}
function readAllMediaBoxes(pdfBuffer){
  return readAllPdfBoxes(pdfBuffer,"MediaBox");
}

function readFirstMediaBox(pdfBuffer){
  return readAllMediaBoxes(pdfBuffer)[0]||null;
}

function multiplyPdfTextMatrices(left,right){
  return [
    left[0]*right[0]+left[2]*right[1],
    left[1]*right[0]+left[3]*right[1],
    left[0]*right[2]+left[2]*right[3],
    left[1]*right[2]+left[3]*right[3],
    left[0]*right[4]+left[2]*right[5]+left[4],
    left[1]*right[4]+left[3]*right[5]+left[5]
  ];
}

function getPdfTextItemPageBounds(item,viewport){
  const text=String(item?.str||"");
  const itemTransform=Array.from(item?.transform||[]).map(Number);
  const scale=Number(viewport?.scale);
  const width=Number(item?.width);
  const height=Number(item?.height);
  if(!text.trim()||itemTransform.length!==6||
    itemTransform.some(value=>!Number.isFinite(value))||
    !Number.isFinite(scale)||scale<=0||
    item?.width===null||item?.width===undefined||
    item?.height===null||item?.height===undefined||
    !Number.isFinite(width)||!Number.isFinite(height))return null;

  const pageTransform=Array.from(viewport?.transform||[]).map(Number);
  if(pageTransform.length!==6||pageTransform.some(value=>!Number.isFinite(value)))return null;
  const transform=multiplyPdfTextMatrices(pageTransform,itemTransform);
  const horizontalLength=Math.hypot(transform[0],transform[1]);
  const verticalLength=Math.hypot(transform[2],transform[3]);
  const horizontalDirection=horizontalLength>0.001
    ?[transform[0]/horizontalLength,transform[1]/horizontalLength]
    :[1,0];
  const verticalDirection=verticalLength>0.001
    ?[transform[2]/verticalLength,transform[3]/verticalLength]
    :[0,-1];
  const textWidth=Math.abs(width)*scale;
  const textHeight=Math.max(verticalLength,Math.abs(height)*scale);
  if(![textWidth,textHeight,transform[4],transform[5]].every(Number.isFinite))return null;

  const start={x:transform[4],y:transform[5]};
  const endX={
    x:start.x+horizontalDirection[0]*textWidth,
    y:start.y+horizontalDirection[1]*textWidth
  };
  const endY={
    x:start.x+verticalDirection[0]*textHeight,
    y:start.y+verticalDirection[1]*textHeight
  };
  const far={
    x:endX.x+verticalDirection[0]*textHeight,
    y:endX.y+verticalDirection[1]*textHeight
  };
  const points=[start,endX,endY,far];
  return {
    left:Math.min(...points.map(point=>point.x)),
    top:Math.min(...points.map(point=>point.y)),
    right:Math.max(...points.map(point=>point.x)),
    bottom:Math.max(...points.map(point=>point.y)),
    text:text.slice(0,80),
    fontHeightPx:textHeight
  };
}

function assertPdfTextContentFitsPage(textContent,viewport,pageNumber,label="Invoice PDF"){
  const pageWidth=Number(viewport?.width);
  const pageHeight=Number(viewport?.height);
  const scale=Number(viewport?.scale);
  assert.ok(Number.isFinite(pageWidth)&&pageWidth>0&&Number.isFinite(pageHeight)&&pageHeight>0,
    label+" page "+pageNumber+" must expose measurable PDF viewport dimensions");
  assert.ok(Number.isFinite(scale)&&scale>0,
    label+" page "+pageNumber+" must expose a positive PDF viewport scale");

  const measured=[];
  const unmeasured=[];
  const items=Array.isArray(textContent?.items)?textContent.items:[];
  items.forEach((item,index)=>{
    const text=String(item?.str??"");
    if(!text.trim())return;
    const bounds=getPdfTextItemPageBounds(item,viewport);
    if(bounds){
      measured.push({index,...bounds});
      return;
    }
    unmeasured.push({
      index,
      text:text.slice(0,80),
      width:item?.width??null,
      height:item?.height??null,
      transformLength:Array.isArray(item?.transform)?item.transform.length:null
    });
  });

  assert.deepEqual(unmeasured,[],
    label+" page "+pageNumber+" contains non-empty PDF text whose physical geometry could not be measured: "+
      JSON.stringify(unmeasured.slice(0,8)));
  const outside=measured.filter(bounds=>{
    const tolerance=Math.max(2*scale,Math.min(4*scale,bounds.fontHeightPx*0.18));
    return bounds.left < -tolerance||bounds.top < -tolerance||
      bounds.right > pageWidth+tolerance||bounds.bottom > pageHeight+tolerance;
  });
  assert.deepEqual(outside,[],
    label+" page "+pageNumber+" contains extracted text beyond its physical page bounds: "+
      JSON.stringify({pageWidth,pageHeight,outside:outside.slice(0,8)}));
  return {
    pageNumber,
    measuredTextItemCount:measured.length,
    unmeasuredTextItemCount:unmeasured.length,
    outsidePageTextItemCount:outside.length
  };
}

function assertPdfCropBoxesMatchMediaBoxes(pdfBuffer,pageCount,label="Invoice PDF"){
  const expectedPages=Math.max(0,Math.floor(Number(pageCount)||0));
  const mediaBoxes=readAllMediaBoxes(pdfBuffer);
  assert.ok(mediaBoxes.length===1||mediaBoxes.length===expectedPages,
    label+" must expose one inherited MediaBox or one MediaBox per physical page");
  const cropBoxes=readAllPdfBoxes(pdfBuffer,"CropBox");
  if(!cropBoxes.length){
    // An omitted CropBox defaults to the MediaBox.
    return {explicitCropBox:false,pageCount:expectedPages};
  }
  assert.ok(cropBoxes.length===1||cropBoxes.length===expectedPages,
    label+" must expose one inherited CropBox or one CropBox per physical page");
  for(let index=0;index<expectedPages;index+=1){
    const media=mediaBoxes.length===1?mediaBoxes[0]:mediaBoxes[index];
    const crop=cropBoxes.length===1?cropBoxes[0]:cropBoxes[index];
    assert.ok(media&&crop,
      label+" page "+(index+1)+" must have measurable MediaBox and CropBox declarations");
    const coordinates=["left","bottom","right","top"];
    const mismatches=coordinates.filter(key=>Math.abs(crop[key]-media[key])>0.5);
    assert.deepEqual(mismatches,[],
      label+" page "+(index+1)+" CropBox must match its full physical MediaBox; mismatched coordinates: "+
        JSON.stringify({media,crop,mismatches}));
  }
  return {explicitCropBox:true,pageCount:expectedPages};
}

function assertPdfPageTransformsAreIdentity(pdfBuffer,pageCount,label="Invoice PDF"){
  const expectedPages=Math.max(0,Math.floor(Number(pageCount)||0));
  const source=pdfBuffer.toString("latin1");
  const properties=[
    {name:"Rotate",expected:0},
    {name:"UserUnit",expected:1}
  ];
  const results={};
  properties.forEach(property=>{
    const referencePattern=new RegExp("\\/"+property.name+"\\s+\\d+\\s+\\d+\\s+R");
    if(referencePattern.test(source)){
      throw new Error(label+" has an indirect /"+property.name+" value that cannot be verified safely");
    }
    const declarationPattern=new RegExp(
      "\\/"+property.name+"\\s+([-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))(?=\\s|/|>>|$)",
      "gu"
    );
    const values=Array.from(source.matchAll(declarationPattern)).map(match=>Number(match[1]));
    const propertyOccurrences=Array.from(source.matchAll(
      new RegExp("\\/"+property.name+"\\b","gu")
    )).length;
    if(propertyOccurrences!==values.length){
      throw new Error(label+" contains an unreadable /"+property.name+" declaration");
    }
    if(values.length&&values.length!==1&&values.length!==expectedPages){
      throw new Error(label+" must expose one inherited /"+property.name+
        " value or one value per physical page");
    }
    const mismatches=values.filter(value=>!Number.isFinite(value)||
      Math.abs(value-property.expected)>0.0001);
    assert.deepEqual(mismatches,[],
      label+" must keep /"+property.name+" at its physical-page default of "+
        property.expected+"; declared values: "+JSON.stringify(values));
    results[property.name]=values.length?values:[property.expected];
  });
  return results;
}

test("PDF CropBox declarations must preserve every physical invoice page",()=>{
  const inherited=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 /MediaBox [0 0 595 842] /CropBox [0 0 595 842] >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "3 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.deepEqual(assertPdfCropBoxesMatchMediaBoxes(inherited,2,"Inherited box fixture"),{
    explicitCropBox:true,pageCount:2
  });

  const perPage=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R /MediaBox [0 0 595 842] /CropBox [0 0 595 842] >> endobj",
    "3 0 obj << /Type /Page /Parent 1 0 R /MediaBox [0 0 595 842] /CropBox [0 0 595 842] >> endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.deepEqual(assertPdfCropBoxesMatchMediaBoxes(perPage,2,"Per-page box fixture"),{
    explicitCropBox:true,pageCount:2
  });

  const defaultCrop=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 /MediaBox [0 0 595 842] >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "3 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.deepEqual(assertPdfCropBoxesMatchMediaBoxes(defaultCrop,2,"Default box fixture"),{
    explicitCropBox:false,pageCount:2
  });

  const croppedPage=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 /MediaBox [0 0 595 842] >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R /CropBox [0 0 595 842] >> endobj",
    "3 0 obj << /Type /Page /Parent 1 0 R /CropBox [0 8 595 834] >> endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.throws(
    ()=>assertPdfCropBoxesMatchMediaBoxes(croppedPage,2,"Cropped invoice fixture"),
    /page 2 CropBox must match its full physical MediaBox/
  );

  const malformedCrop=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Count 1 /MediaBox [0 0 595 842] /CropBox [0 0 595] >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "%%EOF"
  ].join("\n"),"latin1");
  assert.throws(
    ()=>assertPdfCropBoxesMatchMediaBoxes(malformedCrop,1,"Malformed crop fixture"),
    /Unable to parse declared PDF CropBox coordinates/
  );

  const indirectCrop=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Count 1 /MediaBox [0 0 595 842] /CropBox 9 0 R >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "9 0 obj [0 8 595 834] endobj",
    "%%EOF"
  ].join("\n"),"latin1");
  assert.throws(
    ()=>assertPdfCropBoxesMatchMediaBoxes(indirectCrop,1,"Indirect crop fixture"),
    /Unable to verify indirect PDF CropBox object references safely/
  );
});

test("PDF page rotation and user-unit scaling cannot alter invoice paper geometry",()=>{
  const inheritedDefaults=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 /Rotate 0 /UserUnit 1 >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "3 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.deepEqual(assertPdfPageTransformsAreIdentity(inheritedDefaults,2,"Inherited transforms"),{
    Rotate:[0],UserUnit:[1]
  });

  const defaultValues=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "3 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.deepEqual(assertPdfPageTransformsAreIdentity(defaultValues,2,"Default transforms"),{
    Rotate:[0],UserUnit:[1]
  });

  const rotatedPage=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R /Rotate 0 >> endobj",
    "3 0 obj << /Type /Page /Parent 1 0 R /Rotate 90 >> endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.throws(
    ()=>assertPdfPageTransformsAreIdentity(rotatedPage,2,"Rotated invoice"),
    /Rotate at its physical-page default of 0/
  );

  const scaledPage=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Kids [2 0 R 3 0 R] /Count 2 >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R /UserUnit 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 1 0 R /UserUnit 2 >> endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.throws(
    ()=>assertPdfPageTransformsAreIdentity(scaledPage,2,"Scaled invoice"),
    /UserUnit at its physical-page default of 1/
  );

  const indirectRotation=Buffer.from([
    "%PDF-1.4",
    "1 0 obj << /Type /Pages /Count 1 /Rotate 8 0 R >> endobj",
    "2 0 obj << /Type /Page /Parent 1 0 R >> endobj",
    "8 0 obj 90 endobj",
    "%%EOF"
  ].join("\\n"),"latin1");
  assert.throws(
    ()=>assertPdfPageTransformsAreIdentity(indirectRotation,1,"Indirect transform"),
    /indirect \/Rotate value that cannot be verified safely/
  );
});

test("PDF text geometry detects content outside the physical page",()=>{
  const viewport={
    width:100,height:100,scale:1,
    transform:[1,0,0,-1,0,100]
  };
  const inside={
    str:"Visible invoice text",width:40,height:10,
    transform:[10,0,0,10,10,20]
  };
  assert.deepEqual(assertPdfTextContentFitsPage({items:[inside]},viewport,1,"Inside fixture"),{
    pageNumber:1,measuredTextItemCount:1,unmeasuredTextItemCount:0,outsidePageTextItemCount:0
  });

  const rotated={
    str:"Rotated label",width:20,height:10,
    transform:[0,10,-10,0,30,30]
  };
  assert.deepEqual(assertPdfTextContentFitsPage({items:[rotated]},viewport,2,"Rotated fixture"),{
    pageNumber:2,measuredTextItemCount:1,unmeasuredTextItemCount:0,outsidePageTextItemCount:0
  });

  const clipped={
    str:"Clipped invoice amount",width:20,height:10,
    transform:[10,0,0,10,90,20]
  };
  assert.throws(
    ()=>assertPdfTextContentFitsPage({items:[clipped]},viewport,3,"Clipped fixture"),
    /contains extracted text beyond its physical page bounds/
  );
  assert.deepEqual(assertPdfTextContentFitsPage({items:[{str:"   "}]},viewport,4,"Empty fixture"),{
    pageNumber:4,measuredTextItemCount:0,unmeasuredTextItemCount:0,outsidePageTextItemCount:0
  });

  assert.throws(
    ()=>assertPdfTextContentFitsPage({items:[{
      str:"Unmeasurable GSTIN",
      width:30,
      height:10,
      transform:[10,0,0,10,10]
    }]},viewport,5,"Missing transform fixture"),
    /contains non-empty PDF text whose physical geometry could not be measured/
  );
  assert.throws(
    ()=>assertPdfTextContentFitsPage({items:[{
      str:"Missing dimensions",
      transform:[10,0,0,10,10,20]
    }]},viewport,6,"Missing dimensions fixture"),
    /contains non-empty PDF text whose physical geometry could not be measured/
  );
  assert.throws(
    ()=>assertPdfTextContentFitsPage({items:[inside]},{...viewport,scale:0},7,"Invalid scale fixture"),
    /must expose a positive PDF viewport scale/
  );
});

function readPngPixel(pngBuffer,x,y){
  const signature=pngBuffer.subarray(0,8).toString("hex");
  if(signature!=="89504e470d0a1a0a")throw new Error("Chromium screenshot is not a PNG");
  let width=0,height=0,bitDepth=0,colorType=0;
  const imageData=[];
  for(let offset=8;offset<pngBuffer.length;){
    const length=pngBuffer.readUInt32BE(offset);
    const type=pngBuffer.toString("ascii",offset+4,offset+8);
    const data=pngBuffer.subarray(offset+8,offset+8+length);
    if(type==="IHDR"){
      width=data.readUInt32BE(0);
      height=data.readUInt32BE(4);
      bitDepth=data[8];
      colorType=data[9];
    }else if(type==="IDAT"){
      imageData.push(data);
    }else if(type==="IEND")break;
    offset+=12+length;
  }
  if(bitDepth!==8||![2,6].includes(colorType))throw new Error("Unsupported Chromium PNG pixel format");
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=width||y>=height){
    throw new Error("Requested screenshot pixel is outside the image");
  }
  const bytesPerPixel=colorType===6?4:3;
  const stride=width*bytesPerPixel;
  const decoded=zlib.inflateSync(Buffer.concat(imageData));
  let previous=Buffer.alloc(stride);
  let selected=null;
  let offset=0;
  for(let row=0;row<height;row+=1){
    const filter=decoded[offset++];
    const current=Buffer.alloc(stride);
    for(let index=0;index<stride;index+=1){
      const raw=decoded[offset++];
      const left=index>=bytesPerPixel?current[index-bytesPerPixel]:0;
      const above=previous[index];
      const upperLeft=index>=bytesPerPixel?previous[index-bytesPerPixel]:0;
      let predictor=0;
      if(filter===1)predictor=left;
      else if(filter===2)predictor=above;
      else if(filter===3)predictor=Math.floor((left+above)/2);
      else if(filter===4){
        const base=left+above-upperLeft;
        const leftDistance=Math.abs(base-left);
        const aboveDistance=Math.abs(base-above);
        const diagonalDistance=Math.abs(base-upperLeft);
        predictor=leftDistance<=aboveDistance&&leftDistance<=diagonalDistance
          ?left:aboveDistance<=diagonalDistance?above:upperLeft;
      }else if(filter!==0)throw new Error("Unsupported PNG scanline filter "+filter);
      current[index]=(raw+predictor)&255;
    }
    if(row===y){
      const pixelOffset=x*bytesPerPixel;
      selected={
        red:current[pixelOffset],
        green:current[pixelOffset+1],
        blue:current[pixelOffset+2],
        alpha:bytesPerPixel===4?current[pixelOffset+3]:255
      };
    }
    previous=current;
  }
  return {width,height,...selected};
}

const pageSizesMm={
  A4:{width:210,height:297},
  A5:{width:148,height:210},
  Letter:{width:215.9,height:279.4}
};

test("HTML import warns for real CSS page breaks but ignores text and comment mentions",{
  timeout:180000
},async()=>{
  const port=4191;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const vite=spawn(process.execPath,[
    path.join(frontendDirectory,"node_modules","vite","bin","vite.js"),
    "--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  let browser=null;
  try{
    await waitForHttp(baseUrl,vite);
    browser=await launchPrintBrowser();
    const page=await browser.newPage({viewport:{width:1200,height:900}});
    await page.goto(baseUrl,{waitUntil:"domcontentloaded"});
    const externalResourceRequests=[];
    await page.route("https://example.invalid/**",async route=>{
      externalResourceRequests.push(route.request().url());
      await route.abort();
    });
    const result=await page.evaluate(async()=>{
      const {convertInvoiceHtml,hasHtmlImportPageBreaks,sanitizeInvoiceHtmlSource}=await import("/src/utils/invoiceHtmlImporter.js");
      const importHtml=(html,name)=>convertInvoiceHtml(new File([html],name,{
        type:"text/html"
      }));
      const gujaratiCopy="આભાર! આપનો વ્યવહાર અમારા માટે ખૂબ મહત્વનો છે. કૃપા કરીને ઇન્વૉઇસની વિગતો અને ચુકવણીની માહિતી ધ્યાનથી તપાસો. કોઈ પ્રશ્ન હોય તો અમારી ટીમનો સંપર્ક કરો. અમે આપના વિશ્વાસ માટે હૃદયપૂર્વક આભારી છીએ.";
      const devanagariCopy="हम आपके व्यवसाय के लिए आभारी हैं। कृपया चालान की जानकारी और भुगतान विवरण ध्यान से जाँचें। यदि कोई प्रश्न हो तो हमारी टीम से संपर्क करें। हम आपके विश्वास की सराहना करते हैं।";
      let realBreak=null,realBreakError=null;
      try{
        realBreak=await importHtml(
          '<!doctype html><html><head>'+
          '<link rel="stylesheet" href="https://example.invalid/remote-invoice.css">'+
          '<style>'+
          '@import url("https://example.invalid/invoice.css");'+
          '/* @import url("https://example.invalid/commented.css"); */'+
          '@font-face { font-family:RemoteInvoice; src:url("https://example.invalid/invoice.woff2"); }'+
          '/* @font-face { font-family:Commented; } */'+
          '.note::after { content:"@import is literal text here"; }'+
          '.font-note::after { content:"@font-face is literal text here"; }'+
          '.unsafe { background-image:url("https://example.invalid/asset.png"); }'+
          '</style></head><body>'+
          '<img src="https://example.invalid/remote-image.png" srcset="https://example.invalid/remote-image-2x.png 2x" background="https://example.invalid/legacy-bg.png">'+
          '<section class="invoice-page"><h1>Tax Invoice</h1>'+
          '<p>Shree Sample Textiles</p></section>'+
          '<section class="invoice-page" style="break-before: page">'+
          '<h2>Continued</h2><p>Invoice item details</p>'+
          '<p>We appreciate your continued support.</p>'+
          '<p style="width:220px;font-family:\'Noto Sans Gujarati\',sans-serif;font-size:13px;line-height:1.5">'+gujaratiCopy+'</p>'+
          '<p style="width:220px;font-family:\'Noto Sans Devanagari\',\'Nirmala UI\',sans-serif;font-size:13px;line-height:1.5">'+devanagariCopy+'</p>'+
          '<table><thead><tr><th>Description</th><th>Quantity</th><th>Rate</th><th>Amount</th></tr></thead>'+
          '<tbody><tr><td>Sample product A</td><td>2</td><td>100</td><td>200</td></tr>'+
          '<tr><td>Sample product B</td><td>1</td><td>150</td><td>150</td></tr></tbody></table></section>'+
          '</body></html>',
          "multi-page-invoice.html"
        );
      }catch(error){
        realBreakError={
          message:String(error?.message||error),
          diagnostics:error?.diagnostics||null
        };
      }
      const gujaratiTextBlock=realBreak?.blocks?.find(block=>
        block.type==="text"&&block.text===gujaratiCopy
      )||null;
      const devanagariTextBlock=realBreak?.blocks?.find(block=>
        block.type==="text"&&block.text===devanagariCopy
      )||null;
      const imagePayloads=Array.from({length:3},(_,seedIndex)=>{
        const canvas=document.createElement("canvas");
        canvas.width=205;
        canvas.height=205;
        const context=canvas.getContext("2d");
        const imageData=context.createImageData(canvas.width,canvas.height);
        let seed=(seedIndex+1)*987654321;
        for(let index=0;index<imageData.data.length;index+=4){
          seed=(Math.imul(seed,1664525)+1013904223)>>>0;
          imageData.data[index]=seed>>>24;
          imageData.data[index+1]=(seed>>>16)&255;
          imageData.data[index+2]=(seed>>>8)&255;
          imageData.data[index+3]=255;
        }
        context.putImageData(imageData,0,0);
        return canvas.toDataURL("image/png");
      });
      let imageBudget=null,imageBudgetError="";
      try{
        imageBudget=await importHtml(
          '<!doctype html><html><body><h1>Image budget invoice</h1>'+
          '<p>Three embedded image references exercise the combined image limit.</p>'+
          imagePayloads.map((src,index)=>
            '<img alt="Embedded sample '+(index+1)+'" width="18" height="18" src="'+src+'">'
          ).join("")+
          '</body></html>',
          "image-budget.html"
        );
      }catch(error){imageBudgetError=String(error?.message||error);}
      let sourceSizeLimitMessage="";
      try{
        await convertInvoiceHtml(new File([
          " ".repeat(1024*1024+1)
        ],"oversized.html",{type:"text/html"}));
      }catch(error){sourceSizeLimitMessage=String(error?.message||error);}
      const noFalsePositive=hasHtmlImportPageBreaks(
        '<!doctype html><html><head><style>'+
        '/* break-before: recto; */'+
        '.note::after { content:"page-break-before: always"; }'+
        '.note { color:#172335; }'+
        '</style></head><body>'+
        '<p>For printing, page-break-before: always is sometimes mentioned in a guide.</p>'+
        '</body></html>'
      );
      const oversizedImageData="data:image/png;base64,"+"A".repeat(200001);
      const sanitized=sanitizeInvoiceHtmlSource(
        '<!doctype html><html><head>'+
        '<link rel="stylesheet" href="https://example.invalid/invoice.css">'+
        '<style>'+
        '@import url("https://example.invalid/remote.css");'+
        '/* @import url("https://example.invalid/commented.css"); @font-face { font-family:Commented; } */'+
        '.note::after { content:"@import remains a literal string"; }'+
        '.comment-literal::after { content:"/* @import is not a CSS comment here */"; }'+
        '.font-note::after { content:"@font-face is literal text"; }'+
        '@font-face { font-family:Remote; src:url("https://example.invalid/font.woff"); }'+
        '.unsafe { background-image:url("https://example.invalid/pixel.png"); color:#123456; width:expression(alert(1)); behavior:url("javascript:alert(1)"); }'+
        '</style></head><body>'+
        '<script>window.importedHtmlExecuted=true;</script>'+
        '<iframe src="https://example.invalid/frame"></iframe>'+
        '<form action="https://example.invalid/submit"><input name="customer"></form>'+
        '<a id="external-link" href="https://example.invalid/invoice" onclick="alert(1)">External link</a>'+
        '<img id="remote-image" src="https://example.invalid/photo.png" srcset="https://example.invalid/photo-2x.png 2x" background="https://example.invalid/bg.png">'+
        '<img id="oversized-image" src="'+oversizedImageData+'">'+
        '<img id="svg-image" src="data:image/svg+xml;base64,PHN2Zy8+">'+
        '<img id="embedded-image" src="data:image/png;base64,AAAA">'+
        '<div id="styled" style="color:#123456;position:absolute;break-before:page;background-image:url(https://example.invalid/bg.png)" onclick="alert(1)">Safe text</div>'+
        '</body></html>'
      );
      const sanitizedCssWithoutStrings=String(sanitized.styles||"")
        .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gu," ");
      const sanitizedDoc=new DOMParser().parseFromString(sanitized.body,"text/html");
      const remoteImage=sanitizedDoc.getElementById("remote-image");
      const oversizedImage=sanitizedDoc.getElementById("oversized-image");
      const svgImage=sanitizedDoc.getElementById("svg-image");
      const embeddedImage=sanitizedDoc.getElementById("embedded-image");
      const externalLink=sanitizedDoc.getElementById("external-link");
      const styledElement=sanitizedDoc.getElementById("styled");
      const sanitizerSafety={
        removedScripts:sanitized.removedScripts,
        externalStylesheetCount:sanitized.externalStylesheetCount,
        externalCssImportCount:sanitized.externalCssImportCount,
        removedFontFaceCount:sanitized.removedFontFaceCount,
        preservedCssContent:sanitized.styles.includes('content:"@import remains a literal string"'),
        preservedFontFaceText:sanitized.styles.includes('content:"@font-face is literal text"'),
        preservedCommentLikeText:sanitized.styles.includes('content:"/* @import is not a CSS comment here */"'),
        hasScript:Boolean(sanitizedDoc.querySelector("script")),
        hasIframe:Boolean(sanitizedDoc.querySelector("iframe")),
        hasForm:Boolean(sanitizedDoc.querySelector("form")),
        externalHref:externalLink?.getAttribute("href")||"",
        externalClickHandler:externalLink?.getAttribute("onclick")||"",
        remoteImageSrc:remoteImage?.getAttribute("src")||"",
        remoteImageSrcset:remoteImage?.getAttribute("srcset")||"",
        remoteImageBackground:remoteImage?.getAttribute("background")||"",
        oversizedImageSrc:oversizedImage?.getAttribute("src")||"",
        svgImageSrc:svgImage?.getAttribute("src")||"",
        embeddedImageSrc:embeddedImage?.getAttribute("src")||"",
        inlineStyle:styledElement?.getAttribute("style")||"",
        unsafeStyleRetained:["@import","@font-face","url(","expression","behavior:"].some(pattern=>sanitizedCssWithoutStrings.toLowerCase().includes(pattern))
      };
      const plainTextMentionsPageBreak=hasHtmlImportPageBreaks(
        '<!doctype html><html><body><p>For printing, page-break-before: always is sometimes mentioned in a guide.</p></body></html>'
      );
      return {
        realBreakError,
        realBreakWarning:realBreak?.warning||"",
        realBreakBlockCount:realBreak?.blocks?.length||0,
        realBreakStaticTextCount:realBreak?.staticTextCount||0,
        realBreakItemTableCount:realBreak?.itemTableCount||0,
        realBreakPageSize:realBreak?.pageSize||"",
        gujaratiTextBlock:gujaratiTextBlock?{
          text:gujaratiTextBlock.text,
          x:gujaratiTextBlock.x,y:gujaratiTextBlock.y,
          w:gujaratiTextBlock.w,h:gujaratiTextBlock.h,
          fontFamily:gujaratiTextBlock.fontFamily||gujaratiTextBlock.style?.fontFamily||""
        }:null,
        devanagariTextBlock:devanagariTextBlock?{
          text:devanagariTextBlock.text,
          x:devanagariTextBlock.x,y:devanagariTextBlock.y,
          w:devanagariTextBlock.w,h:devanagariTextBlock.h,
          fontFamily:devanagariTextBlock.fontFamily||devanagariTextBlock.style?.fontFamily||""
        }:null,
        realBreakExternalResourceWarnings:{
          stylesheet:realBreak?.warning?.includes("External CSS files were skipped for safety")||false,
          imports:realBreak?.warning?.includes("External CSS imports were skipped for safety")||false,
          images:realBreak?.warning?.includes("external or oversized image(s) were skipped")||false
        },
        noFalsePositive,
        sanitizerSafety,
        imageBudgetError,
        imageBudget:imageBudget?{
          imageCount:imageBudget.imageCount,
          warning:imageBudget.warning,
          imageSourceLengths:imagePayloads.map(src=>src.length),
          totalImageSourceLength:imagePayloads.reduce((sum,src)=>sum+src.length,0)
        }:null,
        sourceSizeLimitMessage,
        plainTextMentionsPageBreak
      };
    });
    assert.ok(result.realBreakBlockCount>0,
      "the inline CSS page-break invoice must be converted into editable blocks: "+
      JSON.stringify(result.realBreakError));
    assert.ok(result.realBreakItemTableCount>0,
      "the browser import must convert the recognized invoice item table into editable columns and rows");
    assert.ok(result.realBreakStaticTextCount>0,
      "the browser import must preserve ordinary invoice wording as editable text");
    assert.ok(result.gujaratiTextBlock,
      "Gujarati invoice wording must survive HTML import as an editable text block");
    assert.ok(result.gujaratiTextBlock.h>2,
      "the imported Gujarati paragraph must retain a multi-line measured text height");
    assert.match(result.gujaratiTextBlock.fontFamily,/Noto Sans Gujarati/u,
      "the imported Gujarati block must preserve its chosen script-capable font stack");
    assert.ok(result.devanagariTextBlock,
      "Devanagari invoice wording must survive HTML import as an editable text block");
    assert.ok(result.devanagariTextBlock.h>2,
      "the imported Devanagari paragraph must retain a multi-line measured text height");
    assert.match(result.devanagariTextBlock.fontFamily,/Noto Sans Devanagari/u,
      "the imported Devanagari block must preserve its script-capable font stack");
    assert.equal(result.realBreakPageSize,"A4");
    assert.match(result.realBreakWarning,/contains page-break rules/u,
      "the HTML import summary must explain that only the first page was converted");
    assert.match(result.realBreakWarning,/External CSS imports were skipped for safety/u,
      "the HTML import summary must disclose when external CSS imports are removed");
    assert.match(result.realBreakWarning,/Custom font definitions were skipped for safety/u,
      "the HTML import summary must tell users when imported fonts will change");
    assert.equal(result.realBreakExternalResourceWarnings.stylesheet,true);
    assert.equal(result.realBreakExternalResourceWarnings.imports,true);
    assert.equal(result.realBreakExternalResourceWarnings.images,true);
    await page.waitForTimeout(100);
    assert.deepEqual(externalResourceRequests,[],
      "HTML import must strip external images/stylesheets and never request them");
    assert.equal(result.imageBudgetError,"",
      "an HTML document within the 1 MB source limit should still import");
    assert.ok(result.imageBudget);
    assert.ok(result.imageBudget.imageSourceLengths.every(length=>length<200000),
      "each test image must remain below the individual 200 KB limit: "+
      JSON.stringify(result.imageBudget.imageSourceLengths));
    assert.ok(result.imageBudget.totalImageSourceLength>500000,
      "the three valid images must exceed the 500 KB combined budget");
    assert.equal(result.imageBudget.imageCount,2,
      "only images within the combined 500 KB budget should be imported");
    assert.match(result.imageBudget.warning,/external or oversized image\(s\) were skipped/u);
    assert.match(result.sourceSizeLimitMessage,/1 MB or smaller/u,
      "HTML files above the source-size limit should be rejected before measurement");
    assert.equal(result.noFalsePositive,false,
      "CSS comments and quoted content strings must not trigger a false multi-page warning");
    assert.equal(result.sanitizerSafety.removedScripts,1);
    assert.equal(result.sanitizerSafety.externalStylesheetCount,1);
    assert.equal(result.sanitizerSafety.externalCssImportCount,1,
      "only actual CSS @import rules count; comments and quoted strings do not");
    assert.equal(result.sanitizerSafety.removedFontFaceCount,1,
      "only actual @font-face rules count; comments and quoted strings do not");
    assert.equal(result.sanitizerSafety.preservedFontFaceText,true,
      "quoted @font-face text must remain literal");
    assert.equal(result.sanitizerSafety.preservedCssContent,true,
      "quoted CSS content must survive sanitizer rule removal");
    assert.equal(result.sanitizerSafety.preservedCommentLikeText,true,
      "comment-looking text inside quoted CSS content must remain literal");
    assert.equal(result.sanitizerSafety.hasScript,false);
    assert.equal(result.sanitizerSafety.hasIframe,false);
    assert.equal(result.sanitizerSafety.hasForm,false);
    assert.equal(result.sanitizerSafety.externalHref,"");
    assert.equal(result.sanitizerSafety.externalClickHandler,"");
    assert.equal(result.sanitizerSafety.remoteImageSrc,"");
    assert.equal(result.sanitizerSafety.remoteImageSrcset,"");
    assert.equal(result.sanitizerSafety.remoteImageBackground,"");
    assert.equal(result.sanitizerSafety.oversizedImageSrc,"");
    assert.equal(result.sanitizerSafety.svgImageSrc,"");
    assert.equal(result.sanitizerSafety.embeddedImageSrc,"data:image/png;base64,AAAA");
    assert.equal(result.sanitizerSafety.inlineStyle,"color:#123456;position:absolute");
    assert.equal(result.sanitizerSafety.unsafeStyleRetained,false);
    assert.equal(result.plainTextMentionsPageBreak,false,
      "page-break text in visible invoice wording must not be treated as CSS");
    await page.close();
  }finally{
    if(browser)await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});

test("proposed invoice preview closes from its iframe without closing Actual print",{
  timeout:240000
},async()=>{
  const port=4188;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const fixtureToken=""+process.pid+"-"+Date.now();
  const fixtureHtmlName="invoice-builder-proposed-preview-"+fixtureToken+".html";
  const fixtureJsName="__invoice_builder_proposed_preview_"+fixtureToken+".jsx";
  const fixtureHtmlPath=path.join(frontendDirectory,fixtureHtmlName);
  const fixtureJsPath=path.join(frontendDirectory,"src",fixtureJsName);
  const fixtureJs=`import React from "react";
import {createRoot} from "react-dom/client";
import InvoicePrintBuilder from "./components/InvoicePrintBuilder.jsx";
import {createInvoiceDesignTemplate} from "./utils/invoiceTemplateLibrary.js";
const template=createInvoiceDesignTemplate("proposed-preview-fixture","modern-business");
const repairableBlock=template.blocks.find(block=>block.id==="invoice-copy-type");
if(!repairableBlock)throw new Error("The professional template must include its original-invoice notice.");
repairableBlock.x=110;
const root=createRoot(document.getElementById("root"));
const originalDesign={enabled:true,activeTemplateId:template.id,templates:[template]};
window.__invoiceBuilderProposedPreviewFixture={
  root,
  originalDesign:JSON.parse(JSON.stringify(originalDesign)),
  changes:[]
};
root.render(React.createElement(InvoicePrintBuilder,{
  design:originalDesign,
  onChange:next=>window.__invoiceBuilderProposedPreviewFixture.changes.push(
    JSON.parse(JSON.stringify(next))
  ),
  onSave:()=>{},
  onClose:()=>{}
}));
`;
  const fixtureHtml='<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Invoice proposed preview keyboard regression</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/'+fixtureJsName+'"></script></body></html>';
  fs.writeFileSync(fixtureJsPath,fixtureJs,"utf8");
  fs.writeFileSync(fixtureHtmlPath,fixtureHtml,"utf8");
  const vite=spawn(process.execPath,[
    path.join(frontendDirectory,"node_modules","vite","bin","vite.js"),
    "--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  let browser=null;
  try{
    await waitForHttp(baseUrl,vite);
    browser=await launchPrintBrowser();
    const page=await browser.newPage({
      viewport:{width:390,height:844},
      deviceScaleFactor:2,
      isMobile:true,
      hasTouch:true
    });
    await page.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    await page.waitForSelector(".invoice-builder-overlay");
    await page.getByRole("button",{name:/Page/}).click();
    await page.waitForFunction(()=>Boolean(document.querySelector(".invoice-builder-preview-select button")));

    await page.route("**/api/order/sample-invoice-preview",async route=>{
      const requestBody=route.request().postDataJSON();
      const design=requestBody?.design;
      const templates=Array.isArray(design?.templates)?design.templates:[];
      const submittedTemplate=templates.find(template=>template.id===design?.activeTemplateId)||templates[0];
      if(!submittedTemplate){
        await route.fulfill({status:400,contentType:"text/plain",body:"Missing invoice design"});
        return;
      }
      const rendered=await renderInvoice(submittedTemplate,makeItems(6));
      await route.fulfill({
        status:200,
        contentType:"text/html; charset=utf-8",
        body:rendered.html
      });
    });

    await page.locator(".invoice-builder-preview-select button").click();
    const actualPreview=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await actualPreview.waitFor({state:"visible"});
    const nav=actualPreview.locator(".invoice-builder-print-preview-mobile-nav");
    await nav.waitFor({state:"visible"});
    await nav.getByRole("button",{name:/Print check/}).click();

    const suggestedImprovements=actualPreview.getByRole("region",{name:"Suggested layout improvements"});
    await suggestedImprovements.waitFor({state:"visible",timeout:20000});
    const previewFixes=suggestedImprovements.getByRole("button",{name:"Preview fixes"});
    await previewFixes.click();
    const coordinatedReview=actualPreview.locator(".invoice-builder-coordinated-review");
    await coordinatedReview.waitFor({state:"visible"});
    assert.ok(await coordinatedReview.locator(".invoice-builder-layout-map-panel.is-proposed").count()>0,
      "the before-and-after plan must include a proposed layout map");

    const proposedOpener=coordinatedReview.locator(".invoice-builder-layout-plan-actions button.btn-outline-primary");
    await proposedOpener.click();
    const proposedPreview=page.getByRole("dialog",{name:"Proposed invoice print preview"});
    await proposedPreview.waitFor({state:"visible"});
    await proposedPreview.locator("iframe").waitFor({state:"attached"});
    const proposedViewportSizes=[
      {width:320,height:740},
      {width:390,height:844},
      {width:740,height:360}
    ];
    for(const size of proposedViewportSizes){
      await page.setViewportSize(size);
      await page.waitForTimeout(50);
      const geometry=await proposedPreview.evaluate(dialog=>{
        const box=element=>{
          if(!element)return null;
          const rect=element.getBoundingClientRect();
          return {left:rect.left,right:rect.right,width:rect.width,top:rect.top,bottom:rect.bottom,height:rect.height};
        };
        const panel=dialog.querySelector(".invoice-builder-print-preview-dialog");
        const content=dialog.querySelector(".invoice-builder-proposed-preview-content");
        const frame=content?.querySelector("iframe");
        const audit=content?.querySelector(".invoice-builder-proposed-preview-audit");
        const close=dialog.querySelector("[data-invoice-coordinated-preview-initial-focus]");
        return {
          viewport:{width:innerWidth,height:innerHeight},
          documentWidth:document.documentElement.scrollWidth,
          bodyWidth:document.body.scrollWidth,
          dialog:box(dialog),panel:box(panel),content:box(content),
          contentClientWidth:content?.clientWidth||0,
          contentScrollWidth:content?.scrollWidth||0,
          iframe:box(frame),audit:box(audit),close:box(close)
        };
      });
      assert.ok(geometry.dialog&&Math.abs(geometry.dialog.width-size.width)<1.5,
        "the proposed preview must fill the phone width at "+size.width+"px: "+JSON.stringify(geometry));
      assert.ok(geometry.panel&&Math.abs(geometry.panel.width-size.width)<1.5&&
        Math.abs(geometry.panel.height-size.height)<1.5,
        "the proposed preview panel must fill the dynamic viewport: "+JSON.stringify(geometry));
      assert.ok(geometry.documentWidth<=size.width+1&&geometry.bodyWidth<=size.width+1&&
        geometry.contentScrollWidth<=geometry.contentClientWidth+1,
        "the proposed preview must not introduce horizontal overflow at "+size.width+"px: "+JSON.stringify(geometry));
      assert.ok(geometry.iframe?.width>0&&geometry.iframe.width<=size.width+1,
        "the proposed invoice iframe must remain visible and contained at "+size.width+"px");
      assert.ok(geometry.audit?.width>0&&geometry.audit.width<=size.width+1,
        "the proposed layout audit must remain readable and contained at "+size.width+"px");
      assert.ok(geometry.close?.height>=38&&geometry.close.left>=-1&&geometry.close.right<=size.width+1,
        "the proposed preview close control must remain tappable and in view at "+size.width+"px");
    }
    await page.setViewportSize({width:740,height:360});
    await page.waitForTimeout(50);
    const proposedContent=proposedPreview.locator(".invoice-builder-proposed-preview-content");
    const landscapeScroll=await proposedContent.evaluate(element=>({
      clientHeight:element.clientHeight,
      scrollHeight:element.scrollHeight,
      scrollTop:element.scrollTop,
      iframeHeight:element.querySelector("iframe")?.getBoundingClientRect().height||0,
      auditHeight:element.querySelector(".invoice-builder-proposed-preview-audit")?.getBoundingClientRect().height||0
    }));
    assert.ok(landscapeScroll.scrollHeight>landscapeScroll.clientHeight,
      "the short landscape preview should expose a vertical scroll area for the invoice and audit: "+JSON.stringify(landscapeScroll));
    const landscapeAuditNote=proposedPreview.locator(".invoice-builder-proposed-preview-note");
    await landscapeAuditNote.evaluate(element=>element.scrollIntoView({block:"end",inline:"nearest"}));
    await page.waitForTimeout(40);
    const landscapeAuditVisibility=await proposedPreview.evaluate(dialog=>{
      const content=dialog.querySelector(".invoice-builder-proposed-preview-content");
      const note=dialog.querySelector(".invoice-builder-proposed-preview-note");
      const audit=dialog.querySelector(".invoice-builder-proposed-preview-audit");
      const footer=dialog.querySelector(".invoice-builder-print-preview-footer");
      const rect=element=>{
        const box=element?.getBoundingClientRect();
        return box?{top:box.top,bottom:box.bottom,height:box.height}:null;
      };
      const contentRect=content?.getBoundingClientRect();
      const noteRect=note?.getBoundingClientRect();
      const footerRect=footer?.getBoundingClientRect();
      return {
        scrollTop:content?.scrollTop||0,
        scrollHeight:content?.scrollHeight||0,
        clientHeight:content?.clientHeight||0,
        content:rect(content),audit:rect(audit),note:rect(note),footer:rect(footer),
        noteVisible:Boolean(contentRect&&noteRect&&noteRect.top>=contentRect.top-1&&noteRect.bottom<=contentRect.bottom+1),
        footerVisible:Boolean(footerRect&&footerRect.top>=-1&&footerRect.bottom<=innerHeight+1)
      };
    });
    assert.ok(landscapeAuditVisibility.scrollTop>0,
      "the proposed audit must be reachable by scrolling its own content area: "+JSON.stringify(landscapeAuditVisibility));
    assert.equal(landscapeAuditVisibility.noteVisible,true,
      "the last proposed-preview explanation must be fully visible after scrolling: "+JSON.stringify(landscapeAuditVisibility));
    assert.equal(landscapeAuditVisibility.footerVisible,true,
      "the preview footer must remain visible while the inner preview is scrolled: "+JSON.stringify(landscapeAuditVisibility));

    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(50);
    await page.frameLocator(".invoice-builder-coordinated-print-preview iframe")
      .locator("body").evaluate(body=>{
        body.setAttribute("tabindex","-1");
        body.focus();
        return document.activeElement===body;
      });
    const focusedInProposedFrame=await page.evaluate(()=>document.activeElement?.tagName==="IFRAME"&&
      document.activeElement?.getAttribute("title")==="Rendered proposed invoice print preview");
    assert.equal(focusedInProposedFrame,true,
      "the proposed invoice must receive keyboard focus before the Escape key is pressed");

    await page.keyboard.press("Escape");
    await proposedPreview.waitFor({state:"hidden"});
    await actualPreview.waitFor({state:"visible"});
    const focusReturnedToProposedOpener=await proposedOpener.evaluate(button=>button===document.activeElement);
    assert.equal(focusReturnedToProposedOpener,true,
      "closing the proposed invoice must restore focus to the Preview proposed invoice action");
    assert.equal(await actualPreview.locator("iframe").count(),1,
      "closing the nested proposal must leave the original invoice iframe intact");

    const changesBeforeApply=await page.evaluate(
      ()=>window.__invoiceBuilderProposedPreviewFixture.changes.length
    );
    assert.equal(changesBeforeApply,0,
      "opening and dismissing the proposed invoice must not change or save the active design");

    const applyFixesButton=actualPreview.locator(
      ".invoice-builder-coordinated-review .invoice-builder-layout-plan-actions button.btn-primary"
    );
    await applyFixesButton.waitFor({state:"visible"});
    await applyFixesButton.click();
    await actualPreview.waitFor({state:"hidden"});
    const savedLayout=await page.evaluate(()=>{
      const fixture=window.__invoiceBuilderProposedPreviewFixture;
      const latest=fixture.changes[fixture.changes.length-1];
      const original=fixture.originalDesign;
      const templateId=original.activeTemplateId;
      const savedTemplate=latest?.templates?.find(template=>template.id===templateId);
      const originalTemplate=original.templates.find(template=>template.id===templateId);
      const normalizeContent=blocks=>blocks.map(block=>{
        const {
          x,y,w,h,fontSize,autoFitText,
          columns,tableColumns,
          ...content
        }=block;
        return {
          ...content,
          columns:Array.isArray(columns)?columns.map(({width,...column})=>column):columns,
          tableColumns:Array.isArray(tableColumns)?tableColumns.map(({width,...column})=>column):tableColumns
        };
      });
      return {
        changeCount:fixture.changes.length,
        originalTemplate,
        savedTemplate,
        contentBefore:normalizeContent(originalTemplate.blocks),
        contentAfter:savedTemplate?normalizeContent(savedTemplate.blocks):null
      };
    });
    assert.equal(savedLayout.changeCount,1,
      "the active design should update only after the user explicitly applies the reviewed fixes");
    assert.ok(savedLayout.savedTemplate);
    assert.deepEqual(savedLayout.contentAfter,savedLayout.contentBefore,
      "applying the layout repair must preserve all invoice text, fields, item values and financial content");
    const originalNotice=savedLayout.originalTemplate.blocks.find(block=>block.id==="invoice-copy-type");
    const savedNotice=savedLayout.savedTemplate.blocks.find(block=>block.id==="invoice-copy-type");
    assert.equal(originalNotice.x,110);
    assert.equal(savedNotice.x,70,
      "the explicitly applied safe correction should bring the original-invoice notice back inside the page");

    const focusReturnedToActualOpener=await page.locator(".invoice-builder-preview-select button")
      .evaluate(button=>button===document.activeElement);
    assert.equal(focusReturnedToActualOpener,true,
      "applying the reviewed repair must close Actual print and restore focus to its original Print check action");
    await page.close();
  }finally{
    if(browser)await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
    fs.unlinkSync(fixtureJsPath);
    fs.unlinkSync(fixtureHtmlPath);
  }
});

test("Invoice builder remains usable without horizontal overflow on phone and tablet screens",{
  timeout:240000
},async()=>{
  const port=4176;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const fixtureToken=""+process.pid+"-"+Date.now();
  const fixtureHtmlName="invoice-builder-mobile-"+fixtureToken+".html";
  const fixtureJsName="__invoice_builder_mobile_"+fixtureToken+".jsx";
  const fixtureHtmlPath=path.join(frontendDirectory,fixtureHtmlName);
  const fixtureJsPath=path.join(frontendDirectory,"src",fixtureJsName);
  const fixtureJs=`import React from "react";
import {createRoot} from "react-dom/client";
import InvoicePrintBuilder from "./components/InvoicePrintBuilder.jsx";
import {createInvoiceDesignTemplate} from "./utils/invoiceTemplateLibrary.js";
const template=createInvoiceDesignTemplate("mobile-browser-fixture","modern-business");
const root=createRoot(document.getElementById("root"));
root.render(React.createElement(InvoicePrintBuilder,{
  design:{enabled:true,activeTemplateId:template.id,templates:[template]},
  onChange:()=>{},
  onSave:()=>{},
  onClose:()=>{}
}));
window.__invoiceBuilderMobileFixture={root};
`;
  const fixtureHtml='<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Invoice builder mobile regression</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/'+fixtureJsName+'"></script></body></html>';
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  fs.writeFileSync(fixtureJsPath,fixtureJs,"utf8");
  fs.writeFileSync(fixtureHtmlPath,fixtureHtml,"utf8");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  const browser=await launchPrintBrowser();
  try{
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({
      viewport:{width:390,height:844},
      deviceScaleFactor:2,
      isMobile:true,
      hasTouch:true
    });
    await page.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    await page.waitForSelector(".invoice-builder-overlay");
    await page.waitForFunction(()=>Boolean(document.querySelector(".invoice-builder-mobile-tabs")));

    await page.getByRole("button",{name:"Step 1: Choose a design"}).click();
    const templateDialog=page.getByRole("dialog",{name:"Professional invoice templates"});
    await templateDialog.waitFor({state:"visible"});
    await templateDialog.getByRole("button",{name:/Use this design/}).click();
    await templateDialog.waitFor({state:"hidden"});
    const selectedPanel=await page.locator(".invoice-builder-mobile-tabs button[aria-pressed='true']").innerText();
    assert.equal(selectedPanel,"Page",
      "choosing a template on a phone must return to the invoice canvas, not leave the user in Add");
    const canvasVisible=await page.locator(".invoice-builder-center").evaluate(element=>{
      const rect=element.getBoundingClientRect();
      return getComputedStyle(element).display!=="none"&&rect.width>0&&rect.height>0;
    });
    assert.equal(canvasVisible,true,"the selected invoice page must be visible after template selection");
    await page.getByRole("button",{name:"Step 2: Place invoice details"}).click();
    await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Search invoice details");
    assert.equal(
      await page.locator(".invoice-builder-mobile-tabs button[aria-pressed='true']").innerText(),
      "Add",
      "the second setup step must switch to the Add panel"
    );
    const fieldSearch=page.getByRole("searchbox",{name:"Search invoice details"});
    await fieldSearch.fill("LR / consignment no.");
    const lrFieldOption=page.locator(".invoice-builder-palette button").filter({hasText:"LR / consignment no."});
    await lrFieldOption.waitFor({state:"visible"});
    assert.equal(await lrFieldOption.count(),1,
      "the mobile field picker must offer LR / consignment number for custom transport layouts");
    await fieldSearch.fill("Challan no.");
    const challanFieldOption=page.locator(".invoice-builder-palette button").filter({hasText:"Challan no."});
    await challanFieldOption.waitFor({state:"visible"});
    assert.equal(await challanFieldOption.count(),1,
      "the custom invoice field picker must describe generic challan references without assuming transport");
    await fieldSearch.fill("");

    const sizes=[
      {width:320,height:740},
      {width:360,height:800},
      {width:390,height:844},
      {width:430,height:932},
      {width:768,height:1024}
    ];
    for(const size of sizes){
      await page.setViewportSize(size);
      await page.waitForTimeout(80);
      const layout=await page.evaluate(()=>{
        const visible=element=>{
          if(!element)return false;
          const style=getComputedStyle(element);
          const rect=element.getBoundingClientRect();
          return style.display!=="none"&&style.visibility!=="hidden"&&rect.width>0&&rect.height>0;
        };
        const rect=element=>{
          const box=element?.getBoundingClientRect();
          return box?{
            left:Number(box.left.toFixed(1)),
            right:Number(box.right.toFixed(1)),
            top:Number(box.top.toFixed(1)),
            bottom:Number(box.bottom.toFixed(1)),
            width:Number(box.width.toFixed(1)),
            height:Number(box.height.toFixed(1))
          }:null;
        };
        const overlay=document.querySelector(".invoice-builder-overlay");
        const app=document.querySelector(".invoice-builder-app");
        const header=document.querySelector(".invoice-builder-topbar");
        const back=header?.querySelector("button");
        const save=header?.querySelector(".btn-primary");
        const tabs=document.querySelector(".invoice-builder-mobile-tabs");
        const workspace=document.querySelector(".invoice-builder-workspace");
        const fields=document.querySelector(".invoice-builder-fields");
        const center=document.querySelector(".invoice-builder-center");
        const properties=document.querySelector(".invoice-builder-properties");
        const page=document.querySelector(".invoice-builder-page");
        const scroll=document.querySelector(".invoice-builder-canvas-scroll");
        const outOfViewport=[overlay,app,header,back,save,tabs,workspace,fields,center,properties]
          .filter(visible)
          .map(element=>({className:String(element.className||element.tagName),...rect(element)}))
          .filter(box=>box.left<-.75||box.right>innerWidth+.75);
        return {
          viewport:{width:innerWidth,height:innerHeight},
          document:{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight},
          body:{width:document.body.scrollWidth,height:document.body.scrollHeight},
          overlay:rect(overlay),app:rect(app),header:rect(header),
          back:rect(back),save:rect(save),tabs:rect(tabs),workspace:rect(workspace),
          fieldsVisible:visible(fields),centerVisible:visible(center),propertiesVisible:visible(properties),
          page:rect(page),scroll:rect(scroll),
          outOfViewport
        };
      });
      assert.ok(layout.document.width<=size.width+1,
        "document must not develop horizontal overflow at "+size.width+"px: "+JSON.stringify(layout.document));
      assert.ok(layout.body.width<=size.width+1,
        "body must not develop horizontal overflow at "+size.width+"px: "+JSON.stringify(layout.body));
      assert.ok(layout.overlay&&Math.abs(layout.overlay.width-size.width)<1.5,
        "the builder overlay must fill the viewport at "+size.width+"px: "+JSON.stringify(layout.overlay));
      assert.ok(layout.header&&layout.back&&layout.save,
        "Back and Save must remain visible at "+size.width+"px");
      assert.ok(layout.back.left>=0&&layout.save.right<=size.width,
        "Back and Save controls must remain inside the screen at "+size.width+"px");
      assert.deepEqual(layout.outOfViewport,[],
        "visible primary editor panels and actions must not extend outside the viewport at "+size.width+"px");
      if(size.width<=760){
        assert.ok(layout.tabs&&Math.abs(layout.tabs.width-size.width)<1.5,
          "mobile panel navigation must span the available width at "+size.width+"px");
        assert.ok(layout.fieldsVisible&&!layout.centerVisible&&!layout.propertiesVisible,
          "the default mobile panel must start on Add at "+size.width+"px");
        const tabTargets=await page.locator(".invoice-builder-mobile-tabs button").evaluateAll(buttons=>
          buttons.map(button=>{
            const box=button.getBoundingClientRect();
            return {width:box.width,height:box.height,pressed:button.getAttribute("aria-pressed")};
          })
        );
        assert.equal(tabTargets.length,3);
        assert.ok(tabTargets.every(target=>target.width>=80&&target.height>=40),
          "mobile panel tabs must be large enough to tap at "+size.width+"px");
        await page.getByRole("button",{name:/Page/}).click();
        const pageVisible=await page.locator(".invoice-builder-center").evaluate(element=>{
          const rect=element.getBoundingClientRect();
          return getComputedStyle(element).display!=="none"&&rect.width>0&&rect.height>0;
        });
        assert.equal(pageVisible,true,"Page panel must open on "+size.width+"px");
        await page.getByRole("button",{name:"Edit",exact:true}).click();
        const editVisible=await page.locator(".invoice-builder-properties").evaluate(element=>{
          const rect=element.getBoundingClientRect();
          return getComputedStyle(element).display!=="none"&&rect.width>0&&rect.height>0;
        });
        assert.equal(editVisible,true,"Edit panel must open on "+size.width+"px");
        await page.getByRole("button",{name:/Add/}).click();
      }else{
        assert.equal(await page.locator(".invoice-builder-mobile-tabs").evaluate(element=>getComputedStyle(element).display), "none",
          "the mobile-only tabs should give way to the desktop layout on tablets wider than 760px");
      }
    }
    // Exercise the real full-screen Actual print preview on narrow screens.
    // The API response is a real rendered invoice document, not a static UI mock.
    const mobilePrintTemplate=makeTemplate("A4","portrait");
    const mobilePrintInvoice=await renderInvoice(mobilePrintTemplate,makeItems(6));
    await page.route("**/api/order/sample-invoice-preview",route=>route.fulfill({
      status:200,
      contentType:"text/html; charset=utf-8",
      body:mobilePrintInvoice.html
    }));
    await page.setViewportSize({width:390,height:844});
    await page.getByRole("button",{name:/Page/}).click();
    await page.locator(".invoice-builder-preview-select button").click();
    const actualPreview=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await actualPreview.waitFor({state:"visible"});
    const previewNav=actualPreview.locator(".invoice-builder-print-preview-mobile-nav");
    await previewNav.waitFor({state:"visible"});
    await actualPreview.locator(".invoice-builder-rendered-audit").waitFor({state:"attached",timeout:20000});
    await previewNav.getByRole("button",{name:/Print check/}).click();
    await actualPreview.locator(".invoice-builder-rendered-audit").waitFor({state:"visible",timeout:20000});
    await previewNav.getByRole("button",{name:"Invoice",exact:true}).click();

    const previewSizes=[
      {width:320,height:740},
      {width:360,height:800},
      {width:390,height:844},
      {width:430,height:932},
      {width:740,height:360}
    ];
    for(const size of previewSizes){
      await page.setViewportSize(size);
      await page.waitForTimeout(80);
      const invoiceView=await actualPreview.evaluate(dialog=>{
        const measure=element=>{
          if(!element)return null;
          const box=element.getBoundingClientRect();
          return {left:box.left,right:box.right,width:box.width,top:box.top,bottom:box.bottom,height:box.height};
        };
        const visible=element=>{
          if(!element)return false;
          const style=getComputedStyle(element);
          const box=element.getBoundingClientRect();
          return style.display!=="none"&&style.visibility!=="hidden"&&box.width>0&&box.height>0;
        };
        const dialogPanel=dialog.querySelector(".invoice-builder-print-preview-dialog");
        const nav=dialog.querySelector(".invoice-builder-print-preview-mobile-nav");
        const content=dialog.querySelector(".invoice-builder-print-preview-content");
        const iframe=dialog.querySelector("iframe");
        const footer=dialog.querySelector(".invoice-builder-print-preview-footer");
        const footerButtons=Array.from(footer?.querySelectorAll("button")||[]);
        const inViewport=[dialog,dialogPanel,nav,content,footer,...footerButtons]
          .filter(visible).map(element=>({className:String(element.className||element.tagName),...measure(element)}))
          .filter(box=>box.left<-.75||box.right>innerWidth+.75);
        return {
          viewport:{width:innerWidth,height:innerHeight},
          documentWidth:document.documentElement.scrollWidth,
          bodyWidth:document.body.scrollWidth,
          dialog:measure(dialog),dialogPanel:measure(dialogPanel),nav:measure(nav),content:measure(content),
          iframeVisible:visible(iframe),footer:measure(footer),
          footerButtons:footerButtons.map(button=>({text:button.innerText,...measure(button)})),
          inViewport
        };
      });
      assert.ok(invoiceView.documentWidth<=size.width+1,
        "Actual invoice view must not create document horizontal overflow at "+size.width+"px: "+JSON.stringify(invoiceView));
      assert.ok(invoiceView.bodyWidth<=size.width+1,
        "Actual invoice view must not create body horizontal overflow at "+size.width+"px: "+JSON.stringify(invoiceView));
      assert.ok(invoiceView.dialog&&Math.abs(invoiceView.dialog.width-size.width)<1.5,
        "Actual print preview must fill the phone width at "+size.width+"px: "+JSON.stringify(invoiceView.dialog));
      assert.ok(invoiceView.dialogPanel&&
        Math.abs(invoiceView.dialogPanel.width-size.width)<1.5&&
        Math.abs(invoiceView.dialogPanel.height-size.height)<1.5,
        "The inner invoice dialog must fill the dynamic phone viewport at "+size.width+"×"+size.height+": "+JSON.stringify(invoiceView.dialogPanel));
      assert.equal(invoiceView.iframeVisible,true,
        "Invoice view must show the real rendered invoice at "+size.width+"px");
      assert.deepEqual(invoiceView.inViewport,[],
        "Invoice view navigation and footer controls must stay inside the viewport at "+size.width+"px");
      assert.ok(invoiceView.footerButtons.length===2&&
        invoiceView.footerButtons.every(button=>button.width>0&&button.height>=40),
        "Back and Print controls must remain tappable at "+size.width+"px");

      await previewNav.getByRole("button",{name:/Print check/}).click();
      await page.waitForTimeout(50);
      const checkView=await actualPreview.evaluate(dialog=>{
        const measure=element=>{
          if(!element)return null;
          const box=element.getBoundingClientRect();
          return {left:box.left,right:box.right,width:box.width,top:box.top,bottom:box.bottom,height:box.height};
        };
        const visible=element=>{
          if(!element)return false;
          const style=getComputedStyle(element);
          const box=element.getBoundingClientRect();
          return style.display!=="none"&&style.visibility!=="hidden"&&box.width>0&&box.height>0;
        };
        const nav=dialog.querySelector(".invoice-builder-print-preview-mobile-nav");
        const content=dialog.querySelector(".invoice-builder-print-preview-content");
        const audit=dialog.querySelector(".invoice-builder-rendered-audit");
        const footer=dialog.querySelector(".invoice-builder-print-preview-footer");
        const footerButtons=Array.from(footer?.querySelectorAll("button")||[]);
        const inViewport=[dialog,nav,content,audit,footer,...footerButtons]
          .filter(visible).map(element=>({className:String(element.className||element.tagName),...measure(element)}))
          .filter(box=>box.left<-.75||box.right>innerWidth+.75);
        return {
          viewport:{width:innerWidth,height:innerHeight},
          documentWidth:document.documentElement.scrollWidth,
          bodyWidth:document.body.scrollWidth,
          dialog:measure(dialog),nav:measure(nav),content:measure(content),
          auditVisible:visible(audit),
          audit:{width:audit?.scrollWidth,clientWidth:audit?.clientWidth,height:audit?.scrollHeight,clientHeight:audit?.clientHeight},
          footer:measure(footer),
          footerButtons:footerButtons.map(button=>({text:button.innerText,disabled:button.disabled,...measure(button)})),
          inViewport
        };
      });
      assert.ok(checkView.documentWidth<=size.width+1,
        "Print check must not create document horizontal overflow at "+size.width+"px: "+JSON.stringify(checkView));
      assert.ok(checkView.bodyWidth<=size.width+1,
        "Print check must not create body horizontal overflow at "+size.width+"px: "+JSON.stringify(checkView));
      assert.ok(checkView.auditVisible,
        "Print check diagnostics must be visible at "+size.width+"px");
      assert.ok(checkView.audit.clientWidth>0&&checkView.audit.width<=checkView.audit.clientWidth+1,
        "Print check content must not clip horizontally at "+size.width+"px: "+JSON.stringify(checkView.audit));
      assert.deepEqual(checkView.inViewport,[],
        "Print check diagnostics and footer actions must remain inside the viewport at "+size.width+"px");
      assert.ok(checkView.footerButtons.length===2&&
        checkView.footerButtons.every(button=>button.width>0&&button.height>=40),
        "Back and Print controls must remain tappable from Print check at "+size.width+"px");
      await previewNav.getByRole("button",{name:"Invoice",exact:true}).click();
    }
    const iframeBodyFocused=await page.frameLocator(".invoice-builder-print-preview iframe")
      .locator("body").evaluate(body=>{
        body.setAttribute("tabindex","-1");
        body.focus();
        return document.activeElement===body;
      });
    assert.equal(iframeBodyFocused,true,
      "the test must place keyboard focus inside the rendered invoice iframe before pressing Escape");
    await page.keyboard.press("Escape");
    await actualPreview.waitFor({state:"hidden"});
    const focusReturnedToOpener=await page.locator(".invoice-builder-preview-select button")
      .evaluate(button=>button===document.activeElement);
    assert.equal(focusReturnedToOpener,true,
      "closing Actual print with Escape must return keyboard focus to the Print check control that opened it");
    await page.close();
  }finally{
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
    fs.unlinkSync(fixtureJsPath);
    fs.unlinkSync(fixtureHtmlPath);
  }
});

test("Invoice print preview gates the real print action until required preview images finish loading",{
  timeout:240000
},async()=>{
  const port=4177;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const fixtureToken=""+process.pid+"-"+Date.now();
  const fixtureHtmlName="invoice-builder-print-readiness-"+fixtureToken+".html";
  const fixtureJsName="__invoice_builder_print_readiness_"+fixtureToken+".jsx";
  const fixtureHtmlPath=path.join(frontendDirectory,fixtureHtmlName);
  const fixtureJsPath=path.join(frontendDirectory,"src",fixtureJsName);
  const fixtureJs=`import React from "react";
import {createRoot} from "react-dom/client";
import InvoicePrintBuilder from "./components/InvoicePrintBuilder.jsx";
import {createInvoiceDesignTemplate} from "./utils/invoiceTemplateLibrary.js";
const template=createInvoiceDesignTemplate("print-readiness-fixture","modern-business");
const root=createRoot(document.getElementById("root"));
let latestDesign=null;
root.render(React.createElement(InvoicePrintBuilder,{
  design:{enabled:true,activeTemplateId:template.id,templates:[template]},
  onChange:next=>{latestDesign=next;},onSave:()=>{},onClose:()=>{}
}));
window.__invoiceBuilderPrintReadinessFixture={root,getLatestDesign:()=>latestDesign};
`;
  const fixtureHtml='<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invoice print readiness regression</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/'+fixtureJsName+'"></script></body></html>';
  const template=makeTemplate("A4","portrait");
  template.blocks=template.blocks.map(block=>block.id==="totals"?{...block,y:70,h:28}:block);
  template.background={
    type:"image",
    url:"data:image/png;base64,"+createSolidPng(2100,2970,237,244,249).toString("base64"),
    visible:true,
    locked:true
  };
  const {html,pages}=await renderInvoice(template,makeItems(1,{multilingual:true}));
  assert.equal(pages.length,1,"the print-readiness fixture should use a single physical invoice page");
  const pendingAssetPng=createSolidPng(640,480,237,244,249);
  const timeoutAssetPng=createSolidPng(640,480,237,244,249);
  let timeoutAssetRequestCount=0;
  const repairedReferencePng=createSolidPng(2100,2970,237,244,249);
  let requiredRasterShouldFail=true;
  let pendingAssetRequestStarted=false;
  let pendingAssetRequestReleased=false;
  let notifyPendingAssetRequestStarted=()=>{};
  const pendingAssetRequestStartedPromise=new Promise(resolve=>{
    notifyPendingAssetRequestStarted=resolve;
  });
  let imageServer=null;

  fs.writeFileSync(fixtureJsPath,fixtureJs,"utf8");
  fs.writeFileSync(fixtureHtmlPath,fixtureHtml,"utf8");
  let vite=null;
  let browser=null;
  try{
    imageServer=http.createServer((request,response)=>{
      const requestPath=new URL(request.url,"http://127.0.0.1").pathname;
      if(requestPath==="/invoice-readiness-pending.png"){
        pendingAssetRequestStarted=true;
        notifyPendingAssetRequestStarted();
        setTimeout(()=>{
          if(response.destroyed)return;
          pendingAssetRequestReleased=true;
          response.writeHead(200,{
            "content-type":"image/png",
            "cache-control":"no-store",
            "content-length":String(pendingAssetPng.length)
          });
          response.end(pendingAssetPng);
        },1800);
        return;
      }
      if(requestPath==="/invoice-readiness-timeout.png"){
        timeoutAssetRequestCount+=1;
        const responseDelayMs=timeoutAssetRequestCount===1?18000:0;
        setTimeout(()=>{
          if(response.destroyed)return;
          response.writeHead(200,{
            "content-type":"image/png",
            "cache-control":"no-store",
            "content-length":String(timeoutAssetPng.length)
          });
          response.end(timeoutAssetPng);
        },responseDelayMs);
        return;
      }
      if(requestPath==="/invoice-readiness-corrupt.png"){
        const invalidImageBytes=Buffer.from("This is not a valid PNG image.");
        response.writeHead(200,{
          "content-type":"image/png",
          "cache-control":"no-store",
          "content-length":String(invalidImageBytes.length)
        });
        response.end(invalidImageBytes);
        return;
      }
      if(requestPath==="/invoice-readiness-missing.pdf"){
        response.writeHead(404,{"content-type":"application/pdf","cache-control":"no-store"});
        response.end("Missing imported PDF reference");
        return;
      }
      if(requestPath==="/invoice-readiness-recoverable.png"){
        if(requiredRasterShouldFail){
          response.writeHead(404,{"content-type":"text/plain","cache-control":"no-store"});
          response.end("Required PDF raster is temporarily unavailable");
        }else{
          response.writeHead(200,{
            "content-type":"image/png",
            "cache-control":"no-store",
            "content-length":String(pendingAssetPng.length)
          });
          response.end(pendingAssetPng);
        }
        return;
      }
      if(requestPath==="/invoice-readiness-repaired.png"){
        response.writeHead(200,{
          "content-type":"image/png",
          "cache-control":"no-store",
          "content-length":String(repairedReferencePng.length)
        });
        response.end(repairedReferencePng);
        return;
      }
      response.writeHead(404,{"cache-control":"no-store"});
      response.end();
    });
    await new Promise((resolve,reject)=>{
      imageServer.once("error",reject);
      imageServer.listen(0,"127.0.0.1",resolve);
    });
    const assetServerUrl="http://127.0.0.1:"+imageServer.address().port;
    const pendingAssetUrl=assetServerUrl+"/invoice-readiness-pending.png";
    const timeoutAssetUrl=assetServerUrl+"/invoice-readiness-timeout.png";
    const missingPdfUrl=assetServerUrl+"/invoice-readiness-missing.pdf";
    const corruptRasterUrl=assetServerUrl+"/invoice-readiness-corrupt.png";
    const recoverableRasterUrl=assetServerUrl+"/invoice-readiness-recoverable.png";
    const repairedRasterUrl=assetServerUrl+"/invoice-readiness-repaired.png";
    const pdfFallbackTemplate={
      ...template,
      background:{
        type:"pdf",
        url:missingPdfUrl,
        pageNumber:1,
        visible:true,
        locked:true
      }
    };
    const {html:unpreparedPdfHtml}=await renderInvoice(
      pdfFallbackTemplate,makeItems(1,{multilingual:true})
    );
    const corruptRasterTemplate={
      ...pdfFallbackTemplate,
      background:{
        ...pdfFallbackTemplate.background,
        printImageUrl:corruptRasterUrl
      }
    };
    const {html:corruptRasterHtml}=await renderInvoice(
      corruptRasterTemplate,makeItems(1,{multilingual:true})
    );
    const repairedImageTemplate={
      ...template,
      background:{
        type:"image",
        url:repairedRasterUrl,
        pageNumber:1,
        visible:true,
        locked:true
      }
    };
    const {html:repairedImageHtml}=await renderInvoice(
      repairedImageTemplate,makeItems(1,{multilingual:true})
    );
    assert.match(unpreparedPdfHtml,/data-invoice-background-unprepared="true"/u,
      "the production EJS template must mark a PDF viewer fallback that has no printable raster companion");
    const delayedLazyImage='<img class="invoice-readiness-test-asset" loading="lazy" data-invoice-background-required="true" src="'+pendingAssetUrl+'" alt="" style="position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:1;pointer-events:none">';
    assert.ok(html.includes("</body>"),"the invoice renderer should return a complete document body");
    const previewHtml=html.replace("</body>",delayedLazyImage+"</body>");
    const stalledRequiredBackground='<div class="invoice-readiness-timeout-test-background" data-invoice-print-required="true" style="position:absolute;left:0;top:0;width:1px;height:1px;opacity:1;background-image:url(\''+timeoutAssetUrl+'\')"></div>';
    const timeoutPreviewHtml=html.replace(
      '<div class="design-content-area">',
      stalledRequiredBackground+'<div class="design-content-area">'
    );
    assert.notEqual(timeoutPreviewHtml,html,
      "the timeout fixture must add a required CSS background inside the actual invoice sheet");
    let activePreviewHtml=previewHtml;
    assert.notEqual(previewHtml,html,"the fixture must include a required lazy image that the readiness checker has to load");

    vite=spawn(process.execPath,[
      path.join(frontendDirectory,"node_modules","vite","bin","vite.js"),
      "--host","127.0.0.1","--port",String(port),"--strictPort"
    ],{
      cwd:frontendDirectory,
      stdio:"ignore",
      env:{...process.env,VITE_API_URL:baseUrl}
    });
    browser=await launchPrintBrowser();
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({viewport:{width:1280,height:1600}});
    let samplePreviewRequests=0;
    await page.route("**/api/**",async route=>{
      const request=route.request();
      const pathname=new URL(request.url()).pathname;
      if(request.method()==="GET"&&pathname.endsWith("/api/invoice-config/preview-records")){
        await route.fulfill({
          status:200,
          contentType:"application/json",
          body:JSON.stringify({records:[]})
        });
        return;
      }
      if(request.method()==="POST"&&pathname.endsWith("/api/order/sample-invoice-preview")){
        samplePreviewRequests+=1;
        await route.fulfill({
          status:200,
          headers:{"content-type":"text/html; charset=utf-8"},
          body:activePreviewHtml
        });
        return;
      }
      if(request.method()==="POST"&&pathname.endsWith("/api/invoice-config/background")){
        await route.fulfill({
          status:200,
          contentType:"application/json",
          body:JSON.stringify({url:repairedRasterUrl,type:"image"})
        });
        return;
      }
      await route.fulfill({
        status:404,
        contentType:"application/json",
        body:JSON.stringify({message:"Unexpected API request in invoice print-readiness fixture"})
      });
    });

    await page.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    await page.waitForSelector(".invoice-builder-overlay");
    await page.waitForFunction(()=>{
      const button=Array.from(document.querySelectorAll("button"))
        .find(candidate=>candidate.textContent.includes("Print check"));
      return Boolean(button&&!button.disabled);
    },null,{timeout:20000});

    const pendingImageRequest=page.waitForRequest(
      request=>request.url()===pendingAssetUrl,
      {timeout:20000}
    );
    await page.getByRole("button",{name:"Print check"}).click();
    const dialog=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await dialog.waitFor({state:"visible"});
    const printButton=dialog.locator("footer .btn-primary");

    await pendingImageRequest;
    await pendingAssetRequestStartedPromise;
    assert.equal(pendingAssetRequestStarted,true,
      "the print readiness checker should start loading the required lazy image");
    assert.equal(pendingAssetRequestReleased,false,
      "the delayed required image should still be in flight when print availability is checked");
    assert.equal(await printButton.isDisabled(),true,
      "the production print action must remain disabled while a required preview image is loading");
    assert.match(await printButton.innerText(),/Checking print/i,
      "the user-facing print action should clearly indicate that the browser check is still running");

    await page.waitForFunction(()=>{
      const button=document.querySelector(".invoice-builder-print-preview-dialog footer .btn-primary");
      return Boolean(button&&!button.disabled);
    },null,{timeout:8000}).catch(async waitError=>{
      const diagnostics=await dialog.evaluate(element=>{
        const frame=element.querySelector('iframe[title="Rendered invoice print preview"]');
        const previewDocument=frame?.contentDocument;
        const background=previewDocument?.querySelector(".design-background");
        const pendingAsset=previewDocument?.querySelector(".invoice-readiness-test-asset");
        const audit=element.querySelector(".invoice-builder-rendered-audit");
        const printAction=element.querySelector("footer .btn-primary");
        return {
          printButtonText:printAction?.innerText||"",
          printButtonDisabled:Boolean(printAction?.disabled),
          auditStatus:audit?.querySelector(".invoice-builder-rendered-audit-status")?.innerText||"",
          auditText:audit?.innerText||"",
          findings:Array.from(element.querySelectorAll(".invoice-builder-rendered-finding-copy")).map(issue=>({
            title:issue.querySelector("strong")?.innerText||"",
            detail:issue.querySelector("p")?.innerText||""
          })),
          previewError:element.querySelector(".invoice-builder-print-preview-error")?.innerText||"",
          background:{complete:Boolean(background?.complete),width:background?.naturalWidth||0,height:background?.naturalHeight||0},
          pendingAsset:{complete:Boolean(pendingAsset?.complete),width:pendingAsset?.naturalWidth||0,height:pendingAsset?.naturalHeight||0,loading:pendingAsset?.loading||""},
          fontStatus:previewDocument?.fonts?.status||"unavailable",
          pageCount:previewDocument?.querySelectorAll(".design-sheet").length||0
        };
      });
      throw new Error("Invoice preview did not unlock printing after the delayed image completed. "+JSON.stringify({
        diagnostics,
        pendingAssetRequestStarted,
        pendingAssetRequestReleased,
        samplePreviewRequests,
        originalError:String(waitError?.message||waitError)
      }));
    });
    assert.equal(samplePreviewRequests,1,
      "opening the actual print preview should request the sample invoice exactly once");
    assert.equal(pendingAssetRequestReleased,true,
      "the real print action must remain unavailable until the delayed image response finishes");
    assert.match(await printButton.innerText(),/Print sample/i,
      "the print action should become available after the required image and layout checks finish");
    const finalReadiness=await page.locator('iframe[title="Rendered invoice print preview"]').evaluate(frame=>{
      const documentRef=frame.contentDocument;
      const image=documentRef?.querySelector(".design-background");
      const pendingAsset=documentRef?.querySelector(".invoice-readiness-test-asset");
      return {
        backgroundLoaded:Boolean(image?.complete&&image?.naturalWidth===2100&&image?.naturalHeight===2970),
        requiredAssetLoaded:Boolean(pendingAsset?.complete&&pendingAsset?.naturalWidth===640&&pendingAsset?.naturalHeight===480),
        pageCount:documentRef?.querySelectorAll(".design-sheet").length||0
      };
    });
    assert.deepEqual(finalReadiness,{backgroundLoaded:true,requiredAssetLoaded:true,pageCount:1},
      "the print action must unlock only after the real preview background, delayed required image and page are ready");

    // A required reference that remains pending beyond the production 4-second
    // asset wait must be surfaced as critical and keep the real Print control disabled.
    await dialog.getByRole("button",{name:"Back to designer"}).click();
    activePreviewHtml=timeoutPreviewHtml;
    const timeoutAssetRequest=page.waitForRequest(
      request=>request.url()===timeoutAssetUrl,
      {timeout:20000}
    ).catch(async waitError=>{
      const diagnostics=await page.locator('iframe[title="Rendered invoice print preview"]').evaluate(frame=>{
        const documentRef=frame.contentDocument;
        const element=documentRef?.querySelector(".invoice-readiness-timeout-test-background");
        const style=element&&documentRef?.defaultView?.getComputedStyle?.(element);
        return {
          documentReadyState:documentRef?.readyState||"",
          sheetCount:documentRef?.querySelectorAll(".design-sheet").length||0,
          elementExists:Boolean(element),
          marker:element?.getAttribute("data-invoice-print-required")||"",
          inlineBackground:element?.style?.backgroundImage||"",
          computedBackground:style?.backgroundImage||"",
          display:style?.display||"",
          visibility:style?.visibility||"",
          opacity:style?.opacity||""
        };
      }).catch(error=>({diagnosticError:String(error?.message||error)}));
      throw new Error("The required CSS background request did not start. "+JSON.stringify({
        diagnostics,
        originalError:String(waitError?.message||waitError)
      }));
    });
    let timeoutAssetResponseCompleted=false;
    const timeoutAssetResponse=page.waitForResponse(response=>
      response.url()===timeoutAssetUrl&&response.status()===200,
      {timeout:30000}
    ).then(response=>{
      timeoutAssetResponseCompleted=true;
      return response;
    }).catch(error=>({
      responseError:String(error?.message||error)
    }));
    await page.getByRole("button",{name:"Print check"}).click();
    const timeoutDialog=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await timeoutDialog.waitFor({state:"visible"});
    await timeoutAssetRequest;
    const timeoutErrorBanner=timeoutDialog.locator(".invoice-builder-print-preview-error");
    const timeoutAudit=timeoutDialog.locator(".invoice-builder-rendered-audit");
    const timeoutState=await Promise.race([
      timeoutErrorBanner.waitFor({state:"visible",timeout:15000}).then(()=>"deadline").catch(()=>null),
      timeoutAudit.waitFor({state:"visible",timeout:15000}).then(()=>"audit").catch(()=>null)
    ]);
    assert.ok(timeoutState,"the preview must report either its parent load deadline or its asset readiness audit");
    if(timeoutState==="deadline"){
      assert.match(await timeoutErrorBanner.innerText(),
        /Critical: A required invoice design image is still loading/u,
        "the parent load deadline must identify the pending required design background");
      assert.equal(await timeoutErrorBanner.getByRole("button",{name:"Choose another reference"}).count(),1,
        "the parent load deadline must offer direct reference replacement");
    }else{
      const timeoutFinding=timeoutDialog.locator(".invoice-builder-rendered-finding-copy")
        .filter({hasText:"A required invoice design image is still loading"});
      await timeoutFinding.waitFor({state:"visible",timeout:5000});
    }
    assert.equal(timeoutAssetResponseCompleted,false,
      "the required background must still be pending when the timeout is reported");
    assert.equal(await timeoutDialog.locator("footer .btn-primary").isDisabled(),true,
      "a required image that exceeds the readiness timeout must keep Print disabled");
    assert.equal(await timeoutDialog.getByRole("button",{name:"Wait and recheck"}).count(),1,
      "a timed-out required background must offer one practical retry action");

    // Recheck after the image is actually available, rather than racing a
    // second 10-second audit against the controlled 18-second test response.
    const timeoutResponseResult=await timeoutAssetResponse;
    assert.equal(timeoutAssetResponseCompleted,true,
      "the required CSS background should finish loading after the timed-out audit");
    assert.equal(Boolean(timeoutResponseResult?.responseError),false,
      "the timeout fixture server should eventually return the prepared image");
    if(await timeoutDialog.getByRole("button",{name:"Wait and recheck"}).count()){
      await timeoutDialog.getByRole("button",{name:"Wait and recheck"}).click();
    }
    await page.waitForFunction(()=>{
      const button=document.querySelector(".invoice-builder-print-preview-dialog footer .btn-primary");
      return Boolean(button&&!button.disabled&&/Print sample/i.test(button.innerText));
    },null,{timeout:15000}).catch(async waitError=>{
      const diagnostics=await timeoutDialog.evaluate(dialog=>{
        const frame=dialog.querySelector('iframe[title="Rendered invoice print preview"]');
        const documentRef=frame?.contentDocument;
        const element=documentRef?.querySelector(".invoice-readiness-timeout-test-background");
        const button=dialog.querySelector("footer .btn-primary");
        return {
          printButtonText:button?.innerText||"",
          printButtonDisabled:Boolean(button?.disabled),
          previewError:dialog.querySelector(".invoice-builder-print-preview-error")?.innerText||"",
          auditText:dialog.querySelector(".invoice-builder-rendered-audit")?.innerText||"",
          imageSource:element?.style?.backgroundImage||"",
          computedBackground:element&&documentRef
            ?documentRef.defaultView?.getComputedStyle?.(element)?.backgroundImage||""
            :""
        };
      });
      throw new Error("The repaired required background did not restore print readiness after rechecking. "+JSON.stringify({
        diagnostics,
        timeoutAssetResponseCompleted,
        originalError:String(waitError?.message||waitError)
      }));
    });
    assert.equal(await timeoutDialog.locator("footer .btn-primary").isDisabled(),false,
      "once the timed-out image completes and is rechecked, print readiness must be restored");
    assert.equal(samplePreviewRequests,2,
      "the timeout scenario must use the same production preview endpoint as the delayed-asset scenario");

    // The production EJS fallback for an imported PDF without a prepared page
    // image must be a critical failure in the actual React print preview.
    await dialog.getByRole("button",{name:"Back to designer"}).click();
    activePreviewHtml=unpreparedPdfHtml;
    await page.getByRole("button",{name:"Print check"}).click();
    const pdfFallbackDialog=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await pdfFallbackDialog.waitFor({state:"visible"});
    await pdfFallbackDialog.locator(".invoice-builder-rendered-audit").waitFor({state:"visible",timeout:20000});
    const missingPdfFinding=pdfFallbackDialog.locator(".invoice-builder-rendered-finding-copy")
      .filter({hasText:"An imported PDF background is not ready to print"});
    await missingPdfFinding.waitFor({state:"visible"});
    assert.match(await missingPdfFinding.innerText(),/missing the print-ready page image/u,
      "the user must be told exactly why the original PDF viewer cannot be printed safely");
    assert.equal(await pdfFallbackDialog.locator("footer .btn-primary").isDisabled(),true,
      "the production print action must stay disabled when the PDF raster companion is missing");
    assert.equal(await pdfFallbackDialog.getByRole("button",{name:"Choose another reference"}).count(),1,
      "related background findings must share one clear reference replacement action");
    assert.equal(await pdfFallbackDialog.getByRole("button",{name:"Wait and recheck"}).count(),0,
      "a missing PDF raster cannot be repaired by waiting; the user must replace or re-import the reference");

    // HTTP 200 does not prove an image is valid. A corrupt PNG payload must
    // fail decoding and keep the actual preview's Print control disabled.
    assert.doesNotMatch(corruptRasterHtml,/data-invoice-background-unprepared="true"/u,
      "a PDF background with a raster URL must use an image element for decode verification");
    const corruptRasterResponse=page.waitForResponse(response=>
      response.url()===corruptRasterUrl&&response.status()===200,
      {timeout:20000}
    );
    await pdfFallbackDialog.getByRole("button",{name:"Back to designer"}).click();
    activePreviewHtml=corruptRasterHtml;
    await page.getByRole("button",{name:"Print check"}).click();
    const corruptRasterDialog=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await corruptRasterDialog.waitFor({state:"visible"});
    await corruptRasterResponse;
    await corruptRasterDialog.locator(".invoice-builder-rendered-audit").waitFor({state:"visible",timeout:20000});
    const corruptRasterFinding=corruptRasterDialog.locator(".invoice-builder-rendered-finding-copy")
      .filter({hasText:"The invoice reference background could not be loaded"});
    await corruptRasterFinding.waitFor({state:"visible"});
    assert.equal(await corruptRasterDialog.locator("footer .btn-primary").isDisabled(),true,
      "an HTTP 200 response containing corrupt image bytes must still block printing");
    assert.equal(await corruptRasterDialog.getByRole("button",{name:"Choose another reference"}).count(),1,
      "a corrupt required background must expose one direct replacement action");
    assert.equal(samplePreviewRequests,4,
      "the corrupt-image failure must use the actual production preview API");

    // An HTTP 404 for the prepared raster companion must also block printing.
    const brokenRasterTemplate={
      ...pdfFallbackTemplate,
      background:{
        ...pdfFallbackTemplate.background,
        printImageUrl:recoverableRasterUrl
      }
    };
    const {html:brokenRasterHtml}=await renderInvoice(
      brokenRasterTemplate,makeItems(1,{multilingual:true})
    );
    assert.doesNotMatch(brokenRasterHtml,/data-invoice-background-unprepared="true"/u,
      "a PDF background with a raster companion must use an image rather than the viewer fallback");
    const brokenRasterResponse=page.waitForResponse(response=>
      response.url().startsWith(recoverableRasterUrl)&&response.status()===404,
      {timeout:20000}
    );
    await corruptRasterDialog.getByRole("button",{name:"Back to designer"}).click();
    activePreviewHtml=brokenRasterHtml;
    await page.getByRole("button",{name:"Print check"}).click();
    const brokenRasterDialog=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await brokenRasterDialog.waitFor({state:"visible"});
    await brokenRasterResponse;
    await brokenRasterDialog.locator(".invoice-builder-rendered-audit").waitFor({state:"visible",timeout:20000});
    const brokenRasterFinding=brokenRasterDialog.locator(".invoice-builder-rendered-finding-copy")
      .filter({hasText:"The invoice reference background could not be loaded"});
    await brokenRasterFinding.waitFor({state:"visible"});
    assert.equal(await brokenRasterDialog.locator("footer .btn-primary").isDisabled(),true,
      "an HTTP 404 for a required PDF raster companion must block the real print action");
    assert.equal(await brokenRasterDialog.getByRole("button",{name:"Choose another reference"}).count(),1,
      "a failed required PDF raster image must offer one direct reference replacement action");
    assert.ok(await brokenRasterDialog.getByRole("button",{name:"Wait and recheck"}).isVisible(),
      "a failed required raster asset must offer a direct retry without changing invoice content");

    // Simulate the asset becoming available after repair, update only the image
    // resource (not invoice values), and run the visible production recheck action.
    requiredRasterShouldFail=false;
    await page.locator('iframe[title="Rendered invoice print preview"]').evaluate(async frame=>{
      const image=frame.contentDocument?.querySelector(".design-background");
      if(!image)throw new Error("The repaired PDF raster image is missing from the actual preview.");
      image.src=image.src+(image.src.includes("?")?"&":"?")+"after-repair=1";
      await image.decode();
    });
    await brokenRasterDialog.getByRole("button",{name:"Wait and recheck"}).click();
    await page.waitForFunction(()=>{
      const button=document.querySelector(".invoice-builder-print-preview-dialog footer .btn-primary");
      return Boolean(button&&!button.disabled&&/Print sample/i.test(button.innerText));
    },null,{timeout:15000});
    const repairedRasterState=await page.locator('iframe[title="Rendered invoice print preview"]').evaluate(frame=>{
      const image=frame.contentDocument?.querySelector(".design-background");
      return {
        loaded:Boolean(image?.complete&&image?.naturalWidth===640&&image?.naturalHeight===480),
        source:image?.currentSrc||image?.src||""
      };
    });
    assert.equal(repairedRasterState.loaded,true,
      "a repaired PDF raster companion must be verified before printing is restored");
    assert.match(repairedRasterState.source,/after-repair=1/u);
    assert.equal(await brokenRasterDialog.locator("footer .btn-primary").isDisabled(),false,
      "rechecking after asset repair must restore print readiness");

    // Closing and reopening must create a fresh audit, not preserve the
    // previous required-background error from the broken image response.
    await brokenRasterDialog.getByRole("button",{name:"Close print preview"}).click();
    await page.getByRole("button",{name:"Print check"}).click();
    const reopenedPreview=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await reopenedPreview.waitFor({state:"visible"});
    await reopenedPreview.locator(".invoice-builder-rendered-audit").waitFor({state:"visible",timeout:20000});
    await page.waitForFunction(()=>{
      const button=document.querySelector(".invoice-builder-print-preview-dialog footer .btn-primary");
      return Boolean(button&&!button.disabled&&/Print sample/i.test(button.innerText));
    },null,{timeout:15000});
    assert.equal(await reopenedPreview.locator(".invoice-builder-rendered-finding-copy")
      .filter({hasText:"The invoice reference background could not be loaded"}).count(),0,
      "reopening a repaired preview must not retain the previous failed-background finding");
    assert.equal(await reopenedPreview.locator("footer .btn-primary").isDisabled(),false,
      "a fresh preview audit must remain printable after the repaired background is verified");
    assert.equal(samplePreviewRequests,6,
      "reopening the repaired preview must request a fresh rendered invoice document");

    // Exercise the actual "Choose another reference" workflow with a real
    // browser file chooser and the builder's existing image-import handler.
    await reopenedPreview.getByRole("button",{name:"Back to designer"}).click();
    activePreviewHtml=unpreparedPdfHtml;
    await page.getByRole("button",{name:"Print check"}).click();
    const replaceReferencePreview=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await replaceReferencePreview.waitFor({state:"visible"});
    await replaceReferencePreview.locator(".invoice-builder-rendered-finding-copy")
      .filter({hasText:"An imported PDF background is not ready to print"})
      .waitFor({state:"visible"});
    const replacementFileChooserPromise=page.waitForEvent("filechooser");
    await replaceReferencePreview.getByRole("button",{name:"Choose another reference"}).first().click();
    const replacementFileChooser=await replacementFileChooserPromise;
    await replacementFileChooser.setFiles({
      name:"repaired-invoice-reference.png",
      mimeType:"image/png",
      buffer:repairedReferencePng
    });
    await page.waitForFunction(expectedUrl=>{
      const design=window.__invoiceBuilderPrintReadinessFixture?.getLatestDesign?.();
      return Boolean(design?.templates?.some(item=>
        item.background?.type==="image"&&item.background?.url===expectedUrl
      ));
    },repairedRasterUrl,{timeout:20000});
    await page.waitForFunction(()=>{
      const input=document.querySelector("#invoice-design-import");
      const summary=document.querySelector(".invoice-builder-import-menu summary");
      return Boolean(input&&input.value===""&&summary&&!/Importing/i.test(summary.innerText));
    },null,{timeout:20000});
    activePreviewHtml=repairedImageHtml;
    await page.getByRole("button",{name:"Print check"}).click();
    const replacedReferencePreview=page.getByRole("dialog",{name:"Sample invoice print preview"});
    await replacedReferencePreview.waitFor({state:"visible"});
    await replacedReferencePreview.locator(".invoice-builder-rendered-audit").waitFor({state:"visible",timeout:20000});
    await page.waitForFunction(()=>{
      const button=document.querySelector(".invoice-builder-print-preview-dialog footer .btn-primary");
      return Boolean(button&&!button.disabled&&/Print sample/i.test(button.innerText));
    },null,{timeout:15000}).catch(async waitError=>{
      const diagnostics=await replacedReferencePreview.evaluate(dialog=>{
        const frame=dialog.querySelector('iframe[title="Rendered invoice print preview"]');
        const documentRef=frame?.contentDocument;
        const image=documentRef?.querySelector(".design-background");
        const button=dialog.querySelector("footer .btn-primary");
        return {
          buttonText:button?.innerText||"",
          buttonDisabled:Boolean(button?.disabled),
          auditText:dialog.querySelector(".invoice-builder-rendered-audit")?.innerText||"",
          findings:Array.from(dialog.querySelectorAll(".invoice-builder-rendered-finding-copy")).map(issue=>({
            title:issue.querySelector("strong")?.innerText||"",
            detail:issue.querySelector("p")?.innerText||""
          })),
          previewError:dialog.querySelector(".invoice-builder-print-preview-error")?.innerText||"",
          background:{
            complete:Boolean(image?.complete),
            width:image?.naturalWidth||0,
            height:image?.naturalHeight||0,
            source:image?.currentSrc||image?.src||""
          }
        };
      });
      throw new Error("The imported replacement background did not become print-ready. "+JSON.stringify({
        diagnostics,
        design:await page.evaluate(()=>window.__invoiceBuilderPrintReadinessFixture?.getLatestDesign?.()||null),
        originalError:String(waitError?.message||waitError)
      }));
    });
    const replacedBackground=await page.locator('iframe[title="Rendered invoice print preview"]').evaluate(frame=>{
      const image=frame.contentDocument?.querySelector(".design-background");
      return {
        loaded:Boolean(image?.complete&&image?.naturalWidth===2100&&image?.naturalHeight===2970),
        source:image?.currentSrc||image?.src||""
      };
    });
    assert.equal(replacedBackground.loaded,true,
      "the reference selected through the real file picker must load in the replacement invoice preview");
    assert.match(replacedBackground.source,/invoice-readiness-repaired\.png/u);
    assert.equal(await replacedReferencePreview.locator("footer .btn-primary").isDisabled(),false,
      "replacing the broken background with a valid image must restore actual print readiness");
    assert.equal(samplePreviewRequests,8,
      "the real replacement workflow must render a fresh sample invoice after the upload completes");

    await page.close();
  }finally{
    if(browser)await browser.close();
    if(vite&&vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
    if(imageServer){
      await new Promise(resolve=>imageServer.close(()=>resolve()));
    }
    fs.rmSync(fixtureJsPath,{force:true});
    fs.rmSync(fixtureHtmlPath,{force:true});
  }
});

test("Sales Analytics reports failures inline and retries both required data sources",{
  timeout:180000
},async()=>{
  const port=4179;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const fixtureToken=""+process.pid+"-"+Date.now();
  const fixtureHtmlName="sales-analytics-retry-"+fixtureToken+".html";
  const fixtureJsName="__sales_analytics_retry_"+fixtureToken+".jsx";
  const fixtureHtmlPath=path.join(frontendDirectory,fixtureHtmlName);
  const fixtureJsPath=path.join(frontendDirectory,"src",fixtureJsName);
  const fixtureJs=`import React from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import SalesAnalytics from "./pages/SalesAnalytics.jsx";
const root=createRoot(document.getElementById("root"));
root.render(React.createElement(MemoryRouter,null,React.createElement(SalesAnalytics)));
window.__salesAnalyticsRetryFixture={root};
`;
  const fixtureHtml='<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Sales Analytics retry regression</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/'+fixtureJsName+'"></script></body></html>';
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  fs.writeFileSync(fixtureJsPath,fixtureJs,"utf8");
  fs.writeFileSync(fixtureHtmlPath,fixtureHtml,"utf8");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  const browser=await launchPrintBrowser();
  let salesRequests=0;
  let ordersRequests=0;
  let unexpectedDialog="";
  try{
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    const pageErrors=[];
    const consoleErrors=[];
    const observedRequests=[];
    page.on("pageerror",error=>pageErrors.push(error.message));
    page.on("console",message=>{if(message.type()==="error")consoleErrors.push(message.text());});
    page.on("request",request=>{
      if(request.url().includes("/api/"))observedRequests.push(request.url());
    });
    page.on("dialog",async dialog=>{
      unexpectedDialog=dialog.message();
      await dialog.dismiss();
    });
    await page.route("**/api/report-config",route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({widgets:[]})
    }));
    await page.route("**/api/order/sales-analytics",route=>{
      salesRequests+=1;
      return route.fulfill({
        status:503,contentType:"application/json",
        body:JSON.stringify({message:"Sales report service is temporarily unavailable."})
      });
    });
    await page.route("**/api/order/all-orders",route=>{
      ordersRequests+=1;
      return route.fulfill({
        status:503,contentType:"application/json",
        body:JSON.stringify({message:"Invoice list is temporarily unavailable."})
      });
    });

    await page.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    await page.waitForTimeout(1200);
    const diagnostic={
      bodyText:await page.locator("body").innerText(),
      pageErrors,
      consoleErrors,
      observedRequests,
      salesRequests,
      ordersRequests
    };
    const error=page.getByRole("alert").filter({
      hasText:/Sales report service is temporarily unavailable\.|Invoice list is temporarily unavailable\./
    });
    assert.ok(await error.count()>0,
      "Sales Analytics should mount and show its inline load error: "+JSON.stringify(diagnostic));
    await error.waitFor({state:"visible"});
    assert.equal(salesRequests,1,"the first report endpoint is requested once");
    assert.equal(ordersRequests,1,"the invoice list is requested as part of the same load");
    assert.ok(await page.getByRole("button",{name:"Try again"}).isVisible(),
      "the failed initial load gives the user an inline retry action");
    assert.equal(unexpectedDialog,"","report errors must not interrupt the user with a browser alert");

    const salesRetryResponse=page.waitForResponse(response=>
      response.url().includes("/api/order/sales-analytics")&&response.request().method()==="GET"
    );
    const ordersRetryResponse=page.waitForResponse(response=>
      response.url().includes("/api/order/all-orders")&&response.request().method()==="GET"
    );
    await page.getByRole("button",{name:"Try again"}).click();
    const [salesRetry,ordersRetry]=await Promise.all([salesRetryResponse,ordersRetryResponse]);
    assert.equal(salesRetry.status(),503);
    assert.equal(ordersRetry.status(),503);
    await error.waitFor({state:"visible"});
    assert.equal(salesRequests,2,"retry requests the sales summary again");
    assert.equal(ordersRequests,2,"retry also requests the invoice records again");
    assert.equal(unexpectedDialog,"","retry failures remain in the page");
    await page.close();
  }finally{
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
    fs.unlinkSync(fixtureJsPath);
    fs.unlinkSync(fixtureHtmlPath);
  }
});

test("Sales performance lead sources become readable cards on phones without horizontal scrolling",{
  timeout:180000
},async()=>{
  const port=4177;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const fixtureToken=""+process.pid+"-"+Date.now();
  const fixtureHtmlName="sales-performance-mobile-"+fixtureToken+".html";
  const fixtureJsName="__sales_performance_mobile_"+fixtureToken+".jsx";
  const fixtureHtmlPath=path.join(frontendDirectory,fixtureHtmlName);
  const fixtureJsPath=path.join(frontendDirectory,"src",fixtureJsName);
  const fixtureJs=`import React from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import SalesPerformance from "./pages/SalesPerformance.jsx";
const root=createRoot(document.getElementById("root"));
root.render(React.createElement(MemoryRouter,null,React.createElement(SalesPerformance)));
window.__salesPerformanceMobileFixture={root};
`;
  const fixtureHtml='<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Sales performance mobile regression</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/'+fixtureJsName+'"></script></body></html>';
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  fs.writeFileSync(fixtureJsPath,fixtureJs,"utf8");
  fs.writeFileSync(fixtureHtmlPath,fixtureHtml,"utf8");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  const browser=await launchPrintBrowser();
  try{
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.route("**/api/deals/performance**",route=>route.fulfill({
      status:200,
      contentType:"application/json",
      body:JSON.stringify({
        summary:{createdCount:5,createdValue:200000,wonCount:2,wonValue:80000,closedCount:4,winRate:50,pipelineValue:120000,pipelineCount:3,weightedForecast:60000,averageSalesCycleDays:12},
        comparison:{createdCountChange:0,wonCountChange:0,winRateChangePoints:0},
        range:{startAt:"2026-09-18T00:00:00.000Z",endAt:"2026-12-18T00:00:00.000Z",trendTimeframe:"monthly"},
        closedTrend:[],
        pipelineStages:[{key:"proposal",label:"Proposal",count:2,value:120000,weightedValue:60000,probability:50}],
        sources:[
          {source:"Referral Partner",leadCount:4,wonCount:2,winRate:50,wonValue:80000},
          {source:"Website",leadCount:3,wonCount:1,winRate:33.3,wonValue:30000}
        ],
        followUps:{
          dueCount:4,completedDueCount:2,openDueCount:2,overdueOpenCount:1,completedDuringPeriod:3,completionRate:50,
          customers:{completedDueCount:1,dueCount:2},
          opportunities:{completedDueCount:1,dueCount:2}
        }
      })
    }));
    await page.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    await page.locator(".sp-source-card").first().waitFor({state:"visible"});

    for(const width of [320,360,390,430]){
      await page.setViewportSize({width,height:844});
      const layout=await page.evaluate(()=>({
        viewport:innerWidth,
        documentWidth:document.documentElement.scrollWidth,
        bodyWidth:document.body.scrollWidth,
        tableDisplay:getComputedStyle(document.querySelector(".sp-table-wrap")).display,
        cardsDisplay:getComputedStyle(document.querySelector(".sp-source-cards")).display,
        cardWidth:document.querySelector(".sp-source-card")?.getBoundingClientRect().width||0,
        cardLabels:Array.from(document.querySelectorAll(".sp-source-card dt")).map(item=>item.textContent.trim())
      }));
      assert.ok(layout.documentWidth<=width+1,
        "Sales performance must not create horizontal page overflow at "+width+"px: "+JSON.stringify(layout));
      assert.ok(layout.bodyWidth<=width+1,
        "Sales performance body must fit the screen at "+width+"px: "+JSON.stringify(layout));
      assert.equal(layout.tableDisplay,"none",
        "the wide lead-source table must be hidden on a "+width+"px phone");
      assert.equal(layout.cardsDisplay,"grid",
        "lead sources must use readable cards on a "+width+"px phone");
      assert.ok(layout.cardWidth>0&&layout.cardWidth<=width-20,
        "each lead-source card must fit the phone screen at "+width+"px");
      assert.ok(["Opportunities","Won","Won value"].every(label=>layout.cardLabels.includes(label)),
        "mobile cards must retain all lead-source metrics");
    }

    await page.setViewportSize({width:1280,height:900});
    const desktop=await page.evaluate(()=>({
      tableDisplay:getComputedStyle(document.querySelector(".sp-table-wrap")).display,
      cardsDisplay:getComputedStyle(document.querySelector(".sp-source-cards")).display
    }));
    assert.notEqual(desktop.tableDisplay,"none","desktop users keep the full comparison table");
    assert.equal(desktop.cardsDisplay,"none","duplicate mobile cards stay hidden on desktop");
    await page.close();
  }finally{
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
    fs.unlinkSync(fixtureJsPath);
    fs.unlinkSync(fixtureHtmlPath);
  }
});

test("CRM opportunity list fits phones and keeps the optional Kanban board contained",{
  timeout:180000
},async()=>{
  const port=4178;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const fixtureToken=""+process.pid+"-"+Date.now();
  const fixtureHtmlName="deals-mobile-"+fixtureToken+".html";
  const fixtureJsName="__deals_mobile_"+fixtureToken+".jsx";
  const fixtureHtmlPath=path.join(frontendDirectory,fixtureHtmlName);
  const fixtureJsPath=path.join(frontendDirectory,"src",fixtureJsName);
  const fixtureJs=`import React from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import Deals from "./pages/Deals.jsx";
const root=createRoot(document.getElementById("root"));
root.render(React.createElement(MemoryRouter,null,React.createElement(Deals)));
window.__dealsMobileFixture={root};
`;
  const fixtureHtml='<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>CRM pipeline mobile regression</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/'+fixtureJsName+'"></script></body></html>';
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  fs.writeFileSync(fixtureJsPath,fixtureJs,"utf8");
  fs.writeFileSync(fixtureHtmlPath,fixtureHtml,"utf8");
// Keep mocked requests on the fixture origin; this layout test does not exercise CORS.
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:baseUrl}
  });
  const browser=await launchPrintBrowser();
  const installMocks=async page=>{
    await page.route(/\/api\/deals(?:\?.*)?$/,route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({deals:[
        {_id:"deal-1",title:"Supply contract renewal",clientId:null,contactName:"Shree Fabric Traders",value:125000,stageKey:"new-enquiry",status:"open",nextAction:"Share revised quotation",nextActionAt:"2026-12-20T10:00:00.000Z",expectedCloseDate:"2026-12-28T00:00:00.000Z",source:"Referral",updatedAt:"2026-12-17T08:00:00.000Z"},
        {_id:"deal-2",title:"Embroidery production order",clientId:null,contactName:"Aarav Apparel Works",value:84000,stageKey:"new-enquiry",status:"open",nextAction:"Call about samples",nextActionAt:"2026-12-19T10:00:00.000Z",expectedCloseDate:"2027-01-05T00:00:00.000Z",source:"WhatsApp",updatedAt:"2026-12-16T08:00:00.000Z"}
      ]})
    }));
    await page.route("**/api/deals/pipeline",route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({
        name:"Sales pipeline",stages:[
          {key:"new-enquiry",label:"New enquiry",outcome:"open",probability:20,order:0},
          {key:"won",label:"Won",outcome:"won",probability:100,order:1},
          {key:"lost",label:"Lost",outcome:"lost",probability:0,order:2}
        ]
      })
    }));
    await page.route("**/api/deals/summary",route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({openCount:2,pipelineValue:209000,weightedValue:41800,overdueCount:0,noNextActionCount:0})
    }));
  };
  try{
    await waitForHttp(baseUrl,vite);
    const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await installMocks(mobile);
    await mobile.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    await mobile.locator(".deals-list-row").first().waitFor({state:"visible"});
    assert.equal(await mobile.locator(".deals-view-toggle button[aria-label='List view']").getAttribute("class").then(value=>value.includes("is-active")),true,
      "the CRM should open on its readable list view on a phone");

    for(const width of [320,360,390,430]){
      await mobile.setViewportSize({width,height:844});
      const layout=await mobile.evaluate(()=>({
        documentWidth:document.documentElement.scrollWidth,
        bodyWidth:document.body.scrollWidth,
        listWidth:document.querySelector(".deals-list")?.getBoundingClientRect().width||0,
        rowWidth:document.querySelector(".deals-list-row")?.getBoundingClientRect().width||0,
        headerDisplay:getComputedStyle(document.querySelector(".deals-list-header")).display,
        rowMinWidth:getComputedStyle(document.querySelector(".deals-list-row")).minWidth,
        labels:Array.from(document.querySelectorAll(".deals-list-label")).map(item=>item.textContent.trim())
      }));
      assert.ok(layout.documentWidth<=width+1,
        "CRM list must not create horizontal page overflow at "+width+"px: "+JSON.stringify(layout));
      assert.ok(layout.bodyWidth<=width+1,
        "CRM page body must fit at "+width+"px: "+JSON.stringify(layout));
      assert.ok(layout.rowWidth>0&&layout.rowWidth<=width+1,
        "CRM opportunity cards must fit the phone viewport at "+width+"px: "+JSON.stringify(layout));
      assert.equal(layout.headerDisplay,"none","wide list headings are replaced by labelled cards on phones");
      assert.equal(layout.rowMinWidth,"0px","phone rows must not force a wide minimum width");
      assert.ok(["Customer","Stage","Value","Next step","Expected close"].every(label=>layout.labels.includes(label)),
        "each mobile opportunity card keeps its business details labelled");
    }

    await mobile.getByRole("button",{name:/All deals/}).click();
    await mobile.getByRole("button",{name:"Board view"}).click();
    const mobileBoard=await mobile.evaluate(()=>({
      documentWidth:document.documentElement.scrollWidth,
      bodyWidth:document.body.scrollWidth,
      viewport:innerWidth,
      boardLeft:document.querySelector(".deals-board-viewport")?.getBoundingClientRect().left||0,
      boardRight:document.querySelector(".deals-board-viewport")?.getBoundingClientRect().right||0,
      boardWidth:document.querySelector(".deals-board-viewport")?.getBoundingClientRect().width||0,
      boardScrollWidth:document.querySelector(".deals-board-viewport")?.scrollWidth||0,
      boardClientWidth:document.querySelector(".deals-board-viewport")?.clientWidth||0
    }));
    assert.ok(mobileBoard.documentWidth<=430+1&&mobileBoard.bodyWidth<=430+1,
      "the optional Kanban board's internal scroll must never widen the mobile page");
    assert.ok(mobileBoard.boardScrollWidth>mobileBoard.boardClientWidth,
      "the full board remains available through its own contained horizontal scroll");
    assert.ok(mobileBoard.boardRight<=mobileBoard.viewport+1,
      "the Kanban board container remains within the phone viewport: "+JSON.stringify(mobileBoard));
    await mobile.close();

    const desktop=await browser.newPage({viewport:{width:1280,height:900}});
    await installMocks(desktop);
    await desktop.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    await desktop.locator(".deals-stage-column").first().waitFor({state:"visible"});
    await desktop.getByRole("button",{name:/All deals/}).click();
    const desktopLayout=await desktop.evaluate(()=>({
      documentWidth:document.documentElement.scrollWidth,
      bodyWidth:document.body.scrollWidth,
      boardColumns:document.querySelectorAll(".deals-stage-column").length,
      activeBoard:document.querySelector(".deals-view-toggle button[aria-label='Board view']")?.classList.contains("is-active")
    }));
    assert.ok(desktopLayout.documentWidth<=1281&&desktopLayout.bodyWidth<=1281,
      "desktop pipeline should remain within the viewport");
    assert.equal(desktopLayout.activeBoard,true,"wide screens retain the full Kanban board as their default");
    assert.equal(desktopLayout.boardColumns,3,"desktop pipeline retains all open, won and lost columns when All is chosen");
    await desktop.close();
  }finally{
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
    fs.unlinkSync(fixtureJsPath);
    fs.unlinkSync(fixtureHtmlPath);
  }
});

test("Purchase detail line items remain readable on phones while desktop keeps the table",{
  timeout:180000
},async()=>{
  const port=4179;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const fixtureToken=""+process.pid+"-"+Date.now();
  const fixtureHtmlName="purchases-mobile-"+fixtureToken+".html";
  const fixtureJsName="__purchases_mobile_"+fixtureToken+".jsx";
  const fixtureHtmlPath=path.join(frontendDirectory,fixtureHtmlName);
  const fixtureJsPath=path.join(frontendDirectory,"src",fixtureJsName);
  const fixtureJs=`import React from "react";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import "./index.css";
import "./responsive.css";
import Purchases from "./pages/Purchases.jsx";
const root=createRoot(document.getElementById("root"));
root.render(React.createElement(MemoryRouter,{initialEntries:[window.location.pathname+window.location.search]},React.createElement(Purchases)));
window.__purchasesMobileFixture={root};
`;
  const fixtureHtml='<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Purchase detail mobile regression</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/'+fixtureJsName+'"></script></body></html>';
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  fs.writeFileSync(fixtureJsPath,fixtureJs,"utf8");
  fs.writeFileSync(fixtureHtmlPath,fixtureHtml,"utf8");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  const browser=await launchPrintBrowser();
  try{
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.route(/\/api\/purchases\/purchase-1(?:\?.*)?$/,route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({
        purchase:{
          _id:"purchase-1",purchaseNumber:"PUR-2026-001",supplierName:"Aarav Textile Supply",
          supplierId:"supplier-1",purchaseDate:"2026-12-01T00:00:00.000Z",
          supplierInvoiceNumber:"SUP-INV-208",status:"Received",grandTotal:4800,
          paidAmount:2000,dueAmount:2800,
          items:[
            {_id:"line-1",productId:"product-1",productName:"Premium cotton fabric",productCode:"FAB-CT-01",quantity:12,unit:"MTR",unitCost:250,totalAmount:3000},
            {_id:"line-2",productId:"product-2",productName:"Embroidery thread assorted colours",productCode:"THR-EM-02",quantity:20,unit:"PCS",unitCost:90,totalAmount:1800}
          ],
          payments:[{_id:"payment-1",paidAt:"2026-12-05T00:00:00.000Z",method:"UPI",reference:"UPI-208",amount:2000}]
        },
        movements:[]
      })
    }));
    await page.route(/\/api\/purchases(?:\?.*)?$/,route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({
        purchases:[],pagination:{page:1,pages:1,total:0},
        summary:{purchaseCount:0,totalPurchased:0,totalPaid:0,outstanding:0}
      })
    }));
    await page.route(/\/api\/suppliers(?:\?.*)?$/,route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({suppliers:[]})
    }));
    await page.route(/\/api\/products(?:\?.*)?$/,route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({products:[],pages:1,total:0})
    }));

    await page.goto(baseUrl+"/"+fixtureHtmlName+"?openPurchase=purchase-1",{waitUntil:"domcontentloaded"});
    await page.locator(".purchase-detail-modal").waitFor({state:"visible"});
    await page.locator(".purchase-detail-mobile-item").first().waitFor({state:"visible"});

    for(const width of [320,360,390,430]){
      await page.setViewportSize({width,height:844});
      const layout=await page.evaluate(()=>({
        viewport:innerWidth,
        screenWidth:screen.width,
        clientWidth:document.documentElement.clientWidth,
        visualViewportWidth:Math.round(window.visualViewport?.width||0),
        visualViewportScale:window.visualViewport?.scale||0,
        documentWidth:document.documentElement.scrollWidth,
        bodyWidth:document.body.scrollWidth,
        wideElements:Array.from(document.querySelectorAll("body *")).map(element=>{
          const rect=element.getBoundingClientRect();
          const style=getComputedStyle(element);
          return {
            tag:element.tagName,
            className:typeof element.className==="string"?element.className:"",
            id:element.id,
            left:Math.round(rect.left),
            right:Math.round(rect.right),
            width:Math.round(rect.width),
            scrollWidth:element.scrollWidth,
            minWidth:style.minWidth,
            widthStyle:style.width,
            whiteSpace:style.whiteSpace,
            display:style.display
          };
        }).filter(element=>element.width>0&&(element.width>=innerWidth-2||element.scrollWidth>element.width+2)).slice(0,24),
        tableDisplay:getComputedStyle(document.querySelector(".purchase-detail-table-wrap")).display,
        cardsDisplay:getComputedStyle(document.querySelector(".purchase-detail-mobile-items")).display,
        cardWidth:document.querySelector(".purchase-detail-mobile-item")?.getBoundingClientRect().width||0,
        metrics:Array.from(document.querySelectorAll(".purchase-detail-mobile-item-values span")).map(item=>item.textContent.trim()),
        totals:Array.from(document.querySelectorAll(".purchase-detail-mobile-item-heading>strong")).map(item=>item.textContent.trim()),
        headings:Array.from(document.querySelectorAll(".purchase-detail-mobile-item-heading .btn-link")).map(item=>item.textContent.trim())
      }));
      assert.ok(layout.documentWidth<=width+1&&layout.bodyWidth<=width+1,
        "purchase details must fit the screen without page-level horizontal scrolling at "+width+"px: "+JSON.stringify(layout));
      assert.equal(layout.tableDisplay,"none","the wide detail table is hidden on phones");
      assert.equal(layout.cardsDisplay,"grid","purchase line items appear as cards on phones");
      assert.ok(layout.cardWidth>0&&layout.cardWidth<=width+1,
        "each purchase item card must fit the phone viewport at "+width+"px");
      assert.ok(["Quantity","Rate"].every(label=>layout.metrics.includes(label))&&layout.totals.length===2&&layout.totals.every(Boolean),
        "purchase cards keep quantity, rate and total visible");
      assert.equal(layout.headings.length,2,"all received purchase items remain visible");
    }

    await page.setViewportSize({width:1280,height:900});
    const desktop=await page.evaluate(()=>({
      tableDisplay:getComputedStyle(document.querySelector(".purchase-detail-table-wrap")).display,
      cardsDisplay:getComputedStyle(document.querySelector(".purchase-detail-mobile-items")).display,
      rowCount:document.querySelectorAll(".purchase-detail-table tbody tr").length
    }));
    assert.notEqual(desktop.tableDisplay,"none","desktop users keep the purchase detail table");
    assert.equal(desktop.cardsDisplay,"none","mobile item cards stay hidden on desktop");
    assert.equal(desktop.rowCount,2,"desktop purchase table retains all line items");
    await page.close();
  }finally{
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
    fs.unlinkSync(fixtureJsPath);
    fs.unlinkSync(fixtureHtmlPath);
  }
});

test("Credit Note item editing uses labelled quantity cards on phones and the full table on desktop",{
  timeout:180000
},async()=>{
  const port=4179;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const fixtureToken=""+process.pid+"-"+Date.now();
  const fixtureHtmlName="credit-note-items-mobile-"+fixtureToken+".html";
  const fixtureJsName="__credit_note_items_mobile_"+fixtureToken+".jsx";
  const fixtureHtmlPath=path.join(frontendDirectory,fixtureHtmlName);
  const fixtureJsPath=path.join(frontendDirectory,"src",fixtureJsName);
  const fixtureJs=`import React from "react";
import "./index.css";
import "./responsive.css";
import {createRoot} from "react-dom/client";
import {MemoryRouter} from "react-router-dom";
import CreditNote from "./pages/CreditNote.jsx";
const root=createRoot(document.getElementById("root"));
root.render(React.createElement(MemoryRouter,{initialEntries:["/credit-notes?originalOrderId=order-1"]},React.createElement(CreditNote)));
window.__creditNoteMobileFixture={root};
`;
  const fixtureHtml='<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Credit Note item mobile regression</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/'+fixtureJsName+'"></script></body></html>';
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  fs.writeFileSync(fixtureJsPath,fixtureJs,"utf8");
  fs.writeFileSync(fixtureHtmlPath,fixtureHtml,"utf8");
  const vite=spawn(process.execPath,[viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  const browser=await launchPrintBrowser();
  const installMocks=async page=>{
    await page.route(/\/api\/credit-notes(?:\?.*)?$/,route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({
        creditNotes:[],pagination:{page:1,pages:1,total:0}
      })
    }));
    await page.route("**/api/profile",route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({companyName:"Sample Workshop",state:"Gujarat",stateCode:24})
    }));
    await page.route("**/api/form-config/creditnotes.form",route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({fields:[]})
    }));
    await page.route("**/api/credit-notes/available/order-1**",route=>route.fulfill({
      status:200,contentType:"application/json",body:JSON.stringify({
        order:{
          _id:"order-1",orderNumber:"INV-2026-001",orderDate:"2026-12-10T00:00:00.000Z",
          companyName:"Shree Fabric Traders",gstNumber:"24ABCDE1234F1Z5",State:"Gujarat",
          invoiceTotal:1050,roundOffFinalRevenue:1050,paidAmount:0,dueAmount:1050,
          remainingCreditTotal:1050,previouslyCreditedTotal:0,discountRate:0,taxPercentage:5
        },
        items:[
          {_id:"item-1",orderName:"Premium embroidered cotton fabric with custom finishing",designNumber:"EMB-208",hsnCode:"5208",qtyUnit:"PCS",quantity:10,billedQuantity:10,availableQuantity:10,previouslyCreditedQuantity:0,unitPrice:100,shortPcs:0},
          {_id:"item-2",orderName:"Printed textile lining material",designNumber:"LIN-104",hsnCode:"5903",qtyUnit:"MTR",quantity:0,MTR:25,billedQuantity:25,availableQuantity:25,previouslyCreditedQuantity:0,previouslyCreditedMTR:0,unitPrice:40,shortPcs:0}
        ]
      })
    }));
    await page.route("**/api/credit-notes/invoices/search**",route=>{
      const query=new URL(route.request().url()).searchParams.get("q")||"";
      const isThird=query.includes("003");
      const id=isThird?"order-3":"order-2";
      const number=isThird?"INV-2026-003":"INV-2026-002";
      return route.fulfill({
        status:200,contentType:"application/json",body:JSON.stringify({orders:[{
          _id:id,orderNumber:number,companyName:isThird?"Third Fabric Works":"Second Fabric Works",
          gstNumber:"24ABCDE1234F1Z5",orderDate:"2026-12-11T00:00:00.000Z",invoiceTotal:500
        }]})
      });
    });
    const followupInvoice=(id,number,customer,itemName)=>({
      order:{
        _id:id,orderNumber:number,orderDate:"2026-12-11T00:00:00.000Z",companyName:customer,
        gstNumber:"24ABCDE1234F1Z5",State:"Gujarat",invoiceTotal:500,roundOffFinalRevenue:500,
        paidAmount:0,dueAmount:500,remainingCreditTotal:500,previouslyCreditedTotal:0,
        discountRate:0,taxPercentage:5
      },
      items:[{
        _id:id+"-item",orderName:itemName,designNumber:"RACE-01",hsnCode:"5208",qtyUnit:"PCS",
        quantity:5,billedQuantity:5,availableQuantity:5,previouslyCreditedQuantity:0,
        unitPrice:100,shortPcs:0
      }]
    });
    await page.route("**/api/credit-notes/available/order-2**",async route=>{
      await new Promise(resolve=>setTimeout(resolve,800));
      await route.fulfill({
        status:200,contentType:"application/json",
        body:JSON.stringify(followupInvoice("order-2","INV-2026-002","Second Fabric Works","Stale second invoice fabric"))
      });
    });
    await page.route("**/api/credit-notes/available/order-3**",route=>route.fulfill({
      status:200,contentType:"application/json",
      body:JSON.stringify(followupInvoice("order-3","INV-2026-003","Third Fabric Works","Latest third invoice fabric"))
    }));
  };
  try{
    await waitForHttp(baseUrl,vite);
    const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await installMocks(mobile);
    const initialInvoiceResponse=mobile.waitForResponse(response=>
      response.request().method()==="GET"&&
      new URL(response.url()).pathname.endsWith("/api/credit-notes/available/order-1"),
      {timeout:60000}
    );
    await mobile.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    const initialResponse=await initialInvoiceResponse;
    assert.equal(initialResponse.ok(),true,
      "the initial Credit Note invoice request must succeed before checking its mobile item cards");
    const initialPayload=await initialResponse.json();
    assert.equal(initialPayload?.items?.length,2,
      "the initial Credit Note fixture must contain both creditable invoice rows");
    assert.equal(initialPayload?.items?.[0]?.orderName,
      "Premium embroidered cotton fabric with custom finishing");
    const cards=mobile.locator(".dynamic-table-mobile-cards");
    const mobileItemRows=cards.locator("tbody tr:not(.dynamic-table-empty-row)");
    await mobileItemRows.first().waitFor({state:"visible",timeout:60000});
    await mobileItemRows.filter({hasText:"Premium embroidered cotton fabric with custom finishing"})
      .waitFor({state:"visible",timeout:60000});

    for(const width of [320,360,390,430]){
      await mobile.setViewportSize({width,height:844});
      const layout=await mobile.evaluate(()=>({
        documentWidth:document.documentElement.scrollWidth,
        bodyWidth:document.body.scrollWidth,
        wrapperWidth:document.querySelector(".dynamic-table-mobile-cards")?.getBoundingClientRect().width||0,
        rowWidth:document.querySelector(".dynamic-table-mobile-cards tbody tr")?.getBoundingClientRect().width||0,
        cardDisplay:getComputedStyle(document.querySelector(".dynamic-table-mobile-cards tbody")).display,
        labels:Array.from(document.querySelectorAll(".dynamic-table-mobile-cards tbody tr:first-child td")).map(cell=>cell.dataset.label||"")
      }));
      assert.ok(layout.documentWidth<=width+1,
        "Credit Note editing must not cause horizontal page overflow at "+width+"px: "+JSON.stringify(layout));
      assert.ok(layout.bodyWidth<=width+1,
        "Credit Note body must fit the phone at "+width+"px: "+JSON.stringify(layout));
      assert.ok(layout.wrapperWidth>0&&layout.wrapperWidth<=width+1,
        "Credit Note item cards must use the available phone width at "+width+"px");
      assert.ok(layout.rowWidth>0&&layout.rowWidth<=layout.wrapperWidth+1,
        "each credit item must fit its card at "+width+"px: "+JSON.stringify(layout));
      assert.equal(layout.cardDisplay,"grid","creditable items must become real grid cards on phones");
      assert.ok(["Item","Credit Qty","Available","Tax","Total"].every(label=>layout.labels.includes(label)),
        "mobile cards keep the item identity, editable credit quantity and tax totals labelled");
    }

    const quantityInput=mobile.locator(".dynamic-table-mobile-cards tbody tr").first().locator("td[data-label='Credit Qty'] input");
    await quantityInput.fill("2");
    await assert.doesNotReject(async()=>quantityInput.evaluate(input=>{
      if(input.value!=="2")throw new Error("the mobile credit quantity control did not retain the entered value");
    }));
    assert.match(await mobile.locator(".dynamic-table-mobile-cards tbody tr").first().innerText(),/₹210\.00/,
      "the card still recalculates the credit line total after editing quantity");

    const invoiceSearch=mobile.getByPlaceholder("Search Invoice No., Client or GSTIN");
    await invoiceSearch.fill("INV-2026-002");
    const secondResult=mobile.locator(".invoice-search-menu button").filter({hasText:"INV-2026-002"});
    await secondResult.waitFor({state:"visible"});
    const secondRequest=mobile.waitForRequest(request=>request.url().includes("/api/credit-notes/available/order-2"));
    await secondResult.click();
    await secondRequest;

    await invoiceSearch.fill("INV-2026-003");
    const thirdResult=mobile.locator(".invoice-search-menu button").filter({hasText:"INV-2026-003"});
    await thirdResult.waitFor({state:"visible"});
    const thirdResponse=mobile.waitForResponse(response=>response.url().includes("/api/credit-notes/available/order-3")&&response.ok());
    await thirdResult.click();
    await thirdResponse;
    assert.equal(await invoiceSearch.inputValue(),"INV-2026-003",
      "the newest invoice selection should update the invoice link immediately");
    await mobile.waitForTimeout(900);
    assert.equal(await invoiceSearch.inputValue(),"INV-2026-003",
      "a slower previous invoice response must not replace the latest selected invoice");
    assert.match(await mobile.locator(".dynamic-table-mobile-cards tbody tr").first().innerText(),/Latest third invoice fabric/,
      "the credit item list must stay linked to the newest invoice");

    await mobile.close();

    const desktop=await browser.newPage({viewport:{width:1280,height:900}});
    await installMocks(desktop);
    const desktopInvoiceResponse=desktop.waitForResponse(response=>
      response.request().method()==="GET"&&
      new URL(response.url()).pathname.endsWith("/api/credit-notes/available/order-1"),
      {timeout:60000}
    );
    await desktop.goto(baseUrl+"/"+fixtureHtmlName,{waitUntil:"domcontentloaded"});
    const desktopInitialResponse=await desktopInvoiceResponse;
    assert.equal(desktopInitialResponse.ok(),true,
      "desktop Credit Note fixture must load its original invoice before checking the table layout");
    await desktop.locator(".dynamic-table-mobile-cards tbody tr:not(.dynamic-table-empty-row)")
      .first().waitFor({state:"visible",timeout:60000});
    const desktopLayout=await desktop.evaluate(()=>({
      pageWidth:document.documentElement.scrollWidth,
      wrapperWidth:document.querySelector(".dynamic-table-mobile-cards")?.getBoundingClientRect().width||0,
      tableDisplay:getComputedStyle(document.querySelector(".dynamic-table-mobile-cards table")).display,
      headerDisplay:getComputedStyle(document.querySelector(".dynamic-table-mobile-cards thead")).display
    }));
    assert.ok(desktopLayout.pageWidth<=1281,"desktop Credit Note page must not overflow");
    assert.equal(desktopLayout.tableDisplay,"table","desktop users keep the full credit item table");
    assert.notEqual(desktopLayout.headerDisplay,"none","desktop keeps the table column headings");
    await desktop.close();
  }finally{
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
    fs.unlinkSync(fixtureJsPath);
    fs.unlinkSync(fixtureHtmlPath);
  }
});

test("Chromium print output matches invoice page geometry across supported paper sizes and orientations",{
  timeout:180000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    for(const [pageSize,orientation] of [
      ["A4","portrait"],["A4","landscape"],
      ["A5","portrait"],["A5","landscape"],
      ["Letter","portrait"],["Letter","landscape"]
    ]){
      const template=makeTemplate(pageSize,orientation);
      const {html,pages}=await renderInvoice(template,makeItems(1));
      assert.equal(pages.length,1,pageSize+" "+orientation+" should be a single invoice page");

      await page.setContent(html,{waitUntil:"load"});
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>{
        const logo=document.querySelector('.design-block[data-block-type="logo"] img');
        return Boolean(logo&&logo.complete&&logo.naturalWidth>0);
      });

      const expected=pageSizesMm[pageSize];
      const expectedWidthMm=orientation==="landscape"?expected.height:expected.width;
      const expectedHeightMm=orientation==="landscape"?expected.width:expected.height;
      const dom=await page.evaluate(()=>{
        const sheet=document.querySelector(".design-sheet");
        const rect=sheet.getBoundingClientRect();
        const logo=sheet.querySelector('.design-block[data-block-type="logo"] img');
        const note=sheet.querySelector('#unused')||sheet.querySelector('[data-block-id="gujarati-note"]');
        const range=document.createRange();
        if(note)range.selectNodeContents(note);
        return {
          widthPx:rect.width,
          heightPx:rect.height,
          logoWidth:logo?.naturalWidth||0,
          logoHeight:logo?.naturalHeight||0,
          gujaratiText:note?.textContent||"",
          gujaratiFragments:range.getClientRects().length
        };
      });
      assert.ok(Math.abs(dom.widthPx-expectedWidthMm*96/25.4)<1.1,
        pageSize+" "+orientation+" screen page width should match its physical size");
      assert.ok(Math.abs(dom.heightPx-expectedHeightMm*96/25.4)<1.1,
        pageSize+" "+orientation+" screen page height should match its physical size");
      assert.ok(dom.logoWidth>0&&dom.logoHeight>0,"the actual rendered logo image should load");
      assert.match(dom.gujaratiText,/ગુજરાતી નોંધ/u);
      assert.ok(dom.gujaratiFragments>0,"Gujarati and English note text should produce browser layout fragments");

      await page.emulateMedia({media:"print"});
      const printCss=await page.evaluate(()=>{
        const sheet=document.querySelector(".design-sheet");
        const style=getComputedStyle(sheet);
        return {
          breakAfter:style.breakAfter,
          width:style.width,
          height:style.height
        };
      });
      assert.equal(printCss.breakAfter,"auto","the only/final invoice page must not force a trailing page break");
      assert.ok(printCss.width&&printCss.height);

      const pdf=await page.pdf({
        preferCSSPageSize:true,
        printBackground:true,
        displayHeaderFooter:false
      });
      assert.equal(countPdfPages(pdf),1,pageSize+" "+orientation+" PDF must contain exactly one page");
      const mediaBoxes=readAllMediaBoxes(pdf);
      assert.equal(mediaBoxes.length,1,pageSize+" "+orientation+" PDF must declare exactly one physical page box");
      const mediaBox=mediaBoxes[0];
      assert.ok(mediaBox,"the generated PDF should declare a physical page size");
      assert.ok(Math.abs(mediaBox.widthPt/72*25.4-expectedWidthMm)<0.5,
        pageSize+" "+orientation+" PDF width should match its paper size");
      assert.ok(Math.abs(mediaBox.heightPt/72*25.4-expectedHeightMm)<0.5,
        pageSize+" "+orientation+" PDF height should match its paper size");
      assertPdfCropBoxesMatchMediaBoxes(pdf,1,pageSize+" "+orientation+" invoice PDF");
      assertPdfPageTransformsAreIdentity(pdf,1,pageSize+" "+orientation+" invoice PDF");
      await page.emulateMedia({media:"screen"});
    }
    await page.close();
  }finally{
    await browser.close();
  }
});

test("Chromium preserves A4 and A5 physical page geometry when @page uses quarter-millimetre units", {
  timeout: 120000
}, async () => {
  const browser = await launchPrintBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
    const fixtures = [
      { pageSize: "A4", orientation: "portrait", size: "840q 1188Q", widthMm: 210, heightMm: 297 },
      { pageSize: "A5", orientation: "landscape", size: "840Q 592q", widthMm: 210, heightMm: 148 }
    ];

    for (const fixture of fixtures) {
      const { html, pages } = await renderInvoice(
        makeTemplate(fixture.pageSize, fixture.orientation),
        makeItems(1)
      );
      assert.equal(pages.length, 1, fixture.pageSize + " should remain one invoice page");
      assert.match(html, /<\/head>/i, "the invoice document must have a head for the print override");
      const printHtml = html.replace(
        /<\/head>/i,
        '<style id="quarter-millimetre-print-fixture">@page { size: ' +
          fixture.size + '; margin: 0; }</style></head>'
      );

      await page.setContent(printHtml, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => Array.from(document.querySelectorAll(".design-block img"))
        .every(image => image.complete && image.naturalWidth > 0));
      await page.emulateMedia({ media: "print" });

      const pdf = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
        displayHeaderFooter: false
      });
      assert.equal(countPdfPages(pdf), 1, fixture.pageSize + " " + fixture.orientation + " must print one page");
      const mediaBoxes = readAllMediaBoxes(pdf);
      assert.equal(mediaBoxes.length, 1, "the quarter-unit PDF must declare one physical page box");
      assert.ok(Math.abs(mediaBoxes[0].widthPt / 72 * 25.4 - fixture.widthMm) < 0.5,
        fixture.pageSize + " physical PDF width must remain correct when expressed in q units");
      assert.ok(Math.abs(mediaBoxes[0].heightPt / 72 * 25.4 - fixture.heightMm) < 0.5,
        fixture.pageSize + " physical PDF height must remain correct when expressed in q units");
      assertPdfCropBoxesMatchMediaBoxes(pdf, 1, fixture.pageSize + " quarter-unit invoice PDF");
      assertPdfPageTransformsAreIdentity(pdf, 1, fixture.pageSize + " quarter-unit invoice PDF");
    }
    await page.close();
  } finally {
    await browser.close();
  }
});

test("Browser-measured item-table header height matches pagination at larger selected fonts",{
  timeout:90000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const itemTable=template.blocks.find(block=>block.type==="items_table");
    itemTable.fontSize=24;
    itemTable.columns=[
      {key:"description",label:"Product description",width:20,visible:true,order:0},
      {key:"quantity",label:"Quantity",width:40,visible:true,order:1},
      {key:"amount",label:"Amount",width:40,visible:true,order:2}
    ];
    const {html,pages}=await renderInvoice(template,makeItems(1));
    assert.equal(pages.length,1,"the large-heading fixture should remain a single invoice page");
    const estimatedHeaderHeightMm=pages[0].estimatedHeaderHeightMm;
    assert.ok(estimatedHeaderHeightMm>=9,
      "pagination must reserve the 9 mm minimum row height for the table heading");

    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.emulateMedia({media:"print"});
    const rendered=await page.evaluate(()=>{
      const table=document.querySelector(".design-items table");
      const header=document.querySelector(".design-items thead tr");
      const firstCell=header?.querySelector("th");
      return {
        tableFontSize:table?getComputedStyle(table).fontSize:"",
        cellFontSize:firstCell?getComputedStyle(firstCell).fontSize:"",
        headerHeightPx:header?.getBoundingClientRect().height||0
      };
    });
    assert.equal(rendered.tableFontSize,"24px",
      "the printed item heading must inherit the selected table font size");
    assert.equal(rendered.cellFontSize,"24px");
    const renderedHeaderHeightMm=rendered.headerHeightPx*25.4/96;
    assert.ok(renderedHeaderHeightMm>=9,
      "the browser-rendered heading must respect the minimum physical row height");
    const allowedUnderestimateMm=Math.max(1.5,estimatedHeaderHeightMm*0.2);
    assert.ok(renderedHeaderHeightMm-estimatedHeaderHeightMm<=allowedUnderestimateMm,
      "pagination estimate must not materially underestimate the real browser heading height; "+JSON.stringify({
        estimatedHeaderHeightMm,
        renderedHeaderHeightMm,
        allowedUnderestimateMm
      }));
    await page.close();
  }finally{
    await browser.close();
  }
});

test("Chromium PDF pagination preserves item sequence, continuation headings and invoice totals",{
  timeout:180000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const items=makeItems(36,{longDescriptions:true,multilingual:true});
    const {html,pages}=await renderInvoice(template,items);
    assert.ok(pages.length>1,"the pagination fixture should exercise multiple invoice pages");

    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-block img"))
      .every(image=>image.complete&&image.naturalWidth>0));
    await page.emulateMedia({media:"print"});

    const rendered=await page.evaluate(()=>{
      const sheets=Array.from(document.querySelectorAll(".design-sheet"));
      return {
        pageCount:sheets.length,
        pageData:sheets.map(sheet=>{
          const rows=Array.from(sheet.querySelectorAll(".design-items tbody tr"));
          const captionTitle=sheet.querySelector(".design-item-caption-title");
          const captionMeta=sheet.querySelector(".design-item-caption-meta");
          const tableHeader=sheet.querySelector(".design-items thead");
          const totals=sheet.querySelector(".design-totals .grand b");
          return {
            itemNumbers:rows.map(row=>Number(row.getAttribute("data-item-number"))),
            headerVisible:Boolean(tableHeader&&tableHeader.getBoundingClientRect().height>0),
            headerDisplay:tableHeader?getComputedStyle(tableHeader).display:"",
            caption:[captionTitle?.textContent,captionMeta?.textContent].filter(Boolean).join(" ").replace(/\s+/gu," ").trim(),
            totalsText:totals?.textContent?.replace(/\s+/gu," ").trim()||"",
            breakAfter:getComputedStyle(sheet).breakAfter
          };
        }),
        invoiceNumber:document.querySelector('[data-block-id="invoice-no"]')?.textContent||"",
        businessName:document.querySelector('[data-block-id="business"]')?.textContent||""
      };
    });
    assert.equal(rendered.pageCount,pages.length);
    assert.match(rendered.invoiceNumber,/INV-PRINT-001/);
    assert.match(rendered.businessName,/Sample Business/);
    const itemNumbers=rendered.pageData.flatMap(pageData=>pageData.itemNumbers);
    assert.deepEqual(itemNumbers,items.map((item,index)=>index+1),
      "rendered rows across all printed sheets must preserve the saved item sequence");
    assert.ok(rendered.pageData.every(pageData=>pageData.headerVisible&&pageData.headerDisplay==="table-header-group"),
      "every continuation page should have a visible repeating table header");
    assert.ok(rendered.pageData.slice(1).every(pageData=>/continued/i.test(pageData.caption)),
      "continuation pages should identify their continued item section");
    assert.ok(rendered.pageData.slice(0,-1).every(pageData=>pageData.breakAfter==="page"),
      "every non-final invoice page should force a page break");
    assert.equal(rendered.pageData.at(-1).breakAfter,"auto",
      "the final invoice page should cancel the trailing page break");
    assert.ok(rendered.pageData.some(pageData=>/₹\s*236\.00/.test(pageData.totalsText)),
      "the rendered invoice grand total should remain unchanged");

    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),pages.length,
      "the Chromium-generated PDF page count must match the invoice page model");
    const mediaBoxes=readAllMediaBoxes(pdf);
    assert.ok(mediaBoxes.length>0,"the multipage PDF should declare its paper dimensions");
    assert.ok(mediaBoxes.length===1||mediaBoxes.length===pages.length,
      "the PDF should use one inherited paper box or one paper box per page");
    const expectedWidthPt=210/25.4*72;
    const expectedHeightPt=297/25.4*72;
    assert.ok(mediaBoxes.every(box=>
      Math.abs(box.widthPt-expectedWidthPt)<2&&Math.abs(box.heightPt-expectedHeightPt)<2
    ),"every physical page box in the multipage invoice PDF should remain A4 portrait");
    assertPdfCropBoxesMatchMediaBoxes(pdf,pages.length,"36-item multipage invoice PDF");
    assertPdfPageTransformsAreIdentity(pdf,pages.length,"36-item multipage invoice PDF");

    // Confirm the actual PDF preserves the planned row allocation on every
    // physical page. Checking only the HTML sheets and PDF page count cannot
    // detect a row omitted from, or shifted to, the wrong exported page.
    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(
      frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs"
    );
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const pdfLoadingTask=pdfjs.getDocument({
      data:new Uint8Array(pdf),
      useSystemFonts:true,
      isEvalSupported:false
    });
    const pdfDocument=await pdfLoadingTask.promise;
    try{
      assert.equal(pdfDocument.numPages,pages.length,
        "PDF.js must independently confirm the planned physical page count");
      const expectedPageItemNumbers=pages.map(invoicePage=>
        invoicePage.rows.map(row=>Number(row.itemNumber))
      );
      const extractedPageText=[];
      for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
        const pdfPage=await pdfDocument.getPage(pageNumber);
        const textContent=await pdfPage.getTextContent();
        assertPdfTextContentFitsPage(textContent,pdfPage.getViewport({scale:1}),pageNumber,
          "36-item multipage invoice PDF");
        const pageText=textContent.items.map(item=>String(item.str||"")).join(" ");
        extractedPageText.push(pageText);
        assert.ok(pageText.trim().length>0,
          "physical PDF page "+pageNumber+" must contain invoice text");
        const pageCharacters=Array.from(pageText);
        assert.ok(pageCharacters.some(character=>{
          const codePoint=character.codePointAt(0);
          return codePoint>=0x0A80&&codePoint<=0x0AFF;
        }),"the exported PDF page "+pageNumber+" must retain Gujarati item text");
        assert.ok(pageCharacters.some(character=>{
          const codePoint=character.codePointAt(0);
          return codePoint>=0x0900&&codePoint<=0x097F;
        }),"the exported PDF page "+pageNumber+" must retain Devanagari item text");
        const printedItemNumbers=Array.from(
          pageText.matchAll(/#\s*(\d+)/gu),
          match=>Number(match[1])
        ).sort((left,right)=>left-right);
        assert.deepEqual(printedItemNumbers,
          expectedPageItemNumbers[pageNumber-1].slice().sort((left,right)=>left-right),
          "the exported PDF page "+pageNumber+" must contain exactly the item rows allocated to that page");
        assert.match(pageText,/ITEM DETAILS/i,
          "every exported item page must retain its item-table heading");
        if(pageNumber>1){
          assert.match(pageText,/CONTINUED/i,
            "every exported continuation page must retain its continued heading");
        }
        if(pageNumber===pdfDocument.numPages){
          assert.match(pageText,/236\.00/,
            "the exported final page must contain the invoice grand total");
        }else{
          assert.doesNotMatch(pageText,/236\.00/,
            "invoice totals must not leak onto a non-final physical PDF page");
        }
      }
      const combinedItemNumbers=extractedPageText.flatMap(pageText=>
        Array.from(pageText.matchAll(/#\s*(\d+)/gu),match=>Number(match[1]))
      );
      assert.deepEqual(combinedItemNumbers,items.map((item,index)=>index+1),
        "the physical PDF must preserve every invoice item exactly once and in order across all pages");
    }finally{
      await pdfDocument.destroy();
    }
    await page.close();
  }finally{
    await browser.close();
  }
});

test("Chromium PDF keeps closing details on a separate page when no item fits the final reservation",{
  timeout:180000
},async()=>{
  const browserInstance=await launchPrintBrowser();
  try{
    const page=await browserInstance.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const itemTable=template.blocks.find(block=>block.id==="items");
    const totals=template.blocks.find(block=>block.id==="totals");
    itemTable.h=40;
    itemTable.fontSize=8;
    itemTable.tableCellPadding=3;
    itemTable.autoFitText=false;
    itemTable.columns=[{key:"description",label:"Description",width:100,visible:true}];
    totals.x=65;
    totals.y=20.5;
    totals.w=30;
    totals.h=15;
    const items=makeItems(1);
    const {html,pages}=await renderInvoice(template,items);
    assert.equal(pages.length,2,
      "the page model must separate the item row from a closing reservation that cannot hold it");
    assert.equal(pages[0].rows.length,1);
    assert.equal(pages[1].rows.length,0);
    assert.equal(pages[1].closingOnly,true);
    assert.equal(pages[0].blocks.some(block=>block.type==="totals"),false);
    assert.equal(pages[1].blocks.some(block=>block.type==="totals"),true);

    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet img"))
      .every(image=>image.complete&&image.naturalWidth>0));
    await page.emulateMedia({media:"print"});
    const rendered=await page.evaluate(()=>Array.from(document.querySelectorAll(".design-sheet")).map(sheet=>{
      const captionTitle=sheet.querySelector(".design-item-caption-title");
      const captionMeta=sheet.querySelector(".design-item-caption-meta");
      return {
        pageNumber:Number(sheet.getAttribute("data-page-number")),
        totalPages:Number(sheet.getAttribute("data-page-total-pages")),
        closingOnly:sheet.getAttribute("data-page-closing-only")==="true",
        firstItemNumber:Number(sheet.getAttribute("data-page-first-item")),
        lastItemNumber:Number(sheet.getAttribute("data-page-last-item")),
        captionTitle:captionTitle?.textContent?.replace(/\s+/gu," ").trim()||"",
        captionMeta:captionMeta?.textContent?.replace(/\s+/gu," ").trim()||"",
        itemNumbers:Array.from(sheet.querySelectorAll(".design-items tbody tr"))
          .map(row=>Number(row.getAttribute("data-item-number"))),
        hasItemTable:Boolean(sheet.querySelector(".design-items")),
        hasTotals:Boolean(sheet.querySelector(".design-totals .grand")),
        breakAfter:getComputedStyle(sheet).breakAfter
      };
    }));
    assert.equal(rendered.length,2,
      "the rendered invoice must contain exactly the item page and closing-only page");
    assert.deepEqual(rendered.map(sheet=>sheet.itemNumbers),[[1],[]]);
    assert.deepEqual(rendered.map(sheet=>sheet.hasTotals),[false,true],
      "totals must not appear on the item page or disappear from the closing page");
    assert.deepEqual(rendered.map(sheet=>sheet.hasItemTable),[true,false],
      "the closing-only page must not create an empty item-table heading");
    assert.deepEqual(rendered.map(sheet=>sheet.closingOnly),[false,true]);
    assert.deepEqual(rendered.map(sheet=>sheet.firstItemNumber),[1,0],
      "the real EJS preview must use the zero sentinel for a closing page with no first item");
    assert.deepEqual(rendered.map(sheet=>sheet.lastItemNumber),[1,0],
      "the real EJS preview must use the zero sentinel for a closing page with no last item");
    assert.deepEqual(rendered.map(sheet=>sheet.pageNumber),[1,2]);
    assert.deepEqual(rendered.map(sheet=>sheet.totalPages),[2,2]);
    assert.equal(rendered[1].captionTitle,"INVOICE SUMMARY",
      "the closing-only page must use a summary heading instead of a continuation heading");
    assert.ok(rendered.every((sheet,index)=>sheet.captionMeta.includes("Page "+(index+1)+" of 2")),
      "both pages must expose the correct printed page counter");
    assert.equal(rendered[0].breakAfter,"page");
    assert.equal(rendered[1].breakAfter,"auto",
      "the closing-only page must not leave a trailing blank page");

    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),2,
      "the actual exported PDF must contain precisely two pages");

    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(
      frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs"
    );
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const pdfLoadingTask=pdfjs.getDocument({
      data:new Uint8Array(pdf),
      useSystemFonts:true,
      isEvalSupported:false
    });
    const pdfDocument=await pdfLoadingTask.promise;
    try{
      assert.equal(pdfDocument.numPages,2,
        "PDF.js must independently confirm the physical two-page export");
      const pageText=[];
      for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
        const pdfPage=await pdfDocument.getPage(pageNumber);
        const textContent=await pdfPage.getTextContent();
        assertPdfTextContentFitsPage(textContent,pdfPage.getViewport({scale:1}),pageNumber,
          "Closing-only invoice PDF");
        pageText.push(textContent.items.map(item=>String(item.str||"")).join(" ")
          .replace(/\s+/gu," ").trim());
      }
      assert.match(pageText[0],/Product 1/,
        "the first PDF page must contain the invoice item");
      assert.doesNotMatch(pageText[0],/236\.00/,
        "the first PDF page must not contain the totals section");
      assert.match(pageText[1],/INVOICE SUMMARY/i,
        "the second PDF page must carry the closing-only summary heading");
      assert.match(pageText[1],/Page 2 of 2/,
        "the second PDF page must carry its correct printed page counter");
      assert.match(pageText[1],/236\.00/,
        "the second PDF page must contain the invoice grand total");
    }finally{
      await pdfDocument.destroy();
    }
    await page.close();
  }finally{
    await browserInstance.close();
  }
});

test("Chromium repeats a locked invoice background on every multipage sheet without covering content",{
  timeout:180000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    // Keep the test's reference as a high-resolution raster asset and hide the
    // normal logo so each PDF page's image paint can be attributed to this
    // repeated background rather than an unrelated business image.
    const logoBlock=template.blocks.find(block=>block.id==="logo");
    if(logoBlock)logoBlock.visible=false;
    const referencePng=createSolidPng(2100,2970,237,244,249);
    template.background={
      type:"image",
      url:"data:image/png;base64,"+referencePng.toString("base64"),
      visible:true,
      locked:true
    };
    const items=makeItems(36,{longDescriptions:true,multilingual:true});
    const {html,pages}=await renderInvoice(template,items);
    assert.ok(pages.length>1,"the background fixture must exercise more than one printed sheet");
    await page.setContent(html,{waitUntil:"load"});
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet .design-background"))
      .every(image=>image.complete&&image.naturalWidth===2100&&image.naturalHeight===2970));
    await page.evaluate(()=>document.fonts.ready);
    await page.emulateMedia({media:"print"});
    const backgrounds=await page.evaluate(()=>Array.from(document.querySelectorAll(".design-sheet")).map(sheet=>{
      const image=sheet.querySelector(".design-background");
      const content=sheet.querySelector(".design-content-area");
      const sheetRect=sheet.getBoundingClientRect();
      const imageRect=image?.getBoundingClientRect();
      return {
        present:Boolean(image),
        loaded:Boolean(image?.complete&&image?.naturalWidth>0),
        naturalWidth:image?.naturalWidth||0,
        naturalHeight:image?.naturalHeight||0,
        zIndex:image?getComputedStyle(image).zIndex:"",
        contentZIndex:content?getComputedStyle(content).zIndex:"",
        fillsSheet:Boolean(imageRect)&&Math.abs(imageRect.width-sheetRect.width)<1&&Math.abs(imageRect.height-sheetRect.height)<1
      };
    }));
    assert.equal(backgrounds.length,pages.length,
      "the browser DOM must keep the same number of sheets as the invoice pagination model");
    assert.ok(backgrounds.every(background=>background.present&&background.loaded),
      "the locked reference image must repeat and load on every continuation sheet");
    assert.ok(backgrounds.every(background=>background.naturalWidth===2100&&background.naturalHeight===2970),
      "every page should use the same original reference asset");
    assert.ok(backgrounds.every(background=>background.fillsSheet),
      "the background element should align exactly to the physical page box on every sheet");
    assert.ok(backgrounds.every(background=>background.zIndex==="0"&&background.contentZIndex==="1"),
      "the reference must remain below invoice content on every continuation page");

    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),pages.length,
      "repeating the reference must not create extra pages or alter pagination");
    const mediaBoxes=readAllMediaBoxes(pdf);
    assert.ok(mediaBoxes.length===1||mediaBoxes.length===pages.length);
    const expectedWidthPt=210/25.4*72;
    const expectedHeightPt=297/25.4*72;
    assert.ok(mediaBoxes.every(box=>Math.abs(box.widthPt-expectedWidthPt)<2&&Math.abs(box.heightPt-expectedHeightPt)<2),
      "every PDF sheet with the repeated reference must remain A4 portrait");

    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(
      frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs"
    );
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const pdfLoadingTask=pdfjs.getDocument({
      data:new Uint8Array(pdf),
      useSystemFonts:true,
      isEvalSupported:false
    });
    const pdfDocument=await pdfLoadingTask.promise;
    try{
      assert.equal(pdfDocument.numPages,pages.length,
        "PDF.js must independently confirm every background page exists");
      const imagePaintOperators=new Set([
        "paintImageXObject",
        "paintInlineImageXObject",
        "paintImageXObjectRepeat",
        "paintImageMaskXObject",
        "paintImageMaskXObjectGroup"
      ].map(name=>pdfjs.OPS?.[name]).filter(Number.isInteger));
      assert.ok(imagePaintOperators.size>0,
        "the installed PDF.js version must expose image-paint operators for background verification");
      const renderedBackgrounds=[];
      let rasterDirectory=null;
      let rasterPdfPath=null;
      if(process.platform==="linux"){
        // The Ubuntu browser lane installs Poppler. Rasterizing the actual PDF
        // catches backgrounds that are embedded but clipped, white, or painted
        // above the invoice text—cases operator counts alone cannot detect.
        rasterDirectory=fs.mkdtempSync(path.join(os.tmpdir(),"billing-invoice-background-"));
        rasterPdfPath=path.join(rasterDirectory,"invoice.pdf");
        fs.writeFileSync(rasterPdfPath,pdf);
      }
      try{
        for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
          const pdfPage=await pdfDocument.getPage(pageNumber);
          const operators=await pdfPage.getOperatorList();
          const imagePaintCount=operators.fnArray.filter(operator=>
            imagePaintOperators.has(operator)
          ).length;
          assert.ok(imagePaintCount>0,
            "the exported PDF page "+pageNumber+" must contain its locked raster reference background");

          let rasterCheck=null;
          if(rasterDirectory){
            const outputPrefix=path.join(rasterDirectory,"page-"+pageNumber);
            execFileSync("pdftoppm",[
              "-f",String(pageNumber),
              "-l",String(pageNumber),
              "-r","72",
              "-singlefile",
              rasterPdfPath,
              outputPrefix
            ],{timeout:45000,maxBuffer:1024*1024});
            const raster=readPortablePixmap(fs.readFileSync(outputPrefix+".ppm"));
            const insetX=Math.max(3,Math.round(raster.width*0.02));
            const insetY=Math.max(3,Math.round(raster.height*0.02));
            const backgroundPoints=[
              [insetX,insetY],
              [raster.width-1-insetX,insetY],
              [insetX,raster.height-1-insetY],
              [raster.width-1-insetX,raster.height-1-insetY]
            ];
            for(const [x,y] of backgroundPoints){
              const actual=raster.pixelAt(x,y);
              const difference=actual.map((channel,index)=>Math.abs(channel-[237,244,249][index]));
              assert.ok(difference.every(value=>value<=8),
                "the actual PDF page "+pageNumber+" must visibly paint the locked reference color near every paper corner; "+
                JSON.stringify({x,y,actual,expected:[237,244,249]}));
            }

            const viewport=pdfPage.getViewport({scale:1});
            const textContent=await pdfPage.getTextContent();
            const textBounds=textContent.items
              .map(item=>getPdfTextItemPageBounds(item,viewport))
              .filter(Boolean);
            const scaleX=raster.width/viewport.width;
            const scaleY=raster.height/viewport.height;
            const textVisible=textBounds.some(bounds=>{
              const left=Math.max(0,Math.floor(bounds.left*scaleX)-2);
              const top=Math.max(0,Math.floor(bounds.top*scaleY)-2);
              const right=Math.min(raster.width-1,Math.ceil(bounds.right*scaleX)+2);
              const bottom=Math.min(raster.height-1,Math.ceil(bounds.bottom*scaleY)+2);
              for(let y=top;y<=bottom;y+=1){
                for(let x=left;x<=right;x+=1){
                  const [red,green,blue]=raster.pixelAt(x,y);
                  if(red<160&&green<160&&blue<160)return true;
                }
              }
              return false;
            });
            assert.ok(textVisible,
              "the actual PDF page "+pageNumber+" must retain visible dark invoice text above its reference background");
            rasterCheck={
              width:raster.width,
              height:raster.height,
              sampledPaperCorners:backgroundPoints.length,
              visibleText:textVisible
            };
          }
          renderedBackgrounds.push({pageNumber,imagePaintCount,rasterCheck});
        }
      }finally{
        if(rasterDirectory)fs.rmSync(rasterDirectory,{recursive:true,force:true});
      }
      assert.equal(renderedBackgrounds.length,pages.length);
    }finally{
      await pdfDocument.destroy();
    }
    await page.close();
  }finally{
    await browser.close();
  }
});

test("Chromium renders every built-in industry template with complete fields, item columns and unclipped page content",{
  timeout:240000
},async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const {getInvoiceTemplatePreviewData}=await import("../../frontend/src/utils/invoiceTemplatePreviewData.js");
  assert.equal(INVOICE_DESIGN_PRESETS.length,15,"the browser suite must cover the complete built-in template library");

  const browser=await launchPrintBrowser();
  try{
    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(
      frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs"
    );
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const page=await browser.newPage({viewport:{width:1400,height:1800}});
    const items=[
      {
        orderName:"Premium cotton fabric · navy blue",
        designNumber:"TX-240",
        hsnCode:"5208",
        quantity:1,
        qtyUnit:"PCS",
        unitPrice:100,
        shortPcs:0,
        cut:5.5,
        MTR:5.5
      },
      {
        orderName:"Printed textile roll · floral pattern",
        designNumber:"TX-318",
        hsnCode:"5407",
        quantity:1,
        qtyUnit:"PCS",
        unitPrice:100,
        shortPcs:0,
        cut:4.8,
        MTR:4.8
      }
    ];

    for(const preset of INVOICE_DESIGN_PRESETS){
      const sample=getInvoiceTemplatePreviewData(preset.key,new Date(2026,11,14,12,0,0));
      const template=createInvoiceDesignTemplate("browser-preset-"+preset.key,preset.key);
      assert.equal(template.templateKey,preset.key,preset.name+" should create its selected preset");
      assert.equal(template.pageSize,preset.pageSize,preset.name+" should preserve its paper size");
      assert.equal(template.orientation,preset.orientation,preset.name+" should preserve its orientation");

      const pages=buildInvoiceDesignPages(template,items,{
        itemColumns:baseConfig.itemColumns,
        discountRate:0
      });
      assert.equal(pages.length,1,preset.name+" sample invoice should fit on one designed sheet");

      const invoiceConfig={
        ...baseConfig,
        pageSize:template.pageSize,
        invoiceTitle:"TAX INVOICE",
        design:{enabled:true,activeTemplateId:template.id,templates:[template]}
      };
      const presetLocals={
        ...locals,
        profileCompanyName:sample.fields.company_name,
        profileCompanyAddress:sample.fields.company_address,
        profileGstNumber:sample.fields.company_gstin,
        profileEmailAddress:sample.fields.company_email,
        profilePhoneNumber1:sample.fields.company_phone,
        profileBankName:"Sample Bank",
        profileAccountNo:"123456",
        profileBranchName:"",
        profileIfsc:"BANK0001",
        clientCompanyName:sample.fields.customer_name,
        clientAddress:sample.fields.customer_address,
        clientPhoneNumber:sample.fields.customer_phone,
        clientGstNumber:sample.fields.customer_gstin,
        clientState:sample.fields.customer_state,
        clientChallanNumber:sample.fields.challan_no||"CH-001",
        ewayBillNo:sample.fields.eway_bill||"",
        orderNumber:sample.fields.invoice_no,
        createdAt:sample.fields.invoice_date,
        dueDate:sample.fields.due_date,
        subOrders:items,
        invoiceConfig,
        invoicePages:pages,
        orderSubTotal:200,
        orderTotalCost:200,
        orderDisRate:0,
        orderDiscountAmount:0,
        orderTax:9,
        orderTaxAmount:9,
        orderIgstTax:0,
        orderIgstTaxAmount:0,
        orderFinalRevenue:236,
        orderFinalRevenueRoundOff:0,
        orderFinalRevenueAfterRoundOff:236,
        orderFinalRevenueInWords:"Two hundred thirty six only",
        orderPaidAmount:50,
        dueAmount:186
      };
      const html=await ejs.renderFile(templatePath,presetLocals);

      await page.setContent(html,{waitUntil:"load"});
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet img"))
        .every(image=>image.complete&&image.naturalWidth>0));
      // Measure actual print-media text fragments: scroll dimensions alone can
      // miss glyphs clipped by nested spans or overflow-hidden containers.
      await page.emulateMedia({media:"print"});

      const rendered=await page.evaluate(()=>{
        const sheet=document.querySelector(".design-sheet");
        const sheetRect=sheet.getBoundingClientRect();
        const logo=sheet.querySelector('.design-block[data-block-type="logo"] img');
        const table=sheet.querySelector(".design-items table");
        const rows=Array.from(sheet.querySelectorAll(".design-items tbody tr"));
        const headings=Array.from(sheet.querySelectorAll(".design-items thead th"))
          .map(cell=>cell.textContent.replace(/\s+/gu," ").trim());
        const visibleTextBlocks=Array.from(sheet.querySelectorAll(
          '.design-block[data-block-type="field"],.design-block[data-block-type="text"]'
        ));
        const overflowingText=visibleTextBlocks
          .filter(block=>block.scrollWidth>block.clientWidth+1||block.scrollHeight>block.clientHeight+1)
          .map(block=>block.getAttribute("data-block-id"));
        const overflowingTextFragments=visibleTextBlocks.flatMap(block=>{
          const bounds=block.getBoundingClientRect();
          const range=document.createRange();
          range.selectNodeContents(block);
          return Array.from(range.getClientRects())
            .filter(rect=>rect.width>0&&rect.height>0&&(
              rect.left<bounds.left-1.5||rect.top<bounds.top-1.5||
              rect.right>bounds.right+1.5||rect.bottom>bounds.bottom+1.5
            ))
            .map(rect=>({
              blockId:block.getAttribute("data-block-id"),
              text:block.textContent.replace(/\s+/gu," ").trim().slice(0,90),
              left:Number((rect.left-bounds.left).toFixed(2)),
              top:Number((rect.top-bounds.top).toFixed(2)),
              right:Number((rect.right-bounds.right).toFixed(2)),
              bottom:Number((rect.bottom-bounds.bottom).toFixed(2))
            }));
        });

        // Compare actual painted text fragments from distinct blocks. Bounding
        // boxes alone create false positives for empty fields and containers;
        // intersecting glyph rectangles identify visible text collisions.
        const textCollisionBlocks=[
          ...visibleTextBlocks,
          ...Array.from(sheet.querySelectorAll('.design-block[data-block-type="totals"]'))
        ];
        const textFragments=textCollisionBlocks.flatMap(block=>{
          const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
          const fragments=[];
          let textNode;
          while((textNode=walker.nextNode())){
            const text=String(textNode.nodeValue||"").replace(/\s+/gu," ").trim();
            if(!text)continue;
            const range=document.createRange();
            range.selectNodeContents(textNode);
            Array.from(range.getClientRects())
              .filter(rect=>rect.width>0&&rect.height>0)
              .forEach(rect=>fragments.push({
                blockId:block.getAttribute("data-block-id"),
                text:text.slice(0,70),
                left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom
              }));
          }
          return fragments;
        });
        const textCollisions=[];
        for(let firstIndex=0;firstIndex<textFragments.length;firstIndex+=1){
          const first=textFragments[firstIndex];
          for(let secondIndex=firstIndex+1;secondIndex<textFragments.length;secondIndex+=1){
            const second=textFragments[secondIndex];
            if(first.blockId===second.blockId)continue;
            const overlapWidth=Math.min(first.right,second.right)-Math.max(first.left,second.left);
            const overlapHeight=Math.min(first.bottom,second.bottom)-Math.max(first.top,second.top);
            if(overlapWidth>1&&overlapHeight>1&&overlapWidth*overlapHeight>4){
              textCollisions.push({
                firstBlock:first.blockId,
                secondBlock:second.blockId,
                firstText:first.text,
                secondText:second.text,
                firstTop:Number(first.top.toFixed(2)),
                firstBottom:Number(first.bottom.toFixed(2)),
                secondTop:Number(second.top.toFixed(2)),
                secondBottom:Number(second.bottom.toFixed(2)),
                overlapWidth:Number(overlapWidth.toFixed(2)),
                overlapHeight:Number(overlapHeight.toFixed(2))
              });
            }
          }
        }
        return {
          widthPx:sheetRect.width,
          heightPx:sheetRect.height,
          pageNumber:sheet.getAttribute("data-page-number"),
          pageTotal:sheet.getAttribute("data-page-total-pages"),
          invoiceNumber:sheet.querySelector('[data-block-id="invoice-number"],[data-block-id="invoice-no"]')?.textContent||"",
          companyName:sheet.querySelector('[data-block-id="company-name"]')?.textContent||"",
          customerName:sheet.querySelector('[data-block-id="customer-name"]')?.textContent||"",
          headings,
          rowNumbers:rows.map(row=>Number(row.getAttribute("data-item-number"))),
          logoLoaded:Boolean(logo&&logo.naturalWidth>0&&logo.naturalHeight>0),
          tableVisible:Boolean(table&&table.getBoundingClientRect().width>0&&table.getBoundingClientRect().height>0),
          totalText:sheet.querySelector(".design-totals .grand b")?.textContent?.replace(/\s+/gu," ").trim()||"",
          totalsText:sheet.querySelector(".design-totals")?.textContent?.replace(/\s+/gu," ").trim()||"",
          overflowingText,
          overflowingTextFragments,
          textCollisions,
          fontFallbackStack:getComputedStyle(sheet.querySelector('[data-block-id="company-name"]')||sheet).fontFamily
        };
      });

      const dimensions=pageSizesMm[preset.pageSize];
      const expectedWidthMm=preset.orientation==="landscape"?dimensions.height:dimensions.width;
      const expectedHeightMm=preset.orientation==="landscape"?dimensions.width:dimensions.height;
      assert.ok(Math.abs(rendered.widthPx-expectedWidthMm*96/25.4)<1.1,
        preset.name+" rendered sheet width must match its configured paper");
      assert.ok(Math.abs(rendered.heightPx-expectedHeightMm*96/25.4)<1.1,
        preset.name+" rendered sheet height must match its configured paper");
      assert.equal(rendered.pageNumber,"1",preset.name+" should show its first page");
      assert.equal(rendered.pageTotal,"1",preset.name+" should show its single-page total");
      assert.ok(rendered.invoiceNumber.includes(sample.fields.invoice_no),
        preset.name+" must render its sample invoice number");
      assert.ok(rendered.companyName.includes(sample.fields.company_name),
        preset.name+" must render the business name");
      assert.ok(rendered.customerName.includes(sample.fields.customer_name),
        preset.name+" must render the customer name");
      assert.deepEqual(rendered.rowNumbers,[1,2],
        preset.name+" must render every invoice row once and in order");
      assert.deepEqual(rendered.headings,preset.columns.map(column=>column.label),
        preset.name+" must render its own configured item columns in order");
      assert.equal(rendered.logoLoaded,true,preset.name+" must load the business logo");
      assert.equal(rendered.tableVisible,true,preset.name+" must display the item table");
      assert.equal(rendered.totalText,"₹ 236.00",
        preset.name+" must preserve the invoice total in the actual renderer");
      assert.match(rendered.totalsText,/Paid\s+₹\s*50\.00/u,
        preset.name+" must retain the received amount in the settlement summary");
      assert.match(rendered.totalsText,/Due\s+₹\s*186\.00/u,
        preset.name+" must retain the outstanding amount in the settlement summary");
      assert.deepEqual(rendered.overflowingText,[],
        preset.name+" must not overflow a clipped field or text block");
      assert.deepEqual(rendered.overflowingTextFragments,[],
        preset.name+" must keep every rendered text fragment inside its field bounds in print media");
      assert.deepEqual(rendered.textCollisions,[],
        preset.name+" must not print overlapping text from separate fields");
      assert.match(rendered.fontFallbackStack,/Noto Sans Gujarati/);
      assert.match(rendered.fontFallbackStack,/Noto Sans Devanagari/);

      const pdf=await page.pdf({
        preferCSSPageSize:true,
        printBackground:true,
        displayHeaderFooter:false
      });
      assert.equal(countPdfPages(pdf),1,preset.name+" must produce exactly one PDF page");
      const mediaBoxes=readAllMediaBoxes(pdf);
      assert.equal(mediaBoxes.length,1,preset.name+" PDF must declare exactly one physical page box");
      const mediaBox=mediaBoxes[0];
      assert.ok(mediaBox,preset.name+" PDF must declare a physical page size");
      assert.ok(Math.abs(mediaBox.widthPt/72*25.4-expectedWidthMm)<1.3,
        preset.name+" PDF width must match its paper");
      assert.ok(Math.abs(mediaBox.heightPt/72*25.4-expectedHeightMm)<1.3,
        preset.name+" PDF height must match its paper");
      assertPdfCropBoxesMatchMediaBoxes(pdf,1,preset.name+" single-page PDF");
      assertPdfPageTransformsAreIdentity(pdf,1,preset.name+" single-page PDF");
      const pdfTask=pdfjs.getDocument({
        data:new Uint8Array(pdf),
        useSystemFonts:true,
        isEvalSupported:false
      });
      const pdfDocument=await pdfTask.promise;
      try{
        assert.equal(pdfDocument.numPages,1,preset.name+" PDF.js must confirm the one physical page");
        const pdfPage=await pdfDocument.getPage(1);
        const textContent=await pdfPage.getTextContent();
        const physicalTextAudit=assertPdfTextContentFitsPage(
          textContent,pdfPage.getViewport({scale:1}),1,preset.name+" built-in template PDF"
        );
        assert.ok(physicalTextAudit.measuredTextItemCount>0,
          preset.name+" exported PDF must contain independently measurable text");
        assert.equal(physicalTextAudit.unmeasuredTextItemCount,0,
          preset.name+" every non-empty exported PDF text item must have measurable physical bounds");
        assert.equal(physicalTextAudit.outsidePageTextItemCount,0,
          preset.name+" no exported PDF text item may extend beyond the physical paper");
      }finally{
        await pdfDocument.destroy();
      }
      await page.emulateMedia({media:"screen"});
    }
    await page.close();
  }finally{
    await browser.close();
  }
});


test("Print-media audit uses only visible invoice rows and visible repeating headings",{
  timeout:180000
},async()=>{
  const port=4180;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  const browser=await launchPrintBrowser();
  try{
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    await page.goto(baseUrl,{waitUntil:"domcontentloaded"});
    const template=makeTemplate("A4","portrait");
    const items=makeItems(4);
    const {html,pages}=await renderInvoice(template,items);
    assert.equal(pages.length,1,"the visibility fixture should fit on one page");
    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-block img"))
      .every(image=>image.complete&&image.naturalWidth>0));
    await page.emulateMedia({media:"print"});

    const measured=await page.evaluate(async()=>{
      const {measureRenderedInvoiceDocument,analyzeRenderedInvoiceMetrics}=await import(
        "/src/utils/invoiceRenderedPrintCheck.js"
      );
      const printRules=document.createElement("style");
      printRules.media="print";
      printRules.textContent=[
        ".design-sheet .design-items thead,",
        ".design-sheet .design-items thead th,",
        ".design-sheet .design-items tbody tr[data-item-number='2'],",
        ".design-sheet .design-items tbody tr[data-item-number='2'] th,",
        ".design-sheet .design-items tbody tr[data-item-number='2'] td,",
        ".design-sheet .design-items tbody tr[data-item-number='3'] {",
        "  visibility:hidden !important;",
        "}",
        ".design-sheet .design-items tbody tr[data-item-number='3'] td:first-child {",
        "  visibility:visible !important;",
        "}"
      ].join("\n");
      document.head.appendChild(printRules);
      const measurements=measureRenderedInvoiceDocument(document);
      const firstPage=measurements.pages[0];
      const tableBlock=firstPage.blocks.find(block=>block.type==="items_table");
      const report=analyzeRenderedInvoiceMetrics(measurements,{
        pageSize:"A4",orientation:"portrait"
      });
      const first={
        headerVisible:tableBlock?.headerVisible,
        rows:tableBlock?.rows.map(row=>({
          itemNumber:row.itemNumber,
          visible:row.visible,
          geometryAvailable:row.geometryAvailable,
          renderedFragmentCount:row.renderedFragmentCount
        }))||[],
        warnings:report.warnings.map(warning=>warning.id)
      };
      printRules.textContent+="\n.design-sheet .design-items thead th:first-child {\n"+
        "  visibility:visible !important;\n}";
      const restored=measureRenderedInvoiceDocument(document);
      const restoredBlock=restored.pages[0].blocks.find(block=>block.type==="items_table");
      return {
        first,
        restoredHeaderVisible:restoredBlock?.headerVisible,
        actualRowCount:document.querySelectorAll(".design-items tbody tr").length,
        printMediaActive:matchMedia("print").matches
      };
    });

    assert.equal(measured.printMediaActive,true,
      "the visibility checks must run with the browser's actual print media active");
    assert.equal(measured.actualRowCount,4,
      "the hidden rows must remain in the DOM so the audit must distinguish layout from print visibility");
    assert.equal(measured.first.headerVisible,false,
      "a repeating header hidden by print CSS must not be reported as visible");
    assert.deepEqual(measured.first.rows.map(row=>row.visible),[true,false,true,true],
      "a hidden row is excluded, while a visible cell can explicitly restore its row");
    assert.equal(measured.first.rows[1].geometryAvailable,false);
    assert.equal(measured.first.rows[1].renderedFragmentCount,0);
    assert.equal(measured.first.rows[2].visible,true,
      "a table cell that restores visibility remains part of the printed invoice");
    assert.ok(measured.first.warnings.includes("table-header-missing-1-items"),
      "the production print audit must warn when a repeating heading is actually hidden");
    assert.equal(measured.restoredHeaderVisible,true,
      "a heading cell that restores visibility must be counted as printed");

    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),1,
      "hidden-row and header visibility must not create an extra physical PDF page");
    if(process.platform!=="win32"){
      const extractedText=execFileSync("pdftotext",[
        "-enc","UTF-8","-raw","-","-"
      ],{
        input:Buffer.from(pdf),
        encoding:"utf8",
        maxBuffer:16*1024*1024
      });
      assert.ok(extractedText.includes("Product 1"),
        "the PDF must retain visible item descriptions");
      assert.ok(extractedText.includes("Product 4"),
        "the PDF must retain later visible item descriptions");
      assert.ok(!extractedText.includes("Product 2"),
        "the CSS-hidden item must be absent from the actual PDF text");
      assert.ok(extractedText.includes("Product 3"),
        "the description cell explicitly restored to visible must remain in the actual PDF");
    }
    const mediaBoxes=readAllMediaBoxes(pdf);
    assert.equal(mediaBoxes.length,1,"the visibility regression PDF must expose one physical page box");
    const mediaBox=mediaBoxes[0];
    assert.ok(mediaBox,"the visibility regression PDF should declare its physical paper size");
    assert.ok(Math.abs(mediaBox.widthPt-(210/25.4*72))<2);
    assert.ok(Math.abs(mediaBox.heightPt-(297/25.4*72))<2);
    assertPdfCropBoxesMatchMediaBoxes(pdf,1,"Visibility regression PDF");
    assertPdfPageTransformsAreIdentity(pdf,1,"Visibility regression PDF");
    await page.close();
  }finally{
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});


test("browser-measured page balancing improves the whole invoice without changing rows or closing details",{
  timeout:180000
},async()=>{
  const port=4185;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const vite=spawn(process.execPath,[
    path.join(frontendDirectory,"node_modules","vite","bin","vite.js"),
    "--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  let browser=null;
  try{
    await waitForHttp(baseUrl,vite);
    browser=await launchPrintBrowser();
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    await page.goto(baseUrl,{waitUntil:"domcontentloaded"});

    const template=makeTemplate("A4","portrait");
    const itemTable=template.blocks.find(block=>block.id==="items");
    itemTable.h=52;
    itemTable.autoFitText=false;
    const totalsBlock=template.blocks.find(block=>block.id==="totals");
    totalsBlock.h=18;
    const items=Array.from({length:16},(_,index)=>({
      orderName:"Product "+String(index+1).padStart(2,"0"),
      designNumber:"RB-"+String(index+1).padStart(3,"0"),
      hsnCode:"5208",
      quantity:1,
      qtyUnit:"PCS",
      unitPrice:100+(index*5),
      shortPcs:0
    }));
    const {html,pages}=await renderInvoice(template,items);
    assert.equal(pages.length,2,
      "the short-row fixture should create two item pages that can be balanced");
    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet img"))
      .every(image=>image.complete&&image.naturalWidth>0));
    await page.emulateMedia({media:"print"});

    const result=await page.evaluate(async()=>{
      const [
        {measureRenderedInvoiceDocument,analyzeRenderedInvoiceMetrics},
        {applyMeasuredPageRebalanceMoves,buildMeasuredPageRebalancePlan,hasMeasuredInvoicePageBalanceImproved,rollbackMeasuredPageRebalanceMoves},
        {analyzeInvoicePagination}
      ]=await Promise.all([
        import("/src/utils/invoiceRenderedPrintCheck.js"),
        import("/src/utils/invoicePaginationHints.js"),
        import("/src/utils/invoicePaginationHints.js")
      ]);
      // Create a controlled, print-safe height difference in the first page.
      // Increase two complete row boxes by 9 mm each; both remain below the
      // measured table capacity, so the audit still validates the whole invoice.
      const firstSheet=document.querySelector('.design-sheet[data-page-number="1"]');
      const firstPageRows=Array.from(firstSheet?.querySelectorAll(
        ".design-items tbody tr[data-item-number]"
      )||[]);
      if(firstPageRows.length<4){
        return {reason:"the first item page does not contain four rows for the measured spacing fixture"};
      }
      firstPageRows.slice(0,2).forEach(row=>{
        const currentHeight=row.getBoundingClientRect().height;
        row.style.height=(currentHeight+34)+"px";
      });
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      Array.from(document.querySelectorAll(".design-sheet")).forEach(sheet=>{
        const rows=Array.from(sheet.querySelectorAll(".design-items tbody tr[data-item-number]"));
        const measuredHeights=rows.map(row=>{
          const height=row.getBoundingClientRect().height*25.4/96;
          row.setAttribute("data-estimated-height-mm",height.toFixed(2));
          return height;
        });
        sheet.setAttribute("data-page-row-height-estimate-mm",
          measuredHeights.reduce((sum,height)=>sum+height,0).toFixed(2));
      });
      const beforeMeasurements=measureRenderedInvoiceDocument(document);
      const beforeAudit=analyzeRenderedInvoiceMetrics(beforeMeasurements,{
        pageSize:"A4",orientation:"portrait"
      });
      const plan=buildMeasuredPageRebalancePlan(beforeMeasurements.pages);
      const beforeRows=beforeMeasurements.pages.flatMap(page=>page.blocks
        .filter(block=>block.type==="items_table")
        .flatMap(block=>block.rows.filter(row=>row.visible).map(row=>row.itemNumber)));
      const sheets=Array.from(document.querySelectorAll(".design-sheet"));
      const pageByNumber=new Map(sheets.map((sheet,index)=>[
        Number(sheet.getAttribute("data-page-number"))||index+1,sheet
      ]));
      const getBody=sheet=>sheet?.querySelector(
        '.design-block[data-block-type="items_table"] .design-items tbody'
      );
      const getItemNumbers=body=>Array.from(body?.querySelectorAll("tr[data-item-number]")||[])
        .map(row=>Number(row.getAttribute("data-item-number")));
      const firstBody=getBody(pageByNumber.get(1));
      const secondBody=getBody(pageByNumber.get(2));
      const initialFirstItems=getItemNumbers(firstBody);
      const initialSecondItems=getItemNumbers(secondBody);
      const exerciseNativeRollback=(direction)=>{
        const sourceBody=direction==="forward"?firstBody:secondBody;
        const targetBody=direction==="forward"?secondBody:firstBody;
        const row=direction==="forward"?sourceBody?.lastElementChild:sourceBody?.firstElementChild;
        if(!row||!targetBody?.firstElementChild)return {complete:false,reason:"fixture row missing"};
        const originalNextSibling=row.nextSibling;
        if(direction==="forward")targetBody.insertBefore(row,targetBody.firstElementChild);
        else targetBody.appendChild(row);
        const rollback=rollbackMeasuredPageRebalanceMoves([{
          row,sourceBody,originalNextSibling
        }]);
        return {
          ...rollback,
          sourceItems:getItemNumbers(sourceBody),
          targetItems:getItemNumbers(targetBody)
        };
      };
      const forwardRollback=exerciseNativeRollback("forward");
      const backwardRollback=exerciseNativeRollback("backward");
      const nativeRollbackPreservedRows=
        forwardRollback.complete&&backwardRollback.complete&&
        JSON.stringify(getItemNumbers(firstBody))===JSON.stringify(initialFirstItems)&&
        JSON.stringify(getItemNumbers(secondBody))===JSON.stringify(initialSecondItems);
      const specialPageState=pages=>pages.map(page=>({
        pageNumber:page.pageNumber,
        closingOnly:page.closingOnly,
        expandedTableForItem:page.expandedTableForItem,
        itemCount:page.itemCount,
        firstItemNumber:page.firstItemNumber??null,
        lastItemNumber:page.lastItemNumber??null
      })).filter(page=>page.closingOnly||page.expandedTableForItem);
      const specialBefore=specialPageState(beforeAudit.pageLayouts);
      const readFinancialContent=()=>({
        rows:Array.from(document.querySelectorAll(
          ".design-sheet .design-items tbody tr[data-item-number]"
        )).map(row=>({
          itemNumber:Number(row.getAttribute("data-item-number")),
          text:row.textContent.replace(/\s+/gu," ").trim()
        })),
        totals:Array.from(document.querySelectorAll(".design-sheet"))
          .map((sheet,index)=>({
            pageNumber:Number(sheet.getAttribute("data-page-number"))||index+1,
            text:sheet.querySelector(".design-totals")?.textContent
              ?.replace(/\s+/gu," ").trim()||""
          })).filter(page=>page.text)
      });
      const financialContentBefore=readFinancialContent();
      const moveResult=applyMeasuredPageRebalanceMoves(document,plan.moves);
      if(!moveResult.complete||moveResult.appliedMoves.length!==plan.moves.length){
        const rollback=rollbackMeasuredPageRebalanceMoves(moveResult.appliedMoves);
        return {
          plan,beforeAudit,
          reason:moveResult.error?.message||"a measured boundary row no longer matched its preview DOM",
          rollbackComplete:rollback.complete
        };
      }
      const moveResults=plan.moves.map(move=>({
        itemNumber:Number(move.itemNumber),
        fromPageNumber:Number(move.fromPageNumber),
        toPageNumber:Number(move.toPageNumber)
      }));
      const updateSheetMetadata=sheet=>{
        const body=getBody(sheet);
        if(!body)return;
        const rows=Array.from(body.querySelectorAll("tr[data-item-number]"));
        const itemNumbers=rows.map(row=>Number(row.getAttribute("data-item-number")))
          .filter(Number.isFinite);
        const estimatedHeight=rows.reduce((sum,row)=>{
          const height=Number(row.getAttribute("data-estimated-height-mm"));
          return sum+(Number.isFinite(height)?Math.max(0,height):0);
        },0);
        sheet.setAttribute("data-page-item-count",String(rows.length));
        sheet.setAttribute("data-page-first-item",String(itemNumbers[0]||0));
        sheet.setAttribute("data-page-last-item",String(itemNumbers[itemNumbers.length-1]||0));
        sheet.setAttribute("data-page-row-height-estimate-mm",estimatedHeight.toFixed(2));
      };
      if(moveResults.length){
        const changedPageNumbers=new Set(moveResults.flatMap(move=>[
          move.fromPageNumber,move.toPageNumber
        ]));
        for(const pageNumber of changedPageNumbers){
          updateSheetMetadata(pageByNumber.get(pageNumber));
        }
      }
      await new Promise(resolve=>requestAnimationFrame(
        ()=>requestAnimationFrame(resolve)
      ));
      const afterMeasurements=measureRenderedInvoiceDocument(document);
      const afterAudit=analyzeRenderedInvoiceMetrics(afterMeasurements,{
        pageSize:"A4",orientation:"portrait"
      });
      const afterWarnings=[
        ...afterAudit.warnings,
        ...analyzeInvoicePagination(afterMeasurements.pages)
      ];
      const afterRows=afterMeasurements.pages.flatMap(page=>page.blocks
        .filter(block=>block.type==="items_table")
        .flatMap(block=>block.rows.filter(row=>row.visible).map(row=>row.itemNumber)));
      const itemOrderPreserved=JSON.stringify(afterRows)===
        JSON.stringify(Array.from({length:16},(_,index)=>index+1));
      const balanceImproved=hasMeasuredInvoicePageBalanceImproved(
        beforeAudit.pageLayouts,afterAudit.pageLayouts
      );
      const closingBefore=specialBefore;
      const closingAfter=specialPageState(afterAudit.pageLayouts);
      const financialContentAfter=readFinancialContent();
      const financialContentUnchanged=JSON.stringify(financialContentBefore)===
        JSON.stringify(financialContentAfter);
      const totalsPages=Array.from(document.querySelectorAll(".design-sheet"))
        .map((sheet,index)=>({
          pageNumber:Number(sheet.getAttribute("data-page-number"))||index+1,
          hasTotals:Boolean(sheet.querySelector(".design-totals .grand"))
        })).filter(page=>page.hasTotals);
      return {
        plannedPageCount:beforeMeasurements.pages.length,
        beforePageCount:beforeMeasurements.pages.length,
        afterPageCount:afterMeasurements.pages.length,
        beforeRows,afterRows,
        plan,moveResults,
        nativeRollbackPreservedRows,forwardRollback,backwardRollback,
        beforeAuditHasErrors:beforeAudit.hasErrors,
        beforeAuditErrors:beforeAudit.warnings.filter(issue=>issue.severity==="error")
          .map(issue=>({id:issue.id,title:issue.title,pageNumber:issue.pageNumber,blockId:issue.blockId,detail:issue.detail})),
        afterHasErrors:afterWarnings.some(issue=>issue.severity==="error"),
        itemOrderPreserved,
        balanceImproved,
        closingBefore,closingAfter,
        financialContentBefore,financialContentAfter,financialContentUnchanged,
        totalsPages,
        beforePageLayouts:beforeAudit.pageLayouts,
        afterPageLayouts:afterAudit.pageLayouts
      };
    });

    assert.equal(result.beforeAuditHasErrors,false,
      "the real preview must be valid before considering page balancing: "+JSON.stringify(result.beforeAuditErrors));
    assert.equal(result.nativeRollbackPreservedRows,true,
      "native DOM rollback must restore both forward and backward row moves in the original positions");
    assert.equal(result.forwardRollback.complete,true);
    assert.equal(result.backwardRollback.complete,true);
    assert.ok(result.plan.moves.length>0,
      "the measured uneven-page fixture must offer at least one complete boundary-row move: "+JSON.stringify(result.plan));
    assert.equal(result.moveResults.length,result.plan.moves.length,
      "every planned row must be found and moved exactly once");
    assert.equal(result.afterPageCount,result.beforePageCount,
      "page balancing must preserve the measured physical page count");
    assert.equal(result.plannedPageCount,result.afterPageCount,
      "the browser page count must remain consistent with the page model");
    assert.equal(result.itemOrderPreserved,true,
      "the browser DOM must retain every invoice item once and in its original sequence");
    assert.deepEqual(result.afterRows,Array.from({length:16},(_,index)=>index+1));
    assert.equal(result.afterHasErrors,false,
      "the rebalanced print preview must not introduce measured page, row, text or image errors");
    assert.equal(result.balanceImproved,true,
      "the real browser measurements must confirm a meaningful whole-invoice balance improvement");
    assert.deepEqual(result.closingAfter,result.closingBefore,
      "closing-only and expanded tall-item page placement must remain unchanged");
    assert.equal(result.financialContentUnchanged,true,
      "all item quantities, rates, line amounts, totals, taxes, paid and due values must remain unchanged");
    assert.deepEqual(result.financialContentAfter,result.financialContentBefore);
    assert.deepEqual(result.totalsPages,
      [{pageNumber:result.afterPageCount,hasTotals:true}],
      "invoice totals must remain on the same final physical page");

    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),result.plannedPageCount,
      "the rebalanced browser PDF must retain the planned physical page count");
    const boxes=readAllMediaBoxes(pdf);
    assert.ok(boxes.length===1||boxes.length===result.plannedPageCount,
      "the rebalanced PDF must retain consistent physical page boxes");
    assert.ok(boxes.every(box=>
      Math.abs(box.widthPt-(210/25.4*72))<2&&
      Math.abs(box.heightPt-(297/25.4*72))<2
    ),"the rebalanced PDF must remain A4 portrait");
    await page.close();
  }finally{
    if(browser)await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});

test("Chromium applies the safe item-row keep-together fix in the real print preview without changing PDF pagination",{
  timeout:180000
},async()=>{
  const port=4183;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const vite=spawn(process.execPath,[
    path.join(frontendDirectory,"node_modules","vite","bin","vite.js"),
    "--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  let browser=null;
  try{
    await waitForHttp(baseUrl,vite);
    browser=await launchPrintBrowser();
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    // This fixture needs the Vite origin for later module imports, not a full
    // application bootstrap. Avoid waiting for the first-run module graph here.
    await page.goto(baseUrl,{waitUntil:"commit"});
    const template=makeTemplate("A4","portrait");
    const items=makeItems(36,{longDescriptions:true,multilingual:true});
    const {html,pages}=await renderInvoice(template,items);
    assert.ok(pages.length>1,"the keep-together fix must be tested across continuation pages");
    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-block img"))
      .every(image=>image.complete&&image.naturalWidth>0));
    await page.emulateMedia({media:"print"});

    const result=await page.evaluate(async()=>{
      const [
        {measureRenderedInvoiceDocument,analyzeRenderedInvoiceMetrics},
        {buildSafeInvoiceItemRowKeepTogetherFixPlan,applySafeInvoiceItemRowKeepTogetherFix}
      ]=await Promise.all([
        import("/src/utils/invoiceRenderedPrintCheck.js"),
        import("/src/utils/invoicePrintStyles.js")
      ]);
      const resetRules=document.createElement("style");
      resetRules.media="print";
      resetRules.textContent=[
        ".design-sheet .design-items tbody tr[data-item-number]{",
        "break-inside:auto!important;",
        "page-break-inside:auto!important;",
        "}"
      ].join("\n");
      document.head.appendChild(resetRules);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));

      const beforeMeasurements=measureRenderedInvoiceDocument(document);
      const beforeAudit=analyzeRenderedInvoiceMetrics(beforeMeasurements,{
        pageSize:"A4",orientation:"portrait"
      });
      const plan=buildSafeInvoiceItemRowKeepTogetherFixPlan(beforeMeasurements);
      const rowsBefore=beforeMeasurements.pages.flatMap(page=>page.blocks
        .filter(block=>block.type==="items_table")
        .flatMap(block=>block.rows.map(row=>({
          pageNumber:page.pageNumber,
          itemNumber:row.itemNumber,
          breakInside:row.breakInside,
          pageBreakInside:row.pageBreakInside,
          visible:row.visible,
          geometryAvailable:row.geometryAvailable,
          layoutGeometryAvailable:row.layoutGeometryAvailable,
          height:row.height,
          renderedFragmentCount:row.renderedFragmentCount
        }))));
      const application=applySafeInvoiceItemRowKeepTogetherFix(document,beforeMeasurements);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const afterMeasurements=measureRenderedInvoiceDocument(document);
      const afterAudit=analyzeRenderedInvoiceMetrics(afterMeasurements,{
        pageSize:"A4",orientation:"portrait"
      });
      const actualRowStyles=Array.from(document.querySelectorAll(
        ".design-sheet .design-items tbody tr[data-item-number]"
      )).map(row=>({
        pageNumber:Number(row.closest(".design-sheet")?.getAttribute("data-page-number"))||0,
        itemNumber:Number(row.getAttribute("data-item-number")),
        breakInside:getComputedStyle(row).breakInside,
        pageBreakInside:getComputedStyle(row).pageBreakInside
      }));
      return {
        pageCount:afterMeasurements.pages.length,
        rowCount:rowsBefore.length,
        visibleRowCount:rowsBefore.filter(row=>row.visible===true).length,
        eligiblePlan:plan,
        application,
        beforeRowBreakWarningCount:beforeAudit.warnings.filter(issue=>issue.id?.startsWith("item-row-break-")).length,
        afterRowBreakWarningCount:afterAudit.warnings.filter(issue=>issue.id?.startsWith("item-row-break-")).length,
        beforeItemCellOverflowCount:beforeAudit.warnings.filter(issue=>issue.id?.startsWith("item-cell-overflow-")).length,
        afterItemCellOverflowCount:afterAudit.warnings.filter(issue=>issue.id?.startsWith("item-cell-overflow-")).length,
        beforeRowPageOverflowCount:beforeAudit.warnings.filter(issue=>issue.id?.startsWith("row-page-overflow-")).length,
        afterRowPageOverflowCount:afterAudit.warnings.filter(issue=>issue.id?.startsWith("row-page-overflow-")).length,
        beforeUnmeasuredRowCount:beforeAudit.warnings.filter(issue=>issue.id?.startsWith("item-row-unmeasured-")).length,
        afterUnmeasuredRowCount:afterAudit.warnings.filter(issue=>issue.id?.startsWith("item-row-unmeasured-")).length,
        actualRowStyles,
        itemNumbers:afterMeasurements.pages.flatMap(page=>page.blocks
          .filter(block=>block.type==="items_table")
          .flatMap(block=>block.rows.filter(row=>row.visible).map(row=>row.itemNumber)))
      };
    });

    assert.equal(result.pageCount,pages.length,
      "applying row keep-together styles must preserve the planned invoice page count");
    assert.equal(result.rowCount,items.length,
      "the measured preview must include every invoice row before applying the correction");
    assert.equal(result.visibleRowCount,items.length,
      "every fixture item must remain visible in the real print preview");
    assert.equal(result.eligiblePlan.safe,true,
      "the preview must produce a safe plan from browser-measured item row geometry: "+JSON.stringify(result.eligiblePlan));
    assert.ok(result.eligiblePlan.rowCount>0,
      "at least one fully measured row should be eligible for a preview-only keep-together correction");
    assert.equal(result.application.applied,true,
      "the preview-only correction must apply to the freshly measured DOM: "+JSON.stringify(result.application));
    assert.equal(result.application.appliedCount,result.eligiblePlan.rowCount,
      "only rows included in the safe plan should be changed");
    assert.ok(result.beforeRowBreakWarningCount>0,
      "the deliberately reset print styles should produce real audit findings before correction");
    const targetKeys=new Set(result.eligiblePlan.rows.map(target=>
      target.pageNumber+":"+target.itemNumber
    ));
    const expectedRemainingWarnings=result.visibleRowCount-result.eligiblePlan.rowCount;
    assert.equal(result.afterRowBreakWarningCount,expectedRemainingWarnings,
      "only visible rows excluded by the measured safety plan may retain a keep-together warning");
    assert.ok(result.actualRowStyles.filter(row=>row.pageNumber>0).every(row=>{
      const targeted=targetKeys.has(row.pageNumber+":"+row.itemNumber);
      return targeted
        ?row.breakInside==="avoid"&&row.pageBreakInside==="avoid"
        :row.breakInside==="auto"&&row.pageBreakInside==="auto";
    }),"the correction must target only approved rows and leave every other row's print style unchanged");
    assert.equal(result.afterItemCellOverflowCount,result.beforeItemCellOverflowCount,
      "the page-break correction must not introduce or hide measured item-cell overflow");
    assert.equal(result.afterRowPageOverflowCount,result.beforeRowPageOverflowCount,
      "the page-break correction must not alter measured row/page boundary warnings");
    assert.equal(result.afterUnmeasuredRowCount,result.beforeUnmeasuredRowCount,
      "the page-break correction must not make any previously measurable row unmeasurable");
    assert.deepEqual(result.itemNumbers,items.map((item,index)=>index+1),
      "re-measured item sequence must remain complete and ordered after the preview-only correction");

    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),pages.length,
      "the corrected browser print output must retain the planned physical page count");
    const mediaBoxes=readAllMediaBoxes(pdf);
    assert.ok(mediaBoxes.length===1||mediaBoxes.length===pages.length,
      "the corrected multipage PDF must retain consistent physical page boxes");
    assert.ok(mediaBoxes.every(box=>
      Math.abs(box.widthPt-(210/25.4*72))<2&&
      Math.abs(box.heightPt-(297/25.4*72))<2
    ),"the correction must preserve A4 portrait page dimensions");
    assertPdfCropBoxesMatchMediaBoxes(pdf,pages.length,"keep-together correction PDF");
    assertPdfPageTransformsAreIdentity(pdf,pages.length,"keep-together correction PDF");

    if(process.platform!=="win32"){
      const output=execFileSync("pdftotext",["-enc","UTF-8","-raw","-","-"],{
        input:Buffer.from(pdf),encoding:"utf8",maxBuffer:16*1024*1024
      });
      const physicalPages=output.split("\f").map(value=>String(value||"").trim());
      while(physicalPages.length&&!physicalPages.at(-1))physicalPages.pop();
      assert.equal(physicalPages.length,pages.length,
        "independent PDF text extraction must agree with the physical page count");
      assert.ok(physicalPages.every(value=>value.length>0),
        "the correction must not create blank physical PDF pages");
      const normalizePdfText=value=>String(value||"").normalize("NFC")
        .replace(/\s+/gu," ").trim();
      const combinedText=normalizePdfText(physicalPages.join("\n"));
      const extractedDescriptionCount=combinedText.split("Premium embroidered").length-1;
      assert.ok(extractedDescriptionCount>=items.length,
        "the corrected PDF must retain description text for every invoice item despite line wrapping");
      assert.ok(combinedText.includes("236.00"),
        "the correction must preserve the rendered invoice grand total");
    }
    await page.close();
  }finally{
    if(browser)await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});

test("Chromium preserves long-invoice pagination in every built-in template",{
  timeout:240000
},async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const items=makeItems(36,{longDescriptions:true,multilingual:true});
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1400,height:1800}});
    for(const preset of INVOICE_DESIGN_PRESETS){
      const template=createInvoiceDesignTemplate("browser-long-"+preset.key,preset.key);
      const pages=buildInvoiceDesignPages(template,items,{itemColumns:baseConfig.itemColumns,discountRate:0});
      assert.ok(pages.length>1,preset.name+" long invoice must paginate");
      const invoiceConfig={...baseConfig,pageSize:template.pageSize,design:{enabled:true,activeTemplateId:template.id,templates:[template]}};
      const html=await ejs.renderFile(templatePath,{
        ...locals,profileCompanyName:"Sample Business",profileBankName:"Sample Bank",profileAccountNo:"123456",
        profileIfsc:"BANK0001",clientCompanyName:"Sample Customer",orderNumber:"INV-01",
        subOrders:items,invoiceConfig,invoicePages:pages
      });
      await page.setContent(html,{waitUntil:"load"});
      await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet img"))
        .every(image=>image.complete&&image.naturalWidth>0));
      // Page-break rules are intentionally print-only. Inspect their computed
      // values under print media rather than the screen stylesheet.
      await page.emulateMedia({media:"print"});
      const rendered=await page.evaluate(()=>Array.from(document.querySelectorAll(".design-sheet")).map(sheet=>{
        const rows=Array.from(sheet.querySelectorAll(".design-items tbody tr"));
        const thead=sheet.querySelector(".design-items thead");
        const title=sheet.querySelector(".design-item-caption-title");
        const meta=sheet.querySelector(".design-item-caption-meta");
        const itemTable=sheet.querySelector('.design-block[data-block-type="items_table"] .design-items table');
        const totalsBlock=sheet.querySelector('.design-block[data-block-type="totals"]');
        const itemTableBounds=itemTable?.getBoundingClientRect();
        const totalsBounds=totalsBlock?.getBoundingClientRect();
        const tableTotalsOverlap=itemTableBounds&&totalsBounds
          ?Math.min(itemTableBounds.right,totalsBounds.right)>Math.max(itemTableBounds.left,totalsBounds.left)+1&&
            Math.min(itemTableBounds.bottom,totalsBounds.bottom)>Math.max(itemTableBounds.top,totalsBounds.top)+1
          :null;
        const overflowingCellFragments=Array.from(sheet.querySelectorAll(".design-items tbody td")).flatMap(cell=>{
          const bounds=cell.getBoundingClientRect();
          const content=cell.querySelector(".design-cell-text")||cell;
          const range=document.createRange();
          range.selectNodeContents(content);
          return Array.from(range.getClientRects())
            .filter(rect=>rect.width>0&&rect.height>0&&(
              rect.left<bounds.left-1.5||rect.top<bounds.top-1.5||
              rect.right>bounds.right+1.5||rect.bottom>bounds.bottom+1.5
            ))
            .map(rect=>({
              itemNumber:Number(cell.closest("tr")?.getAttribute("data-item-number"))||null,
              column:cell.getAttribute("data-column-label")||cell.getAttribute("data-column-key")||"",
              text:content.textContent.replace(/\s+/gu," ").trim().slice(0,80)
            }));
        });
        return {
          page:Number(sheet.getAttribute("data-page-number")),
          pages:Number(sheet.getAttribute("data-page-total-pages")),
          rows:rows.map(row=>Number(row.getAttribute("data-item-number"))),
          header:Boolean(thead&&thead.getBoundingClientRect().height>0)&&getComputedStyle(thead).display==="table-header-group",
          caption:[title?.textContent,meta?.textContent].filter(Boolean).join(" "),
          totals:Boolean(sheet.querySelector(".design-totals .grand b")),
          tableTotalsOverlap,
          overflowingCellFragments,
          breakAfter:getComputedStyle(sheet).breakAfter
        };
      }));
      assert.equal(rendered.length,pages.length,preset.name+" DOM page count must match the page model");
      assert.deepEqual(rendered.map(page=>page.page),pages.map((page,index)=>Number(page.pageNumber)||index+1),
        preset.name+" visible page numbers must follow the invoice page model without gaps or reordering");
      assert.ok(rendered.every(page=>page.pages===pages.length),
        preset.name+" every visible page counter must show the same actual total page count");
      assert.deepEqual(rendered.flatMap(page=>page.rows),items.map((item,index)=>index+1),
        preset.name+" must preserve all rows exactly once and in order");
      assert.ok(rendered.every(page=>page.header),preset.name+" must repeat the item table header");
      assert.ok(rendered.every(page=>page.overflowingCellFragments.length===0),
        preset.name+" must keep every multilingual glyph fragment inside its own printed item cell");
      assert.ok(rendered.slice(1).every(page=>/continued/i.test(page.caption)),
        preset.name+" must mark every continuation page");
      assert.ok(rendered.at(-1).totals,preset.name+" must retain invoice totals on the final page");
      assert.ok(rendered.every(page=>page.tableTotalsOverlap===null||page.tableTotalsOverlap===false),
        preset.name+" must keep the final item table separate from the invoice totals panel");
      assert.ok(rendered.slice(0,-1).every(page=>page.breakAfter==="page"),
        preset.name+" must force page breaks between sheets");
      assert.equal(rendered.at(-1).breakAfter,"auto",preset.name+" must not print a trailing blank page");
      const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
      assert.equal(countPdfPages(pdf),pages.length,preset.name+" PDF page count must match the invoice model");
      const mediaBoxes=readAllMediaBoxes(pdf);
      assert.equal(mediaBoxes.length,pages.length,
        preset.name+" every physical PDF page must expose its own paper dimensions");
      const paper=pageSizesMm[preset.pageSize];
      const expectedWidthMm=preset.orientation==="landscape"?paper.height:paper.width;
      const expectedHeightMm=preset.orientation==="landscape"?paper.width:paper.height;
      assert.ok(mediaBoxes.every(box=>
        Math.abs(box.widthPt/72*25.4-expectedWidthMm)<1.3&&
        Math.abs(box.heightPt/72*25.4-expectedHeightMm)<1.3
      ),preset.name+" every multipage PDF MediaBox must retain its configured paper size and orientation");
      assertPdfCropBoxesMatchMediaBoxes(pdf,pages.length,preset.name+" multipage PDF");
      assertPdfPageTransformsAreIdentity(pdf,pages.length,preset.name+" multipage PDF");
      await page.emulateMedia({media:"screen"});
    }
    await page.close();
  }finally{
    await browser.close();
  }
});


test("Browser print audit allows a broken optional logo but blocks broken required artwork",{
  timeout:240000
},async()=>{
  const port=4181;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  let browser=null;
  try{
    await waitForHttp(baseUrl,vite);
    browser=await launchPrintBrowser();
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    await page.goto(baseUrl,{waitUntil:"domcontentloaded"});
    const template=makeTemplate("A4","portrait");
    const requiredImagePng=createSolidPng(240,120,24,184,72);
    template.blocks.push({
      id:"required-artwork",type:"image",x:70,y:90,w:15,h:5,fontSize:8,
      label:"Required invoice artwork",
      imageUrl:"data:image/png;base64,"+requiredImagePng.toString("base64"),
      visible:true
    });
    const items=makeItems(1);
    const pages=buildInvoiceDesignPages(template,items,{
      itemColumns:baseConfig.itemColumns,
      discountRate:0
    });
    const invoiceConfig={
      ...baseConfig,
      pageSize:template.pageSize,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    };
    const html=await ejs.renderFile(templatePath,{
      ...locals,
      profileLogoUrl:"data:image/png;base64,AAAA",
      subOrders:items,
      invoiceConfig,
      invoicePages:pages
    });

    await page.setContent(html,{waitUntil:"load"});
    await page.waitForFunction(()=>{
      const logo=document.querySelector('.design-block[data-block-id="logo"] img');
      const required=document.querySelector('.design-block[data-block-id="required-artwork"] img');
      return Boolean(logo&&required&&logo.complete&&logo.naturalWidth===0&&
        required.complete&&required.naturalWidth>0);
    });
    await page.emulateMedia({media:"print"});

    const optionalAudit=await page.evaluate(async()=>{
      const {measureRenderedInvoiceDocument,analyzeRenderedInvoiceMetrics}=await import(
        "/src/utils/invoiceRenderedPrintCheck.js"
      );
      const measurements=measureRenderedInvoiceDocument(document);
      const report=analyzeRenderedInvoiceMetrics(measurements,{
        pageSize:"A4",orientation:"portrait"
      });
      const logo=measurements.pages[0]?.blocks?.find(block=>block.id==="logo")?.images?.[0];
      const required=measurements.pages[0]?.blocks?.find(block=>block.id==="required-artwork")?.images?.[0];
      return {
        logo,
        required,
        warning:report.warnings.find(item=>item.id==="broken-image-1-logo-0")||null
      };
    });
    assert.equal(optionalAudit.logo?.broken,true,
      "the real rendered print audit must detect the optional logo's failed image request");
    assert.equal(optionalAudit.logo?.required,false,
      "the business logo must remain optional in the actual invoice HTML");
    assert.equal(optionalAudit.warning?.severity,"warning",
      "a broken optional logo must produce a non-blocking warning");
    assert.match(optionalAudit.warning?.detail||/./,/printing can continue without it/i);
    assert.equal(optionalAudit.required?.loaded,true,
      "the required artwork must initially be measured as loaded");
    assert.equal(optionalAudit.required?.required,true,
      "the inserted artwork must carry the required-print marker in the actual invoice HTML");

    await page.locator('.design-block[data-block-id="required-artwork"] img').evaluate(image=>{
      image.src="data:image/png;base64,AAAA";
    });
    await page.waitForFunction(()=>{
      const image=document.querySelector('.design-block[data-block-id="required-artwork"] img');
      return Boolean(image&&image.complete&&image.naturalWidth===0);
    });
    const requiredFailure=await page.evaluate(async()=>{
      const {measureRenderedInvoiceDocument,analyzeRenderedInvoiceMetrics}=await import(
        "/src/utils/invoiceRenderedPrintCheck.js"
      );
      const measurements=measureRenderedInvoiceDocument(document);
      const report=analyzeRenderedInvoiceMetrics(measurements,{
        pageSize:"A4",orientation:"portrait"
      });
      return {
        image:measurements.pages[0]?.blocks?.find(block=>block.id==="required-artwork")?.images?.[0]||null,
        warning:report.warnings.find(item=>item.id==="broken-image-1-required-artwork-0")||null
      };
    });
    assert.equal(requiredFailure.image?.broken,true,
      "the actual print audit must detect a required artwork image after its source fails");
    assert.equal(requiredFailure.image?.required,true);
    assert.equal(requiredFailure.warning?.severity,"error",
      "a broken required artwork image must become a blocking print error");
    assert.match(requiredFailure.warning?.detail||/./,/printing is blocked/i);
    await page.close();
  }finally{
    if(browser)await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});


test("Chromium prints a valid optional business logo into the exported invoice PDF",{
  timeout:180000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const pages=buildInvoiceDesignPages(template,makeItems(1),{
      itemColumns:baseConfig.itemColumns,
      discountRate:0
    });
    const invoiceConfig={
      ...baseConfig,
      pageSize:template.pageSize,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    };
    const logoPng=createSolidPng(240,120,190,45,120);
    const logoUrl="data:image/png;base64,"+logoPng.toString("base64");
    const html=await ejs.renderFile(templatePath,{
      ...locals,
      profileLogoUrl:logoUrl,
      subOrders:makeItems(1),
      invoiceConfig,
      invoicePages:pages
    });

    await page.setContent(html,{waitUntil:"load"});
    await page.waitForFunction(()=>{
      const logo=document.querySelector('.design-block[data-block-id="logo"] img');
      return Boolean(logo&&logo.complete&&logo.naturalWidth===240&&logo.naturalHeight===120);
    });
    await page.evaluate(()=>document.fonts.ready);
    await page.emulateMedia({media:"print"});
    const logoMetrics=await page.evaluate(()=>{
      const sheet=document.querySelector(".design-sheet");
      const logo=sheet.querySelector('.design-block[data-block-id="logo"] img');
      const sheetRect=sheet.getBoundingClientRect();
      const rect=logo.getBoundingClientRect();
      return {
        complete:logo.complete,
        naturalWidth:logo.naturalWidth,
        naturalHeight:logo.naturalHeight,
        required:logo.getAttribute("data-invoice-print-required")==="true",
        left:rect.left-sheetRect.left,
        top:rect.top-sheetRect.top,
        width:rect.width,
        height:rect.height,
        sheetWidth:sheetRect.width,
        sheetHeight:sheetRect.height
      };
    });
    assert.equal(logoMetrics.complete,true);
    assert.equal(logoMetrics.naturalWidth,240);
    assert.equal(logoMetrics.naturalHeight,120);
    assert.equal(logoMetrics.required,false,
      "a business logo remains optional even though a supplied logo should print");
    assert.ok(logoMetrics.width>0&&logoMetrics.height>0,
      "the optional business logo must occupy measurable space on the invoice page");

    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),1,
      "a valid optional business logo must not add an unexpected blank page");
    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs");
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const pdfDocument=await pdfjs.getDocument({
      data:new Uint8Array(pdf),
      useSystemFonts:true,
      isEvalSupported:false
    }).promise;
    let rasterDirectory=null;
    try{
      assert.equal(pdfDocument.numPages,1);
      const pdfPage=await pdfDocument.getPage(1);
      const operators=await pdfPage.getOperatorList();
      const imagePaintOperators=new Set([
        "paintImageXObject",
        "paintInlineImageXObject",
        "paintImageXObjectRepeat",
        "paintImageMaskXObject",
        "paintImageMaskXObjectGroup"
      ].map(name=>pdfjs.OPS?.[name]).filter(Number.isInteger));
      assert.ok(operators.fnArray.some(operator=>imagePaintOperators.has(operator)),
        "the exported PDF must contain an actual image-paint operation for the business logo");

      if(process.platform==="linux"){
        rasterDirectory=fs.mkdtempSync(path.join(os.tmpdir(),"billing-invoice-logo-"));
        const pdfPath=path.join(rasterDirectory,"invoice.pdf");
        const outputPrefix=path.join(rasterDirectory,"page");
        fs.writeFileSync(pdfPath,pdf);
        execFileSync("pdftoppm",[
          "-f","1","-l","1","-r","72","-singlefile",pdfPath,outputPrefix
        ],{timeout:45000,maxBuffer:1024*1024});
        const raster=readPortablePixmap(fs.readFileSync(outputPrefix+".ppm"));
        const sampleX=Math.round(
          (logoMetrics.left+logoMetrics.width/2)*raster.width/logoMetrics.sheetWidth
        );
        const sampleY=Math.round(
          (logoMetrics.top+logoMetrics.height/2)*raster.height/logoMetrics.sheetHeight
        );
        const actual=raster.pixelAt(sampleX,sampleY);
        const expected=[190,45,120];
        assert.ok(actual.every((channel,index)=>Math.abs(channel-expected[index])<=18),
          "the actual exported PDF must visibly contain the optional business logo at its measured position; "+
          JSON.stringify({sampleX,sampleY,actual,expected}));
      }
    }finally{
      if(rasterDirectory)fs.rmSync(rasterDirectory,{recursive:true,force:true});
      await pdfDocument.destroy();
    }
    await page.close();
  }finally{
    await browser.close();
  }
});


test("Chromium verifies required invoice images are painted into the exported PDF",{
  timeout:180000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const backgroundSvg='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600" viewBox="0 0 1200 600"><rect width="1200" height="600" fill="#f7fafc"/><path d="M0 0H1200V90H0Z" fill="#dce8f2"/></svg>';
    const backgroundUrl="data:image/svg+xml;base64,"+Buffer.from(backgroundSvg).toString("base64");
    template.background={type:"image",url:backgroundUrl,visible:true};
    const requiredImagePng=createSolidPng(240,120,24,184,72);
    const requiredImageUrl="data:image/png;base64,"+requiredImagePng.toString("base64");
    template.blocks.push({
      id:"required-image",type:"image",x:70,y:90,w:15,h:5,fontSize:8,
      label:"Required invoice artwork",imageUrl:requiredImageUrl,visible:true
    });
    const items=makeItems(1);
    const pages=buildInvoiceDesignPages(template,items,{
      itemColumns:baseConfig.itemColumns,
      discountRate:0
    });
    const invoiceConfig={
      ...baseConfig,
      pageSize:template.pageSize,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    };
    const html=await ejs.renderFile(templatePath,{
      ...locals,
      profileLogoUrl:"data:image/png;base64,AAAA",
      subOrders:items,
      invoiceConfig,
      invoicePages:pages
    });

    await page.setContent(html,{waitUntil:"load"});
    await page.waitForFunction(()=>{
      const logo=document.querySelector('.design-block[data-block-type="logo"] img');
      const background=document.querySelector(".design-background");
      const requiredImage= document.querySelector('.design-block[data-block-id="required-image"] img');
      return Boolean(logo&&background&&requiredImage&&logo.complete&&background.complete&&
        requiredImage.complete&&requiredImage.naturalWidth>0);
    });
    const assets=await page.evaluate(()=>{
      const sheet=document.querySelector(".design-sheet");
      const logo=sheet.querySelector('.design-block[data-block-type="logo"] img');
      const background=sheet.querySelector(".design-background");
      const requiredImage=sheet.querySelector('.design-block[data-block-id="required-image"] img');
      return {
        logoComplete:logo.complete,
        logoNaturalWidth:logo.naturalWidth,
        logoRequired:logo.getAttribute("data-invoice-print-required")==="true",
        backgroundRequired:background.getAttribute("data-invoice-background-required")==="true",
        importedImageRequired:requiredImage?.getAttribute("data-invoice-print-required")==="true",
        importedImageComplete:Boolean(requiredImage?.complete),
        importedImageNaturalWidth:requiredImage?.naturalWidth||0,
        importedImageNaturalHeight:requiredImage?.naturalHeight||0,
        importedImageBounds:(()=>{
          const imageRect=requiredImage?.getBoundingClientRect();
          const sheetRect=sheet.getBoundingClientRect();
          return imageRect?{
            left:imageRect.left-sheetRect.left,
            top:imageRect.top-sheetRect.top,
            width:imageRect.width,
            height:imageRect.height
          }:null;
        })(),
        backgroundComplete:background.complete,
        backgroundNaturalWidth:background.naturalWidth,
        backgroundNaturalHeight:background.naturalHeight,
        backgroundObjectFit:getComputedStyle(background).objectFit,
        backgroundZIndex:getComputedStyle(background).zIndex,
        contentZIndex:getComputedStyle(sheet.querySelector(".design-content-area")).zIndex,
        backgroundCoversSheet:Math.abs(background.getBoundingClientRect().width-sheet.getBoundingClientRect().width)<1&&
          Math.abs(background.getBoundingClientRect().height-sheet.getBoundingClientRect().height)<1,
        sheetWidth:sheet.getBoundingClientRect().width,
        sheetHeight:sheet.getBoundingClientRect().height
      };
    });
    assert.equal(assets.logoComplete,true,"a failed optional logo request should settle before print");
    assert.equal(assets.logoNaturalWidth,0,"the deliberately broken logo must be detectable as a broken image");
    assert.equal(assets.logoRequired,false,"the business logo remains optional and should produce a warning rather than a print-blocking error");
    assert.equal(assets.backgroundRequired,true,"the legacy imported page background marker remains supported");
    assert.equal(assets.importedImageRequired,true,"a deliberately placed invoice image must be marked as required in the real EJS output");
    assert.equal(assets.importedImageComplete,true,"the inserted invoice image must finish decoding before print");
    assert.equal(assets.importedImageNaturalWidth,240);
    assert.equal(assets.importedImageNaturalHeight,120);
    assert.ok(assets.importedImageBounds?.width>0&&assets.importedImageBounds?.height>0,
      "the required image must occupy measurable print space on the physical sheet");
    assert.equal(assets.backgroundComplete,true,"the background image should finish loading");
    assert.ok(assets.backgroundNaturalWidth>0&&assets.backgroundNaturalHeight>0,
      "the background should expose real decoded image dimensions");
    assert.equal(assets.backgroundZIndex,"0","the background must stay behind invoice content");
    assert.equal(assets.contentZIndex,"1","invoice content must remain above the background");
    assert.equal(assets.backgroundCoversSheet,true,"the image element should occupy the complete physical page box");
    assert.equal(assets.backgroundObjectFit,"contain",
      "imported image and PDF references must preserve their proportions instead of stretching to fit");
    const sourceAspect=assets.backgroundNaturalWidth/assets.backgroundNaturalHeight;
    const sheetAspect=assets.sheetWidth/assets.sheetHeight;
    assert.ok(Math.abs(sourceAspect-2)<0.01,"the test reference must have a known landscape ratio");
    assert.ok(sourceAspect>sheetAspect*1.5,"the reference aspect ratio must differ materially from the page ratio");
    const fittedWidth=Math.min(assets.sheetWidth,assets.sheetHeight*sourceAspect);
    const fittedHeight=fittedWidth/sourceAspect;
    assert.ok(Math.abs(fittedWidth/fittedHeight-sourceAspect)<0.001,
      "the visible background image must retain its original aspect ratio");
    assert.ok((assets.sheetHeight-fittedHeight)/2>5,
      "a wide source on portrait paper should leave symmetric letterboxing rather than distort the reference");

    await page.emulateMedia({media:"print"});
    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),1,"a broken optional logo must not create a blank or extra PDF page");
    assert.ok(readFirstMediaBox(pdf),"the PDF must retain its configured paper dimensions");
    assertPdfCropBoxesMatchMediaBoxes(pdf,1,"Required-image invoice PDF");
    assertPdfPageTransformsAreIdentity(pdf,1,"Required-image invoice PDF");

    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs");
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const pdfDocument=await pdfjs.getDocument({
      data:new Uint8Array(pdf),
      useSystemFonts:true,
      isEvalSupported:false
    }).promise;
    let rasterDirectory=null;
    try{
      assert.equal(pdfDocument.numPages,1,"the required image must not create an unexpected blank PDF page");
      const pdfPage=await pdfDocument.getPage(1);
      const operators=await pdfPage.getOperatorList();
      const imagePaintOperators=new Set([
        "paintImageXObject",
        "paintInlineImageXObject",
        "paintImageXObjectRepeat",
        "paintImageMaskXObject",
        "paintImageMaskXObjectGroup"
      ].map(name=>pdfjs.OPS?.[name]).filter(Number.isInteger));
      const imagePaintCount=operators.fnArray.filter(operator=>imagePaintOperators.has(operator)).length;
      assert.ok(imagePaintCount>0,
        "the exported PDF must contain a real image-paint operation for the inserted invoice artwork");

      if(process.platform==="linux"){
        rasterDirectory=fs.mkdtempSync(path.join(os.tmpdir(),"billing-required-image-"));
        const rasterPdfPath=path.join(rasterDirectory,"invoice.pdf");
        const outputPrefix=path.join(rasterDirectory,"page");
        fs.writeFileSync(rasterPdfPath,pdf);
        execFileSync("pdftoppm",[
          "-f","1","-l","1","-r","72","-singlefile",rasterPdfPath,outputPrefix
        ],{timeout:45000,maxBuffer:1024*1024});
        const raster=readPortablePixmap(fs.readFileSync(outputPrefix+".ppm"));
        const sampleX=Math.round(
          (assets.importedImageBounds.left+assets.importedImageBounds.width/2)*
          raster.width/assets.sheetWidth
        );
        const sampleY=Math.round(
          (assets.importedImageBounds.top+assets.importedImageBounds.height/2)*
          raster.height/assets.sheetHeight
        );
        const actual=raster.pixelAt(sampleX,sampleY);
        const expected=[24,184,72];
        assert.ok(actual.every((channel,index)=>Math.abs(channel-expected[index])<=18),
          "the actual exported PDF must visibly contain the inserted image at its measured position; "+
          JSON.stringify({sampleX,sampleY,actual,expected}));
      }
    }finally{
      if(rasterDirectory)fs.rmSync(rasterDirectory,{recursive:true,force:true});
      await pdfDocument.destroy();
    }
    await page.close();
  }finally{
    await browser.close();
  }
});


function createTwoPagePdfFixture(rotation=90,userUnit=1){
  const streamOne="q 0.82 0.16 0.16 rg 0 0 595 842 re f Q\nBT /F1 28 Tf 1 1 1 rg 72 700 Td (PDF background page one) Tj ET\n";
  const streamTwo="q 0.10 0.32 0.68 rg 0 0 595 842 re f Q\nBT /F1 28 Tf 1 1 1 rg 72 700 Td (PDF background page two) Tj ET\n";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate "+rotation+" /UserUnit "+userUnit+" /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
    "<< /Length "+Buffer.byteLength(streamOne,"latin1")+" >>\nstream\n"+streamOne+"endstream",
    "<< /Length "+Buffer.byteLength(streamTwo,"latin1")+" >>\nstream\n"+streamTwo+"endstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ];
  let source="%PDF-1.4\n";
  const offsets=[0];
  objects.forEach((object,index)=>{
    offsets.push(Buffer.byteLength(source,"latin1"));
    source+=(index+1)+" 0 obj\n"+object+"\nendobj\n";
  });
  const xrefOffset=Buffer.byteLength(source,"latin1");
  source+="xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n";
  offsets.slice(1).forEach(offset=>{
    source+=String(offset).padStart(10,"0")+" 00000 n \n";
  });
  source+="trailer\n<< /Size "+(objects.length+1)+" /Root 1 0 R >>\nstartxref\n"+xrefOffset+"\n%%EOF\n";
  return Buffer.from(source,"latin1");
}






function createTwoPageMixedPaperPdfFixture(){
  const streamOne="BT /F1 24 Tf 72 700 Td (A4 portrait page) Tj ET\n";
  const streamTwo="BT /F1 24 Tf 72 330 Td (A5 landscape page) Tj ET\n";
  const objects=[
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 419.53] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
    "<< /Length "+Buffer.byteLength(streamOne,"latin1")+" >>\nstream\n"+streamOne+"endstream",
    "<< /Length "+Buffer.byteLength(streamTwo,"latin1")+" >>\nstream\n"+streamTwo+"endstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ];
  let source="%PDF-1.4\n";
  const offsets=[0];
  objects.forEach((object,index)=>{
    offsets.push(Buffer.byteLength(source,"latin1"));
    source+=(index+1)+" 0 obj\n"+object+"\nendobj\n";
  });
  const xrefOffset=Buffer.byteLength(source,"latin1");
  source+="xref\n0 "+(objects.length+1)+"\n0000000000 65535 f \n";
  offsets.slice(1).forEach(offset=>{
    source+=String(offset).padStart(10,"0")+" 00000 n \n";
  });
  source+="trailer\n<< /Size "+(objects.length+1)+" /Root 1 0 R >>\nstartxref\n"+xrefOffset+"\n%%EOF\n";
  return Buffer.from(source,"latin1");
}

function readPortablePixmap(buffer){
  let offset=0;
  const isWhitespace=byte=>byte===9||byte===10||byte===11||byte===12||byte===13||byte===32;
  const skipHeaderWhitespace=()=>{
    while(offset<buffer.length){
      if(isWhitespace(buffer[offset])){
        offset+=1;
      }else if(buffer[offset]===35){
        while(offset<buffer.length&&buffer[offset]!==10)offset+=1;
      }else{
        break;
      }
    }
  };
  const readToken=()=>{
    skipHeaderWhitespace();
    const start=offset;
    while(offset<buffer.length&&!isWhitespace(buffer[offset])&&buffer[offset]!==35)offset+=1;
    if(start===offset)throw new Error("The rasterized invoice page has an incomplete PPM header");
    return buffer.toString("ascii",start,offset);
  };
  const magic=readToken();
  const width=Number(readToken());
  const height=Number(readToken());
  const maximum=Number(readToken());
  if(magic!=="P6"||!Number.isInteger(width)||width<=0||
    !Number.isInteger(height)||height<=0||maximum!==255){
    throw new Error("The rasterized invoice page must be an 8-bit RGB PPM image");
  }
  if(offset>=buffer.length||!isWhitespace(buffer[offset])){
    throw new Error("The rasterized invoice page is missing its PPM pixel-data separator");
  }
  if(buffer[offset]===13&&buffer[offset+1]===10)offset+=2;
  else offset+=1;
  const dataOffset=offset;
  const expectedLength=width*height*3;
  if(buffer.length-dataOffset!==expectedLength){
    throw new Error("The rasterized invoice page has an unexpected PPM pixel-data length");
  }
  return {
    width,
    height,
    pixelAt(x,y){
      if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=width||y>=height){
        throw new RangeError("PPM pixel coordinates are outside the rasterized page");
      }
      const index=dataOffset+(y*width+x)*3;
      return [buffer[index],buffer[index+1],buffer[index+2]];
    }
  };
}

function createSolidPng(width,height,red,green,blue){
  const crc32=buffer=>{
    let crc=0xffffffff;
    for(const byte of buffer){
      crc^=byte;
      for(let bit=0;bit<8;bit+=1)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    return (crc^0xffffffff)>>>0;
  };
  const chunk=(type,data)=>{
    const typeBuffer=Buffer.from(type);
    const payload=Buffer.concat([typeBuffer,data]);
    const output=Buffer.alloc(data.length+12);
    output.writeUInt32BE(data.length,0);
    payload.copy(output,4);
    output.writeUInt32BE(crc32(payload),payload.length+4);
    return output;
  };
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width,0);
  header.writeUInt32BE(height,4);
  header[8]=8;
  header[9]=2;
  const stride=width*3;
  const raw=Buffer.alloc(height*(stride+1));
  for(let y=0;y<height;y+=1){
    const rowOffset=y*(stride+1);
    raw[rowOffset]=0;
    for(let x=0;x<width;x+=1){
      const pixelOffset=rowOffset+1+x*3;
      raw[pixelOffset]=red;
      raw[pixelOffset+1]=green;
      raw[pixelOffset+2]=blue;
    }
  }
  const imageData=zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    chunk("IHDR",header),
    chunk("IDAT",imageData),
    chunk("IEND",Buffer.alloc(0))
  ]);
}


async function waitForHttp(url,processRef,timeoutMs=90000){
  const deadline=Date.now()+timeoutMs;
  let lastError=null;
  while(Date.now()<deadline){
    if(processRef.exitCode!==null){
      throw new Error("Vite exited before the PDF.js test started (code "+processRef.exitCode+").");
    }
    try{
      const response=await fetch(url);
      if(response.ok)return;
    }catch(error){
      lastError=error;
    }
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  throw new Error("Vite did not become ready for the PDF.js browser test."+(lastError?(" "+lastError.message):""));
}

test("Chromium prints the selected page of an imported multi-page PDF using its raster companion",{
  timeout:180000
},async()=>{
  const pdfFixture=createTwoPagePdfFixture();
  const server=http.createServer((request,response)=>{
    if(request.url==="/invoice-background.pdf"){
      response.writeHead(200,{
        "content-type":"application/pdf",
        "content-length":pdfFixture.length,
        "cache-control":"no-store"
      });
      response.end(pdfFixture);
      return;
    }
    if(request.url==="/invoice-background-p2-print.png"){
      const png=createSolidPng(99,70,26,82,173);
      response.writeHead(200,{"content-type":"image/png","content-length":png.length});
      response.end(png);
      return;
    }
    response.writeHead(404,{"content-type":"text/plain"});
    response.end("Not found");
  });
  await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });

  const browser=await launchPrintBrowser();
  try{
    const address=server.address();
    const template=makeTemplate("A4","landscape");
    template.background={
      type:"pdf",
      url:"http://127.0.0.1:"+address.port+"/invoice-background.pdf",
      pageNumber:2,
      pageCount:2,
      pageCountKnown:true,
      printImageUrl:"http://127.0.0.1:"+address.port+"/invoice-background-p2-print.png",
      visible:true,
      locked:true
    };
    const itemCount=36;
    const {html,pages}=await renderInvoice(template,makeItems(itemCount));
    assert.ok(pages.length>1,"the selected PDF background must be tested across a genuinely multipage invoice");
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const responsePromise=page.waitForResponse(response=>
      response.url().includes("/invoice-background-p2-print.png")
    );
    await page.setContent(html,{waitUntil:"load"});
    const response=await responsePromise;
    assert.equal(response.status(),200,"the selected PDF page's print-ready image must load");
    assert.match(response.headers()["content-type"]||"",/image\/png/i);
    const originalPdfResponse=await page.request.get("http://127.0.0.1:"+address.port+"/invoice-background.pdf");
    assert.equal(originalPdfResponse.status(),200,"the original uploaded PDF must remain available as the locked reference");
    assert.match(originalPdfResponse.headers()["content-type"]||"",/application\/pdf/i);

    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet")).every(sheet=>{
      const image=sheet.querySelector(".design-background");
      return Boolean(image&&image.complete&&image.naturalWidth>0&&image.naturalHeight>0);
    }));
    const backgrounds=await page.locator(".design-sheet").evaluateAll(sheets=>sheets.map(sheet=>{
      const element=sheet.querySelector(".design-background");
      if(!element)return null;
      const rect=element.getBoundingClientRect();
      const sheetRect=sheet.getBoundingClientRect();
      return {
        src:element.getAttribute("src"),
        complete:element.complete,
        naturalWidth:element.naturalWidth,
        naturalHeight:element.naturalHeight,
        objectFit:getComputedStyle(element).objectFit,
        required:element.getAttribute("data-invoice-background-required")==="true",
        width:rect.width,
        height:rect.height,
        pageWidth:sheetRect.width,
        pageHeight:sheetRect.height
      };
    }));
    assert.equal(backgrounds.length,pages.length,
      "every generated invoice page must contain its own copy of the selected PDF reference");
    assert.ok(backgrounds.every(Boolean),"no invoice page may silently omit its PDF reference background");
    backgrounds.forEach((background,index)=>{
      assert.match(background.src,/invoice-background-p2-print\.png$/,
        "page "+(index+1)+" must use the selected page's raster instead of the native PDF viewer");
      assert.equal(background.complete,true,"the PDF reference on page "+(index+1)+" must finish loading");
      assert.equal(background.naturalWidth,99,"the landscape sidecar ratio must stay consistent on page "+(index+1));
      assert.equal(background.naturalHeight,70,"the landscape sidecar ratio must stay consistent on page "+(index+1));
      assert.equal(background.objectFit,"contain","page "+(index+1)+" must preserve the locked PDF image proportions");
      assert.equal(background.required,true,"page "+(index+1)+" must retain the required-reference print check");
      assert.ok(Math.abs(background.width-background.pageWidth)<1,"the PDF reference must cover page "+(index+1)+" width");
      assert.ok(Math.abs(background.height-background.pageHeight)<1,"the PDF reference must cover page "+(index+1)+" height");
    });
    assert.equal(await page.locator(".design-background-frame").count(),0,
      "the PDF viewer iframe must not be used by the print renderer");

    await page.emulateMedia({media:"print"});
    const backgroundShot=await page.locator(".design-sheet").first().screenshot({animations:"disabled"});
    const lastBackgroundShot=await page.locator(".design-sheet").last().screenshot({animations:"disabled"});
    const sampleBackgroundPixel=shot=>readPngPixel(
      shot,
      Math.floor(297*96/25.4*0.90),
      Math.floor(210*96/25.4*0.95)
    );
    const firstPagePixel=sampleBackgroundPixel(backgroundShot);
    const lastPagePixel=sampleBackgroundPixel(lastBackgroundShot);
    for(const [label,pixel] of [["first",firstPagePixel],["last",lastPagePixel]]){
      assert.ok(pixel.blue>pixel.red*1.5&&pixel.blue>pixel.green*1.3,
        "the "+label+" invoice page must actually print the selected second PDF page's raster background");
    }
    const output=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(output),pages.length,
      "repeating the PDF reference must not create extra invoice pages or suppress real pages");
    const mediaBoxes=readAllMediaBoxes(output);
    assert.ok(mediaBoxes.length===1||mediaBoxes.length===pages.length,
      "the invoice with a PDF reference must expose inherited or per-page physical dimensions");
    assert.ok(mediaBoxes[0],"the invoice with a PDF reference must retain physical page dimensions");
    assertPdfCropBoxesMatchMediaBoxes(output,pages.length,"Imported PDF background invoice");
    assertPdfPageTransformsAreIdentity(output,pages.length,"Imported PDF background invoice");

    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs");
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const pdfDocument=await pdfjs.getDocument({
      data:new Uint8Array(output),
      useSystemFonts:true,
      isEvalSupported:false
    }).promise;
    let rasterDirectory=null;
    try{
      assert.equal(pdfDocument.numPages,pages.length,
        "PDF.js must independently confirm every physical invoice page with its imported PDF reference");
      const imagePaintOperators=new Set([
        "paintImageXObject",
        "paintInlineImageXObject",
        "paintImageXObjectRepeat",
        "paintImageMaskXObject",
        "paintImageMaskXObjectGroup"
      ].map(name=>pdfjs.OPS?.[name]).filter(Number.isInteger));
      assert.ok(imagePaintOperators.size>0,
        "PDF.js must expose image-paint operators for the imported PDF reference");
      for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
        const pdfPage=await pdfDocument.getPage(pageNumber);
        const operators=await pdfPage.getOperatorList();
        assert.ok(operators.fnArray.some(operator=>imagePaintOperators.has(operator)),
          "the exported PDF page "+pageNumber+" must contain the selected PDF page's raster image");
      }

      if(process.platform==="linux"){
        rasterDirectory=fs.mkdtempSync(path.join(os.tmpdir(),"billing-imported-pdf-print-"));
        const pdfPath=path.join(rasterDirectory,"invoice.pdf");
        fs.writeFileSync(pdfPath,output);
        const pagesToCheck=Array.from(new Set([1,pdfDocument.numPages]));
        for(const pageNumber of pagesToCheck){
          const outputPrefix=path.join(rasterDirectory,"page-"+pageNumber);
          execFileSync("pdftoppm",[
            "-f",String(pageNumber),"-l",String(pageNumber),
            "-r","72","-singlefile",pdfPath,outputPrefix
          ],{timeout:45000,maxBuffer:1024*1024});
          const raster=readPortablePixmap(fs.readFileSync(outputPrefix+".ppm"));
          const actual=raster.pixelAt(
            Math.floor(raster.width*0.90),
            Math.floor(raster.height*0.95)
          );
          assert.ok(actual[2]>actual[0]*1.5&&actual[2]>actual[1]*1.3,
            "the final exported PDF page "+pageNumber+" must visibly retain the selected imported PDF page's blue reference image; "+
            JSON.stringify({actual,width:raster.width,height:raster.height}));
        }
      }
    }finally{
      if(rasterDirectory)fs.rmSync(rasterDirectory,{recursive:true,force:true});
      await pdfDocument.destroy();
    }
    await page.close();
  }finally{
    await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
});


test("PDF.js converts the selected imported PDF page into a 300-DPI print image",{
  timeout:240000
},async()=>{
  const port=4174;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  const browser=await launchPrintBrowser();
  try{
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    await page.goto(baseUrl,{waitUntil:"domcontentloaded"});
    const pdfBase64=createTwoPagePdfFixture().toString("base64");
    const rotated270Base64=createTwoPagePdfFixture(270).toString("base64");
    const rotated180Base64=createTwoPagePdfFixture(180).toString("base64");
    const scaledUserUnitBase64=createTwoPagePdfFixture(0,2).toString("base64");
    const validPngBase64=createSolidPng(1,1,28,110,180).toString("base64");
    const invalidImageBase64Bytes=Array.from([1,2,3,4,5]);
    const rendered=await page.evaluate(async({pdfBase64,rotated270Base64,rotated180Base64,scaledUserUnitBase64,mixedPaperPdfBase64,validPngBase64,invalidImageBase64Bytes})=>{
      const {prepareInvoicePdfPage,encodeInvoicePdfPrintImage}=await import("/src/utils/invoicePdfPageScanner.js");
      const {verifyInvoiceBackgroundImageFile}=await import("/src/utils/invoiceBackgroundFile.js");
      const {getInvoiceImportedPaperWarning}=await import("/src/utils/invoicePaperMatching.js");
      const {scanInvoicePdfPagePixels}=await import("/src/utils/invoiceLayoutScanner.js");
      const {measureRenderedInvoiceImageAsset}=await import("/src/utils/invoiceRenderedPrintCheck.js");
      const binary=atob(pdfBase64);
      const bytes=Uint8Array.from(binary,character=>character.charCodeAt(0));
      const source=new File([bytes],"two-page-invoice.pdf",{type:"application/pdf"});
      const mixedPaperBytes=Uint8Array.from(
        atob(mixedPaperPdfBase64),character=>character.charCodeAt(0)
      );
      const mixedPaperSource=new File([mixedPaperBytes],"mixed-paper-invoice.pdf",{type:"application/pdf"});
      const mixedPaperPortrait=await prepareInvoicePdfPage(mixedPaperSource,1);
      const mixedPaperLandscape=await prepareInvoicePdfPage(mixedPaperSource,2);
      const mixedPaperWarning={
        portraitOnA5Landscape:getInvoiceImportedPaperWarning(
          mixedPaperPortrait.pageGeometry,"A5","landscape"
        ),
        landscapeOnA5Landscape:getInvoiceImportedPaperWarning(
          mixedPaperLandscape.pageGeometry,"A5","landscape"
        )
      };
      const validImageBytes=Uint8Array.from(atob(validPngBase64),character=>character.charCodeAt(0));
      const validImage=new File([validImageBytes],"reference.png",{type:"image/png"});
      const invalidImage=new File([new Uint8Array(invalidImageBase64Bytes)],"broken-reference.jpg",{type:"image/jpeg"});
      const originalCreateObjectURL=URL.createObjectURL.bind(URL);
      const originalRevokeObjectURL=URL.revokeObjectURL.bind(URL);
      const imageVerifierObjectUrls={created:[],revoked:[]};
      URL.createObjectURL=file=>{
        const url=originalCreateObjectURL(file);
        imageVerifierObjectUrls.created.push(url);
        return url;
      };
      URL.revokeObjectURL=url=>{
        imageVerifierObjectUrls.revoked.push(url);
        originalRevokeObjectURL(url);
      };
      let verifiedImage=null;
      let invalidImageError="";
      try{
        verifiedImage=await verifyInvoiceBackgroundImageFile(validImage);
        try{await verifyInvoiceBackgroundImageFile(invalidImage);}
        catch(error){invalidImageError=String(error?.message||error);}
      }finally{
        URL.createObjectURL=originalCreateObjectURL;
        URL.revokeObjectURL=originalRevokeObjectURL;
      }
      let invalidPdfError="";
      try{
        const invalidPdf=new File([new Uint8Array([1,2,3,4,5])],"invalid-invoice.pdf",{type:"application/pdf"});
        await prepareInvoicePdfPage(invalidPdf,1);
      }catch(error){
        invalidPdfError=String(error?.message||error);
      }
      const portraitPrepared=await prepareInvoicePdfPage(source,1);
      const prepared=await prepareInvoicePdfPage(source,2);
      const makeRotationSource=base64=>{
        const encoded=atob(base64);
        return new File([
          Uint8Array.from(encoded,character=>character.charCodeAt(0))
        ],"rotated-invoice.pdf",{type:"application/pdf"});
      };
      const rotated270=await prepareInvoicePdfPage(makeRotationSource(rotated270Base64),2);
      const rotated180=await prepareInvoicePdfPage(makeRotationSource(rotated180Base64),2);
      const scaledUserUnit=await prepareInvoicePdfPage(makeRotationSource(scaledUserUnitBase64),2);
      const pageImage=prepared.printImage;
      const encodingAttempts={lossless:[],fallback:[]};
      const losslessBlob=await encodeInvoicePdfPrintImage({
        toBlob(callback,type,quality){
          encodingAttempts.lossless.push({type,...(quality===undefined?{}:{quality})});
          callback(new Blob(["lossless-invoice"],{type:"image/png"}));
        }
      });
      const fallbackBlob=await encodeInvoicePdfPrintImage({
        toBlob(callback,type,quality){
          encodingAttempts.fallback.push({type,...(quality===undefined?{}:{quality})});
          callback(type==="image/png"
            ?new Blob([new Uint8Array(10*1024*1024+1)],{type:"image/png"})
            :new Blob(["compressed-invoice"],{type:"image/webp"}));
        }
      });
      let oversizedImageError="";
      try{
        await encodeInvoicePdfPrintImage({
          toBlob(callback,type){
            callback(new Blob([new Uint8Array(10*1024*1024+1)],{type}));
          }
        });
      }catch(error){
        oversizedImageError=String(error?.message||error);
      }
      const scan=scanInvoicePdfPagePixels(prepared.scan);
      const objectUrl=URL.createObjectURL(pageImage.file);
      const printImage=document.createElement("img");
      printImage.src=objectUrl;
      printImage.style.cssText="position:fixed;left:0;top:0;width:297mm;height:210mm;object-fit:contain;";
      document.body.appendChild(printImage);
      try{
        await printImage.decode();
        const assetAudit=measureRenderedInvoiceImageAsset(printImage,document);
        const bitmap=await createImageBitmap(pageImage.file);
        try{
          const canvas=document.createElement("canvas");
          canvas.width=bitmap.width;
          canvas.height=bitmap.height;
          const context=canvas.getContext("2d",{willReadFrequently:true});
          context.drawImage(bitmap,0,0);
          const pixel=context.getImageData(bitmap.width-10,bitmap.height-10,1,1).data;
          return {
            verifiedImage,
            invalidImageError,
            imageVerifierObjectUrls,
            invalidPdfError,
            mixedPaper:{
              portrait:mixedPaperPortrait.pageGeometry,
              landscape:mixedPaperLandscape.pageGeometry,
              warning:mixedPaperWarning
            },
            rotated270:{
              rotationDegrees:rotated270.rotationDegrees,
              width:rotated270.printImage.width,
              height:rotated270.printImage.height,
              effectiveDpi:rotated270.printImage.effectiveDpi,
              pageGeometry:rotated270.pageGeometry
            },
            rotated180:{
              rotationDegrees:rotated180.rotationDegrees,
              width:rotated180.printImage.width,
              height:rotated180.printImage.height,
              effectiveDpi:rotated180.printImage.effectiveDpi,
              pageGeometry:rotated180.pageGeometry
            },
            scaledUserUnit:{
              rotationDegrees:scaledUserUnit.rotationDegrees,
              width:scaledUserUnit.printImage.width,
              height:scaledUserUnit.printImage.height,
              effectiveDpi:scaledUserUnit.printImage.effectiveDpi,
              pageGeometry:scaledUserUnit.pageGeometry
            },
            portrait:{
              width:portraitPrepared.printImage.width,
              height:portraitPrepared.printImage.height,
              effectiveDpi:portraitPrepared.printImage.effectiveDpi,
              pageGeometry:portraitPrepared.pageGeometry
            },
            pageNumber:pageImage.pageNumber,
            pageGeometry:prepared.pageGeometry,
            losslessMimeType:losslessBlob.type,
            losslessAttempts:encodingAttempts.lossless,
            fallbackMimeType:fallbackBlob.type,
            fallbackAttempts:encodingAttempts.fallback,
            oversizedImageError,
            pageCount:pageImage.pageCount,
            rotationDegrees:prepared.rotationDegrees,
            scanSource:scan.source,
            scanPageNumber:scan.pageNumber,
            scanPageCount:scan.pageCount,
            scanWidth:scan.page.width,
            scanHeight:scan.page.height,
            width:pageImage.width,
            height:pageImage.height,
            effectiveDpi:pageImage.effectiveDpi,
            mimeType:pageImage.file.type,
            bytes:pageImage.file.size,
            pixel:[pixel[0],pixel[1],pixel[2],pixel[3]],
            assetAudit
          };
        }finally{
          bitmap.close();
        }
      }finally{
        printImage.remove();
        URL.revokeObjectURL(objectUrl);
      }
    },{
      pdfBase64,rotated270Base64,rotated180Base64,scaledUserUnitBase64,
      mixedPaperPdfBase64:createTwoPageMixedPaperPdfFixture().toString("base64"),
      validPngBase64,invalidImageBase64Bytes
    });
    assert.deepEqual(rendered.verifiedImage,{width:1,height:1},
      "valid imported images should pass the browser decode check");
    assert.match(rendered.invalidImageError,/could not be opened/i,
      "malformed image bytes must fail before they become invoice references");
    assert.equal(rendered.imageVerifierObjectUrls.created.length,2,
      "valid and invalid image verification should each create one temporary object URL");
    assert.deepEqual(rendered.imageVerifierObjectUrls.revoked,rendered.imageVerifierObjectUrls.created,
      "temporary image object URLs must be revoked after both successful and failed verification");
    assert.match(rendered.invalidPdfError,/could not be prepared for scanning and printing/i,
      "a malformed PDF should return a safe import error after the PDF.js loading task is cleaned up");
    assert.equal(rendered.losslessMimeType,"image/png",
      "simple invoice layouts must keep lossless PNG print companions");
    assert.deepEqual(rendered.losslessAttempts,[{type:"image/png"}],
      "WebP compression should not be used when the lossless PNG fits the storage limit");
    assert.equal(rendered.fallbackMimeType,"image/webp",
      "oversized PNG pages should fall back to a bounded WebP image");
    assert.deepEqual(rendered.fallbackAttempts,[{type:"image/png"},{type:"image/webp",quality:0.96}],
      "the lossy fallback should only run after the lossless PNG exceeds the size limit");
    assert.match(rendered.oversizedImageError,/too large to store safely/i,
      "pages that exceed the upload limit in both formats must fail with a clear message");
    assert.equal(rendered.pageNumber,2,"the selected page number must be preserved");
    assert.equal(rendered.pageCount,2,"the PDF page count must be preserved");
    assert.deepEqual(rendered.mixedPaper.portrait,{
      widthMm:210,heightMm:297,orientation:"portrait",pageSize:"A4"
    },"the first selected page must retain its own A4 portrait geometry");
    assert.deepEqual(rendered.mixedPaper.landscape,{
      widthMm:210,heightMm:148,orientation:"landscape",pageSize:"A5"
    },"the second selected page must report its own A5 landscape geometry");
    assert.match(rendered.mixedPaper.warning.portraitOnA5Landscape,/uses A4 portrait paper/,
      "selecting the A4 page must warn when the existing design is A5 landscape");
    assert.equal(rendered.mixedPaper.warning.landscapeOnA5Landscape,"",
      "selecting the A5 landscape page must clear the mismatch warning without reusing page one geometry");
    assert.equal(rendered.rotationDegrees,90,
      "PDF.js must honor the selected PDF page's embedded 90-degree rotation");
    assert.deepEqual(rendered.portrait.pageGeometry,{widthMm:209.9,heightMm:297.04,orientation:"portrait",pageSize:"A4"});
    assert.deepEqual(rendered.pageGeometry,{widthMm:297.04,heightMm:209.9,orientation:"landscape",pageSize:"A4"});
    assert.equal(rendered.rotated270.rotationDegrees,270);
    assert.ok(rendered.rotated270.width>=3300&&rendered.rotated270.height>=2400,
      "270-degree PDF pages must render in landscape at print resolution");
    assert.ok(rendered.rotated270.effectiveDpi>=299);
    assert.deepEqual(rendered.rotated270.pageGeometry,{widthMm:297.04,heightMm:209.9,orientation:"landscape",pageSize:"A4"});
    assert.equal(rendered.rotated180.rotationDegrees,180);
    assert.ok(rendered.rotated180.width>=2400&&rendered.rotated180.height>=3300,
      "180-degree PDF pages must retain portrait page dimensions");
    assert.ok(rendered.rotated180.effectiveDpi>=299);
    assert.deepEqual(rendered.rotated180.pageGeometry,{widthMm:209.9,heightMm:297.04,orientation:"portrait",pageSize:"A4"});
    assert.equal(rendered.scaledUserUnit.rotationDegrees,0,
      "a non-default UserUnit must not change the source page's rotation");
    assert.deepEqual(rendered.scaledUserUnit.pageGeometry,{
      widthMm:419.81,heightMm:594.08,orientation:"portrait",pageSize:null
    },"PDF.js must include the uploaded page's UserUnit when measuring physical paper dimensions");
    assert.ok(rendered.scaledUserUnit.height>=3590&&rendered.scaledUserUnit.height<=3600,
      "a two-times UserUnit page must use its actual larger physical extent when rendering");
    assert.ok(rendered.scaledUserUnit.effectiveDpi>150&&rendered.scaledUserUnit.effectiveDpi<160,
      "effective print DPI must report the real resolution after the bounded render size is applied");
    assert.equal(rendered.scanSource,"pdf");
    assert.equal(rendered.scanPageNumber,2,"the layout scan should come from the same selected PDF page");
    assert.equal(rendered.scanPageCount,2);
    assert.ok(rendered.scanWidth<=900&&rendered.scanHeight<=1250,
      "the layout scan render should remain bounded to its lightweight analysis resolution");
    assert.ok(rendered.portrait.width>=2400&&rendered.portrait.height>=3300,
      "portrait PDFs should render at close to A4 300-DPI pixel dimensions");
    assert.ok(rendered.portrait.effectiveDpi>=299,
      "portrait PDF print companions should preserve 300-DPI resolution");
    assert.ok(rendered.width>=3300&&rendered.height>=2400,
      "landscape PDFs should render with the long edge at the 300-DPI pixel cap");
    assert.ok(rendered.effectiveDpi>=299,
      "landscape PDF print companions should preserve 300-DPI resolution rather than being width-capped");
    assert.equal(rendered.mimeType,"image/png",
      "the simple PDF fixture should use a lossless PNG print companion");
    assert.ok(rendered.bytes>0&&rendered.bytes<10*1024*1024,
      "the print companion must remain within the upload size limit");
    assert.ok(rendered.pixel[2]>rendered.pixel[0]*1.5&&rendered.pixel[2]>rendered.pixel[1]*1.3,
      "the raster must contain pixels from selected PDF page two, not page one");
    assert.equal(rendered.assetAudit.loaded,true,
      "the rendered print image should pass the production image-asset readiness check");
    assert.equal(rendered.assetAudit.rendered,true);
    assert.equal(rendered.assetAudit.objectFit,"contain");
    assert.ok(rendered.assetAudit.effectiveDpi>=299&&rendered.assetAudit.effectiveDpi<=301,
      "the production print audit should measure the PDF sidecar at 300 effective DPI on an A4 page");
    await page.close();
  }finally{
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});

test("Imported image backgrounds preserve their aspect ratio instead of stretching to the invoice page",{
  timeout:180000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    template.blocks=[];
    const squareSvg='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200"><rect width="1200" height="1200" fill="#1a52ad"/></svg>';
    const backgroundUrl="data:image/svg+xml;base64,"+Buffer.from(squareSvg).toString("base64");
    template.background={type:"image",url:backgroundUrl,visible:true,locked:true};
    const {html,pages}=await renderInvoice(template,makeItems(1));
    assert.equal(pages.length,1);
    await page.setContent(html,{waitUntil:"load"});
    await page.waitForFunction(()=>{
      const image=document.querySelector(".design-background");
      return Boolean(image&&image.complete&&image.naturalWidth>0);
    });
    const metrics=await page.locator(".design-background").evaluate(image=>{
      const sheet=document.querySelector(".design-sheet");
      const style=getComputedStyle(image);
      return {
        objectFit:style.objectFit,
        naturalWidth:image.naturalWidth,
        naturalHeight:image.naturalHeight,
        frameWidth:image.getBoundingClientRect().width,
        frameHeight:image.getBoundingClientRect().height,
        pageWidth:sheet.getBoundingClientRect().width,
        pageHeight:sheet.getBoundingClientRect().height
      };
    });
    assert.equal(metrics.objectFit,"contain",
      "a locked background must fit inside the physical page without being stretched");
    assert.equal(metrics.naturalWidth,1200);
    assert.equal(metrics.naturalHeight,1200);
    assert.ok(Math.abs(metrics.frameWidth-metrics.pageWidth)<1);
    assert.ok(Math.abs(metrics.frameHeight-metrics.pageHeight)<1);

    await page.emulateMedia({media:"print"});
    const screenshot=await page.locator(".design-sheet").screenshot({animations:"disabled"});
    const topPixel=readPngPixel(screenshot,Math.floor(metrics.pageWidth/2),8);
    const centerPixel=readPngPixel(screenshot,Math.floor(metrics.pageWidth/2),Math.floor(metrics.pageHeight/2));
    assert.ok(topPixel.red>220&&topPixel.green>220&&topPixel.blue>220,
      "the unused letterbox area should remain white instead of stretching the square reference");
    assert.ok(centerPixel.blue>centerPixel.red*1.5&&centerPixel.blue>centerPixel.green*1.3,
      "the complete source image should remain visible in the center of the invoice sheet");
    const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
    assert.equal(countPdfPages(pdf),1,"preserving the background aspect ratio must not change pagination");
    await page.close();
  }finally{
    await browser.close();
  }
});


test("Chromium keeps very large settlement amounts readable in every built-in invoice template",{
  timeout:240000
},async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const {getInvoiceTemplatePreviewData}=await import("../../frontend/src/utils/invoiceTemplatePreviewData.js");
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1400,height:1800}});
    const items=[{
      orderName:"Industrial textile order · bulk fabric supply",
      designNumber:"TX-BULK-001",
      hsnCode:"5208",
      quantity:24,
      qtyUnit:"PCS",
      cut:5.5,
      MTR:132,
      shortPcs:0,
      unitPrice:987654.32
    }];

    for(const preset of INVOICE_DESIGN_PRESETS){
      const sample=getInvoiceTemplatePreviewData(preset.key,new Date(2026,11,14,12,0,0));
      const template=createInvoiceDesignTemplate("browser-large-settlement-"+preset.key,preset.key);
      const pages=buildInvoiceDesignPages(template,items,{
        itemColumns:baseConfig.itemColumns,
        discountRate:0
      });
      assert.equal(pages.length,1,preset.name+" large settlement invoice should fit on one designed sheet");
      const invoiceConfig={
        ...baseConfig,
        pageSize:template.pageSize,
        invoiceTitle:"TAX INVOICE",
        design:{enabled:true,activeTemplateId:template.id,templates:[template]}
      };
      const html=await ejs.renderFile(templatePath,{
        ...locals,
        profileCompanyName:sample.fields.company_name,
        profileCompanyAddress:sample.fields.company_address,
        profileGstNumber:sample.fields.company_gstin,
        profileEmailAddress:sample.fields.company_email,
        profilePhoneNumber1:sample.fields.company_phone,
        profileBankName:"Sample Bank",
        profileAccountNo:"123456",
        profileBranchName:"",
        profileIfsc:"BANK0001",
        clientCompanyName:sample.fields.customer_name,
        clientAddress:sample.fields.customer_address,
        clientPhoneNumber:sample.fields.customer_phone,
        clientGstNumber:sample.fields.customer_gstin,
        clientState:sample.fields.customer_state,
        clientChallanNumber:sample.fields.challan_no||"CH-BULK",
        ewayBillNo:sample.fields.eway_bill||"",
        orderNumber:"BULK-SETTLEMENT-001",
        createdAt:sample.fields.invoice_date,
        dueDate:sample.fields.due_date,
        subOrders:items,
        invoiceConfig,
        invoicePages:pages,
        orderSubTotal:98765432.10,
        orderTotalCost:98641975.32,
        orderDisRate:0,
        orderDiscountAmount:123456.78,
        orderTax:9,
        orderTaxAmount:4438888.89,
        orderIgstTax:0,
        orderIgstTaxAmount:0,
        orderFinalRevenue:107510753.20,
        orderFinalRevenueRoundOff:0.12,
        orderFinalRevenueAfterRoundOff:107510753.20,
        orderFinalRevenueInWords:"Ten crore seventy five lakh ten thousand seven hundred fifty three only",
        orderPaidAmount:98765432.10,
        dueAmount:87654321.10,
        paymentStatus:"Partial"
      });

      await page.setContent(html,{waitUntil:"load"});
      await page.evaluate(()=>document.fonts.ready);
      await page.emulateMedia({media:"print"});
      const metrics=await page.evaluate(()=>{
        const sheet=document.querySelector(".design-sheet");
        const totalsBlock=sheet.querySelector('.design-block[data-block-id="invoice-totals"]');
        const totals=totalsBlock?.querySelector(".design-totals");
        const settlement=totals?.querySelector(".settlement");
        const signature=sheet.querySelector('.design-block[data-block-id="signature"]');
        const blockBounds=totalsBlock.getBoundingClientRect();
        const walker=document.createTreeWalker(totals,NodeFilter.SHOW_TEXT);
        const fragments=[];
        let node;
        while((node=walker.nextNode())){
          if(!String(node.nodeValue||"").trim())continue;
          const range=document.createRange();
          range.selectNodeContents(node);
          for(const rect of range.getClientRects()){
            if(rect.width>0&&rect.height>0){
              fragments.push({
                text:String(node.nodeValue||"").trim(),
                top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right,
                insideBlock:rect.left>=blockBounds.left-1.5&&rect.top>=blockBounds.top-1.5&&
                  rect.right<=blockBounds.right+1.5&&rect.bottom<=blockBounds.bottom+1.5
              });
            }
          }
        }
        const signatureBounds=signature.getBoundingClientRect();
        const signatureWalker=document.createTreeWalker(signature,NodeFilter.SHOW_TEXT);
        const signatureRects=[];
        let signatureNode;
        while((signatureNode=signatureWalker.nextNode())){
          if(!String(signatureNode.nodeValue||"").trim())continue;
          const range=document.createRange();
          range.selectNodeContents(signatureNode);
          for(const rect of range.getClientRects()){
            if(rect.width>0&&rect.height>0)signatureRects.push(rect);
          }
        }
        const overlapsSignature=fragments.some(fragment=>signatureRects.some(rect=>
          Math.min(fragment.right,rect.right)>Math.max(fragment.left,rect.left)+1&&
          Math.min(fragment.bottom,rect.bottom)>Math.max(fragment.top,rect.top)+1
        ));
        return {
          text:totals?.textContent?.replace(/\s+/gu," ").trim()||"",
          blockWidth:blockBounds.width,
          blockHeight:blockBounds.height,
          blockLeft:blockBounds.left,
          blockRight:blockBounds.right,
          blockTop:blockBounds.top,
          blockBottom:blockBounds.bottom,
          outsideFragments:fragments.filter(fragment=>!fragment.insideBlock),
          totalsWidth:totals?.getBoundingClientRect().width||0,
          totalsHeight:totals?.getBoundingClientRect().height||0,
          settlementScrollWidth:settlement?.scrollWidth||0,
          settlementClientWidth:settlement?.clientWidth||0,
          settlementHeight:settlement?.getBoundingClientRect().height||0,
          settlementDirection:settlement?getComputedStyle(settlement).flexDirection:"",
          paperSize:sheet.getAttribute("data-design-paper-size")||"",
          fragments,
          overlapsSignature
        };
      });
      assert.match(metrics.text,/₹\s*98765432\.10/u,
        preset.name+" must retain the large received amount exactly");
      assert.match(metrics.text,/₹\s*87654321\.10/u,
        preset.name+" must retain the large outstanding amount exactly");
      assert.ok(metrics.blockWidth>0&&metrics.blockHeight>0&&metrics.totalsWidth>0,
        preset.name+" must have a measurable totals block");
      assert.ok(metrics.fragments.length>=10,
        preset.name+" must visibly render every totals label and value");
      assert.ok(metrics.fragments.every(fragment=>fragment.insideBlock),
        preset.name+" must keep every large totals glyph inside the totals block: "+JSON.stringify({
          bounds:{left:metrics.blockLeft,right:metrics.blockRight,top:metrics.blockTop,bottom:metrics.blockBottom},
          outside:metrics.outsideFragments
        }));
      assert.equal(metrics.paperSize,preset.pageSize,
        preset.name+" must expose the correct physical paper size to its print stylesheet");
      assert.equal(metrics.settlementDirection,"row",
        preset.name+" must keep settlement amounts on one compact row without clipping their values");
      assert.ok(metrics.settlementScrollWidth<=metrics.settlementClientWidth+1,
        preset.name+" must not horizontally clip its large Paid/Due settlement row");
      assert.ok(!metrics.overlapsSignature,
        preset.name+" must keep the large settlement row separate from the signature");
      await page.emulateMedia({media:"screen"});
    }
    await page.close();
  }finally{
    await browser.close();
  }
});


test("Chromium keeps the complete long closing group readable on the final PDF page in every built-in template",{
  timeout:300000
},async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const {getInvoiceTemplatePreviewData}=await import("../../frontend/src/utils/invoiceTemplatePreviewData.js");
  const browser=await launchPrintBrowser();
  let pdfjs=null;
  try{
    const page=await browser.newPage({viewport:{width:1400,height:1800}});
    const items=makeItems(18,{longDescriptions:true,multilingual:true});
    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(
      frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs"
    );
    pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const companyName="Bhanderi Textile & Embroidery Works";
    const closingBlockIds=[
      "amount-in-words","bank-details","terms-heading","terms",
      "totals-panel","invoice-totals","signature-rule","signature"
    ];
    const textBlockIds=["amount-in-words","bank-details","terms","invoice-totals","signature"];

    for(const preset of INVOICE_DESIGN_PRESETS){
      const sample=getInvoiceTemplatePreviewData(preset.key,new Date(2026,11,14,12,0,0));
      const template=createInvoiceDesignTemplate("browser-closing-group-"+preset.key,preset.key);
      const pages=buildInvoiceDesignPages(template,items,{
        itemColumns:baseConfig.itemColumns,
        discountRate:0
      });
      assert.ok(pages.length>1,preset.name+" must exercise real multipage closing placement");
      const bankMarker="BANK-CLOSING-"+preset.key.toUpperCase();
      const wordsMarker="WORDS-CLOSING-"+preset.key.toUpperCase();
      const invoiceConfig={
        ...baseConfig,
        pageSize:template.pageSize,
        invoiceTitle:"TAX INVOICE",
        design:{enabled:true,activeTemplateId:template.id,templates:[template]}
      };
      const html=await ejs.renderFile(templatePath,{
        ...locals,
        profileCompanyName:companyName,
        profileCompanyAddress:sample.fields.company_address,
        profileGstNumber:sample.fields.company_gstin,
        profileEmailAddress:sample.fields.company_email,
        profilePhoneNumber1:sample.fields.company_phone,
        profileBankName:bankMarker+" National Cooperative Banking and International Financial Services Corporation",
        profileAccountNo:"00001234567890123456789012345678901234567890",
        profileBranchName:"Ring Road Commercial and International Textile Market Branch, Surat, Gujarat, India",
        profileIfsc:"BANK012345678901",
        clientCompanyName:sample.fields.customer_name,
        clientAddress:sample.fields.customer_address,
        clientPhoneNumber:sample.fields.customer_phone,
        clientGstNumber:sample.fields.customer_gstin,
        clientState:sample.fields.customer_state,
        clientChallanNumber:sample.fields.challan_no||"CH-CLOSING",
        ewayBillNo:sample.fields.eway_bill||"",
        orderNumber:"CLOSING-GROUP-"+preset.key.toUpperCase(),
        createdAt:sample.fields.invoice_date,
        dueDate:sample.fields.due_date,
        subOrders:items,
        invoiceConfig,
        invoicePages:pages,
        orderSubTotal:2023.57,
        orderTotalCost:2023.57,
        orderDisRate:0,
        orderDiscountAmount:0,
        orderTax:9,
        orderTaxAmount:91.06,
        orderIgstTax:0,
        orderIgstTaxAmount:0,
        orderFinalRevenue:2114.63,
        orderFinalRevenueRoundOff:0,
        orderFinalRevenueAfterRoundOff:2114.63,
        orderFinalRevenueInWords:wordsMarker+" Two thousand one hundred fourteen rupees and sixty three paise only",
        orderPaidAmount:1234.56,
        dueAmount:880.07,
        paymentStatus:"Partial"
      });

      await page.setContent(html,{waitUntil:"load"});
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet img"))
        .every(image=>image.complete&&image.naturalWidth>0));
      await page.emulateMedia({media:"print"});

      const rendered=await page.evaluate(({closingBlockIds,textBlockIds})=>{
        const measure=(sheet,id)=>{
          const block=sheet.querySelector('.design-block[data-block-id="'+id+'"]');
          if(!block)return null;
          const bounds=block.getBoundingClientRect();
          const range=document.createRange();
          range.selectNodeContents(block);
          const fragments=Array.from(range.getClientRects()).filter(rect=>rect.width>0&&rect.height>0);
          const outside=fragments.filter(rect=>
            rect.left<bounds.left-1.5||rect.top<bounds.top-1.5||
            rect.right>bounds.right+1.5||rect.bottom>bounds.bottom+1.5
          );
          return {
            text:block.textContent.replace(/\\s+/gu," ").trim(),
            width:Number(bounds.width.toFixed(2)),
            height:Number(bounds.height.toFixed(2)),
            left:Number(bounds.left.toFixed(2)),
            right:Number(bounds.right.toFixed(2)),
            clientHeight:block.clientHeight,
            scrollHeight:block.scrollHeight,
            fragmentCount:fragments.length,
            outside:outside.map(rect=>({
              left:Number(rect.left.toFixed(2)),top:Number(rect.top.toFixed(2)),
              right:Number(rect.right.toFixed(2)),bottom:Number(rect.bottom.toFixed(2))
            }))
          };
        };
        return Array.from(document.querySelectorAll(".design-sheet")).map(sheet=>({
          pageNumber:Number(sheet.getAttribute("data-page-number")),
          totalPages:Number(sheet.getAttribute("data-page-total-pages")),
          itemNumbers:Array.from(sheet.querySelectorAll(".design-items tbody tr"))
            .map(row=>Number(row.getAttribute("data-item-number"))),
          closing:Object.fromEntries(closingBlockIds.map(id=>[id,measure(sheet,id)])),
          textBlocks:Object.fromEntries(textBlockIds.map(id=>[id,measure(sheet,id)]))
        }));
      },{closingBlockIds,textBlockIds});

      assert.equal(rendered.length,pages.length,preset.name+" preview sheets must match the page model");
      assert.deepEqual(rendered.map(sheet=>sheet.pageNumber),pages.map(sheet=>sheet.pageNumber),
        preset.name+" page numbers must follow the pagination model");
      assert.ok(rendered.every(sheet=>sheet.totalPages===pages.length),
        preset.name+" every sheet must show the final page count");
      assert.deepEqual(rendered.map(sheet=>sheet.itemNumbers),
        pages.map(sheet=>sheet.rows.map(row=>Number(row.itemNumber))),
        preset.name+" each sheet must preserve its exact item allocation");
      assert.deepEqual(rendered.flatMap(sheet=>sheet.itemNumbers),items.map((_,index)=>index+1),
        preset.name+" all saved item rows must appear once and in order");

      rendered.slice(0,-1).forEach(sheet=>{
        closingBlockIds.forEach(id=>{
          assert.equal(sheet.closing[id],null,
            preset.name+" must not split "+id+" onto an earlier item page");
        });
      });
      const finalSheet=rendered.at(-1);
      closingBlockIds.forEach(id=>{
        assert.ok(finalSheet.closing[id],
          preset.name+" must keep "+id+" on the final sheet");
      });
      assert.ok(finalSheet.textBlocks["bank-details"].text.includes(bankMarker),
        preset.name+" must preserve the complete bank value");
      assert.ok(finalSheet.textBlocks["amount-in-words"].text.includes(wordsMarker),
        preset.name+" must preserve the amount-in-words value");
      assert.ok(finalSheet.textBlocks["terms"].text.includes("Please contact us promptly"),
        preset.name+" must preserve the terms text");
      assert.ok(finalSheet.textBlocks["signature"].text.includes("Authorised Signatory"),
        preset.name+" must preserve the signatory");

      const bankBounds=finalSheet.closing["bank-details"];
      const totalsPanelBounds=finalSheet.closing["totals-panel"];
      const minimumBankTotalsGapPx=preset.pageSize==="A5"?1.5:3;
      assert.ok(bankBounds.right<=totalsPanelBounds.left-minimumBankTotalsGapPx,
        preset.name+" must preserve a visible gap between bank details and the totals panel: "+
        JSON.stringify({bankRight:bankBounds.right,totalsPanelLeft:totalsPanelBounds.left,minimumGap:minimumBankTotalsGapPx}));

      textBlockIds.forEach(id=>{
        const measured=finalSheet.textBlocks[id];
        assert.ok(measured.width>0&&measured.height>0&&measured.fragmentCount>0,
          preset.name+" "+id+" must have measurable visible text");
        assert.deepEqual(measured.outside,[],
          preset.name+" "+id+" must keep every rendered text line inside its block: "+JSON.stringify(measured));
        assert.ok(measured.scrollHeight<=measured.clientHeight+2,
          preset.name+" "+id+" must not clip its wrapped content: "+JSON.stringify(measured));
      });
      assert.ok(finalSheet.textBlocks["invoice-totals"].text.includes("1234.56"),
        preset.name+" must keep the received amount with the final totals");
      assert.ok(finalSheet.textBlocks["invoice-totals"].text.includes("880.07"),
        preset.name+" must keep the balance due with the final totals");

      const pdf=await page.pdf({
        preferCSSPageSize:true,
        printBackground:true,
        displayHeaderFooter:false
      });
      assert.equal(countPdfPages(pdf),pages.length,
        preset.name+" physical PDF page count must match the pagination model");
      const task=pdfjs.getDocument({
        data:new Uint8Array(pdf),
        useSystemFonts:true,
        isEvalSupported:false
      });
      const pdfDocument=await task.promise;
      try{
        assert.equal(pdfDocument.numPages,pages.length,
          preset.name+" PDF.js must independently confirm every physical page");
        const pdfTexts=[];
        for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
          const pdfPage=await pdfDocument.getPage(pageNumber);
          const textContent=await pdfPage.getTextContent();
          pdfTexts.push(textContent.items.map(item=>String(item.str||"")).join(" ")
            .replace(/\\s+/gu," ").trim());
        }
        const normalizePdfMarker=value=>String(value||"").normalize("NFC")
          .replace(/[^a-z0-9]/giu,"").toLowerCase();
        pdfTexts.slice(0,-1).forEach((value,index)=>{
            assert.ok(!normalizePdfMarker(value).includes(normalizePdfMarker(bankMarker)),
            preset.name+" bank details must not print before the final PDF page "+(index+1));
          assert.ok(!normalizePdfMarker(value).includes(normalizePdfMarker(wordsMarker)),
            preset.name+" amount in words must not print before the final PDF page "+(index+1));
          assert.ok(!value.includes("1234.56")&&!value.includes("880.07"),
            preset.name+" paid and due amounts must not print before the final PDF page "+(index+1));
        });
        const lastPdfText=pdfTexts.at(-1);
        assert.ok(normalizePdfMarker(lastPdfText).includes(normalizePdfMarker(bankMarker)),
          preset.name+" actual PDF must retain the bank details on the final page");
        assert.ok(normalizePdfMarker(lastPdfText).includes(normalizePdfMarker(wordsMarker)),
          preset.name+" actual PDF must retain amount in words on the final page");
        assert.ok(lastPdfText.includes("1234.56")&&lastPdfText.includes("880.07"),
          preset.name+" actual PDF must retain paid and due amounts on the final page");
      }finally{
        await pdfDocument.destroy();
      }
    }
    await page.close();
  }finally{
    if(pdfjs)await browser.close();
    else await browser.close();
  }
});


test("Chromium keeps long business and customer identities inside every built-in template",{
  timeout:240000
},async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const {getInvoiceTemplatePreviewData}=await import("../../frontend/src/utils/invoiceTemplatePreviewData.js");
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1400,height:1800}});
    const items=makeItems(2);
    const identity={
      company_name:"Bhanderi Textile & Embroidery Works",
      company_address:"Plot 24, Udhna Industrial Estate, Surat, Gujarat 394210 · ઉધના, સુરત",
      company_gstin:"24ABCDE1234F1Z5",
      company_phone:"+91 98765 43210",
      company_email:"accounts@bhanderi-textile.in",
      customer_name:"શ્રી રાધે કૃષ્ણા ફેશન હાઉસ",
      customer_address:"Shop 18, New Textile Market, Ring Road, Surat, Gujarat 395002 · सूरत, गुजरात",
      customer_phone:"+91 98765 00000",
      customer_gstin:"24XYZDE5678F1Z2",
      customer_state:"Gujarat · ગુજરાત",
      invoice_no:"SUR/26-27/000184",
      challan_no:"CH/TX/2026/00184",
      eway_bill:"2410 1234 5678 9012",
      amount_words:"Eleven lakh twenty-two thousand three hundred thirty-three only"
    };
    const requiredFields=[
      "company-name","company-address","company-phone","company-email","company-gstin",
      "customer-name","customer-address","customer-phone","customer-gstin","customer-state"
    ];
    const requiredFieldGroups=[
      ["invoice-no","invoice-number"],
      ["challan-no"],
      ["eway-bill"],
      ["amount-in-words"]
    ];
    const expectedRenderedFields=[
      {ids:["company-name"],value:identity.company_name},
      {ids:["company-address"],value:identity.company_address},
      {ids:["company-phone"],value:identity.company_phone},
      {ids:["company-email"],value:identity.company_email},
      {ids:["company-gstin"],value:identity.company_gstin},
      {ids:["customer-name"],value:identity.customer_name},
      {ids:["customer-address"],value:identity.customer_address},
      {ids:["customer-phone"],value:identity.customer_phone},
      {ids:["customer-gstin"],value:identity.customer_gstin},
      {ids:["customer-state"],value:identity.customer_state},
      {ids:["invoice-no","invoice-number"],value:identity.invoice_no},
      {ids:["challan-no"],value:identity.challan_no},
      {ids:["eway-bill"],value:identity.eway_bill},
      {ids:["amount-in-words"],value:identity.amount_words}
    ];

    for(const preset of INVOICE_DESIGN_PRESETS){
      const sample=getInvoiceTemplatePreviewData(preset.key,new Date(2026,11,14,12,0,0));
      const template=createInvoiceDesignTemplate("browser-long-identities-"+preset.key,preset.key);
      const pages=buildInvoiceDesignPages(template,items,{
        itemColumns:baseConfig.itemColumns,
        discountRate:0
      });
      const invoiceConfig={
        ...baseConfig,
        pageSize:template.pageSize,
        invoiceTitle:"TAX INVOICE",
        design:{enabled:true,activeTemplateId:template.id,templates:[template]}
      };
      const html=await ejs.renderFile(templatePath,{
        ...locals,
        profileCompanyName:identity.company_name,
        profileCompanyAddress:identity.company_address,
        profileGstNumber:identity.company_gstin,
        profileEmailAddress:identity.company_email,
        profilePhoneNumber1:identity.company_phone,
        profileBankName:"Sample Bank",
        profileAccountNo:"123456",
        profileBranchName:"",
        profileIfsc:"BANK0001",
        clientCompanyName:identity.customer_name,
        clientAddress:identity.customer_address,
        clientPhoneNumber:identity.customer_phone,
        clientGstNumber:identity.customer_gstin,
        clientState:identity.customer_state,
        clientChallanNumber:identity.challan_no,
        ewayBillNo:identity.eway_bill,
        orderNumber:identity.invoice_no,
        createdAt:sample.fields.invoice_date,
        dueDate:sample.fields.due_date,
        subOrders:items,
        invoiceConfig,
        invoicePages:pages,
        orderSubTotal:200,
        orderTotalCost:200,
        orderDisRate:0,
        orderDiscountAmount:0,
        orderTax:9,
        orderTaxAmount:9,
        orderIgstTax:0,
        orderIgstTaxAmount:0,
        orderFinalRevenue:236,
        orderFinalRevenueRoundOff:0,
        orderFinalRevenueAfterRoundOff:236,
        orderFinalRevenueInWords:identity.amount_words,
        orderPaidAmount:50,
        dueAmount:186,
        paymentStatus:"Partial"
      });

      await page.setContent(html,{waitUntil:"load"});
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet img"))
        .every(image=>image.complete&&image.naturalWidth>0));
      await page.emulateMedia({media:"print"});

      const audit=await page.evaluate(({requiredFields,requiredFieldGroups})=>{
        const sheet=document.querySelector(".design-sheet");
        const missingRequiredGroups=requiredFieldGroups.filter(group=>
          !group.some(id=>sheet.querySelector('.design-block[data-block-id="'+id+'"]'))
        );
        const additionalRequiredFields=requiredFieldGroups
          .map(group=>group.find(id=>sheet.querySelector('.design-block[data-block-id="'+id+'"]')))
          .filter(Boolean);
        const requiredFieldIds=[...requiredFields,...additionalRequiredFields];
        const measurements=requiredFieldIds.map(id=>{
          const block=sheet.querySelector('.design-block[data-block-id="'+id+'"]');
          if(!block)return {id,missing:true};
          const bounds=block.getBoundingClientRect();
          const range=document.createRange();
          range.selectNodeContents(block);
          const fragments=Array.from(range.getClientRects())
            .filter(rect=>rect.width>0&&rect.height>0);
          const outside=fragments.filter(rect=>
            rect.left<bounds.left-1.5||rect.top<bounds.top-1.5||
            rect.right>bounds.right+1.5||rect.bottom>bounds.bottom+1.5
          );
          return {
            id,
            text:block.textContent.replace(/\s+/gu," ").trim(),
            width:Number(bounds.width.toFixed(2)),
            height:Number(bounds.height.toFixed(2)),
            scrollWidth:block.scrollWidth,
            clientWidth:block.clientWidth,
            scrollHeight:block.scrollHeight,
            clientHeight:block.clientHeight,
            fragmentCount:fragments.length,
            outside:outside.map(rect=>({
              left:Number((rect.left-bounds.left).toFixed(2)),
              top:Number((rect.top-bounds.top).toFixed(2)),
              right:Number((rect.right-bounds.right).toFixed(2)),
              bottom:Number((rect.bottom-bounds.bottom).toFixed(2))
            }))
          };
        });
        const textFragments=requiredFieldIds.flatMap(id=>{
          const block=sheet.querySelector('.design-block[data-block-id="'+id+'"]');
          if(!block)return [];
          const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
          const fragments=[];
          let textNode;
          while((textNode=walker.nextNode())){
            if(!String(textNode.nodeValue||"").trim())continue;
            const range=document.createRange();
            range.selectNodeContents(textNode);
            Array.from(range.getClientRects())
              .filter(rect=>rect.width>0&&rect.height>0)
              .forEach(rect=>fragments.push({
                blockId:id,
                text:String(textNode.nodeValue||"").replace(/\s+/gu," ").trim().slice(0,80),
                left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom
              }));
          }
          return fragments;
        });
        const otherTextFragments=Array.from(sheet.querySelectorAll(".design-block"))
          .filter(block=>!requiredFieldIds.includes(block.getAttribute("data-block-id")))
          .filter(block=>{
            const style=getComputedStyle(block);
            const rect=block.getBoundingClientRect();
            return style.display!=="none"&&style.visibility!=="hidden"&&
              Number.parseFloat(style.opacity||"1")>0&&rect.width>0&&rect.height>0;
          })
          .flatMap(block=>{
            const id=block.getAttribute("data-block-id")||"";
            const walker=document.createTreeWalker(block,NodeFilter.SHOW_TEXT);
            const fragments=[];
            let textNode;
            while((textNode=walker.nextNode())){
              if(!String(textNode.nodeValue||"").trim())continue;
              const range=document.createRange();
              range.selectNodeContents(textNode);
              Array.from(range.getClientRects())
                .filter(rect=>rect.width>0&&rect.height>0)
                .forEach(rect=>fragments.push({
                  blockId:id,
                  text:String(textNode.nodeValue||"").replace(/\s+/gu," ").trim().slice(0,80),
                  left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom
                }));
            }
            return fragments;
          });
        const otherContentCollisions=[];
        for(let firstIndex=0;firstIndex<otherTextFragments.length;firstIndex+=1){
          const first=otherTextFragments[firstIndex];
          for(let secondIndex=firstIndex+1;secondIndex<otherTextFragments.length;secondIndex+=1){
            const second=otherTextFragments[secondIndex];
            if(first.blockId===second.blockId)continue;
            const overlapWidth=Math.min(first.right,second.right)-
              Math.max(first.left,second.left);
            const overlapHeight=Math.min(first.bottom,second.bottom)-
              Math.max(first.top,second.top);
            if(overlapWidth>1&&overlapHeight>1&&overlapWidth*overlapHeight>4){
              otherContentCollisions.push({
                firstBlock:first.blockId,
                secondBlock:second.blockId,
                firstText:first.text,
                secondText:second.text,
                overlapWidth:Number(overlapWidth.toFixed(2)),
                overlapHeight:Number(overlapHeight.toFixed(2))
              });
            }
          }
        }
        const identityContentCollisions=[];
        for(const identityFragment of textFragments){
          for(const otherFragment of otherTextFragments){
            const overlapWidth=Math.min(identityFragment.right,otherFragment.right)-
              Math.max(identityFragment.left,otherFragment.left);
            const overlapHeight=Math.min(identityFragment.bottom,otherFragment.bottom)-
              Math.max(identityFragment.top,otherFragment.top);
            if(overlapWidth>1&&overlapHeight>1&&overlapWidth*overlapHeight>4){
              identityContentCollisions.push({
                identityBlock:identityFragment.blockId,
                otherBlock:otherFragment.blockId,
                identityText:identityFragment.text,
                otherText:otherFragment.text,
                overlapWidth:Number(overlapWidth.toFixed(2)),
                overlapHeight:Number(overlapHeight.toFixed(2))
              });
            }
          }
        }
        const collisions=[];
        for(let firstIndex=0;firstIndex<textFragments.length;firstIndex+=1){
          const first=textFragments[firstIndex];
          for(let secondIndex=firstIndex+1;secondIndex<textFragments.length;secondIndex+=1){
            const second=textFragments[secondIndex];
            if(first.blockId===second.blockId)continue;
            const overlapWidth=Math.min(first.right,second.right)-Math.max(first.left,second.left);
            const overlapHeight=Math.min(first.bottom,second.bottom)-Math.max(first.top,second.top);
            if(overlapWidth>1&&overlapHeight>1&&overlapWidth*overlapHeight>4){
              collisions.push({
                firstBlock:first.blockId,
                secondBlock:second.blockId,
                firstText:first.text,
                secondText:second.text,
                overlapWidth:Number(overlapWidth.toFixed(2)),
                overlapHeight:Number(overlapHeight.toFixed(2))
              });
            }
          }
        }
        return {measurements,collisions,identityContentCollisions,otherContentCollisions,missingRequiredGroups};
      },{requiredFields,requiredFieldGroups});
      const missing=audit.measurements.filter(item=>item.missing);
      assert.deepEqual(missing,[],preset.name+" must provide all key identity fields in its template");
      assert.deepEqual(audit.missingRequiredGroups,[],
        preset.name+" must include an invoice number, challan reference, e-way bill and amount-in-words field");
      expectedRenderedFields.forEach(({ids,value})=>{
        const measurement=audit.measurements.find(item=>ids.includes(item.id));
        assert.ok(measurement,
          preset.name+" must measure "+ids.join("/")+" in the rendered invoice");
        assert.ok(measurement.text.includes(value),
          preset.name+" must render the full "+ids.join("/")+" value without truncating or dropping it: "+
            JSON.stringify({expected:value,actual:measurement.text}));
      });
      assert.deepEqual(audit.collisions,[],
        preset.name+" must not let long multilingual identity text collide with adjacent fields: "+
          JSON.stringify(audit.collisions));
      assert.deepEqual(audit.identityContentCollisions,[],
        preset.name+" must keep long multilingual identity fields clear of every other visible invoice block: "+
          JSON.stringify(audit.identityContentCollisions));
      assert.deepEqual(audit.otherContentCollisions,[],
        preset.name+" must not overlap text across any other visible invoice blocks: "+
          JSON.stringify(audit.otherContentCollisions));
      const overflow=audit.measurements.filter(item=>
        item.outside.length||
        item.scrollWidth>item.clientWidth+1||
        item.scrollHeight>item.clientHeight+1
      );
      assert.deepEqual(overflow,[],
        preset.name+" must keep long English, Gujarati and Hindi business/customer details inside each field: "+
          JSON.stringify(overflow));
      const output=await page.pdf({
        preferCSSPageSize:true,
        printBackground:true,
        displayHeaderFooter:false
      });
      assert.equal(countPdfPages(output),pages.length,
        preset.name+" must not create an extra page while printing long identity details");
      await page.emulateMedia({media:"screen"});
    }
    await page.close();
  }finally{
    await browser.close();
  }
});



test("Browser-measured multilingual item rows reserve space for preserved repeated whitespace and tabs",{
  timeout:90000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const itemTable=template.blocks.find(block=>block.type==="items_table");
    itemTable.fontSize=10;
    itemTable.tableCellPadding=1;
    itemTable.lineHeight=1.25;
    itemTable.autoFitText=false;
    itemTable.columns=[
      {key:"description",label:"વસ્તુ / Description",width:20,visible:true,order:0},
      {key:"quantity",label:"Qty",width:40,visible:true,order:1},
      {key:"amount",label:"Amount",width:40,visible:true,order:2}
    ];
    const items=makeItems(2);
    items[0].orderName="ગુજરાતી"+" ".repeat(60)+"fabric description";
    items[1].orderName="ગુજરાતી"+"\t".repeat(8)+"fabric description";
    const {html,pages}=await renderInvoice(template,items);
    assert.equal(pages.length,1);
    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.emulateMedia({media:"print"});
    const {countRenderedTextLinesFromRects}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
    const rendered=await page.evaluate(()=>{
      return Array.from(document.querySelectorAll(".design-items tbody tr")).map(row=>{
        const cell=row.querySelector('td[data-column-key="description"]');
        const text=cell?.querySelector(".design-cell-text");
        const range=document.createRange();
        if(text)range.selectNodeContents(text);
        const fragments=Array.from(range.getClientRects()).filter(rect=>rect.width>0&&rect.height>0);
        const lineFragments=fragments.map(rect=>({top:Number(rect.top),height:Number(rect.height)}));
        return {
          itemNumber:Number(row.getAttribute("data-item-number"))||0,
          estimatedLines:Number(cell?.getAttribute("data-estimated-lines"))||0,
          estimatedRowHeightMm:Number(row.getAttribute("data-estimated-height-mm"))||0,
          lineFragments,
          renderedRowHeightMm:(row.getBoundingClientRect().height||0)*25.4/96,
          tabSize:text?getComputedStyle(text).tabSize:""
        };
      });
    });
    rendered.forEach(row=>{row.renderedLines=countRenderedTextLinesFromRects(row.lineFragments);});
    assert.equal(rendered.length,2);
    assert.deepEqual(rendered.map(row=>row.tabSize),["8","8"],
      "tab-based descriptions must use the same explicit eight-space tab stops as the estimator");
    rendered.forEach(row=>{
      assert.ok(row.renderedLines>1,
        "the real print cell must preserve and wrap whitespace for item "+row.itemNumber+": "+JSON.stringify(row));
      assert.ok(row.estimatedLines>=row.renderedLines,
        "the item-row estimator must reserve at least the browser-measured line count: "+JSON.stringify(row));
      assert.ok(row.estimatedRowHeightMm+0.75>=row.renderedRowHeightMm,
        "the estimated row height must not be materially shorter than the rendered row: "+JSON.stringify(row));
    });
    await page.close();
  }finally{
    await browser.close();
  }
});


test("Browser-measured consecutive and word-separated tabs follow eight-space stops",{
  timeout:90000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const itemTable=template.blocks.find(block=>block.type==="items_table");
    itemTable.x=5;
    itemTable.y=8;
    itemTable.w=90;
    itemTable.h=85;
    itemTable.fontSize=12;
    itemTable.tableCellPadding=1;
    itemTable.lineHeight=1.25;
    itemTable.autoFitText=false;
    itemTable.columns=[
      {key:"description",label:"Description",width:8,visible:true,order:0},
      {key:"quantity",label:"Qty",width:92,visible:true,order:1}
    ];
    const items=makeItems(2);
    items[0].orderName="A"+"\t".repeat(20)+"X";
    items[1].orderName=Array.from({length:20},(_,index)=>index%2?"B":"A").join("\t");
    const {html,pages}=await renderInvoice(template,items);
    assert.equal(pages.length,1);
    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.emulateMedia({media:"print"});
    const {countRenderedTextLinesFromRects}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
    const rendered=await page.evaluate(()=>{
      return Array.from(document.querySelectorAll(".design-items tbody tr")).map(row=>{
        const cell=row.querySelector('td[data-column-key="description"]');
        const text=cell?.querySelector(".design-cell-text");
        const range=document.createRange();
        if(text)range.selectNodeContents(text);
        const fragments=Array.from(range.getClientRects()).filter(rect=>rect.width>0&&rect.height>0);
        const lineFragments=fragments.map(rect=>({top:Number(rect.top),height:Number(rect.height)}));
        return {
          estimatedLines:Number(cell?.getAttribute("data-estimated-lines"))||0,
          estimatedRowHeightMm:Number(row.getAttribute("data-estimated-height-mm"))||0,
          lineFragments,
          renderedRowHeightMm:(row.getBoundingClientRect().height||0)*25.4/96,
          tabSize:text?getComputedStyle(text).tabSize:""
        };
      });
    });
    rendered.forEach(row=>{row.renderedLines=countRenderedTextLinesFromRects(row.lineFragments);});
    assert.equal(rendered.length,2);
    assert.deepEqual(rendered.map(row=>row.tabSize),["8","8"]);
    assert.equal(rendered[0].renderedLines,2,
      "a consecutive tab run should hang before the next visible word: "+JSON.stringify(rendered[0]));
    assert.ok(rendered[1].renderedLines>=8,
      "word-separated tabs should create multiple visible browser lines: "+JSON.stringify(rendered[1]));
    rendered.forEach(row=>{
      assert.ok(row.estimatedLines>=row.renderedLines,
        "the row estimator must reserve every browser-measured line: "+JSON.stringify(row));
      assert.ok(row.estimatedRowHeightMm+0.75>=row.renderedRowHeightMm,
        "estimated row height must not be shorter than the rendered row: "+JSON.stringify(row));
    });
    await page.close();
  }finally{
    await browser.close();
  }
});


test("Browser-measured unbroken multilingual words reserve every grapheme-wrapped line",{
  timeout:90000
},async()=>{
  const browser=await launchPrintBrowser();
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const itemTable=template.blocks.find(block=>block.type==="items_table");
    itemTable.fontSize=12;
    itemTable.tableCellPadding=1;
    itemTable.lineHeight=1.25;
    itemTable.autoFitText=false;
    itemTable.columns=[
      {key:"description",label:"विवरण / Description",width:3,visible:true,order:0},
      {key:"quantity",label:"Qty",width:97,visible:true,order:1}
    ];
    const items=makeItems(1);
    items[0].orderName="ЖЖЖ";
    const {html,pages}=await renderInvoice(template,items);
    assert.equal(pages.length,1);
    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.emulateMedia({media:"print"});
    const {countRenderedTextLinesFromRects}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
    const rendered=await page.evaluate(()=>{
      const row=document.querySelector(".design-items tbody tr");
      const cell=row?.querySelector('td[data-column-key="description"]');
      const text=cell?.querySelector(".design-cell-text");
      const range=document.createRange();
      if(text)range.selectNodeContents(text);
      const fragments=Array.from(range.getClientRects()).filter(rect=>rect.width>0&&rect.height>0);
      const lineFragments=fragments.map(rect=>({top:Number(rect.top),height:Number(rect.height)}));
      return {
        estimatedLines:Number(cell?.getAttribute("data-estimated-lines"))||0,
        estimatedRowHeightMm:Number(row?.getAttribute("data-estimated-height-mm"))||0,
        lineFragments,
        renderedRowHeightMm:(row?.getBoundingClientRect().height||0)*25.4/96,
        cellWidthPx:cell?.getBoundingClientRect().width||0,
        textFontSize:getComputedStyle(text||cell).fontSize
      };
    });
    rendered.renderedLines=countRenderedTextLinesFromRects(rendered.lineFragments);
    assert.equal(rendered.renderedLines,3,
      "the actual narrow browser cell must wrap each wide Cyrillic glyph onto its own line: "+JSON.stringify(rendered));
    assert.ok(rendered.estimatedLines>=rendered.renderedLines,
      "pagination must reserve the browser-measured grapheme line count: "+JSON.stringify(rendered));
    assert.ok(rendered.estimatedRowHeightMm+0.75>=rendered.renderedRowHeightMm,
      "the row-height estimate must not be materially shorter than the browser-measured row: "+JSON.stringify(rendered));
    await page.close();
  }finally{
    await browser.close();
  }
});

test("Chromium PDF export preserves multilingual glyph rendering, invoice text and totals",{
  timeout:180000
},async()=>{
  const browser=await launchPrintBrowser();
  let pdfDocument=null;
  let vite=null;
  try{
    const port=4175;
    const frontendRootForVite=path.join(__dirname,"../../frontend");
    const viteEntry=path.join(frontendRootForVite,"node_modules","vite","bin","vite.js");
    vite=spawn(process.execPath,[
      viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
    ],{
      cwd:frontendRootForVite,
      stdio:"ignore",
      env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
    });
    const baseUrl="http://127.0.0.1:"+port;
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    // The test later loads its own HTML fixture and imports source modules from
    // Vite; waiting for the full SPA bootstrap is unnecessary and flaky in CI.
    await page.goto(baseUrl,{waitUntil:"commit"});
    const requiredScriptKeys=["gu","hi","or","bn","pa","ta","te","kn","ml","si"];
    const template=makeTemplate("A4","portrait");
    template.blocks.find(block=>block.id==="items").fontFamily="Latha";
    template.blocks.find(block=>block.id==="multilingual-grid").fontFamily="Shruti";
    template.blocks.push({
      id:"unsafe-font-preview",type:"text",label:"Unsafe font preview",
      text:"ગુજરાતી unsafe preview",x:5,y:94,w:40,h:4,fontSize:8,
      fontFamily:"Arial; color:red; background-image:url(javascript:alert(1))",
      align:"left",color:"#172335",visible:true
    });
    const items=makeItems(3,{longDescriptions:true,multilingual:true});
    items.forEach(item=>{item.orderName+=" · বাংলা চালান বিবরণ · ਪੰਜਾਬੀ ਵੇਰਵਾ · தமிழ் விவரம் · తెలుగు వివరాలు · ಕನ್ನಡ ವಿವರಗಳು · മലയാളം വിശദാംശങ്ങൾ · සිංහල විස්තර";});
    items[0].orderName="বাংলাગુજરાતીதமிழ்తెలుగు / ગુજરાતી"+String.fromCodePoint(0x1AB0)+"தமிழ் / INV-101 ABC / "+"क्‍ष / क्‌ष / ક્‍ષ / ક્‌ષ · "+items[0].orderName+" · ଓଡ଼ିଆ ପୋଷାକ ବିବରଣୀ";
    const {html,pages}=await renderInvoice(template,items);
    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet img"))
      .every(image=>image.complete&&image.naturalWidth>0));
    const unsafeFontStyles=await page.locator('.design-block[data-block-id="unsafe-font-preview"]').evaluate(element=>{
      const script=element.querySelector(".invoice-script-gu");
      return {
        blockFont:getComputedStyle(element).fontFamily,
        scriptFont:script?getComputedStyle(script).fontFamily:"",
        styleAttribute:element.getAttribute("style")
      };
    });
    assert.ok(unsafeFontStyles.blockFont.startsWith("Arial,"),
      "Chromium must apply the safe Arial fallback to an unsaved block with a hostile font family");
    assert.ok(unsafeFontStyles.scriptFont.includes("Noto Sans Gujarati"),
      "Chromium must retain the Gujarati script font fallback for hostile preview font values");
    assert.doesNotMatch(unsafeFontStyles.styleAttribute,/color:red|background-image|javascript:/i,
      "the browser-parsed block style must not contain declarations injected through fontFamily");
    const scriptRuns=await page.locator(".design-cell-text .invoice-script-bn, .design-cell-text .invoice-script-pa, .design-cell-text .invoice-script-gu, .design-cell-text .invoice-script-hi, .design-cell-text .invoice-script-or, .design-cell-text .invoice-script-ta, .design-cell-text .invoice-script-te, .design-cell-text .invoice-script-kn, .design-cell-text .invoice-script-ml, .design-cell-text .invoice-script-si").evaluateAll(elements=>elements.map(element=>({
      language:element.getAttribute("lang"),
      text:element.textContent,
      fontFamily:getComputedStyle(element).fontFamily
    })));
    assert.ok(scriptRuns.some(run=>run.language==="gu"&&run.text.includes("ગુજરાતી")),
      "Gujarati item text must be isolated in an explicitly language-tagged font run");
    assert.ok(scriptRuns.some(run=>
      run.language==="ta"&&run.text.includes("தமிழ்")&&run.fontFamily.trim().startsWith("Latha,")
    ),"the selected item-table font must be first in Tamil runs where Latha supports the script");
    assert.ok(scriptRuns.filter(run=>run.language==="gu").every(run=>run.fontFamily.includes("Noto Sans Gujarati")),
      "Gujarati item cells must keep a Gujarati-capable font when the selected table font is Tamil-specific");
    assert.ok(scriptRuns.some(run=>run.language==="hi"&&run.text.includes("हिन्दी")),
      "Devanagari item text must be isolated in an explicitly language-tagged font run");
    assert.ok(scriptRuns.some(run=>run.language==="or"&&run.text.includes("ଓଡ଼ିଆ")),
      "Odia item text must be isolated in an explicitly language-tagged font run");
    const additionalScriptExpectations=[
      {language:"bn",sample:"বাংলা",font:"Noto Sans Bengali"},
      {language:"pa",sample:"ਪੰਜਾਬੀ",font:"Noto Sans Gurmukhi"},
      {language:"ta",sample:"தமிழ்",font:"Noto Sans Tamil"},
      {language:"te",sample:"తెలుగు",font:"Noto Sans Telugu"},
      {language:"kn",sample:"ಕನ್ನಡ",font:"Noto Sans Kannada"},
      {language:"ml",sample:"മലയാളം",font:"Noto Sans Malayalam"},
      {language:"si",sample:"සිංහල",font:"Noto Sans Sinhala"}
    ];
    additionalScriptExpectations.forEach(expected=>{
      const run=scriptRuns.find(item=>item.language===expected.language&&item.text.includes(expected.sample));
      assert.ok(run,expected.language+" text must be isolated in an explicitly language-tagged font run");
      assert.ok(run.fontFamily.includes(expected.font),
        expected.language+" text must request its script-specific font before generic fallback");
    });
    const adjacentRunStart=scriptRuns.findIndex((run,index,runs)=>
      run.language==="bn"&&run.text==="বাংলা"&&
      runs[index+1]?.language==="gu"&&runs[index+1]?.text==="ગુજરાતી"&&
      runs[index+2]?.language==="ta"&&runs[index+2]?.text==="தமிழ்"&&
      runs[index+3]?.language==="te"&&runs[index+3]?.text==="తెలుగు"
    );
    assert.ok(adjacentRunStart>=0,
      "directly adjacent Bengali, Gujarati, Tamil and Telugu content must retain four separate font runs");
    const extendedCombiningMark=String.fromCodePoint(0x1AB0);
    assert.ok(scriptRuns.some(run=>run.language==="gu"&&run.text==="ગુજરાતી"+extendedCombiningMark),
      "a combining mark outside the Gujarati block must remain attached to the Gujarati PDF text run");
    assert.ok(scriptRuns.some(run=>run.language==="ta"&&run.text==="தமிழ்"),
      "the next Tamil grapheme must start a fresh font run after the Gujarati combining mark");
    assert.equal(scriptRuns.some(run=>run.text.includes("INV-101 ABC")),false,
      "Latin invoice identifiers must remain outside Indic script font runs");
    for(const conjunct of ["क्‍ष","क्‌ष","ક્‍ષ","ક્‌ષ"]){
      const language=/[\u0A80-\u0AFF]/u.test(conjunct)?"gu":"hi";
      assert.ok(scriptRuns.some(run=>run.language===language&&run.text===conjunct),
        "the custom-design preview must isolate the complete "+language+" join-control conjunct "+conjunct);
    }
    assert.ok(scriptRuns.filter(run=>run.language==="gu").every(run=>run.fontFamily.includes("Noto Sans Gujarati")),
      "Gujarati text must request a Gujarati-specific font before generic fallback");
    assert.ok(scriptRuns.filter(run=>run.language==="hi").every(run=>run.fontFamily.includes("Noto Sans Devanagari")),
      "Devanagari text must request a Devanagari-specific font before generic fallback");
    assert.ok(scriptRuns.filter(run=>run.language==="or").every(run=>run.fontFamily.includes("Noto Sans Oriya")),
      "Odia text must request an Odia-specific font before generic fallback");
    const blankTableScriptRuns=await page.locator(".design-blank-table .invoice-script-bn, .design-blank-table .invoice-script-pa, .design-blank-table .invoice-script-gu, .design-blank-table .invoice-script-hi, .design-blank-table .invoice-script-or, .design-blank-table .invoice-script-ta, .design-blank-table .invoice-script-te, .design-blank-table .invoice-script-kn, .design-blank-table .invoice-script-ml, .design-blank-table .invoice-script-si").evaluateAll(elements=>elements.map(element=>({
      language:element.getAttribute("lang"),
      text:element.textContent,
      fontFamily:getComputedStyle(element).fontFamily
    })));
    assert.ok(blankTableScriptRuns.some(run=>run.language==="gu"&&run.text==="નોંધ"),
      "Gujarati blank-table headings must use their script-aware font run");
    assert.ok(blankTableScriptRuns.some(run=>
      run.language==="gu"&&run.text==="નોંધ"&&run.fontFamily.trim().startsWith("Shruti,")
    ),"the selected blank-table font must be first in Gujarati runs before their script-specific fallbacks");
    assert.ok(blankTableScriptRuns.some(run=>
      run.language==="hi"&&run.text==="टिप्पणी"&&run.fontFamily.includes("Noto Sans Devanagari")
    ),"the Gujarati-capable selected font must not replace the Devanagari fallback stack");
    assert.ok(blankTableScriptRuns.some(run=>run.language==="hi"&&run.text==="टिप्पणी"),
      "Devanagari blank-table headings must use their script-aware font run");
    assert.ok(blankTableScriptRuns.some(run=>run.language==="gu"&&run.text==="ગુજરાતી"),
      "Gujarati blank-table cell values must use their script-aware font run");
    assert.ok(blankTableScriptRuns.some(run=>run.language==="hi"&&run.text==="हिन्दी"),
      "Devanagari blank-table cell values must use their script-aware font run");
    assert.ok(blankTableScriptRuns.some(run=>run.language==="or"&&run.text==="ଓଡ଼ିଆ"),
      "Odia blank-table cell values must use their script-aware font run");
    const expectedBlankTableScriptFonts=[
      {language:"bn",sample:"বাংলা",family:"Noto Sans Bengali"},
      {language:"pa",sample:"ਪੰਜਾਬੀ",family:"Noto Sans Gurmukhi"},
      {language:"ta",sample:"தமிழ்",family:"Noto Sans Tamil"},
      {language:"te",sample:"తెలుగు",family:"Noto Sans Telugu"},
      {language:"kn",sample:"ಕನ್ನಡ",family:"Noto Sans Kannada"},
      {language:"ml",sample:"മലയാളം",family:"Noto Sans Malayalam"},
      {language:"si",sample:"සිංහල",family:"Noto Sans Sinhala"}
    ];
    expectedBlankTableScriptFonts.forEach(expected=>{
      const run=blankTableScriptRuns.find(item=>
        item.language===expected.language&&item.text.includes(expected.sample)
      );
      assert.ok(run,expected.language+" blank-table text must retain its own font run");
      assert.ok(run.fontFamily.includes(expected.family),
        expected.language+" blank-table text must use its script-specific font stack");
    });
    const blankTableFontFamilies={
      bn:"Noto Sans Bengali",pa:"Noto Sans Gurmukhi",gu:"Noto Sans Gujarati",
      hi:"Noto Sans Devanagari",or:"Noto Sans Oriya",ta:"Noto Sans Tamil",
      te:"Noto Sans Telugu",kn:"Noto Sans Kannada",ml:"Noto Sans Malayalam",si:"Noto Sans Sinhala"
    };
    assert.ok(blankTableScriptRuns.every(run=>
      blankTableFontFamilies[run.language]&&run.fontFamily.includes(blankTableFontFamilies[run.language])
    ),"every blank-table script must request its matching font before generic fallback");
    const blankTableCellMeasurements=await page.evaluate(async()=>{
      const {measureRenderedInvoiceDocument}=await import("/src/utils/invoiceRenderedPrintCheck.js");
      const measured=measureRenderedInvoiceDocument(document);
      const block=measured.pages[0]?.blocks?.find(item=>item.id==="multilingual-grid");
      return {
        headerCells:block?.blankTableMetrics?.headerCells||[],
        rows:block?.blankTableMetrics?.rows||[]
      };
    });
    assert.deepEqual(blankTableCellMeasurements.headerCells.map(cell=>cell.text),["નોંધ","टिप्पणी","ଟିପ୍ପଣୀ"],
      "live DOM measurement must capture actual blank-table heading text");
    assert.deepEqual(blankTableCellMeasurements.headerCells.map(cell=>cell.overflowAxes),[[],[],[]],
      "properly fitted blank-table headings must not be reported as clipped");
    assert.deepEqual(blankTableCellMeasurements.rows[0]?.cells?.map(cell=>cell.text),["ગુજરાતી નમૂનો","हिन्दी नमूना","ଓଡ଼ିଆ ନମୁନା"],
      "live DOM measurement must capture full multilingual blank-table cell values");
    assert.deepEqual(blankTableCellMeasurements.rows[0]?.cells?.map(cell=>cell.overflowAxes),[[],[],[]],
      "properly fitted multilingual blank-table values must not be reported as clipped");
    assert.deepEqual(blankTableCellMeasurements.rows[1]?.cells?.map(cell=>cell.text),[
      "বাংলা / ਪੰਜਾਬੀ","தமிழ் / తెలుగు","ಕನ್ನಡ / മലയാളം / සිංහල"
    ],"live DOM measurement must capture all seven additional Indic scripts in the second blank-table row");
    assert.ok(blankTableCellMeasurements.rows[1]?.cells?.every(cell=>
      Array.isArray(cell.overflowAxes)&&cell.overflowAxes.length===0
    ),"every newly added Indic script cell must fit inside its blank-table column without clipping");
    assert.ok(blankTableCellMeasurements.rows[1]?.cells?.every(cell=>
      Number(cell.actualLines)>=1&&cell.lineCountSource==="range"
    ),"the second multilingual row must use actual Range-based visual line measurements");
    assert.ok(blankTableCellMeasurements.headerCells.every(cell=>
      Number(cell.actualLines)>=1&&cell.lineCountSource==="range"
    ),"blank-table headings must use actual Range-based visual line counts");
    assert.ok(blankTableCellMeasurements.rows[0]?.cells?.every(cell=>
      Number(cell.actualLines)>=1&&cell.lineCountSource==="range"
    ),"blank-table cell line counts must come from actual rendered Range measurements");
    const itemTableCellMeasurements=await page.evaluate(async()=>{
      const {measureRenderedInvoiceDocument}=await import("/src/utils/invoiceRenderedPrintCheck.js");
      const measured=measureRenderedInvoiceDocument(document);
      const block=measured.pages[0]?.blocks?.find(item=>item.id==="items");
      return {
        headerCells:block?.headerCells||[],
        rows:block?.rows||[]
      };
    });
    assert.ok(itemTableCellMeasurements.headerCells.some(cell=>
      cell.cellTextMetrics?.text.includes("વસ્તુ")&&cell.cellTextMetrics?.text.includes("विवरण")
    ),"item-table header text must be measured from its actual rendered cell");
    const measuredDescriptionHeader=itemTableCellMeasurements.headerCells.find(cell=>cell.columnKey==="description");
    assert.ok(measuredDescriptionHeader,"item-table headings must retain their real column key");
    assert.ok(measuredDescriptionHeader.actualLines>=1,
      "item-table headings must expose a real Range-based visual line count");
    assert.equal(measuredDescriptionHeader.lineCountSource,"range");
    const renderedDescription=itemTableCellMeasurements.rows[0]?.cells?.find(cell=>cell.columnKey==="description");
    assert.ok(renderedDescription?.cellTextMetrics?.text.includes("ગુજરાતી"),
      "Gujarati item descriptions must have cell-level rendered measurements");
    assert.ok(renderedDescription?.cellTextMetrics?.text.includes("हिन्दी"),
      "Devanagari item descriptions must have cell-level rendered measurements");
    assert.ok(renderedDescription?.cellTextMetrics?.text.includes("ଓଡ଼ିଆ"),
      "Odia item descriptions must have cell-level rendered measurements");
    const clippedIndicCellMeasurements=await page.evaluate(async()=>{
      const {measureRenderedInvoiceTableCellText}=await import("/src/utils/invoiceRenderedPrintCheck.js");
      const host=document.createElement("div");
      host.style.cssText="position:fixed;left:2px;top:2px;width:112px;height:34px;z-index:999999;background:#fff";
      const table=document.createElement("table");
      table.style.cssText="table-layout:fixed;width:108px;border-collapse:collapse";
      const colgroup=document.createElement("colgroup");
      for(let index=0;index<3;index+=1){
        const col=document.createElement("col");
        col.style.width="36px";
        colgroup.appendChild(col);
      }
      table.appendChild(colgroup);
      const row=document.createElement("tr");
      const samples=[
        {language:"gu",text:"ગુજરાતી લંબાણવાળું ઉદાહરણ લખાણ",font:"'Noto Sans Gujarati',sans-serif"},
        {language:"hi",text:"हिन्दी में बहुत लंबा उदाहरण पाठ",font:"'Noto Sans Devanagari',sans-serif"},
        {language:"or",text:"ଓଡ଼ିଆରେ ଦୀର୍ଘ ଉଦାହରଣ ଲେଖା",font:"'Noto Sans Oriya','Nirmala UI','Kalinga',sans-serif"}
      ];
      const cells=samples.map(sample=>{
        const cell=document.createElement("td");
        cell.style.cssText="width:36px;max-width:36px;height:18px;padding:2px;border:1px solid #000;overflow:hidden";
        const text=document.createElement("span");
        text.className="design-cell-text";
        text.style.cssText="display:block;width:28px;max-width:28px;height:10px;overflow:hidden;white-space:nowrap;line-height:10px;font-size:8px";
        const script=document.createElement("span");
        script.className=sample.language==="gu"?"invoice-script-gu":sample.language==="or"?"invoice-script-or":"invoice-script-hi";
        script.setAttribute("lang",sample.language);
        script.style.fontFamily=sample.font;
        script.textContent=sample.text;
        text.appendChild(script);
        cell.appendChild(text);
        row.appendChild(cell);
        return {cell,language:sample.language};
      });
      table.appendChild(row);
      host.appendChild(table);
      document.body.appendChild(host);
      const measureCells=items=>items.map(({cell,language})=>{
        const result=measureRenderedInvoiceTableCellText(document,cell,10);
        return {
          language,
          text:result?.text||"",
          actualLines:result?.actualLines??null,
          lineCountSource:result?.lineCountSource||null,
          overflowAxes:result?.overflowAxes||[],
          rangeOverflowAxes:result?.rangeOverflowAxes||[]
        };
      });
      const horizontalMeasured=measureCells(cells);
      const verticalRow=document.createElement("tr");
      const verticalSamples=[
        {language:"gu",text:"ગુજરાતી લખાણની ઘણી બધી પંક્તિઓ અહીં ચકાસો",font:"'Noto Sans Gujarati',sans-serif"},
        {language:"hi",text:"हिन्दी पाठ की कई पंक्तियों को यहाँ जाँचें",font:"'Noto Sans Devanagari',sans-serif"},
        {language:"or",text:"ଓଡ଼ିଆ ଲେଖାର ଅନେକ ପଙ୍କ୍ତି ଏଠାରେ ଯାଞ୍ଚ କରନ୍ତୁ",font:"'Noto Sans Oriya','Nirmala UI','Kalinga',sans-serif"}
      ];
      const verticalCells=verticalSamples.map(sample=>{
        const cell=document.createElement("td");
        cell.style.cssText="width:36px;max-width:36px;height:14px;padding:2px;border:1px solid #000;overflow:hidden";
        const text=document.createElement("span");
        text.className="design-cell-text";
        text.style.cssText="display:block;width:28px;max-width:28px;height:10px;max-height:10px;overflow:hidden;overflow-wrap:anywhere;white-space:normal;line-height:10px;font-size:8px";
        const script=document.createElement("span");
        script.className=sample.language==="gu"?"invoice-script-gu":sample.language==="or"?"invoice-script-or":"invoice-script-hi";
        script.setAttribute("lang",sample.language);
        script.style.fontFamily=sample.font;
        script.textContent=sample.text;
        text.appendChild(script);
        cell.appendChild(text);
        verticalRow.appendChild(cell);
        return {cell,language:sample.language};
      });
      table.appendChild(verticalRow);
      const verticalMeasured=measureCells(verticalCells);
      host.remove();
      return {horizontal:horizontalMeasured,vertical:verticalMeasured};
    });
    assert.deepEqual(clippedIndicCellMeasurements.horizontal.map(cell=>cell.language),["gu","hi","or"]);
    assert.ok(clippedIndicCellMeasurements.horizontal.every(cell=>cell.actualLines===1&&cell.lineCountSource==="range"),
      "clipped Indic text must retain its true one-line measurement when nowrap is applied");
    assert.ok(clippedIndicCellMeasurements.horizontal.every(cell=>cell.overflowAxes.includes("width")),
      "the live cell audit must detect horizontally clipped Gujarati, Devanagari and Odia text");
    assert.ok(clippedIndicCellMeasurements.horizontal.every(cell=>cell.rangeOverflowAxes.includes("width")),
      "Range geometry must independently confirm all three horizontal clipping cases");
    assert.ok(clippedIndicCellMeasurements.vertical.every(cell=>cell.actualLines>=2&&cell.lineCountSource==="range"),
      "wrapped Indic text must report all actual visual lines even when its cell clips them");
    assert.ok(clippedIndicCellMeasurements.vertical.every(cell=>cell.overflowAxes.includes("height")),
      "the live cell audit must detect vertically clipped Gujarati, Devanagari and Odia text");
    assert.ok(clippedIndicCellMeasurements.vertical.every(cell=>cell.rangeOverflowAxes.includes("height")),
      "Range geometry must independently confirm all three vertical clipping cases");
    const renderedSourceText=await page.locator(".design-items").innerText();
    const normalizeExtractedText=value=>String(value||"").normalize("NFC")
      .replaceAll(" ","").replaceAll("\n","").replaceAll("\r","").replaceAll("\t","")
      .replaceAll("\u00a0","").replaceAll("\u200b","").replaceAll("\u200c","").replaceAll("\u200d","")
      .replaceAll("\ufeff","").replaceAll("\u200e","").replaceAll("\u200f","");
    assert.ok(normalizeExtractedText(renderedSourceText).includes(normalizeExtractedText("ગુજરાતી કાપડની વિગતો")),
      "the invoice HTML must contain the Gujarati test item before export: "+JSON.stringify(renderedSourceText));
    assert.ok(normalizeExtractedText(renderedSourceText).includes(normalizeExtractedText("हिन्दी में उत्पाद विवरण")),
      "the invoice HTML must contain the Devanagari test item before export: "+JSON.stringify(renderedSourceText));
    await page.emulateMedia({media:"print"});
    const sourceLayout=await page.locator(".design-sheet").evaluate(sheet=>{
      const sheetRect=sheet.getBoundingClientRect();
      const spans=Array.from(sheet.querySelectorAll(".invoice-script-bn, .invoice-script-pa, .invoice-script-gu, .invoice-script-hi, .invoice-script-or, .invoice-script-ta, .invoice-script-te, .invoice-script-kn, .invoice-script-ml, .invoice-script-si")).map(element=>{
        const range=document.createRange();
        range.selectNodeContents(element);
        const rect=range.getBoundingClientRect();
        return {
          language:element.getAttribute("lang"),
          text:element.textContent,
          x:rect.left-sheetRect.left,
          y:rect.top-sheetRect.top,
          width:rect.width,
          height:rect.height
        };
      });
      return {width:sheetRect.width,height:sheetRect.height,spans};
    });
    const sourceScreenshot=await page.locator(".design-sheet").screenshot({animations:"disabled"});
    const exportedPdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(exportedPdf),pages.length,
      "the Chromium PDF must preserve the planned invoice page count");

    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(
      frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs"
    );
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const loadingTask=pdfjs.getDocument({
      data:new Uint8Array(exportedPdf),
      useSystemFonts:true,
      isEvalSupported:false
    });
    pdfDocument=await loadingTask.promise;
    assert.equal(pdfDocument.numPages,pages.length,
      "PDF.js must read the expected number of pages from the actual exported PDF");

    const extractedPages=[];
    for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
      const pdfPage=await pdfDocument.getPage(pageNumber);
      const content=await pdfPage.getTextContent();
      assertPdfTextContentFitsPage(content,pdfPage.getViewport({scale:1}),pageNumber,
        "Multilingual designed invoice PDF");
      extractedPages.push(content.items.map(item=>String(item.str||"")).join(" "));
    }
    const extractedText=extractedPages.join("\n").replace(/\s+/gu," ").trim();
    assert.ok(extractedText.includes("INV-101 ABC"),
      "the actual PDF must preserve Latin invoice identifiers between Indic font runs");
    const normalizedPdfText=normalizeExtractedText(extractedText);
    // PDF.js text extraction can split zero-width joiner clusters into glyph
    // fragments; the actual printed glyphs are verified by the raster audit.
    let popplerDiagnostics=null;
    if(process.platform!=="win32"){
      const readWithPoppler=mode=>execFileSync("pdftotext",[
        "-enc","UTF-8","-nopgbrk",mode,"-","-"
      ],{
        input:Buffer.from(exportedPdf),
        encoding:"utf8",
        maxBuffer:16*1024*1024
      });
      try{
        const popplerRaw=readWithPoppler("-raw");
        const popplerLayout=readWithPoppler("-layout");
        const normalizedPopplerRaw=normalizeExtractedText(popplerRaw);
        const normalizedPopplerLayout=normalizeExtractedText(popplerLayout);
        popplerDiagnostics={
          raw:{
            gujarati:normalizedPopplerRaw.includes(normalizeExtractedText("ગુજરાતી કાપડની વિગતો")),
            devanagari:normalizedPopplerRaw.includes(normalizeExtractedText("हिन्दी में उत्पाद विवरण")),
            odia:normalizedPopplerRaw.includes(normalizeExtractedText("ଓଡ଼ିଆ ପୋଷାକ ବିବରଣୀ")),
            bengali:normalizedPopplerRaw.includes(normalizeExtractedText("বাংলা চালান বিবরণ")),
            gurmukhi:normalizedPopplerRaw.includes(normalizeExtractedText("ਪੰਜਾਬੀ ਵੇਰਵਾ")),
            tamil:normalizedPopplerRaw.includes(normalizeExtractedText("தமிழ் விவரம்")),
            telugu:normalizedPopplerRaw.includes(normalizeExtractedText("తెలుగు వివరాలు")),
            kannada:normalizedPopplerRaw.includes(normalizeExtractedText("ಕನ್ನಡ ವಿವರಗಳು")),
            malayalamCharacters:[...popplerRaw].filter(character=>character.codePointAt(0)>=0x0D00&&character.codePointAt(0)<=0x0D7F).length,
            sinhala:normalizedPopplerRaw.includes(normalizeExtractedText("සිංහල විස්තර")),
            blankTableGujarati:normalizedPopplerRaw.includes(normalizeExtractedText("ગુજરાતી નમૂનો")),
            blankTableDevanagari:normalizedPopplerRaw.includes(normalizeExtractedText("हिन्दी नमूना")),
            blankTableOdia:normalizedPopplerRaw.includes(normalizeExtractedText("ଓଡ଼ିଆ ନମୁନା")),
            preview:popplerRaw.slice(0,1000)
          },
          layout:{
            gujarati:normalizedPopplerLayout.includes(normalizeExtractedText("ગુજરાતી કાપડની વિગતો")),
            devanagari:normalizedPopplerLayout.includes(normalizeExtractedText("हिन्दी में उत्पाद विवरण")),
            odia:normalizedPopplerLayout.includes(normalizeExtractedText("ଓଡ଼ିଆ"))?true:false,
            blankTableGujarati:normalizedPopplerLayout.includes(normalizeExtractedText("ગુજરાતી નમૂનો")),
            blankTableDevanagari:normalizedPopplerLayout.includes(normalizeExtractedText("हिन्दी नमूना")),
            blankTableOdia:normalizedPopplerLayout.includes(normalizeExtractedText("ଓଡ଼ିଆ"))?true:false,
            preview:popplerLayout.slice(0,1000)
          }
        };
      }catch(error){
        popplerDiagnostics={error:String(error?.message||error).slice(0,500)};
      }
    }
    if(process.env.GITHUB_ACTIONS==="true"&&process.platform!=="win32"){
      assert.equal(popplerDiagnostics?.raw?.gujarati,true,
        "Poppler raw extraction must preserve the exact Gujarati source text in the exported PDF");
      assert.equal(popplerDiagnostics?.raw?.devanagari,true,
        "Poppler raw extraction must preserve the exact Devanagari source text in the exported PDF");
      assert.equal(popplerDiagnostics?.layout?.gujarati,true,
        "Poppler layout extraction must preserve the exact Gujarati source text in the exported PDF");
      assert.equal(popplerDiagnostics?.layout?.devanagari,true,
        "Poppler layout extraction must preserve the exact Devanagari source text in the exported PDF");
      assert.equal(popplerDiagnostics?.raw?.odia,true,
        "Poppler raw extraction must preserve the exact Odia source text in the exported PDF");
      [
        ["bengali","Bengali"],["gurmukhi","Punjabi"],["tamil","Tamil"],
        ["telugu","Telugu"],["kannada","Kannada"],["sinhala","Sinhala"]
      ].forEach(([key,label])=>{
        assert.equal(popplerDiagnostics?.raw?.[key],true,
          "Poppler raw extraction must preserve "+label+" source text in the exported PDF");
      });
      assert.ok(popplerDiagnostics?.raw?.malayalamCharacters>0,
        "Poppler raw extraction must retain Malayalam Unicode characters even when a shaped phrase is reconstructed as separate glyph runs");
      // Odia ligatures can be split differently by Poppler layout mode. The
      // exact text is checked in raw extraction and rendered glyphs are audited below.
      assert.equal(popplerDiagnostics?.raw?.blankTableGujarati,true,
        "Poppler raw extraction must preserve Gujarati blank-table cell values in the exported PDF");
      assert.equal(popplerDiagnostics?.raw?.blankTableDevanagari,true,
        "Poppler raw extraction must preserve Devanagari blank-table cell values in the exported PDF");
      assert.equal(popplerDiagnostics?.layout?.blankTableGujarati,true,
        "Poppler layout extraction must preserve Gujarati blank-table cell values in the exported PDF");
      assert.equal(popplerDiagnostics?.layout?.blankTableDevanagari,true,
        "Poppler layout extraction must preserve Devanagari blank-table cell values in the exported PDF");
      assert.equal(popplerDiagnostics?.raw?.blankTableOdia,true,
        "Poppler raw extraction must preserve Odia blank-table cell values in the exported PDF");
    }
    const scriptRanges={
      bn:[0x0980,0x09FF],pa:[0x0A00,0x0A7F],gu:[0x0A80,0x0AFF],
      or:[0x0B00,0x0B7F],ta:[0x0B80,0x0BFF],te:[0x0C00,0x0C7F],
      kn:[0x0C80,0x0CFF],ml:[0x0D00,0x0D7F],si:[0x0D80,0x0DFF],hi:[0x0900,0x097F]
    };
    const scriptDiagnostics=Object.fromEntries(Object.entries(scriptRanges).map(([key,[minimum,maximum]])=>[
      key,[...extractedText].filter(character=>character.codePointAt(0)>=minimum&&character.codePointAt(0)<=maximum).length
    ]));
    requiredScriptKeys.forEach(key=>{
      assert.ok(scriptDiagnostics[key]>0,
        "PDF.js must expose "+key+" characters in the generated PDF text layer: "+JSON.stringify(scriptDiagnostics));
    });

    const rasterAudit=await page.evaluate(async({pdfBase64,sourcePngBase64,sourceLayout})=>{
      const {prepareInvoicePdfPage}=await import("/src/utils/invoicePdfPageScanner.js");
      const binary=atob(pdfBase64);
      const pdfBytes=Uint8Array.from(binary,character=>character.charCodeAt(0));
      const pdfFile=new File([pdfBytes],"invoice-export.pdf",{type:"application/pdf"});
      const prepared=await prepareInvoicePdfPage(pdfFile,1);
      const pdfBitmap=await createImageBitmap(prepared.printImage.file);
      const sourceBytes=Uint8Array.from(atob(sourcePngBase64),character=>character.charCodeAt(0));
      const sourceBitmap=await createImageBitmap(new Blob([sourceBytes],{type:"image/png"}));
      try{
        const width=sourceBitmap.width;
        const height=sourceBitmap.height;
        const pdfCanvas=document.createElement("canvas");
        pdfCanvas.width=width;
        pdfCanvas.height=height;
        const pdfContext=pdfCanvas.getContext("2d",{willReadFrequently:true});
        pdfContext.imageSmoothingEnabled=true;
        pdfContext.imageSmoothingQuality="high";
        const printDpi=Math.max(96,Number(prepared.printImage.effectiveDpi)||300);
        const cssToPrintScale=printDpi/96;
        // The custom invoice @page rule uses zero browser margins. Compare the
        // complete physical PDF page to the complete measured design sheet.
        pdfContext.drawImage(
          pdfBitmap,
          0,0,
          width*cssToPrintScale,height*cssToPrintScale,
          0,0,width,height
        );
        const sourceCanvas=document.createElement("canvas");
        sourceCanvas.width=width;
        sourceCanvas.height=height;
        const sourceContext=sourceCanvas.getContext("2d",{willReadFrequently:true});
        sourceContext.drawImage(sourceBitmap,0,0);
        const sourcePixels=sourceContext.getImageData(0,0,width,height).data;
        const pdfPixels=pdfContext.getImageData(0,0,width,height).data;
        const scriptKeys=["gu","hi","or","bn","pa","ta","te","kn","ml","si"];
        const counts=Object.fromEntries(scriptKeys.map(key=>[key,{source:0,pdf:0}]));
        const conjunctTexts=new Set(["ક્‍ષ","ક્‌ષ","क्‍ष","क्‌ष"]);
        const conjuncts=[];
        for(const span of sourceLayout.spans){
          const key=scriptKeys.includes(span.language)?span.language:null;
          if(!key)continue;
          const conjunctPadding=conjunctTexts.has(span.text)?6:2;
          const x0=Math.max(0,Math.floor(span.x)-conjunctPadding);
          const y0=Math.max(0,Math.floor(span.y)-conjunctPadding);
          const x1=Math.min(width,Math.ceil(span.x+span.width)+conjunctPadding);
          const y1=Math.min(height,Math.ceil(span.y+span.height)+conjunctPadding);
          let spanSourceInk=0,spanPdfInk=0;
          for(let y=y0;y<y1;y+=1){
            for(let x=x0;x<x1;x+=1){
              const index=(y*width+x)*4;
              const sourceInk=sourcePixels[index]+sourcePixels[index+1]+sourcePixels[index+2]<610;
              const pdfInk=pdfPixels[index]+pdfPixels[index+1]+pdfPixels[index+2]<610;
              if(sourceInk){counts[key].source+=1;spanSourceInk+=1;}
              if(pdfInk){counts[key].pdf+=1;spanPdfInk+=1;}
            }
          }
          if(conjunctTexts.has(span.text))conjuncts.push({
            language:span.language,text:span.text,sourceInk:spanSourceInk,pdfInk:spanPdfInk
          });
        }
        return {
          pageWidth:width,
          pageHeight:height,
          printDpi:prepared.printImage.effectiveDpi,
          counts,
          conjuncts,
          ratios:Object.fromEntries(scriptKeys.map(key=>[
            key,counts[key].source?Number((counts[key].pdf/counts[key].source).toFixed(3)):0
          ]))
        };
      }finally{
        pdfBitmap.close();
        sourceBitmap.close();
      }
    },{
      pdfBase64:exportedPdf.toString("base64"),
      sourcePngBase64:sourceScreenshot.toString("base64"),
      sourceLayout
    });
    requiredScriptKeys.forEach(key=>{
      assert.ok(rasterAudit.counts[key].source>20&&rasterAudit.counts[key].pdf>20,
        key+" glyphs must be visibly painted in the exported PDF, not only present in the source HTML: "+JSON.stringify(rasterAudit));
      assert.ok(rasterAudit.ratios[key]>0.15&&rasterAudit.ratios[key]<5,
        key+" PDF glyph ink should be comparable to the preview, not missing or expanded into overflow: "+JSON.stringify(rasterAudit));
    });
    assert.deepEqual(rasterAudit.conjuncts.map(item=>item.text).sort(),
      ["ક્‍ષ","ક્‌ષ","क्‍ष","क्‌ष"].sort(),
      "the single-sheet PDF raster audit must inspect all four joined Indic conjuncts");
    assert.ok(rasterAudit.conjuncts.every(item=>item.sourceInk>4&&item.pdfInk>4),
      "every Gujarati and Devanagari ZWJ/ZWNJ conjunct must remain visibly painted in the actual PDF: "+
        JSON.stringify(rasterAudit.conjuncts));
    const unicodeExtractionMatches={
      gujarati:normalizedPdfText.includes(normalizeExtractedText("ગુજરાતી કાપડની વિગતો")),
      devanagari:normalizedPdfText.includes(normalizeExtractedText("हिन्दी में उत्पाद विवरण"))
    };
    if(!unicodeExtractionMatches.gujarati||!unicodeExtractionMatches.devanagari){
      console.info("[invoice-pdfjs-indic-extraction] PDF.js splits some Indic combining-mark runs; the PDF's visual glyphs pass the raster audit and independent Poppler raw/layout text extraction is checked separately: "+JSON.stringify({rasterAudit,scriptDiagnostics,popplerDiagnostics}));
    }
    assert.ok(extractedText.includes("Two hundred thirty six only"),
      "the actual PDF must retain the amount in words");
    assert.ok(extractedText.includes("236.00"),
      "the actual PDF must retain the final invoice amount");
    assert.ok(extractedText.includes("50.00")&&extractedText.includes("186.00"),
      "the actual PDF must retain the received and outstanding amounts");

    await page.close();
  }finally{
    if(pdfDocument)await pdfDocument.destroy();
    await browser.close();
    if(vite&&vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});

test("legacy invoice PDF wraps long Indic content across pages without clipping or blank pages",{
  timeout:180000
},async()=>{
  const invoiceConfig={
    ...baseConfig,
    invoiceTitle:"ગુજરાતી TAX INVOICE / हिन्दी TAX INVOICE / ଓଡ଼ିଆ TAX INVOICE",
    header:{...baseConfig.header},
    receiver:{...baseConfig.receiver},
    invoiceDetails:{...baseConfig.invoiceDetails},
    summary:{...baseConfig.summary},
    itemColumns:[
      {key:"sr",label:"#",visible:true,order:0,width:8},
      {key:"description",label:"વસ્તુ / विवरण / ଓଡ଼ିଆ",visible:true,order:1,width:70},
      {key:"amount",label:"Amount",visible:true,order:2,width:22}
    ]
  };
  const legacyLocals={
    ...locals,
    invoiceConfig,
    profileHeaderTitle:"GST બિલ / TAX INVOICE",
    profileCompanyName:"સુરત કપડાં ઘર / श्री गणेश ट्रेडर्स / ଓଡ଼ିଆ ବସ୍ତ୍ର ଘର",
    profileCompanyAddress:"રિંગ રોડ, સુરત / नई सड़क / ରିଂ ରୋଡ, କଟକ",
    profileBankName:"ગુજરાતી".repeat(16)+" / "+"ଓଡ଼ିଆ".repeat(8),
    profileBranchName:"हिन्दी".repeat(16),
    clientCompanyName:"श्री गणेश ट्रेडर्स / ଓଡ଼ିଆ ବ୍ୟବସାୟ",
    clientAddress:"મહિધરપુરા, સુરત / महिधरपुरा, सूरत",
    clientState:"ગુજરાત / गुजरात",
    orderNumber:"INV-LEGACY-PDF-001",
    orderFinalRevenueInWords:"કુલ".repeat(16)+" / "+"राशि".repeat(16)+" / "+"ମୋଟ".repeat(8),
    subOrders:[{
      orderName:"বাংলাગુજરાતીதமிழ்తెలుగు / સૂતી કાપડ / सूती कपड़ा / ଓଡ଼ିଆ ପୋଷାକ ବିବରଣୀ <script>invoice-xss-probe</script> / বাংলা / ਪੰਜਾਬੀ / தமிழ் / తెలుగు / ಕನ್ನಡ / മലയാളം / සිංහල / क्‍ष / क्‌ष / ક્‍ષ / ક્‌ષ / "+"ગુજરાતી".repeat(16)+" / "+"हिन्दी".repeat(16)+" / "+"ଓଡ଼ିଆ".repeat(8),
      designNumber:"डिज़ाइन-01",
      hsnCode:"5208",
      quantity:2,
      qtyUnit:"PCS",
      unitPrice:100,
      shortPcs:0
    }]
  };
  const html=await ejs.renderFile(templatePath,legacyLocals);
  const port=4176;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  const vite=spawn(process.execPath,[viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  const browser=await launchPrintBrowser();
  let pdfDocument=null;
  try{
    await waitForHttp(baseUrl,vite);
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    await page.goto(baseUrl,{waitUntil:"domcontentloaded"});
    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.emulateMedia({media:"print"});
    const measureSourceLayout=()=>page.locator(".invoice").evaluate(invoice=>{
      const invoiceRect=invoice.getBoundingClientRect();
      return Array.from(invoice.querySelectorAll(".invoice-script-bn, .invoice-script-pa, .invoice-script-gu, .invoice-script-hi, .invoice-script-or, .invoice-script-ta, .invoice-script-te, .invoice-script-kn, .invoice-script-ml, .invoice-script-si")).map(element=>{
        const rect=element.getBoundingClientRect();
        const cell=element.closest("td,th");
        const cellRect=cell?.getBoundingClientRect?.();
        const cellStyle=cell?getComputedStyle(cell):null;
        const range=document.createRange();
        range.selectNodeContents(element);
        const fragments=Array.from(range.getClientRects());
        const cellContent=cellRect&&cellStyle?{
          left:cellRect.left+(Number(cell.clientLeft)||0)+(parseFloat(cellStyle.paddingLeft)||0),
          top:cellRect.top+(Number(cell.clientTop)||0)+(parseFloat(cellStyle.paddingTop)||0),
          right:cellRect.left+(Number(cell.clientLeft)||0)+(Number(cell.clientWidth)||0)-(parseFloat(cellStyle.paddingRight)||0),
          bottom:cellRect.top+(Number(cell.clientTop)||0)+(Number(cell.clientHeight)||0)-(parseFloat(cellStyle.paddingBottom)||0)
        }:null;
        const cellOverflowAxes=[];
        if(cellContent&&fragments.some(fragment=>
          fragment.left<cellContent.left-2.5||fragment.right>cellContent.right+2.5
        ))cellOverflowAxes.push("width");
        if(cellContent&&fragments.some(fragment=>
          fragment.top<cellContent.top-2.5||fragment.bottom>cellContent.bottom+2.5
        ))cellOverflowAxes.push("height");
        const columnIndex=cell?Array.from(cell.parentElement?.children||[]).indexOf(cell):-1;
        const header=cell&&columnIndex>=0
          ?cell.closest("table")?.querySelectorAll("thead th")?.[columnIndex]
          :null;
        return {
          language:element.getAttribute("lang"),
          text:element.textContent,
          x:rect.left-invoiceRect.left,
          y:rect.top-invoiceRect.top,
          width:rect.width,
          height:rect.height,
          fontFamily:getComputedStyle(element).fontFamily,
          isTableCell:Boolean(cell),
          columnIndex:columnIndex>=0?columnIndex:null,
          columnLabel:header?.textContent?.replace(/\\s+/gu," ").trim()||null,
          cellOverflowAxes,
          fragmentCount:fragments.length,
          fragments:fragments.filter(fragment=>fragment.width>0&&fragment.height>0).map(fragment=>({
            x:fragment.left-invoiceRect.left,
            y:fragment.top-invoiceRect.top,
            width:fragment.width,
            height:fragment.height
          }))
        };
      });
    });
    const sourceLayout=await measureSourceLayout();
    const invoiceBounds=await page.locator(".invoice").boundingBox();
    assert.ok(invoiceBounds&&invoiceBounds.width>0&&invoiceBounds.height>0,
      "the legacy invoice must have measurable browser bounds before its first-page print audit");
    const firstPageContentHeight=invoiceBounds.width*(297-16)/(210-16);

    const scriptRuns=sourceLayout;
    assert.ok(scriptRuns.some(run=>run.language==="gu"&&run.text==="સૂતી"),
      "legacy invoice text must contain a Gujarati script run");
    assert.ok(scriptRuns.some(run=>run.language==="hi"&&run.text==="सूती"),
      "legacy invoice text must contain a Devanagari script run");
    assert.ok(scriptRuns.some(run=>run.language==="or"&&run.text.includes("ଓଡ଼ିଆ")),
      "legacy invoice text must contain a dedicated Odia script run");
    [
      ["bn","বাংলা"],["gu","ગુજરાતી"],["ta","தமிழ்"],["te","తెలుగు"]
    ].forEach(([language,sample])=>{
      assert.ok(scriptRuns.some(run=>run.language===language&&run.text===sample),
        "adjacent "+language+" text must remain in its own legacy PDF source font run");
    });
    const expectedLegacyScriptRuns=[
      {language:"bn",sample:"বাংলা",font:"Noto Sans Bengali"},
      {language:"pa",sample:"ਪੰਜਾਬੀ",font:"Noto Sans Gurmukhi"},
      {language:"ta",sample:"தமிழ்",font:"Noto Sans Tamil"},
      {language:"te",sample:"తెలుగు",font:"Noto Sans Telugu"},
      {language:"kn",sample:"ಕನ್ನಡ",font:"Noto Sans Kannada"},
      {language:"ml",sample:"മലയാളം",font:"Noto Sans Malayalam"},
      {language:"si",sample:"සිංහල",font:"Noto Sans Sinhala"}
    ];
    expectedLegacyScriptRuns.forEach(expected=>{
      const run=scriptRuns.find(item=>item.language===expected.language&&item.text.includes(expected.sample));
      assert.ok(run,expected.language+" text must be isolated in a language-tagged legacy invoice font run");
      assert.ok(run.fontFamily.includes(expected.font),
        expected.language+" legacy invoice text must use its script-specific font stack");
    });
    assert.ok(scriptRuns.some(run=>run.language==="hi"&&run.text==="क्‍ष"),
      "the browser must keep Devanagari ZWJ conjuncts in one measurable font run");
    assert.ok(scriptRuns.some(run=>run.language==="hi"&&run.text==="क्‌ष"),
      "the browser must keep Devanagari ZWNJ conjuncts in one measurable font run");
    assert.ok(scriptRuns.some(run=>run.language==="gu"&&run.text==="ક્‍ષ"),
      "the browser must keep Gujarati ZWJ conjuncts in one measurable font run");
    assert.ok(scriptRuns.some(run=>run.language==="gu"&&run.text==="ક્‌ષ"),
      "the browser must keep Gujarati ZWNJ conjuncts in one measurable font run");
    assert.ok(scriptRuns.every(run=>run.width>0&&run.height>0),
      "each legacy Indic script run must have measurable visible browser bounds");
    const legacyCellRuns=scriptRuns.filter(run=>run.isTableCell);
    assert.ok(legacyCellRuns.length>0,
      "the legacy test must measure script text inside its actual table cells");
    assert.ok(legacyCellRuns.every(run=>run.fragmentCount>0&&run.cellOverflowAxes.length===0),
      "Gujarati, Devanagari and Odia text fragments must remain inside their physical cell content boxes: "+JSON.stringify(
        legacyCellRuns.filter(run=>run.cellOverflowAxes.length)
      ));
    assert.ok(scriptRuns.filter(run=>run.language==="gu").every(run=>run.fontFamily.includes("Noto Sans Gujarati")),
      "legacy Gujarati text must select the Gujarati-specific font stack");
    assert.ok(scriptRuns.filter(run=>run.language==="hi").every(run=>run.fontFamily.includes("Noto Sans Devanagari")),
      "legacy Devanagari text must select the Devanagari-specific font stack");
    assert.ok(scriptRuns.filter(run=>run.language==="or").every(run=>run.fontFamily.includes("Noto Sans Oriya")),
      "legacy Odia text must select the Odia-specific font stack");
    const renderedText=await page.locator(".invoice").innerText();
    assert.ok(renderedText.includes("invoice-xss-probe"),
      "escaped customer text must remain visible on the legacy invoice");
    assert.equal(await page.locator("script").evaluateAll(elements=>
      elements.some(element=>element.textContent.includes("invoice-xss-probe"))
    ),false,"customer-supplied script text must not create an executable script element");

    await page.emulateMedia({media:"print"});
    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    const exportedPageCount=countPdfPages(pdf);
    assert.equal(exportedPageCount,2,
      "long legacy Indic values may require a second A4 page, but must not create excess continuation pages: "+exportedPageCount);
    const mediaBoxes=readAllMediaBoxes(pdf);
    assert.equal(mediaBoxes.length,exportedPageCount,
      "the legacy PDF must expose one physical MediaBox for every exported page");
    const expectedWidthPt=210/25.4*72;
    const expectedHeightPt=297/25.4*72;
    assert.ok(mediaBoxes.every(box=>
      Math.abs(box.widthPt-expectedWidthPt)<2&&Math.abs(box.heightPt-expectedHeightPt)<2
    ),"the legacy invoice PDF must retain A4 portrait dimensions");
    assertPdfCropBoxesMatchMediaBoxes(pdf,exportedPageCount,"Legacy multipage invoice PDF");
    assertPdfPageTransformsAreIdentity(pdf,exportedPageCount,"Legacy multipage invoice PDF");
    const currentViewport=page.viewportSize();
    const invoiceDocumentTop=await page.locator(".invoice").evaluate(invoice=>
      invoice.getBoundingClientRect().top+window.scrollY
    );
    const sourceViewportHeight=Math.ceil(
      invoiceDocumentTop+firstPageContentHeight*exportedPageCount
    )+2;
    await page.setViewportSize({
      width:currentViewport.width,
      height:sourceViewportHeight
    });
    const expandedViewportSourceLayout=await measureSourceLayout();
    assert.equal(expandedViewportSourceLayout.length,sourceLayout.length,
      "expanding the audit viewport must not add or remove multilingual text runs");
    const scriptSpanLocator=page.locator(".invoice .invoice-script-bn, .invoice .invoice-script-pa, .invoice .invoice-script-gu, .invoice .invoice-script-hi, .invoice .invoice-script-or, .invoice .invoice-script-ta, .invoice .invoice-script-te, .invoice .invoice-script-kn, .invoice .invoice-script-ml, .invoice .invoice-script-si");
    assert.equal(await scriptSpanLocator.count(),expandedViewportSourceLayout.length,
      "every measured Indic text run must have a matching browser screenshot target");
    const sourceSpanScreenshots=[];
    for(let spanIndex=0;spanIndex<sourceLayout.length;spanIndex+=1){
      const screenshot=await scriptSpanLocator.nth(spanIndex).screenshot({
        animations:"disabled"
      });
      sourceSpanScreenshots.push(screenshot.toString("base64"));
    }
    const rasterAudit=await page.evaluate(async({
      pdfBase64,sourceSpanPngBase64,sourceLayout,invoiceWidthCss,sourcePageHeightCss,pageCount
    })=>{
      const {prepareInvoicePdfPage}=await import("/src/utils/invoicePdfPageScanner.js");
      const bytes=Uint8Array.from(atob(pdfBase64),character=>character.charCodeAt(0));
      const pdfFile=new File([bytes],"legacy-invoice.pdf",{type:"application/pdf"});
      const pageResults=[];
      for(let pageNumber=1;pageNumber<=pageCount;pageNumber+=1){
        const prepared=await prepareInvoicePdfPage(pdfFile,pageNumber);
        const pdfBitmap=await createImageBitmap(prepared.printImage.file);
        try{
          const width=pdfBitmap.width,height=pdfBitmap.height;
          const pdfScaleX=width/Math.max(1,Number(invoiceWidthCss)||width);
          const pdfScaleY=height/Math.max(1,Number(sourcePageHeightCss)||height);
          const pdfCanvas=document.createElement("canvas");
          pdfCanvas.width=width;pdfCanvas.height=height;
          const pdfContext=pdfCanvas.getContext("2d",{willReadFrequently:true});
          pdfContext.imageSmoothingEnabled=true;
          pdfContext.imageSmoothingQuality="high";
          pdfContext.drawImage(pdfBitmap,0,0,width,height);
          const pdfPixels=pdfContext.getImageData(0,0,width,height).data;
          const scriptKeys=["gu","hi","or","bn","pa","ta","te","kn","ml","si"];
          const counts=Object.fromEntries(scriptKeys.map(key=>[key,{source:0,pdf:0}]));
          let inspectedFragments=0;
          for(let spanIndex=0;spanIndex<sourceLayout.length;spanIndex+=1){
            const span=sourceLayout[spanIndex];
            const key=scriptKeys.includes(span.language)?span.language:null;
            if(!key)continue;
            const fragments=(Array.isArray(span.fragments)?span.fragments:[]).filter(fragment=>
              Math.floor((fragment.y+0.5)/sourcePageHeightCss)===pageNumber-1
            );
            if(!fragments.length)continue;
            const sourceBase64=sourceSpanPngBase64[spanIndex]||"";
            if(!sourceBase64){
              pageResults.push({pageNumber,error:"A measured Indic text run has no browser screenshot."});
              continue;
            }
            const sourceBytes=Uint8Array.from(atob(sourceBase64),character=>character.charCodeAt(0));
            const sourceBitmap=await createImageBitmap(new Blob([sourceBytes],{type:"image/png"}));
            try{
              const sourceCanvas=document.createElement("canvas");
              sourceCanvas.width=sourceBitmap.width;
              sourceCanvas.height=sourceBitmap.height;
              const sourceContext=sourceCanvas.getContext("2d",{willReadFrequently:true});
              sourceContext.fillStyle="#fff";
              sourceContext.fillRect(0,0,sourceCanvas.width,sourceCanvas.height);
              sourceContext.drawImage(sourceBitmap,0,0);
              const sourcePixels=sourceContext.getImageData(0,0,sourceCanvas.width,sourceCanvas.height).data;
              const sourceScaleX=sourceBitmap.width/Math.max(1,Number(span.width)||sourceBitmap.width);
              const sourceScaleY=sourceBitmap.height/Math.max(1,Number(span.height)||sourceBitmap.height);
              for(const fragment of fragments){
                const sourceX0=Math.max(0,Math.floor((fragment.x-span.x)*sourceScaleX)-2);
                const sourceY0=Math.max(0,Math.floor((fragment.y-span.y)*sourceScaleY)-2);
                const sourceX1=Math.min(sourceBitmap.width,
                  Math.ceil((fragment.x+fragment.width-span.x)*sourceScaleX)+2);
                const sourceY1=Math.min(sourceBitmap.height,
                  Math.ceil((fragment.y+fragment.height-span.y)*sourceScaleY)+2);
                const pdfX0=Math.max(0,Math.floor(fragment.x*pdfScaleX)-2);
                const pdfY0=Math.max(0,Math.floor(
                  (fragment.y-(pageNumber-1)*sourcePageHeightCss)*pdfScaleY
                )-2);
                const pdfX1=Math.min(width,Math.ceil((fragment.x+fragment.width)*pdfScaleX)+2);
                const pdfY1=Math.min(height,Math.ceil(
                  (fragment.y-(pageNumber-1)*sourcePageHeightCss+fragment.height)*pdfScaleY
                )+2);
                if(sourceX1<=sourceX0||sourceY1<=sourceY0||
                  pdfX1<=pdfX0||pdfY1<=pdfY0)continue;
                inspectedFragments+=1;
                for(let y=sourceY0;y<sourceY1;y+=1){
                  for(let x=sourceX0;x<sourceX1;x+=1){
                    const index=(y*sourceBitmap.width+x)*4;
                    if(sourcePixels[index]+sourcePixels[index+1]+sourcePixels[index+2]<610){
                      counts[key].source+=1;
                    }
                  }
                }
                for(let y=pdfY0;y<pdfY1;y+=1){
                  for(let x=pdfX0;x<pdfX1;x+=1){
                    const index=(y*width+x)*4;
                    if(pdfPixels[index]+pdfPixels[index+1]+pdfPixels[index+2]<610){
                      counts[key].pdf+=1;
                    }
                  }
                }
              }
            }finally{
              sourceBitmap.close();
            }
          }
          const activeScripts=scriptKeys.filter(key=>counts[key].source>0);
          pageResults.push({
            pageNumber,
            pageWidth:width,
            pageHeight:height,
            effectiveDpi:prepared.printImage.effectiveDpi,
            inspectedFragments,
            counts,
            activeScripts,
            ratios:Object.fromEntries(scriptKeys.map(key=>[
              key,counts[key].source?Number((counts[key].pdf/counts[key].source).toFixed(3)):0
            ]))
          });
        }finally{
          pdfBitmap.close();
        }
      }
      return {pageCount:pageResults.length,pages:pageResults};
    },{
      pdfBase64:pdf.toString("base64"),
      sourceSpanPngBase64:sourceSpanScreenshots,
      sourceLayout:expandedViewportSourceLayout,
      invoiceWidthCss:invoiceBounds.width,
      sourcePageHeightCss:firstPageContentHeight,
      pageCount:exportedPageCount
    });
    assert.equal(rasterAudit.pageCount,exportedPageCount,
      "every exported legacy PDF page must have an independent visual glyph audit");
    assert.equal(rasterAudit.pages.length,exportedPageCount,
      "the visual audit must return a result for every physical invoice page");
    assert.ok(rasterAudit.pages.every(page=>!page.error),
      "every page must have both source and exported raster references: "+JSON.stringify(rasterAudit.pages));
    assert.ok(rasterAudit.pages.every(page=>
      page.activeScripts.every(key=>
        page.counts[key].source>20&&page.counts[key].pdf>20
      )
    ),"each Indic script with a measurable browser source fragment must match visible PDF glyph ink: "+JSON.stringify(rasterAudit.pages));
    assert.ok(rasterAudit.pages.every(page=>
      page.activeScripts.every(key=>page.ratios[key]>0.15&&page.ratios[key]<5)
    ),"per-page legacy Indic glyph ink must be comparable to the matching browser preview: "+JSON.stringify(rasterAudit.pages));
    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs");
    const pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);
    const loadingTask=pdfjs.getDocument({
      data:new Uint8Array(pdf),
      useSystemFonts:true,
      isEvalSupported:false
    });
    pdfDocument=await loadingTask.promise;
    assert.equal(pdfDocument.numPages,countPdfPages(pdf),
      "PDF.js and the exported PDF must agree on the physical page count");
    const extractedPages=[];
    for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
      const pdfPage=await pdfDocument.getPage(pageNumber);
      const text=await pdfPage.getTextContent();
      assertPdfTextContentFitsPage(text,pdfPage.getViewport({scale:1}),pageNumber,
        "Legacy multilingual invoice PDF");
      extractedPages.push(text.items.map(item=>String(item.str||"")).join(" "));
    }
    assert.ok(extractedPages.every(pageText=>pageText.trim().length>0),
      "each exported continuation page must contain invoice content; no blank pages are allowed");
    const countScriptCharacters=(value,minimum,maximum)=>Array.from(String(value||""))
      .filter(character=>character.codePointAt(0)>=minimum&&character.codePointAt(0)<=maximum).length;
    const pdfJsPageScriptCoverage=extractedPages.map((pageText,index)=>({
      pageNumber:index+1,
      gujarati:countScriptCharacters(pageText,0x0A80,0x0AFF),
      devanagari:countScriptCharacters(pageText,0x0900,0x097F),
      odia:countScriptCharacters(pageText,0x0B00,0x0B7F),
      bengali:countScriptCharacters(pageText,0x0980,0x09FF),
      gurmukhi:countScriptCharacters(pageText,0x0A00,0x0A7F),
      tamil:countScriptCharacters(pageText,0x0B80,0x0BFF),
      telugu:countScriptCharacters(pageText,0x0C00,0x0C7F),
      kannada:countScriptCharacters(pageText,0x0C80,0x0CFF),
      malayalam:countScriptCharacters(pageText,0x0D00,0x0D7F),
      sinhala:countScriptCharacters(pageText,0x0D80,0x0DFF),
      textLength:pageText.length
    }));
    assert.ok(pdfJsPageScriptCoverage.every(page=>
      page.gujarati+page.devanagari+page.odia>0
    ),"PDF.js must expose Indic invoice text on every physical page in both Chromium and Edge: "+JSON.stringify(pdfJsPageScriptCoverage));
    assert.ok(pdfJsPageScriptCoverage.some(page=>page.odia>0),
      "PDF.js must extract Odia text from the generated legacy invoice PDF");
    [
      ["bengali","Bengali"],["gurmukhi","Punjabi"],["tamil","Tamil"],
      ["telugu","Telugu"],["kannada","Kannada"],["malayalam","Malayalam"],["sinhala","Sinhala"]
    ].forEach(([key,label])=>{
      assert.ok(pdfJsPageScriptCoverage.reduce((sum,page)=>sum+page[key],0)>0,
        "PDF.js must extract "+label+" text from the generated legacy invoice PDF: "+JSON.stringify(pdfJsPageScriptCoverage));
    });
    const scriptRasterPages=[];
    const containsScriptRange=(value,minimum,maximum)=>Array.from(String(value||"")).some(character=>{
      const codePoint=character.codePointAt(0);
      return codePoint>=minimum&&codePoint<=maximum;
    });
    const pdfScriptRanges={
      gu:[0x0A80,0x0AFF],hi:[0x0900,0x097F],or:[0x0B00,0x0B7F],
      bn:[0x0980,0x09FF],pa:[0x0A00,0x0A7F],ta:[0x0B80,0x0BFF],
      te:[0x0C00,0x0C7F],kn:[0x0C80,0x0CFF],ml:[0x0D00,0x0D7F],si:[0x0D80,0x0DFF]
    };
    const getPdfScriptKeys=value=>Object.entries(pdfScriptRanges)
      .filter(([,range])=>containsScriptRange(value,range[0],range[1]))
      .map(([key])=>key);
    const multiplyPdfMatrices=(left,right)=>[
      left[0]*right[0]+left[2]*right[1],
      left[1]*right[0]+left[3]*right[1],
      left[0]*right[2]+left[2]*right[3],
      left[1]*right[2]+left[3]*right[3],
      left[0]*right[4]+left[2]*right[5]+left[4],
      left[1]*right[4]+left[3]*right[5]+left[5]
    ];
    for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
      const pdfPage=await pdfDocument.getPage(pageNumber);
      const textContent=await pdfPage.getTextContent();
      const pageWidth=Number(pdfPage.view[2])-Number(pdfPage.view[0]);
      const pageHeight=Number(pdfPage.view[3])-Number(pdfPage.view[1]);
      const printScale=Math.min(300/72,3600/Math.max(pageWidth,pageHeight),2600/Math.min(pageWidth,pageHeight));
      const viewport=pdfPage.getViewport({scale:printScale});
      const regions=Object.fromEntries(Object.keys(pdfScriptRanges).map(key=>[key,[]]));
      textContent.items.forEach(item=>{
        const value=String(item?.str||"");
        const languageKeys=getPdfScriptKeys(value);
        const itemTransform=Array.from(item?.transform||[]);
        if(!languageKeys.length||itemTransform.length!==6)return;
        const transformed=multiplyPdfMatrices(viewport.transform,itemTransform);
        const fontHeight=Math.max(1,
          Math.hypot(transformed[2],transformed[3]),
          Number(item.height||0)*printScale
        );
        const textWidth=Math.max(1,Number(item.width||0)*printScale);
        const left=Math.min(transformed[4],transformed[4]+transformed[0]);
        const top=Math.min(transformed[5]-fontHeight,transformed[5]);
        const right=Math.max(transformed[4]+textWidth,transformed[4]+transformed[0]+textWidth);
        const bottom=Math.max(transformed[5],transformed[5]+transformed[3])+2;
        const measuredRegion={
          left:Math.floor(left)-3,
          top:Math.floor(top)-3,
          right:Math.ceil(right)+3,
          bottom:Math.ceil(bottom)+3
        };
        languageKeys.forEach(key=>regions[key].push(measuredRegion));
      });
      scriptRasterPages.push({pageNumber,regions});
    }
    const pdfScriptRasterAudit=await page.evaluate(async({pdfBase64,pages})=>{
      const {prepareInvoicePdfPage}=await import("/src/utils/invoicePdfPageScanner.js");
      const bytes=Uint8Array.from(atob(pdfBase64),character=>character.charCodeAt(0));
      const pdfFile=new File([bytes],"legacy-invoice-script-raster.pdf",{type:"application/pdf"});
      const results=[];
      const pdfScriptKeys=["gu","hi","or","bn","pa","ta","te","kn","ml","si"];
      for(const pageInfo of pages){
        const prepared=await prepareInvoicePdfPage(pdfFile,pageInfo.pageNumber);
        const bitmap=await createImageBitmap(prepared.printImage.file);
        try{
          const canvas=document.createElement("canvas");
          canvas.width=bitmap.width;
          canvas.height=bitmap.height;
          const context=canvas.getContext("2d",{willReadFrequently:true});
          context.fillStyle="#fff";
          context.fillRect(0,0,canvas.width,canvas.height);
          context.drawImage(bitmap,0,0);
          const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;
          const ink=Object.fromEntries(pdfScriptKeys.map(key=>[key,0]));
          const regionCounts=Object.fromEntries(pdfScriptKeys.map(key=>[key,0]));
          for(const key of pdfScriptKeys){
            for(const region of pageInfo.regions[key]){
              const x0=Math.max(0,region.left);
              const y0=Math.max(0,region.top);
              const x1=Math.min(canvas.width,region.right);
              const y1=Math.min(canvas.height,region.bottom);
              if(x1<=x0||y1<=y0)continue;
              regionCounts[key]+=1;
              for(let y=y0;y<y1;y+=1){
                for(let x=x0;x<x1;x+=1){
                  const index=(y*canvas.width+x)*4;
                  if(pixels[index]+pixels[index+1]+pixels[index+2]<610)ink[key]+=1;
                }
              }
            }
          }
          results.push({
            pageNumber:pageInfo.pageNumber,
            effectiveDpi:prepared.printImage.effectiveDpi,
            regionCounts,
            ink,
            activeScripts:pdfScriptKeys.filter(key=>pageInfo.regions[key].length>0)
          });
        }finally{
          bitmap.close();
        }
      }
      return results;
    },{
      pdfBase64:pdf.toString("base64"),
      pages:scriptRasterPages
    });
    assert.equal(pdfScriptRasterAudit.length,exportedPageCount,
      "every physical PDF page must have an independent script-aware raster result");
    assert.ok(pdfScriptRasterAudit.every(page=>
      page.activeScripts.length>0&&page.activeScripts.every(key=>
        page.regionCounts[key]>0&&page.ink[key]>20
      )
    ),"every physical PDF page must visibly paint each Indic script present on that page: "+
      JSON.stringify(pdfScriptRasterAudit));

    const expectedLegacyScriptKeys=["gu","hi","or","bn","pa","ta","te","kn","ml","si"];
    const measuredLegacyScripts=new Set(pdfScriptRasterAudit.flatMap(page=>page.activeScripts));
    expectedLegacyScriptKeys.forEach(key=>{
      assert.ok(measuredLegacyScripts.has(key),
        "legacy PDF raster audit must locate visible "+key+" glyphs on a physical page: "+JSON.stringify(pdfScriptRasterAudit));
    });
    const extractedText=extractedPages.join("\n").replace(/\s+/gu," ").trim();
    assert.ok(extractedText.includes("INV-LEGACY-PDF-001"),
      "the exported legacy PDF must retain its invoice number");
    assert.ok(extractedText.includes("invoice-xss-probe"),
      "the exported PDF must retain the escaped customer text as ordinary text");
    if(process.platform!=="win32"){
      const popplerOutput=execFileSync("pdftotext",[
        "-enc","UTF-8","-raw","-","-"
      ],{
        input:Buffer.from(pdf),
        encoding:"utf8",
        maxBuffer:16*1024*1024
      });
      const popplerPages=popplerOutput.split("\f").map(value=>String(value||"").trim());
      while(popplerPages.length&&popplerPages[popplerPages.length-1]==="")popplerPages.pop();
      assert.equal(popplerPages.length,exportedPageCount,
        "independent Poppler extraction must agree with the PDF's actual physical page count");
      assert.ok(popplerPages.every(pageText=>pageText.length>0),
        "independent Poppler extraction must confirm that no exported page is blank");
      const countScriptCharacters=(value,minimum,maximum)=>Array.from(String(value||""))
        .filter(character=>character.codePointAt(0)>=minimum&&character.codePointAt(0)<=maximum).length;
      const popplerPageScriptCoverage=popplerPages.map((pageText,index)=>({
        pageNumber:index+1,
        gujarati:countScriptCharacters(pageText,0x0A80,0x0AFF),
        devanagari:countScriptCharacters(pageText,0x0900,0x097F),
        odia:countScriptCharacters(pageText,0x0B00,0x0B7F),
        bengali:countScriptCharacters(pageText,0x0980,0x09FF),
        gurmukhi:countScriptCharacters(pageText,0x0A00,0x0A7F),
        tamil:countScriptCharacters(pageText,0x0B80,0x0BFF),
        telugu:countScriptCharacters(pageText,0x0C00,0x0C7F),
        kannada:countScriptCharacters(pageText,0x0C80,0x0CFF),
        malayalam:countScriptCharacters(pageText,0x0D00,0x0D7F),
        sinhala:countScriptCharacters(pageText,0x0D80,0x0DFF),
        textLength:pageText.length
      }));
      assert.ok(popplerPageScriptCoverage.every(page=>
        page.gujarati+page.devanagari+page.odia+page.bengali+page.gurmukhi+
        page.tamil+page.telugu+page.kannada+page.malayalam+page.sinhala>0
      ),"each physical page must retain Indian-script invoice content in independent PDF extraction: "+JSON.stringify(popplerPageScriptCoverage));
      [
        ["bengali","Bengali"],["gurmukhi","Punjabi"],["tamil","Tamil"],
        ["telugu","Telugu"],["kannada","Kannada"],["malayalam","Malayalam"],["sinhala","Sinhala"]
      ].forEach(([key,label])=>{
        assert.ok(popplerPageScriptCoverage.reduce((sum,page)=>sum+page[key],0)>0,
          "Poppler must independently extract "+label+" characters from the legacy invoice PDF");
      });
      const popplerText=popplerPages.join("\n");
      const normalize=value=>String(value||"").normalize("NFC")
        .replace(/\s+/gu,"")
        .replace(/[\u200b-\u200f\ufeff]/gu,"");
      const normalizedPoppler=normalize(popplerText);
      assert.ok(normalizedPoppler.includes(normalize("સૂતી કાપડ")),
        "independent PDF text extraction must retain Gujarati legacy item text");
      assert.ok(normalizedPoppler.includes(normalize("सूती कपड़ा")),
        "independent PDF text extraction must retain Devanagari legacy item text");
      assert.ok(normalizedPoppler.includes(normalize("ଓଡ଼ିଆ ପୋଷାକ ବିବରଣୀ")),
        "independent PDF text extraction must retain Odia legacy item text");
      assert.ok(normalizedPoppler.includes(normalize("क्‍ष"))&&normalizedPoppler.includes(normalize("क्‌ष")),
        "independent PDF extraction must preserve Devanagari join-control conjuncts");
      assert.ok(normalizedPoppler.includes(normalize("ક્‍ષ"))&&normalizedPoppler.includes(normalize("ક્‌ષ")),
        "independent PDF extraction must preserve Gujarati join-control conjuncts");
      assert.ok(normalizedPoppler.includes(normalize("ગુજરાતી".repeat(16))),
        "independent PDF extraction must preserve the full long Gujarati bank value across printed pages");
      assert.ok(normalizedPoppler.includes(normalize("हिन्दी".repeat(16))),
        "independent PDF extraction must preserve the full long Devanagari branch value across printed pages");
      assert.ok(normalizedPoppler.includes(normalize("ଓଡ଼ିଆ".repeat(8))),
        "independent PDF extraction must preserve the full long Odia bank value across printed pages");
      assert.ok(normalizedPoppler.includes(normalize("કુલ".repeat(16))),
        "independent PDF extraction must preserve the complete Gujarati amount-in-words value");
      assert.ok(normalizedPoppler.includes(normalize("राशि".repeat(16))),
        "independent PDF extraction must preserve the complete Devanagari amount-in-words value");
    }
    await page.close();
  }finally{
    if(pdfDocument)await pdfDocument.destroy();
    await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});


test("multipage PDF page allocation matches preview sheets across every supported paper size and orientation",{
  timeout:240000
},async()=>{
  const browser=await launchPrintBrowser();
  let pdfjs=null;
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const {countRenderedTextLinesFromRects}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
    const formats=[
      ["A4","portrait"],["A4","landscape"],
      ["A5","portrait"],["A5","landscape"],
      ["Letter","portrait"],["Letter","landscape"]
    ];
    const items=makeItems(36,{longDescriptions:true,multilingual:true});
    items.forEach((item,index)=>{
      item.printMarker="ROWID"+String(index+1).padStart(4,"0");
      item.orderName+=" "+item.printMarker;
    });
    const frontendDirectory=path.join(__dirname,"../../frontend");
    const pdfjsPath=path.join(
      frontendDirectory,"node_modules","pdfjs-dist","legacy","build","pdf.mjs"
    );
    pdfjs=await import(require("node:url").pathToFileURL(pdfjsPath).href);

    for(const [pageSize,orientation] of formats){
      const label=pageSize+" "+orientation;
      const template=makeTemplate(pageSize,orientation);
      const {html,pages}=await renderInvoice(template,items);
      assert.ok(pages.length>1,label+" must exercise multipage allocation");

      await page.setContent(html,{waitUntil:"load"});
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-sheet img"))
        .every(image=>image.complete&&image.naturalWidth>0));
      await page.emulateMedia({media:"print"});

      const preview=await page.evaluate(()=>Array.from(document.querySelectorAll(".design-sheet")).map(sheet=>{
        const rows=Array.from(sheet.querySelectorAll(".design-items tbody tr"));
        const title=sheet.querySelector(".design-item-caption-title");
        const meta=sheet.querySelector(".design-item-caption-meta");
        return {
          pageNumber:Number(sheet.getAttribute("data-page-number")),
          totalPages:Number(sheet.getAttribute("data-page-total-pages")),
          closingOnly:sheet.getAttribute("data-page-closing-only")==="true",
          itemNumbers:rows.map(row=>Number(row.getAttribute("data-item-number"))),
          rowMetrics:rows.map(row=>{
            const cell=row.querySelector('td[data-column-key="description"]');
            const text=cell?.querySelector(".design-cell-text");
            const range=document.createRange();
            if(text)range.selectNodeContents(text);
            const fragments=Array.from(range.getClientRects()).filter(rect=>rect.width>0&&rect.height>0);
            return {
              itemNumber:Number(row.getAttribute("data-item-number"))||0,
              estimatedLines:Number(cell?.getAttribute("data-estimated-lines"))||0,
              estimatedRowHeightMm:Number(row.getAttribute("data-estimated-height-mm"))||0,
              lineFragments:fragments.map(rect=>({top:Number(rect.top),height:Number(rect.height)})),
              renderedRowHeightMm:(row.getBoundingClientRect().height||0)*25.4/96
            };
          }),
          headerVisible:Boolean(sheet.querySelector(".design-items thead")?.getBoundingClientRect().height>0),
          captionTitle:title?.textContent?.replace(/\\s+/gu," ").trim()||"",
          captionMeta:meta?.textContent?.replace(/\\s+/gu," ").trim()||"",
          breakAfter:getComputedStyle(sheet).breakAfter
        };
      }));
      assert.equal(preview.length,pages.length,label+" preview sheets must match the pagination model");
      assert.deepEqual(preview.map(sheet=>sheet.pageNumber),pages.map(itemPage=>itemPage.pageNumber),
        label+" preview page numbers must follow the page model");
      assert.ok(preview.every(sheet=>sheet.totalPages===pages.length),
        label+" every page counter must expose the complete page count");
      assert.ok(preview.slice(0,-1).every(sheet=>sheet.breakAfter==="page"),
        label+" every non-final sheet must force a page break");
      assert.equal(preview.at(-1).breakAfter,"auto",
        label+" the final sheet must cancel its trailing page break");
      assert.ok(preview.filter(sheet=>sheet.itemNumbers.length>0).every(sheet=>sheet.headerVisible),
        label+" every item page must retain its table heading");
      preview.forEach(sheet=>{
        sheet.rowMetrics.forEach(row=>{
          const actualLines=countRenderedTextLinesFromRects(row.lineFragments);
          assert.ok(actualLines>0,
            label+" row "+row.itemNumber+" must expose browser-measurable description lines");
          assert.ok(row.estimatedLines>=actualLines,
            label+" row "+row.itemNumber+" pagination estimate must reserve every browser-measured line: "+
              JSON.stringify({...row,actualLines}));
          assert.ok(row.estimatedRowHeightMm+0.75>=row.renderedRowHeightMm,
            label+" row "+row.itemNumber+" estimated height must not materially understate rendered height: "+
              JSON.stringify({...row,actualLines}));
        });
      });

      const plannedByPage=pages.map(invoicePage=>invoicePage.rows.map(row=>Number(row.itemNumber)));
      assert.deepEqual(preview.map(sheet=>sheet.itemNumbers),plannedByPage,
        label+" HTML preview rows must follow the allocated page ranges exactly");
      assert.deepEqual(preview.flatMap(sheet=>sheet.itemNumbers),items.map((_,index)=>index+1),
        label+" HTML preview must contain every saved row once and in order");

      const pdf=await page.pdf({
        preferCSSPageSize:true,
        printBackground:true,
        displayHeaderFooter:false
      });
      assert.equal(countPdfPages(pdf),pages.length,
        label+" physical PDF page count must match the invoice page model");
      const mediaBoxes=readAllMediaBoxes(pdf);
      assert.ok(mediaBoxes.length===1||mediaBoxes.length===pages.length,
        label+" PDF must expose inherited or per-page physical page dimensions");
      const paper=pageSizesMm[pageSize];
      const expectedWidthMm=orientation==="landscape"?paper.height:paper.width;
      const expectedHeightMm=orientation==="landscape"?paper.width:paper.height;
      const expectedWidthPt=expectedWidthMm/25.4*72;
      const expectedHeightPt=expectedHeightMm/25.4*72;
      assert.ok(mediaBoxes.every(box=>
        Math.abs(box.widthPt-expectedWidthPt)<2&&Math.abs(box.heightPt-expectedHeightPt)<2
      ),label+" every physical PDF page must preserve its selected paper dimensions");
      assertPdfCropBoxesMatchMediaBoxes(pdf,pages.length,label+" multipage PDF");
      assertPdfPageTransformsAreIdentity(pdf,pages.length,label+" multipage PDF");

      const loadingTask=pdfjs.getDocument({
        data:new Uint8Array(pdf),
        useSystemFonts:true,
        isEvalSupported:false
      });
      const pdfDocument=await loadingTask.promise;
      try{
        assert.equal(pdfDocument.numPages,pages.length,
          label+" PDF.js must confirm the physical page count independently");
        const actualAllItemNumbers=[];
        for(let pageNumber=1;pageNumber<=pdfDocument.numPages;pageNumber+=1){
          const pdfPage=await pdfDocument.getPage(pageNumber);
          const textContent=await pdfPage.getTextContent();
          assertPdfTextContentFitsPage(textContent,pdfPage.getViewport({scale:1}),pageNumber,label+" multipage PDF");
          const pageText=textContent.items.map(item=>String(item.str||"")).join(" ");
          assert.ok(pageText.trim().length>0,
            label+" physical page "+pageNumber+" must not be blank");
          const normalizedPageText=pageText.split(" ").join("");
          const printedItemNumbers=items.map((item,index)=>({
            itemNumber:index+1,
            position:normalizedPageText.indexOf(item.printMarker),
            occurrences:normalizedPageText.split(item.printMarker).length-1
          })).filter(marker=>marker.occurrences>0)
            .sort((left,right)=>left.position-right.position)
            .flatMap(marker=>Array.from({length:marker.occurrences},()=>marker.itemNumber));
          const expectedItemNumbers=plannedByPage[pageNumber-1].slice();
          assert.deepEqual(printedItemNumbers,expectedItemNumbers,
            label+" PDF page "+pageNumber+" must contain exactly its allocated item rows");
          actualAllItemNumbers.push(...printedItemNumbers);

          if(expectedItemNumbers.length){
            const characters=Array.from(pageText);
            assert.ok(characters.some(character=>{
              const point=character.codePointAt(0);
              return point>=0x0A80&&point<=0x0AFF;
            }),label+" item page "+pageNumber+" must retain Gujarati text");
            assert.ok(characters.some(character=>{
              const point=character.codePointAt(0);
              return point>=0x0900&&point<=0x097F;
            }),label+" item page "+pageNumber+" must retain Devanagari text");
            assert.match(pageText,/ITEM DETAILS/i,
              label+" item page "+pageNumber+" must retain its heading");
            if(pageNumber>1){
              assert.match(pageText,/CONTINUED/i,
                label+" continuation item page "+pageNumber+" must identify its continued content");
            }
          }else{
            assert.ok(/INVOICE SUMMARY|236\\.00/i.test(pageText),
              label+" a page without item rows must contain the final invoice summary");
          }
        }
        assert.deepEqual(actualAllItemNumbers,items.map((_,index)=>index+1),
          label+" physical PDF pages must preserve every invoice item exactly once and in order");
        items.forEach(item=>{
          assert.equal(actualAllItemNumbers.filter(number=>number===Number(item.printMarker.slice(5))).length,1,
            label+" must export the unique marker for "+item.printMarker+" exactly once");
        });
      }finally{
        await pdfDocument.destroy();
      }
    }
    await page.close();
  }finally{
    await browser.close();
  }
});



test("Browser selects the same CSS image-set density used by invoice print readiness at 2x",{
  timeout:180000
},async()=>{
  const port=4182;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  let browser=null;
  const actualBrowserRequests=[];
  try{
    await waitForHttp(baseUrl,vite);
    browser=await launchPrintBrowser();
    const page=await browser.newPage({
      viewport:{width:1200,height:900},
      deviceScaleFactor:2
    });
    const oneX=createSolidPng(80,40,210,35,35);
    const twoX=createSolidPng(160,80,35,35,210);
    page.on("request",request=>{
      const url=request.url();
      if(/letterhead-[12]x[.]png/u.test(url))actualBrowserRequests.push(url);
    });
    await page.route("**/assets/letterhead-1x.png",route=>
      route.fulfill({status:200,contentType:"image/png",body:oneX}));
    await page.route("**/assets/letterhead-2x.png",route=>
      route.fulfill({status:200,contentType:"image/png",body:twoX}));
    await page.goto(baseUrl,{waitUntil:"domcontentloaded"});
    const browserTwoXRequest=page.waitForRequest(request=>
      request.url().includes("/assets/letterhead-2x.png"));
    await page.evaluate(()=>{
      const sheet=document.createElement("div");
      sheet.className="design-sheet";
      document.body.appendChild(sheet);
      sheet.style.setProperty("display","block","important");
      sheet.style.setProperty("visibility","visible","important");
      sheet.style.setProperty("content-visibility","visible","important");
      sheet.style.setProperty("opacity","1","important");
      sheet.style.setProperty("position","fixed","important");
      sheet.style.setProperty("left","0","important");
      sheet.style.setProperty("top","0","important");
      sheet.style.setProperty("z-index","99999","important");
      sheet.style.setProperty("width","320px","important");
      sheet.style.setProperty("height","180px","important");
      sheet.style.setProperty("background-repeat","no-repeat","important");
      sheet.style.setProperty("background-size","100% 100%","important");
      sheet.style.setProperty(
        "background-image",
        "image-set(url('/assets/letterhead-1x.png') 1x, url('/assets/letterhead-2x.png') 2x)",
        "important"
      );
    });
    await page.waitForFunction(()=>{
      const sheet=document.querySelector(".design-sheet");
      const style=sheet&&getComputedStyle(sheet);
      const rect=sheet?.getBoundingClientRect();
      return Boolean(sheet&&style?.display!=="none"&&style?.visibility==="visible"&&
        style?.backgroundImage.includes("image-set")&&rect?.width>0&&rect?.height>0);
    });
    await browserTwoXRequest;
    assert.ok(actualBrowserRequests.some(url=>url.includes("letterhead-2x.png")),
      "the actual browser renderer must request the 2x CSS image-set candidate");
    assert.equal(actualBrowserRequests.some(url=>url.includes("letterhead-1x.png")),false,
      "the actual browser renderer must not request the unselected 1x candidate");

    const readiness=await page.evaluate(async()=>{
      const {waitForInvoicePreviewAssets}=await import("/src/utils/invoicePreviewReadiness.js");
      return waitForInvoicePreviewAssets(document,{timeoutMs:3000});
    });
    assert.equal(readiness.backgroundImageCount,1,
      "the asset readiness check should identify one selected image-set background");
    assert.equal(readiness.failedBackgroundImageCount,0,
      "the browser-selected 2x image must decode successfully");
    assert.equal(readiness.pendingBackgroundImageCount,0);
    await page.close();
  }finally{
    if(browser)await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});


test("print readiness counts only generated pseudo-element backgrounds in real browsers",{
  timeout:180000
},async()=>{
  const port=4183;
  const baseUrl="http://127.0.0.1:"+port;
  const frontendDirectory=path.join(__dirname,"../../frontend");
  const viteEntry=path.join(frontendDirectory,"node_modules","vite","bin","vite.js");
  const vite=spawn(process.execPath,[
    viteEntry,"--host","127.0.0.1","--port",String(port),"--strictPort"
  ],{
    cwd:frontendDirectory,
    stdio:"ignore",
    env:{...process.env,VITE_API_URL:"http://127.0.0.1:5000"}
  });
  let browser=null;
  const pseudoAssetRequests=[];
  try{
    await waitForHttp(baseUrl,vite);
    browser=await launchPrintBrowser();
    const page=await browser.newPage({
      viewport:{width:900,height:700},
      deviceScaleFactor:1
    });
    const validPng=createSolidPng(80,40,35,135,85);
    page.on("request",request=>{
      const url=request.url();
      if(url.includes("/assets/pseudo-"))pseudoAssetRequests.push(url);
    });
    await page.route("**/assets/pseudo-not-generated-none.png",route=>
      route.fulfill({status:404,contentType:"text/plain",body:"not generated"}));
    await page.route("**/assets/pseudo-not-generated-normal.png",route=>
      route.fulfill({status:404,contentType:"text/plain",body:"not generated"}));
    await page.route("**/assets/pseudo-generated-empty.png",route=>
      route.fulfill({status:200,contentType:"image/png",body:validPng}));
    await page.goto(baseUrl,{waitUntil:"domcontentloaded"});

    const generatedRequest=page.waitForRequest(request=>
      request.url().includes("/assets/pseudo-generated-empty.png"));
    await page.evaluate(()=>{
      const style=document.createElement("style");
      style.textContent=`
        .design-sheet{
          display:block!important;
          position:fixed!important;
          left:0!important;
          top:0!important;
          width:240px!important;
          height:50px!important;
          opacity:1!important;
          visibility:visible!important;
          content-visibility:visible!important;
        }
        .design-sheet::before{
          display:block!important;
          width:80px!important;
          height:40px!important;
          background-repeat:no-repeat!important;
          background-size:100% 100%!important;
        }
        .design-sheet.pseudo-none::before{
          content:none!important;
          background-image:url("/assets/pseudo-not-generated-none.png")!important;
        }
        .design-sheet.pseudo-normal::before{
          content:normal!important;
          background-image:url("/assets/pseudo-not-generated-normal.png")!important;
        }
        .design-sheet.pseudo-empty::before{
          content:""!important;
          background-image:url("/assets/pseudo-generated-empty.png")!important;
        }
      `;
      document.head.appendChild(style);
      ["pseudo-none","pseudo-normal","pseudo-empty"].forEach(className=>{
        const sheet=document.createElement("div");
        sheet.className="design-sheet "+className;
        sheet.setAttribute("data-invoice-background-required","true");
        document.body.appendChild(sheet);
      });
    });
    await generatedRequest;
    const pseudoContent=await page.evaluate(()=>[
      ...document.querySelectorAll(".design-sheet")
    ].map(sheet=>getComputedStyle(sheet,"::before").content));
    assert.ok(["none","normal"].includes(pseudoContent[0]),
      "the first test pseudo-element must not be generated");
    assert.ok(["none","normal"].includes(pseudoContent[1]),
      "normal content on ::before must resolve to a non-generated pseudo-element");
    assert.notEqual(pseudoContent[2],"none",
      "an empty-string content value must still generate the pseudo-element");

    const readiness=await page.evaluate(async()=>{
      const {waitForInvoicePreviewAssets}=await import("/src/utils/invoicePreviewReadiness.js");
      return waitForInvoicePreviewAssets(document,{timeoutMs:3000});
    });
    assert.equal(readiness.backgroundImageCount,1,
      "only the generated empty-content pseudo-element contributes a CSS image");
    assert.equal(readiness.failedBackgroundImageCount,0);
    assert.equal(readiness.failedRequiredBackgroundImageCount,0,
      "unused required backgrounds must never become blocking print errors");
    assert.ok(pseudoAssetRequests.some(url=>url.includes("pseudo-generated-empty.png")),
      "the generated pseudo-element's artwork must still be requested");
    assert.equal(readiness.pendingRequiredBackgroundImageCount,0,
      "unused required backgrounds must not remain pending in the print audit");
    assert.equal(readiness.unverifiedRequiredBackgroundImageCount,0,
      "unused required backgrounds must not create unverified-asset blockers");
    await page.close();
  }finally{
    if(browser)await browser.close();
    if(vite.exitCode===null){
      vite.kill("SIGTERM");
      await new Promise(resolve=>{
        const timeout=setTimeout(resolve,5000);
        vite.once("exit",()=>{clearTimeout(timeout);resolve();});
      });
    }
  }
});


test("public quotation page loads without login, renders totals, and records accept/reject in desktop and mobile layouts", {
  timeout: 180000
}, async () => {
  const port = 4197;
  const baseUrl = "http://127.0.0.1:" + port;
  const apiBase = "http://127.0.0.1:5000";
  const frontendDirectory = path.join(__dirname, "../../frontend");
  const vite = spawn(process.execPath, [
    path.join(frontendDirectory, "node_modules", "vite", "bin", "vite.js"),
    "--host", "127.0.0.1", "--port", String(port), "--strictPort"
  ], {
    cwd: frontendDirectory,
    stdio: "ignore",
    env: { ...process.env, VITE_API_URL: apiBase }
  });
  let browser = null;

  const createQuotation = quoteNumber => ({
    quoteNumber,
    quoteDate: "2027-01-02T00:00:00.000Z",
    expiryDate: "2027-01-16T00:00:00.000Z",
    subject: "Supply of production materials",
    status: "Sent",
    revisionNumber: 0,
    currency: "INR",
    business: {
      companyName: "Sample Supplier",
      address: "Surat, Gujarat",
      phone: "9876543210",
      email: "sales@example.test",
      gstin: "24ABCDE1234F1Z5"
    },
    customer: {
      displayName: "Customer & Sons",
      contactName: "Accounts Department",
      billingAddress: "Customer Road, Surat",
      city: "Surat",
      state: "Gujarat"
    },
    items: [{
      name: "Cotton fabric",
      description: "Premium blue fabric",
      sku: "FAB-001",
      hsnSac: "5208",
      qtyUnit: "MTR",
      quantity: 2,
      unitPrice: 100,
      amount: 200,
      taxableAmount: 190,
      discountAmount: 10
    }],
    taxPercentage: 18,
    discountRate: 5,
    subTotal: 200,
    discountAmount: 10,
    taxableValue: 190,
    taxAmount: 34.2,
    cgstAmount: 17.1,
    sgstAmount: 17.1,
    igstAmount: 0,
    isInterStateSupply: false,
    shippingCharges: 10,
    otherCharges: 5,
    roundOff: 0.8,
    grandTotal: 240,
    amountInWords: "Two Hundred Forty Rupees Only",
    customerNotes: "Delivery within the agreed schedule.",
    termsAndConditions: ["Payment within 30 days", "Subject to final approval"],
    publicResponseAt: null,
    publicResponseName: "",
    publicResponseNote: "",
    acceptedAt: null
  });

  const quotations = new Map([
    ["A".repeat(43), createQuotation("QT-BROWSER-ACCEPT")],
    ["B".repeat(43), createQuotation("QT-BROWSER-REJECT")]
  ]);
  const customPrintToken = "C".repeat(43);
  const customPrintQuotation = createQuotation("QT-BROWSER-CUSTOM-PRINT");
  customPrintQuotation.hasCustomPrintDesign = true;
  quotations.set(customPrintToken, customPrintQuotation);
  const customPrintRequests = [];
  for (const quotation of quotations.values()) {
    quotation.business.logoUrl = "/uploads/organization-logos/0123456789abcdef01234567-89abcdef0123456789abcdef.png";
  }
  const requests = [];

  try {
    await waitForHttp(baseUrl, vite);
    browser = await launchPrintBrowser();
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1
    });

    const logoRequests = [];
    await page.route(apiBase + "/uploads/organization-logos/**", async route => {
      logoRequests.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: createSolidPng(80, 40, 35, 135, 85)
      });
    });
    await page.route(apiBase + "/api/order/public-quotation-print/**", async route => {
      const requestUrl = route.request().url();
      customPrintRequests.push(requestUrl);
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        headers: { "cache-control": "no-store, private", "referrer-policy": "no-referrer" },
        body: "<!doctype html><html><head><title>Quotation customer print</title></head><body><h1>QUOTATION</h1><p>QT-BROWSER-CUSTOM-PRINT</p><strong>Quotation total: ₹240.00</strong><button type='button' onclick='window.print()'>Print / Save PDF</button></body></html>"
      });
    });
    await page.route("**/api/public/quotations/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const pathParts = url.pathname.split("/").filter(Boolean);
      const token = pathParts[pathParts.indexOf("quotations") + 1];
      const quotation = quotations.get(token);
      requests.push({
        method: request.method(),
        token,
        path: url.pathname
      });

      if (!quotation) {
        await route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ success: false, message: "This quotation link is unavailable." })
        });
        return;
      }

      if (request.method() === "GET") {
        if (quotation.status === "Sent") quotation.status = "Viewed";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "cache-control": "no-store, private" },
          body: JSON.stringify({
            success: true,
            quotation,
            canRespond: ["Sent", "Viewed"].includes(quotation.status)
          })
        });
        return;
      }

      if (request.method() === "POST" && pathParts.at(-1) === "respond") {
        const body = request.postDataJSON();
        quotation.status = body.response === "accepted" ? "Accepted" : "Rejected";
        quotation.publicResponseAt = "2027-01-02T05:00:00.000Z";
        quotation.publicResponseName = body.name;
        quotation.publicResponseNote = body.note || "";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "cache-control": "no-store, private" },
          body: JSON.stringify({
            success: true,
            quotation,
            canRespond: false,
            message: "Your response has been recorded."
          })
        });
        return;
      }

      await route.fulfill({
        status: 405,
        contentType: "application/json",
        body: JSON.stringify({ success: false, message: "Method not supported." })
      });
    });

    const acceptedToken = "A".repeat(43);
    await page.goto(baseUrl + "/quotation/" + acceptedToken, { waitUntil: "domcontentloaded" });
    await page.getByText("QT-BROWSER-ACCEPT", { exact: true }).waitFor();
    await page.getByText("Cotton fabric", { exact: true }).waitFor();
    await page.getByText("₹240.00", { exact: true }).waitFor();
    const logo = page.locator(".public-quotation-logo");
    await logo.waitFor();
    await page.waitForFunction(() => {
      const image = document.querySelector(".public-quotation-logo");
      return image && image.complete && image.naturalWidth > 0;
    });
    assert.ok(logoRequests.some(url => url.startsWith(apiBase + "/uploads/organization-logos/")),
      "an organization logo must be fetched from the configured API origin, not the public frontend origin");
    assert.equal(await logo.evaluate(element => new URL(element.src).origin), new URL(apiBase).origin);
    assert.equal(await page.evaluate(() => Boolean(localStorage.getItem("token"))), false,
      "the customer page must not require an authenticated business login");

    await page.getByRole("button", { name: "Accept quotation" }).click();
    await page.locator("#public-quotation-name").fill("Customer Authorised Person");
    await page.locator(".public-quotation-confirm input").check();
    await page.getByRole("button", { name: "Confirm acceptance" }).click();
    await page.getByText("You accepted this quotation", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Confirm acceptance" }).count(), 0,
      "a customer must not be able to submit a second response from the same page");

    const acceptedLayout = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }));
    assert.ok(acceptedLayout.scrollWidth <= acceptedLayout.clientWidth + 1,
      "desktop public quotation must not create horizontal page overflow");

    const rejectedToken = "B".repeat(43);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(baseUrl + "/quotation/" + rejectedToken, { waitUntil: "domcontentloaded" });
    await page.getByText("QT-BROWSER-REJECT", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Decline quotation" }).click();
    await page.locator("#public-quotation-name").fill("Customer Authorised Person");
    await page.locator("#public-quotation-reason").fill("The delivery date does not work for our schedule.");
    await page.locator(".public-quotation-confirm input").check();
    await page.getByRole("button", { name: "Confirm decline" }).click();
    await page.getByText("You declined this quotation", { exact: true }).waitFor();

    const mobileLayout = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      responsePanelWidth: document.querySelector(".public-quotation-response-panel")?.getBoundingClientRect().width
    }));
    assert.ok(mobileLayout.scrollWidth <= mobileLayout.clientWidth + 1,
      "mobile public quotation must not overflow the viewport horizontally");
    assert.ok(mobileLayout.responsePanelWidth <= 390,
      "mobile response panel must remain inside the viewport");
    assert.ok(requests.some(item => item.method === "GET" && item.path.endsWith(acceptedToken)));
    assert.ok(requests.some(item => item.method === "POST" && item.path.endsWith(acceptedToken + "/respond")));
    assert.ok(requests.some(item => item.method === "POST" && item.path.endsWith(rejectedToken + "/respond")));

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(baseUrl + "/quotation/" + customPrintToken, { waitUntil: "domcontentloaded" });
    await page.getByText("QT-BROWSER-CUSTOM-PRINT", { exact: true }).waitFor();
    await page.locator(".public-quotation-designed-frame").waitFor();
    const customPrintButton = page.getByRole("button", { name: "Open print / Save PDF" });
    await customPrintButton.waitFor();
    await page.waitForFunction(() => {
      const button = Array.from(document.querySelectorAll("button"))
        .find(element => element.textContent.includes("Open print / Save PDF"));
      return Boolean(button && !button.disabled);
    });
    await page.evaluate(() => {
      window.__openedQuotationPrintUrl = "";
      window.open = url => {
        window.__openedQuotationPrintUrl = String(url || "");
        return null;
      };
    });
    await customPrintButton.click();
    const openedPrintUrl = await page.evaluate(() => window.__openedQuotationPrintUrl);
    assert.equal(
      new URL(openedPrintUrl).pathname,
      "/api/order/public-quotation-print/" + customPrintToken,
      "the customer print control must open the same secure token-based print URL as the embedded quotation."
    );
    assert.ok(customPrintRequests.some(url => url.endsWith("/api/order/public-quotation-print/" + customPrintToken)),
      "the portal must load the secure saved-design print endpoint in its iframe.");
  } finally {
    if (browser) await browser.close();
    if (vite.exitCode === null) {
      vite.kill("SIGTERM");
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, 5000);
        vite.once("exit", () => { clearTimeout(timeout); resolve(); });
      });
    }
  }
});


test("quotation print uses its selected A4/A5 portrait or landscape physical page size", {
  timeout: 180000
}, async () => {
  const port = 4198;
  const baseUrl = "http://127.0.0.1:" + port;
  const frontendDirectory = path.join(__dirname, "../../frontend");
  const vite = spawn(process.execPath, [
    path.join(frontendDirectory, "node_modules", "vite", "bin", "vite.js"),
    "--host", "127.0.0.1", "--port", String(port), "--strictPort"
  ], {
    cwd: frontendDirectory,
    stdio: "ignore",
    env: { ...process.env, VITE_API_URL: "http://127.0.0.1:5000" }
  });
  let browser = null;

  try {
    await waitForHttp(baseUrl, vite);
    browser = await launchPrintBrowser();
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    const setups = await page.evaluate(async () => {
      const { getQuotationPrintPageSetup } = await import("/src/utils/quotationPrintSettings.js");
      return [
        ["A4", "portrait"],
        ["A4", "landscape"],
        ["A5", "portrait"],
        ["A5", "landscape"]
      ].map(([pageSize, orientation]) => getQuotationPrintPageSetup(pageSize, orientation));
    });

    assert.equal(setups.length, 4);
    for (const setup of setups) {
      const markup = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html, body { margin: 0; padding: 0; }
  body { background: #fff; }
  .quotation-print-document { box-sizing: border-box; margin: 0; padding: 8mm; }
  ${setup.pageRule}
  .quotation-print-document.${setup.className} {
    width: ${setup.widthMm}mm;
    min-height: ${setup.heightMm}mm;
  }
</style></head>
<body>
  <article class="quotation-print-document ${setup.className}">
    <h1>Quotation QT-PRINT-001</h1>
    <p>${setup.pageSize} ${setup.orientation}</p>
    <table><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead>
      <tbody><tr><td>Sample item</td><td>2</td><td>₹ 240.00</td></tr></tbody>
    </table>
  </article>
</body></html>`;
      await page.setContent(markup, { waitUntil: "domcontentloaded" });
      const pdf = await page.pdf({
        preferCSSPageSize: true,
        printBackground: true,
        margin: { top: 0, right: 0, bottom: 0, left: 0 }
      });
      const box = readFirstMediaBox(pdf);
      assert.ok(box, setup.pageSize + " " + setup.orientation + " PDF must expose its physical MediaBox");
      const expectedWidth = setup.widthMm * 72 / 25.4;
      const expectedHeight = setup.heightMm * 72 / 25.4;
      assert.ok(Math.abs(box.widthPt - expectedWidth) < 1.2,
        setup.pageSize + " " + setup.orientation + " width must match the selected paper size: " +
        JSON.stringify({ actual: box.widthPt, expected: expectedWidth }));
      assert.ok(Math.abs(box.heightPt - expectedHeight) < 1.2,
        setup.pageSize + " " + setup.orientation + " height must match the selected paper size: " +
        JSON.stringify({ actual: box.heightPt, expected: expectedHeight }));
      assert.equal(countPdfPages(pdf), 1,
        setup.pageSize + " " + setup.orientation + " short quotation must remain on one page");
    }

    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await mobile.setContent(`<style>
      .quotation-print-document { width: 210mm; min-height:297mm; }
      @media (max-width:767px) {
        .quotation-print-document,
        .quotation-print-document.quotation-print-a4-landscape,
        .quotation-print-document.quotation-print-a5-portrait,
        .quotation-print-document.quotation-print-a5-landscape {
          width:100%; min-height:0;
        }
      }
    </style>
    <article class="quotation-print-document quotation-print-a5-landscape">Quotation</article>`);
    const mobileLayout = await mobile.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth
    }));
    assert.ok(mobileLayout.scrollWidth <= mobileLayout.clientWidth + 1,
      "the quotation print preview should fit the phone viewport before opening the print dialog");
  } finally {
    if (browser) await browser.close();
    if (vite.exitCode === null) {
      vite.kill("SIGTERM");
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, 5000);
        vite.once("exit", () => { clearTimeout(timeout); resolve(); });
      });
    }
  }
});


test("all shared quotation industry presets apply their theme colours and mobile print layout", {
  timeout: 180000
}, async () => {
  const port = 4199;
  const baseUrl = "http://127.0.0.1:" + port;
  const frontendDirectory = path.join(__dirname, "../../frontend");
  const vite = spawn(process.execPath, [
    path.join(frontendDirectory, "node_modules", "vite", "bin", "vite.js"),
    "--host", "127.0.0.1", "--port", String(port), "--strictPort"
  ], {
    cwd: frontendDirectory,
    stdio: "ignore",
    env: { ...process.env, VITE_API_URL: "http://127.0.0.1:5000" }
  });
  let browser = null;

  try {
    await waitForHttp(baseUrl, vite);
    browser = await launchPrintBrowser();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    const audit = await page.evaluate(async () => {
      await import("/src/pages/Quotations.css");
      const { QUOTATION_DESIGN_PRESETS } = await import("/src/utils/quotationTemplateLibrary.js");
      const rgb = value => {
        const probe = document.createElement("span");
        probe.style.color = value;
        document.body.appendChild(probe);
        const computed = getComputedStyle(probe).color;
        probe.remove();
        return computed;
      };
      const results = [];

      for (const preset of QUOTATION_DESIGN_PRESETS) {
        const article = document.createElement("article");
        article.className = "quotation-print-document quotation-print-a4-portrait quotation-print-theme-" + preset.header;
        article.style.setProperty("--quotation-accent", preset.accent);
        article.style.setProperty("--quotation-deep", preset.deep);
        article.style.setProperty("--quotation-soft", preset.soft);
        article.style.setProperty("--quotation-border", preset.border);

        const header = document.createElement("header");
        header.className = "quotation-print-header";
        header.innerHTML = "<div><h1>Sample Business</h1><p>Surat, Gujarat</p></div><div class='quotation-print-title'><strong>QUOTATION</strong></div>";
        const table = document.createElement("table");
        table.className = "quotation-print-table";
        const head = document.createElement("thead");
        const row = document.createElement("tr");
        for (const column of preset.columns) {
          const cell = document.createElement("th");
          cell.textContent = column.label;
          row.appendChild(cell);
        }
        head.appendChild(row);
        table.appendChild(head);
        article.append(header, table);
        document.body.appendChild(article);

        const headerStyle = getComputedStyle(header);
        const firstHeadingCell = getComputedStyle(row.children[0]);
        const accent = rgb(preset.accent);
        const soft = rgb(preset.soft);
        const result = {
          key: preset.key,
          name: preset.name,
          header: preset.header,
          columnCount: preset.columns.length,
          hasDescription: preset.columns.some(column => column.key === "description"),
          hasAmount: preset.columns.some(column => column.key === "amount"),
          tableBackground: firstHeadingCell.backgroundColor,
          expectedSoft: soft,
          headerAccent: headerStyle.borderBottomColor,
          headerLeftAccent: headerStyle.borderLeftColor,
          headerTopAccent: headerStyle.borderTopColor,
          expectedAccent: accent,
          headerDirection: headerStyle.flexDirection
        };
        results.push(result);
        article.remove();
      }

      return results;
    });


    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await page.evaluate(() => {
      document.body.style.margin = "0";
      const overlay = document.createElement("div");
      overlay.className = "quotation-print-overlay";
      const mobileArticle = document.createElement("article");
      mobileArticle.className = "quotation-print-document quotation-print-a4-portrait quotation-print-theme-band";
      mobileArticle.style.setProperty("--quotation-accent", "#214a70");
      mobileArticle.style.setProperty("--quotation-deep", "#122f4d");
      mobileArticle.style.setProperty("--quotation-soft", "#edf3f8");
      mobileArticle.innerHTML = "<header class='quotation-print-header'><div><h1>Sample Business</h1><p>Surat</p></div><div class='quotation-print-title'><strong>QUOTATION</strong></div></header><table class='quotation-print-table'><thead><tr><th>Item</th><th>Qty</th><th>Amount</th></tr></thead><tbody><tr><td>Sample</td><td>2</td><td>₹ 240.00</td></tr></tbody></table>";
      overlay.appendChild(mobileArticle);
      document.body.appendChild(overlay);
      const result = {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        articleWidth: mobileArticle.getBoundingClientRect().width,
        viewportWidth: window.innerWidth
      };
      overlay.remove();
      return result;
    });
    assert.equal(audit.length, 15, "all industry presets must remain available to quotations");
    for (const result of audit) {
      assert.ok(result.columnCount >= 6, result.key + " should provide a useful item table");
      assert.ok(result.hasDescription, result.key + " should show the item description");
      assert.ok(result.hasAmount, result.key + " should show the line amount");
      assert.equal(result.tableBackground, result.expectedSoft, result.key + " table header uses its theme background");
      if (["band", "dark", "minimal"].includes(result.header)) {
        assert.equal(result.headerAccent, result.expectedAccent, result.key + " uses its theme accent in the header rule");
      }
      if (result.header === "split") {
        assert.equal(result.headerLeftAccent, result.expectedAccent, result.key + " uses its theme accent on the split header");
      }
      if (result.header === "warm") {
        assert.equal(result.headerTopAccent, result.expectedAccent, result.key + " uses its theme accent on the warm header");
      }
      if (result.header === "center") {
        assert.equal(result.headerDirection, "column", result.key + " uses a centered header layout");
      }
    }

    assert.ok(mobile.articleWidth <= mobile.viewportWidth + 1,
      "mobile quotation preview should scale the page to the phone width");
    assert.ok(mobile.scrollWidth <= mobile.clientWidth + 1,
      "mobile quotation preview should not create horizontal page overflow");
  } finally {
    if (browser) await browser.close();
    if (vite.exitCode === null) {
      vite.kill("SIGTERM");
      await new Promise(resolve => {
        const timeout = setTimeout(resolve, 5000);
        vite.once("exit", () => { clearTimeout(timeout); resolve(); });
      });
    }
  }
});


test("shared quotation designer renders safe custom-layout PDFs in A4/A5, portrait/landscape and across pages", {
  timeout: 180000
}, async () => {
  const browser = await launchPrintBrowser();
  const ownerId = "0123456789abcdef01234567";
  const layouts = [
    ["A4", "portrait"],
    ["A4", "landscape"],
    ["A5", "portrait"],
    ["A5", "landscape"]
  ];

  async function renderQuotationPdf(pageSize, orientation, items) {
    const template = makeTemplate(pageSize, orientation);
    template.blocks = template.blocks.map(block => {
      if (block.id === "invoice-no") return { ...block, label: "Quotation No." };
      if (block.id === "items-caption") return { ...block, text: "QUOTATION ITEMS", label: "Quotation items" };
      return block;
    });
    template.blocks.push(
      { id: "quotation-total-field", type: "field", fieldKey: "grand_total", label: "Quotation total", x: 65, y: 92, w: 30, h: 5, fontSize: 10, bold: true, visible: true },
      { id: "invoice-paid-injection", type: "field", fieldKey: "amount_paid", label: "Paid", x: 5, y: 5, w: 20, h: 5, visible: true },
      { id: "invoice-due-injection", type: "field", fieldKey: "balance_due", label: "Due", x: 5, y: 11, w: 20, h: 5, visible: true },
      { id: "invoice-eway-injection", type: "field", fieldKey: "eway_bill", label: "E-Way Bill", x: 5, y: 17, w: 20, h: 5, visible: true },
      { id: "invoice-challan-injection", type: "field", fieldKey: "challan_no", label: "Challan No.", x: 5, y: 23, w: 20, h: 5, visible: true }
    );

    const design = sanitizeQuotationDesign({
      enabled: true,
      activeTemplateId: template.id,
      templates: [template]
    }, ownerId);
    const safeTemplate = design.templates[0];
    const pages = buildInvoiceDesignPages(safeTemplate, items, {
      itemColumns: baseConfig.itemColumns,
      discountRate: 0
    });
    const subtotal = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0), 0);
    const taxAmount = Math.round(subtotal * 0.18 * 100) / 100;
    const grandTotal = subtotal + taxAmount;
    const money = value => "₹ " + Number(value || 0).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    const html = await ejs.renderFile(templatePath, {
      ...locals,
      invoiceConfig: {
        ...baseConfig,
        invoiceTitle: "QUOTATION",
        pageSize,
        design
      },
      invoicePages: pages,
      subOrders: items,
      documentType: "quotation",
      isPublicPrintView: true,
      quotationTerms: [
        "Prices are valid until 17/01/2027.",
        "Delivery is subject to the agreed schedule."
      ],
      documentDesignValues: {
        company_name: "Sample Supplier",
        company_address: "Ring Road, Surat, Gujarat",
        company_gstin: "24ABCDE1234F1Z5",
        company_phone: "+91 98765 43210",
        company_email: "sales@example.test",
        customer_name: "Customer Ltd",
        customer_address: "Adajan, Surat",
        customer_phone: "+91 99999 88888",
        invoice_title: "QUOTATION",
        invoice_no: "QT-BROWSER-001",
        invoice_date: "02/01/2027",
        due_date: "17/01/2027",
        payment_terms: "Net 30 days",
        subtotal: money(subtotal),
        discount: money(0),
        taxable_value: money(subtotal),
        cgst: money(taxAmount / 2),
        sgst: money(taxAmount / 2),
        grand_total: money(grandTotal),
        amount_words: "Quotation value in words",
        terms: "Prices and delivery as agreed.",
        signature: "For Sample Supplier · Authorised Signatory"
      },
      profileHeaderTitle: "TAX INVOICE",
      orderNumber: "QT-BROWSER-001",
      createdAt: "02/01/2027",
      dueDate: "17/01/2027",
      paymentTerm: "30",
      orderSubTotal: subtotal,
      orderTotalCost: subtotal,
      orderDiscountAmount: 0,
      orderTax: 18,
      orderTaxAmount: taxAmount / 2,
      orderSgstTaxAmount: taxAmount / 2,
      orderIgstTax: 18,
      orderIgstTaxAmount: 0,
      orderFinalRevenue: grandTotal,
      orderFinalRevenueRoundOff: 0,
      orderFinalRevenueAfterRoundOff: grandTotal,
      orderFinalRevenueInWords: "Quotation value in words",
      // Deliberately non-zero: quotation rendering must never print invoice settlement values.
      orderPaidAmount: 1234,
      dueAmount: 5678,
      creditAppliedAmount: 90,
      customerCreditAppliedAmount: 80,
      ewayBillNo: "PRIVATE-EWAY-001",
      clientChallanNumber: "PRIVATE-CHALLAN-001"
    });
    return { html, pages, subtotal, grandTotal };
  }

  try {
    const browserPage = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    for (const [pageSize, orientation] of layouts) {
      const items = makeItems(8, { multilingual: true });
      const rendered = await renderQuotationPdf(pageSize, orientation, items);
      const html = rendered.html;

      assert.match(html, /QUOTATION/);
      assert.match(html, /Quotation total/i);
      assert.match(html, /public-quotation-print-toolbar/);
      assert.doesNotMatch(html, /Paid\s*<b>|Due\s*<b>|PRIVATE-EWAY-001|PRIVATE-CHALLAN-001/i,
        "customer quotation print must exclude invoice settlement and delivery-only values");
      assert.doesNotMatch(html, /E-Way Bill|Challan No\.|Balance due/i,
        "invoice-only field blocks must be removed from a quotation design");
      assert.equal((html.match(/data-block-id="invoice-(?:paid|due|eway|challan)-injection"/g) || []).length, 0,
        "the quotation allow-list must remove injected invoice-only blocks");

      await browserPage.setContent(html, { waitUntil: "load" });
      const renderedSheets = await browserPage.locator(".design-sheet").count();
      const renderedRows = await browserPage.locator(".design-items tbody tr").count();
      assert.equal(renderedSheets, rendered.pages.length,
        pageSize + " " + orientation + " must render every calculated design page");
      assert.equal(renderedRows, items.length,
        pageSize + " " + orientation + " must preserve every quotation item exactly once");

      const pdf = await browserPage.pdf({
        preferCSSPageSize: true,
        printBackground: true,
        margin: { top: 0, right: 0, bottom: 0, left: 0 }
      });
      const pdfPages = countPdfPages(pdf);
      assert.equal(pdfPages, rendered.pages.length,
        pageSize + " " + orientation + " PDF pages must match the quotation preview pages");
      const mediaBoxes = readAllMediaBoxes(pdf);
      assert.ok(mediaBoxes.length === 1 || mediaBoxes.length === pdfPages,
        pageSize + " " + orientation + " PDF must expose verifiable page dimensions");
      const expectedWidthMm = pageSize === "A4" ? (orientation === "landscape" ? 297 : 210) : (orientation === "landscape" ? 210 : 148);
      const expectedHeightMm = pageSize === "A4" ? (orientation === "landscape" ? 210 : 297) : (orientation === "landscape" ? 148 : 210);
      const expectedWidthPt = expectedWidthMm * 72 / 25.4;
      const expectedHeightPt = expectedHeightMm * 72 / 25.4;
      for (const box of mediaBoxes) {
        assert.ok(Math.abs(box.widthPt - expectedWidthPt) < 1.2,
          pageSize + " " + orientation + " quotation PDF must preserve its physical width");
        assert.ok(Math.abs(box.heightPt - expectedHeightPt) < 1.2,
          pageSize + " " + orientation + " quotation PDF must preserve its physical height");
      }
      assertPdfCropBoxesMatchMediaBoxes(pdf, pdfPages, "Custom quotation " + pageSize + " " + orientation);
      assertPdfPageTransformsAreIdentity(pdf, pdfPages, "Custom quotation " + pageSize + " " + orientation);
    }

    const longItems = makeItems(48, { longDescriptions: true, multilingual: true });
    const multipage = await renderQuotationPdf("A4", "portrait", longItems);
    assert.ok(multipage.pages.length > 1, "long custom quotations must use continuation pages");
    await browserPage.setContent(multipage.html, { waitUntil: "load" });
    const pageRows = await browserPage.locator(".design-sheet").evaluateAll(sheets => sheets.map(sheet => ({
      pageNumber: Number(sheet.getAttribute("data-page-number")),
      pageTotal: Number(sheet.getAttribute("data-page-total-pages")),
      itemCount: Number(sheet.getAttribute("data-page-item-count")),
      continuation: sheet.getAttribute("data-page-continuation") === "true"
    })));
    assert.equal(pageRows.length, multipage.pages.length);
    assert.deepEqual(pageRows.map(page => page.pageNumber), pageRows.map((_, index) => index + 1));
    assert.ok(pageRows.every(page => page.pageTotal === pageRows.length));
    assert.equal(pageRows.reduce((sum, page) => sum + page.itemCount, 0), longItems.length,
      "all quotation line items must be allocated once across continuation pages");
    assert.ok(pageRows.slice(1).every(page => page.continuation),
      "quotation continuation pages must be marked as continuations");

    const longPdf = await browserPage.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 }
    });
    assert.equal(countPdfPages(longPdf), multipage.pages.length,
      "custom quotation PDF pagination must match the visual builder's continuation pages");
  } finally {
    await browser.close();
  }
});
