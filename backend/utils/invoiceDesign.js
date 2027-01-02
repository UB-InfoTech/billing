const PAGE_SIZES=new Set(["A4","A5","Letter"]);
const BLOCK_TYPES=new Set(["field","text","items_table","blank_table","totals","logo","divider","shape","image"]);
const TEMPLATE_KEYS=new Set(["clean","modern","classic","classic-gst","elegant","compact","retail","premium","minimal","textile-wholesale","garment-workshop","retail-counter","fashion-retail","jewellery-premium","electronics-distribution","pharma-distribution","building-materials","professional-services","transport-logistics","food-catering","gst-wholesale","modern-business","executive-minimal","blank","imported","html-import"]);
const FONT_FAMILIES=new Set(["Arial","Helvetica","Georgia","Times New Roman","Verdana","Tahoma","Noto Sans","Noto Sans Bengali","Noto Sans Gurmukhi","Noto Sans Gujarati","Noto Sans Oriya","Noto Sans Tamil","Noto Sans Telugu","Noto Sans Kannada","Noto Sans Malayalam","Noto Sans Sinhala","Noto Sans Devanagari","Nirmala UI","Shruti","Raavi","Latha","Gautami","Tunga","Kartika","Iskoola Pota","Kalinga"]);
const FIELD_KEYS=new Set([
  "company_name","company_address","company_gstin","company_phone","company_email",
  "customer_name","customer_address","customer_phone","customer_gstin","customer_state",
  "invoice_title","invoice_no","invoice_date","due_date","lr_no","challan_no","payment_terms","eway_bill",
  "subtotal","discount","taxable_value","cgst","sgst","igst","shipping_charges","other_charges","round_off","grand_total",
  "amount_paid","credit_note_adjustment","wallet_credit_applied","balance_due","amount_words","bank_details","terms","signature"
]);
const TABLE_COLUMN_LABELS={
  sr:"#",description:"Description",designNumber:"Design No.",hsnCode:"HSN",quantity:"Qty",
  qtyUnit:"Unit",cut:"Cut",MTR:"MTR",shortPcs:"Short Pcs",unitPrice:"Rate",
  amount:"Amount",discount:"Disc. %",taxable:"Taxable"
};
const TABLE_COLUMN_KEYS=new Set(Object.keys(TABLE_COLUMN_LABELS));
const DEFAULT_BLOCKS=[
  {id:"company-name",type:"field",fieldKey:"company_name",label:"Business name",x:6,y:4,w:58,h:6,fontSize:17,bold:true,align:"left",color:"#172335"},
  {id:"company-address",type:"field",fieldKey:"company_address",label:"Business address",x:6,y:11,w:58,h:7,fontSize:8,bold:false,align:"left",color:"#46566b"},
  {id:"company-gstin",type:"field",fieldKey:"company_gstin",label:"Business GSTIN",x:6,y:19,w:55,h:3,fontSize:8,bold:true,align:"left",color:"#46566b"},
  {id:"logo",type:"logo",fieldKey:"logo",label:"Business logo",x:80,y:4,w:14,h:11,fontSize:10,bold:false,align:"center",color:"#172335"},
  {id:"invoice-title",type:"field",fieldKey:"invoice_title",label:"Invoice title",x:65,y:18,w:29,h:5,fontSize:13,bold:true,align:"right",color:"#172335"},
  {id:"invoice-number",type:"field",fieldKey:"invoice_no",label:"Invoice number",x:65,y:23,w:29,h:3,fontSize:8,bold:true,align:"right",color:"#46566b"},
  {id:"customer-name",type:"field",fieldKey:"customer_name",label:"Customer name",x:6,y:26,w:43,h:5,fontSize:10,bold:true,align:"left",color:"#172335"},
  {id:"customer-address",type:"field",fieldKey:"customer_address",label:"Customer address",x:6,y:32,w:43,h:8,fontSize:8,bold:false,align:"left",color:"#46566b"},
  {id:"invoice-date",type:"field",fieldKey:"invoice_date",label:"Invoice date",x:58,y:27,w:36,h:4,fontSize:9,bold:false,align:"right",color:"#46566b"},
  {id:"due-date",type:"field",fieldKey:"due_date",label:"Due date",x:58,y:32,w:36,h:4,fontSize:9,bold:false,align:"right",color:"#46566b"},
  {id:"items",type:"items_table",fieldKey:"items",label:"Invoice items",x:6,y:43,w:88,h:33,fontSize:8,bold:false,align:"left",color:"#172335",autoFitText:false},
  {id:"totals",type:"totals",fieldKey:"totals",label:"Invoice totals",x:61,y:78,w:33,h:15,fontSize:9,bold:false,align:"right",color:"#172335"},
  {id:"terms",type:"field",fieldKey:"terms",label:"Terms and conditions",x:6,y:80,w:48,h:11,fontSize:8,bold:false,align:"left",color:"#46566b"},
  {id:"signature",type:"field",fieldKey:"signature",label:"Authorised signatory",x:64,y:94,w:30,h:4,fontSize:8,bold:true,align:"right",color:"#172335"}
];
const cleanString=(value,max,fallback="")=>String(value??fallback).trim().slice(0,max);
const clamp=(value,min,max,fallback)=>Number.isFinite(Number(value))?Math.min(max,Math.max(min,Number(value))):fallback;
const safeId=value=>/^[a-z0-9_-]{1,48}$/i.test(String(value||""))?String(value):"";
const safeColor=value=>/^#[0-9a-f]{6}$/i.test(String(value||""))?String(value):"#172335";
const safeBackground=value=>String(value||"")==="transparent"?"transparent":/^#[0-9a-f]{6}$/i.test(String(value||""))?String(value):"transparent";
const safePrintMargin=value=>clamp(value,0,25,0);
const safeImage=value=>/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]{1,250000}$/i.test(String(value||""))?String(value):"";

