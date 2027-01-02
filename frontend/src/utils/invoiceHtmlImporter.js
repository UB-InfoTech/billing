import {suggestInvoiceField} from "./invoiceOcrMapping.js";

const PAGE_WIDTH=794;
const PAGE_HEIGHT=1123;
const MAX_HTML_BYTES=1024*1024;
const MAX_BLOCKS=80;
const MAX_DATA_IMAGE_LENGTH=200000;
const MAX_TOTAL_IMAGE_LENGTH=500000;
const VALUE_WIDTHS={
  invoice_no:22,challan_no:22,eway_bill:25,invoice_date:18,due_date:18,
  customer_name:30,company_name:30,customer_address:42,company_address:42,
  customer_phone:20,company_phone:20,customer_gstin:24,company_gstin:24,
  subtotal:20,discount:20,taxable_value:20,cgst:18,sgst:18,igst:18,
  grand_total:22,amount_paid:20,credit_note_adjustment:26,wallet_credit_applied:26,balance_due:20,bank_details:40,terms:44,signature:30
};

function getHtmlImportPageOverflow({clientWidth=0,clientHeight=0,scrollWidth=0,scrollHeight=0}={}){
  const widthOverflow=Math.max(0,Number(scrollWidth)-Number(clientWidth));
  const heightOverflow=Math.max(0,Number(scrollHeight)-Number(clientHeight));
  return {
    widthOverflowPx:Math.round(widthOverflow*10)/10,
    heightOverflowPx:Math.round(heightOverflow*10)/10,
    hasHorizontalOverflow:widthOverflow>4,
    hasVerticalOverflow:heightOverflow>8
  };
}

