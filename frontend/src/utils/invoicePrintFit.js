const PAGE_DIMENSIONS_MM={A4:{width:210,height:297},A5:{width:148,height:210},Letter:{width:215.9,height:279.4}};
const isValidMarginValue=value=>value===null||
 (typeof value==="number"&&Number.isFinite(value))||
 (typeof value==="string"&&Boolean(value.trim())&&Number.isFinite(Number(value)));
const safeMm=value=>{
 if(value===null||value===undefined||(typeof value==="string"&&!value.trim()))return 0;
 if(typeof value!=="number"&&typeof value!=="string")return 0;
 const numeric=Number(value);
 return Math.max(0,Math.min(25,Number.isFinite(numeric)?numeric:0));
};
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
export function getInvoicePrintGeometry(pageSize="A4",orientation="portrait",printMargins={}){
 const sourceMargins=printMargins&&typeof printMargins==="object"&&!Array.isArray(printMargins)?printMargins:{};
 const base=PAGE_DIMENSIONS_MM[pageSize]||PAGE_DIMENSIONS_MM.A4,landscape=orientation==="landscape";
 const widthMm=landscape?base.height:base.width,heightMm=landscape?base.width:base.height;
 const margins={top:safeMm(sourceMargins.top),right:safeMm(sourceMargins.right),bottom:safeMm(sourceMargins.bottom),left:safeMm(sourceMargins.left)};
 return {widthMm,heightMm,margins,contentWidthMm:Math.max(1,widthMm-margins.left-margins.right),contentHeightMm:Math.max(1,heightMm-margins.top-margins.bottom)};
}
export function getInvoicePrintableAreaInset(pageSize="A4",orientation="portrait",printMargins={}){
 const {widthMm,heightMm,margins}=getInvoicePrintGeometry(pageSize,orientation,printMargins);
 return {
  top:(margins.top/heightMm*100).toFixed(4)+"%",
  right:(margins.right/widthMm*100).toFixed(4)+"%",
  bottom:(margins.bottom/heightMm*100).toFixed(4)+"%",
  left:(margins.left/widthMm*100).toFixed(4)+"%"
 };
}
export function isInvoiceBlockWithinPrintableArea(block={},tolerance=0.001){
 const x=Number(block?.x),y=Number(block?.y),width=Number(block?.w),height=Number(block?.h);
 const allowed=Number.isFinite(Number(tolerance))?Math.max(0,Number(tolerance)):0.001;
 return [x,y,width,height].every(Number.isFinite)&&width>0&&height>0&&
  x>=-allowed&&y>=-allowed&&x+width<=100+allowed&&y+height<=100+allowed;
}
const FULL_WIDTH_SCRIPT=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Devanagari}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const MEDIUM_WIDTH_SCRIPT=/[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Cyrillic}\p{Script=Greek}]/u;
// Count visible grapheme clusters rather than Unicode code points. Emoji joined with
// zero-width joiners (and other multi-code-point symbols) occupy one visual cell.
const graphemeSegmenter=typeof Intl!=="undefined"&&typeof Intl.Segmenter==="function"
 ?new Intl.Segmenter(undefined,{granularity:"grapheme"})
 :null;
const isGraphemeExtension=char=>/[\p{Mark}]|\p{Emoji_Modifier}|[\u{E0020}-\u{E007F}]/u.test(char);
const isRegionalIndicator=char=>/\p{Regional_Indicator}/u.test(char);
function splitGraphemesFallback(value){
 const characters=Array.from(value),clusters=[];
 for(let index=0;index<characters.length;index+=1){
  let cluster=characters[index];
  if(cluster==="\r"&&characters[index+1]==="\n")cluster+=characters[++index];
  if(isRegionalIndicator(cluster)&&isRegionalIndicator(characters[index+1]||""))cluster+=characters[++index];
  const appendExtensions=()=>{
   while(index+1<characters.length&&isGraphemeExtension(characters[index+1]))cluster+=characters[++index];
  };
  appendExtensions();
  while(characters[index+1]==="\u200d"&&index+2<characters.length){
   cluster+=characters[++index];
   cluster+=characters[++index];
   appendExtensions();
  }
  clusters.push(cluster);
 }
 return clusters;
}
export function segmentInvoiceTextGraphemes(value,segmenter=graphemeSegmenter){
 const text=String(value??"");
 return segmenter
  ?Array.from(segmenter.segment(text),part=>part.segment)
  :splitGraphemesFallback(text);
}