function defaultTemplate(id="clean-default",name="Clean"){
  return {
    id,name,templateKey:"clean",pageSize:"A4",orientation:"portrait",
    background:{url:"",type:"none",locked:true,visible:true},
    blocks:DEFAULT_BLOCKS.map(block=>({...block}))
  };
}

function sanitizeTableColumns(columns){
  if(!Array.isArray(columns))return undefined;
  const safe=columns.slice(0,14).map((column,index)=>{
    const key=String(column?.key||"");
    if(!TABLE_COLUMN_KEYS.has(key))return null;
    return {
      key,
      label:cleanString(column.label,40,TABLE_COLUMN_LABELS[key])||TABLE_COLUMN_LABELS[key],
      width:clamp(column.width,3,70,8),
      order:index,
      visible:column.visible!==false
    };
  }).filter(Boolean);
  if(safe.length&&!safe.some(column=>column.visible))safe[0].visible=true;
  return safe;
}

function sanitizeBlankTableColumns(columns){
  const source=Array.isArray(columns)?columns.slice(0,20):[];
  const cleaned=source.map((column,index)=>({
    id:safeId(column?.id)||"column-"+(index+1),
    label:cleanString(column?.label,40,""),
    width:clamp(column?.width,1,100,100/Math.max(1,source.length))
  }));
  const safe=cleaned.length?cleaned:[{id:"column-1",label:"",width:100}];
  const total=safe.reduce((sum,column)=>sum+column.width,0)||safe.length;
  return safe.map(column=>({...column,width:Math.max(.1,Math.round(column.width/total*1000)/10)}));
}

function sanitizeBlankTableRows(rows,columnCount){
  const source=Array.isArray(rows)?rows.slice(0,100):[Array.from({length:columnCount},()=>"")];
  return source.map(row=>Array.from({length:columnCount},(_,index)=>
    cleanString(Array.isArray(row)?row[index]:"",240)
  ));
}

