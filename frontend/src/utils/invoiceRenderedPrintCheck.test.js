import test from "node:test";
import assert from "node:assert/strict";
import {analyzeRenderedInvoiceMetrics,measureRenderedInvoiceDocument,measureRenderedTextBoundsFromRects,measureRenderedInvoiceTableCellText,buildSafeInvoicePrintGeometryFixPlan,applySafeInvoicePrintGeometryFix,buildSafeInvoiceTextBoxExpansionPlan,measureRenderedInvoiceImageAsset,measureRenderedInvoiceScriptFontRuns,measureRenderedInvoiceBlockFontUsage,measureRenderedTextContent,countRenderedTextLinesFromRects} from "./invoiceRenderedPrintCheck.js";
import {measureInvoicePrintSheetGeometry} from "./invoicePrintStyles.js";

const page=(pageNumber,itemNumbers,metadata={})=>({
  pageNumber,
  blocks:itemNumbers.length?[{
    id:"items-"+pageNumber,
    type:"items_table",
    rows:itemNumbers.map(itemNumber=>({itemNumber,height:20,geometryAvailable:true,renderedFragmentCount:1,cellOverflowAxes:[]}))
  }]:[],
  ...metadata
});

const audit=pages=>analyzeRenderedInvoiceMetrics({pages},{pageSize:"A4",orientation:"portrait"});
const warning=(result,id)=>result.warnings.find(item=>item.id===id);

test("a measured empty invoice sheet is reported as a blank printed page",()=>{
  const result=audit([
    page(1,[1],{
      width:794,height:1123,visibilityMeasured:true,
      visibleBlockCount:1,visibleBackgroundImageCount:0,visibleBackgroundFrameCount:0
    }),
    page(2,[],{
      width:794,height:1123,visibilityMeasured:true,
      visibleBlockCount:0,visibleBackgroundImageCount:0,visibleBackgroundFrameCount:0
    })
  ]);
  const issue=warning(result,"blank-rendered-page-2");
  assert.ok(issue,"an empty rendered sheet must not silently pass print validation");
  assert.equal(issue.severity,"error");
  assert.equal(issue.pageNumber,2);
});

test("intentional visible page artwork prevents a false blank-page warning",()=>{
  const cases=[
    {visibleBlockCount:0,visibleBackgroundImageCount:1,visibleBackgroundFrameCount:0},
    {visibleBlockCount:0,visibleBackgroundImageCount:0,visibleBackgroundFrameCount:1},
    {visibleBlockCount:1,visibleBackgroundImageCount:0,visibleBackgroundFrameCount:0}
  ];
  cases.forEach(metadata=>{
    const result=audit([page(1,[],{
      width:794,height:1123,visibilityMeasured:true,
      ...metadata
    })]);
    assert.equal(warning(result,"blank-rendered-page-1"),undefined);
  });
});

test("partial legacy measurements do not guess that an invoice page is blank",()=>{
  const result=audit([page(1,[],{width:794,height:1123})]);
  assert.equal(warning(result,"blank-rendered-page-1"),undefined);
});

test("Range fragments from mixed script fonts are grouped by visual line centre",()=>{
  // Gujarati glyph boxes and Latin glyph boxes can start at different vertical
  // coordinates while sharing a baseline. They must still count as one line.
  const fragments=[
    {top:100,height:10},
    {top:98,height:14},
    {top:99,height:12},
    {top:114,height:10},
    {top:112,height:14},
    {top:128,height:10}
  ];
  assert.equal(countRenderedTextLinesFromRects(fragments),3);
  assert.equal(countRenderedTextLinesFromRects([]),0);
});





test("paper and print dimensions use a tight physical-size tolerance",()=>{
  const slightlyScaled=audit([page(1,[1],{
    width:790,
    height:1123
  })]);
  const paperIssue=warning(slightlyScaled,"page-size-mismatch-1");
  assert.ok(paperIssue,
    "a page about one millimetre narrower than A4 must not pass on a loose percentage threshold");
  assert.equal(paperIssue.severity,"error");

  const printStyles={
    available:true,
    cssText:"@page { size: A4 portrait; margin: 0; } @media print { .design-sheet { width: 208mm; height: 297mm; margin: 0; break-after: page; } .design-sheet.is-last-page { break-after: auto; } }",
    unreadableStyleSheetCount:0
  };
  const printSheetGeometry=measureInvoicePrintSheetGeometry(printStyles);
  const printResult=analyzeRenderedInvoiceMetrics({
    printStyles,
    printSheetGeometry,
    pages:[{
      pageNumber:1,isLastPage:true,width:794,height:1123,
      blocks:[]
    }]
  },{pageSize:"A4",orientation:"portrait"});
  const printIssue=warning(printResult,"print-preview-dimension-mismatch-1");
  assert.ok(printIssue,
    "a print-only width drift of about two millimetres must be flagged");
  assert.equal(printResult.pageLayouts[0].printDimensionsMatch,false);

  const nearPrintMismatchStyles={
    ...printStyles,
    cssText:printStyles.cssText.replace("width: 208mm","width: 209.2mm")
  };
  const nearPrintGeometry=measureInvoicePrintSheetGeometry(nearPrintMismatchStyles);
  const nearPrintMismatch=analyzeRenderedInvoiceMetrics({
    printStyles:nearPrintMismatchStyles,
    printSheetGeometry:nearPrintGeometry,
    pages:[{pageNumber:1,isLastPage:true,width:794,height:1123,blocks:[]}]
  },{pageSize:"A4",orientation:"portrait"});
  assert.ok(warning(nearPrintMismatch,"print-preview-dimension-mismatch-1"),
    "a print-only width drift of about 0.8 mm must not be hidden by the page-size tolerance");

  const matching=audit([page(1,[1],{
    width:792,
    height:1123
  })]);
  assert.equal(warning(matching,"page-size-mismatch-1"),undefined,
    "sub-millimetre browser rounding must remain within tolerance");
});

test("multipage print validation catches small differences between physical sheet sizes",()=>{
  const result=audit([
    page(1,[1],{width:794,height:1123}),
    page(2,[2],{width:791,height:1123})
  ]);
  const issue=warning(result,"inconsistent-page-size-2");
  assert.ok(issue,
    "a three-pixel width change across pages must be caught before it can shift the printed sequence");
  assert.equal(issue.severity,"error");
});

test("single-page invoices do not receive an irrelevant repeating item-heading warning", () => {
  const result = audit([page(1, [1], {
    width: 794,
    height: 1123,
    blocks: [{
      id: "items",
      type: "items_table",
      visible: true,
      tablePresent: true,
      headerPresent: true,
      headerVisible: true,
      headerDisplay: "block",
      headerLabels: ["Item", "Quantity"],
      rows: [{ itemNumber: 1, visible: true, height: 20, geometryAvailable: true, renderedFragmentCount: 1, cellOverflowAxes: [] }]
    }]
  })]);

  assert.equal(warning(result, "table-header-repeat-1-items"), undefined,
    "a single printed page does not need a repeating table heading");
});

test("a non-repeating item heading is still warned on continuation pages", () => {
  const table = (display, itemNumber) => ({
    id: "items",
    type: "items_table",
    visible: true,
    tablePresent: true,
    headerPresent: true,
    headerVisible: true,
    headerDisplay: display,
    headerLabels: ["Item", "Quantity"],
    rows: [{ itemNumber, visible: true, height: 20, geometryAvailable: true, renderedFragmentCount: 1, cellOverflowAxes: [] }]
  });
  const result = audit([
    page(1, [1], { width: 794, height: 1123, blocks: [table("table-header-group", 1)] }),
    page(2, [2], { width: 794, height: 1123, isContinuation: true, blocks: [table("block", 2)] })
  ]);

  assert.equal(warning(result, "table-header-repeat-1-items"), undefined);
  assert.ok(warning(result, "table-header-repeat-2-items"),
    "a continuation sheet must retain a browser-repeatable table header");
});

test("visible page-number badge is used when the caption counter is hidden",()=>{
  const rect=(left,top,width,height)=>({
    left,top,right:left+width,bottom:top+height,width,height
  });
  const styles=new Map();
  const makeSheet=pageNumber=>{
    const sheet={
      parentElement:null,
      clientWidth:794,clientHeight:1123,
      classList:{contains:name=>name==="design-sheet"||(name==="is-last-page"&&pageNumber===2)},
      getBoundingClientRect:()=>rect(0,0,794,1123),
      getAttribute:name=>({
        "data-page-number":String(pageNumber),
        "data-page-total-pages":"2",
        "data-page-continuation":pageNumber===2?"true":"false"
      }[name]??null),
      querySelector:selector=>{
        if(selector===".design-content-area")return null;
        if(selector===".design-item-caption-meta")return caption;
        if(selector===".design-page-number")return badge;
        if(selector===".design-item-caption-title")return title;
        return null;
      },
      querySelectorAll:()=>[]
    };
    const caption={
      parentElement:sheet,textContent:"Page 0 of 0",
      getBoundingClientRect:()=>rect(30,30,120,18)
    };
    const badge={
      parentElement:sheet,textContent:"Page "+pageNumber+" of 2",
      getBoundingClientRect:()=>rect(700,30,70,18)
    };
    const title={
      parentElement:sheet,textContent:pageNumber===2?"ITEM DETAILS · CONTINUED":"ITEM DETAILS",
      getBoundingClientRect:()=>rect(30,55,300,20)
    };
    styles.set(sheet,{display:"block",visibility:"visible",opacity:"1"});
    styles.set(caption,{display:"none",visibility:"visible",opacity:"1"});
    styles.set(badge,{display:"block",visibility:"visible",opacity:"1"});
    styles.set(title,{display:"block",visibility:"visible",opacity:"1"});
    return sheet;
  };
  const first=makeSheet(1);
  const second=makeSheet(2);
  const documentRef={
    styleSheets:[],
    fonts:{status:"loaded"},
    querySelectorAll:selector=>selector===".design-sheet"?[first,second]:[],
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"block",visibility:"visible",opacity:"1",contentVisibility:"visible",
      overflow:"visible",overflowX:"visible",overflowY:"visible",contain:"none"
    }}
  };

  const measured=measureRenderedInvoiceDocument(documentRef);
  assert.equal(measured.pages[0].pageNumberLabel.source,"badge");
  assert.equal(measured.pages[1].pageNumberLabel.source,"badge");
  assert.equal(measured.pages[0].pageNumberLabel.visible,true);
  assert.equal(measured.pages[1].pageNumberLabel.visible,true);
  assert.equal(measured.pages[1].pageNumberLabel.text,"Page 2 of 2");
  const result=analyzeRenderedInvoiceMetrics(measured,{pageSize:"A4",orientation:"portrait"});
  assert.equal(warning(result,"page-number-label-mismatch-1"),undefined);
  assert.equal(warning(result,"page-number-label-mismatch-2"),undefined);
});

test("page counters and continued headings use only visible child text runs",()=>{
  const rect=(left,top,width,height)=>({
    left,top,right:left+width,bottom:top+height,width,height
  });
  const styles=new Map();
  const rangeRects=new Map();
  const makeText=(text,parent)=>{
    const node={nodeType:3,textContent:text,parentElement:parent,parentNode:parent};
    rangeRects.set(node,[]);
    return node;
  };
  const makeSpan=(text,parent,visibility)=>{
    const span={nodeType:1,textContent:text,childNodes:[],parentElement:parent,
      classList:{contains:()=>false}};
    const textNode=makeText(text,span);
    span.childNodes=[textNode];
    styles.set(span,{display:"inline",visibility,opacity:"1"});
    return span;
  };
  const makeSheet=pageNumber=>{
    const sheet={
      parentElement:null,
      clientWidth:794,clientHeight:1123,
      classList:{contains:name=>name==="design-sheet"||(name==="is-last-page"&&pageNumber===2)},
      getBoundingClientRect:()=>rect(0,0,794,1123),
      getAttribute:name=>({
        "data-page-number":String(pageNumber),
        "data-page-total-pages":"2",
        "data-page-continuation":pageNumber===2?"true":"false"
      }[name]??null),
      querySelector:selector=>{
        if(selector===".design-content-area")return null;
        if(selector===".design-item-caption-meta")return label;
        if(selector===".design-page-number")return null;
        if(selector===".design-item-caption-title")return title;
        return null;
      },
      querySelectorAll:()=>[]
    };
    const label={
      nodeType:1,parentElement:sheet,
      getBoundingClientRect:()=>rect(30,30,120,18),
      childNodes:[],textContent:""
    };
    const title={
      nodeType:1,parentElement:sheet,
      getBoundingClientRect:()=>rect(30,55,300,20),
      childNodes:[],textContent:""
    };
    const labelVisible=makeText("Page "+pageNumber+" of 2",label);
    const titleVisible=makeText("ITEM DETAILS",title);
    label.childNodes=[labelVisible];
    title.childNodes=[titleVisible];
    label.textContent=labelVisible.textContent;
    title.textContent=titleVisible.textContent;
    if(pageNumber===2){
      const hiddenCounter=makeSpan(" Page 1 of 2",label,"hidden");
      const hiddenContinued=makeSpan(" · CONTINUED",title,"hidden");
      label.childNodes.push(hiddenCounter);
      title.childNodes.push(hiddenContinued);
      label.textContent+=hiddenCounter.textContent;
      title.textContent+=hiddenContinued.textContent;
    }
    styles.set(sheet,{display:"block",visibility:"visible",opacity:"1"});
    styles.set(label,{display:"block",visibility:"visible",opacity:"1"});
    styles.set(title,{display:"block",visibility:"visible",opacity:"1"});
    return sheet;
  };
  const first=makeSheet(1);
  const second=makeSheet(2);
  const documentRef={
    styleSheets:[],
    fonts:{status:"loaded"},
    querySelectorAll:selector=>selector===".design-sheet"?[first,second]:[],
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"block",visibility:"visible",opacity:"1",contentVisibility:"visible",
      overflow:"visible",overflowX:"visible",overflowY:"visible",contain:"none"
    }},
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };

  const measured=measureRenderedInvoiceDocument(documentRef);
  assert.equal(measured.pages[1].pageNumberLabel.text,"Page 2 of 2",
    "hidden alternate numbering text must not affect page-counter parsing");
  assert.equal(measured.pages[1].pageNumberLabel.pageNumber,2);
  assert.equal(measured.pages[1].continuationCaption.text,"ITEM DETAILS",
    "hidden continuation fallback text must not make a missing heading appear present");
  assert.equal(measured.pages[1].continuationCaption.containsContinuation,false);
  const result=analyzeRenderedInvoiceMetrics(measured,{pageSize:"A4",orientation:"portrait"});
  assert.ok(warning(result,"continuation-caption-missing-2"));
  assert.equal(warning(result,"page-number-label-mismatch-2"),undefined,
    "the actual visible page counter remains correct");
});

test("page numbers and continuation headings inside transparent ancestors are not considered visible",()=>{
  const rect=(left,top,width,height)=>({
    left,top,right:left+width,bottom:top+height,width,height
  });
  const styleMap=new Map();
  const makeSheet=(pageNumber,{transparent=false,last=false}={})=>{
    const sheet={
      parentElement:null,
      clientWidth:794,clientHeight:1123,
      classList:{contains:name=>name==="design-sheet"||(name==="is-last-page"&&last)},
      getBoundingClientRect:()=>rect(0,0,794,1123),
      getAttribute:name=>({
        "data-page-number":String(pageNumber),
        "data-page-total-pages":"2",
        "data-page-continuation":pageNumber===2?"true":"false"
      }[name]??null),
      querySelector:selector=>{
        if(selector===".design-content-area")return null;
        if(selector===".design-item-caption-meta")return label;
        if(selector===".design-page-number")return null;
        if(selector===".design-item-caption-title")return title;
        return null;
      },
      querySelectorAll:()=>[]
    };
    const parent=transparent?{
      parentElement:sheet,
      getBoundingClientRect:()=>rect(0,0,794,1123)
    }:sheet;
    const label={
      parentElement:parent,
      textContent:"Page "+pageNumber+" of 2",
      getBoundingClientRect:()=>rect(30,30,120,18)
    };
    const title={
      parentElement:parent,
      textContent:pageNumber===2?"ITEM DETAILS · CONTINUED":"ITEM DETAILS",
      getBoundingClientRect:()=>rect(30,55,300,20)
    };
    styleMap.set(sheet,{display:"block",visibility:"visible",opacity:"1",contentVisibility:"visible"});
    styleMap.set(label,{display:"block",visibility:"visible",opacity:"1"});
    styleMap.set(title,{display:"block",visibility:"visible",opacity:"1"});
    if(transparent)styleMap.set(parent,{display:"block",visibility:"visible",opacity:"0"});
    return sheet;
  };
  const first=makeSheet(1);
  const second=makeSheet(2,{transparent:true,last:true});
  const documentRef={
    styleSheets:[],
    fonts:{status:"loaded",forEach:()=>{}},
    querySelectorAll:selector=>selector===".design-sheet"?[first,second]:[],
    defaultView:{getComputedStyle:element=>styleMap.get(element)||{
      display:"block",visibility:"visible",opacity:"1",contentVisibility:"visible",
      overflow:"visible",overflowX:"visible",overflowY:"visible",contain:"none"
    }}
  };

  const measured=measureRenderedInvoiceDocument(documentRef);
  assert.equal(measured.pages[0].pageNumberLabel.visible,true);
  assert.equal(measured.pages[1].pageNumberLabel.visible,false,
    "an opaque page-number child cannot override a transparent ancestor");
  assert.equal(measured.pages[1].continuationCaption.visible,false,
    "a continued heading inside the same transparent ancestor is not printed");
  const result=analyzeRenderedInvoiceMetrics(measured,{pageSize:"A4",orientation:"portrait"});
  assert.ok(warning(result,"page-number-label-mismatch-2"));
  assert.ok(warning(result,"continuation-caption-missing-2"));
});

test("badge-numbered continuation pages still require a visible continued item heading",()=>{
  const pages=[
    page(1,[1],{
      width:794,height:1123,
      pageNumberLabel:{
        measured:true,source:"badge",visible:true,
        text:"Page 1 of 2",pageNumber:1,totalPages:2
      },
      continuationCaption:{
        measured:true,exists:true,visible:true,
        text:"ITEM DETAILS",containsContinuation:false
      }
    }),
    page(2,[2],{
      width:794,height:1123,
      isContinuation:true,
      pageNumberLabel:{
        measured:true,source:"badge",visible:true,
        text:"Page 2 of 2",pageNumber:2,totalPages:2
      },
      continuationCaption:{
        measured:true,exists:true,visible:true,
        text:"ITEM DETAILS",containsContinuation:false
      }
    })
  ];
  const result=audit(pages);
  const issue=warning(result,"continuation-caption-missing-2");
  assert.ok(issue,
    "a page-number badge must not disable the independent continuation-heading audit");
  assert.equal(result.pageLayouts[1].continuationCaptionChecked,true);
  assert.equal(result.pageLayouts[1].continuationCaptionCorrect,false);

  const correctlyLabelled=audit(pages.map((item,index)=>index===1?{
    ...item,
    continuationCaption:{
      measured:true,exists:true,visible:true,
      text:"ITEM DETAILS · CONTINUED",containsContinuation:true
    }
  }:item));
  assert.equal(warning(correctlyLabelled,"continuation-caption-missing-2"),undefined);
  assert.equal(correctlyLabelled.pageLayouts[1].continuationCaptionCorrect,true);
});

test("continuation headings are audited even when page numbers cannot be measured",()=>{
  const result=audit([
    page(1,[1]),
    page(2,[2],{
      isContinuation:true,
      continuationCaption:{
        measured:true,exists:true,visible:true,
        text:"ITEM DETAILS",containsContinuation:false
      }
    })
  ]);
  const issue=warning(result,"continuation-caption-missing-2");
  assert.ok(issue,
    "the continuation caption is measurable and should be checked independently of page-number support");
  assert.equal(result.pageLayouts[1].continuationCaptionChecked,true);
  assert.equal(result.pageLayouts[1].continuationCaptionCorrect,false);
  assert.equal(warning(result,"page-number-label-mismatch-2"),undefined,
    "unavailable page-number measurements should not create a false missing-label warning");
});

test("a measured split item row is a print-blocking error even when keep-together CSS is declared",()=>{
 const result=audit([page(1,[1],{
  width:794,height:1123,
  blocks:[{
   id:"items-1",type:"items_table",
   bounds:{left:20,top:80,right:760,bottom:1040,width:740,height:960},
   rows:[{
    itemNumber:1,label:"Long embroidered item",visible:true,geometryAvailable:true,
    top:180,bottom:300,left:20,right:760,height:120,
    renderedFragmentCount:2,
    renderedFragments:[
     {left:20,top:180,right:760,bottom:235,width:740,height:55},
     {left:20,top:245,right:760,bottom:300,width:740,height:55}
    ],
    cellOverflowAxes:[],breakInside:"avoid",pageBreakInside:"avoid"
   }]
  }]
 })]);
 const split=warning(result,"item-row-split-1-items-1-1");
 assert.ok(split,"the real rendered split must remain visible even when CSS declares keep-together");
 assert.equal(split.severity,"error");
 assert.equal(split.renderedFragmentCount,2);
 assert.equal(split.renderedFragments.length,2);
 assert.equal(warning(result,"item-row-break-1-items-1-1"),undefined,
  "the separate missing-rule warning is redundant when the browser has already proven a row split");
 assert.equal(result.hasErrors,true);
});

