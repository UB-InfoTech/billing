const PAGE_DIMENSIONS_MM={
  A4:{width:210,height:297},
  A5:{width:148,height:210},
  Letter:{width:215.9,height:279.4}
};
const HEADER_HEIGHT_MM=9;
const MIN_ROW_HEIGHT_MM=9;
const SAFETY_GAP_MM=3;
const CLOSING_FIELD_KEYS=new Set(["subtotal","discount","taxable_value","cgst","sgst","igst","shipping_charges","other_charges","round_off","grand_total","amount_words","amount_paid","credit_note_adjustment","wallet_credit_applied","balance_due","bank_details","terms","signature"]);
const {buildInvoiceLineFinancials,getMeasuredMetres}=require("./orderLineFinancials");
const DEFAULT_ITEM_COLUMNS=[
  {key:"sr",label:"Sr",width:5,visible:true,order:0},
  {key:"description",label:"Desc.",width:17,visible:true,order:1},
  {key:"designNumber",label:"Design No.",width:13,visible:true,order:2},
  {key:"hsnCode",label:"HSN",width:9,visible:true,order:3},
  {key:"quantity",label:"Qty",width:8,visible:true,order:4},
  {key:"qtyUnit",label:"Unit",width:5,visible:true,order:5},
  {key:"cut",label:"Cut",width:7,visible:true,order:6},
  {key:"MTR",label:"MTR",width:7,visible:true,order:7},
  {key:"unitPrice",label:"Rate",width:8,visible:true,order:8},
  {key:"amount",label:"Amount",width:8,visible:true,order:9},
  {key:"discount",label:"Disc.",width:7,visible:true,order:10},
  {key:"taxable",label:"Taxable",width:12,visible:true,order:11}
];

function clamp(value,min,max,fallback){
  const number=Number(value);
  return Number.isFinite(number)?Math.min(max,Math.max(min,number)):fallback;
}

function getInvoicePageMetrics(template={}){
  const base=PAGE_DIMENSIONS_MM[template.pageSize]||PAGE_DIMENSIONS_MM.A4;
  const landscape=template.orientation==="landscape";
  const pageWidth=landscape?base.height:base.width;
  const pageHeight=landscape?base.width:base.height;
  const margins=template.printMargins||{};
  const top=clamp(margins.top,0,25,0);
  const right=clamp(margins.right,0,25,0);
  const bottom=clamp(margins.bottom,0,25,0);
  const left=clamp(margins.left,0,25,0);
  return {
    pageWidth,
    pageHeight,
    contentWidth:Math.max(1,pageWidth-left-right),
    contentHeight:Math.max(1,pageHeight-top-bottom)
  };
}

function getInvoiceTableMetrics(template={}){
  const blocks=Array.isArray(template.blocks)?template.blocks:[];
  const table=blocks.find(block=>block&&block.type==="items_table"&&block.visible!==false);
  if(!table)return null;
  const page=getInvoicePageMetrics(template);
  return {
    table,
    tableWidthMm:page.contentWidth*clamp(table.w,2,100,2)/100,
    tableHeightMm:page.contentHeight*clamp(table.h,2,100,2)/100,
    printableWidthMm:page.contentWidth,
    printableHeightMm:page.contentHeight
  };
}

function normalizeOverwideColumnWidths(columns){
  const widths=columns.map(column=>clamp(column.width,3,100,8));
  const safeColumns=columns.map((column,index)=>({...column,width:widths[index]}));
  const total=widths.reduce((sum,width)=>sum+width,0);
  if(total<=100.01)return safeColumns;

  let allocated=0;
  return safeColumns.map((column,index)=>{
    const width=index===safeColumns.length-1
      ?Number((100-allocated).toFixed(4))
      :Number((widths[index]/total*100).toFixed(4));
    allocated+=width;
    return {...column,width};
  });
}

function getColumns(table,options={}){
  const configured=Array.isArray(options.itemColumns)&&options.itemColumns.length
    ?options.itemColumns
    :DEFAULT_ITEM_COLUMNS;
  const blockColumns=Array.isArray(table?.columns)&&table.columns.length
    ?table.columns.filter(column=>column.visible!==false)
    :[];
  const source=blockColumns.length?blockColumns:configured.filter(column=>column.visible!==false);
  const ordered=source.slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0));
  return normalizeOverwideColumnWidths(ordered);
}

const roundInvoiceCurrency=value=>
  Math.round((Number(value||0)+Number.EPSILON)*100)/100;