function extractHtmlInlineStyleValues(markup=""){
  const source=String(markup||"")
    .replace(/<!--[\s\S]*?-->/gu," ")
    .replace(/<(script|style|textarea|title|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/giu," ");
  const tags=source.match(/<[a-z][\w:-]*(?:\s+(?:[^"'<>]|"[^"]*"|'[^']*')*)?\s*\/?>/giu)||[];
  const styleValues=[];
  for(const tag of tags){
    let index=1;
    while(index<tag.length){
      while(index<tag.length&&/\s/u.test(tag[index]))index+=1;
      if(index>=tag.length||tag[index]===">"||
        (tag[index]==="/"&&tag[index+1]===">"))break;
      const attributeStart=index;
      while(index<tag.length&&!/[\s=/>]/u.test(tag[index]))index+=1;
      if(index===attributeStart){index+=1;continue;}
      const name=tag.slice(attributeStart,index).toLowerCase();
      while(index<tag.length&&/\s/u.test(tag[index]))index+=1;
      let value="";
      if(tag[index]==="="){
        index+=1;
        while(index<tag.length&&/\s/u.test(tag[index]))index+=1;
        const quote=tag[index]==='"'||tag[index]==="'"?tag[index]:"";
        if(quote){
          index+=1;
          const valueStart=index;
          while(index<tag.length&&tag[index]!==quote)index+=1;
          value=tag.slice(valueStart,index);
          if(index<tag.length)index+=1;
        }else{
          const valueStart=index;
          while(index<tag.length&&!/[\s>]/u.test(tag[index]))index+=1;
          value=tag.slice(valueStart,index).replace(/\/$/u,"");
        }
      }
      if(name==="style"&&value)styleValues.push(value);
    }
  }
  return styleValues;
}

function hasHtmlImportPageBreaks(source=""){
  const input=String(source||"");
  const isHtml=/<[a-z][\w:-]*(?:\s|\/?\s*>)/iu.test(input)||/<!doctype\b/iu.test(input);
  const cssParts=[];
  if(isHtml){
    const markup=input.replace(/<!--[\s\S]*?-->/gu," ");
    const styleSections=[...markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/giu)];
    styleSections.forEach(match=>cssParts.push(match[1]||""));
    cssParts.push(...extractHtmlInlineStyleValues(markup));
  }else{
    // The exported helper also accepts a CSS-only string for tests and tools.
    cssParts.push(input);
  }

  const modernPageBreak=/\bbreak-(?:before|after)\s*:\s*(?:page|left|right|recto|verso|all)\b/iu;
  const legacyPageBreak=/\bpage-break-(?:before|after)\s*:\s*(?:always|left|right)\b/iu;
  return cssParts.some(part=>{
    const css=String(part||"")
      .replace(/\/\*[\s\S]*?\*\//gu," ")
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gu," ");
    return modernPageBreak.test(css)||legacyPageBreak.test(css);
  });
}

const PAGE_PRESETS={
  A4:{width:794,height:1123},
  A5:{width:559,height:794},
  Letter:{width:816,height:1056}
};

function cssLengthToPixels(value){
  const match=String(value||"").trim().match(/^([\d.]+)\s*(mm|cm|in|pt|px)$/i);
  if(!match)return null;
  const amount=Number(match[1]);
  if(!Number.isFinite(amount)||amount<=0)return null;
  const unit=match[2].toLowerCase();
  const factors={mm:96/25.4,cm:96/2.54,in:96,pt:96/72,px:1};
  return amount*factors[unit];
}

function collectInvoiceHtmlPageRules(styles="") {
  const source=String(styles||"").replace(/\/\*[\s\S]*?\*\//gu," ");
  const rules=[];
  let index=0;
  while(index<source.length){
    const character=source[index];
    if(character==="\""||character==="'"){
      const quote=character;
      index+=1;
      while(index<source.length){
        if(source[index]==="\\"){index+=2;continue;}
        if(source[index]===quote){index+=1;break;}
        index+=1;
      }
      continue;
    }
    if(source.slice(index,index+5).toLowerCase()==="@page"&&
      !/[\w-]/u.test(source[index+5]||"")){
      const start=index;
      let cursor=index+5;
      let headerQuote="";
      let escaped=false;
      while(cursor<source.length){
        const current=source[cursor];
        if(headerQuote){
          if(escaped)escaped=false;
          else if(current==="\\")escaped=true;
          else if(current===headerQuote)headerQuote="";
        }else if(current==="\""||current==="'"){
          headerQuote=current;
        }else if(current==="{"){
          break;
        }else if(current===";"||current==="}"){
          break;
        }
        cursor+=1;
      }
      if(source[cursor]!=="{"){index=Math.max(cursor+1,start+5);continue;}
      const openingBrace=cursor;
      let depth=1;
      let bodyQuote="";
      escaped=false;
      cursor+=1;
      while(cursor<source.length&&depth>0){
        const current=source[cursor];
        if(bodyQuote){
          if(escaped)escaped=false;
          else if(current==="\\")escaped=true;
          else if(current===bodyQuote)bodyQuote="";
        }else if(current==="\""||current==="'"){
          bodyQuote=current;
        }else if(current==="{"){
          depth+=1;
        }else if(current==="}"){
          depth-=1;
        }
        cursor+=1;
      }
      if(depth===0){
        rules.push({
          prelude:source.slice(start,openingBrace).trim(),
          body:source.slice(openingBrace+1,cursor-1)
        });
        index=cursor;
      }else{
        break;
      }
      continue;
    }
    index+=1;
  }
  return rules;
}

function parseInvoiceHtmlPageDeclarations(body="") {
  const source=String(body||"");
  const declarations={};
  let start=0;
  let depth=0;
  let quote="";
  let escaped=false;
  let parentheses=0;
  const readDeclaration=entry=>{
    const separator=entry.indexOf(":");
    if(separator<1)return;
    const property=entry.slice(0,separator).trim().toLowerCase();
    const value=entry.slice(separator+1).replace(/\s*!important\s*$/iu,"").trim();
    if(property&&value)declarations[property]=value;
  };
  for(let index=0;index<=source.length;index+=1){
    const character=source[index]||";";
    if(quote){
      if(escaped)escaped=false;
      else if(character==="\\")escaped=true;
      else if(character===quote)quote="";
      continue;
    }
    if(character==="\""||character==="'"){quote=character;continue;}
    if(character==="("){parentheses+=1;continue;}
    if(character===")"){parentheses=Math.max(0,parentheses-1);continue;}
    if(character==="{"){depth+=1;continue;}
    if(character==="}"){depth=Math.max(0,depth-1);continue;}
    if(character===";"&&depth===0&&parentheses===0){
      readDeclaration(source.slice(start,index));
      start=index+1;
    }
  }
  return declarations;
}

function resolveInvoiceHtmlPageSize(sizeValue="") {
  const normalized=String(sizeValue||"").trim();
  if(!normalized||/^auto$/iu.test(normalized)){
    return {pageSize:"A4",orientation:"portrait",...PAGE_PRESETS.A4,warning:""};
  }
  const named=normalized.match(/^(a4|a5|letter)(?:\s+(portrait|landscape))?$/iu);
  if(named){
    const pageSize=named[1].toLowerCase()==="letter"?"Letter":named[1].toUpperCase();
    const orientation=(named[2]||"portrait").toLowerCase();
    const base=PAGE_PRESETS[pageSize];
    return {
      pageSize,orientation,
      width:orientation==="landscape"?base.height:base.width,
      height:orientation==="landscape"?base.width:base.height,
      warning:""
    };
  }
  const dimensions=normalized.match(/^([\d.]+\s*(?:mm|cm|in|pt|px))\s+([\d.]+\s*(?:mm|cm|in|pt|px))(?:\s+(portrait|landscape))?$/iu);
  if(dimensions){
    const sourceWidth=cssLengthToPixels(dimensions[1]);
    const sourceHeight=cssLengthToPixels(dimensions[2]);
    if(sourceWidth&&sourceHeight){
      const orientation=(dimensions[3]||(sourceWidth>sourceHeight?"landscape":"portrait")).toLowerCase();
      const width=orientation==="landscape"?Math.max(sourceWidth,sourceHeight):Math.min(sourceWidth,sourceHeight);
      const height=orientation==="landscape"?Math.min(sourceWidth,sourceHeight):Math.max(sourceWidth,sourceHeight);
      const matches=Object.entries(PAGE_PRESETS).map(([pageSize,base])=>({
        pageSize,error:Math.abs(width-base.width)+Math.abs(height-base.height),base
      })).sort((a,b)=>a.error-b.error);
      if(matches[0]?.error<=24){
        const match=matches[0];
        return {
          pageSize:match.pageSize,orientation,
          width:orientation==="landscape"?match.base.height:match.base.width,
          height:orientation==="landscape"?match.base.width:match.base.height,
          warning:""
        };
      }
    }
  }
  const orientation=/\blandscape\b/iu.test(normalized)?"landscape":"portrait";
  const base=PAGE_PRESETS.A4;
  return {
    pageSize:"A4",orientation,
    width:orientation==="landscape"?base.height:base.width,
    height:orientation==="landscape"?base.width:base.height,
    warning:"This HTML design specifies a custom paper size. It was measured using A4 "+orientation+"; check the Paper setting after import."
  };
}

function detectInvoiceHtmlPageGeometry(styles=""){
  const pageRules=collectInvoiceHtmlPageRules(styles).map(rule=>({
    prelude:String(rule.prelude||"").replace(/^@page\b/iu,"").trim(),
    declarations:parseInvoiceHtmlPageDeclarations(rule.body)
  }));
  const globalRules=pageRules.filter(rule=>!rule.prelude);
  const conditionalRules=pageRules.filter(rule=>Boolean(rule.prelude));
  const globalSizeValues=globalRules
    .map(rule=>rule.declarations.size)
    .filter(value=>Boolean(String(value||"").trim()));
  const conditionalSizeValues=conditionalRules
    .map(rule=>rule.declarations.size)
    .filter(value=>Boolean(String(value||"").trim()));
  const hasGlobalSize=globalSizeValues.length>0;

  if(!hasGlobalSize&&conditionalSizeValues.length){
    const fallback=resolveInvoiceHtmlPageSize("A4 portrait");
    fallback.warning="This HTML design sets paper size only for a specific page type. The editor uses A4 portrait as a starting point; check the Paper setting after import.";
    return fallback;
  }

  const sizeValue=globalSizeValues.at(-1);
  const resolved=resolveInvoiceHtmlPageSize(sizeValue);
  const hasConflictingConditionalSize=conditionalSizeValues.some(value=>{
    const conditional=resolveInvoiceHtmlPageSize(value);
    return conditional.warning||
      conditional.pageSize!==resolved.pageSize||
      conditional.orientation!==resolved.orientation;
  });
  if(hasConflictingConditionalSize){
    const note="This HTML design changes paper size for specific page types. The editor supports one paper size; check the Paper setting and page breaks after import.";
    resolved.warning=[resolved.warning,note].filter(Boolean).join(" ");
  }
  return resolved;
}

const HTML_ITEM_COLUMN_HINTS=[
  [/^(?:#|sr\.?\s*(?:no\.?|number)|serial\s*(?:no\.?|number))$/i,"sr"],
  [/\b(?:hsn|sac)(?:\s*\/\s*sac|\s*\/\s*hsn)?\b/i,"hsnCode"],
  [/\b(?:design|style|sku|item\s*(?:code|no\.?))\b/i,"designNumber"],
  [/\bshort\s*(?:pcs|pieces)|shortage\b/i,"shortPcs"],
  [/\b(?:mtr|metre|meter|length)\b/i,"MTR"],
  [/\bcut\b/i,"cut"],
  [/\b(?:taxable\s*(?:value|amount)|taxable)\b/i,"taxable"],
  [/\b(?:discount|disc\.?|less)\b/i,"discount"],
  [/\b(?:qty|quantity|pieces|pcs|servings|packages|package|hours|hrs|bags|nos?\.?|units)\b/i,"quantity"],
  [/\b(?:unit|uom)\b/i,"qtyUnit"],
  [/\b(?:rate|unit\s*price|price\s*per\s*unit|work\s*rate|freight\s*rate)\b/i,"unitPrice"],
  [/\b(?:amount|line\s*total|net\s*amount|grand\s*total|total|value|fee|charge|freight)\b/i,"amount"],
  [/\b(?:description|particulars?|item|product|service|goods|material|details?|narration|menu|work|consignment)\b/i,"description"]
];

function mapHtmlInvoiceTableColumnHeader(header){
  const value=String(header||"").replace(/\s+/g," ").trim();
  if(!value)return "";
  for(const [pattern,key] of HTML_ITEM_COLUMN_HINTS){
    if(pattern.test(value))return key;
  }
  return "";
}

function mapImportedInvoiceTableColumns(headers,widths=[]){
  const columns=[];
  const seen=new Set();
  (Array.isArray(headers)?headers:[]).forEach((header,index)=>{
    const key=mapHtmlInvoiceTableColumnHeader(header);
    if(!key||seen.has(key))return;
    seen.add(key);
    const sourceWidth=Number(widths[index]);
    columns.push({
      key,
      label:String(header||"").replace(/\s+/g," ").trim().slice(0,40),
      width:Number.isFinite(sourceWidth)&&sourceWidth>0?sourceWidth:100/Math.max(1,headers.length),
      order:columns.length,
      visible:true
    });
  });
  if(!columns.some(column=>column.key==="description")||columns.length<2)return [];
  const total=columns.reduce((sum,column)=>sum+column.width,0)||columns.length;
  const sourceWidths=columns.map(column=>column.width/total*100);
  const normalizedWidths=sourceWidths.map(width=>Math.max(3,Math.min(70,width)));
  for(let pass=0;pass<columns.length&&Math.abs(100-normalizedWidths.reduce((sum,width)=>sum+width,0))>0.05;pass+=1){
    const difference=100-normalizedWidths.reduce((sum,width)=>sum+width,0);
    const eligible=normalizedWidths.map((width,index)=>({width,index,weight:sourceWidths[index]}))
      .filter(item=>difference>0?item.width<70:item.width>3);
    const weightTotal=eligible.reduce((sum,item)=>sum+item.weight,0);
    if(!eligible.length||weightTotal<=0)break;
    const before=normalizedWidths.reduce((sum,width)=>sum+width,0);
    eligible.forEach(item=>{
      normalizedWidths[item.index]=Math.max(3,Math.min(70,
        normalizedWidths[item.index]+difference*item.weight/weightTotal
      ));
    });
    if(Math.abs(normalizedWidths.reduce((sum,width)=>sum+width,0)-before)<0.001)break;
  }
  return columns.map((column,index)=>({
    ...column,
    width:Math.round(normalizedWidths[index]*10)/10,
    order:index
  }));
}

function getInvoiceHtmlImportTableSummary({
  itemTableCount=0,
  itemTableColumnCount=0,
  additionalItemTableCount=0
}={}){
  if(Number(itemTableCount)>0){
    const columns=Math.max(0,Math.floor(Number(itemTableColumnCount)||0));
    const additional=Math.max(0,Math.floor(Number(additionalItemTableCount)||0));
    return {
      title:"Live invoice item table recognised",
      detail:"A live table with "+columns+" recognised columns has been added. Your saved invoice items will fill it when printed; sample rows from the imported HTML are not copied into invoice records.",
      warning:additional
        ?"Only one matching item table was connected to invoice items; "+additional+" additional source table(s) were left as static content."
        :"",
      columnCount:columns
    };
  }
  return {
    title:"No live invoice item table recognised",
    detail:"Add an invoice item table before printing so your saved invoice items appear in the design.",
    warning:"",
    columnCount:0
  };
}

const FIELD_LABELS={
  invoice_no:"Invoice number",challan_no:"Challan number",eway_bill:"E-Way Bill",
  invoice_date:"Invoice date",due_date:"Due date",customer_address:"Customer address",
  company_address:"Business address",customer_name:"Customer name",company_name:"Business name",
  customer_phone:"Customer phone",company_phone:"Business phone",customer_gstin:"Customer GSTIN",
  company_gstin:"Business GSTIN",discount:"Discount",taxable_value:"Taxable value",
  cgst:"CGST",sgst:"SGST",igst:"IGST",subtotal:"Subtotal",grand_total:"Invoice total",
  amount_paid:"Amount paid",credit_note_adjustment:"Credit Note adjustments applied",wallet_credit_applied:"Customer wallet credit applied",balance_due:"Balance due",bank_details:"Bank details",
  terms:"Terms and conditions",signature:"Authorised signatory"
};
const BASE_STYLE=`
  html,body{margin:0!important;padding:0!important;width:__PAGE_WIDTH__!important;min-width:__PAGE_WIDTH__!important;background:#fff!important}
  body{font-family:Arial,Helvetica,"Noto Sans Bengali","Noto Sans Gurmukhi","Noto Sans Gujarati","Noto Sans Oriya","Noto Sans Tamil","Noto Sans Telugu","Noto Sans Kannada","Noto Sans Malayalam","Noto Sans Sinhala","Noto Sans Devanagari","Nirmala UI","Shruti","Raavi","Latha","Gautami","Tunga","Kartika","Iskoola Pota","Kalinga","Noto Sans",sans-serif!important}
  #invoice-import-page{position:relative!important;width:__PAGE_WIDTH__!important;height:__PAGE_HEIGHT__!important;min-height:__PAGE_HEIGHT__!important;max-height:__PAGE_HEIGHT__!important;overflow:hidden!important;background:#fff!important;box-sizing:border-box!important}
  #invoice-import-page *{box-sizing:border-box}
`;

function buildInvoiceHtmlBaseStyle(pageWidth=PAGE_WIDTH,pageHeight=PAGE_HEIGHT){
  return BASE_STYLE
    .replaceAll("__PAGE_WIDTH__",Number(pageWidth)+"px")
    .replaceAll("__PAGE_HEIGHT__",Number(pageHeight)+"px");
}
const CSP="<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'\">";

function countCssImports(css=""){
  const source=String(css||"")
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gu," ")
    .replace(/\/\*[\s\S]*?\*\//gu," ");
  return (source.match(/@import\b/giu)||[]).length;
}

function countCssFontFaces(css=""){
  const source=String(css||"")
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gu," ")
    .replace(/\/\*[\s\S]*?\*\//gu," ");
  return (source.match(/@font-face\b/giu)||[]).length;
}

function sanitizeCss(css){
  const preservedStrings=[];
  let output=String(css||"").replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gu,value=>{
    const marker="__INVOICE_CSS_LITERAL_"+preservedStrings.length+"__";
    preservedStrings.push({marker,value});
    return marker;
  });
  output=output
    .replace(/\/\*[\s\S]*?\*\//gu,"")
    .replace(/@import\b[^;]*;?/giu,"")
    .replace(/@font-face\s*\{[^}]*\}/giu,"")
    .replace(/url\s*\([^)]*\)/giu,"none")
    .replace(/expression\s*\([^)]*\)/giu,"")
    .replace(/behavior\s*:[^;]+;?/giu,"")
    .replace(/-moz-binding\s*:[^;]+;?/giu,"")
    .replace(/javascript\s*:/giu,"");
  preservedStrings.forEach(({marker,value})=>{
    output=output.split(marker).join(value);
  });
  return output.slice(0,80000);
}

function safeStyleAttribute(value){
  const allowed=new Set([
    "display","position","top","right","bottom","left","width","height","min-width","max-width",
    "min-height","max-height","margin","margin-top","margin-right","margin-bottom","margin-left",
    "padding","padding-top","padding-right","padding-bottom","padding-left","border","border-top",
    "border-right","border-bottom","border-left","border-width","border-style","border-color",
    "border-radius","background","background-color","color","font","font-family","font-size",
    "font-weight","font-style","line-height","letter-spacing","text-align","text-transform",
    "text-decoration","vertical-align","white-space","overflow","overflow-wrap","word-break",
    "float","clear","flex","flex-direction","align-items","justify-content","grid-template-columns",
    "gap","table-layout","border-collapse","opacity"
  ]);
  const parsed=String(value||"").split(";").map(declaration=>{
    const separator=declaration.indexOf(":");
    if(separator<1)return "";
    const property=declaration.slice(0,separator).trim().toLowerCase();
    const cssValue=declaration.slice(separator+1).trim();
    if(!allowed.has(property)||!cssValue||/url\s*\(|expression|javascript:|@import|behavior/i.test(cssValue))return "";
    return property+":"+cssValue;
  }).filter(Boolean);
  return parsed.join(";");
}

function sanitizeInvoiceHtmlSource(source){
  if(typeof DOMParser==="undefined")throw new Error("HTML import needs a modern browser. PDF and image imports are still available.");
  const parsed=new DOMParser().parseFromString(String(source||""),"text/html");
  const removedScripts=parsed.querySelectorAll("script").length;
  const externalStylesheetCount=parsed.querySelectorAll('link[rel~="stylesheet"]').length;
  parsed.querySelectorAll("script,iframe,frame,frameset,object,embed,applet,form,button,input,textarea,select,link,base,svg,math,video,audio,source,track,canvas").forEach(node=>node.remove());
  parsed.querySelectorAll("meta[http-equiv]").forEach(node=>{
    if(String(node.getAttribute("http-equiv")||"").toLowerCase()!=="content-type")node.remove();
  });
  parsed.querySelectorAll("*").forEach(element=>{
    [...element.attributes].forEach(attribute=>{
      const name=attribute.name.toLowerCase();
      if(name.startsWith("on")||name==="srcdoc"||name==="formaction"||name==="action"||name==="xlink:href"||name==="srcset"||name==="background"||name==="poster"){
        element.removeAttribute(attribute.name);
      }else if(name==="href"){
        element.removeAttribute(attribute.name);
      }else if(name==="style"){
        const safe=safeStyleAttribute(attribute.value);
        if(safe)element.setAttribute("style",safe);
        else element.removeAttribute("style");
      }else if(name==="src"){
        const value=attribute.value.trim();
        const safeImage=element.tagName==="IMG"
          &&/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value)
          &&value.length<=MAX_DATA_IMAGE_LENGTH;
        if(!safeImage)element.removeAttribute("src");
      }
    });
  });
  const styleElements=[...parsed.querySelectorAll("style")];
  const externalCssImportCount=styleElements.reduce(
    (total,style)=>total+countCssImports(style.textContent),0
  );
  const removedFontFaceCount=styleElements.reduce(
    (total,style)=>total+countCssFontFaces(style.textContent),0
  );
  const styles=styleElements.map(style=>sanitizeCss(style.textContent)).filter(Boolean).join("\n");
  parsed.querySelectorAll("style").forEach(style=>style.remove());
  return {
    body:parsed.body.innerHTML,styles,removedScripts,
    externalStylesheetCount,externalCssImportCount,removedFontFaceCount
  };
}

function colorToHex(value,fallback="#172335"){
  const input=String(value||"").trim();
  if(/^#[0-9a-f]{6}$/i.test(input))return input;
  const rgba=input.match(/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)/i);
  if(rgba&&Number(rgba[1])===0)return fallback;
  const rgb=input.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if(!rgb)return fallback;
  return "#"+rgb.slice(1,4).map(part=>Math.max(0,Math.min(255,Number(part))).toString(16).padStart(2,"0")).join("");
}

function normalizeRect(rect,pageRect,pageWidth=PAGE_WIDTH,pageHeight=PAGE_HEIGHT){
  if(!rect||!pageRect||rect.width<=1||rect.height<=1)return null;
  const x=Math.max(0,Math.min(100,(rect.left-pageRect.left)/pageWidth*100));
  const y=Math.max(0,Math.min(100,(rect.top-pageRect.top)/pageHeight*100));
  const right=Math.max(x,Math.min(100,(rect.right-pageRect.left)/pageWidth*100));
  const bottom=Math.max(y,Math.min(100,(rect.bottom-pageRect.top)/pageHeight*100));
  if(right-x<0.3||bottom-y<0.15)return null;
  return {x,y,w:right-x,h:bottom-y};
}

function normalizeImportedFontFamily(value=""){
  const familyStack=String(value||"").toLowerCase();
  const supportedFamilies=[
    ["noto sans gujarati","Noto Sans Gujarati"],
    ["noto sans devanagari","Noto Sans Devanagari"],
    ["nirmala ui","Nirmala UI"],
    ["shruti","Shruti"],
    ["noto sans","Noto Sans"],
    ["georgia","Georgia"],
    ["times","Times New Roman"],
    ["verdana","Verdana"],
    ["tahoma","Tahoma"],
    ["helvetica","Helvetica"]
  ];
  return supportedFamilies.find(([name])=>familyStack.includes(name))?.[1]||"Arial";
}

function makeBlock(id,type,fieldKey,label,rect,style={},extra={}){
  const box=rect;
  if(!box)return null;
  return {
    id,type,fieldKey:fieldKey||"",label:label||"",text:extra.text||"",
    x:box.x,y:box.y,w:box.w,h:box.h,
    fontSize:Math.max(6,Math.min(48,Number.parseFloat(style.fontSize)||10)),
    bold:/bold|[6-9]00/.test(String(style.fontWeight||"")),
    italic:String(style.fontStyle||"").toLowerCase()==="italic",
    align:["left","center","right","justify"].includes(style.textAlign)?style.textAlign:"left",
    color:colorToHex(style.color),
    backgroundColor:colorToHex(style.backgroundColor,"transparent"),
    borderColor:colorToHex(style.borderColor,"#d8e0e9"),
    borderWidth:Math.max(0,Math.min(6,Number.parseFloat(style.borderWidth)||0)),
    borderRadius:Math.max(0,Math.min(24,Number.parseFloat(style.borderRadius)||0)),
    padding:Math.max(0,Math.min(16,Number.parseFloat(style.padding)||0)),
    fontFamily:normalizeImportedFontFamily(style.fontFamily),
    opacity:Math.max(0.1,Math.min(1,Number(style.opacity)||1)),
    visible:true,showLabel:false,...extra
  };
}

function getDirectTextNodes(element){
  return [...element.childNodes].filter(node=>node.nodeType===3&&String(node.nodeValue||"").trim());
}

function findValueOffset(text,fieldKey){
  const matches=[...String(text||"").matchAll(/\S+/g)];
  for(let count=1;count<matches.length;count+=1){
    const last=matches[count-1];
    const prefix=String(text).slice(0,last.index+last[0].length).trim();
    if(suggestInvoiceField(prefix)?.fieldKey!==fieldKey)continue;
    const next=matches[count];
    return next.index;
  }
  return null;
}

function rectForTextRange(doc,textNode,start,end){
  try{
    const range=doc.createRange();
    range.setStart(textNode,start);
    range.setEnd(textNode,end);
    return range.getBoundingClientRect();
  }catch{
    return null;
  }
}

function toComputedStyle(element,view){
  const computed=view.getComputedStyle(element);
  return {
    fontSize:computed.fontSize,fontWeight:computed.fontWeight,fontStyle:computed.fontStyle,
    textAlign:computed.textAlign,color:computed.color,backgroundColor:computed.backgroundColor,
    borderColor:computed.borderTopColor,borderWidth:computed.borderTopWidth,
    borderRadius:computed.borderRadius,padding:computed.padding,fontFamily:computed.fontFamily,opacity:computed.opacity
  };
}

function siblingValueRect(labelNode,labelElement,doc){
  const parent=labelElement.parentElement;
  if(!parent)return null;
  const nodes=[...parent.childNodes];
  const index=nodes.indexOf(labelNode);
  for(const sibling of nodes.slice(index+1)){
    if(sibling.nodeType===3&&String(sibling.nodeValue||"").trim()){
      const raw=String(sibling.nodeValue||"");
      const start=raw.search(/\S/);
      return rectForTextRange(doc,sibling,start,raw.length);
    }
    if(sibling.nodeType===1&&String(sibling.textContent||"").trim()){
      return sibling.getBoundingClientRect();
    }
  }
  return null;
}

async function createMeasurementFrame(safeDocument,pageGeometry){
  const pageWidth=pageGeometry.width;
  const pageHeight=pageGeometry.height;
  const frame=document.createElement("iframe");
  frame.setAttribute("title","Safely reading imported invoice HTML");
  frame.setAttribute("sandbox","allow-same-origin");
  frame.setAttribute("aria-hidden","true");
  frame.tabIndex=-1;
  Object.assign(frame.style,{
    position:"fixed",left:"-12000px",top:"0",width:pageWidth+"px",height:pageHeight+"px",
    border:"0",opacity:"0",pointerEvents:"none"
  });
  const baseStyle=buildInvoiceHtmlBaseStyle(pageWidth,pageHeight);
  const html="<!doctype html><html><head><meta charset=\"utf-8\">"+CSP
    +"<style>"+baseStyle+"</style><style>"+safeDocument.styles+"</style></head><body>"
    +safeDocument.body+"</body></html>";
  const loaded=new Promise((resolve,reject)=>{
    frame.addEventListener("load",resolve,{once:true});
    frame.addEventListener("error",()=>reject(new Error("The HTML design could not be opened safely.")),{once:true});
  });
  // Set srcdoc before attaching the iframe so the one-time load listener
  // cannot resolve on the initial about:blank document.
  frame.srcdoc=html;
  document.body.appendChild(frame);
  await loaded;
  const doc=frame.contentDocument;
  if(!doc?.body)throw new Error("The HTML design could not be measured.");
  const page=doc.createElement("div");
  page.id="invoice-import-page";
  while(doc.body.firstChild)page.appendChild(doc.body.firstChild);
  doc.body.appendChild(page);
  doc.body.style.cssText="margin:0;padding:0;width:"+pageWidth+"px;height:"+pageHeight+"px;overflow:hidden;background:#fff";
  const pageRect=page.getBoundingClientRect();
  const pageOverflow=getHtmlImportPageOverflow({
    clientWidth:page.clientWidth,
    clientHeight:page.clientHeight,
    scrollWidth:page.scrollWidth,
    scrollHeight:page.scrollHeight
  });
  return {frame,doc,view:doc.defaultView,page,pageRect,pageOverflow};
}

async function convertInvoiceHtml(file){
  if(!file||typeof file.text!=="function")throw new Error("Choose an HTML invoice design first.");
  if(Number(file.size)>MAX_HTML_BYTES)throw new Error("HTML design files must be 1 MB or smaller.");
  const fileName=String(file.name||"").toLowerCase();
  const fileType=String(file.type||"").toLowerCase();
  if(!(fileType==="text/html"||fileName.endsWith(".html")||fileName.endsWith(".htm"))){
    throw new Error("Choose an .html or .htm design file.");
  }
  const source=await file.text();
  if(!source.trim())throw new Error("This HTML file is empty.");
  const safeDocument=sanitizeInvoiceHtmlSource(source);
  const pageGeometry=detectInvoiceHtmlPageGeometry(safeDocument.styles);
  const explicitPageBreaks=hasHtmlImportPageBreaks(source);
  let measured;
  try{
    measured=await createMeasurementFrame(safeDocument,pageGeometry);
    const {doc,view,page,pageRect}=measured;
    const blocks=[];
    const consumedElements=new Set();
    let omittedBlockCount=0;
    const add=(candidate)=>{
      if(!candidate)return false;
      if(blocks.length>=MAX_BLOCKS){
        omittedBlockCount+=1;
        return false;
      }
      blocks.push(candidate);
      return true;
    };
    const tables=[...page.querySelectorAll("table")]
      .map(table=>{
        const rows=table.rows?.length||0;
        const headerRow=table.tHead?.rows?.[0]||table.rows?.[0]||null;
        const headerCells=[...(headerRow?.cells||[])];
        const tableRect=table.getBoundingClientRect();
        const headers=headerCells.map(cell=>String(cell.textContent||"").replace(/\s+/g," ").trim());
        const widths=headerCells.map(cell=>tableRect.width>1?cell.getBoundingClientRect().width/tableRect.width*100:100/Math.max(1,headerCells.length));
        const columns=mapImportedInvoiceTableColumns(headers,widths);
        const hasItemHead=columns.length>=2&&columns.some(column=>column.key==="description");
        return {table,rows,columns,hasItemHead,headerRow};
      })
      .filter(item=>item.rows>=2&&item.columns.length>=2&&item.hasItemHead)
      .sort((a,b)=>(b.rows*b.columns.length)-(a.rows*a.columns.length));
    const primaryItemTable=tables[0]||null;
    const itemTable=primaryItemTable?.table||null;
    if(itemTable){
      const box=normalizeRect(itemTable.getBoundingClientRect(),pageRect,pageGeometry.width,pageGeometry.height);
      const tableInfo=tables.find(item=>item.table===itemTable);
      const firstHeaderCell=tableInfo?.headerRow?.cells?.[0]||null;
      const firstBodyCell=itemTable.tBodies?.[0]?.rows?.[0]?.cells?.[0]||itemTable.rows?.[1]?.cells?.[0]||null;
      const headerStyle=firstHeaderCell?toComputedStyle(firstHeaderCell,view):{};
      const bodyStyle=firstBodyCell?toComputedStyle(firstBodyCell,view):{};
      if(box)add(makeBlock("html-items-table","items_table","items","Invoice items",box,toComputedStyle(itemTable,view),{
        columns:tableInfo?.columns||[],
        autoFitText:false,
        tableHeaderBackground:colorToHex(headerStyle.backgroundColor,"#edf2f7"),
        tableHeaderColor:colorToHex(headerStyle.color,"#172335"),
        tableBorderColor:colorToHex(headerStyle.borderColor,"#b8c4d1"),
        tableBorderWidth:Math.max(0,Math.min(3,Number.parseFloat(headerStyle.borderWidth)||1)),
        tableCellPadding:Math.max(1,Math.min(10,Number.parseFloat(headerStyle.padding)||4)),
        tableRowBackground:colorToHex(bodyStyle.backgroundColor,"#ffffff"),
        alternateRows:true
      }));
      itemTable.setAttribute("data-imported-items","true");
      itemTable.querySelectorAll("*").forEach(element=>consumedElements.add(element));
    }
    let imageCount=0,omittedImages=0,matchedFieldCount=0,staticTextCount=0,totalImageCharacters=0;
    const images=[...page.querySelectorAll("img")].filter(image=>!image.closest("[data-imported-items]"));
    images.forEach((image,index)=>{
      const rect=normalizeRect(image.getBoundingClientRect(),pageRect,pageGeometry.width,pageGeometry.height);
      const src=String(image.getAttribute("src")||"");
      if(rect&&/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(src)&&src.length<=MAX_DATA_IMAGE_LENGTH&&totalImageCharacters+src.length<=MAX_TOTAL_IMAGE_LENGTH){
        const candidate=makeBlock("html-image-"+index,"image","",image.alt||"Imported image",rect,toComputedStyle(image,view),{imageUrl:src});
        if(add(candidate)){imageCount+=1;totalImageCharacters+=src.length;}
      }else omittedImages+=1;
      consumedElements.add(image);
    });
    for(const element of [...page.querySelectorAll("h1,h2,h3,h4,h5,h6,p,div,span,strong,b,em,i,small,label,td,th,li")]){
      if(consumedElements.has(element)||element.closest("[data-imported-items]"))continue;
      const textNodes=getDirectTextNodes(element);
      if(!textNodes.length)continue;
      const style=toComputedStyle(element,view);
      textNodes.forEach(textNode=>{
        if(consumedElements.has(element))return;
        const raw=String(textNode.nodeValue||"").replace(/\s+/g," ").trim();
        if(raw.length<2)return;
        const match=suggestInvoiceField(raw);
        if(match){
          const valueOffset=findValueOffset(raw,match.fieldKey);
          let targetRect=null;
          if(valueOffset!==null){
            const original=String(textNode.nodeValue||"");
            const leading=original.search(/\S/);
            const valueStart=leading+valueOffset;
            targetRect=rectForTextRange(doc,textNode,valueStart,original.length);
          }
          if(!targetRect)targetRect=siblingValueRect(textNode,element,doc);
          if(targetRect){
            const box=normalizeRect(targetRect,pageRect,pageGeometry.width,pageGeometry.height);
            if(box){
              if(add(makeBlock("html-field-"+blocks.length,"field",match.fieldKey,FIELD_LABELS[match.fieldKey]||match.label,box,style))){
                matchedFieldCount+=1;
              }
              const nextElement=textNode.nextSibling?.nodeType===1?textNode.nextSibling:null;
              if(nextElement)consumedElements.add(nextElement);
              return;
            }
          }
          const labelRect=rectForTextRange(doc,textNode,0,String(textNode.nodeValue||"").length)||element.getBoundingClientRect();
          const right=labelRect.right-pageRect.left;
          const center=(labelRect.top+labelRect.bottom)/2-pageRect.top;
          const width=Math.min(VALUE_WIDTHS[match.fieldKey]||22,Math.max(0,(pageGeometry.width-right-12)/pageGeometry.width*100));
          if(width>=8){
            const box={
              x:(right+7)/pageGeometry.width*100,
              y:Math.max(0,(center-15)/pageGeometry.height*100),
              w:width,
              h:Math.max(2.5,Math.min(6,labelRect.height/pageGeometry.height*100+0.5))
            };
            if(add(makeBlock("html-field-"+blocks.length,"field",match.fieldKey,FIELD_LABELS[match.fieldKey]||match.label,box,style))){
              matchedFieldCount+=1;
            }
          }
          return;
        }
        const fullRect=rectForTextRange(doc,textNode,0,String(textNode.nodeValue||"").length)||element.getBoundingClientRect();
        const box=normalizeRect(fullRect,pageRect,pageGeometry.width,pageGeometry.height);
        if(!box)return;
        const candidate=makeBlock("html-text-"+blocks.length,"text","",raw,box,style,{text:raw,label:""});
        if(add(candidate))staticTextCount+=1;
      });
    }
    if(!blocks.length){
      const describeElement=element=>{
        const rect=element.getBoundingClientRect();
        const style=view.getComputedStyle(element);
        return {
          tag:element.tagName.toLowerCase(),
          text:String(element.textContent||"").replace(/\\s+/gu," ").trim().slice(0,100),
          directTextNodes:getDirectTextNodes(element).length,
          rect:{
            left:Math.round(rect.left*10)/10,
            top:Math.round(rect.top*10)/10,
            width:Math.round(rect.width*10)/10,
            height:Math.round(rect.height*10)/10
          },
          display:style.display,
          visibility:style.visibility,
          opacity:style.opacity
        };
      };
      const frameRect=measured.frame.getBoundingClientRect();
      const bodyRect=doc.body.getBoundingClientRect();
      const pageStyle=view.getComputedStyle(page);
      const diagnosticError=new Error(
        "No visible invoice content could be converted. Try saving this design as PDF or image instead."
      );
      diagnosticError.diagnostics={
        pageSize:pageGeometry.pageSize,
        sourceHtmlLength:String(source||"").length,
        sanitizedBodyLength:String(safeDocument.body||"").length,
        sanitizedStylesLength:String(safeDocument.styles||"").length,
        frameRect:{width:frameRect.width,height:frameRect.height},
        bodyRect:{width:bodyRect.width,height:bodyRect.height,scrollWidth:doc.body.scrollWidth,scrollHeight:doc.body.scrollHeight},
        pageRect:{width:pageRect.width,height:pageRect.height},
        pageStyle:{display:pageStyle.display,position:pageStyle.position,width:pageStyle.width,height:pageStyle.height,visibility:pageStyle.visibility},
        styleSheets:doc.styleSheets.length,
        pageChildren:page.children.length,
        textElements:[...page.querySelectorAll("h1,h2,h3,h4,h5,h6,p,div,span,strong,b,em,i,small,label,td,th,li")]
          .slice(0,16).map(describeElement),
        tables:[...page.querySelectorAll("table")].slice(0,6).map(describeElement),
        images:[...page.querySelectorAll("img")].slice(0,6).map(describeElement)
      };
      throw diagnosticError;
    }
    const warnings=[];
    if(omittedBlockCount)warnings.push("The HTML converter supports up to "+MAX_BLOCKS+" editable elements per import. "+omittedBlockCount+" additional elements were left out.");
    if(measured.pageOverflow.hasVerticalOverflow||measured.pageOverflow.hasHorizontalOverflow){
      const overflowParts=[];
      if(measured.pageOverflow.hasVerticalOverflow)overflowParts.push("below the page");
      if(measured.pageOverflow.hasHorizontalOverflow)overflowParts.push("beyond the right edge");
      warnings.push("Some source content extends "+overflowParts.join(" and ")+". The editable conversion is limited to one page; check the original design before using it.");
    }
    if(explicitPageBreaks)warnings.push("The HTML contains page-break rules. This import creates one editable page only; later pages are not converted. Import a PDF/image to keep the original multi-page design as a locked reference.");
    if(omittedImages)warnings.push(omittedImages+" external or oversized image(s) were skipped. Use embedded images or import a PDF/image reference to preserve them.");
    if(pageGeometry.warning)warnings.push(pageGeometry.warning);
    if(safeDocument.externalStylesheetCount)warnings.push("External CSS files were skipped for safety. Embed the design styles inside a style section before importing.");
    if(safeDocument.externalCssImportCount)warnings.push("External CSS imports were skipped for safety. Some source styling may be missing; embed required styles directly in the HTML file before importing.");
    if(safeDocument.removedFontFaceCount)warnings.push("Custom font definitions were skipped for safety. Text may look different; choose a built-in font after import or use a PDF/image reference to preserve the original appearance.");
    if(safeDocument.removedScripts)warnings.push("Scripts were removed; only the static HTML design was converted.");
    return {
      blocks,
      pageSize:pageGeometry.pageSize,
      orientation:pageGeometry.orientation,
      name:file.name.replace(/\.(html?|HTML?)$/i,"").slice(0,60)||"Imported HTML design",
      matchedFieldCount,staticTextCount,imageCount,
      itemTableCount:itemTable?1:0,
      itemTableColumnCount:primaryItemTable?.columns.length||0,
      additionalItemTableCount:Math.max(0,tables.length-(itemTable?1:0)),
      warning:warnings.join(" ")
    };
  }finally{
    measured?.frame?.remove();
  }
}

export {convertInvoiceHtml,sanitizeInvoiceHtmlSource,detectInvoiceHtmlPageGeometry,buildInvoiceHtmlBaseStyle,mapHtmlInvoiceTableColumnHeader,mapImportedInvoiceTableColumns,getHtmlImportPageOverflow,hasHtmlImportPageBreaks,getInvoiceHtmlImportTableSummary};