test("hidden or unmeasured split item rows do not create false print-blocking errors",()=>{
 const hidden=audit([page(1,[1],{
  width:794,height:1123,
  blocks:[{
   id:"items-1",type:"items_table",
   bounds:{left:20,top:80,right:760,bottom:1040},
   rows:[{
    itemNumber:1,visible:false,geometryAvailable:false,renderedFragmentCount:3,
    renderedFragments:[{left:20,top:100,right:760,bottom:160,width:740,height:60}]
   }]
  }]
 })]);
 const unavailable=audit([page(1,[1],{
  width:794,height:1123,
  blocks:[{
   id:"items-1",type:"items_table",
   bounds:{left:20,top:80,right:760,bottom:1040},
   rows:[{
    itemNumber:1,visible:true,geometryAvailable:false,renderedFragmentCount:3,
    renderedFragments:[{left:20,top:100,right:760,bottom:160,width:740,height:60}]
   }]
  }]
 })]);
 assert.equal(warning(hidden,"item-row-split-1-items-1-1"),undefined);
 assert.equal(warning(unavailable,"item-row-split-1-items-1-1"),undefined);
});

test("item rows without an explicit page keep-together rule are warned before printing",()=>{
 const result=audit([page(1,[1],{width:794,height:1123})]);
 const issue=warning(result,"item-row-break-1-items-1-1");
 assert.ok(issue,"missing CSS declarations must not silently pass pagination validation");
 assert.equal(issue.severity,"warning");
 assert.equal(issue.breakInside,"auto");
 assert.equal(issue.pageBreakInside,"auto");
});

test("item rows accept only page-level keep-together rules, not column-only avoidance",()=>{
 const result=audit([page(1,[1],{
  width:794,height:1123,
  blocks:[{
   id:"items-1",type:"items_table",
   rows:[{itemNumber:1,height:20,geometryAvailable:true,renderedFragmentCount:1,
    cellOverflowAxes:[],breakInside:"avoid-column",pageBreakInside:"auto"}]
  }]
 })]);
 assert.ok(warning(result,"item-row-break-1-items-1-1"),
  "avoid-column does not guarantee that a row stays on one printed page");
});

test("item rows with an explicit page keep-together rule do not produce pagination warnings",()=>{
 const result=audit([page(1,[1],{
  width:794,height:1123,
  blocks:[{
   id:"items-1",type:"items_table",
   rows:[{itemNumber:1,height:20,geometryAvailable:true,renderedFragmentCount:1,
    cellOverflowAxes:[],breakInside:"avoid",pageBreakInside:"auto"}]
  }]
 })]);
 assert.equal(warning(result,"item-row-break-1-items-1-1"),undefined);
});

test("blank-table cell measurements detect text outside the available cell content box",()=>{
 const textElement={textContent:"A long note",scrollWidth:110,clientWidth:90,scrollHeight:12,clientHeight:12};
 const cell={
  textContent:"A long note",
  clientLeft:1,clientTop:1,clientWidth:100,clientHeight:24,
  scrollWidth:110,scrollHeight:24,
  getBoundingClientRect:()=>({left:10,top:20,right:112,bottom:46,width:102,height:26}),
  querySelector:()=>textElement
 };
 const documentRef={
  defaultView:{getComputedStyle:()=>({
   paddingLeft:"4px",paddingRight:"4px",paddingTop:"2px",paddingBottom:"2px",
   fontSize:"8px",fontFamily:"Arial"
  })},
  createRange:()=>({
   selectNodeContents:()=>{},
   getClientRects:()=>[{left:15,top:25,right:115,bottom:35,width:100,height:10}],
   detach:()=>{}
  })
 };
 const measured=measureRenderedInvoiceTableCellText(documentRef,cell);
 assert.deepEqual(measured.overflowAxes,["width"]);
 assert.equal(measured.text,"A long note");
 assert.equal(measured.fontSizePx,8);
 assert.ok(measured.widthOverflowRatio>1,
  "a single-line cell overflow must report a measurable horizontal overflow ratio");
 assert.ok(measured.contentWidthPx>0);
});

test("a table cell uses one Range measurement for both line count and overflow",()=>{
 let rangeCreationCount=0;
 let detachCount=0;
 const textElement={
  textContent:"Two rendered lines",
  scrollWidth:65,clientWidth:65,scrollHeight:22,clientHeight:22,
  getBoundingClientRect:()=>({left:15,top:25,right:80,bottom:47,width:65,height:22})
 };
 const cell={
  textContent:"Two rendered lines",
  clientLeft:1,clientTop:1,clientWidth:75,clientHeight:32,
  scrollWidth:75,scrollHeight:32,
  getBoundingClientRect:()=>({left:10,top:20,right:87,bottom:54,width:77,height:34}),
  querySelector:()=>textElement
 };
 const documentRef={
  defaultView:{getComputedStyle:()=>({
   paddingLeft:"4px",paddingRight:"4px",paddingTop:"2px",paddingBottom:"2px",
   fontSize:"8px",fontFamily:"Arial"
  })},
  createRange:()=>{
   rangeCreationCount+=1;
   return {
    selectNodeContents:()=>{},
    getClientRects:()=>[
     {left:15,top:25,right:58,bottom:35,width:43,height:10},
     {left:15,top:37,right:75,bottom:47,width:60,height:10}
    ],
    detach:()=>{detachCount+=1;}
   };
  }
 };
 const measured=measureRenderedInvoiceTableCellText(documentRef,cell,11);
 assert.equal(rangeCreationCount,1);
 assert.equal(detachCount,1);
 assert.equal(measured.actualLines,2);
 assert.equal(measured.lineCountSource,"range");
 assert.deepEqual(measured.overflowAxes,[]);
 assert.deepEqual(measured.rangeOverflowAxes,[]);
});

test("table cell line-count measurement falls back to rendered height if Range is unavailable",()=>{
 const textElement={
  textContent:"Height fallback",
  scrollWidth:40,clientWidth:40,scrollHeight:24,clientHeight:24,
  getBoundingClientRect:()=>({left:5,top:8,right:45,bottom:32,width:40,height:24})
 };
 const cell={
  textContent:"Height fallback",
  clientWidth:50,clientHeight:30,scrollWidth:50,scrollHeight:30,
  getBoundingClientRect:()=>({left:0,top:0,right:50,bottom:30,width:50,height:30}),
  querySelector:()=>textElement
 };
 const documentRef={
  defaultView:{getComputedStyle:()=>({
   paddingLeft:"2px",paddingRight:"2px",paddingTop:"2px",paddingBottom:"2px",
   fontSize:"8px",lineHeight:"12px",fontFamily:"Arial"
  })},
  createRange:()=>null
 };
 const measured=measureRenderedInvoiceTableCellText(documentRef,cell);
 assert.equal(measured.actualLines,2);
 assert.equal(measured.lineCountSource,"height");
 assert.deepEqual(measured.overflowAxes,[]);
});


test("table-cell text audit ignores hidden alternate runs and their scroll dimensions",()=>{
  const rect=(left,top,right,bottom)=>({
    left,top,right,bottom,width:right-left,height:bottom-top
  });
  const cell={
    textContent:"Visible item descriptionHidden long cell fallback",
    clientLeft:0,clientTop:0,clientWidth:100,clientHeight:30,
    scrollWidth:260,scrollHeight:90,
    getBoundingClientRect:()=>rect(0,0,100,30),
    querySelector:selector=>selector===".design-cell-text"?textElement:null
  };
  const textElement={
    nodeType:1,textContent:cell.textContent,
    clientWidth:100,clientHeight:30,scrollWidth:240,scrollHeight:84,
    getBoundingClientRect:()=>rect(0,0,100,30),
    childNodes:[],parentElement:cell,
    classList:{contains:()=>false}
  };
  const makeSpan=(text,visibility,textAlign,coordinates)=>{
    const textNode={nodeType:3,textContent:text};
    const span={
      nodeType:1,textContent:text,childNodes:[textNode],parentElement:textElement,
      classList:{contains:()=>false}
    };
    textNode.parentNode=span;
    textNode.parentElement=span;
    return {span,textNode,visibility,textAlign,coordinates};
  };
  const visiblePart=makeSpan("Visible item description","visible","left",rect(6,8,86,18));
  const hiddenPart=makeSpan("Hidden long cell fallback","hidden","right",rect(105,8,245,18));
  textElement.childNodes=[visiblePart.span,hiddenPart.span];
  const styles=new Map([
    [cell,{paddingLeft:"0px",paddingRight:"0px",paddingTop:"0px",paddingBottom:"0px"}],
    [textElement,{display:"block",visibility:"visible",opacity:"1",fontSize:"9px",fontFamily:"Arial",lineHeight:"11px"}],
    [visiblePart.span,{display:"inline",visibility:"visible",opacity:"1",textAlign:"left"}],
    [hiddenPart.span,{display:"inline",visibility:"hidden",opacity:"1",textAlign:"right"}]
  ]);
  const rangeRects=new Map([
    [visiblePart.textNode,[visiblePart.coordinates]],
    [hiddenPart.textNode,[hiddenPart.coordinates]]
  ]);
  const documentRef={
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"inline",visibility:"visible",opacity:"1",fontSize:"9px",
      fontFamily:"Arial",lineHeight:"11px",textAlign:"left"
    }},
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };

  const measured=measureRenderedInvoiceTableCellText(documentRef,cell,11);
  assert.equal(measured.text,"Visible item description");
  assert.equal(measured.textLength,"Visible item description".length);
  assert.equal(measured.hasVisibleText,true);
  assert.equal(measured.actualLines,1);
  assert.deepEqual(measured.overflowAxes,[]);
  assert.deepEqual(measured.rangeOverflowAxes,[]);
  assert.equal(measured.widthOverflowRatio,1);
  assert.equal(measured.renderedTextBounds.right,86);
  assert.equal(measured.scrollGeometryReliable,false,
    "hidden alternate text makes the parent cell's scroll dimensions untrustworthy");
  const hiddenOnlyCell={
    ...cell,
    textContent:"Hidden long cell fallback",
    querySelector:()=>({
      ...textElement,
      textContent:"Hidden long cell fallback",
      childNodes:[hiddenPart.span]
    })
  };
  const hiddenOnly=measureRenderedInvoiceTableCellText(documentRef,hiddenOnlyCell,11);
  assert.equal(hiddenOnly.hasVisibleText,false);
  assert.equal(hiddenOnly.textLength,0);
  assert.deepEqual(hiddenOnly.overflowAxes,[]);
});


test("multilingual table-cell measurement preserves visible spaces between script runs",()=>{
  const rect=(left,top,right,bottom)=>({
    left,top,right,bottom,width:right-left,height:bottom-top
  });
  const textElement={
    nodeType:1,textContent:"ગુજરાતી નમૂનો hidden fallback",
    clientWidth:100,clientHeight:24,scrollWidth:220,scrollHeight:60,
    getBoundingClientRect:()=>rect(0,0,100,24),
    childNodes:[]
  };
  const cell={
    clientLeft:0,clientTop:0,clientWidth:100,clientHeight:24,
    scrollWidth:220,scrollHeight:60,
    getBoundingClientRect:()=>rect(0,0,100,24),
    querySelector:()=>textElement
  };
  textElement.parentElement=cell;
  const makeSpan=(text,visibility,left,right)=>{
    const textNode={nodeType:3,textContent:text};
    const span={
      nodeType:1,textContent:text,childNodes:[textNode],parentElement:textElement,
      classList:{contains:()=>false}
    };
    textNode.parentElement=span;
    textNode.parentNode=span;
    return {span,textNode,rect:rect(left,8,right,18),visibility};
  };
  const gujarati=makeSpan("ગુજરાતી","visible",8,34);
  const hindi=makeSpan("નમૂનો","visible",40,66);
  const hidden=makeSpan("hidden fallback","hidden",112,220);
  const separator={nodeType:3,textContent:" ",parentElement:textElement,parentNode:textElement};
  textElement.childNodes=[gujarati.span,separator,hindi.span,hidden.span];
  const styles=new Map([
    [cell,{paddingLeft:"0px",paddingRight:"0px",paddingTop:"0px",paddingBottom:"0px"}],
    [textElement,{display:"block",visibility:"visible",opacity:"1",fontSize:"9px",fontFamily:"Arial",lineHeight:"11px"}],
    [gujarati.span,{display:"inline",visibility:"visible",opacity:"1"}],
    [hindi.span,{display:"inline",visibility:"visible",opacity:"1"}],
    [hidden.span,{display:"inline",visibility:"hidden",opacity:"1"}]
  ]);
  const rangeRects=new Map([
    [gujarati.textNode,[gujarati.rect]],
    [hindi.textNode,[hindi.rect]],
    [hidden.textNode,[hidden.rect]]
  ]);
  const documentRef={
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"inline",visibility:"visible",opacity:"1",fontSize:"9px",
      fontFamily:"Arial",lineHeight:"11px"
    }},
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };

  const measured=measureRenderedInvoiceTableCellText(documentRef,cell,11);
  assert.equal(measured.text,"ગુજરાતી નમૂનો",
    "visible separator text nodes must be retained when hidden alternate spans are filtered");
  assert.equal(measured.textLength,"ગુજરાતી નમૂનો".length);
  assert.deepEqual(measured.overflowAxes,[]);
  assert.equal(measured.renderedTextBounds.right,66);
  assert.equal(measured.scrollGeometryReliable,false);
});


test("cell overflow uses the content edge and preserves Range overflow when hidden scroll geometry is ignored",()=>{
  const rect=(left,top,right,bottom)=>({
    left,top,right,bottom,width:right-left,height:bottom-top
  });
  const cell={
    clientLeft:0,clientTop:0,clientWidth:100,clientHeight:24,
    scrollWidth:240,scrollHeight:60,
    getBoundingClientRect:()=>rect(0,0,100,24),
    querySelector:()=>textElement
  };
  const textElement={
    nodeType:1,textContent:"Visible valueHidden alternate",
    clientWidth:100,clientHeight:24,scrollWidth:220,scrollHeight:54,
    getBoundingClientRect:()=>rect(0,0,100,24),
    childNodes:[],parentElement:cell
  };
  const makeSpan=(text,visibility,coordinates)=>{
    const textNode={nodeType:3,textContent:text};
    const span={
      nodeType:1,textContent:text,childNodes:[textNode],parentElement:textElement,
      classList:{contains:()=>false}
    };
    textNode.parentElement=span;
    textNode.parentNode=span;
    return {span,textNode,coordinates};
  };
  const visible=makeSpan("Visible value","visible",rect(8,8,98,18));
  const hidden=makeSpan("Hidden alternate","hidden",rect(112,8,230,18));
  textElement.childNodes=[visible.span,hidden.span];
  const styles=new Map([
    [cell,{paddingLeft:"5px",paddingRight:"5px",paddingTop:"0px",paddingBottom:"0px"}],
    [textElement,{display:"block",visibility:"visible",opacity:"1",fontSize:"9px",fontFamily:"Arial"}],
    [visible.span,{display:"inline",visibility:"visible",opacity:"1"}],
    [hidden.span,{display:"inline",visibility:"hidden",opacity:"1"}]
  ]);
  const rangeRects=new Map([
    [visible.textNode,[visible.coordinates]],
    [hidden.textNode,[hidden.coordinates]]
  ]);
  const documentRef={
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"inline",visibility:"visible",opacity:"1",fontSize:"9px",fontFamily:"Arial"
    }},
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };
  const measured=measureRenderedInvoiceTableCellText(documentRef,cell);
  assert.deepEqual(measured.overflowAxes,["width"]);
  assert.deepEqual(measured.rangeOverflowAxes,["width"],
    "cell-content overflow remains visible to item-row audits even when scroll dimensions are unreliable");
  assert.equal(measured.scrollGeometryReliable,false);
  assert.ok(measured.widthOverflowRatio>1.02&&measured.widthOverflowRatio<1.05,
    "the required width must include the text's offset beyond the padded content edge");
});

test("actual rendered text extent drives safe widening when hidden fallback text inflates scroll dimensions",()=>{
  const rect=(left,top,right,bottom)=>({
    left,top,right,bottom,width:right-left,height:bottom-top
  });
  const block={
    nodeType:1,textContent:"Visible addressHidden long alternate",
    clientWidth:100,clientHeight:30,scrollWidth:260,scrollHeight:80,
    getBoundingClientRect:()=>rect(0,0,100,30),
    childNodes:[],classList:{contains:()=>false}
  };
  const makeSpan=(text,visibility,coordinates)=>{
    const textNode={nodeType:3,textContent:text};
    const span={
      nodeType:1,textContent:text,childNodes:[textNode],parentElement:block,
      classList:{contains:()=>false}
    };
    textNode.parentElement=span;
    textNode.parentNode=span;
    return {span,textNode,coordinates};
  };
  const visible=makeSpan("Visible address","visible",rect(20,8,120,18));
  const hidden=makeSpan("Hidden long alternate","hidden",rect(110,8,250,18));
  block.childNodes=[visible.span,hidden.span];
  const styles=new Map([
    [block,{display:"block",visibility:"visible",opacity:"1",textAlign:"left",direction:"ltr"}],
    [visible.span,{display:"inline",visibility:"visible",opacity:"1",textAlign:"left",direction:"ltr"}],
    [hidden.span,{display:"inline",visibility:"hidden",opacity:"1",textAlign:"right",direction:"ltr"}]
  ]);
  const rangeRects=new Map([
    [visible.textNode,[visible.coordinates]],
    [hidden.textNode,[hidden.coordinates]]
  ]);
  const documentRef={
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"inline",visibility:"visible",opacity:"1",textAlign:"left",direction:"ltr"
    }},
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };
  const metrics=measureRenderedTextContent(documentRef,block);
  assert.equal(metrics.contentWidthPx,120,
    "the measured content extent must include text's actual right-edge offset");
  assert.deepEqual(metrics.overflowEdges,["right"]);
  assert.equal(metrics.leftAligned,true);
  const plan=buildSafeInvoiceTextBoxExpansionPlan([
    {id:"address",type:"field",x:10,y:10,w:35,h:8,visible:true}
  ],{blockId:"address",blockType:"field",axes:["width"]},[
    {blocks:[{id:"address",textMetrics:metrics}]}
  ]);
  assert.equal(plan.safe,true);
  assert.equal(plan.nextWidth,44.1);
});


test("blank-table row numbers use visible rows but hidden cells still disable unreliable scroll fallbacks",()=>{
  const rect=(left,top,width,height)=>({
    left,top,right:left+width,bottom:top+height,width,height
  });
  const styles=new Map();
  const rangeRects=new Map();
  const sheet={
    clientWidth:794,clientHeight:1123,parentElement:null,
    classList:{contains:name=>name==="design-sheet"||name==="is-last-page"},
    getBoundingClientRect:()=>rect(0,0,794,1123),
    getAttribute:name=>({
      "data-page-number":"1","data-page-total-pages":"1"
    }[name]??null),
    querySelector:()=>null,
    querySelectorAll:selector=>selector===".design-block"?[block]:[]
  };
  const makeCell=(text,top,visible,scrollWidth=100)=>{
    const cell={
      nodeType:1,textContent:text,childNodes:[],parentElement:null,
      clientLeft:0,clientTop:0,clientWidth:100,clientHeight:20,
      scrollWidth,scrollHeight:20,
      getBoundingClientRect:()=>rect(20,top,100,20),
      getAttribute:()=>null,
      querySelector:()=>null,
      querySelectorAll:()=>[]
    };
    const textNode={nodeType:3,textContent:text,parentElement:cell,parentNode:cell};
    cell.childNodes=[textNode];
    styles.set(cell,{
      display:"table-cell",visibility:visible?"visible":"hidden",opacity:"1",
      fontSize:"10px",fontFamily:"Arial",lineHeight:"12px",
      paddingLeft:"0px",paddingRight:"0px",paddingTop:"0px",paddingBottom:"0px"
    });
    rangeRects.set(textNode,visible?[rect(24,top+4,45,12)]:[rect(24,top+4,180,top+16)]);
    return cell;
  };
  const makeRow=(top,visible,text)=>{
    let cell;
    const row={
      nodeType:1,parentElement:null,
      getBoundingClientRect:()=>rect(20,top,100,20),
      querySelectorAll:selector=>selector==="th,td"?[cell]:[]
    };
    cell=makeCell(text,top,visible,visible?100:260);
    cell.parentElement=row;
    styles.set(row,{display:"table-row",visibility:visible?"visible":"hidden",opacity:"1"});
    return row;
  };
  const hiddenRow=makeRow(80,false,"Hidden fallback row");
  const visibleRow=makeRow(100,true,"Visible note");
  const headerCell=makeCell("Notes",60,true);
  const header={
    parentElement:null,
    getBoundingClientRect:()=>rect(20,60,100,20),
    querySelectorAll:selector=>selector==="th"?[headerCell]:[]
  };
  headerCell.parentElement=header;
  styles.set(header,{display:"table-header-group",visibility:"visible",opacity:"1"});
  const table={
    parentElement:null,
    scrollWidth:260,clientWidth:100,scrollHeight:80,clientHeight:60,
    getBoundingClientRect:()=>rect(20,60,100,60),
    querySelectorAll:selector=>{
      if(selector==="thead th")return [headerCell];
      if(selector==="tbody tr")return [hiddenRow,visibleRow];
      return [];
    }
  };
  const blankTable={
    parentElement:null,
    scrollWidth:260,clientWidth:100,scrollHeight:80,clientHeight:60,
    getBoundingClientRect:()=>rect(20,60,100,60),
    querySelector:selector=>selector==="table"?table:null
  };
  const block={
    parentElement:sheet,textContent:"Visible note",
    clientWidth:100,clientHeight:60,scrollWidth:260,scrollHeight:80,
    getBoundingClientRect:()=>rect(20,60,100,60),
    getAttribute:name=>({
      "data-block-id":"notes-grid","data-block-type":"blank_table",
      "data-block-label":"Notes"
    }[name]??null),
    querySelector:selector=>selector===".design-blank-table"?blankTable:null,
    querySelectorAll:()=>[]
  };
  hiddenRow.parentElement=table;
  visibleRow.parentElement=table;
  table.parentElement=blankTable;
  blankTable.parentElement=block;
  styles.set(sheet,{display:"block",visibility:"visible",opacity:"1"});
  styles.set(block,{display:"block",visibility:"visible",opacity:"1"});
  styles.set(blankTable,{display:"block",visibility:"visible",opacity:"1"});
  styles.set(table,{display:"table",visibility:"visible",opacity:"1"});
  const documentRef={
    styleSheets:[],
    fonts:{status:"loaded"},
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"inline",visibility:"visible",opacity:"1",contentVisibility:"visible",
      overflow:"visible",overflowX:"visible",overflowY:"visible",contain:"none",
      fontSize:"10px",fontFamily:"Arial",lineHeight:"12px",
      paddingLeft:"0px",paddingRight:"0px",paddingTop:"0px",paddingBottom:"0px"
    }},
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };

  const measured=measureRenderedInvoiceDocument(documentRef);
  const blank=measured.pages[0].blocks[0].blankTableMetrics;
  assert.equal(blank.rows.length,1,
    "hidden blank-table rows must not consume a printed row position");
  assert.equal(blank.rows[0].rowNumber,1,
    "the first visible row keeps row number 1 even when a hidden DOM row precedes it");
  assert.equal(blank.rows[0].cells[0].text,"Visible note");
  assert.equal(blank.scrollGeometryReliable,false,
    "hidden cell measurements must still suppress unreliable wrapper/table scroll fallbacks");
  const result=analyzeRenderedInvoiceMetrics(measured,{pageSize:"A4",orientation:"portrait"});
  assert.equal(warning(result,"blank-table-cell-overflow-1-notes-grid-row-1-column-1"),undefined);
  assert.equal(warning(result,"blank-table-overflow-1-notes-grid"),undefined,
    "an oversized hidden cell must not create a generic blank-table warning");
});