function getInvoiceItemCellValue(item,column,discountRate=0,itemNumber=0,lineFinancials=null){
  const unit=item?.qtyUnit||"PCS";
  const enteredQty=unit==="MTR"?getMeasuredMetres(item):Number(item?.quantity||0);
  const shortQty=Math.max(0,Number(item?.shortPcs||0));
  const billableQty=Math.max(0,enteredQty-shortQty);
  const calculated=buildInvoiceLineFinancials([item],discountRate).lines[0]||{};
  const amount=Number.isFinite(Number(lineFinancials?.amount))
    ?Number(lineFinancials.amount)
    :Number.isFinite(Number(lineFinancials?.amountCents))
      ?Number(lineFinancials.amountCents)/100
      :Number(calculated.amount??roundInvoiceCurrency(billableQty*Number(item?.unitPrice||0)));
  const taxable=Number.isFinite(Number(lineFinancials?.taxableAmount))
    ?Number(lineFinancials.taxableAmount)
    :Number(calculated.taxableAmount??roundInvoiceCurrency(amount*(1-Number(discountRate||0)/100)));
  switch(column?.key){
    case "sr":return itemNumber;
    case "description":return item?.orderName||"";
    case "designNumber":return item?.designNumber||"";
    case "hsnCode":return item?.hsnCode||"";
    case "quantity":return unit==="MTR"?(item?.quantity||0):billableQty;
    case "qtyUnit":return unit;
    case "cut":return item?.cut||0;
    case "MTR":return unit==="MTR"?billableQty:getMeasuredMetres(item);
    case "shortPcs":return shortQty;
    case "unitPrice":return roundInvoiceCurrency(item?.unitPrice||0).toFixed(2);
    case "amount":return amount.toFixed(2);
    case "discount":return Number(discountRate||0).toFixed(2)+"%";
    case "taxable":return taxable.toFixed(2);
    default:return item?.[column?.key]??"";
  }
}

