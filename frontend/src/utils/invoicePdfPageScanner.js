import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import {normalizeInvoicePdfPageNumber} from "./invoicePdfPageNumber.js";


const STANDARD_INVOICE_PAPER_SIZES=[
  {pageSize:"A4",widthMm:210,heightMm:297},
  {pageSize:"A5",widthMm:148,heightMm:210},
  {pageSize:"Letter",widthMm:215.9,heightMm:279.4}
];

function getInvoicePdfPageGeometry(viewport){
  const widthMm=Number(viewport?.width)*25.4/72;
  const heightMm=Number(viewport?.height)*25.4/72;
  if(!Number.isFinite(widthMm)||!Number.isFinite(heightMm)||widthMm<=0||heightMm<=0){
    return {widthMm:null,heightMm:null,orientation:null,pageSize:null};
  }
  const orientation=widthMm>heightMm?"landscape":"portrait";
  const candidates=STANDARD_INVOICE_PAPER_SIZES.map(size=>{
    const expectedWidth=orientation==="landscape"?size.heightMm:size.widthMm;
    const expectedHeight=orientation==="landscape"?size.widthMm:size.heightMm;
    const widthDeviation=Math.abs(widthMm-expectedWidth)/expectedWidth;
    const heightDeviation=Math.abs(heightMm-expectedHeight)/expectedHeight;
    return {
      pageSize:size.pageSize,
      score:widthDeviation+heightDeviation,
      maximumDeviation:Math.max(widthDeviation,heightDeviation)
    };
  }).sort((a,b)=>a.score-b.score);
  const nearest=candidates[0];
  return {
    widthMm:Number(widthMm.toFixed(2)),
    heightMm:Number(heightMm.toFixed(2)),
    orientation,
    pageSize:nearest&&nearest.maximumDeviation<=0.08?nearest.pageSize:null
  };
}

async function renderInvoicePdfPage(file,pageNumber=1){
  if(!file||typeof file.arrayBuffer!=="function"){
    throw new Error("Choose a PDF invoice design first.");
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
  const bytes=new Uint8Array(await file.arrayBuffer());
  const loadingTask=pdfjsLib.getDocument({
    data:bytes,
    useSystemFonts:true,
    isEvalSupported:false
  });
  const pdfDocument=await loadingTask.promise;
  let canvas=null;
  try{
    if(!pdfDocument.numPages)throw new Error("This PDF has no readable pages.");
    const safePageNumber=normalizeInvoicePdfPageNumber(pageNumber,pdfDocument.numPages);
    const page=await pdfDocument.getPage(safePageNumber);
    const baseViewport=page.getViewport({scale:1});
    const scale=Math.min(1,900/baseViewport.width,1250/baseViewport.height);
    const viewport=page.getViewport({scale});
    canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.ceil(viewport.width));
    canvas.height=Math.max(1,Math.ceil(viewport.height));
    const context=canvas.getContext("2d",{willReadFrequently:true});
    if(!context)throw new Error("This browser could not prepare the PDF page for layout scanning.");
    context.fillStyle="#fff";
    context.fillRect(0,0,canvas.width,canvas.height);
    await page.render({canvasContext:context,viewport}).promise;
    const pixels=context.getImageData(0,0,canvas.width,canvas.height);
    return {
      width:canvas.width,
      height:canvas.height,
      data:new Uint8ClampedArray(pixels.data),
      pageNumber:safePageNumber,
      pageCount:pdfDocument.numPages
    };
  }catch(error){
    if(error instanceof Error&&/no readable pages|could not prepare/.test(error.message))throw error;
    throw new Error("This PDF page could not be rendered for layout scanning. The locked reference and guided placement are still available.");
  }finally{
    if(canvas){canvas.width=0;canvas.height=0;}
    await pdfDocument.destroy();
  }
}