test("blank-table audit pinpoints an overflowing heading and the exact data row and column",()=>{
 const result=audit([page(1,[],{
  blocks:[{
   id:"notes-grid",type:"blank_table",label:"Notes",
   bounds:{left:10,top:20,right:200,bottom:180,width:190,height:160},
   contentWidth:190,clientWidth:190,contentHeight:160,clientHeight:160,
   blankTableMetrics:{
    wrapper:{scrollWidth:190,clientWidth:190,scrollHeight:160,clientHeight:160},
    table:{scrollWidth:190,clientWidth:190,scrollHeight:160,clientHeight:160},
    headerCells:[
     {columnIndex:0,text:"Customer",textLength:8,overflowAxes:["width"]},
     {columnIndex:1,text:"Description",textLength:11,overflowAxes:[]}
    ],
    rows:[{rowNumber:2,cells:[
     {columnIndex:0,columnLabel:"Customer",text:"Okay",textLength:4,overflowAxes:[]},
     {columnIndex:1,columnLabel:"Description",text:"A long customer note",textLength:20,actualLines:3,overflowAxes:["height"]}
    ]}]
   }
  }]
 })]);
 const heading=warning(result,"blank-table-cell-overflow-1-notes-grid-header-column-1");
 const value=warning(result,"blank-table-cell-overflow-1-notes-grid-row-2-column-2");
 assert.ok(heading);
 assert.ok(value);
 assert.deepEqual(heading.axes,["width"]);
 assert.deepEqual(value.axes,["height"]);
 assert.equal(value.columnLabel,"Description");
 assert.equal(value.estimatedLines,1);
 assert.equal(value.actualLines,3);
 assert.match(value.detail,/row 2, column 2 \(“Description”\)/);
 assert.equal(warning(result,"blank-table-overflow-1-notes-grid"),undefined,
  "specific cell warnings replace a duplicate generic warning");
});

test("blank-table overflow can build and apply a safe width preview without overriding stale edits",async()=>{
 const {buildInvoiceBlankTableColumnOptimizationPreview,applyInvoiceLayoutOptimizationSuggestion}=await import("./invoiceLayoutQuality.js");
 const block={
  id:"notes-grid",type:"blank_table",
  tableColumns:[
   {id:"customer",label:"Customer",width:60},
   {id:"description",label:"Description",width:40}
  ],
  tableRows:[["Acme","A long customer note"]]
 };
 const result=audit([page(1,[],{
  blocks:[{
   id:"notes-grid",type:"blank_table",label:"Notes",
   bounds:{left:10,top:20,right:200,bottom:180,width:190,height:160},
   contentWidth:190,clientWidth:190,contentHeight:160,clientHeight:160,
   blankTableMetrics:{
    wrapper:{scrollWidth:190,clientWidth:190,scrollHeight:160,clientHeight:160},
    table:{scrollWidth:190,clientWidth:190,scrollHeight:160,clientHeight:160},
    headerCells:[
     {columnIndex:0,text:"Customer",textLength:8,actualLines:1,overflowAxes:[]},
     {columnIndex:1,text:"Description",textLength:11,actualLines:1,overflowAxes:[]}
    ],
    rows:[{rowNumber:1,cells:[
     {columnIndex:0,columnLabel:"Customer",text:"Acme",textLength:4,actualLines:1,overflowAxes:[]},
     {columnIndex:1,columnLabel:"Description",text:"A long customer note",textLength:20,actualLines:3,overflowAxes:["height"]}
    ]}]
   }
  }]
 })]);
 const issue=warning(result,"blank-table-cell-overflow-1-notes-grid-row-1-column-2");
 assert.ok(issue);
 assert.equal(issue.columnIndex,1);
 assert.equal(issue.columnLabel,"Description");
 assert.equal(issue.estimatedLines,1);
 assert.equal(issue.actualLines,3);
 const preview=buildInvoiceBlankTableColumnOptimizationPreview(block,issue);
 assert.ok(preview);
 assert.equal(preview.targetColumnLabel,"Description");
 assert.ok(preview.suggestedTargetWidth>preview.currentTargetWidth);
 assert.equal(preview.visibleTotalAfter,100);
 const applied=applyInvoiceLayoutOptimizationSuggestion([block],preview.suggestion);
 assert.equal(applied.changed,true);
 assert.equal(applied.blocks[0].tableColumns[1].width,preview.suggestedTargetWidth);
 assert.equal(block.tableColumns[1].width,40,"the preview and apply operation leave the original design untouched");
 const stale=[{...block,tableColumns:block.tableColumns.map((column,index)=>index===0?{...column,width:61}:column)}];
 const rejected=applyInvoiceLayoutOptimizationSuggestion(stale,preview.suggestion);
 assert.equal(rejected.changed,false);
 assert.match(rejected.reason,/changed after this preview/);
 assert.equal(buildInvoiceBlankTableColumnOptimizationPreview({
  ...block,tableColumns:block.tableColumns.map((column,index)=>index===0?{...column,id:""}:column)
 },issue),null,"columns without stable IDs cannot receive an ambiguous repair");
 assert.equal(buildInvoiceBlankTableColumnOptimizationPreview({
  ...block,tableColumns:block.tableColumns.map(column=>({...column,id:"duplicate"}))
 },issue),null,"duplicate column IDs cannot receive an ambiguous repair");
});


test("hidden item-table cells do not skew row formatting or continuation-page typography",()=>{
  const styleCell=(overrides={})=>({
    fontUsageVisible:true,hasContent:true,fontSizePx:10,fontFamily:"Arial",
    fontWeight:"400",lineHeightPx:12,verticalAlign:"middle",textAlign:"left",
    paddingTopPx:2,paddingRightPx:2,paddingBottomPx:2,paddingLeftPx:2,
    ...overrides
  });
  const heading={
    columnIndex:0,label:"Description",fontUsageVisible:true,fontSizePx:10,
    fontFamily:"Arial",fontWeight:"700",textAlign:"left",verticalAlign:"middle",
    letterSpacing:"normal",textTransform:"none",lineHeightPx:12,
    paddingTopPx:2,paddingRightPx:2,paddingBottomPx:2,paddingLeftPx:2,
    widthPx:350,estimatedLines:1,actualLines:1
  };
  const visibleCell=styleCell({
    columnIndex:0,columnKey:"description",columnLabel:"Description"
  });
  const hiddenCell=styleCell({
    columnIndex:1,columnKey:"hsnCode",columnLabel:"HSN",
    fontUsageVisible:false,hasContent:false,fontSizePx:28,
    fontFamily:"Hidden HSN Font",fontWeight:"700",lineHeightPx:30,
    verticalAlign:"top",textAlign:"left",
    paddingTopPx:20,paddingRightPx:24,paddingBottomPx:20,paddingLeftPx:24
  });
  const makeTable=(pageNumber,cells)=>({
    id:"items",type:"items_table",label:"Items",
    visible:true,headerPresent:true,headerVisible:true,
    headerDisplay:"table-header-group",
    tableBounds:{left:20,top:80,right:420,bottom:240,width:400,height:160},
    headerCells:[{...heading}],
    headerLabels:["description"],
    rows:[{
      itemNumber:pageNumber,label:"Item "+pageNumber,
      height:24,visible:true,geometryAvailable:true,
      renderedFragmentCount:1,cellOverflowAxes:[],
      autoFitted:false,cells
    }]
  });
  const result=audit([
    page(1,[1],{
      width:794,height:1123,itemCount:1,firstItemNumber:1,lastItemNumber:1,
      blocks:[makeTable(1,[{...visibleCell}])]
    }),
    page(2,[2],{
      width:794,height:1123,itemCount:1,firstItemNumber:2,lastItemNumber:2,
      blocks:[makeTable(2,[{...visibleCell},{...hiddenCell}])]
    })
  ]);

  assert.equal(warning(result,"table-cell-spacing-inconsistent-2-items-2"),undefined,
    "padding from a hidden HSN cell must not create a visible row-spacing warning");
  assert.equal(warning(result,"table-cell-vertical-alignment-2-items-2"),undefined,
    "vertical alignment from a hidden cell must not create a visible text-alignment warning");
  assert.equal(warning(result,"table-column-alignment-expected-2-items-hsnCode"),undefined,
    "alignment of a hidden value must not trigger a column recommendation");
  assert.equal(warning(result,"table-row-font-inconsistent-2-items-2"),undefined);
  assert.equal(warning(result,"continuation-table-typography-mismatch-2-items"),undefined,
    "a font used only by a hidden cell must not change the continuation-page typography profile");
  assert.equal(warning(result,"continuation-table-spacing-mismatch-2-items"),undefined,
    "spacing from a hidden cell must not skew the continuation-page spacing profile");

  const hiddenSmallCell=styleCell({
    columnIndex:1,columnKey:"hsnCode",columnLabel:"HSN",
    fontUsageVisible:false,hasContent:false,fontSizePx:6,
    fontFamily:"Hidden HSN Font"
  });
  const autoFitTable=makeTable(1,[
    {...visibleCell},
    {...hiddenSmallCell}
  ]);
  autoFitTable.id="auto-fit-items";
  autoFitTable.fontSizePx=10;
  autoFitTable.rows[0].autoFitted=true;
  autoFitTable.rows[0].fontSizePx=0;
  const autoFitResult=audit([page(1,[1],{
    width:794,height:1123,itemCount:1,firstItemNumber:1,lastItemNumber:1,
    blocks:[autoFitTable]
  })]);
  assert.equal(warning(autoFitResult,"item-font-auto-fit-1-auto-fit-items-1"),undefined,
    "a hidden 6px cell must not make a row appear auto-fitted below the selected 10px size");

  const hiddenOverflowCell=styleCell({
    columnIndex:1,columnKey:"hsnCode",columnLabel:"HSN",
    fontUsageVisible:false,hasContent:false,
    cellTextMetrics:{text:"Hidden value",textLength:12,overflowAxes:["width"],widthOverflowRatio:1.5},
    rangeOverflowAxes:["width"]
  });
  const overflowTable=makeTable(1,[
    {...visibleCell},
    {...hiddenOverflowCell}
  ]);
  overflowTable.id="overflow-items";
  const overflowResult=audit([page(1,[1],{
    width:794,height:1123,itemCount:1,firstItemNumber:1,lastItemNumber:1,
    blocks:[overflowTable]
  })]);
  assert.equal(warning(overflowResult,"item-cell-overflow-1-overflow-items-1-column-2"),undefined,
    "overflow geometry from a hidden HSN cell must not create a printed-cell clipping warning");
});


test("an individually hidden item-column heading is warned even when other headings remain visible",()=>{
  const result=audit([page(1,[1],{
    width:794,height:1123,itemCount:1,firstItemNumber:1,lastItemNumber:1,
    blocks:[{
      id:"items",type:"items_table",label:"Items",
      headerPresent:true,headerVisible:true,
      headerCells:[
        {columnIndex:0,columnKey:"description",columnLabel:"Description",label:"Description",fontUsageVisible:true},
        {columnIndex:1,columnKey:"hsnCode",columnLabel:"HSN",label:"",fontUsageVisible:false}
      ],
      rows:[{
        itemNumber:1,label:"Product 1",height:20,visible:true,geometryAvailable:true,
        renderedFragmentCount:1,cellOverflowAxes:[],cells:[]
      }]
    }]
  })]);
  const issue=warning(result,"item-header-cell-hidden-1-items-column-2");
  assert.ok(issue,
    "a visible sibling heading must not hide the fact that the HSN heading itself is missing");
  assert.equal(issue.severity,"warning");
  assert.equal(issue.columnKey,"hsnCode");
  assert.equal(issue.columnLabel,"HSN");
  assert.match(issue.detail,/not visible/);
});

test("item-table headings and data cells identify their exact overflowing columns and support safe fixes",async()=>{
 const result=audit([page(1,[1],{
  blocks:[{
   id:"invoice-items",type:"items_table",label:"Invoice items",
   headerPresent:true,headerVisible:true,headerDisplay:"table-header-group",
   headerCells:[
    {columnIndex:0,label:"Product",cellTextMetrics:{textLength:7,overflowAxes:[]},rangeOverflowAxes:[]},
    {columnIndex:1,columnKey:"description",columnLabel:"Description",label:"Description",estimatedLines:1,actualLines:2,cellTextMetrics:{textLength:11,actualLines:2,overflowAxes:["width"]},rangeOverflowAxes:[]}
   ],
   rows:[{
    itemNumber:1,label:"Cotton fabric",height:20,geometryAvailable:true,
    renderedFragmentCount:1,cellOverflowAxes:["height"],
    cells:[
     {columnIndex:0,columnKey:"description",columnLabel:"Description",textLength:12,cellTextMetrics:{textLength:12,overflowAxes:[]},rangeOverflowAxes:[]},
     {columnIndex:1,columnKey:"hsnCode",columnLabel:"HSN",textLength:8,estimatedLines:1,actualLines:2,cellTextMetrics:{textLength:8,overflowAxes:["height"]},rangeOverflowAxes:[]}
    ]
   }]
  }]
 })]);
 const heading=warning(result,"item-header-cell-overflow-1-invoice-items-column-2");
 const value=warning(result,"item-cell-overflow-1-invoice-items-1-column-2");
 assert.ok(heading);
 assert.ok(value);
 assert.deepEqual(heading.axes,["width"]);
 assert.equal(heading.columnKey,"description");
 assert.equal(heading.columnLabel,"Description");
 assert.equal(heading.estimatedLines,1);
 assert.equal(heading.actualLines,2);
 assert.deepEqual(value.axes,["height"]);
 assert.match(value.detail,/HSN cell/);
 assert.equal(value.columnKey,"hsnCode");
 assert.equal(value.columnLabel,"HSN");
 assert.equal(value.estimatedLines,1);
 assert.equal(value.actualLines,2);
 assert.equal(warning(result,"item-cell-overflow-1-invoice-items-1"),undefined,
  "specific column warnings replace a duplicate row-level warning");
 const {buildInvoiceColumnOptimizationPreview}=await import("./invoiceLayoutQuality.js");
 const tableBlock={
  id:"invoice-items",type:"items_table",
  columns:[
   {key:"description",label:"Description",width:30,visible:true},
   {key:"amount",label:"Amount",width:70,visible:true}
  ]
 };
 const preview=buildInvoiceColumnOptimizationPreview(tableBlock,heading);
 assert.ok(preview,"a wrapped/clipped heading can produce a safe width comparison");
 assert.equal(preview.targetColumnKey,"description");
 assert.ok(preview.suggestedTargetWidth>preview.currentTargetWidth);
 assert.equal(preview.visibleTotalAfter,100);
});

test("a measured clipped item-cell warning can build a safe column-width preview",async()=>{
 const {buildInvoiceColumnOptimizationPreview}=await import("./invoiceLayoutQuality.js");
 const columns=[
  {key:"description",label:"Description",width:30,visible:true},
  {key:"amount",label:"Amount",width:70,visible:true}
 ];
 const result=audit([page(1,[1],{
  blocks:[{
   id:"items",type:"items_table",label:"Invoice items",columns,
   headerPresent:true,headerVisible:true,headerDisplay:"table-header-group",
   rows:[{
    itemNumber:1,label:"Cotton fabric",height:20,geometryAvailable:true,
    renderedFragmentCount:1,cellOverflowAxes:["height"],
    cells:[{
     columnIndex:0,columnKey:"description",columnLabel:"Description",
     estimatedLines:1,actualLines:2,
     cellTextMetrics:{text:"Cotton fabric with a long note",textLength:30,overflowAxes:["height"]},
     rangeOverflowAxes:[]
    }]
   }]
  }]
 })]);
 const issue=warning(result,"item-cell-overflow-1-items-1-column-1");
 assert.ok(issue);
 assert.equal(issue.columnKey,"description");
 assert.equal(issue.estimatedLines,1);
 assert.equal(issue.actualLines,2);
 const block={id:"items",type:"items_table",columns};
 const preview=buildInvoiceColumnOptimizationPreview(block,issue);
 assert.ok(preview);
 assert.equal(preview.targetColumnKey,"description");
 assert.ok(preview.suggestedTargetWidth>preview.currentTargetWidth);
 assert.equal(preview.visibleTotalAfter,100);
 assert.equal(columns[0].width,30,"building the preview never mutates saved widths");
});

test("complete multipage declarations pass global totals, per-page row counts and item ranges",()=>{
  const result=audit([
    page(1,[1,2],{expectedPageCount:2,expectedInvoiceItemCount:3,itemCount:2,firstItemNumber:1,lastItemNumber:2}),
    page(2,[3],{expectedPageCount:2,expectedInvoiceItemCount:3,itemCount:1,firstItemNumber:3,lastItemNumber:3})
  ]);
  assert.equal(warning(result,"missing-declared-page-counts"),undefined);
  assert.equal(warning(result,"missing-declared-invoice-item-counts"),undefined);
  assert.equal(warning(result,"missing-page-item-counts"),undefined);
  assert.equal(warning(result,"missing-page-item-ranges"),undefined);
});

test("a page cannot silently omit the declared total page count or invoice item total",()=>{
  const result=audit([
    page(1,[1],{expectedPageCount:2,expectedInvoiceItemCount:2}),
    page(2,[2],{})
  ]);
  assert.deepEqual(warning(result,"missing-declared-page-counts")?.affectedPages,[2]);
  assert.deepEqual(warning(result,"missing-declared-invoice-item-counts")?.affectedPages,[2]);
  assert.equal(result.hasErrors,true);
});

test("a page cannot omit its per-page row allocation or item-number range",()=>{
  const result=audit([
    page(1,[1],{itemCount:1,firstItemNumber:1,lastItemNumber:1}),
    page(2,[2],{})
  ]);
  assert.deepEqual(warning(result,"missing-page-item-counts")?.affectedPages,[2]);
  assert.deepEqual(warning(result,"missing-page-item-ranges")?.affectedPages,[2]);
  assert.equal(result.hasErrors,true);
});

test("an incomplete first-or-last item range is reported even when the other bound exists",()=>{
  const result=audit([
    page(1,[1],{firstItemNumber:1,lastItemNumber:1}),
    page(2,[2],{firstItemNumber:2})
  ]);
  assert.deepEqual(warning(result,"missing-page-item-ranges")?.affectedPages,[2]);
});

test("duplicate rendered page numbers block a misleading multipage preview",()=>{
  const result=audit([
    page(1,[1]),
    page(1,[2]),
    page(3,[3])
  ]);
  assert.deepEqual(warning(result,"duplicate-rendered-page-numbers")?.pageNumbers,[1]);
  assert.equal(result.hasErrors,true);
});

test("gaps and reordered rendered page numbers are reported",()=>{
  const result=audit([
    page(1,[1]),
    page(3,[2]),
    page(2,[3])
  ]);
  assert.equal(warning(result,"duplicate-rendered-page-numbers"),undefined);
  assert.deepEqual(
    warning(result,"rendered-page-number-sequence")?.pageNumbers,
    [{number:3,expected:2},{number:2,expected:3}]
  );
  assert.equal(result.hasErrors,true);
});