const FULL_WIDTH_SCRIPT=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Devanagari}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const MEDIUM_WIDTH_SCRIPT=/[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Cyrillic}\p{Script=Greek}]/u;
function characterWidthUnits(character){
  if(/\p{Mark}/u.test(character)||character==="\u200d"||character==="\ufe0e"||character==="\ufe0f"||/\p{Emoji_Modifier}/u.test(character))return 0;
  if(/\p{Extended_Pictographic}/u.test(character))return 1;
  if(/\p{Regional_Indicator}/u.test(character))return 0.5;
  if(/\s/u.test(character))return 0.3;
  if(/[ilI.,'’!|:;]/u.test(character))return 0.28;
  if(/[MW@%₹#&]/u.test(character))return 0.82;
  if(FULL_WIDTH_SCRIPT.test(character))return 0.95;
  if(MEDIUM_WIDTH_SCRIPT.test(character))return 0.78;
  return 0.52;
}

const invoiceGraphemeSegmenter=typeof Intl!=="undefined"&&typeof Intl.Segmenter==="function"
  ?new Intl.Segmenter(undefined,{granularity:"grapheme"})
  :null;
const INDIC_VIRAMA=/[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d4d\u0dca\u1039\u17d2]/u;

function graphemeWidthUnits(grapheme){
  const characters=Array.from(grapheme);
  if(characters.length<=1)return characterWidthUnits(grapheme);
  if(grapheme.includes("\u200d")&&/\p{Extended_Pictographic}/u.test(grapheme))return 1;
  if(grapheme.includes("\u20e3"))return 1;
  const indicLetters=characters.filter(character=>
    /\p{Letter}/u.test(character)&&FULL_WIDTH_SCRIPT.test(character)
  ).length;
  if(INDIC_VIRAMA.test(grapheme)&&indicLetters>=2)return 1.05;
  return characters.reduce((sum,character)=>sum+characterWidthUnits(character),0);
}

const FONT_WIDTH_FACTORS={
  Arial:1,
  Helvetica:1,
  Georgia:1.08,
  "Times New Roman":1,
  Verdana:1.1,
  Tahoma:1.04
};

function transformInvoiceText(value,textTransform){
  const text=String(value??"");
  if(textTransform==="uppercase")return text.toUpperCase();
  if(textTransform==="lowercase")return text.toLowerCase();
  if(textTransform==="capitalize"){
    return text.replace(/(^|[\s\p{P}])(\p{L})/gu,(_,prefix,letter)=>prefix+letter.toUpperCase());
  }
  return text;
}

function getTypographyWidthScale(typography={}){
  const family=String(typography.fontFamily||"Arial");
  const fontScale=FONT_WIDTH_FACTORS[family]||1.06;
  const weightScale=typography.bold===true?1.035:1;
  const italicScale=typography.italic===true?1.01:1;
  return fontScale*weightScale*italicScale;
}

function getLetterSpacingUnits(typography={}){
  const fontSize=clamp(typography.fontSize,6,48,8);
  const letterSpacing=Number(typography.letterSpacing);
  return Number.isFinite(letterSpacing)?letterSpacing/fontSize:0;
}

function getGraphemeSegments(word){
  return invoiceGraphemeSegmenter
    ?Array.from(invoiceGraphemeSegmenter.segment(word),segment=>segment.segment)
    :Array.from(word);
}

function estimateWrappedWordLayout(word,availableUnits,typography={}){
  const segments=getGraphemeSegments(word);
  const maxUnits=Math.max(1,Number(availableUnits)||1);
  const fontScale=getTypographyWidthScale(typography);
  const trackingUnits=getLetterSpacingUnits(typography);
  let lineCount=1;
  let usedOnLine=0;
  let totalWidth=0;

  // overflow-wrap:anywhere breaks long words at grapheme boundaries. Packing
  // each glyph greedily matches browser line breaking more closely than
  // dividing the aggregate word width, which can underestimate wasted space.
  segments.forEach((segment,index)=>{
    const glyphWidth=graphemeWidthUnits(segment)*fontScale+
      (index>0?trackingUnits:0);
    totalWidth+=glyphWidth;
    if(usedOnLine>0&&usedOnLine+glyphWidth>maxUnits){
      lineCount+=1;
      usedOnLine=0;
    }
    usedOnLine+=glyphWidth;
  });

  return {
    lineCount,
    finalLineUnits:usedOnLine,
    totalWidth:Math.max(0.05,totalWidth)
  };
}

const BREAKABLE_INVOICE_WHITESPACE=/[\t \f\v\u1680\u2000-\u2006\u2008-\u200a\u205f\u3000]/u;
const BREAKABLE_INVOICE_WHITESPACE_TOKENS=/[\t \f\v\u1680\u2000-\u2006\u2008-\u200a\u205f\u3000]+|[^\t \f\v\u1680\u2000-\u2006\u2008-\u200a\u205f\u3000]+/gu;

function getWhitespaceCharacterWidthUnits(character,usedUnits,typography={}){
  const fontScale=getTypographyWidthScale(typography);
  const trackingUnits=getLetterSpacingUnits(typography);
  const spaceWidth=characterWidthUnits(" ")*fontScale;
  if(character==="\t"){
    // tab-size:8 advances to the next stop from the current inline position;
    // it does not add eight spaces regardless of where the tab appears.
    const tabStop=Math.max(0.05,spaceWidth*8);
    const offset=((Number(usedUnits)||0)%tabStop+tabStop)%tabStop;
    const advance=offset>0.000001?tabStop-offset:tabStop;
    return advance+trackingUnits;
  }
  return characterWidthUnits(character)*fontScale+trackingUnits;
}

function estimateWhitespaceRunLayout(value,availableUnits,typography={},startingUnits=0){
  const characters=Array.from(String(value??""));
  if(!characters.length)return {lineCount:0,used:Math.max(0,Number(startingUnits)||0),trailingWidth:0};
  const maxUnits=Math.max(1,Number(availableUnits)||1);
  let lineCount=0;
  let used=Math.max(0,Number(startingUnits)||0);

  // A consecutive tab run is one preserved whitespace sequence in the
  // browser. Its tab stops advance from the current inline position, but the
  // entire run hangs at the line boundary as one unit before the next word.
  if(characters.every(character=>character==="\t")){
    let position=used;
    characters.forEach(character=>{
      position+=getWhitespaceCharacterWidthUnits(character,position,typography);
    });
    return {lineCount:0,used,trailingWidth:Math.max(0,position-used)};
  }

  // For mixed whitespace runs, each preserved character can participate in
  // line wrapping. Resolve tab stops from the current position and restart
  // them after a wrap. Keep the final character pending so it can hang when
  // the following word does not fit.
  for(let index=0;index<characters.length-1;index+=1){
    const character=characters[index];
    let width=getWhitespaceCharacterWidthUnits(character,used,typography);
    if(used>0&&used+width>maxUnits){
      lineCount+=1;
      used=0;
      width=getWhitespaceCharacterWidthUnits(character,used,typography);
    }
    used+=width;
  }

  const trailingWidth=getWhitespaceCharacterWidthUnits(characters[characters.length-1],used,typography);
  return {lineCount,used,trailingWidth};
}
function estimateWrappedLineCount(value,availableUnits,typography={}){
  const maxUnits=Math.max(1,Number(availableUnits)||1);
  const renderedText=transformInvoiceText(value,typography.textTransform);
  let lineCount=0;
  renderedText.split(/\r\n?|\n/u).forEach(paragraph=>{
    const tokens=paragraph.match(BREAKABLE_INVOICE_WHITESPACE_TOKENS)||[];
    if(!tokens.length){lineCount+=1;return;}
    const separatedTabRunCount=tokens.filter(token=>token.includes("\t")).length;
    let used=0;
    let pendingWhitespace=null;
    tokens.forEach(token=>{
      if(BREAKABLE_INVOICE_WHITESPACE.test(token[0])){
        pendingWhitespace=estimateWhitespaceRunLayout(token,maxUnits,typography,used);
        return;
      }

      const wordLayout=estimateWrappedWordLayout(token,maxUnits,typography);
      const wordUnits=wordLayout.totalWidth;
      if(pendingWhitespace){
        lineCount+=pendingWhitespace.lineCount;
        used=pendingWhitespace.used;
        const combined=used+pendingWhitespace.trailingWidth+wordUnits;
        if(used>0&&combined>maxUnits){
          lineCount+=1;
          used=0;
        }else{
          used+=pendingWhitespace.trailingWidth;
        }
      }

      if(used>0&&used+wordUnits>maxUnits){
        lineCount+=1;
        used=0;
      }
      if(wordUnits>maxUnits){
        lineCount+=Math.max(0,wordLayout.lineCount-1);
        used=wordLayout.finalLineUnits;
      }else{
        used+=wordUnits;
      }
      pendingWhitespace=null;
    });
    lineCount+=1;
    // Chromium and Edge can wrap the same sequence of separated tab stops on
    // different line boundaries in narrow cells. Reserve one additional line
    // only when multiple distinct tab runs are separated by visible words.
    if(separatedTabRunCount>1)lineCount+=1;
  });
  return Math.max(1,lineCount);
}

function estimateInvoiceTableHeaderHeightMm(columns,metrics,table){
  if(!Array.isArray(columns)||!columns.length||!metrics)return HEADER_HEIGHT_MM;
  // invoiceTable.ejs inherits the selected item-table font size and keeps each
  // table row at a minimum height of 9 mm, including the header row.
  const fontSize=clamp(table.fontSize,6,48,8);
  const paddingPx=clamp(table.tableCellPadding,1,10,4);
  const horizontalPaddingMm=paddingPx*25.4/96;
  // The renderer sets header vertical padding to 2 mm on both sides. The
  // editable cell-padding setting changes horizontal padding only.
  const verticalPaddingMm=4;
  const borderMm=Math.max(0.5,clamp(table.tableBorderWidth,0,3,1)*25.4/96);
  const lineHeightMm=fontSize*1.2*25.4/96;
  const headerTypography={...table,fontSize,bold:true,letterSpacing:0.05};
  let maximumLines=1;
  columns.forEach(column=>{
    const cellWidthMm=metrics.tableWidthMm*clamp(column.width,3,100,8)/100;
    const usableWidthMm=Math.max(2,cellWidthMm-horizontalPaddingMm*2-borderMm);
    const availableUnits=(usableWidthMm*96/25.4)/fontSize;
    const lines=estimateWrappedLineCount(column.label||column.key||"Item detail",availableUnits,headerTypography);
    maximumLines=Math.max(maximumLines,lines);
  });
  const estimatedHeight=maximumLines*lineHeightMm+verticalPaddingMm+borderMm;
  return Math.max(HEADER_HEIGHT_MM,Math.ceil(estimatedHeight*4)/4);
}

function estimateInvoiceItemRow(item,columns,metrics,table,options={},itemNumber=0,maxRowHeightMmOverride=null){
  const defaultFontSize=clamp(table.fontSize,6,48,8);
  const defaultPaddingPx=clamp(table.tableCellPadding,1,10,4);
  const borderMm=Math.max(0.5,clamp(table.tableBorderWidth,0,3,1)*25.4/96);
  const hasHeightOverride=maxRowHeightMmOverride!==null&&maxRowHeightMmOverride!==undefined&&Number.isFinite(Number(maxRowHeightMmOverride));
  const headerHeightMm=Number.isFinite(Number(options.headerHeightMm))
    ?Math.max(0,Number(options.headerHeightMm))
    :HEADER_HEIGHT_MM;
  const maxRowHeightMm=hasHeightOverride
    ?Math.max(0,Number(maxRowHeightMmOverride))
    :Number.isFinite(Number(metrics.tableHeightMm))
      ?Math.max(0,Number(metrics.tableHeightMm)-headerHeightMm-SAFETY_GAP_MM)
      :Infinity;

  const measure=(fontSize,cellPaddingPx)=>{
    const paddingMm=cellPaddingPx*25.4/96;
    const lineHeightMm=fontSize*clamp(table.lineHeight,1,2.5,1.25)*25.4/96;
    let maxLines=1;
    const columnEstimates=columns.map(column=>{
      const widthPercent=clamp(column.width,3,100,8);
      const cellWidthMm=metrics.tableWidthMm*widthPercent/100;
      const usableWidthMm=Math.max(2,cellWidthMm-paddingMm*2-borderMm);
      const availableUnits=(usableWidthMm*96/25.4)/fontSize;
      const value=getInvoiceItemCellValue(item,column,options.discountRate,itemNumber,options.invoiceLineFinancials?.[itemNumber-1]);
      const estimatedLines=estimateWrappedLineCount(value,availableUnits,{...table,fontSize});
      maxLines=Math.max(maxLines,estimatedLines);
      return {
        key:String(column.key||""),
        label:String(column.label||column.key||"Item detail"),
        estimatedLines,
        availableWidthMm:Number(cellWidthMm.toFixed(2))
      };
    });
    const contentHeightMm=maxLines*lineHeightMm+paddingMm*2+borderMm;
    const rowHeightMm=Math.max(MIN_ROW_HEIGHT_MM,Math.ceil(contentHeightMm*4)/4);
    return {rowHeightMm,lineCount:maxLines,columnEstimates};
  };

  let result=measure(defaultFontSize,defaultPaddingPx);
  let fontSize=defaultFontSize;
  let cellPaddingPx=defaultPaddingPx;
  const autoFitText=options.autoFitText===undefined?table.autoFitText!==false:options.autoFitText===true;
  if(autoFitText&&result.rowHeightMm>maxRowHeightMm+0.01){
    const fontCandidates=[];
    for(let candidate=defaultFontSize;candidate>6;candidate=Math.max(6,candidate-1)){
      fontCandidates.push(Number(candidate.toFixed(2)));
      if(candidate<=6)break;
    }
    if(!fontCandidates.includes(6))fontCandidates.push(6);
    const paddingCandidates=[];
    for(let candidate=defaultPaddingPx;candidate>1;candidate=Math.max(1,candidate-1)){
      paddingCandidates.push(Number(candidate.toFixed(2)));
      if(candidate<=1)break;
    }
    if(!paddingCandidates.includes(1))paddingCandidates.push(1);

    let fitted=null;
    for(const candidateFontSize of fontCandidates){
      for(const candidatePaddingPx of paddingCandidates){
        const candidate=measure(candidateFontSize,candidatePaddingPx);
        if(candidate.rowHeightMm<=maxRowHeightMm+0.01){
          fitted={...candidate,fontSize:candidateFontSize,cellPaddingPx:candidatePaddingPx};
          break;
        }
      }
      if(fitted)break;
    }
    if(fitted){
      result=fitted;
      fontSize=fitted.fontSize;
      cellPaddingPx=fitted.cellPaddingPx;
    }else{
      fontSize=6;
      cellPaddingPx=1;
      result=measure(fontSize,cellPaddingPx);
    }
  }

  return {
    ...result,
    fontSize,
    cellPaddingPx,
    autoFitted:fontSize<defaultFontSize||cellPaddingPx<defaultPaddingPx,
    exceedsTableArea:Number.isFinite(maxRowHeightMm)&&result.rowHeightMm>maxRowHeightMm+0.01
  };
}

function getInvoiceRowsPerPage(template={}){
  const metrics=getInvoiceTableMetrics(template);
  if(!metrics)return 60;
  const columns=getColumns(metrics.table,{itemColumns:template.itemColumns});
  const headerHeightMm=estimateInvoiceTableHeaderHeightMm(columns,metrics,metrics.table);
  return Math.max(1,Math.min(60,Math.floor(
    (metrics.tableHeightMm-headerHeightMm-SAFETY_GAP_MM)/MIN_ROW_HEIGHT_MM
  )));
}

function isFinalPageOnlyBlock(block,itemTable){
  if(!block||!itemTable)return false;
  if(block.type==="totals")return true;
  const tableBottom=(Number(itemTable.y)||0)+(Number(itemTable.h)||0);
  const top=Number(block.y)||0;
  // These are invoice-closing details, not repeating header fields. Keep them
  // with totals and the signature on the last page even when the user placed
  // them above the item table. Their coordinates remain user-controlled.
  const isClosingField=block.type==="field"&&CLOSING_FIELD_KEYS.has(block.fieldKey);
  return isClosingField||top>=tableBottom-0.5;
}

function getFinalPageClosingLayout(itemTable,blocks,metrics){
  if(!itemTable||!metrics)return {reservedClosingSpaceMm:0,closingBlockIds:[]};
  const tableLeft=Number(itemTable.x)||0;
  const tableRight=tableLeft+(Number(itemTable.w)||0);
  const tableTop=Number(itemTable.y)||0;
  const tableBottom=tableTop+(Number(itemTable.h)||0);
  const tableHeightMm=metrics.tableHeightMm;
  const contentHeightMm=metrics.printableHeightMm;
  const closingBlocks=(Array.isArray(blocks)?blocks:[]).filter(block=>
    block.id!==itemTable.id&&isFinalPageOnlyBlock(block,itemTable)
  );
  let reservedClosingSpaceMm=0;
  closingBlocks.forEach(block=>{
    const left=Number(block.x)||0;
    const right=left+(Number(block.w)||0);
    if(left>=tableRight-0.5||right<=tableLeft+0.5)return;
    const top=Number(block.y)||0;
    const bottom=top+(Number(block.h)||0);
    const overlapStart=Math.max(tableTop,top);
    const overlapEnd=Math.min(tableBottom,bottom);
    if(overlapEnd<=overlapStart)return;
    const startOffsetMm=(overlapStart-tableTop)*contentHeightMm/100;
    const reservedFromStart=Math.min(tableHeightMm,Math.max(0,tableHeightMm-startOffsetMm+SAFETY_GAP_MM));
    reservedClosingSpaceMm=Math.max(reservedClosingSpaceMm,reservedFromStart);
  });
  return {reservedClosingSpaceMm,closingBlockIds:closingBlocks.map(block=>block.id).filter(Boolean)};
}

function getInvoicePageRowsHeight(rows){
  return (Array.isArray(rows)?rows:[]).reduce((sum,row)=>
    sum+Math.max(0,Number(row?.rowHeightMm)||MIN_ROW_HEIGHT_MM),0
  );
}

function getExpandedItemTableLayout(itemTable,visibleBlocks,metrics,headerHeightMm=HEADER_HEIGHT_MM){
  if(!itemTable||!metrics||!(Number(metrics.printableHeightMm)>0))return null;
  const hasExplicitGeometry=["x","y","w","h"].every(key=>
    itemTable[key]!==undefined&&itemTable[key]!==null&&itemTable[key]!==""&&Number.isFinite(Number(itemTable[key]))
  );
  if(!hasExplicitGeometry||Number(itemTable.w)<=0||Number(itemTable.h)<=0)return null;
  const tableTop=clamp(itemTable.y,0,100,0);
  const currentHeight=clamp(itemTable.h,2,100,2);
  const expandedHeight=Math.max(0,100-tableTop);
  if(expandedHeight<=currentHeight+0.01)return null;

  const tableLeft=Number(itemTable.x)||0;
  const tableRight=tableLeft+(Number(itemTable.w)||0);
  const originalBottom=tableTop+currentHeight;
  const overlappingBlock=(Array.isArray(visibleBlocks)?visibleBlocks:[]).some(block=>{
    if(!block||block.id===itemTable.id||block.visible===false||isFinalPageOnlyBlock(block,itemTable))return false;
    const left=Number(block.x)||0;
    const right=left+(Number(block.w)||0);
    if(right<=tableLeft+0.5||left>=tableRight-0.5)return false;
    const top=Number(block.y)||0;
    const bottom=top+(Number(block.h)||0);
    return bottom>originalBottom+0.5&&top<100;
  });
  if(overlappingBlock)return null;

  const expandedTableHeightMm=metrics.printableHeightMm*expandedHeight/100;
  const reservedHeaderHeightMm=Number.isFinite(Number(headerHeightMm))?Math.max(0,Number(headerHeightMm)):HEADER_HEIGHT_MM;
  const expandedCapacityMm=Math.max(0,expandedTableHeightMm-reservedHeaderHeightMm-SAFETY_GAP_MM);
  return expandedCapacityMm>0
    ?{heightPercent:expandedHeight,tableHeightMm:expandedTableHeightMm,capacityMm:expandedCapacityMm}
    :null;
}

/**
 * Rebalance all adjacent item pages by printable-area utilization.
 * Rows only move forward from the end of one page to the start of the next,
 * so invoice order is preserved. The final item page uses its reduced closing
 * capacity when closing blocks share the table area. If a separate closing-only
 * page is required, all preceding item pages use normal table capacity.
 */
function balanceInvoicePageRows(pages,normalCapacityMm,finalCapacityMm,hasClosingReservation){
  if(!Array.isArray(pages)||pages.length<2)return pages;

  const hasTrailingClosingOnlyPage=Boolean(pages[pages.length-1]?.length===0);
  const itemPageCount=hasTrailingClosingOnlyPage?pages.length-1:pages.length;
  if(itemPageCount<2)return pages;

  const capacities=Array.from({length:itemPageCount},(_,index)=>{
    const isFinalItemPage=index===itemPageCount-1;
    return isFinalItemPage&&!hasTrailingClosingOnlyPage&&hasClosingReservation
      ?Math.max(0,Number(finalCapacityMm)||0)
      :Math.max(0,Number(normalCapacityMm)||0);
  });
  if(capacities.some(capacity=>capacity<=0))return pages;

  const totalRows=pages.slice(0,itemPageCount).reduce((sum,page)=>sum+page.length,0);
  const maximumMoves=Math.max(1,totalRows*itemPageCount);
  let moves=0;
  let changed=true;

  // Repeat left-to-right sweeps. Earlier pages can release rows after a later
  // boundary has been balanced, allowing three or more pages to converge.
  while(changed&&moves<maximumMoves){
    changed=false;
    for(let pageIndex=0;pageIndex<itemPageCount-1;pageIndex++){
      const previous=pages[pageIndex];
      const next=pages[pageIndex+1];
      if(!Array.isArray(previous)||!Array.isArray(next)||previous.length<=1)continue;

      const previousCapacity=capacities[pageIndex];
      const nextCapacity=capacities[pageIndex+1];
      let previousHeight=getInvoicePageRowsHeight(previous);
      let nextHeight=getInvoicePageRowsHeight(next);

      while(previous.length>1&&moves<maximumMoves){
        const candidate=previous[previous.length-1];
        const candidateHeight=Math.max(0,Number(candidate?.rowHeightMm)||MIN_ROW_HEIGHT_MM);
        if(candidate?.exceedsTableArea||candidate?.expandedTablePage||
          next.some(row=>row?.expandedTablePage))break;
        if(nextHeight+candidateHeight>nextCapacity+0.01)break;

        const beforeGap=Math.abs(previousHeight/previousCapacity-nextHeight/nextCapacity);
        const afterGap=Math.abs(
          (previousHeight-candidateHeight)/previousCapacity-
          (nextHeight+candidateHeight)/nextCapacity
        );
        if(afterGap>=beforeGap-0.000001)break;

        previous.pop();
        next.unshift(candidate);
        previousHeight-=candidateHeight;
        nextHeight+=candidateHeight;
        changed=true;
        moves+=1;
      }
    }
  }
  return pages;
}

function paginateInvoiceRows(rows,normalCapacityMm,finalCapacityMm,hasClosingReservation,fitRowToFinalCapacity,hasFinalPageOnlyBlocks=false){
  if(!rows.length)return [[]];
  const pages=[];
  let cursor=0;
  while(cursor<rows.length){
    if(rows[cursor]?.expandedTablePage){
      pages.push([rows[cursor]]);
      cursor+=1;
      if(cursor===rows.length&&hasFinalPageOnlyBlocks)pages.push([]);
      continue;
    }
    const remaining=rows.slice(cursor);
    const remainingHeight=remaining.reduce((sum,row)=>sum+row.rowHeightMm,0);
    if(remainingHeight<=finalCapacityMm+0.01){
      pages.push(remaining);cursor=rows.length;break;
    }
    let take=0,usedHeight=0;
    while(cursor+take<rows.length){
      const row=rows[cursor+take];
      if(row?.expandedTablePage)break;
      const nextHeight=usedHeight+row.rowHeightMm;
      if(nextHeight>normalCapacityMm+0.01){
        if(take===0){row.exceedsTableArea=true;take=1;}
        break;
      }
      usedHeight=nextHeight;take+=1;
    }
    if(take===0){rows[cursor].exceedsTableArea=true;take=1;}
    if(cursor+take===rows.length&&hasClosingReservation){
      let finalStart=rows.length,finalHeight=0;
      while(finalStart>cursor){
        let candidate=rows[finalStart-1];
        let candidateHeight=Number(candidate?.rowHeightMm)||MIN_ROW_HEIGHT_MM;
        const availableHeight=Math.max(0,finalCapacityMm-finalHeight);
        if(finalHeight+candidateHeight>finalCapacityMm+0.01&&typeof fitRowToFinalCapacity==="function"){
          const fitted=fitRowToFinalCapacity(candidate,availableHeight);
          if(fitted&&!fitted.exceedsTableArea&&Number(fitted.rowHeightMm)<=availableHeight+0.01){
            candidate={...fitted,finalPageAutoFitted:true};
            rows[finalStart-1]=candidate;
            candidateHeight=Number(candidate.rowHeightMm)||MIN_ROW_HEIGHT_MM;
          }
        }
        if(finalHeight+candidateHeight>finalCapacityMm+0.01)break;
        finalStart-=1;
        finalHeight+=candidateHeight;
      }
      if(finalStart===cursor){
        pages.push(rows.slice(cursor));cursor=rows.length;break;
      }
      if(finalStart>cursor&&finalStart<rows.length)take=finalStart-cursor;
      else{pages.push(rows.slice(cursor));cursor=rows.length;pages.push([]);break;}
    }
    pages.push(rows.slice(cursor,cursor+take));cursor+=take;
  }
  if(!pages.length)pages.push([]);
  return balanceInvoicePageRows(pages,normalCapacityMm,finalCapacityMm,hasClosingReservation);
}

function buildInvoiceDesignPages(template={},items=[],options={}){
  const visibleBlocks=(Array.isArray(template.blocks)?template.blocks:[]).filter(block=>block&&block.visible!==false);
  const tableMetrics=getInvoiceTableMetrics(template);
  const itemTable=tableMetrics?.table||null;
  const sourceItems=Array.isArray(items)?items:[];
  const invoiceLineFinancials=Array.isArray(options.invoiceLineFinancials)
    ?options.invoiceLineFinancials
    :buildInvoiceLineFinancials(sourceItems,options.discountRate).lines;
  const rowOptions={...options,invoiceLineFinancials};
  const columns=itemTable?getColumns(itemTable,options):[];
  const headerHeightMm=itemTable&&tableMetrics
    ?estimateInvoiceTableHeaderHeightMm(columns,tableMetrics,itemTable)
    :HEADER_HEIGHT_MM;
  const rowLayoutOptions={
    ...rowOptions,
    headerHeightMm,
    autoFitText:itemTable?.autoFitText===undefined?options.autoFitText:itemTable.autoFitText===true
  };
  const closingLayout=getFinalPageClosingLayout(itemTable,visibleBlocks,tableMetrics);
  const normalCapacityMm=tableMetrics?Math.max(0,tableMetrics.tableHeightMm-headerHeightMm-SAFETY_GAP_MM):null;
  const finalCapacityMm=tableMetrics?Math.max(0,normalCapacityMm-closingLayout.reservedClosingSpaceMm):null;
  const pageRows=[];
  if(!itemTable||!sourceItems.length){
    pageRows.push(sourceItems.map((item,index)=>({item,itemNumber:index+1,rowHeightMm:MIN_ROW_HEIGHT_MM,estimatedLines:1})));
  }else{
    const expandedTableLayout=getExpandedItemTableLayout(itemTable,visibleBlocks,tableMetrics,headerHeightMm);
    const estimatedRows=sourceItems.map((item,index)=>{
      let estimate=estimateInvoiceItemRow(item,columns,tableMetrics,itemTable,rowLayoutOptions,index+1);
      let expandedTablePage=false;
      if(estimate.exceedsTableArea&&expandedTableLayout){
        const expandedEstimate=estimateInvoiceItemRow(
          item,columns,tableMetrics,itemTable,rowLayoutOptions,index+1,expandedTableLayout.capacityMm
        );
        if(!expandedEstimate.exceedsTableArea){
          estimate=expandedEstimate;
          expandedTablePage=true;
        }
      }
      return {
        item,itemNumber:index+1,rowHeightMm:estimate.rowHeightMm,estimatedLines:estimate.lineCount,
        columnEstimates:estimate.columnEstimates,fontSize:estimate.fontSize,
        cellPaddingPx:estimate.cellPaddingPx,autoFitted:estimate.autoFitted,
        exceedsTableArea:estimate.exceedsTableArea,
        expandedTablePage,
        expandedTableHeightPercent:expandedTablePage?expandedTableLayout.heightPercent:null,
        expandedTableHeightMm:expandedTablePage?expandedTableLayout.tableHeightMm:null,
        expandedTableCapacityMm:expandedTablePage?expandedTableLayout.capacityMm:null
      };
    });
    const fitRowToFinalCapacity=rowLayoutOptions.autoFitText===false?null:(row,maxHeightMm)=>{
      const estimate=estimateInvoiceItemRow(
        row.item,columns,tableMetrics,itemTable,rowLayoutOptions,row.itemNumber,maxHeightMm
      );
      return estimate.exceedsTableArea?null:{...row,...estimate};
    };
    const hasFinalPageOnlyBlocks=visibleBlocks.some(block=>
      block.id!==itemTable.id&&isFinalPageOnlyBlock(block,itemTable)
    );
    pageRows.push(...paginateInvoiceRows(
      estimatedRows,normalCapacityMm,finalCapacityMm,
      closingLayout.reservedClosingSpaceMm>0,fitRowToFinalCapacity,hasFinalPageOnlyBlocks
    ));
  }
  if(!pageRows.length)pageRows.push([]);
  const pageCount=pageRows.length;
  return pageRows.map((rows,pageIndex)=>{
    const first=pageIndex===0,last=pageIndex===pageCount-1;
    let pageBlocks=visibleBlocks;
    if(itemTable&&pageCount>1){
      const tableTop=Number(itemTable.y)||0,tableBottom=tableTop+(Number(itemTable.h)||0);
      pageBlocks=visibleBlocks.filter(block=>{
        if(block.type==="items_table")return rows.length>0||sourceItems.length===0;
        if(isFinalPageOnlyBlock(block,itemTable))return last;
        const top=Number(block.y)||0,bottom=top+(Number(block.h)||0);
        if(bottom<=tableTop+0.5)return true;
        if(top>=tableBottom-0.5)return last;
        return first;
      });
    }
    const expandedTableRow=rows.find(row=>row.expandedTablePage===true);
    if(expandedTableRow&&itemTable){
      pageBlocks=pageBlocks.map(block=>block.id===itemTable.id
        ?{...block,h:expandedTableRow.expandedTableHeightPercent}
        :block
      );
    }
    // Use the same visible column widths for row measurement and HTML rendering.
    // Over-wide user/default columns are scaled proportionally to avoid spilling
    // beyond the table; narrower layouts remain untouched by design.
    if(itemTable&&columns.length){
      pageBlocks=pageBlocks.map(block=>block.id===itemTable.id?{...block,columns}:block);
    }
    const closingOnly=Boolean(itemTable&&sourceItems.length&&last&&!rows.length&&closingLayout.closingBlockIds.length);
    const firstItemNumber=rows.length?Number(rows[0].itemNumber)||null:null;
    const lastItemNumber=rows.length?Number(rows[rows.length-1].itemNumber)||null:null;
    const effectiveTableHeightMm=expandedTableRow
      ?Number(expandedTableRow.expandedTableHeightMm)
      :tableMetrics?.tableHeightMm||null;
    const effectiveItemCapacityMm=expandedTableRow
      ?Number(expandedTableRow.expandedTableCapacityMm)
      :last?finalCapacityMm:normalCapacityMm;
    return {
      pageNumber:pageIndex+1,totalPages:pageCount,rows,
      firstItemNumber,lastItemNumber,
      isContinuation:pageIndex>0&&rows.length>0,
      isFinalPage:last,
      expandedTableForItem:Boolean(expandedTableRow),
      expandedTableItemNumber:expandedTableRow?Number(expandedTableRow.itemNumber)||null:null,
      rowHeightTotalMm:rows.reduce((sum,row)=>sum+row.rowHeightMm,0),
      tableHeightMm:effectiveTableHeightMm,
      itemCapacityMm:effectiveItemCapacityMm,
      estimatedHeaderHeightMm:itemTable?headerHeightMm:null,
      reservedClosingSpaceMm:last?closingLayout.reservedClosingSpaceMm:0,
      closingBlockIds:last?closingLayout.closingBlockIds:[],
      closingOnly,blocks:pageBlocks
    };
  });
}

module.exports={
  buildInvoiceDesignPages,
  getInvoiceRowsPerPage,
  estimateInvoiceItemRow,
  getInvoiceItemCellValue,
  getInvoiceTableMetrics
};