function sanitizeBlock(block,index,hasBackground=false){
  if(!block||typeof block!=="object"||!BLOCK_TYPES.has(block.type))return null;
  const id=safeId(block.id)||"block-"+(index+1);
  const fieldKey=block.type==="field"&&FIELD_KEYS.has(String(block.fieldKey||""))?String(block.fieldKey):"";
  if(block.type==="field"&&!fieldKey)return null;
  if(block.type==="image"&&!safeImage(block.imageUrl))return null;
  const x=clamp(block.x,0,97,6);
  const y=clamp(block.y,0,97,6);
  const w=clamp(block.w,3,100-x,30);
  const h=clamp(block.h,2,100-y,5);
  return {
    id,type:block.type,fieldKey,
    label:cleanString(block.label,80,block.type==="text"?"Text":fieldKey.replace(/_/g," ")),
    text:block.type==="text"?cleanString(block.text,500):"",
    imageUrl:block.type==="image"?safeImage(block.imageUrl):"",
    imageFit:block.type==="image"&&["contain","cover","fill"].includes(block.imageFit)?block.imageFit:"contain",
    ...(block.type==="items_table"&&Array.isArray(block.columns)?{columns:sanitizeTableColumns(block.columns)}:{}),
    ...(block.type==="items_table"?{autoFitText:block.autoFitText===undefined?true:block.autoFitText===true}:{}),
    ...(block.type==="blank_table"?{
      tableColumns:sanitizeBlankTableColumns(block.tableColumns),
      tableRows:sanitizeBlankTableRows(block.tableRows,sanitizeBlankTableColumns(block.tableColumns).length),
      tableShowHeader:block.tableShowHeader!==false
    }:{}),
    tableHeaderBackground:safeBackground(block.tableHeaderBackground||"#edf2f7"),
    tableHeaderColor:safeColor(block.tableHeaderColor||"#172335"),
    tableRowBackground:safeBackground(block.tableRowBackground||"#ffffff"),
    tableAlternateRowBackground:safeBackground(block.tableAlternateRowBackground||"#f7f9fc"),
    tableBorderColor:safeColor(block.tableBorderColor||"#b8c4d1"),
    tableBorderWidth:clamp(block.tableBorderWidth,0,3,1),
    tableCellPadding:clamp(block.tableCellPadding,1,10,4),
    alternateRows:block.alternateRows!==false,
    x,y,w,h,
    fontSize:clamp(block.fontSize,6,48,10),
    bold:block.bold===true,
    align:["left","center","right"].includes(block.align)?block.align:"left",
    color:safeColor(block.color),
    backgroundColor:safeBackground(block.backgroundColor),
    borderColor:safeColor(block.borderColor),
    borderWidth:clamp(block.borderWidth,0,6,0),
    borderRadius:clamp(block.borderRadius,0,24,0),
    padding:clamp(block.padding,0,16,1),
    fontFamily:FONT_FAMILIES.has(block.fontFamily)?block.fontFamily:"Arial",
    italic:block.italic===true,
    lineHeight:clamp(block.lineHeight,1,2.5,1.25),
    letterSpacing:clamp(block.letterSpacing,-1,8,0),
    textDecoration:["none","underline","line-through","overline"].includes(block.textDecoration)?block.textDecoration:"none",
    textTransform:["none","uppercase","lowercase","capitalize"].includes(block.textTransform)?block.textTransform:"none",
    verticalAlign:["top","middle","bottom"].includes(block.verticalAlign)?block.verticalAlign:"top",
    opacity:clamp(block.opacity,0.1,1,1),
    showLabel:block.type==="field"?(block.showLabel===undefined?!hasBackground:block.showLabel!==false):false,
    visible:block.visible!==false
  };
}