test("visible page counters must show the actual page and total page count",()=>{
  const result=audit([
    page(1,[1],{pageNumberLabel:{measured:true,visible:true,pageNumber:1,totalPages:2,text:"Page 1 of 2",source:"caption"}}),
    page(2,[2],{pageNumberLabel:{measured:true,visible:true,pageNumber:2,totalPages:3,text:"Page 2 of 3",source:"caption"}})
  ]);
  const issue=warning(result,"page-number-label-mismatch-2");
  assert.ok(issue);
  assert.equal(issue.expectedTotalPages,2);
  assert.equal(issue.measuredTotalPages,3);
});

test("a hidden page counter is reported when actual page indicators are measured",()=>{
  const result=audit([
    page(1,[1],{pageNumberLabel:{measured:true,visible:true,pageNumber:1,totalPages:2,text:"Page 1 of 2",source:"caption"}}),
    page(2,[2],{pageNumberLabel:{measured:true,visible:false,pageNumber:2,totalPages:2,text:"",source:"caption"}})
  ]);
  const issue=warning(result,"page-number-label-mismatch-2");
  assert.ok(issue);
  assert.match(issue.detail,/does not show a visible/);
});

test("fully optional pagination metadata remains optional when every page omits it",()=>{
  const result=audit([
    page(1,[1]),
    page(2,[2])
  ]);
  assert.equal(warning(result,"missing-declared-page-counts"),undefined);
  assert.equal(warning(result,"missing-declared-invoice-item-counts"),undefined);
  assert.equal(warning(result,"missing-page-item-counts"),undefined);
  assert.equal(warning(result,"missing-page-item-ranges"),undefined);
});





test("multilingual rendered text bounds detect glyph fragments beyond the available text box",()=>{
  const measured=measureRenderedTextBoundsFromRects([
    {left:12,top:10,right:98,bottom:28,width:86,height:18},
    {left:12,top:27,right:106,bottom:49,width:94,height:22}
  ],{left:12,top:10,right:100,bottom:46},1);
  assert.deepEqual(measured.overflowAxes,["width","height"]);
  assert.equal(measured.bounds.right,106);
  assert.equal(measured.bounds.bottom,49);
});

test("a measured empty sheet in a multipage invoice is reported as an unexpected blank page",()=>{
  const result=audit([
    page(1,[1],{visibilityMeasured:true,visibleBlockCount:1,backgroundImages:[],backgroundFrameCount:0}),
    page(2,[],{visibilityMeasured:true,visibleBlockCount:0,backgroundImages:[],backgroundFrameCount:0})
  ]);
  assert.ok(warning(result,"unexpected-blank-page-2"));
  assert.equal(result.hasErrors,true);
});

test("a measured empty single-page invoice is reported before printing",()=>{
  const empty=audit([
    page(1,[],{
      visibilityMeasured:true,
      visibleBlockCount:0,
      visibleBackgroundImageCount:0,
      visibleBackgroundFrameCount:0,
      backgroundImages:[],
      backgroundFrames:[],
      backgroundFrameCount:0
    })
  ]);
  assert.ok(warning(empty,"unexpected-blank-page-1"));
  assert.equal(empty.hasErrors,true);

  const populated=audit([
    page(1,[1],{
      visibilityMeasured:true,
      visibleBlockCount:1,
      visibleBackgroundImageCount:0,
      visibleBackgroundFrameCount:0,
      backgroundImages:[],
      backgroundFrames:[],
      backgroundFrameCount:0
    })
  ]);
  assert.equal(warning(populated,"unexpected-blank-page-1"),undefined);
});

test("a hidden or failed background asset cannot make an otherwise empty page count as populated",()=>{
  const result=audit([
    page(1,[1],{visibilityMeasured:true,visibleBlockCount:1,visibleBackgroundImageCount:0,visibleBackgroundFrameCount:0}),
    page(2,[],{
      visibilityMeasured:true,
      visibleBlockCount:0,
      backgroundImages:[{rendered:false,loaded:false,broken:true}],
      backgroundFrames:[{rendered:false,sourceMissing:false}],
      backgroundFrameCount:1,
      visibleBackgroundImageCount:0,
      visibleBackgroundFrameCount:0
    })
  ]);
  const issue=warning(result,"unexpected-blank-page-2");
  assert.ok(issue,"only actually rendered reference content should suppress the blank-page warning");
  assert.equal(issue.severity,"error");
});

test("a loaded visible background image or source-backed visible PDF frame prevents a false blank-page warning",()=>{
  const imageResult=audit([
    page(1,[1],{visibilityMeasured:true,visibleBlockCount:1}),
    page(2,[],{
      visibilityMeasured:true,
      visibleBlockCount:0,
      backgroundImages:[{rendered:true,loaded:true}],
      visibleBackgroundImageCount:1,
      visibleBackgroundFrameCount:0
    })
  ]);
  assert.equal(warning(imageResult,"unexpected-blank-page-2"),undefined);

  const frameResult=audit([
    page(1,[1],{visibilityMeasured:true,visibleBlockCount:1}),
    page(2,[],{
      visibilityMeasured:true,
      visibleBlockCount:0,
      backgroundFrames:[{rendered:true,sourceMissing:false,unverified:true}],
      backgroundFrameCount:1,
      visibleBackgroundImageCount:0,
      visibleBackgroundFrameCount:1
    })
  ]);
  assert.equal(warning(frameResult,"unexpected-blank-page-2"),undefined);
  assert.ok(warning(frameResult,"incomplete-invoice-background-frame-2-0"),
    "the frame's contents must still receive the separate verification warning");
});

test("browser measurements count only loaded visible background images and visible source-backed PDF frames",()=>{
  const rect=(left,top,width,height)=>({left,top,right:left+width,bottom:top+height,width,height});
  const hiddenBrokenImage={
    complete:true,naturalWidth:0,naturalHeight:0,currentSrc:"/hidden-broken.png",
    getAttribute:name=>name==="src"?"/hidden-broken.png":null,
    getBoundingClientRect:()=>rect(0,0,794,1123)
  };
  const visibleImage={
    complete:true,naturalWidth:1200,naturalHeight:1600,currentSrc:"/letterhead.png",
    getAttribute:name=>name==="src"?"/letterhead.png":null,
    getBoundingClientRect:()=>rect(0,0,794,1123)
  };
  const hiddenFrame={
    src:"/hidden-reference.pdf",
    getAttribute:name=>name==="src"?"/hidden-reference.pdf":null,
    getBoundingClientRect:()=>rect(0,0,794,1123),
    contentDocument:null
  };
  const ancestorHiddenImage={
    complete:true,naturalWidth:1200,naturalHeight:1600,currentSrc:"/ancestor-hidden.png",
    getAttribute:name=>name==="src"?"/ancestor-hidden.png":null,
    getBoundingClientRect:()=>rect(0,0,794,1123)
  };
  const ancestorHiddenFrame={
    src:"/ancestor-hidden.pdf",
    getAttribute:name=>name==="src"?"/ancestor-hidden.pdf":null,
    getBoundingClientRect:()=>rect(0,0,794,1123),
    contentDocument:null
  };
  const hiddenParent={parentElement:null};
  ancestorHiddenImage.parentElement=hiddenParent;
  ancestorHiddenFrame.parentElement=hiddenParent;
  const hiddenBlock={
    parentElement:hiddenParent,
    textContent:"",
    getBoundingClientRect:()=>rect(10,10,110,50),
    getAttribute:name=>({
      "data-block-id":"ancestor-hidden-shape",
      "data-block-type":"shape"
    }[name]||null),
    querySelector:()=>null,
    querySelectorAll:()=>[],
    scrollWidth:100,clientWidth:100,scrollHeight:40,clientHeight:40
  };
  const visibleFrame={
    src:"/reference.pdf",
    getAttribute:name=>name==="src"?"/reference.pdf":null,
    getBoundingClientRect:()=>rect(0,0,794,1123),
    contentDocument:null
  };
  const sheet={
    clientWidth:794,clientHeight:1123,
    getBoundingClientRect:()=>rect(0,0,794,1123),
    getAttribute:name=>name==="data-page-number"?"1":null,
    classList:{contains:()=>true},
    querySelector:()=>null,
    querySelectorAll:selector=>selector===".design-background"
      ?[hiddenBrokenImage,visibleImage,ancestorHiddenImage]
      :selector===".design-background-frame"?[hiddenFrame,visibleFrame,ancestorHiddenFrame]
        :selector===".design-block"?[hiddenBlock]:[]
  };
  const documentRef={
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
    defaultView:{getComputedStyle:element=>({
      display:element===hiddenBrokenImage||element===hiddenFrame?"none":"block",
      visibility:"visible",
      opacity:element===hiddenParent?"0":"1",
      contentVisibility:"visible",
      objectFit:"contain"
    })}
  };
  const measured=measureRenderedInvoiceDocument(documentRef);
  assert.equal(measured.pages[0].visibleBackgroundImageCount,1);
  assert.equal(measured.pages[0].visibleBackgroundFrameCount,1);
  assert.equal(measured.pages[0].visibleBlockCount,0,
    "a child block inside a zero-opacity ancestor must not count as visible");
  assert.equal(measured.pages[0].backgroundImages[2].rendered,false,
    "a loaded image inside a zero-opacity ancestor is not visible content");
  assert.equal(measured.pages[0].backgroundFrames[2].rendered,false,
    "a source-backed frame inside a zero-opacity ancestor is not visible content");
  assert.equal(measured.pages[0].backgroundFrameCount,3);
  assert.equal(measured.pages[0].backgroundFrames[0].rendered,false);
  assert.equal(measured.pages[0].backgroundFrames[1].rendered,true);
  assert.equal(measured.pages[0].backgroundFrames[1].unverified,true);
});


test("completed HTML error and empty documents cannot masquerade as verified PDF reference backgrounds",()=>{
  const rect=(left,top,width,height)=>({
    left,top,right:left+width,bottom:top+height,width,height
  });
  const makeDocument=({contentType="text/html",title="",text="",markup="",viewer=false}={})=>({
    readyState:"complete",
    contentType,
    title,
    body:{textContent:text,innerHTML:markup},
    querySelector:selector=>viewer&&selector.includes("#viewerContainer")?{}:null
  });
  const makeFrame=(source,documentRef)=>({
    src:source,
    contentDocument:documentRef,
    getAttribute:name=>({
      src:source,
      "data-invoice-background-required":"true"
    }[name]??null),
    getBoundingClientRect:()=>rect(0,0,794,1123)
  });
  const frames=[
    makeFrame("/uploads/missing-reference.pdf",makeDocument({
      title:"404 Not Found",
      text:"The requested PDF file was not found.",
      markup:"<main>The requested PDF file was not found.</main>"
    })),
    makeFrame("/uploads/empty-reference.pdf",makeDocument()),
    makeFrame("/uploads/pdfjs-reference.pdf",makeDocument({
      text:"Page 1 includes the phrase 404 not found as ordinary invoice content.",
      markup:"<div id='viewerContainer'><div class='pdfViewer'></div></div>",
      viewer:true
    })),
    makeFrame("/uploads/native-reference.pdf",makeDocument({contentType:"application/pdf"}))
  ];
  const sheet={
    clientWidth:794,
    clientHeight:1123,
    classList:{contains:name=>name==="design-sheet"},
    getBoundingClientRect:()=>rect(0,0,794,1123),
    getAttribute:name=>name==="data-page-number"?"1":null,
    querySelector:()=>null,
    querySelectorAll:selector=>selector===".design-background-frame"?frames:[]
  };
  const documentRef={
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
    defaultView:{getComputedStyle:()=>({
      display:"block",visibility:"visible",opacity:"1",contentVisibility:"visible"
    })}
  };

  const measured=measureRenderedInvoiceDocument(documentRef);
  const results=measured.pages[0].backgroundFrames;
  assert.equal(results[0].documentLooksLikeError,true);
  assert.equal(results[0].documentRejected,true);
  assert.equal(results[0].unverified,true);
  assert.equal(results[1].documentEmpty,true);
  assert.equal(results[1].documentRejected,true);
  assert.equal(results[1].unverified,true);
  assert.equal(results[2].pdfViewerDetected,true);
  assert.equal(results[2].documentRejected,false,
    "an identified PDF.js viewer must remain eligible for normal readiness checks");
  assert.equal(results[2].unverified,false);
  assert.equal(results[3].documentContentType,"application/pdf");
  assert.equal(results[3].documentRejected,false,
    "a native PDF document must not be mistaken for an empty HTML page");

  const result=audit([page(1,[1],{backgroundFrames:results})]);
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-0")?.severity,"error");
  assert.match(warning(result,"incomplete-invoice-background-frame-1-0")?.detail||/./,/error page/);
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-1")?.severity,"error");
  assert.match(warning(result,"incomplete-invoice-background-frame-1-1")?.detail||/./,/empty viewer document/);
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-2"),undefined);
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-3"),undefined);
});

test("invoice preview measurement marks hidden item rows as non-rendered despite retained layout geometry",()=>{
  const rect=(left,top,width,height)=>({
    left,top,right:left+width,bottom:top+height,width,height
  });
  const styles=new Map();
  const rangeRects=new Map();
  const sheet={
    clientWidth:794,clientHeight:1123,
    parentElement:null,
    classList:{contains:name=>name==="design-sheet"||name==="is-last-page"},
    getBoundingClientRect:()=>rect(0,0,794,1123),
    getAttribute:name=>({
      "data-page-number":"1",
      "data-page-total-pages":"1",
      "data-invoice-total-items":"4",
      "data-page-item-count":"4",
      "data-page-first-item":"1",
      "data-page-last-item":"4",
      "data-page-continuation":"false"
    }[name]??null),
    querySelector:()=>null,
    querySelectorAll:selector=>{
      if(selector===".design-background"||selector===".design-background-frame")return [];
      if(selector===".design-block")return [block,closingBlock];
      return [];
    }
  };
  const makeRow=(itemNumber,top,visible,cellVisible=visible)=>{
    let cell=null;
    const row={
      parentElement:null,
      getBoundingClientRect:()=>rect(20,top,400,24),
      getClientRects:()=>[rect(20,top,400,24)],
      getAttribute:name=>({
        "data-item-number":String(itemNumber),
        "data-item-label":"Item "+itemNumber
      }[name]??null),
      querySelectorAll:selector=>selector==="th,td"&&cell?[cell]:[]
    };
    const textNode={nodeType:3,textContent:"Item "+itemNumber,parentElement:null,parentNode:null};
    cell={
      nodeType:1,textContent:"Item "+itemNumber,childNodes:[textNode],
      parentElement:row,clientWidth:400,clientHeight:24,scrollWidth:400,scrollHeight:24,
      getBoundingClientRect:()=>rect(20,top,400,24),
      getAttribute:()=>null,querySelector:()=>null,querySelectorAll:()=>[]
    };
    textNode.parentElement=cell;
    textNode.parentNode=cell;
    styles.set(row,{display:"table-row",visibility:visible?"visible":"hidden",opacity:"1"});
    styles.set(cell,{
      display:"table-cell",visibility:cellVisible?"visible":"hidden",opacity:"1",
      fontSize:"10px",fontFamily:"Arial",lineHeight:"12px",paddingLeft:"0px",
      paddingRight:"0px",paddingTop:"0px",paddingBottom:"0px"
    });
    rangeRects.set(textNode,[rect(24,top+4,40,12)]);
    return row;
  };
  const rows=[makeRow(1,100,true),makeRow(2,124,false),makeRow(3,148,true),makeRow(4,172,false,true)];
  const header={
    parentElement:null,
    getBoundingClientRect:()=>rect(20,76,400,24),
    querySelectorAll:selector=>selector==="th"||selector==="th,td"?[headerCell]:[]
  };
  const headerCellText={nodeType:3,textContent:"Item details",parentElement:null,parentNode:null};
  const headerCell={
    nodeType:1,textContent:"Item details",childNodes:[headerCellText],parentElement:header,
    clientLeft:0,clientTop:0,clientWidth:400,clientHeight:24,scrollWidth:400,scrollHeight:24,
    getBoundingClientRect:()=>rect(20,76,400,24),getAttribute:()=>null,
    querySelector:()=>null,querySelectorAll:()=>[]
  };
  headerCellText.parentElement=headerCell;
  headerCellText.parentNode=headerCell;
  rangeRects.set(headerCellText,[rect(24,80,80,12)]);
  styles.set(headerCell,{display:"table-cell",visibility:"visible",opacity:"1",fontSize:"10px",
    fontFamily:"Arial",lineHeight:"12px",paddingLeft:"0px",paddingRight:"0px",
    paddingTop:"0px",paddingBottom:"0px"});
  const table={
    parentElement:null,
    scrollWidth:400,clientWidth:400,scrollHeight:120,clientHeight:120,
    getBoundingClientRect:()=>rect(20,76,400,120),
    querySelector:selector=>selector==="thead"?header:null,
    querySelectorAll:selector=>selector==="tbody tr"?rows:[]
  };
  const wrapper={
    parentElement:null,
    scrollWidth:400,clientWidth:400,scrollHeight:120,clientHeight:120,
    getBoundingClientRect:()=>rect(20,76,400,120),
    querySelector:selector=>selector==="table"?table:selector==="thead"?header:null,
    querySelectorAll:selector=>selector==="tbody tr"?rows:[]
  };
  const block={
    parentElement:sheet,textContent:"Items",
    getBoundingClientRect:()=>rect(20,76,400,120),
    getAttribute:name=>({
      "data-block-id":"items",
      "data-block-type":"items_table",
      "data-block-label":"Items"
    }[name]??null),
    querySelector:selector=>selector===".design-items"?wrapper:null,
    querySelectorAll:()=>[]
  };
  const hiddenTermsText={nodeType:3,textContent:"Hidden payment terms",parentElement:null,parentNode:null};
  const hiddenTermsSpan={
    nodeType:1,textContent:"Hidden payment terms",childNodes:[hiddenTermsText],parentElement:null,
    classList:{contains:()=>false},getAttribute:()=>null,
    getBoundingClientRect:()=>rect(40,112,180,18)
  };
  hiddenTermsText.parentElement=hiddenTermsSpan;
  hiddenTermsText.parentNode=hiddenTermsSpan;
  const closingBlock={
    nodeType:1,parentElement:sheet,textContent:"Hidden payment terms",
    childNodes:[hiddenTermsSpan],
    getBoundingClientRect:()=>rect(40,108,220,32),
    getAttribute:name=>({
      "data-block-id":"terms-hidden",
      "data-block-type":"field",
      "data-field-key":"terms",
      "data-block-label":"Terms"
    }[name]??null),
    querySelector:()=>null,
    querySelectorAll:selector=>selector==="*"?[hiddenTermsSpan]:[]
  };
  hiddenTermsSpan.parentElement=closingBlock;
  table.parentElement=wrapper;
  wrapper.parentElement=block;
  header.parentElement=table;
  rows.forEach(row=>{row.parentElement=table;});
  styles.set(sheet,{display:"block",visibility:"visible",opacity:"1"});
  styles.set(block,{display:"block",visibility:"visible",opacity:"1"});
  styles.set(closingBlock,{display:"block",visibility:"visible",opacity:"1"});
  styles.set(hiddenTermsSpan,{display:"inline",visibility:"hidden",opacity:"1"});
  styles.set(table,{display:"table",visibility:"visible",opacity:"1"});
  styles.set(wrapper,{display:"block",visibility:"visible",opacity:"1"});
  styles.set(header,{display:"table-header-group",visibility:"visible",opacity:"1"});
  const documentRef={
    styleSheets:[],
    fonts:{status:"loaded"},
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"inline",visibility:"visible",opacity:"1",contentVisibility:"visible",
      overflow:"visible",overflowX:"visible",overflowY:"visible",contain:"none",
      fontSize:"10px",fontFamily:"Arial",lineHeight:"12px",paddingLeft:"0px",
      paddingRight:"0px",paddingTop:"0px",paddingBottom:"0px"
    }},
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };
  const measured=measureRenderedInvoiceDocument(documentRef);
  const tableBlock=measured.pages[0].blocks[0];
  const measuredTerms=measured.pages[0].blocks.find(item=>item.id==="terms-hidden");
  assert.ok(measuredTerms);
  assert.equal(measuredTerms.textMetrics.textLength,0);
  assert.equal(measuredTerms.hasContent,false,
    "a visible closing block with only hidden text must not count as populated");
  assert.deepEqual(tableBlock.rows.map(row=>row.visible),[true,false,true,true]);
  assert.equal(tableBlock.headerVisible,true,"a visible header row is measured as printed");
  assert.equal(tableBlock.rows[1].geometryAvailable,false,
    "visibility:hidden can retain non-zero layout dimensions but is not printed");
  assert.equal(tableBlock.rows[1].layoutGeometryAvailable,true,
    "visibility:hidden retains physical layout space even though its contents are not printed");
  assert.equal(tableBlock.rows[1].renderedFragmentCount,0);
  assert.equal(tableBlock.rows[3].visible,true,
    "a cell that restores visibility inside a hidden row remains printed");
  assert.equal(tableBlock.rows[3].geometryAvailable,true);
  const result=analyzeRenderedInvoiceMetrics(measured,{pageSize:"A4",orientation:"portrait"});
  assert.equal(warning(result,"invoice-item-count-mismatch")?.renderedInvoiceItemCount,3);
  assert.deepEqual(warning(result,"invoice-item-sequence-mismatch")?.missingItemNumbers,[2]);
  assert.equal(warning(result,"page-item-count-mismatch-1")?.measuredItemCount,3);
  assert.equal(warning(result,"item-closing-overlap-1-items-1-terms-hidden"),undefined,
    "hidden closing text must not produce a false overlap with the first printed item row");

  styles.set(header,{display:"table-header-group",visibility:"hidden",opacity:"1"});
  styles.set(headerCell,{display:"table-cell",visibility:"hidden",opacity:"1",fontSize:"10px",
    fontFamily:"Arial",lineHeight:"12px",paddingLeft:"0px",paddingRight:"0px",
    paddingTop:"0px",paddingBottom:"0px"});
  const hiddenHeaderMeasurement=measureRenderedInvoiceDocument(documentRef);
  assert.equal(hiddenHeaderMeasurement.pages[0].blocks[0].headerVisible,false,
    "a visibility:hidden header with retained dimensions must not count as printed");
  const hiddenHeaderResult=analyzeRenderedInvoiceMetrics(hiddenHeaderMeasurement,{pageSize:"A4",orientation:"portrait"});
  assert.ok(warning(hiddenHeaderResult,"table-header-missing-1-items"));

  styles.set(headerCell,{display:"table-cell",visibility:"visible",opacity:"1",fontSize:"10px",
    fontFamily:"Arial",lineHeight:"12px",paddingLeft:"0px",paddingRight:"0px",
    paddingTop:"0px",paddingBottom:"0px"});
  const restoredHeaderMeasurement=measureRenderedInvoiceDocument(documentRef);
  assert.equal(restoredHeaderMeasurement.pages[0].blocks[0].headerVisible,true,
    "a header cell that restores visibility must remain counted as printed");
  const restoredHeaderResult=analyzeRenderedInvoiceMetrics(restoredHeaderMeasurement,{pageSize:"A4",orientation:"portrait"});
  assert.equal(warning(restoredHeaderResult,"table-header-missing-1-items"),undefined);

  styles.set(header,{display:"table-header-group",visibility:"visible",opacity:"1"});
  styles.set(headerCell,{display:"table-cell",visibility:"hidden",opacity:"1",fontSize:"28px",
    fontFamily:"Hidden Header Font",lineHeight:"30px",paddingLeft:"0px",paddingRight:"0px",
    paddingTop:"0px",paddingBottom:"0px"});
  const hiddenCellHeaderMeasurement=measureRenderedInvoiceDocument(documentRef);
  const hiddenCellHeaderBlock=hiddenCellHeaderMeasurement.pages[0].blocks[0];
  assert.equal(hiddenCellHeaderBlock.headerHeightPx,24,
    "the heading retains its layout height even when the heading cell text is hidden");
  assert.equal(hiddenCellHeaderBlock.headerVisible,false,
    "a visible thead with hidden heading cells must not count as visible item headings");
  assert.equal(hiddenCellHeaderBlock.headerCells[0].fontUsageVisible,false);
  const hiddenCellHeaderResult=analyzeRenderedInvoiceMetrics(hiddenCellHeaderMeasurement,{
    pageSize:"A4",orientation:"portrait"
  });
  assert.ok(warning(hiddenCellHeaderResult,"table-header-missing-1-items"));
  assert.equal(warning(hiddenCellHeaderResult,"table-header-body-font-mismatch-1-items"),undefined,
    "hidden 28px heading text must not be compared with visible item text");
});

