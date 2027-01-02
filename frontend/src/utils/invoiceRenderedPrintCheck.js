import {collectInvoicePrintStyles,analyzeInvoicePrintStyles,measureInvoicePrintSheetGeometry} from "./invoicePrintStyles.js";

const RECT_TOLERANCE_PX=2;
const PAGE_DIMENSION_TOLERANCE_RATIO=0.0025;
const PAGE_DIMENSION_TOLERANCE_MIN_PX=2;
const PAGE_DIMENSIONS_MM={
  A4:{width:210,height:297},
  A5:{width:148,height:210},
  Letter:{width:215.9,height:279.4}
};

function getPageDimensionTolerancePx(dimensionPx){
  const dimension=Math.max(0,Number(dimensionPx)||0);
  return Math.max(PAGE_DIMENSION_TOLERANCE_MIN_PX,dimension*PAGE_DIMENSION_TOLERANCE_RATIO);
}

function matchesPageDimension(actualPx,expectedPx){
  const actual=Number(actualPx);
  const expected=Number(expectedPx);
  return Number.isFinite(actual)&&Number.isFinite(expected)&&expected>0&&
    Math.abs(actual-expected)<=getPageDimensionTolerancePx(expected);
}

function getRect(element,pageRect){
  const rect=element?.getBoundingClientRect?.();
  if(!rect||!pageRect)return null;
  return {
    left:rect.left-pageRect.left,
    top:rect.top-pageRect.top,
    right:rect.right-pageRect.left,
    bottom:rect.bottom-pageRect.top,
    width:rect.width,
    height:rect.height
  };
}

function getRenderedElementRects(element,pageRect){
  const clientRects=element?.getClientRects?.();
  if(!clientRects||!pageRect)return null;
  return Array.from(clientRects).filter(rect=>
    Number(rect?.width)>0&&Number(rect?.height)>0&&
    Number.isFinite(Number(rect?.left))&&Number.isFinite(Number(rect?.top))
  ).map(rect=>({
    left:Number((rect.left-pageRect.left).toFixed(2)),
    top:Number((rect.top-pageRect.top).toFixed(2)),
    right:Number((rect.right-pageRect.left).toFixed(2)),
    bottom:Number((rect.bottom-pageRect.top).toFixed(2)),
    width:Number(Number(rect.width).toFixed(2)),
    height:Number(Number(rect.height).toFixed(2))
  }));
}

function getElementStyle(documentRef,element){
  try{
    return documentRef?.defaultView?.getComputedStyle?.(element)||null;
  }catch{
    return null;
  }
}

function isElementVisiblyRendered(documentRef,element,measuredRect=null){
  if(!element)return false;
  const viewportRect=element.getBoundingClientRect?.()||null;
  const rect=measuredRect||viewportRect;
  if(rect&&(!(Number(rect.width)>0)||!(Number(rect.height)>0)))return false;

  // display:none and zero opacity on any ancestor hide the full subtree.
  // Visibility is checked on the element itself because a descendant may
  // explicitly restore visibility inside a visibility:hidden parent.
  const ownStyle=getElementStyle(documentRef,element);
  const ownVisibility=String(ownStyle?.visibility||"").toLowerCase();
  if(["hidden","collapse"].includes(ownVisibility))return false;

  const hasViewportBounds=viewportRect&&
    ["left","top","right","bottom"].every(key=>Number.isFinite(Number(viewportRect[key])));
  const visibleBounds=hasViewportBounds?{
    left:Number(viewportRect.left),top:Number(viewportRect.top),
    right:Number(viewportRect.right),bottom:Number(viewportRect.bottom)
  }:null;
  let current=element;
  let depth=0;
  while(current&&depth<100){
    const style=current===element?ownStyle:getElementStyle(documentRef,current);
    const display=String(style?.display||"").toLowerCase();
    const contentVisibility=String(style?.contentVisibility||"").toLowerCase();
    const opacity=Number.parseFloat(style?.opacity);
    if(display==="none"||contentVisibility==="hidden"||
      Number.isFinite(opacity)&&opacity<=0)return false;

    // Check clipping ancestors only inside the invoice sheet. The editor's
    // outer scroll viewport must not hide content that is still printable.
    if(current!==element&&visibleBounds){
      const overflowX=String(style?.overflowX||style?.overflow||"visible").toLowerCase();
      const overflowY=String(style?.overflowY||style?.overflow||"visible").toLowerCase();
      const contain=String(style?.contain||"").toLowerCase().split(/\s+/u);
      const clipsPaint=contain.includes("paint")||contain.includes("strict")||contain.includes("content");
      const clipsX=clipsPaint||["hidden","clip","scroll","auto"].includes(overflowX);
      const clipsY=clipsPaint||["hidden","clip","scroll","auto"].includes(overflowY);
      if(clipsX||clipsY){
        const ancestorRect=current.getBoundingClientRect?.();
        if(ancestorRect){
          const clientLeft=Number(current.clientLeft)||0;
          const clientTop=Number(current.clientTop)||0;
          const clientWidth=Number(current.clientWidth);
          const clientHeight=Number(current.clientHeight);
          if(clipsX&&Number.isFinite(clientWidth)){
            const clipLeft=Number(ancestorRect.left)+clientLeft;
            const clipRight=clipLeft+Math.max(0,clientWidth);
            visibleBounds.left=Math.max(visibleBounds.left,clipLeft);
            visibleBounds.right=Math.min(visibleBounds.right,clipRight);
          }
          if(clipsY&&Number.isFinite(clientHeight)){
            const clipTop=Number(ancestorRect.top)+clientTop;
            const clipBottom=clipTop+Math.max(0,clientHeight);
            visibleBounds.top=Math.max(visibleBounds.top,clipTop);
            visibleBounds.bottom=Math.min(visibleBounds.bottom,clipBottom);
          }
          if(visibleBounds.right<=visibleBounds.left||visibleBounds.bottom<=visibleBounds.top)return false;
        }
      }
    }
    const isInvoiceSheet=Boolean(current.classList?.contains?.("design-sheet"));
    if(isInvoiceSheet)break;
    current=current.parentElement||null;
    depth+=1;
  }
  return true;
}

/**
 * Capture language-specific child font stacks because Gujarati and Devanagari
 * spans override the parent block's font-family and must be audited separately.
 */
export function measureRenderedInvoiceScriptFontRuns(documentRef,block){
  return Array.from(block?.querySelectorAll?.(".invoice-script-bn, .invoice-script-pa, .invoice-script-gu, .invoice-script-or, .invoice-script-ta, .invoice-script-te, .invoice-script-kn, .invoice-script-ml, .invoice-script-si, .invoice-script-hi, .invoice-script-latin")||[])
    .map(element=>{
      // Explicit Latin fallback spans are part of the actual font usage too.
      // Hidden fallback/alternate language spans are not printed and must not
      // make an unavailable font look like a dependency of the invoice.
      if(!isElementVisiblyRendered(documentRef,element))return null;
      const style=getElementStyle(documentRef,element);
      const classNames=String(element?.getAttribute?.("class")||"").split(/\\s+/u);
      const isLatinFallback=classNames.includes("invoice-script-latin");
      const language=isLatinFallback?"latin":String(element?.getAttribute?.("lang")||"").toLowerCase();
      const fontFamily=String(style?.fontFamily||"").trim();
      if(!fontFamily||!["latin","bn","pa","gu","hi","or","ta","te","kn","ml","si"].includes(language))return null;
      return {
        language,
        fontFamily,
        fontSizePx:Number.parseFloat(style?.fontSize)||0,
        textLength:String(element?.textContent||"").trim().length
      };
    })
    .filter(Boolean);
}

export function measureRenderedInvoiceBlockFontUsage(documentRef,block){
  const blockFontFamily=String(getElementStyle(documentRef,block)?.fontFamily||"").trim().toLowerCase();
  if(!blockFontFamily)return false;
  const childNodes=block?.childNodes;
  if(!childNodes||typeof childNodes.length!=="number"){
    return Boolean(String(block?.textContent||"").trim());
  }
  let usesBlockFont=false;
  const visit=node=>{
    if(!node||usesBlockFont)return;
    if(node.nodeType===3){
      if(!String(node.textContent||"").trim())return;
      const parent=node.parentElement||node.parentNode;
      if(!parent||!isElementStyledVisible(documentRef,parent))return;
      const runFontFamily=String(getElementStyle(documentRef,parent)?.fontFamily||"").trim().toLowerCase();
      if(runFontFamily===blockFontFamily)usesBlockFont=true;
      return;
    }
    if(node.nodeType===1&&node!==block&&!isElementInRenderableLayout(documentRef,node)){
      return;
    }
    const children=node.childNodes;
    if(children&&typeof children.length==="number"){
      for(let index=0;index<children.length&&!usesBlockFont;index+=1)visit(children[index]);
      return;
    }
    if(node.nodeType===1&&node!==block&&String(node.textContent||"").trim()&&
      isElementStyledVisible(documentRef,node)){
      const runFontFamily=String(getElementStyle(documentRef,node)?.fontFamily||"").trim().toLowerCase();
      if(runFontFamily===blockFontFamily)usesBlockFont=true;
    }
  };
  visit(block);
  return usesBlockFont;
}

function parsePageCounterLabel(value){
 const text=String(value||"").replace(/\s+/gu," ").trim();
 const match=text.match(/\bpage\s+(\d+)\s+of\s+(\d+)\b/iu);
 return {
  pageNumber:match?Number(match[1]):null,
  totalPages:match?Number(match[2]):null
 };
}

function readVisibleElementText(documentRef,element){
 if(!element)return "";
 let range=null;
 try{
  range=documentRef?.createRange?.();
  if(range?.selectNodeContents&&range?.getClientRects){
   const measured=collectVisibleRenderedText(documentRef,element,range);
   return String(measured?.visibleText||"");
  }
  const hiddenText=Array.from(element?.querySelectorAll?.("*")||[]).some(node=>
   String(node?.textContent||"").trim()&&!isElementStyledVisible(documentRef,node)
  );
  return !hiddenText&&isElementStyledVisible(documentRef,element)
   ?String(element?.textContent||""):"";
 }catch{
  return "";
 }finally{
  try{range?.detach?.();}catch(error){void error;}
 }
}

function measurePageIndicators(documentRef,sheet,sheetRect){
 const measured=typeof sheet?.querySelector==="function";
 const captionMeta=sheet?.querySelector?.(".design-item-caption-meta")||null;
 const pageBadge=sheet?.querySelector?.(".design-page-number")||null;
 const captionBounds=getRect(captionMeta,sheetRect);
 const badgeBounds=getRect(pageBadge,sheetRect);
 const captionVisible=Boolean(captionMeta&&captionBounds&&captionBounds.width>0&&captionBounds.height>0&&
  isElementVisiblyRendered(documentRef,captionMeta));
 const badgeVisible=Boolean(pageBadge&&badgeBounds&&badgeBounds.width>0&&badgeBounds.height>0&&
  isElementVisiblyRendered(documentRef,pageBadge));
 const labelElement=captionVisible?captionMeta:badgeVisible?pageBadge:captionMeta||pageBadge;
 const labelBounds=labelElement===captionMeta?captionBounds:labelElement===pageBadge?badgeBounds:null;
 const labelText=readVisibleElementText(documentRef,labelElement).replace(/\s+/gu," ").trim();
 const counter=parsePageCounterLabel(labelText);
 const labelVisible=labelElement===captionMeta?captionVisible:labelElement===pageBadge?badgeVisible:false;
 const continuationTitle=sheet?.querySelector?.(".design-item-caption-title")||null;
 const continuationBounds=getRect(continuationTitle,sheetRect);
 const continuationText=readVisibleElementText(documentRef,continuationTitle).replace(/\s+/gu," ").trim();
 const continuationVisible=Boolean(continuationTitle&&continuationBounds&&continuationBounds.width>0&&continuationBounds.height>0&&
  isElementVisiblyRendered(documentRef,continuationTitle));
 return {
  pageNumberLabel:{
   measured,
   source:labelElement===captionMeta&&captionMeta?"caption":labelElement===pageBadge&&pageBadge?"badge":null,
   exists:Boolean(labelElement),
   visible:labelVisible,
   bounds:labelBounds,
   text:labelText,
   pageNumber:counter.pageNumber,
   totalPages:counter.totalPages
  },
  continuationCaption:{
   measured,
   exists:Boolean(continuationTitle),
   visible:continuationVisible,
   text:continuationText,
   containsContinuation:/\bcontinued\b/iu.test(continuationText)
  }
 };
}

function readOptionalNumberAttribute(element,name){
  const raw=element?.getAttribute?.(name);
  if(raw===null||raw===undefined||String(raw).trim()==="")return null;
  const value=Number(raw);
  return Number.isFinite(value)?value:null;
}