const CJK_LINE_BREAK_SCRIPT=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const CJK_LINE_BREAK_GRAPHEME=/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{P}\p{M}\p{N}]+$/u;
function canWrapLongWordAtGraphemeBoundaries(value){
 const graphemes=segmentInvoiceTextGraphemes(value);
 return graphemes.length>1&&CJK_LINE_BREAK_SCRIPT.test(value)&&
  graphemes.every(grapheme=>CJK_LINE_BREAK_GRAPHEME.test(grapheme));
}
function hasUnbrokenWordOverflow(value,maxUnits,letterSpacingUnits=0){
 return String(value??"").split(/\r?\n/u).some(paragraph=>
  paragraph.trim().split(/\s+/u).filter(Boolean).some(word=>{
   if(canWrapLongWordAtGraphemeBoundaries(word))return false;
   const units=segmentInvoiceTextGraphemes(word).reduce((sum,grapheme)=>
    sum+Math.max(0,charUnit(grapheme)+letterSpacingUnits),0);
   return units>maxUnits+0.05;
  })
 );
}
// Width is estimated for the whole grapheme. Marks and joiners must not erase the
// visible base character, and flag pairs / keycaps occupy one full visual cell.
const charUnit=grapheme=>{
 const text=String(grapheme??""),characters=Array.from(text);
 if(!characters.length)return 0;
 if(/\p{Extended_Pictographic}/u.test(text)||/\u20e3/u.test(text))return 1;
 const regionalIndicators=characters.filter(isRegionalIndicator).length;
 if(regionalIndicators>=2)return 1;
 if(regionalIndicators===1)return 0.5;
 const visibleCharacters=characters.filter(character=>!isGraphemeExtension(character)&&character!=="\u200d");
 if(!visibleCharacters.length)return 0;
 return Math.max(...visibleCharacters.map(character=>{
  if(/\s/u.test(character))return 0.3;
  if(/[ilI.,'’!|:;]/u.test(character))return 0.28;
  if(/[MW@%₹#&]/u.test(character))return 0.82;
  if(FULL_WIDTH_SCRIPT.test(character))return 0.95;
  if(MEDIUM_WIDTH_SCRIPT.test(character))return 0.78;
  return 0.52;
 }));
};
function estimateLineCount(value,maxUnits,letterSpacingUnits=0){
 let total=0;
 String(value??"").split(/\r?\n/u).forEach(paragraph=>{
  const words=paragraph.trim().split(/\s+/u).filter(Boolean);
  if(!words.length){total+=1;return;}
  let used=0;
  words.forEach(word=>{
   const units=segmentInvoiceTextGraphemes(word).reduce((sum,char)=>sum+Math.max(0,charUnit(char)+letterSpacingUnits),0),gap=used?0.3:0;
   if(used&&used+gap+units>maxUnits){total+=1;used=0;}
   if(units>maxUnits){const lines=Math.ceil(units/maxUnits);total+=Math.max(0,lines-1);used=units-(lines-1)*maxUnits;}
   else used+=(used?0.3:0)+units;
  });
  total+=1;
 });
 return Math.max(1,total);
}
function normalizeTextTransform(value,transform){
 const text=String(value??"");
 if(transform==="uppercase")return text.toLocaleUpperCase();
 if(transform==="lowercase")return text.toLocaleLowerCase();
 if(transform==="capitalize")return text.replace(/(^|[\s\p{P}])(\p{L})/gu,parts=>parts[1]+parts[2].toLocaleUpperCase());
 return text;
}
let cachedCanvasMeasurementContext;
let canvasMeasurementContextResolved=false;

function getCanvasMeasurementContext(){
 if(canvasMeasurementContextResolved)return cachedCanvasMeasurementContext;
 canvasMeasurementContextResolved=true;
 try{
  if(typeof document!=="undefined"&&typeof document.createElement==="function"){
   cachedCanvasMeasurementContext=document.createElement("canvas").getContext("2d");
  }
  if(!cachedCanvasMeasurementContext&&typeof OffscreenCanvas==="function"){
   cachedCanvasMeasurementContext=new OffscreenCanvas(1,1).getContext("2d");
  }
 }catch{
  cachedCanvasMeasurementContext=null;
 }
 return cachedCanvasMeasurementContext;
}

function estimateLineCountWithCanvas(value,maxWidth,context,letterSpacing=0){
 if(!context||typeof context.measureText!=="function"||!Number.isFinite(maxWidth)||maxWidth<=0)return null;
 let requiredLines=0;
 let horizontalOverflow=false;
 const measure=text=>{
  const metrics=context.measureText(text);
  const width=Number(metrics?.width);
  if(!Number.isFinite(width)||width<0)return null;
  const graphemeCount=segmentInvoiceTextGraphemes(text).length;
  return Math.max(0,width+Math.max(0,graphemeCount-1)*letterSpacing);
 };
 for(const paragraph of String(value??"").split(/\r?\n/u)){
  const words=paragraph.trim().split(/\s+/u).filter(Boolean);
  if(!words.length){
   requiredLines+=1;
   continue;
  }
  let lineWidth=0;
  let lineHasContent=false;
  for(const word of words){
   const wordWidth=measure(word);
   if(wordWidth===null)return null;
   const gapWidth=lineHasContent?measure(" "):0;
   if(gapWidth===null)return null;
   if(wordWidth<=maxWidth+0.05){
    if(lineHasContent&&lineWidth+gapWidth+wordWidth>maxWidth+0.05){
     requiredLines+=1;
     lineWidth=wordWidth;
    }else{
     lineWidth+=gapWidth+wordWidth;
    }
    lineHasContent=true;
    continue;
   }
   if(lineHasContent){
    requiredLines+=1;
    lineWidth=0;
    lineHasContent=false;
   }
   if(!canWrapLongWordAtGraphemeBoundaries(word)){
    requiredLines+=1;
    horizontalOverflow=true;
    continue;
   }
   for(const grapheme of segmentInvoiceTextGraphemes(word)){
    const graphemeWidth=measure(grapheme);
    if(graphemeWidth===null)return null;
    if(graphemeWidth>maxWidth+0.05){
     if(lineHasContent){
      requiredLines+=1;
      lineWidth=0;
      lineHasContent=false;
     }
     requiredLines+=1;
     horizontalOverflow=true;
     continue;
    }
    const spacing=lineHasContent?letterSpacing:0;
    if(lineHasContent&&lineWidth+spacing+graphemeWidth>maxWidth+0.05){
     requiredLines+=1;
     lineWidth=0;
     lineHasContent=false;
    }
    lineWidth=Math.max(0,lineWidth+(lineHasContent?letterSpacing:0)+graphemeWidth);
    lineHasContent=true;
   }
  }
  if(lineHasContent)requiredLines+=1;
 }
 return {requiredLines:Math.max(1,requiredLines),horizontalOverflow};
}

function measureTextFit(block,value,geometry,fontSize,measurementContext){
 const widthPx=geometry.contentWidthMm*Math.max(0,Number(block.w)||0)/100*96/25.4-2*(Number(block.padding)||0);
 const heightPx=geometry.contentHeightMm*Math.max(0,Number(block.h)||0)/100*96/25.4-2*(Number(block.padding)||0);
 const lineHeight=clamp(Number(block.lineHeight)||1.25,1,2.5);
 const letterSpacing=Number.isFinite(Number(block.letterSpacing))?Number(block.letterSpacing):0;
 const maxUnits=Math.max(0.5,(widthPx/Math.max(1,fontSize))*0.96);
 const availableLines=Math.max(0,(heightPx/(Math.max(1,fontSize)*lineHeight))*0.98);
 const context=measurementContext||null;
 let canvasMetrics=null;
 if(context&&widthPx>0){
  const fontFamily=String(block.fontFamily||"Arial, sans-serif").trim()||"Arial, sans-serif";
  const fontWeight=String(block.fontWeight||(block.bold?"700":"400")).trim()||"400";
  const fontStyle=String(block.fontStyle||(block.italic?"italic":"normal")).trim()||"normal";
  const fontSpec=[fontStyle,fontWeight,String(fontSize)+"px",fontFamily].join(" ");
  const fonts=typeof document!=="undefined"?document.fonts:null;
  const fontsReady=!fonts||(
   fonts.status!=="loading"&&
   (typeof fonts.check!=="function"||fonts.check(fontSpec))
  );
  if(fontsReady){
   const previousFont=context.font;
   const previousDirection=context.direction;
   try{
    context.font=fontSpec;
    const direction=String(block.direction||"").toLowerCase();
    if(["ltr","rtl","inherit"].includes(direction)&&"direction" in context)context.direction=direction;
    if(String(context.font||"").includes(String(fontSize)+"px")){
     canvasMetrics=estimateLineCountWithCanvas(value,widthPx,context,letterSpacing);
    }
   }catch{
    canvasMetrics=null;
   }finally{
    if(previousFont!==undefined)context.font=previousFont;
    if(previousDirection!==undefined)context.direction=previousDirection;
   }
  }
 }
 if(canvasMetrics){
  return {
   requiredLines:canvasMetrics.requiredLines,
   availableLines,
   fits:!canvasMetrics.horizontalOverflow&&canvasMetrics.requiredLines<=availableLines+0.05,
   measurementMethod:"browser-canvas",
   horizontalOverflow:canvasMetrics.horizontalOverflow
  };
 }
 const letterSpacingUnits=letterSpacing/Math.max(1,fontSize);
 const requiredLines=estimateLineCount(value,maxUnits,letterSpacingUnits);
 const horizontalOverflow=hasUnbrokenWordOverflow(value,maxUnits,letterSpacingUnits);
 return {
  requiredLines,
  availableLines,
  fits:!horizontalOverflow&&requiredLines<=availableLines+0.05,
  measurementMethod:"grapheme-estimate",
  horizontalOverflow
 };
}
export function estimateInvoiceTextOverflow(blocks=[],values={},options={}){
 const geometry=getInvoicePrintGeometry(options.pageSize,options.orientation,options.printMargins),warnings=[];
 const measurementContext=options.measurementContext===false?null:
  (options.measurementContext||getCanvasMeasurementContext());
 (Array.isArray(blocks)?blocks:[]).forEach(block=>{
  if(!block||block.visible===false||!["field","text"].includes(block.type))return;
  let value=block.type==="text"?(block.text||block.label):(values[block.fieldKey]??"");
  if(value===null||value===undefined||String(value).trim()==="")return;
  if(block.type==="field"&&block.label&&block.showLabel!==false)value=block.label+": "+value;
  value=normalizeTextTransform(value,block.textTransform);
  const fontSize=Math.max(6,Math.min(48,Number(block.fontSize)||10));
  const current=measureTextFit(block,value,geometry,fontSize,measurementContext);
  if(!current.horizontalOverflow&&current.requiredLines<=current.availableLines+0.25)return;
  let suggestedFontSize=null;
  for(let candidate=Math.floor((fontSize-0.25)*4)/4;candidate>=6;candidate=Math.round((candidate-0.25)*100)/100){
   if(measureTextFit(block,value,geometry,candidate,measurementContext).fits){
    suggestedFontSize=Number(candidate.toFixed(2));
    break;
   }
  }
  const label=block.label||block.fieldKey||"Text";
  const suggestion=suggestedFontSize
   ?" A text size of "+suggestedFontSize+" px is estimated to fit; apply it and recheck the actual print preview."
   :current.horizontalOverflow
    ?" Even at the 6 px minimum, a word or glyph remains wider than the available line. Widen the text box or shorten the unbroken text."
    :" Even at the 6 px minimum, the estimated text does not fit. Increase the box or shorten the content.";
  const detail=current.horizontalOverflow
   ?label+" is estimated to need "+current.requiredLines+" lines, but a word or glyph is wider than the available line and may be clipped horizontally."+suggestion
   :label+" is estimated to need "+current.requiredLines+" lines; its box fits about "+current.availableLines.toFixed(1)+"."+suggestion;
  warnings.push({
   id:"text-overflow-"+(block.id||block.fieldKey||"block"),
   severity:"warning",
   title:"Text may overflow its box",
   detail,
   axes:current.horizontalOverflow?["width"]:["height"],
   fixable:Boolean(suggestedFontSize),
   fixAction:suggestedFontSize?"fit-text":undefined,
   suggestedFontSize,
   measurementMethod:current.measurementMethod,
   blockId:block.id
  });
 });
 return warnings;
}
const PRINT_SAFE_MARGIN_MM=4;
export function getInvoiceMarginWarnings(pageSize,orientation,printMargins={}){
 const sourceMargins=printMargins&&typeof printMargins==="object"&&!Array.isArray(printMargins)?printMargins:{};
 const geometry=getInvoicePrintGeometry(pageSize,orientation,sourceMargins);
 const keys=["top","right","bottom","left"];
 const invalid=keys.filter(key=>sourceMargins[key]!==undefined&&(
  !isValidMarginValue(sourceMargins[key])||
  (sourceMargins[key]!==null&&(Number(sourceMargins[key])<0||Number(sourceMargins[key])>25))
 ));
 const warnings=[];
 if(!Object.prototype.hasOwnProperty.call(PAGE_DIMENSIONS_MM,pageSize)){
  warnings.push({severity:"warning",id:"unsupported-paper-size",title:"Paper size is not supported",detail:"The selected paper size is not A4, A5 or Letter. The preview uses A4 dimensions until a supported size is selected.",fixable:false});
 }
 if(!["portrait","landscape"].includes(orientation)){
  warnings.push({severity:"warning",id:"unsupported-page-orientation",title:"Page orientation is not supported",detail:"Choose Portrait or Landscape so the preview and printed page use the same orientation.",fixable:false});
 }
 if(invalid.length){
  const normalizedMargins=Object.fromEntries(keys.map(key=>[key,safeMm(sourceMargins[key])]));
  warnings.push({severity:"warning",id:"invalid-print-margin",title:"One or more margin values are outside the allowed range",detail:"The "+invalid.join(", ")+" margin values must be between 0 and 25 mm. Apply the normalized values to make the saved settings and measured preview agree.",fixable:true,fixAction:"normalize-print-margins",normalizedMargins});
 }
 const belowSafe=keys.filter(key=>geometry.margins[key]<PRINT_SAFE_MARGIN_MM);
 if(belowSafe.length){
  const labels={top:"Top",right:"Right",bottom:"Bottom",left:"Left"};
  warnings.push({severity:"warning",id:"printer-safe-margin",title:"Some margins are below 4 mm",detail:belowSafe.map(key=>labels[key]).join(", ")+" margin"+(belowSafe.length===1?" is":"s are")+" below a common printer-safe distance. Content near these edges may be clipped on printers that cannot print borderlessly.",fixable:true,fixAction:"set-printer-safe-margins",recommendedMargins:Object.fromEntries(keys.map(key=>[key,Math.max(PRINT_SAFE_MARGIN_MM,geometry.margins[key])]))});
 }
 if(geometry.contentWidthMm/geometry.widthMm<0.68||geometry.contentHeightMm/geometry.heightMm<0.68){
  warnings.push({severity:"warning",id:"large-print-margins",title:"Print margins are very large",detail:"The printable area is unusually small. Reduce the margins or check the selected paper size.",fixable:false});
 }
 return warnings;
}