test("blank-page visibility ignores blocks fully clipped by invoice ancestors but keeps partially visible blocks",()=>{
  const rect=(left,top,width,height)=>({left,top,right:left+width,bottom:top+height,width,height});
  const sheet={
    parentElement:{parentElement:null},
    clientWidth:794,clientHeight:1123,
    classList:{contains:name=>name==="design-sheet"},
    getBoundingClientRect:()=>rect(0,0,794,1123),
    getAttribute:name=>name==="data-page-number"?"1":null,
    querySelector:()=>null,
    querySelectorAll:selector=>selector===".design-block"?[fullyClipped,partiallyVisible,paintClipped]:[]
  };
  const clipContainer={
    parentElement:sheet,
    clientLeft:0,clientTop:0,clientWidth:100,clientHeight:100,
    getBoundingClientRect:()=>rect(10,10,100,100)
  };
  const paintContainer={
    parentElement:sheet,
    clientLeft:0,clientTop:0,clientWidth:80,clientHeight:80,
    getBoundingClientRect:()=>rect(200,200,80,80)
  };
  const makeBlock=(id,bounds,parent=clipContainer)=>({
    parentElement:parent,
    textContent:"Visible text",
    getBoundingClientRect:()=>bounds,
    getAttribute:name=>({
      "data-block-id":id,
      "data-block-type":"text",
      "data-block-label":id
    }[name]||null),
    querySelector:()=>null,
    querySelectorAll:()=>[],
    scrollWidth:20,clientWidth:20,scrollHeight:20,clientHeight:20
  });
  const fullyClipped=makeBlock("clipped",{...rect(150,30,20,20)});
  const partiallyVisible=makeBlock("partial",{...rect(95,95,20,20)});
  const paintClipped=makeBlock("paint-clipped",{...rect(300,300,20,20)},paintContainer);
  const editorScroll={parentElement:null,clientLeft:0,clientTop:0,clientWidth:20,clientHeight:20,
    getBoundingClientRect:()=>rect(0,0,20,20)};
  sheet.parentElement=editorScroll;
  const documentRef={
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
    defaultView:{getComputedStyle:element=>element===clipContainer
      ?{display:"block",visibility:"visible",opacity:"1",overflowX:"hidden",overflowY:"hidden",contain:"none"}
      :element===paintContainer
        ?{display:"block",visibility:"visible",opacity:"1",overflowX:"visible",overflowY:"visible",contain:"paint"}
        :element===editorScroll
          ?{display:"block",visibility:"visible",opacity:"1",overflowX:"hidden",overflowY:"hidden",contain:"none"}
          :{display:"block",visibility:"visible",opacity:"1",overflowX:"visible",overflowY:"visible",contain:"none"}}
  };
  const measured=measureRenderedInvoiceDocument(documentRef);
  assert.equal(measured.pages[0].blocks[0].visible,false,
    "a block with no intersection with its sheet-level clipping ancestor is not visible");
  assert.equal(measured.pages[0].blocks[1].visible,true,
    "a partially visible block still counts as page content");
  assert.equal(measured.pages[0].blocks[2].visible,false,
    "paint containment must clip fully hidden invoice elements");
  assert.equal(measured.pages[0].visibleBlockCount,1);
});

test("a visible logo placeholder without an image is reported before printing",()=>{
  const result=audit([page(1,[1],{
    visibilityMeasured:true,
    visibleBlockCount:1,
    blocks:[{id:"business-logo",type:"logo",visible:true,images:[],rows:[]}]
  })]);
  assert.ok(warning(result,"missing-invoice-logo-1-business-logo"));
});


test("print dimensions can be safely corrected only when preview already matches the selected paper",()=>{
  const measurements={
    pages:[
      {pageNumber:1,width:794,height:1123,isLastPage:false},
      {pageNumber:2,width:794,height:1123,isLastPage:true}
    ],
    printSheetGeometry:{
      available:true,hasPrintRules:true,
      base:{widthDeclared:true,widthPx:775,heightDeclared:true,heightPx:1123,
        transformDeclared:false,scaleDeclared:false,zoomDeclared:false},
      lastPage:{}
    }
  };
  const plan=buildSafeInvoicePrintGeometryFixPlan(measurements,{pageSize:"A4",orientation:"portrait"});
  assert.equal(plan.safe,true);
  assert.equal(plan.widthPx,794);
  assert.equal(plan.heightPx,1123);
  assert.equal(plan.pageCount,2);

  const wrongPaper=buildSafeInvoicePrintGeometryFixPlan({
    ...measurements,pages:measurements.pages.map(page=>({...page,width:720}))
  },{pageSize:"A4",orientation:"portrait"});
  assert.equal(wrongPaper.safe,false);
  assert.equal(wrongPaper.reason,"preview-does-not-match-paper");

  const slightlyWrongPaper=buildSafeInvoicePrintGeometryFixPlan({
    ...measurements,
    pages:measurements.pages.map(page=>({...page,width:785}))
  },{pageSize:"A4",orientation:"portrait"});
  assert.equal(slightlyWrongPaper.safe,false);
  assert.equal(slightlyWrongPaper.reason,"preview-does-not-match-paper");

  const transformed=buildSafeInvoicePrintGeometryFixPlan({
    ...measurements,
    printSheetGeometry:{
      ...measurements.printSheetGeometry,
      base:{...measurements.printSheetGeometry.base,transformDeclared:true,transformNonIdentity:true}
    }
  },{pageSize:"A4",orientation:"portrait"});
  assert.equal(transformed.safe,false);
  assert.equal(transformed.reason,"print-transform-cannot-be-normalized");
});

test("safe print geometry fix changes only the preview print stylesheet",()=>{
  const appended=[];
  const documentRef={
    head:{appendChild:style=>appended.push(style)},
    createElement:tag=>({tagName:tag,setAttribute(name,value){this[name]=value;},textContent:""}),
    querySelector:()=>null
  };
  const result=applySafeInvoicePrintGeometryFix(documentRef,{
    pages:[{pageNumber:1,width:794,height:1123,isLastPage:true}],
    printSheetGeometry:{
      available:true,hasPrintRules:true,
      base:{widthDeclared:true,widthPx:775,heightDeclared:true,heightPx:1123,
        transformDeclared:false,scaleDeclared:false,zoomDeclared:false},
      lastPage:{}
    }
  },{pageSize:"A4",orientation:"portrait"});
  assert.equal(result.applied,true);
  assert.equal(appended.length,1);
  assert.match(appended[0].textContent,/width:794px!important/);
  assert.match(appended[0].textContent,/height:1123px!important/);
});


test("safe print-size correction also checks base dimensions on a single final page",()=>{
  const result=buildSafeInvoicePrintGeometryFixPlan({
    pages:[{pageNumber:1,width:794,height:1123,isLastPage:true}],
    printSheetGeometry:{
      available:true,hasPrintRules:true,
      base:{widthDeclared:true,widthPx:775,heightDeclared:true,heightPx:1123,
        transformDeclared:false,scaleDeclared:false,zoomDeclared:false},
      lastPage:{}
    }
  },{pageSize:"A4",orientation:"portrait"});
  assert.equal(result.safe,true);
  assert.equal(result.widthPx,794);
});


test("safe text-box expansion uses measured overflow and only free space below the target",()=>{
  const blocks=[
    {id:"note",type:"text",x:10,y:10,w:35,h:5,visible:true},
    {id:"side",type:"field",x:55,y:10,w:30,h:10,visible:true},
    {id:"next",type:"field",x:10,y:25,w:35,h:8,visible:true}
  ];
  const pages=[{blocks:[{
    id:"note",
    textMetrics:{
      measured:true,containerHeightPx:24,contentHeightPx:48,
      overflowAxes:["height"],overflowEdges:["bottom"]
    }
  }]}];
  const plan=buildSafeInvoiceTextBoxExpansionPlan(blocks,{
    blockId:"note",blockType:"text",axes:["height"]
  },pages);
  assert.equal(plan.safe,true);
  assert.equal(plan.currentHeight,5);
  assert.ok(plan.nextHeight>10);
  assert.ok(plan.nextHeight<15);

  const crowded=buildSafeInvoiceTextBoxExpansionPlan([
    blocks[0],{...blocks[2],y:19}
  ],{blockId:"note",blockType:"text",axes:["height"]},pages);
  assert.equal(crowded.safe,false);
  assert.equal(crowded.reason,"not-enough-empty-space");
});


test("vertical text-box expansion is refused unless only the bottom edge overflows",()=>{
  const target={id:"note",type:"text",x:10,y:10,w:35,h:8,visible:true};
  const makePlan=overflowEdges=>buildSafeInvoiceTextBoxExpansionPlan([target],{
    blockId:"note",blockType:"text",axes:["height"]
  },[{
    blocks:[{
      id:"note",
      textMetrics:{
        measured:true,containerHeightPx:24,contentHeightPx:40,
        overflowAxes:["height"],overflowEdges
      }
    }]
  }]);
  for(const edges of [["top"],["top","bottom"],["left","bottom"],[]]){
    const plan=makePlan(edges);
    assert.equal(plan.safe,false,"unsafe edge set "+JSON.stringify(edges)+" must be rejected");
    assert.equal(plan.reason,"vertical-overflow-direction-unverified");
  }
  assert.equal(makePlan(["bottom"]).safe,true,
    "a measured bottom-only overflow may be expanded when the surrounding layout has room");
});

test("safe text-box expansion refuses horizontal overflow, missing measurements and existing overlaps",()=>{
  const target={id:"note",type:"text",x:10,y:10,w:35,h:5,visible:true};
  const pages=[{blocks:[{id:"note",textMetrics:{
      measured:true,containerHeightPx:24,contentHeightPx:48,
      overflowAxes:["height"],overflowEdges:["bottom"]
    }}]}];
  assert.equal(buildSafeInvoiceTextBoxExpansionPlan([target],{
    blockId:"note",blockType:"text",axes:["width"]
  },pages).safe,false);
  assert.equal(buildSafeInvoiceTextBoxExpansionPlan([target],{
    blockId:"note",blockType:"text",axes:["height"]
  },[]).reason,"insufficient-rendered-measurements");
  assert.equal(buildSafeInvoiceTextBoxExpansionPlan([
    target,{id:"other",type:"field",x:20,y:12,w:15,h:5,visible:true}
  ],{blockId:"note",blockType:"text",axes:["height"]},pages).reason,"existing-element-overlap");
});


test("individual print translate blocks the audit and the automatic size correction",()=>{
  const measurements={
    printStyles:{available:true,cssText:"",unreadableStyleSheetCount:0},
    printSheetGeometry:{
      available:true,hasPrintRules:true,
      base:{
        widthDeclared:true,widthPx:205*96/25.4,
        heightDeclared:true,heightPx:297*96/25.4,
        translateDeclared:true,translate:"0 2mm",translateNonIdentity:true
      },
      lastPage:{}
    },
    pages:[{pageNumber:1,isLastPage:true,width:794,height:1123,blocks:[]}]
  };
  const audit=analyzeRenderedInvoiceMetrics(measurements,{pageSize:"A4",orientation:"portrait"});
  assert.ok(audit.warnings.some(issue=>
    issue.id==="print-preview-scale-mismatch-1"&&issue.severity==="error"
  ));
  assert.equal(audit.pageLayouts[0].printScaleSafe,false);
  assert.equal(buildSafeInvoicePrintGeometryFixPlan(measurements,{pageSize:"A4",orientation:"portrait"}).safe,false);
});


test("image asset measurement distinguishes loaded, missing, broken and pending sources",()=>{
  const makeImage=({src="/uploads/logo.png",complete=true,naturalWidth=320,naturalHeight=160,rect={width:120,height:60}}={})=>({
    complete,naturalWidth,naturalHeight,loading:"eager",currentSrc:src,
    getAttribute:name=>name==="src"?src:name==="alt"?"Business logo":null,
    getBoundingClientRect:()=>rect
  });
  const documentRef={defaultView:{getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})}};

  const loaded=measureRenderedInvoiceImageAsset(makeImage(),documentRef);
  assert.equal(loaded.loaded,true);
  assert.equal(loaded.sourceMissing,false);
  assert.equal(loaded.broken,false);
  assert.equal(loaded.incomplete,false);
  assert.equal(loaded.rendered,true);

  const missing=measureRenderedInvoiceImageAsset(makeImage({src:"",naturalWidth:0,naturalHeight:0}),documentRef);
  assert.equal(missing.sourceMissing,true);
  assert.equal(missing.broken,true,"an empty completed image also has zero natural dimensions");

  const broken=measureRenderedInvoiceImageAsset(makeImage({complete:true,naturalWidth:0,naturalHeight:0}),documentRef);
  assert.equal(broken.broken,true);
  assert.equal(broken.loaded,false);

  const pending=measureRenderedInvoiceImageAsset(makeImage({complete:false,naturalWidth:0,naturalHeight:0}),documentRef);
  assert.equal(pending.incomplete,true);
  assert.equal(pending.broken,false);
});

test("hidden image assets are not reported as missing visible print content",()=>{
  const image={
    complete:true,naturalWidth:0,naturalHeight:0,currentSrc:"",
    getAttribute:name=>name==="alt"?"Decorative image":null,
    getBoundingClientRect:()=>({width:0,height:0})
  };
  const documentRef={defaultView:{getComputedStyle:()=>({display:"none",visibility:"visible",opacity:"1"})}};
  const measured=measureRenderedInvoiceImageAsset(image,documentRef);
  assert.equal(measured.rendered,false);
  const result=audit([page(1,[1],{
    blocks:[{id:"hidden",type:"image",visible:true,images:[measured],rows:[]}]
  })]);
  assert.equal(warning(result,"missing-image-source-1-hidden-0"),undefined);
});

test("confirmed image source failures are errors while pending images remain warnings",()=>{
  const result=audit([page(1,[1],{
    backgroundImages:[
      {sourceMissing:true,broken:false,incomplete:false,rendered:true},
      {sourceMissing:false,broken:true,incomplete:false,rendered:true},
      {sourceMissing:false,broken:false,incomplete:true,rendered:true}
    ],
    blocks:[{id:"photo",type:"image",visible:true,rows:[],images:[
      {sourceMissing:true,broken:false,incomplete:false,rendered:true,alt:"Product photo"},
      {sourceMissing:false,broken:true,incomplete:false,rendered:true,alt:"Business logo"},
      {sourceMissing:false,broken:false,incomplete:true,rendered:true,alt:"Signature"}
    ]}]
  })]);
  const missingBackground=warning(result,"missing-source-invoice-background-1-0");
  const brokenBackground=warning(result,"broken-invoice-background-1-1");
  const pendingBackground=warning(result,"incomplete-invoice-background-1-2");
  assert.equal(missingBackground?.severity,"warning");
  assert.equal(brokenBackground?.severity,"warning");
  assert.equal(pendingBackground?.severity,"error");

  const missingImage=warning(result,"missing-image-source-1-photo-0");
  const brokenImage=warning(result,"broken-image-1-photo-1");
  const pendingImage=warning(result,"incomplete-image-1-photo-2");
  assert.equal(missingImage?.severity,"warning");
  assert.equal(brokenImage?.severity,"warning");
  assert.equal(pendingImage?.severity,"error");
});

test("missing or broken explicitly required invoice images block printing",()=>{
  const result=audit([page(1,[1],{
    blocks:[{
      id:"required-assets",type:"logo",visible:true,rows:[],images:[
        {
          sourceMissing:true,broken:false,incomplete:false,rendered:true,
          required:true,alt:"Required business logo"
        },
        {
          sourceMissing:false,broken:true,incomplete:false,rendered:true,
          required:true,alt:"Required signature"
        }
      ]
    }]
  })]);
  assert.equal(warning(result,"missing-image-source-1-required-assets-0")?.severity,"error");
  assert.equal(warning(result,"broken-image-1-required-assets-1")?.severity,"error");
  assert.equal(result.hasErrors,true,
    "a missing required logo or signature must block printing just like a missing required page background");
});

test("legacy PDF viewer is print-blocked when its required page cannot be verified",()=>{
  const result=audit([page(1,[1],{
    backgroundFrames:[
      {required:true,sourceMissing:true,incomplete:false,unverified:false},
      {required:true,sourceMissing:false,incomplete:false,unverified:true},
      {required:false,sourceMissing:false,incomplete:false,unverified:true},
      {required:true,sourceMissing:false,incomplete:true,unverified:false}
    ]
  })]);
  assert.equal(warning(result,"missing-invoice-background-frame-1-0")?.severity,"error");
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-1")?.severity,"error");
  assert.match(warning(result,"incomplete-invoice-background-frame-1-1")?.detail||/./,/Open Invoice Design Builder/);
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-2")?.severity,"warning",
    "optional legacy viewer references must not be mislabeled as broken");
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-3")?.severity,"error");
  assert.equal(result.hasErrors,true);
});


test("rendered invoice image measurement recognizes explicit required print assets",()=>{
  const image={
    complete:true,naturalWidth:120,naturalHeight:60,currentSrc:"/uploads/business-logo.png",
    getAttribute:name=>({
      "data-invoice-print-required":"true",
      alt:"Business logo"
    }[name]??null),
    getBoundingClientRect:()=>({left:0,top:0,right:120,bottom:60,width:120,height:60})
  };
  const measured=measureRenderedInvoiceImageAsset(image,{
    defaultView:{getComputedStyle:()=>({
      display:"block",visibility:"visible",opacity:"1",objectFit:"contain"
    })}
  });
  assert.equal(measured.required,true);
  assert.equal(measured.loaded,true);
});

