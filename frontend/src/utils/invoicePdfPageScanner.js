import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import {normalizeInvoicePdfPageNumber} from "./invoicePdfPageNumber.js";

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

export {renderInvoicePdfPage};