function isVectorInvoiceImageSource(source,image){
  if(image?.getAttribute?.("data-invoice-vector-asset")==="true")return true;
  const value=String(source||"").trim();
  return /^data:image\/svg\+xml(?:[;,]|$)/iu.test(value)||
    /\.svg(?:$|[?#])/iu.test(value);
}

export function measureRenderedInvoiceImageAsset(image,documentRef){
  const complete=Boolean(image?.complete);
  const naturalWidth=Math.max(0,Number(image?.naturalWidth)||0);
  const naturalHeight=Math.max(0,Number(image?.naturalHeight)||0);
  const source=String(image?.currentSrc||image?.getAttribute?.("src")||"").trim();
  const style=getElementStyle(documentRef,image);
  const rect=image?.getBoundingClientRect?.();
  const hasMeasuredRect=Boolean(rect&&Number.isFinite(Number(rect.width))&&Number.isFinite(Number(rect.height)));
  const rendered=isElementVisiblyRendered(documentRef,image,hasMeasuredRect?rect:null);
  const renderedWidthPx=hasMeasuredRect?Number(rect.width):null;
  const renderedHeightPx=hasMeasuredRect?Number(rect.height):null;
  const objectFit=String(style?.objectFit||"fill").toLowerCase();
  const vectorAsset=isVectorInvoiceImageSource(source,image);
  let effectiveDpi=null;
  if(!vectorAsset&&naturalWidth>0&&naturalHeight>0&&renderedWidthPx>0&&renderedHeightPx>0){
    const containScale=Math.min(renderedWidthPx/naturalWidth,renderedHeightPx/naturalHeight);
    const coverScale=Math.max(renderedWidthPx/naturalWidth,renderedHeightPx/naturalHeight);
    let imageScale=null;
    if(objectFit==="contain")imageScale=containScale;
    else if(objectFit==="cover")imageScale=coverScale;
    else if(objectFit==="none")imageScale=1;
    else if(objectFit==="scale-down")imageScale=Math.min(1,containScale);
    else imageScale=Math.max(renderedWidthPx/naturalWidth,renderedHeightPx/naturalHeight);
    if(Number.isFinite(imageScale)&&imageScale>0){
      effectiveDpi=Number((96/imageScale).toFixed(1));
    }
  }
  const sourceMissing=!source;
  const broken=complete&&naturalWidth===0;
  const incomplete=!complete;
  return {
    sourceMissing,
    broken,
    incomplete,
    vectorAsset,
    required:image?.getAttribute?.("data-invoice-print-required")==="true"||
      image?.getAttribute?.("data-invoice-background-required")==="true",
    loaded:!sourceMissing&&!broken&&!incomplete&&naturalWidth>0&&naturalHeight>0,
    complete,
    rendered,
    naturalWidth,
    naturalHeight,
    renderedWidthPx,
    renderedHeightPx,
    objectFit,
    effectiveDpi,
    alt:image?.getAttribute?.("alt")||"",
    loading:String(image?.loading||"").toLowerCase(),
    source
  };
}

function inspectPdfBackgroundFrameDocument(frameDocument){
  const contentType=String(frameDocument?.contentType||"").trim().toLowerCase();
  const title=String(frameDocument?.title||"").replace(/\s+/gu," ").trim();
  const body=frameDocument?.body;
  const bodyText=String(body?.textContent||"").replace(/\s+/gu," ").trim();
  const bodyMarkup=String(body?.innerHTML||"").trim();
  let pdfViewerDetected=contentType==="application/pdf";
  try{
    pdfViewerDetected=pdfViewerDetected||Boolean(frameDocument?.querySelector?.(
      "#viewerContainer,#viewer,.pdfViewer,embed[type='application/pdf'],object[type='application/pdf']"
    ));
  }catch{
    // Keep the document unverified when its viewer surface cannot be inspected.
  }
  if(!pdfViewerDetected){
    pdfViewerDetected=/\b(?:id|class)\s*=\s*["'][^"']*(?:viewerContainer|pdfViewer|pdfjs-viewer)[^"']*["']/iu.test(bodyMarkup);
  }
  const diagnosticText=[title,bodyText].filter(Boolean).join(" ");
  const looksLikeError=/\b(?:404(?:\s+not\s+found)?|not found|access denied|forbidden|cannot (?:get|post)\b|does not exist|no such file|failed to load (?:the )?(?:pdf|document)|unable to (?:load|open) (?:the )?(?:pdf|document)|could not load (?:the )?(?:pdf|document)|invalid pdf|unsupported pdf|network error|internal server error|bad gateway|service unavailable)\b/iu.test(diagnosticText);
  const emptyDocument=!bodyText&&!bodyMarkup&&!pdfViewerDetected;
  const htmlDocument=/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/iu.test(contentType);
  const rejected=htmlDocument&&!pdfViewerDetected&&(looksLikeError||emptyDocument);
  return {
    contentType:contentType||null,
    title:title||null,
    pdfViewerDetected,
    looksLikeError,
    emptyDocument,
    rejected
  };
}

function measureBackgroundFrame(frame,documentRef){
  const source=String(frame?.getAttribute?.("src")||frame?.src||"").trim();
  const rect=frame?.getBoundingClientRect?.();
  const hasMeasuredRect=Boolean(rect&&Number.isFinite(Number(rect.width))&&Number.isFinite(Number(rect.height)));
  const rendered=isElementVisiblyRendered(documentRef,frame,hasMeasuredRect?rect:null);
  let documentAccessible=false;
  let readyState=null;
  let documentInspection={
    contentType:null,title:null,pdfViewerDetected:false,
    looksLikeError:false,emptyDocument:false,rejected:false
  };
  try{
    const frameDocument=frame?.contentDocument;
    documentAccessible=Boolean(frameDocument);
    readyState=String(frameDocument?.readyState||"").toLowerCase()||null;
    if(documentAccessible)documentInspection=inspectPdfBackgroundFrameDocument(frameDocument);
  }catch{
    documentAccessible=false;
  }
  const sourceMissing=!source||source==="about:blank";
  const incomplete=documentAccessible&&readyState!==null&&readyState!=="complete";
  const documentRejected=documentAccessible&&!incomplete&&documentInspection.rejected;
  return {
    source,
    required:frame?.getAttribute?.("data-invoice-background-required")==="true",
    sourceMissing,
    documentAccessible,
    readyState,
    documentContentType:documentInspection.contentType,
    documentTitle:documentInspection.title,
    pdfViewerDetected:documentInspection.pdfViewerDetected,
    documentLooksLikeError:documentInspection.looksLikeError,
    documentEmpty:documentInspection.emptyDocument,
    documentRejected,
    rendered,
    renderedWidthPx:hasMeasuredRect?Number(rect.width):null,
    renderedHeightPx:hasMeasuredRect?Number(rect.height):null,
    incomplete,
    unverified:Boolean(!sourceMissing&&(!documentAccessible||documentRejected))
  };
}
function getFontFamilyNames(value){
  const names=[];
  const matcher=/(?:^|,)\s*(?:"([^"]+)"|'([^']+)'|([^,]+))/gu;
  let match;
  while((match=matcher.exec(String(value||"")))!==null){
    const name=String(match[1]||match[2]||match[3]||"").trim().toLowerCase();
    if(name)names.push(name);
  }
  return names;
}

function getCellOverflowAxes(cells,cellMeasurements=[]){
  const axes=new Set();
  cells.forEach((cell,index)=>{
    const metrics=cellMeasurements[index]?.cellTextMetrics;
    if(metrics?.scrollGeometryReliable===false||metrics?.hasVisibleText===false)return;
    if(Number(cell.scrollWidth)>Number(cell.clientWidth)+RECT_TOLERANCE_PX)axes.add("width");
    if(Number(cell.scrollHeight)>Number(cell.clientHeight)+RECT_TOLERANCE_PX)axes.add("height");
  });
  return Array.from(axes);
}

/**
 * Count visual text lines from Range fragments. Inline runs with different
 * font sizes can have different top coordinates while sharing one baseline;
 * group those fragments by their vertical centres instead of counting every
 * distinct top as a separate line.
 */
export function countRenderedTextLinesFromRects(rectangles=[]){
  const fragments=(Array.isArray(rectangles)?rectangles:[])
    .map(rect=>{
      const top=Number(rect?.top);
      const height=Number(rect?.height);
      return {top,height,center:top+height/2};
    })
    .filter(rect=>Number.isFinite(rect.top)&&Number.isFinite(rect.height)&&rect.height>0)
    .sort((a,b)=>a.center-b.center);
  const lines=[];
  fragments.forEach(fragment=>{
    let closestIndex=-1;
    let closestDistance=Infinity;
    lines.forEach((line,index)=>{
      const minimumHeight=Math.min(line.minimumHeight,fragment.height);
      const tolerance=Math.max(2,Math.min(7,minimumHeight*0.8));
      const distance=Math.abs(line.center-fragment.center);
      if(distance<=tolerance&&distance<closestDistance){
        closestIndex=index;
        closestDistance=distance;
      }
    });
    if(closestIndex<0){
      lines.push({center:fragment.center,minimumHeight:fragment.height,count:1});
      return;
    }
    const line=lines[closestIndex];
    line.center=(line.center*line.count+fragment.center)/(line.count+1);
    line.minimumHeight=Math.min(line.minimumHeight,fragment.height);
    line.count+=1;
  });
  return lines.length;
}

export function measureRenderedInvoiceTableCellText(documentRef,cell,lineHeightPx=0){
  const textElement=cell?.querySelector?.(".design-blank-cell")||cell?.querySelector?.(".design-cell-text")||cell;
  let range=null;
  let visibleText=null;
  try{
    range=documentRef?.createRange?.();
    if(range?.selectNodeContents&&range?.getClientRects){
      visibleText=collectVisibleRenderedText(documentRef,textElement,range);
    }else{
      const descendants=Array.from(textElement?.querySelectorAll?.("*")||[]);
      const hasHiddenText=!isElementStyledVisible(documentRef,textElement)||
        descendants.some(node=>
          String(node?.textContent||"").trim()&&!isElementStyledVisible(documentRef,node)
        );
      if(hasHiddenText)visibleText={visibleText:"",fragments:[],excludedText:true};
    }
  }catch{
    visibleText=null;
  }finally{
    try{range?.detach?.();}catch(error){void error;}
  }
  const sourceText=visibleText
    ?String(visibleText.visibleText||"")
    :String(textElement?.textContent||"");
  const text=sourceText.replace(/\s+/gu," ").trim();
  const scrollGeometryReliable=visibleText?.excludedText!==true;
  const cellRect=cell?.getBoundingClientRect?.();
  const textRect=textElement?.getBoundingClientRect?.();
  const style=getElementStyle(documentRef,cell);
  const textStyle=getElementStyle(documentRef,textElement);
  const paddingLeft=Math.max(0,Number.parseFloat(style?.paddingLeft)||0);
  const paddingRight=Math.max(0,Number.parseFloat(style?.paddingRight)||0);
  const paddingTop=Math.max(0,Number.parseFloat(style?.paddingTop)||0);
  const paddingBottom=Math.max(0,Number.parseFloat(style?.paddingBottom)||0);
  const clientLeft=Math.max(0,Number(cell?.clientLeft)||0);
  const clientTop=Math.max(0,Number(cell?.clientTop)||0);
  const clientWidth=Math.max(0,Number(cell?.clientWidth)||Number(cellRect?.width)||0);
  const clientHeight=Math.max(0,Number(cell?.clientHeight)||Number(cellRect?.height)||0);
  const contentRect=cellRect?{
    left:Number(cellRect.left)+clientLeft+paddingLeft,
    top:Number(cellRect.top)+clientTop+paddingTop,
    right:Number(cellRect.left)+clientLeft+Math.max(0,clientWidth-paddingRight),
    bottom:Number(cellRect.top)+clientTop+Math.max(0,clientHeight-paddingBottom)
  }:null;
  if(!text){
    if(!visibleText?.excludedText)return null;
    const contentWidthPx=contentRect
      ?Math.max(0,Number(contentRect.right)-Number(contentRect.left))
      :Math.max(0,clientWidth-paddingLeft-paddingRight);
    return {
      text:"",
      textLength:0,
      hasVisibleText:false,
      fontSizePx:Number.parseFloat(textStyle?.fontSize)||0,
      fontFamily:String(textStyle?.fontFamily||""),
      actualLines:null,
      lineCountSource:null,
      overflowAxes:[],
      rangeOverflowAxes:[],
      widthOverflowRatio:1,
      contentWidthPx:Number(contentWidthPx.toFixed(2)),
      renderedTextBounds:null,
      scrollGeometryReliable:false
    };
  }

  const rangeRects=Array.isArray(visibleText?.fragments)?visibleText.fragments:[];
  const geometry=rangeRects.length
    ?measureRenderedTextBoundsFromRects(rangeRects,contentRect,RECT_TOLERANCE_PX)
    :null;
  const textGeometry=rangeRects.length
    ?measureRenderedTextBoundsFromRects(rangeRects,textRect,RECT_TOLERANCE_PX)
    :null;
  let actualLines=null;
  let lineCountSource=null;
  if(rangeRects.length){
    actualLines=countRenderedTextLinesFromRects(rangeRects);
    if(actualLines>0)lineCountSource="range";
  }
  if(!(Number(actualLines)>0)&&scrollGeometryReliable){
    const height=Number(textRect?.height)||0;
    const suppliedLineHeight=Math.max(0,Number(lineHeightPx)||0);
    const computedLineHeight=Number.parseFloat(textStyle?.lineHeight);
    const fontSize=Number.parseFloat(textStyle?.fontSize)||0;
    const fallbackLineHeight=suppliedLineHeight>0
      ?suppliedLineHeight
      :Number.isFinite(computedLineHeight)&&computedLineHeight>0
        ?computedLineHeight
        :fontSize>0?fontSize*1.2:0;
    if(height>0&&fallbackLineHeight>0){
      actualLines=Math.max(1,Math.round(height/fallbackLineHeight));
      lineCountSource="height";
    }
  }
  const overflowAxes=new Set(geometry?.overflowAxes||[]);
  const cellScrollWidth=scrollGeometryReliable?Math.max(0,Number(cell?.scrollWidth)||0):0;
  const cellScrollHeight=scrollGeometryReliable?Math.max(0,Number(cell?.scrollHeight)||0):0;
  const textScrollWidth=scrollGeometryReliable?Math.max(0,Number(textElement?.scrollWidth)||0):0;
  const textScrollHeight=scrollGeometryReliable?Math.max(0,Number(textElement?.scrollHeight)||0):0;
  if((clientWidth>0&&cellScrollWidth>clientWidth+RECT_TOLERANCE_PX)||
    (Number(textElement?.clientWidth)>0&&textScrollWidth>Number(textElement.clientWidth)+RECT_TOLERANCE_PX)){
    overflowAxes.add("width");
  }
  if((clientHeight>0&&cellScrollHeight>clientHeight+RECT_TOLERANCE_PX)||
    (Number(textElement?.clientHeight)>0&&textScrollHeight>Number(textElement.clientHeight)+RECT_TOLERANCE_PX)){
    overflowAxes.add("height");
  }
  const contentWidthPx=contentRect
    ?Math.max(0,Number(contentRect.right)-Number(contentRect.left))
    :Math.max(0,clientWidth-paddingLeft-paddingRight);
  const textClientWidthPx=Math.max(0,Number(textElement?.clientWidth)||0);
  const cellScrollContentWidthPx=scrollGeometryReliable&&clientWidth>0&&
    cellScrollWidth>clientWidth+RECT_TOLERANCE_PX
      ?Math.max(0,cellScrollWidth-paddingLeft-paddingRight)
      :0;
  const widthOverflowRatios=[1];
  if(geometry?.overflowAxes?.includes("width")&&contentWidthPx>0){
    widthOverflowRatios.push(
      getRenderedTextContentExtent(geometry.bounds,contentRect,"width")/contentWidthPx
    );
  }
  const textRectWidthPx=Math.max(0,Number(textRect?.width)||0);
  if(textGeometry?.overflowAxes?.includes("width")&&textRectWidthPx>0){
    widthOverflowRatios.push(
      getRenderedTextContentExtent(textGeometry.bounds,textRect,"width")/textRectWidthPx
    );
  }
  if(scrollGeometryReliable&&textClientWidthPx>0&&textScrollWidth>textClientWidthPx+RECT_TOLERANCE_PX){
    widthOverflowRatios.push(textScrollWidth/textClientWidthPx);
  }
  if(cellScrollContentWidthPx>0&&contentWidthPx>0){
    widthOverflowRatios.push(cellScrollContentWidthPx/contentWidthPx);
  }
  const hasWidthOverflow=overflowAxes.has("width")||textGeometry?.overflowAxes?.includes("width");
  const widthOverflowRatio=hasWidthOverflow
    ?Number(Math.max(1,...widthOverflowRatios.filter(Number.isFinite)).toFixed(3))
    :1;
  const rangeOverflowAxes=Array.from(new Set([
    ...(geometry?.overflowAxes||[]),
    ...(textGeometry?.overflowAxes||[])
  ]));
  return {
    text,
    textLength:text.length,
    hasVisibleText:true,
    fontSizePx:Number.parseFloat(textStyle?.fontSize)||0,
    fontFamily:String(textStyle?.fontFamily||""),
    actualLines,
    lineCountSource,
    overflowAxes:Array.from(overflowAxes),
    rangeOverflowAxes,
    widthOverflowRatio,
    contentWidthPx:Number(contentWidthPx.toFixed(2)),
    renderedTextBounds:textGeometry?.bounds||geometry?.bounds||null,
    scrollGeometryReliable
  };
}

export function measureRenderedTextBoundsFromRects(rectangles=[],containerRect=null,tolerancePx=1.25) {
  const fragments=(Array.isArray(rectangles)?rectangles:[])
    .map(rect=>{
      const left=Number(rect?.left),top=Number(rect?.top);
      const right=Number.isFinite(Number(rect?.right))?Number(rect.right):left+Number(rect?.width);
      const bottom=Number.isFinite(Number(rect?.bottom))?Number(rect.bottom):top+Number(rect?.height);
      return {left,top,right,bottom};
    })
    .filter(rect=>[rect.left,rect.top,rect.right,rect.bottom].every(Number.isFinite)&&
      rect.right>rect.left&&rect.bottom>rect.top);
  if(!fragments.length)return null;
  const bounds={
    left:Math.min(...fragments.map(rect=>rect.left)),
    top:Math.min(...fragments.map(rect=>rect.top)),
    right:Math.max(...fragments.map(rect=>rect.right)),
    bottom:Math.max(...fragments.map(rect=>rect.bottom))
  };
  bounds.width=bounds.right-bounds.left;
  bounds.height=bounds.bottom-bounds.top;
  const container={
    left:Number(containerRect?.left),top:Number(containerRect?.top),
    right:Number(containerRect?.right),bottom:Number(containerRect?.bottom)
  };
  const hasContainer=Object.values(container).every(Number.isFinite);
  const tolerance=Math.max(0,Number(tolerancePx)||0);
  const overflowAxes=[];
  if(hasContainer&&(bounds.left<container.left-tolerance||bounds.right>container.right+tolerance)){
    overflowAxes.push("width");
  }
  if(hasContainer&&(bounds.top<container.top-tolerance||bounds.bottom>container.bottom+tolerance)){
    overflowAxes.push("height");
  }
  return {
    bounds:Object.fromEntries(Object.entries(bounds).map(([key,value])=>[key,Number(value.toFixed(2))])),
    overflowAxes
  };
}


function isElementInRenderableLayout(documentRef,element){
  let current=element;
  let depth=0;
  while(current&&depth<100){
    const style=getElementStyle(documentRef,current);
    const display=String(style?.display||"").toLowerCase();
    const contentVisibility=String(style?.contentVisibility||"").toLowerCase();
    const opacity=Number.parseFloat(style?.opacity);
    if(display==="none"||contentVisibility==="hidden"||
      Number.isFinite(opacity)&&opacity<=0)return false;
    if(current.classList?.contains?.("design-sheet"))break;
    current=current.parentElement||null;
    depth+=1;
  }
  return true;
}

function isElementInLayoutFlow(documentRef,element){
  let current=element;
  let depth=0;
  while(current&&depth<100){
    const style=getElementStyle(documentRef,current);
    const display=String(style?.display||"").toLowerCase();
    const contentVisibility=String(style?.contentVisibility||"").toLowerCase();
    if(display==="none"||contentVisibility==="hidden")return false;
    if(current.classList?.contains?.("design-sheet"))break;
    current=current.parentElement||null;
    depth+=1;
  }
  return true;
}

function collectVisibleRenderedText(documentRef,element,range){
  const childNodes=element?.childNodes;
  const canTraverse=Boolean(childNodes&&typeof childNodes.length==="number");
  if(!canTraverse){
    const descendants=Array.from(element?.querySelectorAll?.("*")||[]);
    const hasHiddenText=descendants.some(node=>
      String(node?.textContent||"").trim()&&!isElementStyledVisible(documentRef,node)
    );
    if(hasHiddenText||!isElementStyledVisible(documentRef,element)){
      return {
        fragments:[],
        visibleText:"",
        excludedText:true,
        alignmentElements:[]
      };
    }
    range.selectNodeContents(element);
    return {
      fragments:Array.from(range.getClientRects()||[]),
      visibleText:String(element?.textContent||""),
      excludedText:false,
      alignmentElements:[element,...descendants].filter(node=>
        String(node?.textContent||"").trim()&&isElementStyledVisible(documentRef,node)
      )
    };
  }

  const fragments=[];
  const alignmentElements=new Set();
  let visibleText="";
  let excludedText=false;
  const addAlignmentAncestors=parent=>{
    let current=parent;
    let depth=0;
    while(current&&depth<100){
      alignmentElements.add(current);
      if(current===element)break;
      current=current.parentElement||null;
      depth+=1;
    }
  };
  const visit=node=>{
    if(!node)return;
    if(node.nodeType===3){
      const text=String(node.textContent||"");
      const parent=node.parentElement||node.parentNode;
      if(!text.trim()){
        if(parent&&isElementStyledVisible(documentRef,parent))visibleText+=text;
        return;
      }
      if(!parent||!isElementStyledVisible(documentRef,parent)){
        excludedText=true;
        return;
      }
      range.selectNodeContents(node);
      fragments.push(...Array.from(range.getClientRects()||[]));
      visibleText+=text;
      addAlignmentAncestors(parent);
      return;
    }
    if(node.nodeType===1&&node!==element&&!isElementInRenderableLayout(documentRef,node)){
      if(String(node.textContent||"").trim())excludedText=true;
      return;
    }
    const children=node.childNodes;
    if(children&&typeof children.length==="number"){
      for(let index=0;index<children.length;index+=1)visit(children[index]);
      return;
    }
    if(node.nodeType===1&&node!==element){
      const text=String(node.textContent||"");
      if(!text.trim())return;
      if(!isElementStyledVisible(documentRef,node)){
        excludedText=true;
        return;
      }
      range.selectNodeContents(node);
      fragments.push(...Array.from(range.getClientRects()||[]));
      visibleText+=text;
      addAlignmentAncestors(node);
    }
  };
  for(let index=0;index<childNodes.length;index+=1)visit(childNodes[index]);
  return {
    fragments,
    visibleText,
    excludedText,
    alignmentElements:Array.from(alignmentElements)
  };
}

function getRenderedTextContentExtent(bounds,containerRect,axis){
  const startKey=axis==="width"?"left":"top";
  const endKey=axis==="width"?"right":"bottom";
  const boundsStart=Number(bounds?.[startKey]);
  const boundsEnd=Number(bounds?.[endKey]);
  const containerStart=Number(containerRect?.[startKey]);
  const containerEnd=Number(containerRect?.[endKey]);
  if(![boundsStart,boundsEnd,containerStart,containerEnd].every(Number.isFinite))return 0;
  return Math.max(
    0,
    boundsEnd-boundsStart,
    boundsEnd-containerStart,
    containerEnd-boundsStart
  );
}

export function measureRenderedTextContent(documentRef,element) {
  if(!String(element?.textContent||"").trim())return null;
  let range=null;
  try{
    range=documentRef?.createRange?.();
    if(!range?.selectNodeContents||!range?.getClientRects){
      const hasHiddenText=Array.from(element?.querySelectorAll?.("*")||[]).some(node=>
        String(node?.textContent||"").trim()&&!isElementStyledVisible(documentRef,node)
      );
      if(!hasHiddenText)return null;
      const rect=element.getBoundingClientRect?.();
      if(!rect)return null;
      const clientWidth=Number(element.clientWidth)||Math.max(0,Number(rect.width)||0);
      const clientHeight=Number(element.clientHeight)||Math.max(0,Number(rect.height)||0);
      return {
        measured:true,
        textLength:0,
        actualLines:0,
        containerWidthPx:clientWidth,
        containerHeightPx:clientHeight,
        contentWidthPx:clientWidth,
        contentHeightPx:clientHeight,
        bounds:null,
        overflowAxes:[],
        overflowEdges:[],
        leftAligned:false,
        scrollGeometryReliable:false
      };
    }

    const visibleText=collectVisibleRenderedText(documentRef,element,range);
    const rect=element.getBoundingClientRect?.();
    if(!rect)return null;
    const clientLeft=Number(element.clientLeft)||0;
    const clientTop=Number(element.clientTop)||0;
    const clientWidth=Number(element.clientWidth)||Math.max(0,Number(rect.width)||0);
    const clientHeight=Number(element.clientHeight)||Math.max(0,Number(rect.height)||0);
    const contentRect={
      left:Number(rect.left)+clientLeft,
      top:Number(rect.top)+clientTop,
      right:Number(rect.left)+clientLeft+clientWidth,
      bottom:Number(rect.top)+clientTop+clientHeight
    };
    const fragments=visibleText.fragments;
    const geometry=fragments.length
      ?measureRenderedTextBoundsFromRects(fragments,contentRect)
      :null;
    if(!geometry){
      if(!visibleText.excludedText)return null;
      return {
        measured:true,
        textLength:String(visibleText.visibleText||"").trim().length,
        actualLines:0,
        containerWidthPx:clientWidth,
        containerHeightPx:clientHeight,
        contentWidthPx:clientWidth,
        contentHeightPx:clientHeight,
        bounds:null,
        overflowAxes:[],
        overflowEdges:[],
        leftAligned:false,
        scrollGeometryReliable:false
      };
    }
    const scrollGeometryReliable=!visibleText.excludedText;
    const scrollWidth=scrollGeometryReliable?Math.max(0,Number(element.scrollWidth)||0):0;
    const scrollHeight=scrollGeometryReliable?Math.max(0,Number(element.scrollHeight)||0):0;
    const contentWidthPx=Math.max(
      clientWidth,scrollWidth,getRenderedTextContentExtent(geometry.bounds,contentRect,"width")
    );
    const contentHeightPx=Math.max(
      clientHeight,scrollHeight,getRenderedTextContentExtent(geometry.bounds,contentRect,"height")
    );
    const overflowAxes=new Set(geometry.overflowAxes);
    if(scrollWidth>clientWidth+RECT_TOLERANCE_PX)overflowAxes.add("width");
    if(scrollHeight>clientHeight+RECT_TOLERANCE_PX)overflowAxes.add("height");
    const overflowEdges=[];
    if(geometry.bounds.left<contentRect.left-RECT_TOLERANCE_PX)overflowEdges.push("left");
    if(geometry.bounds.right>contentRect.right+RECT_TOLERANCE_PX)overflowEdges.push("right");
    if(geometry.bounds.top<contentRect.top-RECT_TOLERANCE_PX)overflowEdges.push("top");
    if(geometry.bounds.bottom>contentRect.bottom+RECT_TOLERANCE_PX)overflowEdges.push("bottom");
    const textNodes=visibleText.alignmentElements;
    const leftAligned=textNodes.length>0&&textNodes.every(node=>{
      const style=getElementStyle(documentRef,node);
      const align=String(style?.textAlign||"").toLowerCase();
      const direction=String(style?.direction||"").toLowerCase();
      return align==="left"||(align==="start"&&direction!=="rtl");
    });
    return {
      measured:true,
      textLength:String(visibleText.visibleText||"").trim().length,
      actualLines:countRenderedTextLinesFromRects(fragments),
      containerWidthPx:clientWidth,
      containerHeightPx:clientHeight,
      contentWidthPx,
      contentHeightPx,
      bounds:geometry.bounds,
      overflowAxes:Array.from(overflowAxes),
      overflowEdges,
      leftAligned,
      scrollGeometryReliable
    };
  }catch{
    return null;
  }finally{
    try{range?.detach?.();}catch(error){void error;}
  }
}


function isElementStyledVisible(documentRef,element){
  if(!element)return false;
  const ownStyle=getElementStyle(documentRef,element);
  const ownVisibility=String(ownStyle?.visibility||"").toLowerCase();
  // Hidden descendants can retain layout dimensions but are not printed.
  if(["hidden","collapse"].includes(ownVisibility))return false;
  let current=element;
  let depth=0;
  while(current&&depth<100){
    const style=current===element?ownStyle:getElementStyle(documentRef,current);
    const display=String(style?.display||"").toLowerCase();
    const contentVisibility=String(style?.contentVisibility||"").toLowerCase();
    const opacity=Number.parseFloat(style?.opacity);
    if(display==="none"||contentVisibility==="hidden"||
      Number.isFinite(opacity)&&opacity<=0)return false;
    if(current.classList?.contains?.("design-sheet"))break;
    current=current.parentElement||null;
    depth+=1;
  }
  return true;
}

function measureClippedTextElements(documentRef,block){
  return Array.from(block?.querySelectorAll?.("*")||[]).flatMap((element,elementIndex)=>{
    if(!String(element?.textContent||"").trim())return [];
    const style=getElementStyle(documentRef,element);
    if(!style)return [];
    const rect=element.getBoundingClientRect?.();
    if(rect&&(!(Number(rect.width)>0)||!(Number(rect.height)>0)))return [];
    if(!isElementStyledVisible(documentRef,element))return [];

    const overflowX=String(style.overflowX||style.overflow||"").toLowerCase();
    const overflowY=String(style.overflowY||style.overflow||"").toLowerCase();
    const textOverflow=String(style.textOverflow||"").toLowerCase();
    const lineClamp=Number.parseInt(
      style.webkitLineClamp||style.WebkitLineClamp||style.lineClamp||"0",10
    )||0;
    const hidesWidth=textOverflow==="ellipsis"||["hidden","clip","scroll","auto"].includes(overflowX);
    const hidesHeight=lineClamp>0||["hidden","clip","scroll","auto"].includes(overflowY);
    const hiddenTextDescendants=Array.from(element?.querySelectorAll?.("*")||[]).filter(node=>
      String(node?.textContent||"").trim()&&!isElementStyledVisible(documentRef,node)
    );
    const hasHiddenText=hiddenTextDescendants.length>0;
    const scrollWidth=Math.max(0,Number(element.scrollWidth)||0);
    const clientWidth=Math.max(0,Number(element.clientWidth)||0);
    const scrollHeight=Math.max(0,Number(element.scrollHeight)||0);
    const clientHeight=Math.max(0,Number(element.clientHeight)||0);
    const axes=[];
    let textLength=String(element.textContent||"").trim().length;
    if(hasHiddenText){
      // A parent's scroll dimensions include visibility:hidden and transparent
      // fallback runs. Measure only the text that is actually painted instead.
      let range=null;
      try{
        range=documentRef?.createRange?.();
        if(!range?.selectNodeContents||!range?.getClientRects||!rect)return [];
        const visibleText=collectVisibleRenderedText(documentRef,element,range);
        textLength=String(visibleText?.visibleText||"").trim().length;
        const clientLeft=Number(element.clientLeft)||0;
        const clientTop=Number(element.clientTop)||0;
        const measuredClientWidth=clientWidth||Math.max(0,Number(rect.width)||0);
        const measuredClientHeight=clientHeight||Math.max(0,Number(rect.height)||0);
        const contentRect={
          left:Number(rect.left)+clientLeft,
          top:Number(rect.top)+clientTop,
          right:Number(rect.left)+clientLeft+measuredClientWidth,
          bottom:Number(rect.top)+clientTop+measuredClientHeight
        };
        const geometry=measureRenderedTextBoundsFromRects(
          Array.isArray(visibleText?.fragments)?visibleText.fragments:[],
          contentRect,
          RECT_TOLERANCE_PX
        );
        const rangeAxes=geometry?.overflowAxes||[];
        if(hidesWidth&&rangeAxes.includes("width"))axes.push("width");
        if(hidesHeight&&rangeAxes.includes("height"))axes.push("height");
      }catch{
        return [];
      }finally{
        try{range?.detach?.();}catch(error){void error;}
      }
    }else{
      if(hidesWidth&&scrollWidth>clientWidth+RECT_TOLERANCE_PX)axes.push("width");
      if(hidesHeight&&scrollHeight>clientHeight+RECT_TOLERANCE_PX)axes.push("height");
    }
    if(!axes.length)return [];

    return [{
      elementIndex,
      tagName:String(element.tagName||"").toLowerCase(),
      className:String(element.getAttribute?.("class")||"").trim(),
      axes,
      textLength,
      scrollWidth:hasHiddenText?null:scrollWidth,
      clientWidth,
      scrollHeight:hasHiddenText?null:scrollHeight,
      clientHeight,
    }];
  });
}


export function measureRenderedInvoiceDocument(documentRef){
  if(!documentRef?.querySelectorAll)return {pages:[]};
  const sheets=Array.from(documentRef.querySelectorAll(".design-sheet"));
  let fontFaces=[];
  try{
    fontFaces=Array.from(documentRef.fonts||[]).map(face=>({
      family:String(face?.family||"").replace(/^["']|["']$/g,"").trim(),
      status:String(face?.status||"").toLowerCase(),
      weight:String(face?.weight||""),
      style:String(face?.style||"")
    }));
  }catch{
    fontFaces=[];
  }
  const printStyles=collectInvoicePrintStyles(documentRef);
  return {
    fontSetStatus:String(documentRef.fonts?.status||"").toLowerCase()||null,
    fontFaces,
    printStyles,
    printSheetGeometry:measureInvoicePrintSheetGeometry(printStyles),
    pages:sheets.map((sheet,pageIndex)=>{
      const sheetRect=sheet.getBoundingClientRect();
      const contentArea=sheet.querySelector?.(".design-content-area");
      const contentAreaRect=contentArea?.getBoundingClientRect?.();
      const backgroundImages=Array.from(sheet.querySelectorAll?.(".design-background")||[])
        .map(image=>measureRenderedInvoiceImageAsset(image,documentRef));
      const backgroundFrames=Array.from(sheet.querySelectorAll?.(".design-background-frame")||[])
        .map(frame=>measureBackgroundFrame(frame,documentRef));
      const blocks=Array.from(sheet.querySelectorAll(".design-block")).map((block,blockIndex)=>{
        const bounds=getRect(block,sheetRect);
        const blockStyle=getElementStyle(documentRef,block);
        const blockVisible=Boolean(bounds&&isElementVisiblyRendered(documentRef,block,bounds));
        const type=block.getAttribute("data-block-type")||"";
        const scriptFontRuns=measureRenderedInvoiceScriptFontRuns(documentRef,block);
        const textMetrics=["field","text","totals"].includes(type)
          ?measureRenderedTextContent(documentRef,block)
          :null;
        const table=block.querySelector(".design-items");
        const renderedTable=table?.querySelector?.("table");
        const tableBounds=getRect(renderedTable,sheetRect);
        const blankTable=block.querySelector(".design-blank-table");
        const blankTableElement=blankTable?.querySelector?.("table");
        const blankTableHeaderCells=blankTableElement
          ?Array.from(blankTableElement.querySelectorAll?.("thead th")||[]).map((cell,columnIndex)=>({
            columnIndex,
            ...measureRenderedInvoiceTableCellText(documentRef,cell)
          })):[]; 
        const blankTableHeaderLabels=blankTableHeaderCells.map(cell=>
          String(cell?.text||"").replace(/\s+/gu," ").trim()
        );
        const measuredBlankTableRows=blankTableElement
          ?Array.from(blankTableElement.querySelectorAll?.("tbody tr")||[]).map(row=>{
            const cells=Array.from(row.querySelectorAll?.("th,td")||[]).map((cell,columnIndex)=>({
              columnIndex,
              columnLabel:blankTableHeaderLabels[columnIndex]||"",
              ...measureRenderedInvoiceTableCellText(documentRef,cell)
            }));
            return {
              visible:isElementVisiblyRendered(documentRef,row)||
                Array.from(row.querySelectorAll?.("th,td")||[]).some(cell=>
                  isElementVisiblyRendered(documentRef,cell)
                ),
              cells
            };
          }):[];
        const blankTableRows=measuredBlankTableRows
          .filter(row=>row.visible)
          .map((row,rowIndex)=>({
            rowNumber:rowIndex+1,
            cells:row.cells
          }));
        const blankTableMetrics=blankTable?{
          wrapper:{
            scrollWidth:Number(blankTable.scrollWidth)||0,
            clientWidth:Number(blankTable.clientWidth)||0,
            scrollHeight:Number(blankTable.scrollHeight)||0,
            clientHeight:Number(blankTable.clientHeight)||0
          },
          table:blankTableElement?{
            scrollWidth:Number(blankTableElement.scrollWidth)||0,
            clientWidth:Number(blankTableElement.clientWidth)||0,
            scrollHeight:Number(blankTableElement.scrollHeight)||0,
            clientHeight:Number(blankTableElement.clientHeight)||0
          }:null,
          headerCells:blankTableHeaderCells,
          rows:blankTableRows,
          scrollGeometryReliable:[
            ...blankTableHeaderCells,
            ...measuredBlankTableRows.flatMap(row=>row.cells||[])
          ].every(cell=>cell?.scrollGeometryReliable!==false)
        }:null;
        const header=table?.querySelector?.("thead");
        const headerStyle=header?getElementStyle(documentRef,header):null;
        const headerCells=header?Array.from(header.querySelectorAll?.("th")||[]).map((cell,index)=>{
          const style=getElementStyle(documentRef,cell);
          const textElement=cell.querySelector?.(".design-cell-text")||cell;
          const textStyle=getElementStyle(documentRef,textElement)||style;
          const textRect=textElement?.getBoundingClientRect?.();
          const fontSizePx=Number.parseFloat(textStyle?.fontSize)||0;
          const parsedLineHeight=Number.parseFloat(textStyle?.lineHeight);
          const lineHeightPx=Number.isFinite(parsedLineHeight)&&parsedLineHeight>0
            ?parsedLineHeight:fontSizePx>0?fontSizePx*1.2:0;
          const cellTextMetrics=measureRenderedInvoiceTableCellText(documentRef,cell,lineHeightPx);
          const text=cellTextMetrics?.text||"";
          return {
            columnIndex:index,
            columnKey:String(cell.getAttribute?.("data-column-key")||""),
            columnLabel:String(cell.getAttribute?.("data-column-label")||text),
            label:text,
            cellTextMetrics,
            estimatedLines:1,
            fontSizePx,
            fontFamily:String(textStyle?.fontFamily||""),
            fontUsageVisible:Boolean(cellTextMetrics?.hasVisibleText)&&isElementVisiblyRendered(documentRef,textElement),
            fontWeight:String(textStyle?.fontWeight||""),
            textAlign:String(style?.textAlign||"").toLowerCase(),
            verticalAlign:String(style?.verticalAlign||"").toLowerCase(),
            paddingTopPx:Number.parseFloat(style?.paddingTop)||0,
            paddingRightPx:Number.parseFloat(style?.paddingRight)||0,
            paddingBottomPx:Number.parseFloat(style?.paddingBottom)||0,
            paddingLeftPx:Number.parseFloat(style?.paddingLeft)||0,
            letterSpacing:String(textStyle?.letterSpacing||""),
            textTransform:String(textStyle?.textTransform||"").toLowerCase(),
            widthPx:Number(cell.getBoundingClientRect?.().width)||Number(cell.clientWidth)||0,
            textHeightPx:Number(textRect?.height)||0,
            lineHeightPx,
            actualLines:cellTextMetrics?.actualLines??null,
            lineCountSource:cellTextMetrics?.lineCountSource??null,
            renderedTextBounds:cellTextMetrics?.renderedTextBounds||null,
            rangeOverflowAxes:cellTextMetrics?.rangeOverflowAxes||[]
          };
        }):[];
        const headerVisible=headerCells.some(cell=>cell.fontUsageVisible===true);
        const rows=table?Array.from(table.querySelectorAll("tbody tr")).map((row,index)=>{
          const rect=getRect(row,sheetRect);
          const rowStyle=getElementStyle(documentRef,row);
          const cells=Array.from(row.querySelectorAll?.("th,td")||[]);
          const rowVisible=isElementVisiblyRendered(documentRef,row)||
            cells.some(cell=>isElementVisiblyRendered(documentRef,cell));
          const renderedFragments=rowVisible?getRenderedElementRects(row,sheetRect):[];
          const cellMeasurements=cells.map(cell=>{
            const textElement=cell.querySelector?.(".design-cell-text")||cell;
            const textRect=textElement?.getBoundingClientRect?.();
            const cellStyle=getElementStyle(documentRef,cell);
            const textStyle=getElementStyle(documentRef,textElement);
            const fontSizePx=Number.parseFloat(textStyle?.fontSize)||0;
            const parsedLineHeight=Number.parseFloat(textStyle?.lineHeight);
            const lineHeightPx=Number.isFinite(parsedLineHeight)&&parsedLineHeight>0
              ?parsedLineHeight:fontSizePx>0?fontSizePx*1.2:0;
            const textHeightPx=Number(textRect?.height)||0;
            const cellTextMetrics=measureRenderedInvoiceTableCellText(documentRef,cell,lineHeightPx);
            const hasContent=Boolean(cellTextMetrics?.hasVisibleText);
            return {
              columnKey:cell.getAttribute?.("data-column-key")||"",
              columnLabel:cell.getAttribute?.("data-column-label")||"",
              columnIndex:cells.indexOf(cell),
              cellTextMetrics,
              estimatedLines:readOptionalNumberAttribute(cell,"data-estimated-lines"),
              actualLines:cellTextMetrics?.actualLines??null,
              lineCountSource:cellTextMetrics?.lineCountSource??null,
              textHeightPx,
              lineHeightPx,
              renderedTextBounds:cellTextMetrics?.renderedTextBounds||null,
              rangeOverflowAxes:cellTextMetrics?.rangeOverflowAxes||[],
              fontSizePx,
              fontFamily:String(textStyle?.fontFamily||""),
              fontUsageVisible:Boolean(cellTextMetrics?.hasVisibleText)&&isElementVisiblyRendered(documentRef,textElement),
              fontWeight:String(textStyle?.fontWeight||""),
              textAlign:String(cellStyle?.textAlign||"").toLowerCase(),
              verticalAlign:String(cellStyle?.verticalAlign||"").toLowerCase(),
              paddingTopPx:Number.parseFloat(cellStyle?.paddingTop)||0,
              paddingRightPx:Number.parseFloat(cellStyle?.paddingRight)||0,
              paddingBottomPx:Number.parseFloat(cellStyle?.paddingBottom)||0,
              paddingLeftPx:Number.parseFloat(cellStyle?.paddingLeft)||0,
              widthPx:Number(cell.getBoundingClientRect?.().width)||Number(cell.clientWidth)||0,
              textLength:Number(cellTextMetrics?.textLength)||0,
              hasContent
            };
          });
          return {
            itemNumber:Number(row.getAttribute("data-item-number"))||index+1,
            label:row.getAttribute("data-item-label")||"",
            autoFitted:row.getAttribute("data-auto-fitted")==="true",
            fontSizePx:Number.parseFloat(rowStyle?.fontSize)||0,
            estimatedHeightMm:readOptionalNumberAttribute(row,"data-estimated-height-mm"),
            estimatedExceedsTableArea:row.getAttribute("data-estimated-exceeds-area")==="true",
            estimatedLines:readOptionalNumberAttribute(row,"data-estimated-lines"),
            visible:rowVisible,
            layoutGeometryAvailable:Boolean(rect&&rect.width>0&&rect.height>0&&
              isElementInLayoutFlow(documentRef,row)),
            geometryAvailable:Boolean(rowVisible&&rect&&rect.width>0&&rect.height>0),
            left:rect?.left??null,
            top:rect?.top??null,
            right:rect?.right??null,
            bottom:rect?.bottom??null,
            height:rect?.height??null,
            renderedFragments,
            renderedFragmentCount:renderedFragments?.length??null,
            breakInside:String(rowStyle?.breakInside||"").toLowerCase(),
            pageBreakInside:String(rowStyle?.pageBreakInside||"").toLowerCase(),
            cellOverflowAxes:Array.from(new Set([
              ...getCellOverflowAxes(cells,cellMeasurements),
              ...cellMeasurements.flatMap(cell=>Array.isArray(cell.rangeOverflowAxes)?cell.rangeOverflowAxes:[])
            ])),
            cells:cellMeasurements,
            cellCount:cells.length
          };
        }):[];
        const images=Array.from(block.querySelectorAll("img")).map(image=>measureRenderedInvoiceImageAsset(image,documentRef));
        const clippedTextElements=measureClippedTextElements(documentRef,block);
        return {
          id:block.getAttribute("data-block-id")||("page-"+(pageIndex+1)+"-block-"+(blockIndex+1)),
          type,
          visible:blockVisible,
          fieldKey:block.getAttribute("data-field-key")||"",
          label:block.getAttribute("data-block-label")||"",
          hasContent:(
            textMetrics?.measured===true
              ?Number(textMetrics.textLength)>0
              :String(block.textContent||"").trim().length>0
          )||images.some(image=>image.rendered===true&&image.loaded===true),
          fontFamily:String(blockStyle?.fontFamily||""),
          fontFamilyUsageVisible:measureRenderedInvoiceBlockFontUsage(documentRef,block),
          fontSizePx:Number.parseFloat(blockStyle?.fontSize)||0,
          fontWeight:String(blockStyle?.fontWeight||""),
          scriptFontRuns,
          textMetrics,
          bounds,
          tableBounds:type==="items_table"?tableBounds:undefined,
          tablePresent:type==="items_table"?Boolean(table):undefined,
          headerDisplay:header?String(headerStyle?.display||"").toLowerCase():"",
          contentHeight:Number(block.scrollHeight)||0,
          clientHeight:Number(block.clientHeight)||0,
          contentWidth:Number(block.scrollWidth)||0,
          clientWidth:Number(block.clientWidth)||0,
          headerPresent:table?Boolean(header):undefined,
          headerVisible:table?headerVisible:undefined,
          headerHeightPx:table?Number(header?.getBoundingClientRect?.().height)||0:undefined,
          headerLabels:headerCells.map(cell=>cell.label.toLowerCase()),
          headerCells,
          blankTableMetrics,
          rows,
          clippedTextElements,
          images
        };
      });
      const pageIndicators=measurePageIndicators(documentRef,sheet,sheetRect);
      const rawPageNumber=sheet.getAttribute?.("data-page-number");
      const hasDeclaredPageNumber=rawPageNumber!==null&&rawPageNumber!==undefined&&String(rawPageNumber).trim()!=="";
      const parsedPageNumber=hasDeclaredPageNumber?Number(rawPageNumber):null;
      const declaredPageNumber=Number.isInteger(parsedPageNumber)&&parsedPageNumber>0?parsedPageNumber:null;
      const hasLastPageMarker=typeof sheet.classList?.contains==="function";
      return {
        pageNumber:declaredPageNumber||pageIndex+1,
        declaredPageNumber,
        hasDeclaredPageNumber,
        isContinuation:sheet.getAttribute?.("data-page-continuation")==="true",
        pageNumberLabel:pageIndicators.pageNumberLabel,
        continuationCaption:pageIndicators.continuationCaption,
        isLastPage:hasLastPageMarker?sheet.classList.contains("is-last-page"):null,
        expectedPageCount:readOptionalNumberAttribute(sheet,"data-page-total-pages"),
        expectedInvoiceItemCount:readOptionalNumberAttribute(sheet,"data-invoice-total-items"),
        itemCount:readOptionalNumberAttribute(sheet,"data-page-item-count"),
        firstItemNumber:readOptionalNumberAttribute(sheet,"data-page-first-item"),
        lastItemNumber:readOptionalNumberAttribute(sheet,"data-page-last-item"),
        itemCapacityMm:readOptionalNumberAttribute(sheet,"data-page-item-capacity-mm"),
        estimatedHeaderHeightMm:readOptionalNumberAttribute(sheet,"data-page-header-height-estimate-mm"),
        estimatedItemRowHeightMm:readOptionalNumberAttribute(sheet,"data-page-row-height-estimate-mm"),
        reservedClosingSpaceMm:readOptionalNumberAttribute(sheet,"data-page-closing-reserved-mm"),
        closingOnly:sheet.getAttribute?.("data-page-closing-only")==="true",
        expandedTableForItem:sheet.getAttribute?.("data-page-expanded-table")==="true",
        width:Number(sheet.clientWidth)||sheetRect.width,
        height:Number(sheet.clientHeight)||sheetRect.height,
        contentAreaHeightPx:Number(contentAreaRect?.height)||null,
        backgroundImages,
        backgroundFrames,
        visibilityMeasured:true,
        visibleBlockCount:blocks.filter(block=>block.visible===true).length,
        visibleBackgroundImageCount:backgroundImages.filter(image=>
          image.rendered===true&&image.loaded===true
        ).length,
        visibleBackgroundFrameCount:backgroundFrames.filter(frame=>
          frame.rendered===true&&!frame.sourceMissing
        ).length,
        backgroundFrameCount:backgroundFrames.length,
        blocks
      };
    })
  };
}

function addWarning(warnings,warning){
  if(!warnings.some(item=>item.id===warning.id))warnings.push(warning);
}

const MIN_PRINT_IMAGE_DPI=150;

function addLowResolutionImageWarning(warnings,image,{id,pageNumber,blockId,label}={}){
  const dpi=Number(image?.effectiveDpi);
  if(image?.rendered===false||image?.vectorAsset===true||!Number.isFinite(dpi)||dpi<=0||dpi>=MIN_PRINT_IMAGE_DPI)return;
  addWarning(warnings,{
    id,
    severity:"warning",
    title:"An image may look blurry when printed",
    detail:(label||image?.alt||"An image")+" on page "+pageNumber+" is measured at about "+Math.round(dpi)+" DPI at its current size. Use a higher-resolution image for sharper print quality; around 300 DPI is a good target for detailed artwork.",
    pageNumber,
    blockId:blockId||null,
    effectiveDpi:dpi,
    imageWidth:Number(image?.naturalWidth)||0,
    imageHeight:Number(image?.naturalHeight)||0
  });
}

function addInvoiceBackgroundAspectRatioWarning(warnings,image,{id,pageNumber,pageWidth,pageHeight,pageSize,orientation}={}){
  if(image?.rendered===false||image?.sourceMissing||image?.broken||image?.incomplete)return;
  const naturalWidth=Number(image?.naturalWidth);
  const naturalHeight=Number(image?.naturalHeight);
  const targetWidth=Number(pageWidth);
  const targetHeight=Number(pageHeight);
  if(![naturalWidth,naturalHeight,targetWidth,targetHeight].every(Number.isFinite)||
    naturalWidth<=0||naturalHeight<=0||targetWidth<=0||targetHeight<=0)return;
  const sourceAspect=naturalWidth/naturalHeight;
  const targetAspect=targetWidth/targetHeight;
  const deviation=Math.abs(sourceAspect-targetAspect)/targetAspect;
  if(deviation<=0.025)return;
  const fit=String(image?.objectFit||"fill").toLowerCase();
  const fitDetail=fit==="contain"
    ?"The full reference stays visible without stretching, so blank space will remain around the image."
    :fit==="cover"
      ?"The reference is cropped to fill the page, so content near its edges may be cut off."
      :"The reference is stretched to fill the page, so circles, logos and text may look distorted.";
  addWarning(warnings,{
    id,
    severity:"warning",
    title:"The imported background does not match the paper proportions",
    detail:"The background image is "+sourceAspect.toFixed(3)+":1, while the selected "+
      (pageSize||"paper")+" "+(orientation||"portrait")+" page is "+targetAspect.toFixed(3)+":1. "+
      fitDetail+" Choose matching paper proportions or review the page edges in print preview.",
    pageNumber,
    blockId:"page-background",
    sourceAspectRatio:Number(sourceAspect.toFixed(4)),
    pageAspectRatio:Number(targetAspect.toFixed(4)),
    aspectDeviationPercent:Number((deviation*100).toFixed(1)),
    objectFit:fit
  });
}

function auditInvoiceTableHeaderHeight(table,page,pageNumber,warnings){
  const estimatedHeightMm=Number(page?.estimatedHeaderHeightMm);
  const renderedHeightMm=Number(table?.headerHeightPx)*25.4/96;
  if(!Number.isFinite(estimatedHeightMm)||estimatedHeightMm<=0||
    !Number.isFinite(renderedHeightMm)||renderedHeightMm<=0)return;

  const driftMm=renderedHeightMm-estimatedHeightMm;
  const toleranceMm=Math.max(1.5,estimatedHeightMm*0.2);
  if(driftMm<=toleranceMm)return;

  addWarning(warnings,{
    id:"item-header-height-estimate-"+pageNumber+"-"+table.id,
    severity:"warning",
    title:"Column headings are taller than the page estimate",
    detail:"The item-table headings on page "+pageNumber+" use "+renderedHeightMm.toFixed(1)+" mm, but pagination reserved "+estimatedHeightMm.toFixed(1)+" mm. Long headings or a different rendered font may reduce the space available for item rows. Shorten the headings or widen their columns, then check the actual print preview again.",
    pageNumber,
    blockId:table.id,
    blockType:table.type,
    renderedHeaderHeightMm:Number(renderedHeightMm.toFixed(2)),
    estimatedHeaderHeightMm:Number(estimatedHeightMm.toFixed(2)),
    driftMm:Number(driftMm.toFixed(2))
  });
}

function auditInvoiceItemRowHeightEstimate(row,table,pageNumber,warnings){
  const columnDrivers=(Array.isArray(row.cells)?row.cells:[])
    .filter(cell=>cell?.hasContent&&
      cell.estimatedLines!==null&&cell.estimatedLines!==undefined&&
      cell.actualLines!==null&&cell.actualLines!==undefined&&
      Number.isFinite(Number(cell.estimatedLines))&&
      Number.isFinite(Number(cell.actualLines))&&Number(cell.actualLines)>Number(cell.estimatedLines))
    .sort((a,b)=>(Number(b.actualLines)-Number(b.estimatedLines))-(Number(a.actualLines)-Number(a.estimatedLines)));
  const rangeMeasuredDriver=columnDrivers.find(cell=>cell.lineCountSource==="range")||null;
  const driver=columnDrivers[0];
  const estimatedHeightMm=Number(row.estimatedHeightMm);
  const renderedHeightMm=Number(row.height)*25.4/96;
  const hasComparableHeights=Number.isFinite(estimatedHeightMm)&&estimatedHeightMm>0&&
    Number.isFinite(renderedHeightMm)&&renderedHeightMm>0;
  const heightDifferenceMm=hasComparableHeights?renderedHeightMm-estimatedHeightMm:null;
  const meaningfulDriftMm=hasComparableHeights?Math.max(1.5,estimatedHeightMm*0.2):Infinity;

  if(hasComparableHeights&&heightDifferenceMm>meaningfulDriftMm){
    const itemName=String(row.label||"").trim();
    const columnDetail=driver
      ?" The "+(driver.columnLabel||"item detail")+" column wraps to "+driver.actualLines+" lines instead of the "+driver.estimatedLines+" estimated."
      :" No single column explains the extra height; check the item-table font size, line spacing and cell padding.";
    const recommendation=driver
      ?" Widen that column, shorten this item's value or reduce the item-table text size."
      :" Review the row's text size and cell spacing, then inspect its column widths.";

    addWarning(warnings,{
      id:"item-row-height-estimate-"+pageNumber+"-"+table.id+"-"+row.itemNumber,
      severity:"warning",
      title:"An invoice item row is taller than planned",
      detail:"Item "+row.itemNumber+(itemName?" (“"+itemName+"”)":"")+" measures "+renderedHeightMm.toFixed(1)+" mm, compared with "+estimatedHeightMm.toFixed(1)+" mm planned."+columnDetail+recommendation,
      pageNumber,
      blockId:table.id,
      blockType:table.type,
      itemNumber:row.itemNumber,
      renderedHeightMm:Number(renderedHeightMm.toFixed(2)),
      estimatedHeightMm:Number(estimatedHeightMm.toFixed(2)),
      driftMm:Number(heightDifferenceMm.toFixed(2)),
      columnKey:driver?.columnKey||null,
      columnLabel:driver?.columnLabel||null,
      estimatedLines:driver?Number(driver.estimatedLines):null,
      actualLines:driver?Number(driver.actualLines):null
    });
    return;
  }

  // A row can stay within its 9 mm minimum height while still wrapping onto
  // more lines than the planner expected. Trust only DOM Range line counts;
  // fallback height-based counts are not precise enough for this diagnostic.
  if(!rangeMeasuredDriver)return;
  const itemName=String(row.label||"").trim();
  addWarning(warnings,{
    id:"item-row-wrap-estimate-"+pageNumber+"-"+table.id+"-"+row.itemNumber,
    severity:"warning",
    title:"Item text wraps onto more lines than planned",
    detail:"Item "+row.itemNumber+(itemName?" (“"+itemName+"”)":"")+" uses "+rangeMeasuredDriver.actualLines+" browser-measured lines in the "+(rangeMeasuredDriver.columnLabel||"item detail")+" column, but pagination estimated "+rangeMeasuredDriver.estimatedLines+". This can change the space needed by the row and reduce how many items fit on the page. Check the actual print preview and adjust the column width or text spacing if needed.",
    pageNumber,
    blockId:table.id,
    blockType:table.type,
    itemNumber:row.itemNumber,
    columnKey:rangeMeasuredDriver.columnKey||null,
    columnLabel:rangeMeasuredDriver.columnLabel||null,
    estimatedLines:Number(rangeMeasuredDriver.estimatedLines),
    actualLines:Number(rangeMeasuredDriver.actualLines),
    lineCountSource:"range",
    renderedHeightMm:hasComparableHeights?Number(renderedHeightMm.toFixed(2)):null,
    estimatedHeightMm:hasComparableHeights?Number(estimatedHeightMm.toFixed(2)):null,
    driftMm:hasComparableHeights?Number(heightDifferenceMm.toFixed(2)):null
  });
}

function auditInvoiceItemRowGeometry(table,pageNumber,warnings){
  const rows=(Array.isArray(table.rows)?table.rows:[])
    .filter(row=>row?.visible!==false)
    .map((row,index)=>({
    ...row,
    itemNumber:Number(row.itemNumber)||index+1,
    top:Number(row.top),
    bottom:Number(row.bottom),
    left:Number(row.left),
    right:Number(row.right)
  }));
  const bounds=table.bounds||{};
  rows.forEach((row,index)=>{
    if(row.estimatedExceedsTableArea===true){
      addWarning(warnings,{
        id:"item-row-estimated-overflow-"+pageNumber+"-"+table.id+"-"+row.itemNumber,
        severity:"warning",
        title:"An invoice item may be too tall for one page",
        detail:"Item "+row.itemNumber+(row.label?" (“"+row.label+"”)":"")+" is estimated to exceed the available item-table height, even after the supported text auto-fit and page expansion. Shorten the item description or adjust the table width, position, text size and spacing, then inspect the actual print preview.",
        pageNumber,
        blockId:table.id,
        blockType:table.type,
        itemNumber:row.itemNumber,
        estimatedHeightMm:Number.isFinite(Number(row.estimatedHeightMm))?Number(row.estimatedHeightMm):null
      });
    }
    if(row.geometryAvailable===false)return;
    auditInvoiceItemRowHeightEstimate(row,table,pageNumber,warnings);
    const renderedFragmentCount=Number(row.renderedFragmentCount);
    if(Number.isFinite(renderedFragmentCount)&&renderedFragmentCount>1){
      addWarning(warnings,{
        id:"item-row-split-"+pageNumber+"-"+table.id+"-"+row.itemNumber,
        severity:"error",
        title:"An invoice item row is split into separate print fragments",
        detail:"Item "+row.itemNumber+(row.label?" (“"+row.label+"”)":"")+" is rendered in "+renderedFragmentCount+" separate fragments on page "+pageNumber+". The row is not staying together in the print layout. Keep the complete item on one page and give its full text enough space; do not shrink it below a readable size.",
        pageNumber,
        blockId:table.id,
        blockType:table.type,
        itemNumber:row.itemNumber,
        renderedFragmentCount,
        renderedFragments:Array.isArray(row.renderedFragments)?row.renderedFragments:[]
      });
    }
    if(Number.isFinite(row.bottom)&&Number.isFinite(Number(bounds.bottom))
      &&row.bottom>Number(bounds.bottom)+RECT_TOLERANCE_PX){
      addWarning(warnings,{
        id:"item-row-table-overflow-"+pageNumber+"-"+table.id+"-"+row.itemNumber,
        severity:"error",
        title:"An item row extends beyond the table area",
        detail:"Item "+row.itemNumber+(row.label?" (“"+row.label+"”)":"")+" extends below the item table on page "+pageNumber+". Increase the table height or enable auto-fit for long item text before printing.",
        pageNumber,
        blockId:table.id,
        blockType:table.type,
        itemNumber:row.itemNumber,
        rowBottomPx:Number(row.bottom.toFixed(2)),
        tableBottomPx:Number(Number(bounds.bottom).toFixed(2)),
        overflowPx:Number((row.bottom-Number(bounds.bottom)).toFixed(2))
      });
    }
    if(Number.isFinite(row.left)&&Number.isFinite(row.right)&&
      Number.isFinite(Number(bounds.left))&&Number.isFinite(Number(bounds.right))&&
      (row.left<Number(bounds.left)-RECT_TOLERANCE_PX||row.right>Number(bounds.right)+RECT_TOLERANCE_PX)){
      addWarning(warnings,{
        id:"item-row-width-"+pageNumber+"-"+table.id+"-"+row.itemNumber,
        severity:"error",
        title:"An item row exceeds the table width",
        detail:"Item "+row.itemNumber+" extends beyond the item table's left or right edge on page "+pageNumber+". Review the table width and visible column widths.",
        pageNumber,
        blockId:table.id,
        blockType:table.type,
        itemNumber:row.itemNumber
      });
    }
    if(index===0)return;
    const previous=rows[index-1];
    if(![row.top,row.bottom,previous.top,previous.bottom].every(Number.isFinite))return;
    const overlaps=row.top<previous.bottom-RECT_TOLERANCE_PX&&row.bottom>previous.top+RECT_TOLERANCE_PX;
    if(overlaps){
      addWarning(warnings,{
        id:"item-row-overlap-"+pageNumber+"-"+table.id+"-"+previous.itemNumber+"-"+row.itemNumber,
        severity:"error",
        title:"Invoice item rows overlap",
        detail:"Items "+previous.itemNumber+" and "+row.itemNumber+" overlap on page "+pageNumber+". Check row sizing and the item-table print layout.",
        pageNumber,
        blockId:table.id,
        blockType:table.type,
        itemNumber:row.itemNumber,
        previousItemNumber:previous.itemNumber
      });
    }else if(row.top<previous.top-RECT_TOLERANCE_PX){
      addWarning(warnings,{
        id:"item-row-order-"+pageNumber+"-"+table.id+"-"+previous.itemNumber+"-"+row.itemNumber,
        severity:"warning",
        title:"Invoice item rows are out of visual order",
        detail:"Item "+row.itemNumber+" appears above item "+previous.itemNumber+" on page "+pageNumber+". Check the table's row layout before printing.",
        pageNumber,
        blockId:table.id,
        blockType:table.type,
        itemNumber:row.itemNumber,
        previousItemNumber:previous.itemNumber
      });
    }
  });
}

const CLOSING_FIELD_KEYS=new Set(["subtotal","discount","taxable_value","cgst","sgst","igst","round_off","grand_total","amount_words","amount_paid","credit_note_adjustment","wallet_credit_applied","balance_due","bank_details","terms","signature"]);
const CRITICAL_PRINT_FIELD_KEYS=new Set([
  "company_name","company_address","company_gstin",
  "customer_name","customer_address","customer_gstin","customer_state",
  "invoice_title","invoice_no","invoice_date","due_date","lr_no","challan_no","payment_terms","eway_bill",
  "subtotal","discount","taxable_value","cgst","sgst","igst","round_off",
  "grand_total","amount_paid","credit_note_adjustment","wallet_credit_applied","balance_due","amount_words",
  "bank_details","terms","signature"
]);

function formatPrinterSafeMarginEdges(edges,safeMarginPx){
  return edges.map(edge=>{
    const marginMm=Number(safeMarginPx?.[edge])*25.4/96;
    const formattedMm=Number.isFinite(marginMm)?marginMm.toFixed(1):"4.0";
    return edge+" edge ("+formattedMm+" mm)";
  }).join(", ").replace(/, ([^,]+)$/u," and $1");
}

function auditInvoiceItemRowsAgainstPrinterSafeArea(table,page,pageNumber,printMargins,warnings){
  if(!table||!Array.isArray(table.rows))return;
  const pageWidth=Number(page?.width);
  const pageHeight=Number(page?.height);
  if(!Number.isFinite(pageWidth)||pageWidth<=0||!Number.isFinite(pageHeight)||pageHeight<=0)return;
  const safeMarginPx={
    top:Math.max(4,Number(printMargins?.top)||0)*96/25.4,
    right:Math.max(4,Number(printMargins?.right)||0)*96/25.4,
    bottom:Math.max(4,Number(printMargins?.bottom)||0)*96/25.4,
    left:Math.max(4,Number(printMargins?.left)||0)*96/25.4
  };
  table.rows.forEach((row,index)=>{
    if(row?.visible===false||row?.geometryAvailable===false)return;
    const bounds={
      left:Number(row?.left),top:Number(row?.top),
      right:Number(row?.right),bottom:Number(row?.bottom)
    };
    if(!Object.values(bounds).every(Number.isFinite))return;
    const itemNumber=Number(row.itemNumber)||index+1;
    const outside=[];
    if(bounds.left<-RECT_TOLERANCE_PX)outside.push("left");
    if(bounds.top<-RECT_TOLERANCE_PX)outside.push("top");
    if(bounds.right>pageWidth+RECT_TOLERANCE_PX)outside.push("right");
    if(bounds.bottom>pageHeight+RECT_TOLERANCE_PX)outside.push("bottom");
    if(outside.length){
      addWarning(warnings,{
        id:"item-row-page-boundary-"+pageNumber+"-"+table.id+"-"+itemNumber,
        severity:"error",
        title:"An invoice item extends beyond the paper",
        detail:"Item "+itemNumber+" extends beyond the "+outside.join(" and ")+" edge of page "+pageNumber+". Move the item table inward or reduce its height before printing.",
        pageNumber,blockId:table.id,blockType:table.type,itemNumber,edges:outside
      });
      return;
    }
    const unsafe=[];
    if(bounds.left<safeMarginPx.left-RECT_TOLERANCE_PX)unsafe.push("left");
    if(bounds.top<safeMarginPx.top-RECT_TOLERANCE_PX)unsafe.push("top");
    if(bounds.right>pageWidth-safeMarginPx.right+RECT_TOLERANCE_PX)unsafe.push("right");
    if(bounds.bottom>pageHeight-safeMarginPx.bottom+RECT_TOLERANCE_PX)unsafe.push("bottom");
    if(!unsafe.length)return;
    addWarning(warnings,{
      id:"item-row-printer-safe-margin-"+pageNumber+"-"+table.id+"-"+itemNumber,
      severity:"warning",
      title:"An invoice item is too close to the paper edge",
      detail:"Item "+itemNumber+" enters the printer-safe area at the "+formatPrinterSafeMarginEdges(unsafe,safeMarginPx)+" on page "+pageNumber+". Keep the listed clearance from each paper edge to reduce the risk of clipped printing.",
      pageNumber,blockId:table.id,blockType:table.type,itemNumber,edges:unsafe,
      safeMarginsMm:{
        top:Number((safeMarginPx.top*25.4/96).toFixed(2)),
        right:Number((safeMarginPx.right*25.4/96).toFixed(2)),
        bottom:Number((safeMarginPx.bottom*25.4/96).toFixed(2)),
        left:Number((safeMarginPx.left*25.4/96).toFixed(2))
      }
    });
  });
}

function auditInvoiceClosingBlockGroup(pageBlocks,pageNumber,page,warnings){
  const closingBlocks=(Array.isArray(pageBlocks)?pageBlocks:[]).filter(block=>
    block&&(
      block.type==="totals"||
      (block.type==="field"&&CLOSING_FIELD_KEYS.has(String(block.fieldKey||"")))
    )&&block.hasContent!==false
  );
  for(let firstIndex=0;firstIndex<closingBlocks.length;firstIndex++){
    const first=closingBlocks[firstIndex];
    const a=first.bounds||{};
    const firstBounds={left:Number(a.left),top:Number(a.top),right:Number(a.right),bottom:Number(a.bottom)};
    if(!Object.values(firstBounds).every(Number.isFinite))continue;
    for(let secondIndex=firstIndex+1;secondIndex<closingBlocks.length;secondIndex++){
      const second=closingBlocks[secondIndex];
      const b=second.bounds||{};
      const secondBounds={left:Number(b.left),top:Number(b.top),right:Number(b.right),bottom:Number(b.bottom)};
      if(!Object.values(secondBounds).every(Number.isFinite))continue;
      const overlapWidth=Math.min(firstBounds.right,secondBounds.right)-Math.max(firstBounds.left,secondBounds.left);
      const overlapHeight=Math.min(firstBounds.bottom,secondBounds.bottom)-Math.max(firstBounds.top,secondBounds.top);
      if(overlapWidth<=RECT_TOLERANCE_PX||overlapHeight<=RECT_TOLERANCE_PX)continue;
      const firstLabel=String(first.label|| (first.type==="totals"?"Invoice totals":first.fieldKey||"Closing detail"));
      const secondLabel=String(second.label|| (second.type==="totals"?"Invoice totals":second.fieldKey||"Closing detail"));
      const contentAreaHeightPx=Number(page?.contentAreaHeightPx);
      const requiredShiftPx=Math.max(0,firstBounds.bottom-secondBounds.top)+6;
      const suggestedShiftYPercent=Number.isFinite(contentAreaHeightPx)&&contentAreaHeightPx>0
        ?Number((Math.ceil(requiredShiftPx/contentAreaHeightPx*1000)/10).toFixed(1))
        :null;
      addWarning(warnings,{
        id:"closing-block-overlap-"+pageNumber+"-"+first.id+"-"+second.id,
        severity:"error",
        title:"Invoice closing details overlap",
        detail:firstLabel+" overlaps "+secondLabel+" on page "+pageNumber+". Move the closing elements apart so totals, payment information, terms and signature remain readable.",
        pageNumber,blockId:first.id,blockType:first.type,
        overlappingBlockId:second.id,overlappingBlockType:second.type,
        overlapWidthPx:Number(overlapWidth.toFixed(2)),
        overlapHeightPx:Number(overlapHeight.toFixed(2)),
        suggestedShiftYPercent
      });
    }
  }
}

function auditInvoiceRowsAgainstClosingBlocks(table,pageBlocks,pageNumber,page,warnings){
  if(!table||!Array.isArray(table.rows)||!Array.isArray(pageBlocks))return;
  const closingBlocks=pageBlocks.filter(block=>
    block&&block!==table&&(
      block.type==="totals"||
      (block.type==="field"&&CLOSING_FIELD_KEYS.has(String(block.fieldKey||"")))
    )&&block.hasContent!==false
  );
  if(!closingBlocks.length)return;

  table.rows.forEach((row,index)=>{
    if(row?.visible===false||row?.geometryAvailable===false)return;
    const rowBounds={
      left:Number(row?.left),top:Number(row?.top),
      right:Number(row?.right),bottom:Number(row?.bottom)
    };
    if(!Object.values(rowBounds).every(Number.isFinite))return;
    const itemNumber=Number(row.itemNumber)||index+1;
    closingBlocks.forEach(closingBlock=>{
      const bounds=closingBlock.bounds||{};
      const closingBounds={
        left:Number(bounds.left),top:Number(bounds.top),
        right:Number(bounds.right),bottom:Number(bounds.bottom)
      };
      if(!Object.values(closingBounds).every(Number.isFinite))return;
      const overlapWidth=Math.min(rowBounds.right,closingBounds.right)-Math.max(rowBounds.left,closingBounds.left);
      const overlapHeight=Math.min(rowBounds.bottom,closingBounds.bottom)-Math.max(rowBounds.top,closingBounds.top);
      if(overlapWidth<=RECT_TOLERANCE_PX||overlapHeight<=RECT_TOLERANCE_PX)return;

      const contentAreaHeightPx=Number(page?.contentAreaHeightPx);
      const clearanceShiftPx=Math.max(0,rowBounds.bottom-closingBounds.top)+6;
      const suggestedShiftYPercent=Number.isFinite(contentAreaHeightPx)&&contentAreaHeightPx>0
        ?Number((Math.ceil(clearanceShiftPx/contentAreaHeightPx*1000)/10).toFixed(1))
        :null;
      const itemName=String(row.label||"").trim();
      const closingName=String(closingBlock.label||(
        closingBlock.type==="totals"?"Invoice totals":closingBlock.fieldKey||"Closing details"
      )).trim();
      addWarning(warnings,{
        id:"item-closing-overlap-"+pageNumber+"-"+table.id+"-"+itemNumber+"-"+closingBlock.id,
        severity:"error",
        title:"An item row overlaps invoice closing details",
        detail:"Item "+itemNumber+(itemName?" (“"+itemName+"”)":"")+" physically overlaps "+closingName+" on page "+pageNumber+". The browser-rendered row is entering the closing section. Reduce item text size, widen the wrapped column or move the closing element so both areas have clear space.",
        pageNumber,
        blockId:table.id,
        blockType:table.type,
        itemNumber,
        overlappingBlockId:closingBlock.id,
        overlappingBlockType:closingBlock.type,
        overlappingBlockLabel:closingName,
        overlapWidthPx:Number(overlapWidth.toFixed(2)),
        overlapHeightPx:Number(overlapHeight.toFixed(2)),
        suggestedShiftYPercent
      });
    });
  });
}

function medianPositive(values){
  const sorted=(Array.isArray(values)?values:[])
    .map(Number).filter(value=>Number.isFinite(value)&&value>0).sort((a,b)=>a-b);
  if(!sorted.length)return null;
  const middle=Math.floor(sorted.length/2);
  return Number((sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2).toFixed(2));
}

function uniqueStyleValues(cells,key){
  return Array.from(new Set((Array.isArray(cells)?cells:[])
    .map(cell=>String(cell?.[key]||"").trim().toLowerCase()).filter(Boolean))).sort();
}

function getInvoiceTablePrintProfile(block,pageWidth){
  const headers=Array.isArray(block?.headerCells)?block.headerCells:[];
  const visibleHeaders=headers.filter(cell=>cell?.fontUsageVisible!==false);
  const rows=(Array.isArray(block?.rows)?block.rows:[]).filter(row=>row?.visible!==false);
  const cells=rows.flatMap(row=>Array.isArray(row?.cells)?row.cells:[])
    .filter(cell=>cell?.fontUsageVisible!==false&&cell?.hasContent!==false);
  // Auto-fitted long rows may legitimately use smaller text or tighter padding.
  // Compare the stable rows when checking the template's normal body style.
  // Cells without printed text do not contribute to typography or spacing.
  const stableCells=rows.filter(row=>row?.autoFitted!==true)
    .flatMap(row=>Array.isArray(row?.cells)?row.cells:[])
    .filter(cell=>cell?.fontUsageVisible!==false&&cell?.hasContent!==false);
  const headerWidths=headers.map(cell=>Number(cell?.widthPx)||0);
  const totalHeaderWidth=headerWidths.reduce((sum,width)=>sum+width,0);
  const columnWidthRatios=totalHeaderWidth>0&&headerWidths.length===headers.length&&headerWidths.every(width=>width>0)
    ?headerWidths.map(width=>width/totalHeaderWidth)
    :[];
  const horizontalPadding=stableCells.map(cell=>
    (Number(cell?.paddingLeftPx||0)+Number(cell?.paddingRightPx||0))/2
  );
  const verticalPadding=stableCells.map(cell=>
    (Number(cell?.paddingTopPx||0)+Number(cell?.paddingBottomPx||0))/2
  );
  const tableBounds=block?.tableBounds||null;
  const pageWidthPx=Number(pageWidth);
  const tableFootprint=tableBounds&&Number.isFinite(pageWidthPx)&&pageWidthPx>0&&
    Number.isFinite(Number(tableBounds.left))&&Number.isFinite(Number(tableBounds.width))&&Number(tableBounds.width)>0
    ?{
      leftPercent:Number((Number(tableBounds.left)/pageWidthPx*100).toFixed(2)),
      widthPercent:Number((Number(tableBounds.width)/pageWidthPx*100).toFixed(2)),
      rightPercent:Number(((Number(tableBounds.left)+Number(tableBounds.width))/pageWidthPx*100).toFixed(2))
    }:null;
  return {
    headers,
    tableFootprint,
    columnWidthRatios,
    headerFontSize:medianPositive(visibleHeaders.map(cell=>cell?.fontSizePx)),
    headerFamilies:uniqueStyleValues(visibleHeaders,"fontFamily"),
    headerWeights:uniqueStyleValues(visibleHeaders,"fontWeight"),
    headerAlignments:uniqueStyleValues(visibleHeaders,"textAlign"),
    headerVerticalAlignments:uniqueStyleValues(visibleHeaders,"verticalAlign"),
    headerLetterSpacing:uniqueStyleValues(visibleHeaders,"letterSpacing"),
    headerTextTransforms:uniqueStyleValues(visibleHeaders,"textTransform"),
    headerLineHeight:medianPositive(visibleHeaders.map(cell=>cell?.lineHeightPx)),
    headerHorizontalPadding:medianPositive(visibleHeaders.map(cell=>
      (Number(cell?.paddingLeftPx||0)+Number(cell?.paddingRightPx||0))/2
    )),
    headerVerticalPadding:medianPositive(visibleHeaders.map(cell=>
      (Number(cell?.paddingTopPx||0)+Number(cell?.paddingBottomPx||0))/2
    )),
    bodyFontSize:medianPositive(stableCells.map(cell=>cell?.fontSizePx)),
    bodyFamilies:uniqueStyleValues(stableCells,"fontFamily"),
    bodyWeights:uniqueStyleValues(stableCells,"fontWeight"),
    bodyVerticalAlignments:uniqueStyleValues(stableCells,"verticalAlign"),
    bodyLineHeight:medianPositive(stableCells.map(cell=>cell?.lineHeightPx)),
    horizontalPadding:medianPositive(horizontalPadding),
    verticalPadding:medianPositive(verticalPadding),
    hasStableBody:stableCells.length>0,
    hasBody:cells.length>0
  };
}

function auditInvoiceContinuationTableConsistency(tables,warnings){
  const first=tables[0];
  if(!first)return;
  const baseline=getInvoiceTablePrintProfile(first.block,first.pageWidth);
  tables.slice(1).forEach(table=>{
    if(table.pageIndex<=first.pageIndex)return;
    const current=getInvoiceTablePrintProfile(table.block,table.pageWidth);
    const pageNumber=table.pageNumber;
    const blockId=table.block.id;
    if(baseline.tableFootprint&&current.tableFootprint){
      const footprintDifferences=[];
      const compareFootprint=(label,firstValue,currentValue)=>{
        if(Math.abs(firstValue-currentValue)>0.75){
          footprintDifferences.push({
            label,
            firstPagePercent:firstValue,
            currentPagePercent:currentValue,
            drift:Number((currentValue-firstValue).toFixed(2))
          });
        }
      };
      compareFootprint("left position",baseline.tableFootprint.leftPercent,current.tableFootprint.leftPercent);
      compareFootprint("table width",baseline.tableFootprint.widthPercent,current.tableFootprint.widthPercent);
      if(footprintDifferences.length){
        addWarning(warnings,{
          id:"continuation-table-footprint-mismatch-"+pageNumber+"-"+blockId,
          severity:"warning",
          title:"The item table shifts or changes width on a continuation page",
          detail:footprintDifferences.map(item=>
            "Its "+item.label+" is "+item.currentPagePercent+"% on page "+pageNumber+
            " compared with "+item.firstPagePercent+"% on page 1"
          ).join("; ")+". Align the actual table edges across pages so printed columns do not jump sideways or become narrower.",
          pageNumber,blockId,blockType:"items_table",
          differences:footprintDifferences
        });
      }
    }

    const baselineLabels=baseline.headers.map(cell=>String(cell?.label||"").trim().toLowerCase());
    const currentLabels=current.headers.map(cell=>String(cell?.label||"").trim().toLowerCase());
    const matchingColumns=baselineLabels.length===currentLabels.length&&
      baselineLabels.every((label,index)=>label===currentLabels[index]);
    if(matchingColumns){
      const lineCount=value=>{
        if(value===null||value===undefined||value==="")return null;
        const parsed=Number(value);
        return Number.isFinite(parsed)&&parsed>0?parsed:null;
      };
      const wrapDifferences=baseline.headers.map((header,index)=>({
        index,
        firstLines:lineCount(header?.actualLines),
        currentLines:lineCount(current.headers[index]?.actualLines)
      })).filter(item=>item.firstLines!==null&&item.currentLines!==null&&item.firstLines!==item.currentLines);
      if(wrapDifferences.length){
        const changedLabels=wrapDifferences.map(item=>String(current.headers[item.index]?.label||("Column "+(item.index+1))));
        addWarning(warnings,{
          id:"continuation-header-wrap-mismatch-"+pageNumber+"-"+blockId,
          severity:"warning",
          title:"Column headings wrap differently across pages",
          detail:changedLabels.map((label,index)=>{
            const item=wrapDifferences[index];
            return label+" uses "+item.firstLines+" line"+(item.firstLines===1?"":"s")+" on page 1 and "+item.currentLines+" on page "+pageNumber;
          }).join("; ")+". Review heading width, font and padding so repeated invoice pages have the same table-heading height.",
          pageNumber,blockId,blockType:"items_table",
          columns:wrapDifferences.map(item=>({
            columnIndex:item.index,
            label:String(current.headers[item.index]?.label||""),
            firstPageLines:item.firstLines,
            currentPageLines:item.currentLines
          }))
        });
      }
    }
    if(matchingColumns&&baseline.columnWidthRatios.length===current.columnWidthRatios.length){
      const widthDrift=current.columnWidthRatios.map((ratio,index)=>({
        index,drift:Math.abs(ratio-baseline.columnWidthRatios[index])
      })).filter(item=>item.drift>0.02);
      if(widthDrift.length){
        const changedLabels=widthDrift.map(item=>String(current.headers[item.index]?.label||("Column "+(item.index+1))));
        addWarning(warnings,{
          id:"continuation-column-width-mismatch-"+pageNumber+"-"+blockId,
          severity:"warning",
          title:"Item columns change width on a continuation page",
          detail:"The "+changedLabels.join(", ")+" column"+(changedLabels.length===1?"":"s")+" use different proportions on page "+pageNumber+" than on page 1. Keep the column widths consistent so item details and amounts line up from page to page.",
          pageNumber,blockId,blockType:"items_table",
          columns:widthDrift.map(item=>({
            columnIndex:item.index,
            label:String(current.headers[item.index]?.label||""),
            firstPageWidthPercent:Number((baseline.columnWidthRatios[item.index]*100).toFixed(2)),
            currentWidthPercent:Number((current.columnWidthRatios[item.index]*100).toFixed(2))
          }))
        });
      }
    }

    const typographyDifferences=[];
    const compareStyle=(label,firstValue,currentValue,threshold=0)=>{
      if(firstValue===null||firstValue===undefined||!currentValue||currentValue===null)return;
      if(typeof firstValue==="number"&&typeof currentValue==="number"){
        if(Math.abs(firstValue-currentValue)>threshold)typographyDifferences.push(label);
      }else if(JSON.stringify(firstValue)!==JSON.stringify(currentValue)){
        typographyDifferences.push(label);
      }
    };
    compareStyle("heading font size",baseline.headerFontSize,current.headerFontSize,1);
    compareStyle("heading font family",baseline.headerFamilies,current.headerFamilies);
    compareStyle("heading font weight",baseline.headerWeights,current.headerWeights);
    compareStyle("heading alignment",baseline.headerAlignments,current.headerAlignments);
    compareStyle("heading vertical alignment",baseline.headerVerticalAlignments,current.headerVerticalAlignments);
    compareStyle("heading letter spacing",baseline.headerLetterSpacing,current.headerLetterSpacing);
    compareStyle("heading text transform",baseline.headerTextTransforms,current.headerTextTransforms);
    compareStyle("heading line height",baseline.headerLineHeight,current.headerLineHeight,1);
    if(baseline.hasStableBody&&current.hasStableBody){
      compareStyle("item text size",baseline.bodyFontSize,current.bodyFontSize,1.5);
      compareStyle("item font family",baseline.bodyFamilies,current.bodyFamilies);
      compareStyle("item font weight",baseline.bodyWeights,current.bodyWeights);
      compareStyle("item line height",baseline.bodyLineHeight,current.bodyLineHeight,1);
      compareStyle("item vertical alignment",baseline.bodyVerticalAlignments,current.bodyVerticalAlignments);
    }
    if(typographyDifferences.length){
      addWarning(warnings,{
        id:"continuation-table-typography-mismatch-"+pageNumber+"-"+blockId,
        severity:"warning",
        title:"Table typography changes between pages",
        detail:"The "+typographyDifferences.join(", ")+" differs from page 1 on page "+pageNumber+". Keep the same table font styling across pages; long rows that were automatically fitted are excluded from the normal item-text comparison.",
        pageNumber,blockId,blockType:"items_table",
        differences:typographyDifferences
      });
    }

    const spacingDifferences=[];
    const compareSpacing=(label,firstValue,currentValue)=>{
      if(firstValue===null||currentValue===null)return;
      if(Math.abs(firstValue-currentValue)>1.5)spacingDifferences.push(label);
    };
    compareSpacing("horizontal cell padding",baseline.horizontalPadding,current.horizontalPadding);
    compareSpacing("vertical cell padding",baseline.verticalPadding,current.verticalPadding);
    compareSpacing("horizontal heading padding",baseline.headerHorizontalPadding,current.headerHorizontalPadding);
    compareSpacing("vertical heading padding",baseline.headerVerticalPadding,current.headerVerticalPadding);
    if(spacingDifferences.length){
      addWarning(warnings,{
        id:"continuation-table-spacing-mismatch-"+pageNumber+"-"+blockId,
        severity:"warning",
        title:"Item-table cell spacing changes between pages",
        detail:"The "+spacingDifferences.join(" and ")+" differs from page 1 on page "+pageNumber+". Keep cell padding consistent so continued item rows have the same density and alignment.",
        pageNumber,blockId,blockType:"items_table",
        differences:spacingDifferences
      });
    }
  });
}

const RIGHT_ALIGNED_ITEM_COLUMNS=new Set(["unitPrice","amount","taxable"]);
const CENTER_ALIGNED_ITEM_COLUMNS=new Set(["sr","hsnCode","quantity","qtyUnit","cut","MTR","shortPcs","discount"]);

function normalizeCellAlignment(value){
  const alignment=String(value||"").trim().toLowerCase();
  if(alignment==="start")return "left";
  if(alignment==="end")return "right";
  return alignment;
}

function auditInvoiceTableFormatting(table,pageNumber,warnings){
  const rows=(Array.isArray(table?.rows)?table.rows:[]).filter(row=>row?.visible!==false);
  const columns=new Map();
  rows.forEach((row,rowIndex)=>{
    const cells=(Array.isArray(row?.cells)?row.cells:[])
      .filter(cell=>cell?.fontUsageVisible!==false&&cell?.hasContent!==false);
    const populated=cells.filter(cell=>cell?.hasContent&&Number(cell.fontSizePx)>0);
    const rowFontSizes=populated.map(cell=>Number(cell.fontSizePx));
    const itemNumber=Number(row.itemNumber)||rowIndex+1;
    const measuredSpacing=cells.filter(cell=>[
      cell?.paddingTopPx,cell?.paddingRightPx,cell?.paddingBottomPx,cell?.paddingLeftPx
    ].every(value=>Number.isFinite(Number(value))));
    if(measuredSpacing.length>1){
      const vertical=c=>((Number(c.paddingTopPx)+Number(c.paddingBottomPx))/2);
      const horizontal=c=>((Number(c.paddingLeftPx)+Number(c.paddingRightPx))/2);
      const verticalValues=measuredSpacing.map(vertical);
      const horizontalValues=measuredSpacing.map(horizontal);
      const verticalSpread=Math.max(...verticalValues)-Math.min(...verticalValues);
      const horizontalSpread=Math.max(...horizontalValues)-Math.min(...horizontalValues);
      if(verticalSpread>1.5||horizontalSpread>1.5){
        addWarning(warnings,{
          id:"table-cell-spacing-inconsistent-"+pageNumber+"-"+table.id+"-"+itemNumber,
          severity:"warning",
          title:"Spacing varies across an item row",
          detail:"The cells in item "+itemNumber+" have noticeably different inner spacing. Review the table cell padding so each column has a consistent, balanced appearance.",
          pageNumber,blockId:table.id,blockType:table.type,itemNumber,
          verticalPaddingSpreadPx:Number(verticalSpread.toFixed(2)),
          horizontalPaddingSpreadPx:Number(horizontalSpread.toFixed(2))
        });
      }
    }
    const misalignedCell=cells.find(cell=>cell?.verticalAlign&&cell.verticalAlign!=="middle");
    if(misalignedCell){
      addWarning(warnings,{
        id:"table-cell-vertical-alignment-"+pageNumber+"-"+table.id+"-"+itemNumber,
        severity:"warning",
        title:"Text is not vertically centered in an item row",
        detail:"At least one cell in item "+itemNumber+" is not vertically centered. Centering text within the row makes wrapped descriptions and numeric values easier to scan.",
        pageNumber,blockId:table.id,blockType:table.type,itemNumber,
        columnKey:misalignedCell.columnKey||null,
        verticalAlign:misalignedCell.verticalAlign
      });
    }
    if(rowFontSizes.length>1&&Math.max(...rowFontSizes)-Math.min(...rowFontSizes)>1.25){
      addWarning(warnings,{
        id:"table-row-font-inconsistent-"+pageNumber+"-"+table.id+"-"+itemNumber,
        severity:"warning",
        title:"Text sizes vary within an item row",
        detail:"The text in item "+itemNumber+" uses noticeably different sizes across its columns. Check the table formatting so each line item is easy to scan.",
        pageNumber,blockId:table.id,blockType:table.type,itemNumber
      });
    }
    const smallCell=populated.filter(cell=>Number(cell.fontSizePx)<11.5)
      .sort((a,b)=>Number(a.fontSizePx)-Number(b.fontSizePx))[0];
    if(smallCell){
      const fontSizePx=Number(smallCell.fontSizePx);
      const fontSizePt=fontSizePx*0.75;
      addWarning(warnings,{
        id:"table-small-text-"+pageNumber+"-"+table.id+"-"+itemNumber,
        severity:"warning",
        title:"Item text may be too small to read clearly",
        detail:"Item "+itemNumber+" uses approximately "+fontSizePt.toFixed(1)+" pt text in the "+(smallCell.columnLabel||"item detail")+" column. For clearer printed invoices, use at least 9 pt text or give the row more room.",
        pageNumber,blockId:table.id,blockType:table.type,itemNumber,
        columnKey:smallCell.columnKey||null,
        fontSizePx:Number(fontSizePx.toFixed(2)),
        fontSizePt:Number(fontSizePt.toFixed(2)),
        recommendedFontSizePt:9
      });
    }
    cells.forEach((cell,columnIndex)=>{
      const key=String(cell?.columnKey||("column-"+(Number.isFinite(Number(cell?.columnIndex))?cell.columnIndex:columnIndex)));
      if(!columns.has(key))columns.set(key,{alignments:new Set(),label:String(cell?.columnLabel||""),cells:[]});
      const column=columns.get(key);
      const alignment=normalizeCellAlignment(cell?.textAlign);
      if(alignment)column.alignments.add(alignment);
      if(Number(cell?.fontSizePx)>0)column.cells.push(Number(cell.fontSizePx));
    });
  });
  columns.forEach((column,key)=>{
    const expectedAlignment=RIGHT_ALIGNED_ITEM_COLUMNS.has(key)?"right"
      :CENTER_ALIGNED_ITEM_COLUMNS.has(key)?"center":null;
    if(column.alignments.size>1){
      addWarning(warnings,{
        id:"table-column-alignment-inconsistent-"+pageNumber+"-"+table.id+"-"+key,
        severity:"warning",
        title:"An item column is not consistently aligned",
        detail:"Values in the "+(column.label||key)+" column do not share the same alignment. Keep the column aligned consistently so amounts and item details are easier to compare.",
        pageNumber,blockId:table.id,blockType:table.type,columnKey:key,
        alignments:Array.from(column.alignments)
      });
    }
    if(expectedAlignment&&column.alignments.size&&Array.from(column.alignments).some(value=>value!==expectedAlignment)){
      addWarning(warnings,{
        id:"table-column-alignment-expected-"+pageNumber+"-"+table.id+"-"+key,
        severity:"warning",
        title:"An item column is not using its recommended alignment",
        detail:(column.label||key)+(expectedAlignment==="right"?" contains amounts and should be right-aligned.":" is easier to scan when its values are "+expectedAlignment+"-aligned.")+" Review the column alignment in the table design.",
        pageNumber,blockId:table.id,blockType:table.type,columnKey:key,
        expectedAlignment,actualAlignments:Array.from(column.alignments)
      });
    }
  });
  (Array.isArray(table.headerCells)?table.headerCells:[]).forEach((cell,index)=>{
    const axes=Array.isArray(cell?.rangeOverflowAxes)?cell.rangeOverflowAxes:[];
    if(!axes.length)return;
    addWarning(warnings,{
      id:"table-header-text-overflow-"+pageNumber+"-"+table.id+"-"+(Number(cell.columnIndex)||index),
      severity:"error",
      title:"An item-table heading extends outside its text area",
      detail:"The browser-measured text for the "+(cell.label||"item")+" heading extends beyond its available "+axes.join(" and ")+". Increase the column space or adjust the heading style; the wording itself has not been changed.",
      pageNumber,blockId:table.id,blockType:table.type,
      columnIndex:Number(cell.columnIndex)||index,
      axes
    });
  });
  const headerSizes=(Array.isArray(table.headerCells)?table.headerCells:[])
    .filter(cell=>cell?.fontUsageVisible!==false)
    .map(cell=>Number(cell?.fontSizePx)||0).filter(value=>value>0).sort((a,b)=>a-b);
  const bodySizes=Array.from(columns.values()).flatMap(column=>column.cells).sort((a,b)=>a-b);
  if(headerSizes.length&&bodySizes.length){
    const median=values=>values.length%2?values[(values.length-1)/2]:(values[values.length/2-1]+values[values.length/2])/2;
    const headerSize=median(headerSizes),bodySize=median(bodySizes);
    if(Math.abs(headerSize-bodySize)>1.5){
      addWarning(warnings,{
        id:"table-header-body-font-mismatch-"+pageNumber+"-"+table.id,
        severity:"warning",
        title:"Item headings and row text use different text sizes",
        detail:"The item-table headings use "+headerSize.toFixed(1)+" px text while item values use "+bodySize.toFixed(1)+" px. Review the table style so headings remain clear without overpowering the item details.",
        pageNumber,blockId:table.id,blockType:table.type,
        headerFontSizePx:Number(headerSize.toFixed(2)),bodyFontSizePx:Number(bodySize.toFixed(2))
      });
    }
  }
}

function expectedPageDimensions(pageSize,orientation){
  const size=PAGE_DIMENSIONS_MM[pageSize];
  if(!size)return null;
  const landscape=orientation==="landscape";
  const widthMm=landscape?size.height:size.width;
  const heightMm=landscape?size.width:size.height;
  return {widthMm,heightMm,widthPx:widthMm*96/25.4,heightPx:heightMm*96/25.4};
}

export function buildSafeInvoiceTextBoxExpansionPlan(blocks=[],issue={},measurementPages=[]) {
  if(!Array.isArray(blocks)||!Array.isArray(measurementPages)||
    !["field","text"].includes(String(issue?.blockType||""))){
    return {safe:false,reason:"unsupported-element"};
  }
  const axes=Array.isArray(issue?.axes)?issue.axes:[];
  if(axes.length!==1||!["height","width"].includes(axes[0])){
    return {safe:false,reason:"multi-axis-overflow-not-safe"};
  }
  const axis=axes[0];
  const target=blocks.find(block=>block?.id===issue.blockId);
  if(!target||target.visible===false)return {safe:false,reason:"element-not-found"};
  if(target.locked===true||target.groupId)return {safe:false,reason:"element-is-protected"};
  const x=Number(target.x),y=Number(target.y),width=Number(target.w),height=Number(target.h);
  if(![x,y,width,height].every(Number.isFinite)||x<0||y<0||width<=0||height<=0||
    x+width>100||y+height>100){
    return {safe:false,reason:"invalid-element-bounds"};
  }

  // A block can repeat on every invoice sheet. A safe correction must fit the
  // worst visible instance, not whichever page happens to appear first.
  const measuredOccurrences=measurementPages.flatMap((page,pageIndex)=>
    (Array.isArray(page?.blocks)?page.blocks:[])
      .filter(block=>block?.id===target.id&&block.visible!==false&&block.hasContent!==false)
      .map(block=>({block,pageNumber:Number(page?.pageNumber)||pageIndex+1}))
  );
  if(!measuredOccurrences.length){
    return {safe:false,reason:"insufficient-rendered-measurements"};
  }
  if(measuredOccurrences.some(({block})=>block?.textMetrics?.measured!==true)){
    return {safe:false,reason:"insufficient-rendered-measurements"};
  }

  let maximumContentRatio=1;
  let worstPageNumber=null;
  let overflowOccurrenceCount=0;
  for(const occurrence of measuredOccurrences){
    const metrics=occurrence.block.textMetrics;
    const measuredAxes=Array.isArray(metrics.overflowAxes)?metrics.overflowAxes:[];
    if(measuredAxes.some(measuredAxis=>measuredAxis!==axis)){
      return {safe:false,reason:"multi-axis-overflow-not-safe"};
    }
    if(!measuredAxes.includes(axis))continue;

    const overflowEdges=Array.isArray(metrics.overflowEdges)?metrics.overflowEdges:[];
    let containerSize=0;
    let contentSize=0;
    let directionVerified=false;
    if(axis==="width"){
      containerSize=Number(metrics.containerWidthPx);
      contentSize=Number(metrics.contentWidthPx);
      directionVerified=overflowEdges.length===1&&overflowEdges[0]==="right"&&
        metrics.leftAligned===true;
    }else{
      containerSize=Number(metrics.containerHeightPx);
      contentSize=Number(metrics.contentHeightPx);
      directionVerified=overflowEdges.length===1&&overflowEdges[0]==="bottom";
    }
    if(!directionVerified){
      return {
        safe:false,
        reason:axis==="width"
          ?"horizontal-overflow-direction-unverified"
          :"vertical-overflow-direction-unverified"
      };
    }
    if(!Number.isFinite(containerSize)||containerSize<=0||
      !Number.isFinite(contentSize)||contentSize<=containerSize+2){
      return {safe:false,reason:"insufficient-rendered-measurements"};
    }
    const contentRatio=contentSize/containerSize;
    if(contentRatio>maximumContentRatio){
      maximumContentRatio=contentRatio;
      worstPageNumber=occurrence.pageNumber;
    }
    overflowOccurrenceCount+=1;
  }
  if(!overflowOccurrenceCount){
    return {
      safe:false,
      reason:axis==="width"
        ?"horizontal-overflow-direction-unverified"
        :"vertical-overflow-direction-unverified"
    };
  }

  if(axis==="width"){
    const requiredWidth=width*maximumContentRatio*1.05;
    const minimumIncrease=Math.max(0.5,width*0.05);
    const nextWidth=Math.max(width+minimumIncrease,requiredWidth);
    let availableWidth=100-x;
    for(const other of blocks){
      if(!other||other.id===target.id||other.visible===false)continue;
      const otherX=Number(other.x),otherY=Number(other.y);
      const otherWidth=Number(other.w),otherHeight=Number(other.h);
      if(![otherX,otherY,otherWidth,otherHeight].every(Number.isFinite)||
        otherWidth<=0||otherHeight<=0)continue;
      const verticalOverlap=y<otherY+otherHeight-0.05&&y+height>otherY+0.05;
      if(!verticalOverlap)continue;
      const horizontalOverlap=x<otherX+otherWidth-0.05&&x+width>otherX+0.05;
      if(horizontalOverlap)return {safe:false,reason:"existing-element-overlap"};
      if(otherX>=x+width-0.05)availableWidth=Math.min(availableWidth,otherX-x);
    }
    if(nextWidth>availableWidth-0.25){
      return {
        safe:false,
        reason:"not-enough-empty-space",
        requiredWidth:Number(nextWidth.toFixed(2)),
        availableWidth:Number(availableWidth.toFixed(2)),
        worstPageNumber
      };
    }
    return {
      safe:true,
      axis:"width",
      blockId:target.id,
      currentWidth:width,
      nextWidth:Number(nextWidth.toFixed(2)),
      addedWidth:Number((nextWidth-width).toFixed(2)),
      availableWidth:Number(availableWidth.toFixed(2)),
      measuredOccurrenceCount:measuredOccurrences.length,
      overflowOccurrenceCount,
      worstPageNumber
    };
  }

  const requiredHeight=height*maximumContentRatio*1.05;
  const minimumIncrease=Math.max(0.5,height*0.05);
  const nextHeight=Math.max(height+minimumIncrease,requiredHeight);
  let availableHeight=100-y;
  for(const other of blocks){
    if(!other||other.id===target.id||other.visible===false)continue;
    const otherX=Number(other.x),otherY=Number(other.y);
    const otherWidth=Number(other.w),otherHeight=Number(other.h);
    if(![otherX,otherY,otherWidth,otherHeight].every(Number.isFinite)||
      otherWidth<=0||otherHeight<=0)continue;
    const horizontalOverlap=x<otherX+otherWidth-0.05&&x+width>otherX+0.05;
    if(!horizontalOverlap)continue;
    const verticalOverlap=y<otherY+otherHeight-0.05&&y+height>otherY+0.05;
    if(verticalOverlap)return {safe:false,reason:"existing-element-overlap"};
    if(otherY>=y+height-0.05)availableHeight=Math.min(availableHeight,otherY-y);
  }
  if(nextHeight>availableHeight-0.25){
    return {
      safe:false,
      reason:"not-enough-empty-space",
      requiredHeight:Number(nextHeight.toFixed(2)),
      availableHeight:Number(availableHeight.toFixed(2)),
      worstPageNumber
    };
  }
  return {
    safe:true,
    axis:"height",
    blockId:target.id,
    currentHeight:height,
    nextHeight:Number(nextHeight.toFixed(2)),
    addedHeight:Number((nextHeight-height).toFixed(2)),
    availableHeight:Number(availableHeight.toFixed(2)),
    measuredOccurrenceCount:measuredOccurrences.length,
    overflowOccurrenceCount,
    worstPageNumber
  };
}
export function buildSafeInvoicePrintGeometryFixPlan(measurements={},expectedPage={}) {
  const pages=Array.isArray(measurements.pages)?measurements.pages:[];
  const expected=expectedPageDimensions(expectedPage.pageSize,expectedPage.orientation||"portrait");
  const geometry=measurements.printSheetGeometry;
  if(!pages.length||!expected||!geometry?.hasPrintRules||!geometry?.base){
    return {safe:false,reason:"missing-measurements"};
  }
  const firstWidth=Number(pages[0]?.width);
  const firstHeight=Number(pages[0]?.height);
  if(!(firstWidth>0&&firstHeight>0))return {safe:false,reason:"unmeasured-preview"};
  if(!matchesPageDimension(firstWidth,expected.widthPx)||
    !matchesPageDimension(firstHeight,expected.heightPx)){
    return {safe:false,reason:"preview-does-not-match-paper"};
  }
  let hasSizeMismatch=false;
  for(const page of pages){
    const width=Number(page?.width),height=Number(page?.height);
    if(!(width>0&&height>0)||
      !matchesPageDimension(width,firstWidth)||
      !matchesPageDimension(height,firstHeight)){
      return {safe:false,reason:"inconsistent-preview-pages"};
    }
    const pageGeometry={...(geometry.base||{})};
    if(page?.isLastPage===true){
      const lastPageGeometry=geometry.lastPage||{};
      ["width","height","transform","translate","rotate","scale","zoom"].forEach(key=>{
        if(lastPageGeometry[key+"Declared"]!==true)return;
        pageGeometry[key+"Declared"]=true;
        if(key==="width"||key==="height")pageGeometry[key+"Px"]=lastPageGeometry[key+"Px"];
        else{
          pageGeometry[key]=lastPageGeometry[key];
          pageGeometry[key+"NonIdentity"]=lastPageGeometry[key+"NonIdentity"];
        }
      });
    }
    if(["transform","translate","rotate","scale","zoom"].some(key=>
      pageGeometry[key+"Declared"]&&pageGeometry[key+"NonIdentity"]===true
    )){
      return {safe:false,reason:"print-transform-cannot-be-normalized"};
    }
    for(const dimension of ["width","height"]){
      if(!pageGeometry[dimension+"Declared"])continue;
      const printValue=Number(pageGeometry[dimension+"Px"]);
      if(!Number.isFinite(printValue)||printValue<=0){
        return {safe:false,reason:"unmeasurable-print-dimensions"};
      }
      const previewValue=dimension==="width"?width:height;
      if(!matchesPageDimension(printValue,previewValue)){
        hasSizeMismatch=true;
      }
    }
  }
  if(!hasSizeMismatch)return {safe:false,reason:"no-calculable-size-mismatch"};
  return {
    safe:true,
    widthPx:Number(firstWidth.toFixed(2)),
    heightPx:Number(firstHeight.toFixed(2)),
    pageCount:pages.length
  };
}

export function applySafeInvoicePrintGeometryFix(documentRef,measurements={},expectedPage={}) {
  const plan=buildSafeInvoicePrintGeometryFixPlan(measurements,expectedPage);
  if(!plan.safe)return {...plan,applied:false};
  if(!documentRef?.head||typeof documentRef.createElement!=="function"){
    return {safe:false,applied:false,reason:"preview-document-unavailable"};
  }
  let style=documentRef.querySelector?.('style[data-invoice-safe-print-geometry-fix]')||null;
  if(!style){
    style=documentRef.createElement("style");
    style.setAttribute("data-invoice-safe-print-geometry-fix","true");
    documentRef.head.appendChild(style);
  }
  const width=plan.widthPx+"px";
  const height=plan.heightPx+"px";
  style.textContent="@media print{.design-sheet{width:"+width+"!important;height:"+height+
    "!important}.design-sheet.is-last-page{width:"+width+"!important;height:"+height+"!important}}";
  return {...plan,applied:true};
}

function getRenderedInvoiceBlocks(page){
  return (Array.isArray(page?.blocks)?page.blocks:[]).filter(block=>block&&block.visible!==false);
}

function getInvoiceTableLayoutRows(table){
  const rows=Array.isArray(table?.rows)?table.rows:[];
  return rows.filter(row=>{
    if(row?.layoutGeometryAvailable===true)return true;
    if(row?.layoutGeometryAvailable===false)return false;
    return row?.visible!==false&&row?.geometryAvailable!==false;
  });
}

export function analyzeRenderedInvoiceMetrics(measurements={},expectedPage={}){
  const pages=Array.isArray(measurements.pages)?measurements.pages:[];
  const warnings=[];
  if(!pages.length){
    warnings.push({
      id:"missing-pages",
      severity:"warning",
      title:"Invoice pages could not be measured",
      detail:"The preview loaded, but no custom invoice page was found. Check the selected design and preview again."
    });
  }

  // A page that exists in the preview but paints no invoice content is a
  // real blank-sheet risk. Only run this audit when the DOM visibility pass
  // supplied all counters; older or partial measurements remain advisory.
  pages.forEach((page,index)=>{
    if(page?.visibilityMeasured!==true)return;
    const visibleBlockCount=Number(page?.visibleBlockCount);
    const visibleBackgroundImageCount=Number(page?.visibleBackgroundImageCount);
    const visibleBackgroundFrameCount=Number(page?.visibleBackgroundFrameCount);
    if(![visibleBlockCount,visibleBackgroundImageCount,visibleBackgroundFrameCount].every(Number.isFinite))return;
    if(visibleBlockCount>0||visibleBackgroundImageCount>0||visibleBackgroundFrameCount>0)return;
    const pageNumber=pageLabel(page,index);
    addWarning(warnings,{
      id:"blank-rendered-page-"+pageNumber,
      severity:"error",
      title:"A blank invoice page will be printed",
      detail:"Page "+pageNumber+" contains no visible invoice blocks, background images or background frames in the rendered preview. Remove the empty page or restore its intended content, then check the actual print preview again.",
      pageNumber
    });
  });
  const pageSpec=expectedPage&&Object.keys(expectedPage).length?expectedPage:measurements.expectedPage||{};
  analyzeInvoicePrintStyles(measurements.printStyles,pageSpec).forEach(issue=>addWarning(warnings,issue));
  const expected=expectedPageDimensions(pageSpec.pageSize,pageSpec.orientation||"portrait");
  const printMargins=pageSpec.printMargins||{};
  const printSheetGeometry=measurements.printSheetGeometry||null;
  const getEffectivePrintGeometry=page=>{
    const base=printSheetGeometry?.base||{};
    const last=page?.isLastPage===true?printSheetGeometry?.lastPage||{}:{};
    return {
      widthDeclared:Boolean(last.widthDeclared||base.widthDeclared),
      widthPx:last.widthDeclared?last.widthPx:base.widthPx,
      widthRaw:last.widthDeclared?last.widthRaw:base.widthRaw,
      heightDeclared:Boolean(last.heightDeclared||base.heightDeclared),
      heightPx:last.heightDeclared?last.heightPx:base.heightPx,
      heightRaw:last.heightDeclared?last.heightRaw:base.heightRaw,
      transformDeclared:Boolean(last.transformDeclared||base.transformDeclared),
      transform:last.transformDeclared?last.transform:base.transform,
      transformNonIdentity:Boolean(last.transformDeclared?last.transformNonIdentity:base.transformNonIdentity),
      translateDeclared:Boolean(last.translateDeclared||base.translateDeclared),
      translate:last.translateDeclared?last.translate:base.translate,
      translateNonIdentity:Boolean(last.translateDeclared?last.translateNonIdentity:base.translateNonIdentity),
      rotateDeclared:Boolean(last.rotateDeclared||base.rotateDeclared),
      rotate:last.rotateDeclared?last.rotate:base.rotate,
      rotateNonIdentity:Boolean(last.rotateDeclared?last.rotateNonIdentity:base.rotateNonIdentity),
      scaleDeclared:Boolean(last.scaleDeclared||base.scaleDeclared),
      scale:last.scaleDeclared?last.scale:base.scale,
      scaleNonIdentity:Boolean(last.scaleDeclared?last.scaleNonIdentity:base.scaleNonIdentity),
      zoomDeclared:Boolean(last.zoomDeclared||base.zoomDeclared),
      zoom:last.zoomDeclared?last.zoom:base.zoom,
      zoomNonIdentity:Boolean(last.zoomDeclared?last.zoomNonIdentity:base.zoomNonIdentity)
    };
  };
  const marginAuditEnabled=["top","right","bottom","left"].some(key=>printMargins[key]!==undefined);
  const firstPage=pages[0];
  const hasDeclaration=value=>value!==null&&value!==undefined&&value!=="";
  const pageLabel=(page,index)=>Number(page?.pageNumber)||index+1;
  const pageNumbers=pages.map(pageLabel);
  const seenPageNumbers=new Set();
  const duplicatePageNumbers=new Set();
  pageNumbers.forEach(number=>{
    if(seenPageNumbers.has(number))duplicatePageNumbers.add(number);
    seenPageNumbers.add(number);
  });
  if(duplicatePageNumbers.size){
    const duplicates=Array.from(duplicatePageNumbers).sort((a,b)=>a-b);
    addWarning(warnings,{
      id:"duplicate-rendered-page-numbers",
      severity:"error",
      title:"Two or more invoice pages have the same page number",
      detail:"Page number"+(duplicates.length===1?" ":"s ")+duplicates.join(", ")+" appear more than once in the actual preview. Correct the page numbering before printing so customers can identify every page in order.",
      pageNumbers:duplicates
    });
  }else{
    const outOfSequence=pageNumbers
      .map((number,index)=>({number,expected:index+1}))
      .filter(item=>item.number!==item.expected);
    if(outOfSequence.length){
      addWarning(warnings,{
        id:"rendered-page-number-sequence",
        severity:"error",
        title:"Invoice page numbers are not in sequence",
        detail:"The actual preview should number pages consecutively from 1. Found "+outOfSequence.map(item=>"page "+item.expected+" labelled "+item.number).join("; ")+". Correct the page numbering before printing.",
        pageNumbers:outOfSequence
      });
    }
  }
  const declaredPageCounts=pages
    .map(page=>page?.expectedPageCount)
    .filter(value=>hasDeclaration(value)&&Number.isFinite(Number(value)))
    .map(Number);
  const declaredItemCounts=pages
    .map(page=>page?.expectedInvoiceItemCount)
    .filter(value=>hasDeclaration(value)&&Number.isFinite(Number(value)))
    .map(Number);
  const missingDeclaredPageCounts=pages
    .map((page,index)=>({pageNumber:pageLabel(page,index),value:page?.expectedPageCount}))
    .filter(item=>!hasDeclaration(item.value)||!Number.isFinite(Number(item.value)))
    .map(item=>item.pageNumber);
  if(declaredPageCounts.length&&missingDeclaredPageCounts.length){
    addWarning(warnings,{
      id:"missing-declared-page-counts",
      severity:"error",
      title:"Some invoice pages do not declare the planned page count",
      detail:"Pages "+missingDeclaredPageCounts.join(", ")+
        " are missing a valid total-page value while other pages declare one. Recheck the page breaks before printing.",
      affectedPages:missingDeclaredPageCounts
    });
  }
  const missingDeclaredItemCounts=pages
    .map((page,index)=>({pageNumber:pageLabel(page,index),value:page?.expectedInvoiceItemCount}))
    .filter(item=>!hasDeclaration(item.value)||!Number.isFinite(Number(item.value)))
    .map(item=>item.pageNumber);
  if(declaredItemCounts.length&&missingDeclaredItemCounts.length){
    addWarning(warnings,{
      id:"missing-declared-invoice-item-counts",
      severity:"error",
      title:"Some invoice pages do not declare the invoice item total",
      detail:"Pages "+missingDeclaredItemCounts.join(", ")+
        " are missing a valid invoice-wide item total while other pages declare one. Recheck the item table and page breaks before printing.",
      affectedPages:missingDeclaredItemCounts
    });
  }
  const declaredPageItemCounts=pages
    .map((page,index)=>({pageNumber:pageLabel(page,index),value:page?.itemCount}))
    .filter(item=>hasDeclaration(item.value)&&Number.isFinite(Number(item.value)));
  const missingPageItemCounts=pages
    .map((page,index)=>({pageNumber:pageLabel(page,index),value:page?.itemCount}))
    .filter(item=>!hasDeclaration(item.value)||!Number.isFinite(Number(item.value)))
    .map(item=>item.pageNumber);
  if(declaredPageItemCounts.length&&missingPageItemCounts.length){
    addWarning(warnings,{
      id:"missing-page-item-counts",
      severity:"error",
      title:"Some pages are missing their item-row allocation",
      detail:"Pages "+missingPageItemCounts.join(", ")+
        " do not declare how many item rows belong on that page. The complete invoice total alone cannot verify the page distribution.",
      affectedPages:missingPageItemCounts
    });
  }
  const pagesWithItemRange=pages.map((page,index)=>({
    pageNumber:pageLabel(page,index),
    hasFirst:hasDeclaration(page?.firstItemNumber),
    hasLast:hasDeclaration(page?.lastItemNumber)
  }));
  const anyDeclaredItemRange=pagesWithItemRange.some(item=>item.hasFirst||item.hasLast);
  const missingPageItemRanges=pagesWithItemRange
    .filter(item=>!item.hasFirst||!item.hasLast)
    .map(item=>item.pageNumber);
  if(anyDeclaredItemRange&&missingPageItemRanges.length){
    addWarning(warnings,{
      id:"missing-page-item-ranges",
      severity:"error",
      title:"Some pages are missing their item-number range",
      detail:"Pages "+missingPageItemRanges.join(", ")+
        " do not declare both the first and last item numbers. Verify each page's item sequence before printing.",
      affectedPages:missingPageItemRanges
    });
  }
  const expectedPageCount=declaredPageCounts.length?declaredPageCounts[0]:null;
  const expectedInvoiceItemCount=declaredItemCounts.length?declaredItemCounts[0]:null;
  const renderedItemRows=pages.flatMap(page=>
    getRenderedInvoiceBlocks(page)
      .filter(block=>block.type==="items_table")
      .flatMap(block=>Array.isArray(block.rows)?block.rows:[])
      .filter(row=>row?.visible!==false)
  );
  const renderedInvoiceItemCount=renderedItemRows.length;

  if(declaredPageCounts.length&&new Set(declaredPageCounts).size>1){
    addWarning(warnings,{
      id:"inconsistent-declared-page-counts",
      severity:"error",
      title:"Invoice pages disagree about the total page count",
      detail:"The rendered pages contain different total-page values. Reopen the actual print preview and check the multipage layout before printing."
    });
  }else if(expectedPageCount!==null&&expectedPageCount>0&&expectedPageCount!==pages.length){
    addWarning(warnings,{
      id:"invoice-page-count-mismatch",
      severity:"error",
      title:"The rendered page count does not match the invoice plan",
      detail:"The invoice layout expects "+expectedPageCount+" page(s), but the actual preview contains "+pages.length+". Check the page breaks and reopen the preview before printing.",
      expectedPageCount,
      renderedPageCount:pages.length
    });
  }

  const hasDeclaredPageNumbers=pages.some(page=>page?.hasDeclaredPageNumber===true);
  if(hasDeclaredPageNumbers){
    const invalidPageIndexes=pages.map((page,index)=>({page,index})).filter(({page,index})=>
      page?.hasDeclaredPageNumber!==true||
      !Number.isInteger(page?.declaredPageNumber)||
      page.declaredPageNumber!==index+1
    );
    if(invalidPageIndexes.length){
      addWarning(warnings,{
        id:"invoice-page-number-sequence",
        severity:"error",
        title:"Printed page numbers are missing or out of order",
        detail:invalidPageIndexes.map(({page,index})=>
          "Rendered sheet "+(index+1)+" is declared as "+(
            Number.isInteger(page?.declaredPageNumber)?("page "+page.declaredPageNumber):"an invalid page number"
          )
        ).join("; ")+". Correct the page sequence and reopen the actual print preview before printing.",
        affectedPages:invalidPageIndexes.map(({index})=>index+1)
      });
    }
  }

  const hasLastPageMarkers=pages.some(page=>typeof page?.isLastPage==="boolean");
  if(hasLastPageMarkers){
    const markerMismatches=pages.map((page,index)=>({page,index})).filter(({page,index})=>
      typeof page?.isLastPage!=="boolean"||page.isLastPage!==(index===pages.length-1)
    );
    if(markerMismatches.length){
      const finalPageMarked=pages.length>0&&pages[pages.length-1]?.isLastPage===true;
      addWarning(warnings,{
        id:"invoice-final-page-marker-mismatch",
        severity:"error",
        title:"The final page break is not configured correctly",
        detail:(!finalPageMarked
          ?"The final invoice page is not marked as the last page. The print stylesheet may add an unwanted blank page after the invoice. "
          :"A page before the final invoice page is marked as the last page. The print stylesheet may not separate the remaining pages correctly. ")+
          "Check the final-page marker and reopen the actual print preview before printing.",
        affectedPages:markerMismatches.map(({index})=>index+1)
      });
    }
  }

  // A valid layout plan is not enough: verify the page counter and
  // continuation label that customers will actually see on the printed sheet.
  const hasPageIndicatorMeasurements=pages.some(page=>page?.pageNumberLabel?.measured===true);
  if(pages.length>1){
    pages.forEach((page,index)=>{
      const pageNumber=Number(page?.pageNumber)||index+1;
      const label=page?.pageNumberLabel||{};
      // Page-number diagnostics require at least one browser measurement so an
      // unavailable measurement source is not treated as a missing badge.
      if(hasPageIndicatorMeasurements){
        const hasCorrectVisibleLabel=label.visible===true&&
          Number(label.pageNumber)===pageNumber&&
          Number(label.totalPages)===pages.length;
        if(!hasCorrectVisibleLabel){
          const expectedLabel="Page "+pageNumber+" of "+pages.length;
          const measuredLabel=String(label.text||"").trim();
          addWarning(warnings,{
            id:"page-number-label-mismatch-"+pageNumber,
            severity:"warning",
            title:"A printed page number is missing or incorrect",
            detail:label.visible
              ?"Page "+pageNumber+" shows “"+(measuredLabel||"an unreadable page label")+"”, but it should show “"+expectedLabel+"”. Check the page heading or page-number element before printing."
              :"Page "+pageNumber+" does not show a visible “"+expectedLabel+"” label. Add a page number or make the page counter visible before printing.",
            pageNumber,
            expectedPageNumber:pageNumber,
            expectedTotalPages:pages.length,
            measuredPageNumber:Number.isFinite(Number(label.pageNumber))?Number(label.pageNumber):null,
            measuredTotalPages:Number.isFinite(Number(label.totalPages))?Number(label.totalPages):null,
            measuredLabel:measuredLabel||null
          });
        }
      }

      // Continuation headings are measured independently from page numbers.
      // A missing/unavailable counter must not disable this separate audit.
      const caption=page?.continuationCaption||{};
      if(page?.isContinuation===true&&caption.measured===true&&
        (caption.visible!==true||caption.containsContinuation!==true)){
        addWarning(warnings,{
          id:"continuation-caption-missing-"+pageNumber,
          severity:"warning",
          title:"The continued heading is missing on this page",
          detail:"Page "+pageNumber+" continues the item list, but its visible heading does not include CONTINUED. Add or restore the continuation caption so customers can tell the item table carries on from the previous page.",
          pageNumber,
          continuationCaption:caption.text||null
        });
      }
    });
  }

  if(declaredItemCounts.length&&new Set(declaredItemCounts).size>1){
    addWarning(warnings,{
      id:"inconsistent-declared-item-counts",
      severity:"error",
      title:"Invoice pages disagree about the number of items",
      detail:"The rendered pages contain different invoice item totals. Reopen the actual print preview and check the item table before printing."
    });
  }else if(expectedInvoiceItemCount!==null&&expectedInvoiceItemCount!==renderedInvoiceItemCount){
    addWarning(warnings,{
      id:"invoice-item-count-mismatch",
      severity:"error",
      title:"The printed item count does not match the invoice",
      detail:"The invoice contains "+expectedInvoiceItemCount+" item(s), but the actual preview renders "+renderedInvoiceItemCount+" item row(s) across all pages. Check item-table visibility and page breaks before printing.",
      expectedInvoiceItemCount,
      renderedInvoiceItemCount
    });
  }

  // A matching row total is not enough: one duplicated row can hide another
  // missing row. Validate the actual item-number sequence across every sheet.
  if(Number.isInteger(expectedInvoiceItemCount)&&expectedInvoiceItemCount>=0&&
    (expectedInvoiceItemCount>0||renderedItemRows.length>0)){
    const renderedItemNumbers=renderedItemRows.map(row=>Number(row?.itemNumber));
    const seenItemNumbers=new Set();
    const duplicateItemNumbers=new Set();
    const invalidItemRows=[];
    renderedItemNumbers.forEach((itemNumber,index)=>{
      if(!Number.isInteger(itemNumber)||itemNumber<1){
        invalidItemRows.push({rowIndex:index+1,itemNumber:Number.isFinite(itemNumber)?itemNumber:null});
        return;
      }
      if(seenItemNumbers.has(itemNumber))duplicateItemNumbers.add(itemNumber);
      seenItemNumbers.add(itemNumber);
    });
    const missingItemNumbers=[];
    for(let itemNumber=1;itemNumber<=expectedInvoiceItemCount;itemNumber+=1){
      if(!seenItemNumbers.has(itemNumber)){
        missingItemNumbers.push(itemNumber);
        if(missingItemNumbers.length>=50)break;
      }
    }
    const unexpectedItemNumbers=Array.from(seenItemNumbers)
      .filter(itemNumber=>itemNumber>expectedInvoiceItemCount)
      .sort((a,b)=>a-b);
    const outOfOrder=renderedItemNumbers.some((itemNumber,index)=>itemNumber!==index+1);
    if(outOfOrder){
      const details=[];
      if(missingItemNumbers.length){
        details.push("Missing item number(s): "+missingItemNumbers.join(", ")+
          (missingItemNumbers.length===50?" or more":"")+".");
      }
      if(duplicateItemNumbers.size){
        details.push("Duplicate item number(s): "+Array.from(duplicateItemNumbers).sort((a,b)=>a-b).join(", ")+".");
      }
      if(unexpectedItemNumbers.length){
        details.push("Unexpected item number(s): "+unexpectedItemNumbers.join(", ")+".");
      }
      if(invalidItemRows.length){
        details.push(invalidItemRows.length+" rendered row(s) have no valid positive item number.");
      }
      if(!details.length){
        details.push("The rendered rows are not in the expected ascending invoice order.");
      }
      addWarning(warnings,{
        id:"invoice-item-sequence-mismatch",
        severity:"error",
        title:"Invoice items are missing, duplicated or out of order",
        detail:details.join(" ")+
          " The actual print preview must contain each item exactly once, in order, from item 1 through item "+
          expectedInvoiceItemCount+". Check the item table and page breaks before printing.",
        expectedInvoiceItemCount,
        renderedItemNumbers,
        missingItemNumbers,
        duplicateItemNumbers:Array.from(duplicateItemNumbers).sort((a,b)=>a-b),
        unexpectedItemNumbers,
        invalidItemRows
      });
    }
  }

  // Verify each page against its own pagination allocation. An invoice-wide
  // item count can still match when rows have silently moved between pages.
  pages.forEach((page,pageIndex)=>{
    const pageNumber=Number(page?.pageNumber)||pageIndex+1;
    const pageRows=getRenderedInvoiceBlocks(page)
      .filter(block=>block.type==="items_table")
      .flatMap(block=>Array.isArray(block.rows)?block.rows:[])
      .filter(row=>row?.visible!==false);
    const hasDeclaredItemCount=page?.itemCount!==null&&page?.itemCount!==undefined&&page?.itemCount!=="";
    const expectedPageItemCount=Number(page?.itemCount);
    if(hasDeclaredItemCount&&Number.isFinite(expectedPageItemCount)&&expectedPageItemCount!==pageRows.length){
      addWarning(warnings,{
        id:"page-item-count-mismatch-"+pageNumber,
        severity:"error",
        title:"The item count on this page does not match its layout plan",
        detail:"The layout assigns "+expectedPageItemCount+" item row(s) to page "+pageNumber+", but the actual preview renders "+pageRows.length+". The invoice-wide total can still match while rows are distributed across the wrong pages. Correct the page breaks before printing.",
        pageNumber,
        expectedItemCount:expectedPageItemCount,
        measuredItemCount:pageRows.length
      });
    }

    const hasDeclaredRange=page?.firstItemNumber!==null&&page?.firstItemNumber!==undefined||
      page?.lastItemNumber!==null&&page?.lastItemNumber!==undefined;
    if(hasDeclaredRange){
      const actualFirstItemNumber=pageRows.length?Number(pageRows[0]?.itemNumber)||0:0;
      const actualLastItemNumber=pageRows.length?Number(pageRows[pageRows.length-1]?.itemNumber)||0:0;
      const expectedFirstItemNumber=page.firstItemNumber===null||page.firstItemNumber===undefined
        ?null:Number(page.firstItemNumber);
      const expectedLastItemNumber=page.lastItemNumber===null||page.lastItemNumber===undefined
        ?null:Number(page.lastItemNumber);
      const firstMismatch=expectedFirstItemNumber!==null&&
        (!Number.isFinite(expectedFirstItemNumber)||expectedFirstItemNumber!==actualFirstItemNumber);
      const lastMismatch=expectedLastItemNumber!==null&&
        (!Number.isFinite(expectedLastItemNumber)||expectedLastItemNumber!==actualLastItemNumber);
      if(firstMismatch||lastMismatch){
        addWarning(warnings,{
          id:"page-item-range-mismatch-"+pageNumber,
          severity:"error",
          title:"The item range on this page does not match its layout plan",
          detail:"Page "+pageNumber+" is planned for item"+(expectedFirstItemNumber===expectedLastItemNumber?" ":"s ")+
            (expectedFirstItemNumber??"unknown")+"–"+(expectedLastItemNumber??"unknown")+
            ", but the actual preview starts with item "+(actualFirstItemNumber||"none")+
            " and ends with item "+(actualLastItemNumber||"none")+". Correct the page distribution before printing.",
          pageNumber,
          expectedFirstItemNumber,
          expectedLastItemNumber,
          measuredFirstItemNumber:actualFirstItemNumber,
          measuredLastItemNumber:actualLastItemNumber
        });
      }
    }
  });

  const measuredFontFamilies=new Map();
  const recordFontUsage=(family,block,page,pageIndex,scriptRun=null)=>{
    const normalizedFamily=String(family||"").trim().toLowerCase();
    if(!normalizedFamily)return;
    const pageNumber=Number(page?.pageNumber)||pageIndex+1;
    let usage=measuredFontFamilies.get(normalizedFamily);
    if(scriptRun){
      // A specific Gujarati/Devanagari span is stronger evidence than an
      // inherited fallback stack on an earlier English block.
      if(!usage||usage.scriptSpecific!==true){
        usage={
          blockId:block.id,
          blockLabel:block.label||"Invoice text",
          pageNumber,
          scriptFontRuns:[],
          scriptSpecific:true
        };
        measuredFontFamilies.set(normalizedFamily,usage);
      }
      const alreadyRecorded=usage.scriptFontRuns.some(run=>
        run.language===scriptRun.language&&run.fontFamily===scriptRun.fontFamily
      );
      if(!alreadyRecorded)usage.scriptFontRuns.push(scriptRun);
      return;
    }
    if(!usage){
      measuredFontFamilies.set(normalizedFamily,{
        blockId:block.id,
        blockLabel:block.label||"Invoice text",
        pageNumber,
        scriptFontRuns:[],
        scriptSpecific:false
      });
    }
  };
  pages.forEach((page,pageIndex)=>{
    getRenderedInvoiceBlocks(page).forEach(block=>{
      const fallbackFontFamilies=[
        ...(block?.fontFamilyUsageVisible===false?[]:getFontFamilyNames(block?.fontFamily)),
        ...(Array.isArray(block?.headerCells)?block.headerCells.flatMap(cell=>
          cell?.fontUsageVisible===false?[]:getFontFamilyNames(cell?.fontFamily)
        ):[]),
        ...(Array.isArray(block?.rows)?block.rows.filter(row=>row?.visible!==false).flatMap(row=>
          Array.isArray(row?.cells)?row.cells.flatMap(cell=>
            cell?.fontUsageVisible===false?[]:getFontFamilyNames(cell?.fontFamily)
          ):[]
        ):[])
      ];
      fallbackFontFamilies.forEach(family=>recordFontUsage(family,block,page,pageIndex));
      (Array.isArray(block?.scriptFontRuns)?block.scriptFontRuns:[]).forEach(run=>{
        getFontFamilyNames(run?.fontFamily).forEach(family=>
          recordFontUsage(family,block,page,pageIndex,run)
        );
      });
    });
  });
  const loadingFontFaces=(Array.isArray(measurements.fontFaces)?measurements.fontFaces:[])
    .filter(face=>String(face?.status||"").toLowerCase()==="loading")
    .map(face=>{
      const family=String(face?.family||"").replace(/^["']|["']$/g,"").trim().toLowerCase();
      return {face,family,usage:measuredFontFamilies.get(family)};
    })
    .filter(item=>item.family&&item.usage);
  const hasVisibleFontUsage=measuredFontFamilies.size>0;
  const hasVisibilityMeasurements=pages.some(page=>page?.visibilityMeasured===true);
  const shouldBlockForFontSetLoading=measurements.fontSetStatus==="loading"&&
    (!hasVisibilityMeasurements||hasVisibleFontUsage);
  if(loadingFontFaces.length||shouldBlockForFontSetLoading){
    const firstLoadingFont=loadingFontFaces[0];
    addWarning(warnings,{
      id:"invoice-fonts-still-loading",
      severity:"error",
      title:"Invoice fonts are still loading",
      detail:"The browser has not finished loading the font files used by this invoice. Text wrapping and page breaks cannot be verified reliably yet. Printing is paused; use “Wait and recheck” after the fonts have had more time to load.",
      pageNumber:firstLoadingFont?.usage?.pageNumber,
      blockId:firstLoadingFont?.usage?.blockId,
      fontFamilies:loadingFontFaces.map(item=>item.face?.family).filter(Boolean)
    });
  }
  (Array.isArray(measurements.fontFaces)?measurements.fontFaces:[])
    .filter(face=>String(face?.status||"").toLowerCase()==="error")
    .forEach(face=>{
      const family=String(face?.family||"").replace(/^["']|["']$/g,"").trim().toLowerCase();
      const usage=measuredFontFamilies.get(family);
      if(!family||!usage)return;
      const affectedScriptLanguages=Array.from(new Set(usage.scriptFontRuns
        .filter(run=>getFontFamilyNames(run?.fontFamily).includes(family))
        .map(run=>run.language)));
      const scriptNames={bn:"Bengali",pa:"Gurmukhi",gu:"Gujarati",hi:"Devanagari",or:"Odia",ta:"Tamil",te:"Telugu",kn:"Kannada",ml:"Malayalam",si:"Sinhala"};
      const scriptDescription=affectedScriptLanguages
        .map(language=>scriptNames[language])
        .filter(Boolean)
        .join(" and ");
      addWarning(warnings,{
        id:"invoice-font-load-failed-"+family.replace(/[^a-z0-9]+/g,"-"),
        severity:"warning",
        title:"A font used by the invoice could not be loaded",
        detail:"The "+face.family+" font used by "+usage.blockLabel+(scriptDescription?" "+scriptDescription:"")+
          " text could not be loaded. The browser may substitute another font, changing line wrapping and spacing. Check the font file or choose an available font, then reopen the actual preview.",
        pageNumber:usage.pageNumber,
        blockId:usage.blockId,
        fontFamily:face.family,
        scriptLanguages:affectedScriptLanguages
      });
    });

  pages.forEach((page,pageIndex)=>{
    const pageNumber=Number(page.pageNumber)||pageIndex+1;
    const pageWidth=Math.max(0,Number(page.width)||0);
    const pageHeight=Math.max(0,Number(page.height)||0);
    if(!pageWidth||!pageHeight){
      addWarning(warnings,{
        id:"page-geometry-unmeasured-"+pageNumber,
        severity:"error",
        title:"Page dimensions could not be measured",
        detail:"Page "+pageNumber+" has no measurable width or height. The preview cannot verify paper size or page boundaries, so printing is paused until the preview can be measured.",
        pageNumber
      });
    }
    if(expected&&pageWidth&&pageHeight){
      if(!matchesPageDimension(pageWidth,expected.widthPx)||
        !matchesPageDimension(pageHeight,expected.heightPx)){
        addWarning(warnings,{
          id:"page-size-mismatch-"+pageNumber,
          severity:"error",
          title:"Paper size or orientation does not match",
          detail:"Page "+pageNumber+" measures approximately "+(pageWidth*25.4/96).toFixed(1)+" × "+(pageHeight*25.4/96).toFixed(1)+" mm, but the design is set to "+pageSpec.pageSize+" "+(pageSpec.orientation||"portrait")+". Check paper size, orientation and browser print scaling (Actual size / 100%).",
          pageNumber
        });
      }
    }
    const printGeometry=getEffectivePrintGeometry(page);
    const printWidth=printGeometry.widthDeclared?Number(printGeometry.widthPx):pageWidth;
    const printHeight=printGeometry.heightDeclared?Number(printGeometry.heightPx):pageHeight;
    const declaredButUnmeasurable=(printGeometry.widthDeclared&&!Number.isFinite(printWidth))||
      (printGeometry.heightDeclared&&!Number.isFinite(printHeight));
    if(declaredButUnmeasurable){
      addWarning(warnings,{
        id:"print-preview-dimensions-unmeasurable-"+pageNumber,
        severity:"error",
        title:"Print-only page dimensions cannot be calculated",
        detail:"A print stylesheet changes the invoice sheet to a dimension the audit cannot safely convert. Use a fixed physical unit such as mm, cm, in or px so the printed sheet can be compared with its preview.",
        pageNumber,
        printWidth:printGeometry.widthRaw||null,
        printHeight:printGeometry.heightRaw||null
      });
    }else if((printGeometry.widthDeclared||printGeometry.heightDeclared)&&pageWidth&&pageHeight&&
      (!matchesPageDimension(printWidth,pageWidth)||
       !matchesPageDimension(printHeight,pageHeight))){
      addWarning(warnings,{
        id:"print-preview-dimension-mismatch-"+pageNumber,
        severity:"error",
        title:"Print dimensions do not match the invoice preview",
        detail:"Page "+pageNumber+" measures "+(pageWidth*25.4/96).toFixed(1)+" × "+
          (pageHeight*25.4/96).toFixed(1)+" mm in the preview, but print-only CSS changes it to "+
          (printWidth*25.4/96).toFixed(1)+" × "+(printHeight*25.4/96).toFixed(1)+
          " mm. Remove the print-only size override or make it match the preview before printing.",
        pageNumber,
        previewWidthPx:pageWidth,
        previewHeightPx:pageHeight,
        printWidthPx:printWidth,
        printHeightPx:printHeight
      });
    }
    if((printGeometry.transformDeclared&&printGeometry.transformNonIdentity)||
      (printGeometry.translateDeclared&&printGeometry.translateNonIdentity)||
      (printGeometry.rotateDeclared&&printGeometry.rotateNonIdentity)||
      (printGeometry.scaleDeclared&&printGeometry.scaleNonIdentity)||
      (printGeometry.zoomDeclared&&printGeometry.zoomNonIdentity)){
      addWarning(warnings,{
        id:"print-preview-scale-mismatch-"+pageNumber,
        severity:"error",
        title:"Print-only scaling or positioning changes the invoice",
        detail:"A transform, translate, rotate, scale or zoom rule changes the invoice sheet only when printing. This can make the printed result differ from the measured preview. Remove the print-only position or scale change or use the same geometry in both views.",
        pageNumber,
        transform:printGeometry.transform||null,
        scale:printGeometry.scale||null,
        zoom:printGeometry.zoom||null
      });
    }
    if(pageIndex>0&&firstPage){
      const firstWidth=Math.max(0,Number(firstPage.width)||0);
      const firstHeight=Math.max(0,Number(firstPage.height)||0);
      if(firstWidth&&firstHeight&&(!matchesPageDimension(pageWidth,firstWidth)||
        !matchesPageDimension(pageHeight,firstHeight))){
        addWarning(warnings,{
          id:"inconsistent-page-size-"+pageNumber,
          severity:"error",
          title:"Pages have different dimensions",
          detail:"Page "+pageNumber+" is a different size from page 1. Confirm the paper setting before printing.",
          pageNumber
        });
      }
    }
    (Array.isArray(page.backgroundFrames)?page.backgroundFrames:[]).forEach((frame,frameIndex)=>{
      if(frame.sourceMissing||frame.incomplete||frame.unverified||frame.documentRejected){
        addWarning(warnings,{
          id:(frame.sourceMissing?"missing":"incomplete")+
            "-invoice-background-frame-"+pageNumber+"-"+frameIndex,
          severity:frame.incomplete||frame.required&&(frame.sourceMissing||frame.unverified)?"error":"warning",
          title:frame.sourceMissing?"The PDF reference background has no source":
            frame.incomplete?"The PDF reference background is still loading":
            frame.documentRejected?"The PDF reference background loaded an error or empty page":
            "The PDF reference background could not be verified",
          detail:frame.sourceMissing
            ?frame.required
              ?"The required imported PDF background on page "+pageNumber+" has no file source. Restore or re-import the reference PDF before printing."
              :"The imported PDF background on page "+pageNumber+" has no file source. Re-import it if the background is needed for this invoice."
            :frame.incomplete
              ?"The imported PDF background on page "+pageNumber+" is still loading. Recheck the actual print preview before printing."
              :frame.documentRejected
                ?frame.documentLooksLikeError
                  ?"The imported PDF reference on page "+pageNumber+" opened an error page instead of the PDF. Restore the source file or re-import the PDF before printing."
                  :"The imported PDF reference on page "+pageNumber+" opened an empty viewer document. Re-import the PDF or save a print-ready page image before printing."
                :frame.required
                  ?"This saved PDF reference has no print-ready image yet. Open Invoice Design Builder and save the design to prepare its selected page before printing."
                  :"The browser could not confirm the PDF viewer contents. Confirm that the reference background is visible in the preview and in the browser's print preview before printing.",
          pageNumber,
          blockId:"page-background"
        });
      }
    });
    (Array.isArray(page.backgroundImages)?page.backgroundImages:[]).forEach((image,imageIndex)=>{
      addInvoiceBackgroundAspectRatioWarning(warnings,image,{
        id:"invoice-background-aspect-ratio-"+pageNumber+"-"+imageIndex,
        pageNumber,
        pageWidth:expected?.widthPx||page.width,
        pageHeight:expected?.heightPx||page.height,
        pageSize:pageSpec.pageSize,
        orientation:pageSpec.orientation||"portrait"
      });
      addLowResolutionImageWarning(warnings,image,{
        id:"low-resolution-invoice-background-"+pageNumber+"-"+imageIndex,
        pageNumber,
        blockId:"page-background",
        label:"The imported invoice background"
      });
      if(image?.rendered!==false&&(image.sourceMissing||image.broken||image.incomplete)){
        const confirmedMissing=Boolean(image.sourceMissing||image.broken);
        const missingSource=Boolean(image.sourceMissing);
        addWarning(warnings,{
          id:(missingSource?"missing-source":image.broken?"broken":"incomplete")+"-invoice-background-"+pageNumber+"-"+imageIndex,
          severity:confirmedMissing&&!image.required?"warning":"error",
          title:missingSource?"The invoice background image has no source":
            image.broken?"The invoice background image could not be loaded":"The invoice background image is still loading",
          detail:missingSource
            ?image.required
              ?"The required invoice reference background on page "+pageNumber+" has no image source. Restore the image file or re-import the design before printing."
              :"The imported invoice background on page "+pageNumber+" has no image source. Restore it if the background is needed for this invoice."
            :image.broken
              ?image.required
                ?"The required invoice reference background failed to load on page "+pageNumber+". Restore the file or re-import the design before printing."
                :"The imported invoice background failed to load on page "+pageNumber+". Restore it if the background is needed for this invoice."
              :"The imported invoice background on page "+pageNumber+" is still loading. Printing is paused until it finishes; wait and recheck the actual print preview.",
          pageNumber,
          blockId:"page-background"
        });
      }
    });
    const renderedPageBlocks=getRenderedInvoiceBlocks(page);
    const hasVisibleBackgroundImages=hasDeclaration(page.visibleBackgroundImageCount)
      ?Number(page.visibleBackgroundImageCount)>0
      :Array.isArray(page.backgroundImages)&&page.backgroundImages.length>0;
    const hasVisibleBackgroundFrames=hasDeclaration(page.visibleBackgroundFrameCount)
      ?Number(page.visibleBackgroundFrameCount)>0
      :Number(page.backgroundFrameCount)>0;
    if(page.visibilityMeasured===true&&Number(page.visibleBlockCount)===0&&
      !hasVisibleBackgroundImages&&!hasVisibleBackgroundFrames){
      addWarning(warnings,{
        id:"unexpected-blank-page-"+pageNumber,
        severity:"error",
        title:"An invoice page is unexpectedly blank",
        detail:"Page "+pageNumber+" contains no visible invoice elements or reference background. Remove the empty page or correct the page break before printing.",
        pageNumber
      });
    }
    const pageNumberLabel=page?.pageNumberLabel||{};
    const pageLabelBounds=pageNumberLabel.source==="badge"&&pageNumberLabel.visible===true
      ?pageNumberLabel.bounds||null:null;
    if(pageLabelBounds&&pageWidth&&pageHeight){
      const labelOutside=Number(pageLabelBounds.left)<-RECT_TOLERANCE_PX||
        Number(pageLabelBounds.top)<-RECT_TOLERANCE_PX||
        Number(pageLabelBounds.right)>pageWidth+RECT_TOLERANCE_PX||
        Number(pageLabelBounds.bottom)>pageHeight+RECT_TOLERANCE_PX;
      if(labelOutside){
        addWarning(warnings,{
          id:"page-number-badge-outside-paper-"+pageNumber,
          severity:"warning",
          title:"The page number sits outside the paper",
          detail:"The page number badge extends beyond the paper edge on page "+pageNumber+". Move it inward so the page number remains visible when printed.",
          pageNumber,
          blockId:"page-number-badge"
        });
      }
      renderedPageBlocks.filter(block=>!["shape","divider"].includes(block.type)).forEach(block=>{
        const bounds=block.bounds||{};
        const overlapWidth=Math.min(Number(pageLabelBounds.right),Number(bounds.right))-
          Math.max(Number(pageLabelBounds.left),Number(bounds.left));
        const overlapHeight=Math.min(Number(pageLabelBounds.bottom),Number(bounds.bottom))-
          Math.max(Number(pageLabelBounds.top),Number(bounds.top));
        if(![overlapWidth,overlapHeight].every(Number.isFinite)||overlapWidth<=2||overlapHeight<=2)return;
        const blockName=block.label||block.id||"invoice content";
        addWarning(warnings,{
          id:"page-number-badge-overlap-"+pageNumber+"-"+(block.id||"element"),
          severity:"warning",
          title:"The page number overlaps invoice content",
          detail:"The page number badge overlaps "+blockName+" on page "+pageNumber+". Move the element or add a clear page heading so the page counter remains readable.",
          pageNumber,
          blockId:block.id,
          overlapWidthPx:Number(overlapWidth.toFixed(2)),
          overlapHeightPx:Number(overlapHeight.toFixed(2))
        });
      });
    }
    const itemTables=renderedPageBlocks.filter(block=>block.type==="items_table");
    const measuredItemCount=itemTables.reduce((sum,table)=>sum+
      (Array.isArray(table.rows)?table.rows.filter(row=>row?.visible!==false).length:0),0);
    const expectedItemCount=page.itemCount===null||page.itemCount===undefined?null:Math.max(0,Number(page.itemCount)||0);
    if(expectedItemCount!==null&&measuredItemCount!==expectedItemCount){
      const table=itemTables[0];
      addWarning(warnings,{
        id:"page-item-count-mismatch-"+pageNumber,
        severity:"error",
        title:"Rendered item rows do not match the page plan",
        detail:"Page "+pageNumber+" was allocated "+expectedItemCount+" item row"+(expectedItemCount===1?"":"s")+", but "+measuredItemCount+" row"+(measuredItemCount===1?"":"s")+" appeared in the rendered item table. Check the page break and reopen the actual print preview.",
        pageNumber,
        blockId:table?.id,
        blockType:table?.type||"items_table",
        expectedItemCount,
        measuredItemCount
      });
    }
    const itemCapacityMm=page.itemCapacityMm===null||page.itemCapacityMm===undefined?null:Number(page.itemCapacityMm);
    if(Number.isFinite(itemCapacityMm)&&itemTables.length===1){
      const table=itemTables[0];
      const rows=getInvoiceTableLayoutRows(table);
      const allRowsMeasured=rows.length>0&&rows.every(row=>
        Number.isFinite(Number(row.height))&&Number(row.height)>0
      );
      if(allRowsMeasured){
        const renderedHeightMm=rows.reduce((sum,row)=>sum+Number(row.height)*25.4/96,0);
        const estimatedHeightMm=page.estimatedItemRowHeightMm===null||page.estimatedItemRowHeightMm===undefined
          ?null:Number(page.estimatedItemRowHeightMm);
        if(Number.isFinite(estimatedHeightMm)&&estimatedHeightMm>0){
          const estimateDifferenceMm=renderedHeightMm-estimatedHeightMm;
          const meaningfulDriftMm=Math.max(2,estimatedHeightMm*0.2);
          if(Math.abs(estimateDifferenceMm)>meaningfulDriftMm){
            const direction=estimateDifferenceMm>0?"taller":"shorter";
            addWarning(warnings,{
              id:"item-row-height-estimate-drift-"+pageNumber+"-"+table.id,
              severity:"warning",
              title:"Rendered item heights differ from the page estimate",
              detail:"The actual preview measures the item rows on page "+pageNumber+" at "+renderedHeightMm.toFixed(1)+" mm, "+Math.abs(estimateDifferenceMm).toFixed(1)+" mm "+direction+" than the planner estimate of "+estimatedHeightMm.toFixed(1)+" mm. The actual preview measurement takes priority. Check long descriptions, loaded fonts and item-column widths before relying on automatic page distribution.",
              pageNumber,
              blockId:table.id,
              blockType:table.type,
              renderedHeightMm:Number(renderedHeightMm.toFixed(2)),
              estimatedHeightMm:Number(estimatedHeightMm.toFixed(2)),
              driftMm:Number(estimateDifferenceMm.toFixed(2)),
              driftPercent:Number((estimateDifferenceMm/estimatedHeightMm*100).toFixed(1))
            });
          }
        }
        const capacityToleranceMm=1.5;
        if(renderedHeightMm>itemCapacityMm+capacityToleranceMm){
          addWarning(warnings,{
            id:"item-page-capacity-overflow-"+pageNumber+"-"+table.id,
            severity:"error",
            title:"Invoice items exceed their allocated page space",
            detail:"The rendered item rows on page "+pageNumber+" use "+renderedHeightMm.toFixed(1)+" mm, but only "+itemCapacityMm.toFixed(1)+" mm was reserved after the table heading, print gap and closing details. Reduce the item-table text size or review the description column, then check the actual print preview again.",
            pageNumber,
            blockId:table.id,
            blockType:table.type,
            renderedHeightMm:Number(renderedHeightMm.toFixed(2)),
            itemCapacityMm,
            overflowMm:Number((renderedHeightMm-itemCapacityMm).toFixed(2))
          });
        }
      }
    }
    const safeMarginPx=marginAuditEnabled?{
      top:Math.max(4,Number(printMargins.top)||0)*96/25.4,
      right:Math.max(4,Number(printMargins.right)||0)*96/25.4,
      bottom:Math.max(4,Number(printMargins.bottom)||0)*96/25.4,
      left:Math.max(4,Number(printMargins.left)||0)*96/25.4
    }:null;
    if(pageLabelBounds&&safeMarginPx&&pageWidth&&pageHeight){
      const edges=[];
      if(Number(pageLabelBounds.left)<safeMarginPx.left-RECT_TOLERANCE_PX)edges.push("left");
      if(Number(pageLabelBounds.top)<safeMarginPx.top-RECT_TOLERANCE_PX)edges.push("top");
      if(Number(pageLabelBounds.right)>pageWidth-safeMarginPx.right+RECT_TOLERANCE_PX)edges.push("right");
      if(Number(pageLabelBounds.bottom)>pageHeight-safeMarginPx.bottom+RECT_TOLERANCE_PX)edges.push("bottom");
      if(edges.length){
        addWarning(warnings,{
          id:"page-number-badge-printer-margin-"+pageNumber,
          severity:"warning",
          title:"The page number is inside the printer-safe edge area",
          detail:"The page number badge is inside the printer-safe area at the "+formatPrinterSafeMarginEdges(edges,safeMarginPx)+" on page "+pageNumber+". Move it inward by the listed clearance so the number is less likely to be clipped by the printer.",
          pageNumber,
          blockId:"page-number-badge",
          edges
        });
      }
    }
    itemTables.forEach(table=>
      auditInvoiceItemRowsAgainstPrinterSafeArea(table,page,pageNumber,printMargins,warnings)
    );
    auditInvoiceClosingBlockGroup(renderedPageBlocks,pageNumber,page,warnings);
    renderedPageBlocks.forEach(block=>{
      const bounds=block.bounds||{};
      const blockName=block.label||block.id||"Invoice element";
      const textOverflowAxes=new Set(
        Array.isArray(block.textMetrics?.overflowAxes)?block.textMetrics.overflowAxes:[]
      );
      const scrollGeometryReliable=block.type==="blank_table"
        ?block.blankTableMetrics?.scrollGeometryReliable!==false
        :block.textMetrics?.scrollGeometryReliable!==false;
      const overflowsVertically=scrollGeometryReliable&&
        Number(block.contentHeight)>Number(block.clientHeight)+RECT_TOLERANCE_PX;
      const overflowsHorizontally=scrollGeometryReliable&&
        Number(block.contentWidth)>Number(block.clientWidth)+RECT_TOLERANCE_PX;
      if(["field","text","totals"].includes(block.type)){
        if(overflowsVertically)textOverflowAxes.add("height");
        if(overflowsHorizontally)textOverflowAxes.add("width");
      }
      const measuredTextOverflowAxes=Array.from(textOverflowAxes);
      if(measuredTextOverflowAxes.length){
        const criticalText=block.type==="totals"||
          (block.type==="field"&&CRITICAL_PRINT_FIELD_KEYS.has(String(block.fieldKey||"").trim().toLowerCase()));
        addWarning(warnings,{
          id:"rendered-text-overflow-"+pageNumber+"-"+block.id,
          severity:criticalText?"error":"warning",
          title:criticalText?"Critical invoice content may be clipped":"Text or totals may be clipped",
          detail:criticalText
            ?blockName+" does not fit its available "+measuredTextOverflowAxes.join(" and ")+" area on page "+pageNumber+". Printing is paused because financial or compliance information may be incomplete. Increase the element's available space or adjust its typography, then reopen Actual print."
            :blockName+" does not fit its available "+measuredTextOverflowAxes.join(" and ")+" area on page "+pageNumber+". Increase its size or adjust the text size and spacing.",
          pageNumber,
          blockId:block.id,
          blockType:block.type,
          fieldKey:block.fieldKey||null,
          axes:measuredTextOverflowAxes,
          measuredTextLength:Number(block.textMetrics?.textLength)||null,
          measuredLines:Number(block.textMetrics?.actualLines)||null,
          renderedTextBounds:block.textMetrics?.bounds||null,
          textGeometryMeasured:block.textMetrics?.measured===true,
          scrollGeometryDetected:overflowsVertically||overflowsHorizontally
        });
      }
      if(block.type==="logo"&&block.visible===true&&
        !(Array.isArray(block.images)&&block.images.length)){
        addWarning(warnings,{
          id:"missing-invoice-logo-"+pageNumber+"-"+(block.id||"logo"),
          severity:"warning",
          title:"A visible logo area has no logo image",
          detail:"The logo element on page "+pageNumber+" is visible but contains no image. Add the business logo or hide the empty logo element before printing.",
          pageNumber,
          blockId:block.id,
          blockType:block.type
        });
      }
      if(pageWidth&&pageHeight&&bounds&&
        (Number(bounds.left)<-RECT_TOLERANCE_PX||Number(bounds.top)<-RECT_TOLERANCE_PX||
         Number(bounds.right)>pageWidth+RECT_TOLERANCE_PX||Number(bounds.bottom)>pageHeight+RECT_TOLERANCE_PX)){
        addWarning(warnings,{
          id:"page-boundary-"+pageNumber+"-"+block.id,
          severity:"error",
          title:"Element extends beyond the paper",
          detail:blockName+" extends outside page "+pageNumber+". Move it inward or reduce its size.",
          pageNumber,
          blockId:block.id
        });
      }
      if(safeMarginPx&&pageWidth&&pageHeight&&bounds&&!["shape","divider"].includes(block.type)){
        const edges=[];
        if(Number(bounds.left)<safeMarginPx.left-RECT_TOLERANCE_PX)edges.push("left");
        if(Number(bounds.top)<safeMarginPx.top-RECT_TOLERANCE_PX)edges.push("top");
        if(Number(bounds.right)>pageWidth-safeMarginPx.right+RECT_TOLERANCE_PX)edges.push("right");
        if(Number(bounds.bottom)>pageHeight-safeMarginPx.bottom+RECT_TOLERANCE_PX)edges.push("bottom");
        if(edges.length){
          addWarning(warnings,{
            id:"print-margin-overflow-"+pageNumber+"-"+block.id,
            severity:"warning",
            title:"Element overlaps the printer-safe margin",
            detail:blockName+" enters the printer-safe area at the "+formatPrinterSafeMarginEdges(edges,safeMarginPx)+" on page "+pageNumber+". Move it inward by the listed clearance to reduce the risk of clipped printing.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            edges
          });
        }
      }
      (Array.isArray(block.clippedTextElements)?block.clippedTextElements:[]).forEach((clippedElement,index)=>{
        const classLabel=String(clippedElement?.className||"").trim();
        const elementLabel=classLabel?("."+classLabel.replace(/\s+/g,".")):"a nested text element";
        const axes=Array.isArray(clippedElement?.axes)?clippedElement.axes:[];
        if(!axes.length)return;
        const criticalInvoiceContent=block.type==="totals"||
          (block.type==="field"&&CRITICAL_PRINT_FIELD_KEYS.has(String(block.fieldKey||"").trim().toLowerCase()));
        addWarning(warnings,{
          id:"truncated-text-"+pageNumber+"-"+block.id+"-"+(Number(clippedElement.elementIndex)||index),
          severity:criticalInvoiceContent?"error":"warning",
          title:criticalInvoiceContent?"Critical invoice content is truncated":"Text is truncated inside its element",
          detail:criticalInvoiceContent
            ?blockName+" contains clipped invoice information inside "+elementLabel+" on page "+pageNumber+" ("+axes.join(" and ")+"). Printing is paused because customers may not see the complete financial or compliance information. Increase the available text area and reopen Actual print before printing."
            :blockName+" contains text clipped inside "+elementLabel+" on page "+pageNumber+" ("+axes.join(" and ")+"). Increase the available text area or adjust its width and line spacing so the full content is visible.",
          pageNumber,
          blockId:block.id,
          blockType:block.type,
          fieldKey:block.fieldKey||null,
          axes,
          textLength:Number(clippedElement.textLength)||null
        });
      });
      if(block.type==="blank_table"){
        const metrics=block.blankTableMetrics||{};
        const wrapper=metrics.wrapper||{};
        const tableMetrics=metrics.table||{};
        const tableScrollGeometryReliable=metrics.scrollGeometryReliable!==false;
        const wrapperWidthOverflow=tableScrollGeometryReliable&&
          Number(wrapper.scrollWidth)>Number(wrapper.clientWidth)+RECT_TOLERANCE_PX;
        const wrapperHeightOverflow=tableScrollGeometryReliable&&
          Number(wrapper.scrollHeight)>Number(wrapper.clientHeight)+RECT_TOLERANCE_PX;
        const tableWidthOverflow=tableScrollGeometryReliable&&
          Number(tableMetrics.scrollWidth)>Number(tableMetrics.clientWidth)+RECT_TOLERANCE_PX;
        const tableHeightOverflow=tableScrollGeometryReliable&&
          Number(tableMetrics.scrollHeight)>Number(tableMetrics.clientHeight)+RECT_TOLERANCE_PX;
        const overflowingBlankCells=[
          ...(Array.isArray(metrics.headerCells)?metrics.headerCells.map(cell=>({
            ...cell,
            columnLabel:String(cell?.columnLabel||cell?.text||"").trim(),
            location:"header row",
            rowNumber:null
          })):[]),
          ...(Array.isArray(metrics.rows)?metrics.rows.flatMap(row=>
            (Array.isArray(row?.cells)?row.cells:[]).map(cell=>({
              ...cell,
              location:"row "+(Number(row.rowNumber)||1),
              rowNumber:Number(row.rowNumber)||1
            }))
          ):[])
        ].filter(cell=>Array.isArray(cell?.overflowAxes)&&cell.overflowAxes.length);
        overflowingBlankCells.forEach(cell=>{
          const columnNumber=(Number(cell.columnIndex)||0)+1;
          const columnLabel=String(cell.columnLabel||"").trim();
          const columnDescription=columnLabel
            ?"column "+columnNumber+" (“"+columnLabel+"”)"
            :"column "+columnNumber;
          const rowKey=Number.isInteger(cell.rowNumber)?"row-"+cell.rowNumber:"header";
          addWarning(warnings,{
            id:"blank-table-cell-overflow-"+pageNumber+"-"+block.id+"-"+rowKey+"-column-"+columnNumber,
            severity:"warning",
            title:"Blank-table cell text may be clipped",
            detail:"The text in "+cell.location+", "+columnDescription+" of "+blockName+" extends beyond its cell on page "+pageNumber+" ("+cell.overflowAxes.join(" and ")+"). Adjust the cell width, text wrapping or row height so the full wording is visible.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            axes:cell.overflowAxes,
            columnIndex:Number(cell.columnIndex)||0,
            columnLabel:columnLabel||null,
            estimatedLines:1,
            actualLines:cell?.actualLines===null||cell?.actualLines===undefined
              ?null:Number(cell.actualLines),
            widthOverflowRatio:Number(cell?.widthOverflowRatio)||1,
            textLength:Number(cell.textLength)||null
          });
        });
        if(!overflowingBlankCells.length&&
          (overflowsVertically||overflowsHorizontally||wrapperWidthOverflow||wrapperHeightOverflow||tableWidthOverflow||tableHeightOverflow)){
          const axes=[];
          if(overflowsHorizontally||wrapperWidthOverflow||tableWidthOverflow)axes.push("width");
          if(overflowsVertically||wrapperHeightOverflow||tableHeightOverflow)axes.push("height");
          addWarning(warnings,{
            id:"blank-table-overflow-"+pageNumber+"-"+block.id,
            severity:"warning",
            title:"Blank table content may be clipped",
            detail:"The blank table exceeds its allotted "+(axes.length?axes.join(" and "):"space")+" on page "+pageNumber+". Reduce the text size, increase the table box or remove unused rows.",
            pageNumber,
            blockId:block.id,
            blockType:block.type
          });
        }
      }
      if(block.type==="items_table"&&block.tablePresent===false){
        addWarning(warnings,{
          id:"item-table-unmeasured-"+pageNumber+"-"+block.id,
          severity:"error",
          title:"Item table could not be measured",
          detail:"The item table on page "+pageNumber+" was not found in the rendered preview. Reopen the preview before printing.",
          pageNumber,
          blockId:block.id,
          blockType:block.type
        });
      }
      if(block.type==="items_table"&&pageIndex>0&&block.headerDisplay&&block.headerDisplay!=="table-header-group"){
        addWarning(warnings,{
          id:"table-header-repeat-"+pageNumber+"-"+block.id,
          severity:"warning",
          title:"Item headings may not repeat on printed pages",
          detail:"The item-table heading on page "+pageNumber+" is not configured as a repeating table header. Keep the heading row in the table header group.",
          pageNumber,
          blockId:block.id,
          blockType:block.type
        });
      }
      if(block.type==="items_table"&&overflowsHorizontally){
        addWarning(warnings,{
          id:"table-width-overflow-"+pageNumber+"-"+block.id,
          severity:"warning",
          title:"Item table may be too wide",
          detail:"The item table extends beyond its allotted width on page "+pageNumber+". Review column widths or the page orientation.",
          pageNumber,
          blockId:block.id,
          blockType:block.type
        });
      }
      if(block.type==="items_table"&&(block.headerPresent===false||block.headerVisible===false)){
        addWarning(warnings,{
          id:"table-header-missing-"+pageNumber+"-"+block.id,
          severity:"warning",
          title:block.headerPresent===false?"Item table heading is missing":"Item table heading is not visible",
          detail:(block.headerPresent===false?"The item table has no heading row on page ":"The item table heading is hidden on page ")+pageNumber+". Check the table layout.",
          pageNumber,
          blockId:block.id
        });
      }
      if(block.type==="items_table"){
        (Array.isArray(block.headerCells)?block.headerCells:[]).forEach((cell,index)=>{
          const columnNumber=(Number(cell.columnIndex)||index)+1;
          const columnLabel=String(cell?.columnLabel||"").trim();
          if(block.headerVisible===true&&cell?.fontUsageVisible===false&&columnLabel){
            addWarning(warnings,{
              id:"item-header-cell-hidden-"+pageNumber+"-"+block.id+"-column-"+columnNumber,
              severity:"warning",
              title:"An item-column heading is hidden",
              detail:"The heading for "+columnLabel+" is not visible on page "+pageNumber+". Restore this column heading so customers can identify the values in that column.",
              pageNumber,
              blockId:block.id,
              blockType:block.type,
              columnIndex:columnNumber-1,
              columnKey:String(cell?.columnKey||"")||null,
              columnLabel
            });
          }
          const axes=Array.from(new Set([
            ...(Array.isArray(cell?.cellTextMetrics?.overflowAxes)?cell.cellTextMetrics.overflowAxes:[]),
            ...(Array.isArray(cell?.rangeOverflowAxes)?cell.rangeOverflowAxes:[])
          ]));
          if(!axes.length)return;
          const overflowColumnLabel=String(cell.label||"").trim()||("column "+columnNumber);
          addWarning(warnings,{
            id:"item-header-cell-overflow-"+pageNumber+"-"+block.id+"-column-"+columnNumber,
            severity:"warning",
            title:"Item-table heading text may be clipped",
            detail:"The heading for "+overflowColumnLabel+" extends beyond its cell on page "+pageNumber+" ("+axes.join(" and ")+"). Widen the column or allow the heading to wrap so the complete label remains visible.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            columnIndex:columnNumber-1,
            columnKey:String(cell?.columnKey||"")||null,
            columnLabel:String(cell?.columnLabel||overflowColumnLabel)||overflowColumnLabel,
            estimatedLines:Number(cell?.estimatedLines)||1,
            actualLines:cell?.actualLines===null||cell?.actualLines===undefined
              ?null:Number(cell.actualLines),
            widthOverflowRatio:Number(cell?.cellTextMetrics?.widthOverflowRatio)||1,
            axes,
            textLength:Number(cell?.cellTextMetrics?.textLength)||String(cell.label||"").length||null
          });
        });
      }
      (Array.isArray(block.rows)?block.rows.filter(row=>row?.visible!==false):[]).forEach(row=>{
        const selectedFontSizePx=Number(block.fontSizePx)||0;
        const cellFontSizes=(Array.isArray(row.cells)?row.cells:[])
          .filter(cell=>cell?.fontUsageVisible!==false&&cell?.hasContent!==false)
          .map(cell=>Number(cell?.fontSizePx))
          .filter(size=>Number.isFinite(size)&&size>0);
        const renderedFontSizePx=Number(row.fontSizePx)>0
          ?Number(row.fontSizePx)
          :cellFontSizes.length?Math.min(...cellFontSizes):0;
        if(row.autoFitted===true&&selectedFontSizePx>0&&renderedFontSizePx>0&&
          renderedFontSizePx<selectedFontSizePx-0.25){
          addWarning(warnings,{
            id:"item-font-auto-fit-"+pageNumber+"-"+block.id+"-"+row.itemNumber,
            severity:"warning",
            title:"An invoice item is printed with reduced text",
            detail:"Item "+row.itemNumber+(row.label?" (“"+row.label+"”)":"")+" is rendered at "+renderedFontSizePx.toFixed(1)+" px instead of the selected "+selectedFontSizePx.toFixed(1)+" px. Auto-fit reduced this row's text size. Turn off “Auto-fit long item text” to keep the selected size and allow additional pages where needed.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:Number(row.itemNumber)||null,
            selectedFontSizePx:Number(selectedFontSizePx.toFixed(2)),
            renderedFontSizePx:Number(renderedFontSizePx.toFixed(2)),
            reductionPx:Number((selectedFontSizePx-renderedFontSizePx).toFixed(2))
          });
        }
        const rowHeight=Number(row.height)||Math.max(0,Number(row.bottom)-Number(row.top));
        const usablePageHeight=pageHeight-(safeMarginPx?(safeMarginPx.top+safeMarginPx.bottom):0);
        if(pageHeight&&rowHeight>usablePageHeight+RECT_TOLERANCE_PX){
          addWarning(warnings,{
            id:"oversized-item-row-"+pageNumber+"-"+block.id+"-"+row.itemNumber,
            severity:"error",
            title:"An item row cannot fit on a page",
            detail:"Item "+row.itemNumber+(row.label?" (\u201c"+row.label+"\u201d)":"")+" is taller than the usable page area. Shorten its content, reduce its row text size or split the description across separate fields before printing.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:row.itemNumber,
            rowHeight,
            usablePageHeight
          });
        }
        const overflowingItemCells=(Array.isArray(row.cells)?row.cells:[])
          .filter(cell=>cell?.fontUsageVisible!==false&&cell?.hasContent!==false)
          .map((cell,index)=>({
          cell,
          index,
          axes:Array.from(new Set([
            ...(Array.isArray(cell?.cellTextMetrics?.overflowAxes)?cell.cellTextMetrics.overflowAxes:[]),
            ...(Array.isArray(cell?.rangeOverflowAxes)?cell.rangeOverflowAxes:[])
          ]))
        })).filter(item=>item.axes.length);
        overflowingItemCells.forEach(({cell,index,axes})=>{
          const columnNumber=(Number(cell.columnIndex)||index)+1;
          const columnLabel=String(cell.columnLabel||cell.columnKey||"").trim()||("column "+columnNumber);
          addWarning(warnings,{
            id:"item-cell-overflow-"+pageNumber+"-"+block.id+"-"+row.itemNumber+"-column-"+columnNumber,
            severity:"error",
            title:"An item cell is clipped",
            detail:"Item "+row.itemNumber+" has text extending beyond the "+columnLabel+" cell on page "+pageNumber+" ("+axes.join(" and ")+"). Widen the affected column, allow the text to wrap or increase the row height.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:row.itemNumber,
            columnIndex:columnNumber-1,
            columnKey:String(cell?.columnKey||"")||null,
            columnLabel:String(cell?.columnLabel||"")||null,
            axes,
            textLength:Number(cell?.cellTextMetrics?.textLength)||Number(cell?.textLength)||null,
            estimatedLines:Number.isFinite(Number(cell?.estimatedLines))?Number(cell.estimatedLines):null,
            actualLines:Number.isFinite(Number(cell?.actualLines))?Number(cell.actualLines):null,
            widthOverflowRatio:Number(cell?.cellTextMetrics?.widthOverflowRatio)||1
          });
        });
        if(Array.isArray(row.cellOverflowAxes)&&row.cellOverflowAxes.length&&!overflowingItemCells.length){
          addWarning(warnings,{
            id:"item-cell-overflow-"+pageNumber+"-"+block.id+"-"+row.itemNumber,
            severity:"error",
            title:"An item cell is clipped",
            detail:"Item "+row.itemNumber+" has cell content overflowing its "+row.cellOverflowAxes.join(" and ")+" on page "+pageNumber+". Widen the affected column or shorten the cell text.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:row.itemNumber,
            axes:row.cellOverflowAxes
          });
        }
        const pageKeepTogetherValues=[row.breakInside,row.pageBreakInside]
          .map(value=>String(value||"").trim().toLowerCase())
          .filter(Boolean);
        const hasPageKeepTogether=pageKeepTogetherValues.some(value=>
          value==="avoid"||value==="avoid-page"
        );
        if(!hasPageKeepTogether){
          addWarning(warnings,{
            id:"item-row-break-"+pageNumber+"-"+block.id+"-"+row.itemNumber,
            severity:"warning",
            title:"An item row may split across printed pages",
            detail:"Item "+row.itemNumber+" does not have a verified page keep-together rule. Set break-inside: avoid (or page-break-inside: avoid) on item rows so a line item stays on one page.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:Number(row.itemNumber)||null,
            breakInside:pageKeepTogetherValues[0]||"auto",
            pageBreakInside:pageKeepTogetherValues[1]||"auto"
          });
        }
        if(row.geometryAvailable===false){
          addWarning(warnings,{
            id:"item-row-unmeasured-"+pageNumber+"-"+block.id+"-"+row.itemNumber,
            severity:"error",
            title:"An invoice item row cannot be measured",
            detail:"Item "+row.itemNumber+" has no measurable row bounds in the actual preview. Its text fit, page position and clipping cannot be verified, so printing is paused until the item is visible and the preview can measure it.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:row.itemNumber
          });
          return;
        }
        if(bounds&&Number(row.bottom)>Number(bounds.bottom)+RECT_TOLERANCE_PX){
          const itemName=String(row.label||"").trim();
          addWarning(warnings,{
            id:"row-overflow-"+pageNumber+"-"+block.id+"-"+row.itemNumber,
            severity:"error",
            title:"An item row exceeds the table area",
            detail:"Item "+row.itemNumber+(itemName?" (“"+itemName+"”)":"")+" extends past the item table on page "+pageNumber+". Make the table taller, reduce its text size or widen the description column.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:row.itemNumber
          });
        }
        if(safeMarginPx&&pageHeight&&(Number(row.top)<safeMarginPx.top-RECT_TOLERANCE_PX||Number(row.bottom)>pageHeight-safeMarginPx.bottom+RECT_TOLERANCE_PX)){
          const marginEdges=[];
          if(Number(row.top)<safeMarginPx.top-RECT_TOLERANCE_PX)marginEdges.push("top");
          if(Number(row.bottom)>pageHeight-safeMarginPx.bottom+RECT_TOLERANCE_PX)marginEdges.push("bottom");
          addWarning(warnings,{
            id:"item-row-margin-"+pageNumber+"-"+block.id+"-"+row.itemNumber,
            severity:"warning",
            title:"An item row enters the printer-safe margin",
            detail:"Item "+row.itemNumber+" is too close to the "+marginEdges.join(" or ")+" edge on page "+pageNumber+". Adjust the table or page margins.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:row.itemNumber,
            edges:marginEdges
          });
        }
        if(pageHeight&&Number(row.bottom)>pageHeight+RECT_TOLERANCE_PX){
          addWarning(warnings,{
            id:"row-page-overflow-"+pageNumber+"-"+block.id+"-"+row.itemNumber,
            severity:"error",
            title:"An item row extends beyond the page",
            detail:"Item "+row.itemNumber+" extends beyond the paper on page "+pageNumber+". Adjust the table or page layout.",
            pageNumber,
            blockId:block.id,
            blockType:block.type,
            itemNumber:row.itemNumber
          });
        }
      });
      (Array.isArray(block.images)?block.images:[]).forEach((image,imageIndex)=>{
        addLowResolutionImageWarning(warnings,image,{
          id:"low-resolution-image-"+pageNumber+"-"+block.id+"-"+imageIndex,
          pageNumber,
          blockId:block.id,
          label:image?.alt||blockName
        });
        if(image?.rendered!==false&&(image.sourceMissing||image.broken||image.incomplete)){
          const confirmedMissing=Boolean(image.sourceMissing||image.broken);
          const missingSource=Boolean(image.sourceMissing);
          const imageName=image.alt||blockName;
          const required=Boolean(image.required);
          addWarning(warnings,{
            id:(missingSource?"missing-image-source-":image.broken?"broken-image-":"incomplete-image-")+pageNumber+"-"+block.id+"-"+imageIndex,
            severity:confirmedMissing&&!required?"warning":"error",
            title:missingSource
              ?required?"A required image has no source":"An optional image has no source"
              :image.broken
                ?required?"A required image could not be loaded":"An optional image could not be loaded"
                :"An image is still loading",
            detail:missingSource
              ?required
                ?"Required artwork (“"+imageName+"”) has no image source on page "+pageNumber+". Restore the image or re-add it before printing."
                :"Optional artwork (“"+imageName+"”) has no image source on page "+pageNumber+". Printing can continue without it; add the image again when it is needed."
              :image.broken
                ?required
                  ?"Required artwork (“"+imageName+"”) failed to load on page "+pageNumber+". Printing is blocked until the image is restored or re-added."
                  :"Optional artwork (“"+imageName+"”) failed to load on page "+pageNumber+". Printing can continue without it; restore the source only when this artwork is needed."
                :"Artwork (“"+imageName+"”) is still loading on page "+pageNumber+". Printing is paused until the image finishes loading; recheck the actual print preview before continuing.",
            pageNumber,
            blockId:block.id,
            imageWidth:image.naturalWidth||0,
            imageHeight:image.naturalHeight||0
          });
        }
      });
    });
    itemTables.forEach(table=>{
      auditInvoiceTableHeaderHeight(table,page,pageNumber,warnings);
      auditInvoiceItemRowGeometry(table,pageNumber,warnings);
      auditInvoiceRowsAgainstClosingBlocks(table,renderedPageBlocks,pageNumber,page,warnings);
      auditInvoiceTableFormatting(table,pageNumber,warnings);
    });
    if(itemTables.length>1){
      addWarning(warnings,{
        id:"multiple-item-tables-"+pageNumber,
        severity:"warning",
        title:"More than one item table appears on this page",
        detail:"Multiple item-table elements are visible on page "+pageNumber+". Check that items are not duplicated.",
        pageNumber
      });
    }
  });

  const tablesWithHeaders=pages.flatMap((page,pageIndex)=>
    getRenderedInvoiceBlocks(page)
      .filter(block=>block.type==="items_table"&&Array.isArray(block.headerLabels)&&block.headerLabels.length>0)
      .map(block=>({pageIndex,pageNumber:Number(page.pageNumber)||pageIndex+1,pageWidth:Number(page.width)||null,block,labels:block.headerLabels}))
  );
  const firstTableHeader=tablesWithHeaders[0];
  if(firstTableHeader){
    tablesWithHeaders.slice(1).forEach(table=>{
      if(table.pageIndex<=firstTableHeader.pageIndex)return;
      if(table.labels.length===firstTableHeader.labels.length&&table.labels.every((label,index)=>label===firstTableHeader.labels[index]))return;
      addWarning(warnings,{
        id:"continuation-heading-mismatch-"+table.pageNumber+"-"+table.block.id,
        severity:"warning",
        title:"Continuation-page headings do not match",
        detail:"The item-table column headings on page "+table.pageNumber+" differ from the first item-table page. Check that continuation pages repeat the same columns in the same order.",
        pageNumber:table.pageNumber,
        blockId:table.block.id,
        blockType:table.block.type
      });
    });
  }
  auditInvoiceContinuationTableConsistency(tablesWithHeaders,warnings);

  const anyItemTable=pages.some(page=>getRenderedInvoiceBlocks(page).some(block=>block.type==="items_table"));
  const invoiceHasRenderedItemRows=pages.some(candidate=>
    getRenderedInvoiceBlocks(candidate).some(block=>
      block.type==="items_table"&&Array.isArray(block.rows)&&block.rows.some(row=>row?.visible!==false)
    )
  );
  if(anyItemTable){
    const seen=new Set();
    let nextExpected=1;
    pages.forEach((page,pageIndex)=>{
      const pageNumber=Number(page.pageNumber)||pageIndex+1;
      const tables=getRenderedInvoiceBlocks(page).filter(block=>block.type==="items_table");
      tables.forEach(table=>{
        const rows=(Array.isArray(table.rows)?table.rows:[]).filter(row=>row?.visible!==false);
        if(!rows.length&&page.closingOnly!==true&&invoiceHasRenderedItemRows){
          addWarning(warnings,{
            id:"empty-item-table-page-"+pageNumber+"-"+table.id,
            severity:"error",
            title:"An unexpected item-table page is empty",
            detail:"The item table on page "+pageNumber+" has no item rows, even though invoice items appear on other pages. This can leave a heading-only or blank page in the printed invoice. Correct the page break and run Actual print again before printing.",
            pageNumber,
            blockId:table.id
          });
        }
        rows.forEach(row=>{
          const itemNumber=Number(row.itemNumber);
          if(!Number.isFinite(itemNumber)||itemNumber<=0)return;
          if(seen.has(itemNumber)){
            addWarning(warnings,{
              id:"duplicate-item-number-"+pageNumber+"-"+table.id+"-"+itemNumber,
              severity:"error",
              title:"An invoice item is repeated",
              detail:"Item "+itemNumber+" appears more than once across the printed pages. Check pagination before printing.",
              pageNumber,
              blockId:table.id,
              itemNumber
            });
            return;
          }
          if(itemNumber!==nextExpected){
            addWarning(warnings,{
              id:"item-sequence-"+pageNumber+"-"+table.id+"-"+itemNumber,
              severity:"error",
              title:"Invoice item numbers are missing or out of order",
              detail:"The next expected item is "+nextExpected+", but item "+itemNumber+" appears on page "+pageNumber+". Printed item rows must stay in the same sequence as the saved invoice; correct the page breaks before printing.",
              pageNumber,
              blockId:table.id,
              itemNumber,
              expectedItemNumber:nextExpected,
              sequenceIssue:itemNumber>nextExpected?"missing-before":"out-of-order"
            });
          }
          seen.add(itemNumber);
          nextExpected=itemNumber+1;
        });
      });
    });
  }
  const pageLayouts=pages.map((page,index)=>{
    const blocks=getRenderedInvoiceBlocks(page);
    const itemTables=blocks.filter(block=>block.type==="items_table");
    const measuredItemCount=itemTables.reduce((sum,block)=>sum+
      (Array.isArray(block.rows)?block.rows.filter(row=>row?.visible!==false).length:0),0);
    const itemCount=page.itemCount===null||page.itemCount===undefined?measuredItemCount:Math.max(0,Number(page.itemCount)||0);
    const itemTable=itemTables[0];
    const rows=getInvoiceTableLayoutRows(itemTable);
    const rowsFullyMeasured=rows.length>0&&rows.every(row=>
      Number.isFinite(Number(row.height))&&Number(row.height)>0
    );
    const renderedItemHeightMm=rowsFullyMeasured
      ?Number((rows.reduce((sum,row)=>sum+Number(row.height),0)*25.4/96).toFixed(2))
      :null;
    const itemCapacityMm=page.itemCapacityMm===null||page.itemCapacityMm===undefined?null:Number(page.itemCapacityMm);
    const itemSpaceUsedPercent=renderedItemHeightMm!==null&&Number.isFinite(itemCapacityMm)&&itemCapacityMm>0
      ?Math.round(renderedItemHeightMm/itemCapacityMm*100)
      :null;
    const firstItemNumber=Number(page.firstItemNumber);
    const lastItemNumber=Number(page.lastItemNumber);
    const hasItemRange=Number.isInteger(firstItemNumber)&&firstItemNumber>0&&
      Number.isInteger(lastItemNumber)&&lastItemNumber>=firstItemNumber;
    const pageNumber=Number(page.pageNumber)||index+1;
    const previewWidthPx=Number(page.width)>0?Number(page.width):null;
    const previewHeightPx=Number(page.height)>0?Number(page.height):null;
    const printGeometry=getEffectivePrintGeometry(page);
    const printWidthPx=printGeometry.widthDeclared?Number(printGeometry.widthPx):previewWidthPx;
    const printHeightPx=printGeometry.heightDeclared?Number(printGeometry.heightPx):previewHeightPx;
    const printDimensionsMeasurable=Number.isFinite(printWidthPx)&&Number.isFinite(printHeightPx)&&
      printWidthPx>0&&printHeightPx>0;
    const printDimensionsMatch=printDimensionsMeasurable&&previewWidthPx!==null&&previewHeightPx!==null
      ?matchesPageDimension(printWidthPx,previewWidthPx)&&
        matchesPageDimension(printHeightPx,previewHeightPx)
      :null;
    const pageNumberLabel=page.pageNumberLabel||{};
    const pageNumberLabelChecked=pageNumberLabel.measured===true;
    const pageNumberLabelCorrect=pageNumberLabelChecked&&pageNumberLabel.visible===true&&
      Number(pageNumberLabel.pageNumber)===pageNumber&&Number(pageNumberLabel.totalPages)===pages.length;
    const badgeBounds=pageNumberLabel.bounds||{};
    const pageNumberBadgePositionChecked=pageNumberLabelChecked&&pageNumberLabel.source==="badge"&&
      ["left","top","right","bottom"].every(key=>Number.isFinite(Number(badgeBounds[key])));
    const pageNumberBadgePositionSafe=pageNumberBadgePositionChecked&&
      !warnings.some(issue=>Number(issue?.pageNumber)===pageNumber&&
        String(issue?.id||"").startsWith("page-number-badge-"));
    const continuationCaption=page.continuationCaption||{};
    const continuationCaptionChecked=page.isContinuation===true&&
      continuationCaption.measured===true;
    const continuationCaptionCorrect=continuationCaptionChecked&&continuationCaption.visible===true&&
      continuationCaption.containsContinuation===true;
    return {
      pageNumber,
      itemCount,
      previewWidthPx,
      previewHeightPx,
      printWidthPx:printDimensionsMeasurable?Number(printWidthPx.toFixed(2)):null,
      printHeightPx:printDimensionsMeasurable?Number(printHeightPx.toFixed(2)):null,
      printDimensionsMatch,
      printScaleSafe:!(
        (printGeometry.transformDeclared&&printGeometry.transformNonIdentity)||
        (printGeometry.translateDeclared&&printGeometry.translateNonIdentity)||
        (printGeometry.rotateDeclared&&printGeometry.rotateNonIdentity)||
        (printGeometry.scaleDeclared&&printGeometry.scaleNonIdentity)||
        (printGeometry.zoomDeclared&&printGeometry.zoomNonIdentity)
      ),
      ...(hasItemRange?{firstItemNumber,lastItemNumber}:{}),
      itemCapacityMm:Number.isFinite(itemCapacityMm)?itemCapacityMm:null,
      renderedItemHeightMm,
      itemSpaceUsedPercent,
      reservedClosingSpaceMm:Math.max(0,Number(page.reservedClosingSpaceMm)||0),
      closingOnly:Boolean(page.closingOnly),
      expandedTableForItem:Boolean(page.expandedTableForItem),
      ...(pageNumberLabelChecked?{
        pageNumberLabelChecked:true,
        pageNumberLabelCorrect,
        pageNumberLabelText:String(pageNumberLabel.text||"")
      }:{}),
      ...(pageNumberBadgePositionChecked?{
        pageNumberBadgePositionChecked:true,
        pageNumberBadgePositionSafe
      }:{}),
      ...(continuationCaptionChecked?{
        continuationCaptionChecked:true,
        continuationCaptionCorrect
      }:{})
    };
  });
  return {pageCount:pages.length,expectedPageCount,expectedInvoiceItemCount,renderedInvoiceItemCount,warnings,hasErrors:warnings.some(warning=>warning.severity==="error"),pageLayouts};
}

export function checkRenderedInvoiceDocument(documentRef,expectedPage={}){
  return analyzeRenderedInvoiceMetrics(measureRenderedInvoiceDocument(documentRef),expectedPage);
}