test("image asset measurement calculates effective print resolution at its rendered size",()=>{
  const makeImage=({width=120,height=60,naturalWidth=1200,naturalHeight=600}={})=>({
    complete:true,naturalWidth,naturalHeight,loading:"eager",currentSrc:"/uploads/photo.png",
    getAttribute:name=>name==="src"?"/uploads/photo.png":name==="alt"?"Product photo":null,
    getBoundingClientRect:()=>({width,height})
  });
  const documentFor=objectFit=>({
    defaultView:{getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1",objectFit})}
  });

  const highResolution=measureRenderedInvoiceImageAsset(makeImage(),documentFor("fill"));
  assert.equal(highResolution.effectiveDpi,960);
  assert.equal(highResolution.objectFit,"fill");

  const lowResolution=measureRenderedInvoiceImageAsset(makeImage({
    width:240,height:120,naturalWidth:120,naturalHeight:60
  }),documentFor("fill"));
  assert.equal(lowResolution.effectiveDpi,48);

  const contained=measureRenderedInvoiceImageAsset(makeImage({
    width:240,height:120,naturalWidth:120,naturalHeight:60
  }),documentFor("contain"));
  assert.equal(contained.effectiveDpi,48);

  const covered=measureRenderedInvoiceImageAsset(makeImage({
    width:120,height:120,naturalWidth:1200,naturalHeight:600
  }),documentFor("cover"));
  assert.equal(covered.effectiveDpi,480,
    "cover resolution must reflect the larger scale required to fill the cropped viewport");

  const unscaled=measureRenderedInvoiceImageAsset(makeImage({
    width:120,height:60,naturalWidth:1200,naturalHeight:600
  }),documentFor("none"));
  assert.equal(unscaled.effectiveDpi,96,
    "object-fit none must measure the image at its intrinsic CSS-pixel size");

  const scaleDown=measureRenderedInvoiceImageAsset(makeImage({
    width:240,height:120,naturalWidth:1200,naturalHeight:600
  }),documentFor("scale-down"));
  assert.equal(scaleDown.effectiveDpi,480,
    "scale-down must not enlarge an image beyond its intrinsic size");
});

test("SVG print assets are treated as resolution-independent vector artwork",()=>{
  const makeImage=source=>({
    complete:true,naturalWidth:80,naturalHeight:40,loading:"eager",currentSrc:source,
    getAttribute:name=>name==="src"?source:name==="alt"?"Vector business logo":null,
    getBoundingClientRect:()=>({width:320,height:160})
  });
  const documentRef={
    defaultView:{getComputedStyle:()=>({
      display:"block",visibility:"visible",opacity:"1",objectFit:"contain"
    })}
  };
  const svgUrl=measureRenderedInvoiceImageAsset(makeImage("/uploads/business-mark.svg?v=3"),documentRef);
  const svgData=measureRenderedInvoiceImageAsset(makeImage("data:image/svg+xml;base64,PHN2Zy8+"),documentRef);

  assert.equal(svgUrl.vectorAsset,true);
  assert.equal(svgUrl.effectiveDpi,null,
    "an SVG URL must not be assigned a misleading raster DPI value");
  assert.equal(svgData.vectorAsset,true);
  assert.equal(svgData.effectiveDpi,null,
    "an SVG data URI must also be recognized as vector artwork");

  const result=audit([page(1,[1],{
    blocks:[{
      id:"vector-logo",type:"logo",visible:true,rows:[],
      images:[svgUrl,svgData]
    }]
  })]);
  assert.equal(warning(result,"low-resolution-image-1-vector-logo-0"),undefined);
  assert.equal(warning(result,"low-resolution-image-1-vector-logo-1"),undefined);
});

test("low-resolution images create review warnings without blocking printing",()=>{
  const result=audit([page(1,[1],{
    backgroundImages:[{
      rendered:true,sourceMissing:false,broken:false,incomplete:false,
      naturalWidth:120,naturalHeight:60,renderedWidthPx:240,renderedHeightPx:120,effectiveDpi:48
    }],
    blocks:[{
      id:"business-logo",type:"logo",visible:true,rows:[],
      images:[{
        rendered:true,sourceMissing:false,broken:false,incomplete:false,
        naturalWidth:180,naturalHeight:90,renderedWidthPx:240,renderedHeightPx:120,effectiveDpi:72,alt:"Business logo"
      }]
    }]
  })]);
  const background=warning(result,"low-resolution-invoice-background-1-0");
  const logo=warning(result,"low-resolution-image-1-business-logo-0");
  assert.equal(background?.severity,"warning");
  assert.equal(logo?.severity,"warning");
  assert.match(logo?.detail||"",/300 DPI/);
  const baseline=audit([page(1,[1])]);
  assert.equal(result.hasErrors,baseline.hasErrors,"low-resolution warnings must not introduce print-blocking errors");
});

test("broken optional artwork warns without blocking while broken required artwork blocks printing",()=>{
  const pageWithImage=(id,image)=>{
    const result=page(1,[]);
    result.blocks.push({
      id,type:id==="business-logo"?"logo":"image",visible:true,rows:[],
      images:[{rendered:true,naturalWidth:0,naturalHeight:0,alt:id==="business-logo"?"Business logo":"Required invoice artwork",...image}]
    });
    return result;
  };
  const baseline=audit([page(1,[])]);
  const optionalBroken=audit([pageWithImage("business-logo",{
    sourceMissing:false,broken:true,incomplete:false,required:false
  })]);
  const optionalWarning=warning(optionalBroken,"broken-image-1-business-logo-0");
  assert.equal(optionalWarning?.severity,"warning");
  assert.match(optionalWarning?.title||/./,/optional image/i);
  assert.match(optionalWarning?.detail||/./,/printing can continue without it/i);
  assert.equal(optionalBroken.hasErrors,baseline.hasErrors,
    "a broken optional business logo must not add a print-blocking error");

  const optionalMissing=audit([pageWithImage("optional-stamp",{
    sourceMissing:true,broken:false,incomplete:false,required:false
  })]);
  const missingWarning=warning(optionalMissing,"missing-image-source-1-optional-stamp-0");
  assert.equal(missingWarning?.severity,"warning");
  assert.match(missingWarning?.detail||/./,/printing can continue without it/i);
  assert.equal(optionalMissing.hasErrors,baseline.hasErrors,
    "an optional image with no source must not add a print-blocking error");

  const requiredBroken=audit([pageWithImage("required-artwork",{
    sourceMissing:false,broken:true,incomplete:false,required:true
  })]);
  const requiredError=warning(requiredBroken,"broken-image-1-required-artwork-0");
  assert.equal(requiredError?.severity,"error");
  assert.match(requiredError?.title||/./,/required image/i);
  assert.match(requiredError?.detail||/./,/printing is blocked/i);
  assert.equal(requiredBroken.hasErrors,true,
    "required invoice artwork that cannot load must block printing");

  const requiredMissing=audit([pageWithImage("required-artwork",{
    sourceMissing:true,broken:false,incomplete:false,required:true
  })]);
  assert.equal(warning(requiredMissing,"missing-image-source-1-required-artwork-0")?.severity,"error");
  assert.equal(requiredMissing.hasErrors,true,
    "required invoice artwork with no source must block printing");

  const optionalLoading=audit([pageWithImage("business-logo",{
    sourceMissing:false,broken:false,incomplete:true,required:false
  })]);
  const loadingWarning=warning(optionalLoading,"incomplete-image-1-business-logo-0");
  assert.equal(loadingWarning?.severity,"error",
    "printing must stay paused until an image finishes loading or is confirmed broken");
  assert.match(loadingWarning?.detail||/./,/paused until the image finishes loading/i);

  const hiddenPage=page(1,[]);
  hiddenPage.blocks.push({
    id:"hidden-logo",type:"logo",visible:false,rows:[],
    images:[{rendered:false,sourceMissing:false,broken:true,incomplete:false,required:false,alt:"Hidden logo"}]
  });
  const hiddenOptional=audit([hiddenPage]);
  assert.equal(warning(hiddenOptional,"broken-image-1-hidden-logo-0"),undefined,
    "hidden artwork must not create irrelevant print warnings");
});

test("high-resolution and hidden images do not create print-resolution warnings",()=>{
  const result=audit([page(1,[1],{
    backgroundImages:[{
      rendered:true,effectiveDpi:300,naturalWidth:3000,naturalHeight:1500
    }],
    blocks:[{
      id:"hidden-image",type:"image",visible:true,rows:[],
      images:[{rendered:false,effectiveDpi:40,naturalWidth:40,naturalHeight:20}]
    }]
  })]);
  assert.equal(warning(result,"low-resolution-invoice-background-1-0"),undefined);
  assert.equal(warning(result,"low-resolution-image-1-hidden-image-0"),undefined);
});


test("low-resolution warning threshold is stable at 150 effective DPI",()=>{
  const makeAudit=dpi=>audit([page(1,[1],{
    blocks:[{id:"photo",type:"image",visible:true,rows:[],images:[{
      rendered:true,effectiveDpi:dpi,naturalWidth:100,naturalHeight:100,alt:"Product photo"
    }]}]
  })]);
  assert.ok(warning(makeAudit(149.9),"low-resolution-image-1-photo-0"));
  assert.equal(warning(makeAudit(150),"low-resolution-image-1-photo-0"),undefined);
  assert.equal(warning(makeAudit(300),"low-resolution-image-1-photo-0"),undefined);
});

test("a mismatched invoice background ratio warns about distortion, cropping or letterboxing without blocking print",()=>{
  const contained=audit([page(1,[1],{
    width:794,height:1123,
    backgroundImages:[{
      rendered:true,naturalWidth:1200,naturalHeight:600,
      objectFit:"contain",effectiveDpi:300
    }]
  })]);
  const warningContain=warning(contained,"invoice-background-aspect-ratio-1-0");
  assert.equal(warningContain?.severity,"warning");
  assert.match(warningContain?.detail||/./,/full reference stays visible without stretching/);
  assert.ok(warningContain.aspectDeviationPercent>2.5);
  assert.equal(contained.hasErrors,false,"paper-proportion warnings must not block printing by themselves");

  const cropped=audit([page(1,[1],{
    width:794,height:1123,
    backgroundImages:[{
      rendered:true,naturalWidth:1200,naturalHeight:600,
      objectFit:"cover",effectiveDpi:300
    }]
  })]);
  assert.match(warning(cropped,"invoice-background-aspect-ratio-1-0")?.detail||/./,/cropped to fill the page/);

  const stretched=audit([page(1,[1],{
    width:794,height:1123,
    backgroundImages:[{
      rendered:true,naturalWidth:1200,naturalHeight:600,
      objectFit:"fill",effectiveDpi:300
    }]
  })]);
  assert.match(warning(stretched,"invoice-background-aspect-ratio-1-0")?.detail||/./,/stretched to fill the page/);
});

test("matching imported background ratios do not create a paper-proportions warning",()=>{
  const result=audit([page(1,[1],{
    width:794,height:1123,
    backgroundImages:[{
      rendered:true,naturalWidth:2100,naturalHeight:2970,
      objectFit:"contain",effectiveDpi:300
    }]
  })]);
  assert.equal(warning(result,"invoice-background-aspect-ratio-1-0"),undefined);
});
 
test("visible required reference backgrounds block printing when missing or broken while optional images remain warnings",()=>{
  const result=audit([page(1,[1],{
    backgroundImages:[
      {required:true,sourceMissing:true,broken:false,incomplete:false,rendered:true},
      {required:true,sourceMissing:false,broken:true,incomplete:false,rendered:true},
      {required:false,sourceMissing:true,broken:false,incomplete:false,rendered:true},
      {required:false,sourceMissing:false,broken:true,incomplete:false,rendered:true}
    ],
    backgroundFrames:[
      {required:true,sourceMissing:true,incomplete:false,unverified:false},
      {required:true,sourceMissing:false,incomplete:false,unverified:true},
      {required:false,sourceMissing:false,incomplete:false,unverified:true}
    ]
  })]);
  assert.equal(warning(result,"missing-source-invoice-background-1-0")?.severity,"error");
  assert.equal(warning(result,"broken-invoice-background-1-1")?.severity,"error");
  assert.equal(warning(result,"missing-source-invoice-background-1-2")?.severity,"warning");
  assert.equal(warning(result,"broken-invoice-background-1-3")?.severity,"warning");
  assert.equal(warning(result,"missing-invoice-background-frame-1-0")?.severity,"error");
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-1")?.severity,"error");
  assert.match(warning(result,"incomplete-invoice-background-frame-1-1")?.detail||/./,/Open Invoice Design Builder/);
  assert.equal(warning(result,"incomplete-invoice-background-frame-1-2")?.severity,"warning");
  assert.equal(result.hasErrors,true,
    "a visible imported reference must not silently disappear from the printed invoice");
});


test("required invoice reference failures are reported on the exact affected pages of a multipage print",()=>{
  const result=audit([
    page(1,[1],{
      expectedPageCount:3,
      backgroundImages:[{
        required:true,rendered:true,sourceMissing:false,broken:false,incomplete:false,
        naturalWidth:2480,naturalHeight:3508,effectiveDpi:300
      }]
    }),
    page(2,[2],{
      expectedPageCount:3,
      backgroundImages:[{
        required:true,rendered:true,sourceMissing:false,broken:true,incomplete:false
      }]
    }),
    page(3,[3],{
      expectedPageCount:3,
      backgroundFrames:[{
        required:true,sourceMissing:false,incomplete:true,unverified:false
      }]
    })
  ]);

  const pageTwo=warning(result,"broken-invoice-background-2-0");
  const pageThree=warning(result,"incomplete-invoice-background-frame-3-0");
  assert.equal(pageTwo?.severity,"error",
    "a missing required image on a later invoice page must block the whole print job");
  assert.equal(pageTwo?.pageNumber,2);
  assert.equal(pageThree?.severity,"error",
    "an unresolved required PDF reference on any later invoice page must also block printing");
  assert.equal(pageThree?.pageNumber,3);
  assert.equal(warning(result,"broken-invoice-background-1-0"),undefined,
    "the healthy first-page reference must not be reported as failed");
  assert.equal(result.hasErrors,true);
  assert.ok(result.warnings.some(item=>item.severity==="error"&&item.pageNumber===2));
  assert.ok(result.warnings.some(item=>item.severity==="error"&&item.pageNumber===3));
});


test("effective print resolution follows the visible image size for contained and cropped backgrounds",()=>{
  const makeImage=({width=794,height=1123,naturalWidth=1200,naturalHeight=1200}={})=>({
    complete:true,
    naturalWidth,
    naturalHeight,
    currentSrc:"/uploads/reference.jpg",
    loading:"eager",
    getAttribute:name=>name==="src"?"/uploads/reference.jpg":name==="alt"?"Imported reference":null,
    getBoundingClientRect:()=>({width,height})
  });
  const documentFor=objectFit=>({
    defaultView:{getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1",objectFit})}
  });

  const contained=measureRenderedInvoiceImageAsset(makeImage(),documentFor("contain"));
  assert.equal(contained.objectFit,"contain");
  assert.equal(contained.effectiveDpi,145.1,
    "a square source contained on portrait A4 should use the actual fitted image width");

  const cropped=measureRenderedInvoiceImageAsset(makeImage(),documentFor("cover"));
  assert.equal(cropped.objectFit,"cover");
  assert.equal(cropped.effectiveDpi,102.6,
    "a square source covering portrait A4 should use the scale that crops the image edges");

  const stretched=measureRenderedInvoiceImageAsset(makeImage(),documentFor("fill"));
  assert.equal(stretched.objectFit,"fill");
  assert.equal(stretched.effectiveDpi,102.6,
    "non-uniform stretching should report the lower effective resolution axis");
});


test("safe text-box expansion uses actual right-edge measurements to widen multilingual text without collisions",()=>{
 const target={id:"address",type:"field",x:10,y:10,w:35,h:8,visible:true};
 const metrics={
  measured:true,
  containerWidthPx:200,
  contentWidthPx:260,
  overflowAxes:["width"],
  overflowEdges:["right"],
  leftAligned:true
 };
 const pages=[{blocks:[{id:"address",textMetrics:metrics}]}];
 const blocks=[
  target,
  {id:"right",type:"field",x:60,y:10,w:20,h:8,visible:true},
  {id:"below",type:"text",x:10,y:25,w:35,h:8,visible:true}
 ];
 const plan=buildSafeInvoiceTextBoxExpansionPlan(blocks,{
  blockId:"address",blockType:"field",axes:["width"]
 },pages);
 assert.equal(plan.safe,true);
 assert.equal(plan.axis,"width");
 assert.equal(plan.currentWidth,35);
 assert.ok(plan.nextWidth>35);
 assert.ok(plan.nextWidth<50,"the suggested width stays clear of the next element");
 assert.equal(plan.availableWidth,50);
});

test("safe text-box expansion uses the worst visible measurement across repeated invoice pages",()=>{
 const target={id:"address",type:"field",x:10,y:10,w:35,h:8,visible:true};
 const pages=[
  {pageNumber:1,blocks:[{id:"address",visible:true,hasContent:true,textMetrics:{
   measured:true,containerWidthPx:200,contentWidthPx:200,
   overflowAxes:[],overflowEdges:[],leftAligned:true
  }}]},
  {pageNumber:2,blocks:[{id:"address",visible:true,hasContent:true,textMetrics:{
   measured:true,containerWidthPx:200,contentWidthPx:300,
   overflowAxes:["width"],overflowEdges:["right"],leftAligned:true
  }}]},
  {pageNumber:3,blocks:[{id:"address",visible:true,hasContent:true,textMetrics:{
   measured:true,containerWidthPx:200,contentWidthPx:240,
   overflowAxes:["width"],overflowEdges:["right"],leftAligned:true
  }}]}
 ];
 const plan=buildSafeInvoiceTextBoxExpansionPlan([target],{
  blockId:"address",blockType:"field",axes:["width"]
 },pages);
 assert.equal(plan.safe,true);
 assert.equal(plan.measuredOccurrenceCount,3);
 assert.equal(plan.overflowOccurrenceCount,2);
 assert.equal(plan.worstPageNumber,2);
 assert.ok(plan.nextWidth>=35*1.5*1.05-0.01,
  "the proposal must cover the 1.5x overflow on the later page, not only the smaller first overflow");
});

test("safe text-box expansion refuses inconsistent or incomplete measurements across repeated pages",()=>{
 const target={id:"note",type:"text",x:10,y:10,w:35,h:8,visible:true};
 const issue={blockId:"note",blockType:"text",axes:["width"]};
 const baseMetrics={
  measured:true,containerWidthPx:200,contentWidthPx:260,
  overflowAxes:["width"],overflowEdges:["right"],leftAligned:true
 };
 const inconsistent=buildSafeInvoiceTextBoxExpansionPlan([target],issue,[
  {pageNumber:1,blocks:[{id:"note",textMetrics:baseMetrics}]},
  {pageNumber:2,blocks:[{id:"note",textMetrics:{...baseMetrics,overflowEdges:["left"]}}]}
 ]);
 assert.equal(inconsistent.safe,false);
 assert.equal(inconsistent.reason,"horizontal-overflow-direction-unverified");

 const incomplete=buildSafeInvoiceTextBoxExpansionPlan([target],issue,[
  {pageNumber:1,blocks:[{id:"note",textMetrics:baseMetrics}]},
  {pageNumber:2,blocks:[{id:"note",visible:true,hasContent:true}]}
 ]);
 assert.equal(incomplete.safe,false);
 assert.equal(incomplete.reason,"insufficient-rendered-measurements");

 const vertical=buildSafeInvoiceTextBoxExpansionPlan([target],{
  ...issue,axes:["height"]
 },[
  {pageNumber:1,blocks:[{id:"note",textMetrics:{
   measured:true,containerHeightPx:20,contentHeightPx:24,
   overflowAxes:["height"],overflowEdges:["bottom"]
  }}]},
  {pageNumber:2,blocks:[{id:"note",textMetrics:{
   measured:true,containerHeightPx:20,contentHeightPx:30,
   overflowAxes:["height"],overflowEdges:["bottom"]
  }}]}
 ]);
 assert.equal(vertical.safe,true);
 assert.equal(vertical.worstPageNumber,2);
 assert.ok(vertical.nextHeight>=8*1.5*1.05-0.01);
});

test("horizontal text expansion refuses occupied space, unverified edge direction and protected elements",()=>{
 const target={id:"note",type:"text",x:10,y:10,w:35,h:8,visible:true};
 const metrics={
  measured:true,containerWidthPx:200,contentWidthPx:260,
  overflowAxes:["width"],overflowEdges:["right"],leftAligned:true
 };
 const pages=[{blocks:[{id:"note",textMetrics:metrics}]}];
 const issue={blockId:"note",blockType:"text",axes:["width"]};
 const occupied=buildSafeInvoiceTextBoxExpansionPlan([
  target,{id:"overlap",type:"field",x:30,y:12,w:15,h:5,visible:true}
 ],issue,pages);
 assert.equal(occupied.safe,false);
 assert.equal(occupied.reason,"existing-element-overlap");

 const edge=buildSafeInvoiceTextBoxExpansionPlan([target,{
  id:"right-edge",type:"field",x:47,y:10,w:20,h:8,visible:true
 }],issue,pages);
 assert.equal(edge.safe,false);
 assert.equal(edge.reason,"not-enough-empty-space");

 const unknownDirection=buildSafeInvoiceTextBoxExpansionPlan([target],issue,[
  {blocks:[{id:"note",textMetrics:{...metrics,overflowEdges:["left"]}}]}
 ]);
 assert.equal(unknownDirection.safe,false);
 assert.equal(unknownDirection.reason,"horizontal-overflow-direction-unverified");

 assert.equal(buildSafeInvoiceTextBoxExpansionPlan([{...target,locked:true}],issue,pages).reason,"element-is-protected");
 assert.equal(buildSafeInvoiceTextBoxExpansionPlan([{...target,groupId:"group-1"}],issue,pages).reason,"element-is-protected");
 assert.equal(buildSafeInvoiceTextBoxExpansionPlan([target],{
  ...issue,axes:["width","height"]
 },pages).reason,"multi-axis-overflow-not-safe");
});


test("horizontal expansion is not offered for centered, right-aligned or right-to-left text",()=>{
 const target={id:"label",type:"text",x:10,y:10,w:35,h:8,visible:true};
 const metrics={
  measured:true,containerWidthPx:200,contentWidthPx:260,
  overflowAxes:["width"],overflowEdges:["right"],leftAligned:false
 };
 const pages=[{blocks:[{id:"label",textMetrics:metrics}]}];
 const plan=buildSafeInvoiceTextBoxExpansionPlan([target],{
  blockId:"label",blockType:"text",axes:["width"]
 },pages);
 assert.equal(plan.safe,false);
 assert.equal(plan.reason,"horizontal-overflow-direction-unverified");
});


test("actual text measurement captures visible language-specific fonts for major Indian scripts",()=>{
 const visible=[
  {language:"bn",textContent:"বাংলা ক্রেতার নাম",family:"'Noto Sans Bengali', sans-serif"},
  {language:"pa",textContent:"ਪੰਜਾਬੀ ਗਾਹਕ ਦਾ ਨਾਮ",family:"'Noto Sans Gurmukhi', sans-serif"},
  {language:"gu",textContent:"ગુજરાતી ગ્રાહકનું નામ",family:"'Noto Sans Gujarati', 'Shruti', sans-serif"},
  {language:"or",textContent:"ଓଡ଼ିଆ ଗ୍ରାହକଙ୍କ ନାମ",family:"'Noto Sans Oriya', 'Kalinga', sans-serif"},
  {language:"ta",textContent:"தமிழ் வாடிக்கையாளர் பெயர்",family:"'Noto Sans Tamil', sans-serif"},
  {language:"te",textContent:"తెలుగు కస్టమర్ పేరు",family:"'Noto Sans Telugu', sans-serif"},
  {language:"kn",textContent:"ಕನ್ನಡ ಗ್ರಾಹಕರ ಹೆಸರು",family:"'Noto Sans Kannada', sans-serif"},
  {language:"ml",textContent:"മലയാളം ഉപഭോക്താവിന്റെ പേര്",family:"'Noto Sans Malayalam', sans-serif"},
  {language:"si",textContent:"සිංහල පාරිභෝගික නම",family:"'Noto Sans Sinhala', sans-serif"},
  {language:"hi",textContent:"हिन्दी ग्राहक का नाम",family:"'Noto Sans Devanagari', 'Nirmala UI', sans-serif"},
  {language:"latin",textContent:"Cotton fabric · INV-104",family:"Arial, Helvetica, 'Noto Sans', sans-serif",className:"invoice-script-latin"}
 ].map(node=>({...node,visibility:"visible",opacity:"1"}));
 const hidden=[
  {language:"gu",textContent:"છુપાયેલ વિકલ્પ",family:"'Missing Gujarati Alternate', sans-serif",visibility:"hidden",opacity:"1"},
  {language:"hi",textContent:"छिपा हुआ विकल्प",family:"'Missing Devanagari Alternate', sans-serif",visibility:"visible",opacity:"0"},
  {language:"or",textContent:"ଲୁକ୍କାୟିତ ବିକଳ୍ପ",family:"'Missing Oriya Alternate', sans-serif",visibility:"visible",opacity:"0"},
  {language:"latin",textContent:"Hidden Latin fallback",family:"'Missing Latin Alternate', sans-serif",className:"invoice-script-latin",visibility:"hidden",opacity:"1"}
 ];
 const nodes=[...visible,...hidden,{language:"en",textContent:"English",family:"Arial, sans-serif",visibility:"visible",opacity:"1"}];
 const selector=".invoice-script-bn, .invoice-script-pa, .invoice-script-gu, .invoice-script-or, .invoice-script-ta, .invoice-script-te, .invoice-script-kn, .invoice-script-ml, .invoice-script-si, .invoice-script-hi, .invoice-script-latin";
 const block={
  querySelectorAll:value=>{
   assert.equal(value,selector);
   return nodes.map(node=>({
    textContent:node.textContent,
    getAttribute:name=>name==="lang"?(node.language==="latin"?null:node.language):name==="class"?(node.className||"invoice-script-"+node.language):null
   }));
  }
 };
 const styles=new Map(nodes.map(node=>[node.textContent,{
  fontFamily:node.family,fontSize:"9px",display:"block",
  visibility:node.visibility,opacity:node.opacity
 }]));
 const documentRef={defaultView:{getComputedStyle:element=>styles.get(element.textContent)}};
 const runs=measureRenderedInvoiceScriptFontRuns(documentRef,block);
 assert.equal(runs.length,11);
 assert.deepEqual(runs.map(run=>run.language),visible.map(run=>nodeLanguageForFontFixture(run)));
 assert.deepEqual(runs.map(run=>run.fontFamily),visible.map(run=>run.family));
 assert.equal(runs[0].fontSizePx,9);
 assert.ok(runs.every(run=>run.textLength>0));
 assert.equal(runs.some(run=>run.fontFamily.includes("Missing Gujarati Alternate")),false,
  "visibility:hidden Gujarati alternatives must not become font dependencies");
 assert.equal(runs.some(run=>run.fontFamily.includes("Missing Devanagari Alternate")),false,
  "zero-opacity Devanagari alternatives must not become font dependencies");
 assert.equal(runs.some(run=>run.fontFamily.includes("Missing Oriya Alternate")),false,
  "zero-opacity Odia alternatives must not become font dependencies");
});
function nodeLanguageForFontFixture(run){
 return run.language;
}

test("inherited font usage excludes visible text painted by explicit child font runs",()=>{
 const makeElement=(text,fontFamily)=>({
  nodeType:1,textContent:text,childNodes:[],parentElement:null,
  computedStyle:{fontFamily,display:"block",visibility:"visible",opacity:"1"}
 });
 const makeText=(text,parent)=>({
  nodeType:3,textContent:text,parentElement:parent
 });
 const block=makeElement("Cotton fabricગુજરાતી ગ્રાહક","Latha, Nirmala UI, sans-serif");
 const latin=makeElement("Cotton fabric","Arial, Helvetica, 'Noto Sans', sans-serif");
 const gujarati=makeElement("ગુજરાતી ગ્રાહક","'Noto Sans Gujarati', 'Shruti', sans-serif");
 const latinText=makeText("Cotton fabric",latin);
 const gujaratiText=makeText("ગુજરાતી ગ્રાહક",gujarati);
 latin.childNodes=[latinText];
 gujarati.childNodes=[gujaratiText];
 latin.parentElement=block;
 gujarati.parentElement=block;
 block.childNodes=[latin,gujarati,makeText(" ",block)];
 const documentRef={defaultView:{getComputedStyle:element=>element.computedStyle}};
 assert.equal(measureRenderedInvoiceBlockFontUsage(documentRef,block),false,
  "a script-only selected font is not a dependency when all visible text is painted by explicit child font runs");

 const inherited=makeElement("Business name","Georgia, serif");
 const wrapper=makeElement("Business name","Georgia, serif");
 const inheritedText=makeText("Business name",wrapper);
 wrapper.childNodes=[inheritedText];
 wrapper.parentElement=inherited;
 inherited.childNodes=[wrapper];
 assert.equal(measureRenderedInvoiceBlockFontUsage(documentRef,inherited),true,
  "the selected block family remains a dependency when visible text inherits it");
});

test("font-load audit identifies the visible Odia text that depends on a failed script font",()=>{
 const result=analyzeRenderedInvoiceMetrics({
  pages:[page(1,[1],{
   blocks:[{
    id:"customer-address",
    type:"field",
    label:"Customer address",
    fieldKey:"customer_address",
    fontFamily:"Arial, sans-serif",
    scriptFontRuns:[{
     language:"or",
     fontFamily:"'Noto Sans Oriya', 'Kalinga', sans-serif",
     fontSizePx:9,
     textLength:24
    }],
    rows:[]
   }]
  })],
  fontFaces:[{family:"Noto Sans Oriya",status:"error"}]
 },{pageSize:"A4",orientation:"portrait"});
 const issue=warning(result,"invoice-font-load-failed-noto-sans-oriya");
 assert.ok(issue);
 assert.equal(issue.blockId,"customer-address");
 assert.deepEqual(issue.scriptLanguages,["or"]);
 assert.match(issue.detail,/Customer address Odia text/);
});

test("font-load audit identifies failed Bengali fonts and names the affected script",()=>{
 const result=analyzeRenderedInvoiceMetrics({
  pages:[page(1,[1],{
   blocks:[{
    id:"customer-address",
    type:"field",
    label:"Customer address",
    fieldKey:"customer_address",
    fontFamily:"Arial, sans-serif",
    scriptFontRuns:[{
     language:"bn",
     fontFamily:"'Noto Sans Bengali', 'Nirmala UI', sans-serif",
     fontSizePx:9,
     textLength:18
    }],
    rows:[]
   }]
  })],
  fontFaces:[{family:"Noto Sans Bengali",status:"error"}]
 },{pageSize:"A4",orientation:"portrait"});
 const issue=warning(result,"invoice-font-load-failed-noto-sans-bengali");
 assert.ok(issue);
 assert.equal(issue.blockId,"customer-address");
 assert.deepEqual(issue.scriptLanguages,["bn"]);
 assert.match(issue.detail,/Customer address Bengali text/);
});

test("failed script-font diagnostics name each supported Indian script",()=>{
 const scripts=[
  {language:"bn",family:"Noto Sans Bengali",name:"Bengali"},
  {language:"pa",family:"Noto Sans Gurmukhi",name:"Gurmukhi"},
  {language:"gu",family:"Noto Sans Gujarati",name:"Gujarati"},
  {language:"hi",family:"Noto Sans Devanagari",name:"Devanagari"},
  {language:"or",family:"Noto Sans Oriya",name:"Odia"},
  {language:"ta",family:"Noto Sans Tamil",name:"Tamil"},
  {language:"te",family:"Noto Sans Telugu",name:"Telugu"},
  {language:"kn",family:"Noto Sans Kannada",name:"Kannada"},
  {language:"ml",family:"Noto Sans Malayalam",name:"Malayalam"},
  {language:"si",family:"Noto Sans Sinhala",name:"Sinhala"}
 ];
 scripts.forEach(script=>{
  const result=analyzeRenderedInvoiceMetrics({
   pages:[page(1,[1],{
    blocks:[{
     id:"customer-address",
     type:"field",
     label:"Customer address",
     fieldKey:"customer_address",
     fontFamily:"Arial, sans-serif",
     scriptFontRuns:[{
      language:script.language,
      fontFamily:"'"+script.family+"', sans-serif",
      fontSizePx:9,
      textLength:18
     }],
     rows:[]
    }]
   })],
   fontFaces:[{family:script.family,status:"error"}]
  },{pageSize:"A4",orientation:"portrait"});
  const issue=warning(result,"invoice-font-load-failed-"+script.family.toLowerCase().replace(/[^a-z0-9]+/g,"-"));
  assert.ok(issue,"a failed "+script.name+" font must be reported");
  assert.equal(issue.blockId,"customer-address");
  assert.deepEqual(issue.scriptLanguages,[script.language]);
  assert.match(issue.detail,new RegExp("Customer address "+script.name+" text"));
 });
});

test("font-load audit ignores an inherited script-only font that no visible text uses",()=>{
 const result=analyzeRenderedInvoiceMetrics({
  pages:[page(1,[1],{
   blocks:[{
    id:"customer-address",type:"field",label:"Customer address",
    fontFamily:"Latha, 'Nirmala UI', sans-serif",
    fontFamilyUsageVisible:false,
    scriptFontRuns:[
     {language:"latin",fontFamily:"Arial, Helvetica, 'Noto Sans', sans-serif",fontSizePx:9,textLength:18},
     {language:"gu",fontFamily:"'Noto Sans Gujarati', 'Shruti', sans-serif",fontSizePx:9,textLength:18}
    ],
    rows:[]
   }]
  })],
  fontFaces:[{family:"Latha",status:"error"}]
 },{pageSize:"A4",orientation:"portrait"});
 assert.equal(warning(result,"invoice-font-load-failed-latha"),undefined,
  "an unavailable selected family must not block printing when the actual visible text uses different child fonts");
});
test("font-load audit prefers the block that actually uses a failed Indic font over an earlier fallback stack",()=>{
 const result=analyzeRenderedInvoiceMetrics({
  pages:[page(1,[1],{
   blocks:[
    {
     id:"invoice-title",
     type:"text",
     label:"Invoice title",
     fontFamily:"Arial, 'Noto Sans Gujarati', sans-serif",
     scriptFontRuns:[],
     rows:[]
    },
    {
     id:"customer-address",
     type:"field",
     label:"Customer address",
     fieldKey:"customer_address",
     fontFamily:"Arial, sans-serif",
     scriptFontRuns:[{
      language:"gu",
      fontFamily:"'Noto Sans Gujarati', 'Shruti', sans-serif",
      fontSizePx:9,
      textLength:18
     }],
     rows:[]
    }
   ]
  })],
  fontFaces:[{family:"Noto Sans Gujarati",status:"error"}]
 },{pageSize:"A4",orientation:"portrait"});
 const issue=warning(result,"invoice-font-load-failed-noto-sans-gujarati");
 assert.ok(issue);
 assert.equal(issue.fontFamily,"Noto Sans Gujarati");
 assert.equal(issue.blockId,"customer-address");
 assert.deepEqual(issue.scriptLanguages,["gu"]);
 assert.match(issue.detail,/Customer address Gujarati text/);
});


test("hidden alternate text is excluded from nested print truncation warnings",()=>{
  const rect=(left,top,right,bottom)=>({left,top,right,bottom,width:right-left,height:bottom-top});
  const makeText=(name)=>({
    nodeType:1,
    textContent:name+" GST registration value",
    scrollWidth:180,clientWidth:82,scrollHeight:72,clientHeight:30,
    tagName:"SPAN",
    getBoundingClientRect:()=>rect(20,20,102,50),
    getAttribute:key=>key==="class"?name:null
  });
  const hiddenText=makeText("hidden-alternate");
  const transparentText=makeText("transparent-alternate");
  const visibleText=makeText("visible-value");
  const clippedHiddenText=makeText("clipped-hidden-alternate");
  const clippedVisibleText=makeText("clipped-visible-value");
  const textWrapper={
    nodeType:1,
    textContent:hiddenText.textContent+transparentText.textContent+visibleText.textContent,
    childNodes:[hiddenText,transparentText,visibleText],
    scrollWidth:280,clientWidth:100,scrollHeight:72,clientHeight:30,
    clientLeft:0,clientTop:0,
    tagName:"SPAN",
    getBoundingClientRect:()=>rect(20,20,120,50),
    getAttribute:key=>key==="class"?"design-cell-text":null,
    querySelectorAll:selector=>selector==="*"?[hiddenText,transparentText,visibleText]:[]
  };
  const clippedWrapper={
    nodeType:1,
    textContent:clippedHiddenText.textContent+clippedVisibleText.textContent,
    childNodes:[clippedHiddenText,clippedVisibleText],
    scrollWidth:280,clientWidth:100,scrollHeight:30,clientHeight:30,
    clientLeft:0,clientTop:0,
    tagName:"SPAN",
    getBoundingClientRect:()=>rect(20,60,120,90),
    getAttribute:key=>key==="class"?"clipped-with-fallback":null,
    querySelectorAll:selector=>selector==="*"?[clippedHiddenText,clippedVisibleText]:[]
  };
  hiddenText.parentElement=textWrapper;
  transparentText.parentElement=textWrapper;
  visibleText.parentElement=textWrapper;
  clippedHiddenText.parentElement=clippedWrapper;
  clippedVisibleText.parentElement=clippedWrapper;
  const block={
    parentElement:null,
    textContent:"GST registration",
    scrollWidth:120,clientWidth:120,scrollHeight:40,clientHeight:40,
    getBoundingClientRect:()=>rect(10,10,130,50),
    getAttribute:key=>({
      "data-block-id":"gst",
      "data-block-type":"field",
      "data-field-key":"company_gstin",
      "data-block-label":"GST registration"
    }[key]||null),
    querySelector:()=>null,
    querySelectorAll:selector=>selector==="*"?[
      textWrapper,clippedWrapper,hiddenText,transparentText,visibleText,
      clippedHiddenText,clippedVisibleText
    ]:[]
  };
  const sheet={
    parentElement:null,
    clientWidth:794,clientHeight:1123,
    getBoundingClientRect:()=>rect(0,0,794,1123),
    getAttribute:key=>key==="data-page-number"?"1":null,
    classList:{contains:key=>key==="design-sheet"||key==="is-last-page"},
    querySelector:()=>null,
    querySelectorAll:selector=>selector===".design-block"?[block]:[]
  };
  block.parentElement=sheet;
  const styles=new Map([
    [textWrapper,{display:"block",visibility:"visible",opacity:"1",overflowX:"hidden",overflowY:"hidden"}],
    [clippedWrapper,{display:"block",visibility:"visible",opacity:"1",overflowX:"hidden",overflowY:"visible"}],
    [hiddenText,{display:"block",visibility:"hidden",opacity:"1",overflowX:"auto",overflowY:"scroll"}],
    [transparentText,{display:"block",visibility:"visible",opacity:"0",overflowX:"hidden",overflowY:"hidden"}],
    [visibleText,{display:"block",visibility:"visible",opacity:"1",overflowX:"auto",overflowY:"scroll"}],
    [clippedHiddenText,{display:"block",visibility:"hidden",opacity:"1",overflowX:"visible",overflowY:"visible"}],
    [clippedVisibleText,{display:"block",visibility:"visible",opacity:"1",overflowX:"visible",overflowY:"visible"}]
  ]);
  const rangeRects=new Map([
    [visibleText,[rect(20,20,82,32)]],
    [hiddenText,[rect(120,20,260,32)]],
    [transparentText,[rect(130,20,270,32)]],
    [clippedHiddenText,[rect(120,60,260,72)]],
    [clippedVisibleText,[rect(20,60,140,72)]]
  ]);
  const documentRef={
    documentElement:{},styleSheets:[],
    querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[],
    defaultView:{
      getComputedStyle:element=>styles.get(element)||{
        display:"block",visibility:"visible",opacity:"1",
        overflowX:"visible",overflowY:"visible",contentVisibility:"visible"
      }
    },
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };

  const measurements=measureRenderedInvoiceDocument(documentRef);
  const nested=measurements.pages[0].blocks[0].clippedTextElements;
  assert.deepEqual(nested.map(item=>item.className),["clipped-with-fallback","visible-value"],
    "hidden fallback runs must not create false warnings, while genuinely clipped visible text is still found");
  assert.deepEqual(nested[0].axes,["width"],
    "visible text that extends beyond a clipped parent must still produce a width warning");
  assert.equal(nested[0].scrollWidth,null,
    "when hidden alternatives exist, the reported measurement must not trust inflated parent scroll dimensions");
  const result=analyzeRenderedInvoiceMetrics(measurements,{pageSize:"A4",orientation:"portrait"});
  const issue=result.warnings.find(item=>item.id.startsWith("truncated-text-1-gst-"));
  assert.equal(issue?.severity,"error",
    "only the genuinely visible GST value should produce a print-blocking clipping warning");
});



test("visible text measurement ignores hidden alternate text in geometry, overflow and alignment",()=>{
  const rect=(left,top,right,bottom)=>({
    left,top,right,bottom,width:right-left,height:bottom-top
  });
  const block={
    nodeType:1,
    textContent:"Visible customer name"+ "Hidden long right-aligned fallback"+
      "Transparent long fallback",
    clientWidth:100,clientHeight:30,scrollWidth:260,scrollHeight:90,
    clientLeft:0,clientTop:0,
    parentElement:null,
    classList:{contains:()=>false},
    getBoundingClientRect:()=>rect(0,0,100,30),
    querySelectorAll:()=>[visible,hidden,transparent]
  };
  const makeSpan=(className,text)=>{
    const textNode={nodeType:3,textContent:text};
    const span={
      nodeType:1,tagName:"SPAN",textContent:text,className,
      childNodes:[textNode],parentElement:block,
      classList:{contains:()=>false},
      getAttribute:key=>key==="class"?className:null
    };
    textNode.parentNode=span;
    textNode.parentElement=span;
    return {span,textNode};
  };
  const visiblePart=makeSpan("visible-name","Visible customer name");
  const hiddenPart=makeSpan("hidden-fallback","Hidden long right-aligned fallback");
  const transparentPart=makeSpan("transparent-fallback","Transparent long fallback");
  const visible=visiblePart.span;
  const hidden=hiddenPart.span;
  const transparent=transparentPart.span;
  block.childNodes=[visible,hidden,transparent];
  const styles=new Map([
    [block,{display:"block",visibility:"visible",opacity:"1",textAlign:"left",direction:"ltr"}],
    [visible,{display:"inline",visibility:"visible",opacity:"1",textAlign:"left",direction:"ltr"}],
    [hidden,{display:"inline",visibility:"hidden",opacity:"1",textAlign:"right",direction:"ltr"}],
    [transparent,{display:"inline",visibility:"visible",opacity:"0",textAlign:"right",direction:"ltr"}]
  ]);
  const rangeRects=new Map([
    [visiblePart.textNode,[rect(10,10,82,20)]],
    [hiddenPart.textNode,[rect(102,10,235,20)]],
    [transparentPart.textNode,[rect(110,10,245,20)]]
  ]);
  const documentRef={
    defaultView:{getComputedStyle:element=>styles.get(element)||{
      display:"inline",visibility:"visible",opacity:"1",textAlign:"left",direction:"ltr"
    }},
    createRange:()=>{
      let selected=null;
      return {
        selectNodeContents:node=>{selected=node;},
        getClientRects:()=>rangeRects.get(selected)||[],
        detach:()=>{}
      };
    }
  };

  const metrics=measureRenderedTextContent(documentRef,block);
  assert.equal(metrics.measured,true);
  assert.equal(metrics.textLength,"Visible customer name".length,
    "text length must describe only text that is actually printed");
  assert.equal(metrics.bounds.left,10);
  assert.equal(metrics.bounds.right,82,
    "hidden and transparent fallback text must not enlarge the measured text bounds");
  assert.deepEqual(metrics.overflowAxes,[]);
  assert.deepEqual(metrics.overflowEdges,[]);
  assert.equal(metrics.contentWidthPx,100);
  assert.equal(metrics.contentHeightPx,30);
  assert.equal(metrics.leftAligned,true,
    "a hidden right-aligned fallback must not disable a safe left-aligned text expansion");
  assert.equal(metrics.scrollGeometryReliable,false,
    "parent scroll dimensions are unreliable when hidden text is present");

  const result=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:1,width:794,height:1123,
      blocks:[{
        id:"customer-name",type:"text",visible:true,label:"Customer name",
        contentWidth:260,clientWidth:100,contentHeight:90,clientHeight:30,
        textMetrics:metrics,rows:[],images:[]
      }]
    }]
  },{pageSize:"A4",orientation:"portrait"});
  assert.equal(warning(result,"rendered-text-overflow-1-customer-name"),undefined,
    "hidden alternate text must not trigger a block-level scroll-dimension warning");
});