async function prepareInvoicePdfPage(file,pageNumber=1){
  if(!file||typeof file.arrayBuffer!=="function"){
    throw new Error("Choose a PDF invoice design first.");
  }
  if(typeof document==="undefined"||typeof File==="undefined"){
    throw new Error("This browser cannot prepare a print-ready PDF page.");
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc=pdfWorkerUrl;
  const bytes=new Uint8Array(await file.arrayBuffer());
  const loadingTask=pdfjsLib.getDocument({
    data:bytes,
    useSystemFonts:true,
    isEvalSupported:false
  });
  const pdfDocument=await loadingTask.promise;
  let canvas=null;
  try{
    if(!pdfDocument.numPages)throw new Error("This PDF has no readable pages.");
    const safePageNumber=normalizeInvoicePdfPageNumber(pageNumber,pdfDocument.numPages);
    const page=await pdfDocument.getPage(safePageNumber);
    const baseViewport=page.getViewport({scale:1});
    const pageGeometry=getInvoicePdfPageGeometry(baseViewport);

    // One PDF.js document/page supplies both the quick layout scan and the
    // high-resolution print companion. Keep the scan bounded for OCR/layout
    // work, then reuse the canvas for the print-sized render.
    const scanScale=Math.min(1,900/baseViewport.width,1250/baseViewport.height);
    const scanViewport=page.getViewport({scale:scanScale});
    canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.ceil(scanViewport.width));
    canvas.height=Math.max(1,Math.ceil(scanViewport.height));
    let context=canvas.getContext("2d",{willReadFrequently:true});
    if(!context)throw new Error("This browser could not prepare the PDF page for layout scanning.");
    context.fillStyle="#fff";
    context.fillRect(0,0,canvas.width,canvas.height);
    await page.render({canvasContext:context,viewport:scanViewport}).promise;
    const scanPixels=new Uint8ClampedArray(context.getImageData(0,0,canvas.width,canvas.height).data);
    const scan={
      width:canvas.width,
      height:canvas.height,
      data:scanPixels,
      pageNumber:safePageNumber,
      pageCount:pdfDocument.numPages
    };

    const longEdge=Math.max(baseViewport.width,baseViewport.height);
    const shortEdge=Math.min(baseViewport.width,baseViewport.height);
    const printScale=Math.min(300/72,3600/longEdge,2600/shortEdge);
    const printViewport=page.getViewport({scale:printScale});
    canvas.width=Math.max(1,Math.ceil(printViewport.width));
    canvas.height=Math.max(1,Math.ceil(printViewport.height));
    context=canvas.getContext("2d",{alpha:false});
    if(!context)throw new Error("This browser could not prepare the PDF page for printing.");
    context.fillStyle="#fff";
    context.fillRect(0,0,canvas.width,canvas.height);
    await page.render({canvasContext:context,viewport:printViewport}).promise;

    const encode=type=>new Promise(resolve=>{
      try{canvas.toBlob(resolve,type,0.96);}
      catch{resolve(null);}
    });
    let blob=await encode("image/webp");
    if(!blob||!blob.size||blob.type!=="image/webp")blob=await encode("image/png");
    if(!blob||!blob.size||!["image/webp","image/png"].includes(blob.type)){
      throw new Error("This browser could not create a print-ready image for the PDF page.");
    }
    if(blob.size>10*1024*1024){
      throw new Error("This PDF page creates an image that is too large to store safely. Choose a smaller page or a lower-resolution reference.");
    }
    const extension=blob.type==="image/webp"?"webp":"png";
    const printImage={
      file:new File([blob],"invoice-reference-page-"+safePageNumber+"."+extension,{type:blob.type}),
      pageNumber:safePageNumber,
      pageCount:pdfDocument.numPages,
      width:canvas.width,
      height:canvas.height,
      effectiveDpi:Number((printScale*72).toFixed(1)),
      pageGeometry
    };
    return {scan,printImage,rotationDegrees:Number(page.rotate)||0,pageGeometry};
  }catch(error){
    if(error instanceof Error&&/no readable pages|could not prepare|too large to store/.test(error.message))throw error;
    throw new Error("This PDF page could not be prepared for scanning and printing. The original reference remains unchanged.");
  }finally{
    if(canvas){canvas.width=0;canvas.height=0;}
    await pdfDocument.destroy();
  }
}

export {renderInvoicePdfPage,prepareInvoicePdfPage};