function sanitizeTemplate(template,index,ownerId){
  if(!template||typeof template!=="object")return null;
  const id=safeId(template.id)||"template-"+(index+1);
  const elementLimit=Math.round(clamp(template.elementLimit,80,300,80));
  const rawBackground=template.background&&typeof template.background==="object"?template.background:{};
  const url=String(rawBackground.url||"");
  const prefix=ownerId?"^/uploads/invoice-designs/"+ownerId+"-[a-f0-9]{24}\\.(?:pdf|png|jpe?g|webp)$":"^/uploads/invoice-designs/[a-f0-9]{24}-[a-f0-9]{24}\\.(?:pdf|png|jpe?g|webp)$";
  const safeBackground= new RegExp(prefix,"i").test(url)?url:"";
  const extension=safeBackground.split(".").pop().toLowerCase();
  const rawBackgroundPageCount=Number(rawBackground.pageCount);
  const backgroundPageCountKnown=Boolean(
    safeBackground&&extension==="pdf"
    &&Number.isFinite(rawBackgroundPageCount)
    &&rawBackgroundPageCount>=1
  );
  const backgroundPageCount=backgroundPageCountKnown
    ?Math.floor(clamp(rawBackgroundPageCount,1,9999,1))
    :1;
  const backgroundPageNumber=safeBackground&&extension==="pdf"
    ?Math.floor(clamp(rawBackground.pageNumber,1,backgroundPageCountKnown?backgroundPageCount:9999,1))
    :1;

  const expectedPrintPreviewBase=safeBackground&&extension==="pdf"
    ?safeBackground.replace(/\.pdf$/i,"-p"+backgroundPageNumber+"-print")
    :"";
  const rawPrintImageUrl=String(rawBackground.printImageUrl||"");
  const safePrintImageUrl=expectedPrintPreviewBase&&[
    expectedPrintPreviewBase+".webp",
    expectedPrintPreviewBase+".png"
  ].includes(rawPrintImageUrl)?rawPrintImageUrl:"";
  const rawThemeColors=template.themeColors&&typeof template.themeColors==="object"
    ?template.themeColors
    :null;
  const themeColorKeys=["accent","deep","soft","border"];
  const safeThemeColors=rawThemeColors&&themeColorKeys.every(key=>
    /^#[0-9a-f]{6}$/i.test(String(rawThemeColors[key]||""))
  )
    ?Object.fromEntries(themeColorKeys.map(key=>[key,String(rawThemeColors[key])]))
    :null;
  return {
    id,
    name:cleanString(template.name,60,"My invoice design")||"My invoice design",
    templateKey:TEMPLATE_KEYS.has(template.templateKey)?template.templateKey:"clean",
    themeColors:safeThemeColors,
    pageSize:PAGE_SIZES.has(template.pageSize)?template.pageSize:"A4",
    elementLimit,
    orientation:template.orientation==="landscape"?"landscape":"portrait",
    printMargins:{top:safePrintMargin(template.printMargins?.top),right:safePrintMargin(template.printMargins?.right),bottom:safePrintMargin(template.printMargins?.bottom),left:safePrintMargin(template.printMargins?.left)},
    background:{
      url:safeBackground,
      type:safeBackground?(extension==="pdf"?"pdf":"image"):"none",
      locked:rawBackground.locked!==false,
      visible:rawBackground.visible!==false,
      pageNumber:backgroundPageNumber,
      pageCount:backgroundPageCount,
      pageCountKnown:backgroundPageCountKnown,
      printImageUrl:safePrintImageUrl
    },
    blocks:(Array.isArray(template.blocks)?template.blocks:DEFAULT_BLOCKS).slice(0,elementLimit).map((block,blockIndex)=>sanitizeBlock(block,blockIndex,Boolean(safeBackground))).filter(Boolean)
  };
}

function createDefaultInvoiceDesign(){
  return {
    enabled:false,
    activeTemplateId:"clean-default",
    templates:[defaultTemplate()]
  };
}

function sanitizeInvoiceDesign(input,ownerId){
  const defaults=createDefaultInvoiceDesign();
  if(!input||typeof input!=="object")return defaults;
  const source=Array.isArray(input.templates)?input.templates.slice(0,12):defaults.templates;
  const templates=source.map((item,index)=>sanitizeTemplate(item,index,ownerId)).filter(Boolean);
  const safeTemplates=templates.length?templates:defaults.templates;
  const requestedId=safeId(input.activeTemplateId);
  const activeTemplateId=safeTemplates.some(item=>item.id===requestedId)?requestedId:safeTemplates[0].id;
  return {
    enabled:input.enabled===true,
    activeTemplateId,
    templates:safeTemplates
  };
}

module.exports={
  createDefaultInvoiceDesign,
  sanitizeInvoiceDesign,
  sanitizeBlock,
  DEFAULT_BLOCKS
};