test("blank-table block scroll fallback is ignored when cell text geometry is unreliable",()=>{
  const result=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:1,width:794,height:1123,
      blocks:[{
        id:"notes-grid",type:"blank_table",visible:true,label:"Notes",
        contentWidth:220,clientWidth:100,contentHeight:80,clientHeight:30,
        blankTableMetrics:{
          scrollGeometryReliable:false,
          wrapper:{scrollWidth:220,clientWidth:100,scrollHeight:80,clientHeight:30},
          table:{scrollWidth:210,clientWidth:100,scrollHeight:70,clientHeight:30},
          headerCells:[],
          rows:[]
        }
      }]
    }]
  },{pageSize:"A4",orientation:"portrait"});
  assert.equal(warning(result,"blank-table-overflow-1-notes-grid"),undefined,
    "hidden alternate text must not re-enter through the enclosing table or block scroll dimensions");
});

test("scroll-dimension fallback blocks printing when critical GST and totals content may be clipped",()=>{
  const result=audit([page(1,[1],{
    blocks:[
      {
        id:"gst",type:"field",fieldKey:"company_gstin",label:"GST registration",
        contentHeight:52,clientHeight:30,contentWidth:140,clientWidth:140,
        textMetrics:{measured:false,overflowAxes:[]},rows:[],images:[]
      },
      {
        id:"totals",type:"totals",label:"Invoice totals",
        contentHeight:78,clientHeight:48,contentWidth:180,clientWidth:180,
        textMetrics:{measured:false,overflowAxes:[]},rows:[],images:[]
      },
      {
        id:"customer-note",type:"text",label:"Customer note",
        contentHeight:30,clientHeight:30,contentWidth:170,clientWidth:110,
        textMetrics:{measured:false,overflowAxes:[]},rows:[],images:[]
      }
    ]
  })]);

  const gst=warning(result,"rendered-text-overflow-1-gst");
  const totals=warning(result,"rendered-text-overflow-1-totals");
  const note=warning(result,"rendered-text-overflow-1-customer-note");

  assert.equal(gst?.severity,"error",
    "GST content overflow must block printing even when Range text geometry is unavailable");
  assert.deepEqual(gst.axes,["height"]);
  assert.equal(gst.textGeometryMeasured,false);
  assert.equal(gst.scrollGeometryDetected,true);

  assert.equal(totals?.severity,"error",
    "totals overflow must block printing even when precise text geometry is unavailable");
  assert.deepEqual(totals.axes,["height"]);

  assert.equal(note?.severity,"warning",
    "non-critical descriptive text should remain a warning");
  assert.deepEqual(note.axes,["width"]);

  assert.equal(result.warnings.some(issue=>issue.id.startsWith("clipped-content-")),false,
    "the same clipped block must not produce duplicate scroll and text-range warnings");
  assert.equal(result.hasErrors,true);
});




