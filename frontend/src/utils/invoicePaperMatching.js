const STANDARD_INVOICE_PAPER_SIZES=[
  {pageSize:"A4",widthMm:210,heightMm:297},
  {pageSize:"A5",widthMm:148,heightMm:210},
  {pageSize:"Letter",widthMm:215.9,heightMm:279.4}
];
const MAX_STANDARD_PAPER_SIZE_DEVIATION=0.02;

export function getInvoicePdfPageGeometry(viewport){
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
    pageSize:nearest&&nearest.maximumDeviation<=MAX_STANDARD_PAPER_SIZE_DEVIATION?nearest.pageSize:null
  };
}

export function getInvoiceImportedPaperSettings({
  isUntouchedStarter=false,
  currentPageSize="A4",
  currentOrientation="portrait",
  pageGeometry=null,
  scanPage=null
}={}){
  if(isUntouchedStarter!==true)return {};
  const measuredOrientation=["portrait","landscape"].includes(pageGeometry?.orientation)
    ?pageGeometry.orientation
    :Number.isFinite(Number(scanPage?.width))&&Number.isFinite(Number(scanPage?.height))&&
      Number(scanPage.width)>0&&Number(scanPage.height)>0
      ?(Number(scanPage.width)>Number(scanPage.height)?"landscape":"portrait")
      :null;
  if(!measuredOrientation)return {};
  const supportedPaperSizes=new Set(["A4","A5","Letter"]);
  const pageSize=supportedPaperSizes.has(pageGeometry?.pageSize)
    ?pageGeometry.pageSize
    :supportedPaperSizes.has(currentPageSize)?currentPageSize:"A4";
  const orientation=["portrait","landscape"].includes(measuredOrientation)
    ?measuredOrientation:currentOrientation;
  return {pageSize,orientation};
}

export function getInvoiceImportedPaperWarning(pageGeometry,currentPageSize="A4",currentOrientation="portrait"){
  const widthMm=Number(pageGeometry?.widthMm);
  const heightMm=Number(pageGeometry?.heightMm);
  if(!Number.isFinite(widthMm)||!Number.isFinite(heightMm)||widthMm<=0||heightMm<=0){
    return "";
  }
  const supportedPaperSizes=new Set(["A4","A5","Letter"]);
  const importedPageSize=supportedPaperSizes.has(pageGeometry?.pageSize)
    ?pageGeometry.pageSize
    :null;
  const importedOrientation=["portrait","landscape"].includes(pageGeometry?.orientation)
    ?pageGeometry.orientation
    :(widthMm>heightMm?"landscape":"portrait");
  const designPageSize=supportedPaperSizes.has(currentPageSize)?currentPageSize:"A4";
  const designOrientation=["portrait","landscape"].includes(currentOrientation)
    ?currentOrientation
    :"portrait";
  if(importedPageSize===designPageSize&&importedOrientation===designOrientation)return "";
  const sourceDescription=importedPageSize
    ?"The imported PDF page uses "+importedPageSize+" "+importedOrientation+" paper"
    :"The imported PDF page is custom-sized";
  return sourceDescription+" ("+widthMm.toFixed(2)+" × "+
    heightMm.toFixed(2)+" mm"+(importedPageSize?"":", "+importedOrientation)+
    "). The editable design remains on "+designPageSize+" "+
    designOrientation+" paper and the locked reference is scaled proportionally to fit. Check the physical print dimensions before printing.";
}

export function isInvoiceImportedPaperWarning(message){
  const value=String(message||"");
  return value.startsWith("The imported PDF page ")&&
    value.includes("The editable design remains on ");
}