test("clipped business, customer and invoice identity fields block printing",()=>{
  const criticalKeys=[
    "company_name","company_address",
    "customer_name","customer_address","customer_state",
    "invoice_title","invoice_date","due_date","lr_no","challan_no","payment_terms"
  ];
  const blocks=criticalKeys.map((fieldKey,index)=>({
    id:"critical-"+index,
    type:"field",
    fieldKey,
    label:fieldKey.replace(/_/gu," "),
    visible:true,
    clippedTextElements:[{
      elementIndex:0,
      className:"field-value",
      axes:["width"],
      textLength:48
    }],
    rows:[],
    images:[]
  }));
  blocks.push({
    id:"optional-phone",
    type:"field",
    fieldKey:"company_phone",
    label:"Business phone",
    visible:true,
    clippedTextElements:[{
      elementIndex:0,
      className:"field-value",
      axes:["width"],
      textLength:18
    }],
    rows:[],
    images:[]
  });
  blocks.push({
    id:"invoice-date-overflow",
    type:"field",
    fieldKey:"invoice_date",
    label:"Invoice date",
    visible:true,
    contentWidth:120,
    clientWidth:120,
    contentHeight:42,
    clientHeight:24,
    textMetrics:{measured:true,overflowAxes:["height"],overflowEdges:["bottom"]},
    clippedTextElements:[],
    rows:[],
    images:[]
  });

  const result=audit([page(1,[],{blocks})]);
  criticalKeys.forEach((fieldKey,index)=>{
    const issue=warning(result,"truncated-text-1-critical-"+index+"-0");
    assert.ok(issue,"clipping "+fieldKey+" must be identified");
    assert.equal(issue.severity,"error",fieldKey+" is essential invoice identity or transaction information");
  });
  assert.equal(warning(result,"truncated-text-1-optional-phone-0")?.severity,"warning",
    "optional contact details remain review warnings rather than unnecessary print blockers");
  assert.equal(warning(result,"rendered-text-overflow-1-invoice-date-overflow")?.severity,"error",
    "block-level invoice-date overflow must use the same critical-field classification");
  assert.equal(result.hasErrors,true);
});


test("hidden item rows reserve page capacity without counting as printed invoice items",()=>{
  const result=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:1,
      width:794,height:1123,
      expectedPageCount:1,
      expectedInvoiceItemCount:1,
      itemCount:1,
      firstItemNumber:1,lastItemNumber:1,
      itemCapacityMm:50,
      estimatedItemRowHeightMm:null,
      blocks:[{
        id:"items",type:"items_table",visible:true,label:"Invoice items",
        bounds:{left:20,top:70,right:420,bottom:400},
        rows:[
          {
            itemNumber:1,label:"Printed item",visible:true,
            geometryAvailable:true,layoutGeometryAvailable:true,
            height:40,top:90,bottom:130,left:20,right:420,
            renderedFragmentCount:1,cells:[]
          },
          {
            itemNumber:2,label:"Invisible reserved row",visible:false,
            geometryAvailable:false,layoutGeometryAvailable:true,
            height:260,top:130,bottom:390,left:20,right:420,
            renderedFragmentCount:0,cells:[]
          }
        ]
      }]
    }]
  },{pageSize:"A4",orientation:"portrait"});

  assert.equal(warning(result,"invoice-item-count-mismatch"),undefined,
    "only the visible row counts toward the invoice's printed item total");
  assert.equal(warning(result,"page-item-count-mismatch-1"),undefined,
    "the page allocation also counts only printed item rows");
  assert.equal(warning(result,"invoice-item-sequence-mismatch"),undefined,
    "an invisible reserved row must not create a missing or duplicate printed item number");
  const capacity=warning(result,"item-page-capacity-overflow-1-items");
  assert.ok(capacity,
    "the invisible row still occupies layout space and must be included in page capacity");
  assert.equal(capacity.renderedHeightMm,79.38);
  assert.equal(capacity.itemCapacityMm,50);
  assert.equal(capacity.overflowMm,29.38);
  assert.equal(result.pageLayouts[0].renderedItemHeightMm,79.38,
    "page-layout measurements describe reserved physical space, not only visible content rows");
});

test("hidden item rows do not count toward invoice sequence, per-page allocation or printed row geometry",()=>{
  const rows=[
    {itemNumber:1,height:20,geometryAvailable:true,visible:true,renderedFragmentCount:1,left:0,top:10,right:200,bottom:30,cells:[]},
    {itemNumber:2,height:20,geometryAvailable:false,visible:false,renderedFragmentCount:0,left:0,top:30,right:200,bottom:50,cells:[]},
    {itemNumber:3,height:20,geometryAvailable:true,visible:true,renderedFragmentCount:1,left:0,top:50,right:200,bottom:70,cells:[]}
  ];
  const result=audit([page(1,[1,2,3],{
    expectedInvoiceItemCount:3,
    itemCount:3,
    firstItemNumber:1,
    lastItemNumber:3,
    width:794,
    height:1123,
    blocks:[{
      id:"visible-items",type:"items_table",visible:true,
      bounds:{left:0,top:0,right:200,bottom:80},
      rows
    }]
  })]);
  const total=warning(result,"invoice-item-count-mismatch");
  assert.equal(total?.expectedInvoiceItemCount,3);
  assert.equal(total?.renderedInvoiceItemCount,2,
    "only two visible rows are actually printed");
  const sequence=warning(result,"invoice-item-sequence-mismatch");
  assert.deepEqual(sequence?.missingItemNumbers,[2]);
  const perPage=warning(result,"page-item-count-mismatch-1");
  assert.equal(perPage?.expectedItemCount,3);
  assert.equal(perPage?.measuredItemCount,2);
});

test("invoice item rows warn at all four printer-safe edges and respect larger configured margins",()=>{
  const rows=[
    {itemNumber:1,visible:true,geometryAvailable:true,left:40,top:40,right:700,bottom:100,height:60,renderedFragmentCount:1,cells:[]},
    {itemNumber:2,visible:true,geometryAvailable:true,left:15,top:100,right:200,bottom:140,height:40,renderedFragmentCount:1,cells:[]},
    {itemNumber:3,visible:true,geometryAvailable:true,left:40,top:10,right:200,bottom:50,height:40,renderedFragmentCount:1,cells:[]},
    {itemNumber:4,visible:true,geometryAvailable:true,left:500,top:100,right:770,bottom:140,height:40,renderedFragmentCount:1,cells:[]},
    {itemNumber:5,visible:true,geometryAvailable:true,left:40,top:1000,right:200,bottom:1090,height:90,renderedFragmentCount:1,cells:[]},
    {itemNumber:6,visible:true,geometryAvailable:true,left:18,top:150,right:200,bottom:190,height:40,renderedFragmentCount:1,cells:[]},
    {itemNumber:7,visible:true,geometryAvailable:true,left:23.5,top:200,right:200,bottom:240,height:40,renderedFragmentCount:1,cells:[]},
    {itemNumber:8,visible:true,geometryAvailable:true,left:-3,top:250,right:200,bottom:290,height:40,renderedFragmentCount:1,cells:[]}
  ];
  const result=analyzeRenderedInvoiceMetrics({
    pages:[{
      pageNumber:1,
      width:794,
      height:1123,
      pageNumberLabel:{
        source:"badge",visible:true,
        bounds:{left:15,top:20,right:100,bottom:50}
      },
      itemCount:8,
      blocks:[{
        id:"items",
        type:"items_table",
        visible:true,
        label:"Invoice items",
        bounds:{left:15,top:10,right:770,bottom:1090},
        rows
      },{
        id:"company-phone",type:"field",fieldKey:"company_phone",label:"Business phone",visible:true,
        bounds:{left:15,top:100,right:200,bottom:140},rows:[],images:[]
      }]
    }]
  },{
    pageSize:"A4",
    orientation:"portrait",
    printMargins:{top:8,right:10,bottom:12,left:6}
  });

  const expectedEdges=new Map([
    [2,["left"]],
    [3,["top"]],
    [4,["right"]],
    [5,["bottom"]],
    [6,["left"]]
  ]);
  expectedEdges.forEach((edges,itemNumber)=>{
    const issue=warning(result,"item-row-printer-safe-margin-1-items-"+itemNumber);
    assert.ok(issue,"item "+itemNumber+" must warn when entering its printer-safe edge area");
    assert.equal(issue.severity,"warning");
    assert.deepEqual(issue.edges,edges);
  });
  assert.equal(warning(result,"item-row-printer-safe-margin-1-items-1"),undefined,
    "a row comfortably inside every edge margin must not produce a warning");
  assert.equal(warning(result,"item-row-printer-safe-margin-1-items-7"),undefined,
    "a row just inside the configured six-millimetre left margin must pass");
  const configured=warning(result,"item-row-printer-safe-margin-1-items-6");
  assert.deepEqual(configured.safeMarginsMm,{top:8,right:10,bottom:12,left:6},
    "the audit must apply the user's larger custom margins instead of only a four-millimetre minimum");
  assert.match(configured.detail,/left edge \(6\.0 mm\)/,
    "the warning must tell the user the exact configured clearance for the affected edge");
  assert.doesNotMatch(configured.detail,/at least 4 mm/,
    "a larger configured margin must not be described as only a four-millimetre minimum");
  const badgeMargin=warning(result,"page-number-badge-printer-margin-1");
  assert.deepEqual(badgeMargin.edges,["left","top"]);
  assert.match(badgeMargin.detail,/left edge \(6\.0 mm\) and top edge \(8\.0 mm\)/,
    "page-number warnings must name each configured edge clearance");

  const elementMargin=warning(result,"print-margin-overflow-1-company-phone");
  assert.deepEqual(elementMargin.edges,["left"]);
  assert.match(elementMargin.detail,/left edge \(6\.0 mm\)/,
    "ordinary invoice elements must also name the configured margin for the affected edge");

  const outside=warning(result,"item-row-page-boundary-1-items-8");
  assert.equal(outside?.severity,"error",
    "a row beyond the physical page is a blocking error, not only a safe-margin warning");
  assert.deepEqual(outside.edges,["left"]);
  assert.equal(warning(result,"item-row-printer-safe-margin-1-items-8"),undefined,
    "a row beyond the page is reported once as a page-boundary error");
  assert.equal(result.hasErrors,true);
});


test("hidden invoice elements are excluded from visible-content print audits",()=>{
  const bounds={left:24,top:24,right:180,bottom:72};
  const hiddenOverflow={
    measured:true,overflowAxes:["height","width"],textLength:36,actualLines:3
  };
  const pages=[page(1,[],{
    width:794,height:1123,
    visibilityMeasured:true,
    itemCount:1,
    pageNumberLabel:{
      source:"badge",visible:true,
      bounds:{left:30,top:30,right:110,bottom:66}
    },
    blocks:[
      {
        id:"visible-items",type:"items_table",visible:true,
        rows:[{itemNumber:1,height:20,geometryAvailable:false,renderedFragmentCount:0,
          cellOverflowAxes:[],breakInside:"avoid",pageBreakInside:"avoid",cells:[]}]
      },
      {
        id:"hidden-items",type:"items_table",visible:false,
        rows:[
          {itemNumber:1,height:20,geometryAvailable:true,renderedFragmentCount:1,cellOverflowAxes:[]},
          {itemNumber:2,height:20,geometryAvailable:true,renderedFragmentCount:1,cellOverflowAxes:[]}
        ]
      },
      {
        id:"hidden-gst",type:"field",fieldKey:"company_gstin",label:"Company GSTIN",
        visible:false,bounds:{left:-12,top:-8,right:120,bottom:46},
        contentHeight:56,clientHeight:24,contentWidth:160,clientWidth:90,
        textMetrics:hiddenOverflow,rows:[],images:[]
      },
      {
        id:"hidden-totals",type:"totals",label:"Invoice totals",
        visible:false,hasContent:true,bounds,contentHeight:90,clientHeight:28,
        contentWidth:180,clientWidth:180,textMetrics:hiddenOverflow,rows:[],images:[]
      },
      {
        id:"hidden-terms",type:"field",fieldKey:"terms",label:"Payment terms",
        visible:false,hasContent:true,bounds,contentHeight:40,clientHeight:20,
        contentWidth:180,clientWidth:180,textMetrics:{measured:true,overflowAxes:["height"]},
        fontFamily:"'Unavailable Demo Font', sans-serif",
        scriptFontRuns:[{language:"gu",fontFamily:"'Unavailable Demo Font', sans-serif",fontSizePx:10,textLength:12}],
        rows:[],images:[]
      },
      {
        id:"hidden-logo",type:"logo",label:"Business logo",visible:false,
        bounds:{left:-10,top:-10,right:80,bottom:60},rows:[],images:[]
      }
    ]
  })];
  const result=analyzeRenderedInvoiceMetrics({
    pages,
    fontSetStatus:"loading",
    fontFaces:[{family:"Unavailable Demo Font",status:"loading"}]
  },{pageSize:"A4",orientation:"portrait"});

  assert.equal(warning(result,"page-item-count-mismatch-1"),undefined,
    "hidden item-table rows must not be counted as printed rows");
  assert.equal(warning(result,"duplicate-item-number-1-hidden-items-1"),undefined,
    "hidden item rows must not create duplicate-number errors");
  assert.equal(warning(result,"item-sequence-1-hidden-items-2"),undefined,
    "hidden item rows must not disturb the cross-page item sequence");
  assert.equal(warning(result,"multiple-item-tables-1"),undefined,
    "hidden item tables must not be counted as additional visible tables");
  assert.equal(warning(result,"rendered-text-overflow-1-hidden-gst"),undefined,
    "hidden critical GST fields must not block printing for content that is not printed");
  assert.equal(warning(result,"rendered-text-overflow-1-hidden-totals"),undefined);
  assert.equal(warning(result,"rendered-text-overflow-1-hidden-terms"),undefined);
  assert.equal(warning(result,"invoice-font-load-failed-unavailable-demo-font"),undefined,
    "fonts used only by hidden elements must not create print warnings");
  assert.equal(warning(result,"invoice-fonts-still-loading"),undefined,
    "a font still loading only for hidden content must not pause printing");
  assert.equal(warning(result,"closing-block-overlap-1-hidden-totals-hidden-terms"),undefined,
    "hidden closing elements must not create overlap errors");
  assert.equal(warning(result,"page-number-badge-overlap-1-hidden-gst"),undefined,
    "a hidden field must not be considered under the visible page-number badge");
  assert.equal(warning(result,"page-boundary-1-hidden-gst"),undefined);
  assert.equal(warning(result,"print-margin-overflow-1-hidden-gst"),undefined);
  assert.equal(warning(result,"missing-invoice-logo-1-hidden-logo"),undefined);
});

test("table font audit ignores fonts used only by hidden header and body cells",()=>{
  const result=analyzeRenderedInvoiceMetrics({
    pages:[page(1,[1],{
      blocks:[{
        id:"items",type:"items_table",label:"Items",
        fontFamily:"Arial, sans-serif",
        headerCells:[
          {columnIndex:0,label:"Visible heading",fontFamily:"'Visible Header Font', sans-serif",fontUsageVisible:true},
          {columnIndex:1,label:"Hidden heading",fontFamily:"'Hidden Header Font', sans-serif",fontUsageVisible:false}
        ],
        rows:[{
          itemNumber:1,height:20,geometryAvailable:true,renderedFragmentCount:1,
          cellOverflowAxes:[],breakInside:"avoid",pageBreakInside:"avoid",
          cells:[
            {columnIndex:0,fontFamily:"'Visible Body Font', sans-serif",fontUsageVisible:true,hasContent:true},
            {columnIndex:1,fontFamily:"'Hidden Cell Font', sans-serif",fontUsageVisible:false,hasContent:true}
          ]
        }]
      }]
    })],
    fontFaces:[
      {family:"Hidden Header Font",status:"error"},
      {family:"Hidden Cell Font",status:"error"},
      {family:"Visible Header Font",status:"error"},
      {family:"Visible Body Font",status:"error"}
    ]
  },{pageSize:"A4",orientation:"portrait"});

  assert.equal(warning(result,"invoice-font-load-failed-hidden-header-font"),undefined,
    "hidden table headings must not require a font");
  assert.equal(warning(result,"invoice-font-load-failed-hidden-cell-font"),undefined,
    "hidden item cells must not require a font");
  assert.ok(warning(result,"invoice-font-load-failed-visible-header-font"),
    "visible table headings must still be audited");
  assert.ok(warning(result,"invoice-font-load-failed-visible-body-font"),
    "visible item text must still be audited");
});
