const test=require("node:test");
const assert=require("node:assert/strict");
const {estimateInvoiceItemRow,buildInvoiceDesignPages}=require("../utils/invoiceDesignPagination");

test("print fit estimation treats Gujarati and Devanagari glyphs conservatively",async()=>{
 const {estimateInvoiceTextOverflow}=await import("../../frontend/src/utils/invoicePrintFit.js");
 const block={id:"unicode-copy",type:"text",x:0,y:0,w:6.3,h:4,fontSize:10,padding:0,visible:true};
 const latin=estimateInvoiceTextOverflow([{...block,text:"abcdefghijklmnopqrst"}],{},{pageSize:"A4",orientation:"portrait"});
 const gujarati=estimateInvoiceTextOverflow([{...block,text:"કખગઘચછજઝટઠડઢણતથદધનપ"}],{},{pageSize:"A4",orientation:"portrait"});
 const devanagari=estimateInvoiceTextOverflow([{...block,text:"कखगघचछजझटठडढणतथदधनप"}],{},{pageSize:"A4",orientation:"portrait"});
 assert.equal(latin.length,0);
 assert.ok(gujarati.some(issue=>issue.blockId==="unicode-copy"));
 assert.ok(devanagari.some(issue=>issue.blockId==="unicode-copy"));
});

test("item-row pagination reserves additional height for Gujarati descriptions",()=>{
 const metrics={tableWidthMm:180};
 const table={type:"items_table",fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns:[{key:"description",width:40,visible:true}]};
 const latin={orderName:Array(4).fill("abcdefghijklmnopqrst").join(" ")};
 const gujarati={orderName:Array(4).fill("કખગઘચછજઝટઠડઢણતથદધનપ").join(" ")};
 const latinRow=estimateInvoiceItemRow(latin,table.columns,metrics,table,{},1);
 const gujaratiRow=estimateInvoiceItemRow(gujarati,table.columns,metrics,table,{},1);
 assert.ok(gujaratiRow.rowHeightMm>latinRow.rowHeightMm);
 assert.ok(gujaratiRow.lineCount>latinRow.lineCount);
 assert.equal(gujaratiRow.columnEstimates[0].key,"description");
 assert.equal(gujaratiRow.columnEstimates[0].label,"description");
 assert.equal(gujaratiRow.columnEstimates[0].estimatedLines,gujaratiRow.lineCount);
 assert.ok(gujaratiRow.columnEstimates[0].availableWidthMm>0);
});

test("item-row estimation treats Gujarati conjuncts as shaped grapheme clusters",()=>{
 const metrics={tableWidthMm:45};
 const columns=[{key:"description",label:"Description",width:40,visible:true}];
 const table={type:"items_table",fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns};
 const conjunct=estimateInvoiceItemRow({orderName:"ક્ષ".repeat(10)},columns,metrics,table,{},1);
 const separateLetters=estimateInvoiceItemRow({orderName:"કષ".repeat(10)},columns,metrics,table,{},1);
 assert.ok(conjunct.lineCount<separateLetters.lineCount,
  "joined Gujarati consonants should not be counted as two full-width glyphs");
 assert.ok(conjunct.rowHeightMm<separateLetters.rowHeightMm,
  "row-height estimates should reflect the compact rendered conjuncts");
});

test("item-row estimation counts joined family emoji as one rendered glyph",()=>{
 const metrics={tableWidthMm:45};
 const columns=[{key:"description",label:"Description",width:40,visible:true}];
 const table={type:"items_table",fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns};
 const joined=estimateInvoiceItemRow({orderName:"👨‍👩‍👧‍👦".repeat(10)},columns,metrics,table,{},1);
 const separate=estimateInvoiceItemRow({orderName:"👨👩👧👦".repeat(10)},columns,metrics,table,{},1);
 assert.ok(joined.lineCount<separate.lineCount,
  "a joined emoji sequence should not be measured as four separate pictographs");
 assert.ok(joined.rowHeightMm<separate.rowHeightMm);
});

test("item row height follows the configured line-height and table typography",()=>{
 const metrics={tableWidthMm:55};
 const columns=[{key:"description",label:"Description",width:60,visible:true}];
 const text="MMMMMMMMMMMMMMMM";
 const base={type:"items_table",fontSize:8,tableCellPadding:4,tableBorderWidth:1,lineHeight:1,columns};
 const arial=estimateInvoiceItemRow({orderName:text},columns,metrics,{...base,fontFamily:"Arial"},{},1);
 const verdana=estimateInvoiceItemRow({orderName:text},columns,metrics,{...base,fontFamily:"Verdana"},{},1);
 const tracked=estimateInvoiceItemRow({orderName:text},columns,metrics,{...base,fontFamily:"Arial",letterSpacing:1},{},1);
 assert.equal(arial.lineCount,1);
 assert.ok(verdana.lineCount>arial.lineCount,"wider font families need more conservative wrapping");
 assert.ok(tracked.lineCount>arial.lineCount,"letter spacing must reduce the estimated text capacity");

 const multiline="Line one\nLine two\nLine three\nLine four\nLine five\nLine six";
 const compact=estimateInvoiceItemRow({orderName:multiline},columns,metrics,{...base,lineHeight:1},{},1);
 const loose=estimateInvoiceItemRow({orderName:multiline},columns,metrics,{...base,lineHeight:2},{},1);
 assert.ok(loose.rowHeightMm>compact.rowHeightMm,"configured line-height must be reflected in row height");
});

test("item table estimates respect CSS text-transform for uppercase and capitalized item names",()=>{
 const metrics={tableWidthMm:55};
 const columns=[{key:"description",label:"Description",width:60,visible:true}];
 const text=Array(40).fill("m").join(" ");
 const base={type:"items_table",fontSize:8,tableCellPadding:4,tableBorderWidth:1,lineHeight:1,letterSpacing:0};
 const lowercase=estimateInvoiceItemRow({orderName:text},columns,metrics,{...base,textTransform:"lowercase"},{},1);
 const uppercase=estimateInvoiceItemRow({orderName:text},columns,metrics,{...base,textTransform:"uppercase"},{},1);
 const capitalized=estimateInvoiceItemRow({orderName:text},columns,metrics,{...base,textTransform:"capitalize"},{},1);
 assert.ok(uppercase.lineCount>lowercase.lineCount);
 assert.equal(capitalized.lineCount,uppercase.lineCount);
});

test("expanded item pages reserve the wrapped header height instead of a fixed header allowance",()=>{
 const baseBlock={id:"items",type:"items_table",x:6,y:20,w:88,h:5,visible:true,fontSize:8,tableCellPadding:4,tableBorderWidth:1,lineHeight:1.25};
 const item={orderName:"embroideredfabric".repeat(12)};
 const shortHeader=buildInvoiceDesignPages({pageSize:"A4",orientation:"portrait",blocks:[{
  ...baseBlock,columns:[{key:"description",label:"Item",width:100,visible:true,order:0}]
 }]},[item])[0];
 const wrappedHeader=buildInvoiceDesignPages({pageSize:"A4",orientation:"portrait",blocks:[{
  ...baseBlock,columns:[
   {key:"description",label:"Long description column heading that needs several wrapped lines",width:10,visible:true,order:0},
   {key:"amount",label:"Amount",width:90,visible:true,order:1}
  ]
 }]},[item])[0];
 assert.equal(shortHeader.expandedTableForItem,true);
 assert.equal(wrappedHeader.expandedTableForItem,true);
 assert.ok(wrappedHeader.itemCapacityMm<shortHeader.itemCapacityMm);
 assert.ok(wrappedHeader.rowHeightTotalMm<=wrappedHeader.itemCapacityMm+0.01);
});

test("item descriptions that exceed even expanded page space are marked for the actual print audit",()=>{
 const template={pageSize:"A4",orientation:"portrait",blocks:[{
  id:"items",type:"items_table",x:6,y:92,w:88,h:8,visible:true,fontSize:8,
  tableCellPadding:4,tableBorderWidth:1,lineHeight:1.25,
  columns:[{key:"description",label:"Description",width:100,visible:true,order:0}]
 }]};
 const pages=buildInvoiceDesignPages(template,[{orderName:"unbroken-item-description".repeat(400)}]);
 assert.equal(pages.length,1);
 assert.equal(pages[0].rows[0].exceedsTableArea,true);
});


test("actual print audit warns when browser-rendered table headings exceed their reserved height",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:2,width:794,height:1123,itemCapacityMm:120,estimatedHeaderHeightMm:8,
  blocks:[{
   id:"items-page-2",type:"items_table",headerPresent:true,headerVisible:true,
   headerHeightPx:60,
   bounds:{left:10,top:100,right:780,bottom:900},
   rows:[],images:[]
  }]
 }]},{pageSize:"A4",orientation:"portrait"});
 const warning=result.warnings.find(issue=>issue.id==="item-header-height-estimate-2-items-page-2");
 assert.ok(warning);
 assert.equal(warning.severity,"warning");
 assert.equal(warning.estimatedHeaderHeightMm,8);
 assert.ok(warning.renderedHeaderHeightMm>15);
});

test("actual print audit warns about estimated item rows that cannot fit on one page",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,width:794,height:1123,blocks:[{
   id:"items",type:"items_table",bounds:{left:10,top:100,right:780,bottom:900},
   rows:[{itemNumber:3,label:"Very long embroidered description",geometryAvailable:false,estimatedExceedsTableArea:true,estimatedHeightMm:250}],
   images:[]
  }]
 }]},{pageSize:"A4",orientation:"portrait"});
 const warning=result.warnings.find(issue=>issue.id==="item-row-estimated-overflow-1-items-3");
 assert.ok(warning);
 assert.equal(warning.severity,"warning");
 assert.equal(warning.itemNumber,3);
 assert.equal(warning.estimatedHeightMm,250);
});

test("wrapped item column headers reserve their actual estimated height before pagination",()=>{
 const baseBlock={id:"items",type:"items_table",x:0,y:20,w:100,h:40,visible:true,fontSize:8,tableCellPadding:4,tableBorderWidth:1,lineHeight:1.25};
 const shortTemplate={pageSize:"A4",orientation:"portrait",blocks:[{
  ...baseBlock,columns:[
   {key:"description",label:"Item",width:50,visible:true,order:0},
   {key:"amount",label:"Amount",width:50,visible:true,order:1}
  ]
 }]};
 const wrappedTemplate={pageSize:"A4",orientation:"portrait",blocks:[{
  ...baseBlock,columns:[
   {key:"description",label:"Long description column heading that needs several wrapped lines",width:10,visible:true,order:0},
   {key:"amount",label:"Amount",width:90,visible:true,order:1}
  ]
 }]};
 const shortPage=buildInvoiceDesignPages(shortTemplate,[{orderName:"Item"}])[0];
 const wrappedPage=buildInvoiceDesignPages(wrappedTemplate,[{orderName:"Item"}])[0];
 assert.ok(wrappedPage.itemCapacityMm<shortPage.itemCapacityMm);
});

test("wrapped table headings reserve fixed vertical padding independent of editable cell padding",()=>{
 const makeTemplate=tableCellPadding=>({
  pageSize:"A4",
  orientation:"portrait",
  printMargins:{top:0,right:0,bottom:0,left:0},
  blocks:[{
   id:"items",type:"items_table",x:0,y:20,w:100,h:40,visible:true,
   fontSize:24,tableCellPadding,tableBorderWidth:1,
   columns:[{
    key:"description",
    label:"W".repeat(120),
    width:100,visible:true,order:0
   }]
  }]
 });
 const compactPadding=buildInvoiceDesignPages(makeTemplate(1),[{orderName:"Item"}])[0];
 const generousPadding=buildInvoiceDesignPages(makeTemplate(10),[{orderName:"Item"}])[0];

 assert.ok(compactPadding.estimatedHeaderHeightMm>9,
  "the long heading must exercise its measured multi-line height rather than the 9 mm minimum");
 assert.ok(generousPadding.estimatedHeaderHeightMm>9);
 assert.equal(generousPadding.estimatedHeaderHeightMm,compactPadding.estimatedHeaderHeightMm,
  "the printed header keeps its fixed 2 mm top and bottom padding even when horizontal cell padding changes");
 assert.ok(compactPadding.itemCapacityMm<compactPadding.tableHeightMm-9,
  "the measured wrapped header height must be reserved before placing item rows");
});


test("over-wide invoice columns are proportionally fitted in both pagination and rendered page blocks",()=>{
 const columns=[
  {key:"description",label:"Description",width:70,visible:true,order:0},
  {key:"amount",label:"Amount",width:70,visible:true,order:1}
 ];
 const template={pageSize:"A4",orientation:"portrait",blocks:[{
  id:"items",type:"items_table",x:0,y:20,w:100,h:70,visible:true,
  fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns
 }]};
 const pages=buildInvoiceDesignPages(template,[{orderName:"A long description",unitPrice:10,quantity:1}]);
 const renderedTable=pages[0].blocks.find(block=>block.id==="items");
 assert.ok(renderedTable);
 assert.deepEqual(renderedTable.columns.map(column=>column.width),[50,50]);
 assert.equal(renderedTable.columns.reduce((sum,column)=>sum+column.width,0),100);
 assert.ok(Math.abs(pages[0].rows[0].columnEstimates[0].availableWidthMm-105)<0.01);
 assert.ok(Math.abs(pages[0].rows[0].columnEstimates[1].availableWidthMm-105)<0.01);
});

test("default item columns that total over 100 percent are fitted without changing their proportions",()=>{
 const itemColumns=[
  {key:"sr",label:"Sr",width:5,visible:true,order:0},
  {key:"description",label:"Description",width:17,visible:true,order:1},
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
 const template={pageSize:"A4",orientation:"portrait",blocks:[{
  id:"items",type:"items_table",x:6,y:20,w:88,h:60,visible:true,
  fontSize:8,tableCellPadding:4,tableBorderWidth:1
 }]};
 const pages=buildInvoiceDesignPages(template,[{orderName:"Fabric"}],{itemColumns});
 const renderedColumns=pages[0].blocks.find(block=>block.id==="items").columns;
 const renderedTotal=renderedColumns.reduce((sum,column)=>sum+column.width,0);
 assert.ok(Math.abs(renderedTotal-100)<0.001);
 renderedColumns.forEach((column,index)=>{
  assert.ok(Math.abs(column.width/itemColumns[index].width-100/106)<0.0001);
 });
});

test("a single item column wider than its table is clamped before rendering",()=>{
 const template={pageSize:"A4",orientation:"portrait",blocks:[{
  id:"items",type:"items_table",x:0,y:20,w:100,h:70,visible:true,
  fontSize:8,tableCellPadding:4,tableBorderWidth:1,
  columns:[{key:"description",label:"Description",width:150,visible:true,order:0}]
 }]};
 const pages=buildInvoiceDesignPages(template,[{orderName:"Item"}]);
 const renderedColumn=pages[0].blocks.find(block=>block.id==="items").columns[0];
 assert.equal(renderedColumn.width,100);
 assert.equal(pages[0].rows[0].columnEstimates[0].availableWidthMm,210);
});

test("invoice column widths below 100 percent remain unchanged",()=>{
 const columns=[
  {key:"description",label:"Description",width:35,visible:true,order:0},
  {key:"amount",label:"Amount",width:45,visible:true,order:1}
 ];
 const template={pageSize:"A4",orientation:"portrait",blocks:[{
  id:"items",type:"items_table",x:0,y:20,w:100,h:70,visible:true,
  fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns
 }]};
 const pages=buildInvoiceDesignPages(template,[{orderName:"Item"}]);
 const renderedColumns=pages[0].blocks.find(block=>block.id==="items").columns;
 assert.deepEqual(renderedColumns.map(column=>column.width),[35,45]);
});

test("rendered print audit catches overlapping, reordered and over-wide item rows",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{pageNumber:1,width:794,height:1123,blocks:[
  {id:"items",type:"items_table",bounds:{left:20,top:100,right:780,bottom:900},rows:[
   {itemNumber:1,top:200,bottom:250,left:20,right:780},
   {itemNumber:2,top:240,bottom:300,left:20,right:780},
   {itemNumber:3,top:150,bottom:190,left:10,right:790}
  ],images:[]}
 ]}]});
 assert.ok(result.warnings.some(issue=>issue.id==="item-row-overlap-1-items-1-2"&&issue.severity==="error"));
 assert.ok(result.warnings.some(issue=>issue.id==="item-row-order-1-items-2-3"));
 assert.ok(result.warnings.some(issue=>issue.id==="item-row-width-1-items-3"&&issue.severity==="error"));
});

test("A4 and A5 portrait and landscape print geometry remains exact",async()=>{
 const {getInvoicePrintGeometry}=await import("../../frontend/src/utils/invoicePrintFit.js");
 const expected=[
  ["A4","portrait",210,297],
  ["A4","landscape",297,210],
  ["A5","portrait",148,210],
  ["A5","landscape",210,148]
 ];
 expected.forEach(([size,orientation,width,height])=>{
  const geometry=getInvoicePrintGeometry(size,orientation);
  assert.deepEqual([geometry.widthMm,geometry.heightMm],[width,height]);
 });
});


test("multipage invoices keep totals, payment details, terms and signature together on the final page",()=>{
 const template={
  pageSize:"A4",
  orientation:"portrait",
  printMargins:{top:0,right:0,bottom:0,left:0},
  blocks:[
   {id:"company",type:"field",fieldKey:"company_name",x:6,y:5,w:50,h:5,visible:true},
   {id:"subtotal",type:"field",fieldKey:"subtotal",x:6,y:20,w:24,h:3,visible:true},
   {id:"discount",type:"field",fieldKey:"discount",x:36,y:20,w:24,h:3,visible:true},
   {id:"taxable",type:"field",fieldKey:"taxable_value",x:66,y:20,w:28,h:3,visible:true},
   {id:"cgst",type:"field",fieldKey:"cgst",x:6,y:24,w:24,h:3,visible:true},
   {id:"sgst",type:"field",fieldKey:"sgst",x:36,y:24,w:24,h:3,visible:true},
   {id:"igst",type:"field",fieldKey:"igst",x:66,y:24,w:28,h:3,visible:true},
   {id:"round-off",type:"field",fieldKey:"round_off",x:6,y:28,w:24,h:3,visible:true},
   {id:"grand-total",type:"field",fieldKey:"grand_total",x:36,y:28,w:58,h:3,visible:true},
   {id:"items",type:"items_table",x:6,y:40,w:88,h:35,visible:true,fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns:[{key:"description",label:"Description",width:100,visible:true,order:0}]},
   {id:"note",type:"text",label:"Page note",text:"Keep on first page",x:6,y:50,w:35,h:4,visible:true},
   {id:"terms",type:"field",fieldKey:"terms",x:6,y:70,w:45,h:8,visible:true},
   {id:"words",type:"field",fieldKey:"amount_words",x:6,y:79,w:45,h:5,visible:true},
   {id:"bank",type:"field",fieldKey:"bank_details",x:6,y:85,w:45,h:5,visible:true},
   {id:"paid",type:"field",fieldKey:"amount_paid",x:55,y:79,w:35,h:4,visible:true},
   {id:"due",type:"field",fieldKey:"balance_due",x:55,y:84,w:35,h:4,visible:true},
   {id:"signature",type:"field",fieldKey:"signature",x:55,y:91,w:35,h:5,visible:true},
   {id:"totals",type:"totals",x:60,y:78,w:34,h:15,visible:true}
  ]
 };
 const items=Array.from({length:12},(_,index)=>({orderName:"Item "+(index+1)}));
 const pages=buildInvoiceDesignPages(template,items);
 assert.equal(pages.length,2);
 const firstIds=pages[0].blocks.map(block=>block.id);
 const lastIds=pages[1].blocks.map(block=>block.id);
 assert.ok(firstIds.includes("company"));
 assert.ok(firstIds.includes("note"));
 ["subtotal","discount","taxable","cgst","sgst","igst","round-off","grand-total","terms","words","bank","paid","due","signature","totals"].forEach(id=>{
  assert.ok(!firstIds.includes(id),id+" must not appear before the final item page");
  assert.ok(lastIds.includes(id),id+" must appear on the final page");
 });
 assert.ok(pages[0].blocks.some(block=>block.type==="items_table"));
 assert.ok(pages[1].blocks.some(block=>block.type==="items_table"));
});


function makeClosingReservationTemplate(){
 const table={id:"items",type:"items_table",x:6,y:20,w:88,h:60,visible:true,fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns:[{key:"description",label:"Description",width:100,visible:true,order:0}]};
 const totals={id:"totals",type:"totals",x:60,y:65,w:34,h:15,visible:true};
 return {pageSize:"A4",orientation:"portrait",printMargins:{top:0,right:0,bottom:0,left:0},blocks:[table,totals]};
}

test("final-page closing overlap reserves item-table space and balances the last item page",()=>{
 const template=makeClosingReservationTemplate();
 const items=Array.from({length:24},(_,index)=>({orderName:"Item "+(index+1)}));
 const pages=buildInvoiceDesignPages(template,items);
 assert.equal(pages.length,2);
 assert.ok(pages[1].reservedClosingSpaceMm>0);
 assert.ok(pages[1].itemCapacityMm<pages[0].itemCapacityMm);
 assert.ok(pages[1].rowHeightTotalMm<=pages[1].itemCapacityMm+0.01);
 assert.ok(pages[0].rows.length>6);
 assert.ok(pages[1].rows.length>6);
 assert.ok(pages[1].blocks.some(block=>block.id==="totals"));
 assert.ok(!pages[0].blocks.some(block=>block.id==="totals"));
 const itemNumbers=pages.flatMap(page=>page.rows.map(row=>row.itemNumber));
 assert.deepEqual(itemNumbers,items.map((_,index)=>index+1));
});

test("closing blocks beside the item table do not reserve unnecessary table height",()=>{
 const template=makeClosingReservationTemplate();
 template.blocks[0].w=60;
 template.blocks[1].x=70;
 template.blocks[1].w=24;
 const items=Array.from({length:20},(_,index)=>({orderName:"Item "+(index+1)}));
 const pages=buildInvoiceDesignPages(template,items);
 assert.equal(pages.length,2);
 assert.equal(pages[1].reservedClosingSpaceMm,0);
 assert.ok(pages[0].rows.length>2);
 assert.ok(pages[1].rows.length>2);
 assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),items.map((_,index)=>index+1));
});

test("a closing block covering the item-table area creates a closing-only page without duplicating rows",()=>{
 const template=makeClosingReservationTemplate();
 template.blocks[1]={id:"totals",type:"totals",x:6,y:20,w:88,h:60,visible:true};
 const items=[{orderName:"First item"},{orderName:"Second item"}];
 const pages=buildInvoiceDesignPages(template,items);
 assert.equal(pages.length,2);
 assert.deepEqual(pages[0].rows.map(row=>row.itemNumber),[1,2]);
 assert.equal(pages[1].rows.length,0);
 assert.equal(pages[1].closingOnly,true);
 assert.ok(!pages[1].blocks.some(block=>block.type==="items_table"));
 assert.ok(pages[1].blocks.some(block=>block.type==="totals"));
 assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),[1,2]);
});


test("actual print audit reports browser-measured item wrapping even when row-height drift is below the height-warning threshold",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,width:794,height:1123,
  blocks:[{
   id:"items",type:"items_table",bounds:{left:10,top:100,right:780,bottom:900},
   rows:[{
    itemNumber:7,label:"Gujarati embroidered item",visible:true,geometryAvailable:true,
    top:120,bottom:157.8,left:10,right:780,height:37.8,estimatedHeightMm:9,
    cells:[{
     columnKey:"description",columnLabel:"Description",hasContent:true,
     estimatedLines:2,actualLines:3,lineCountSource:"range"
    }]
   }],images:[]
  }]
 }]});
 const warning=result.warnings.find(issue=>issue.id==="item-row-wrap-estimate-1-items-7");
 assert.ok(warning);
 assert.equal(warning.severity,"warning");
 assert.equal(warning.columnKey,"description");
 assert.equal(warning.estimatedLines,2);
 assert.equal(warning.actualLines,3);
 assert.equal(warning.lineCountSource,"range");
 assert.ok(!result.warnings.some(issue=>issue.id==="item-row-height-estimate-1-items-7"),
  "small height differences should use the more precise wrapping diagnostic");
});

test("item wrapping audit ignores DOM Range counts when the pagination line estimate is missing",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,width:794,height:1123,
  blocks:[{
   id:"items",type:"items_table",bounds:{left:10,top:100,right:780,bottom:900},
   rows:[{
    itemNumber:9,label:"Item without estimate metadata",visible:true,geometryAvailable:true,
    top:120,bottom:156,left:10,right:780,height:36,estimatedHeightMm:9,
    cells:[{
     columnKey:"description",columnLabel:"Description",hasContent:true,
     estimatedLines:null,actualLines:2,lineCountSource:"range"
    }]
   }],images:[]
  }]
 }]});
 assert.ok(!result.warnings.some(issue=>issue.id==="item-row-wrap-estimate-1-items-9"));
});

test("tall-row warnings retain fallback column diagnostics without trusting them for the wrap-only warning",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,width:794,height:1123,
  blocks:[{
   id:"items",type:"items_table",bounds:{left:10,top:100,right:780,bottom:900},
   rows:[{
    itemNumber:10,label:"Tall fallback-measured item",visible:true,geometryAvailable:true,
    top:120,bottom:180,left:10,right:780,height:60,estimatedHeightMm:9,
    cells:[{
     columnKey:"description",columnLabel:"Description",hasContent:true,
     estimatedLines:1,actualLines:3,lineCountSource:"fallback"
    }]
   }],images:[]
  }]
 }]});
 const warning=result.warnings.find(issue=>issue.id==="item-row-height-estimate-1-items-10");
 assert.ok(warning);
 assert.equal(warning.columnKey,"description");
 assert.equal(warning.estimatedLines,1);
 assert.equal(warning.actualLines,3);
 assert.ok(!result.warnings.some(issue=>issue.id==="item-row-wrap-estimate-1-items-10"));
});

test("item wrapping audit ignores fallback line counts when DOM Range measurements are unavailable",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,width:794,height:1123,
  blocks:[{
   id:"items",type:"items_table",bounds:{left:10,top:100,right:780,bottom:900},
   rows:[{
    itemNumber:8,label:"Item with fallback metrics",visible:true,geometryAvailable:true,
    top:120,bottom:156,left:10,right:780,height:36,estimatedHeightMm:9,
    cells:[{
     columnKey:"description",columnLabel:"Description",hasContent:true,
     estimatedLines:1,actualLines:2,lineCountSource:"fallback"
    }]
   }],images:[]
  }]
 }]});
 assert.ok(!result.warnings.some(issue=>issue.id==="item-row-wrap-estimate-1-items-8"));
});

test("rendered print audit exposes page-by-page item counts and reserved closing space",async()=>{
 const {measureRenderedInvoiceDocument,analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const rect={left:0,top:0,right:794,bottom:1123,width:794,height:1123};
 const sheet={
  getBoundingClientRect:()=>rect,
  getAttribute:name=>({
   "data-page-number":"2",
   "data-page-item-count":"7",
   "data-page-item-capacity-mm":"119.65",
   "data-page-row-height-estimate-mm":"64.25",
   "data-page-closing-reserved-mm":"47.55",
   "data-page-closing-only":"false"
  }[name]??null),
  querySelectorAll:()=>[],
  clientWidth:794,
  clientHeight:1123
 };
 const documentRef={querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[]};
 const measured=measureRenderedInvoiceDocument(documentRef);
 assert.equal(measured.pages[0].estimatedItemRowHeightMm,64.25);
 const audit=analyzeRenderedInvoiceMetrics(measured,{pageSize:"A4",orientation:"portrait"});
 assert.deepEqual(audit.pageLayouts,[{
  pageNumber:2,itemCount:7,
  previewWidthPx:794,previewHeightPx:1123,
  printWidthPx:794,printHeightPx:1123,printDimensionsMatch:true,printScaleSafe:true,
  itemCapacityMm:119.65,renderedItemHeightMm:null,itemSpaceUsedPercent:null,
  reservedClosingSpaceMm:47.55,closingOnly:false,expandedTableForItem:false
 }]);
});

test("pagination hints explain when closing details safely require a dedicated final page",async()=>{
 const {analyzeInvoicePagination}=await import("../../frontend/src/utils/invoicePaginationHints.js");
 const warnings=analyzeInvoicePagination([
  {pageNumber:1,blocks:[{type:"items_table",rows:[{itemNumber:1}]}]},
  {pageNumber:2,closingOnly:true,blocks:[{type:"totals",rows:[]}]}
 ]);
 assert.ok(warnings.some(issue=>issue.id==="closing-only-page-2"&&issue.severity==="warning"));
});

test("actual print audit detects item rows that overflow the reserved final-page capacity",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:2,
  width:794,
  height:1123,
  itemCount:2,
  itemCapacityMm:25,
  reservedClosingSpaceMm:40,
  blocks:[{
   id:"items",
   type:"items_table",
   bounds:{left:10,top:100,right:780,bottom:900},
   contentHeight:180,
   clientHeight:180,
   contentWidth:770,
   clientWidth:770,
   headerPresent:true,
   headerVisible:true,
   rows:[
    {itemNumber:4,label:"Long item",geometryAvailable:true,top:120,bottom:175,left:10,right:780,height:55,cellOverflowAxes:[],breakInside:"avoid",pageBreakInside:"avoid"},
    {itemNumber:5,label:"Another item",geometryAvailable:true,top:175,bottom:230,left:10,right:780,height:55,cellOverflowAxes:[],breakInside:"avoid",pageBreakInside:"avoid"}
   ],
   images:[]
  }]
 }]});
 const warning=result.warnings.find(issue=>issue.id==="item-page-capacity-overflow-2-items");
 assert.ok(warning);
 assert.equal(warning.severity,"error");
 assert.equal(warning.blockId,"items");
 assert.equal(warning.blockType,"items_table");
 assert.ok(warning.overflowMm>0);
});

test("actual print audit does not report page-capacity overflow when rendered rows fit",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,
  width:794,
  height:1123,
  itemCount:2,
  itemCapacityMm:35,
  blocks:[{
   id:"items",
   type:"items_table",
   bounds:{left:10,top:100,right:780,bottom:900},
   contentHeight:180,
   clientHeight:180,
   contentWidth:770,
   clientWidth:770,
   headerPresent:true,
   headerVisible:true,
   rows:[
    {itemNumber:1,label:"One",geometryAvailable:true,top:120,bottom:170,left:10,right:780,height:50,cellOverflowAxes:[],breakInside:"avoid",pageBreakInside:"avoid"},
    {itemNumber:2,label:"Two",geometryAvailable:true,top:170,bottom:220,left:10,right:780,height:50,cellOverflowAxes:[],breakInside:"avoid",pageBreakInside:"avoid"}
   ],
   images:[]
  }]
 }]});
 assert.ok(!result.warnings.some(issue=>issue.id==="item-page-capacity-overflow-1-items"));
 assert.ok(!result.warnings.some(issue=>issue.id==="page-item-count-mismatch-1"));
});

test("actual print audit detects a page whose planned item rows are missing from the rendered table",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:3,
  width:794,
  height:1123,
  itemCount:2,
  itemCapacityMm:60,
  blocks:[{
   id:"items",
   type:"items_table",
   bounds:{left:10,top:100,right:780,bottom:900},
   headerPresent:true,
   headerVisible:true,
   rows:[{itemNumber:5,label:"Only one row",geometryAvailable:true,top:120,bottom:150,left:10,right:780,height:30,cellOverflowAxes:[]}],
   images:[]
  }]
 }]});
 const warning=result.warnings.find(issue=>issue.id==="page-item-count-mismatch-3");
 assert.ok(warning);
 assert.equal(warning.severity,"error");
 assert.equal(warning.expectedItemCount,2);
 assert.equal(warning.measuredItemCount,1);
});

test("page item-count audit tolerates previews without allocation metadata",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,
  width:794,
  height:1123,
  blocks:[{id:"items",type:"items_table",bounds:{left:10,top:100,right:780,bottom:900},rows:[{itemNumber:1,top:120,bottom:150,left:10,right:780,height:30,geometryAvailable:true}],images:[]}]
 }]});
 assert.ok(!result.warnings.some(issue=>issue.id==="page-item-count-mismatch-1"));
});

test("all invoice closing fields stay together on the final page even when placed above the item table",()=>{
 const template={
  pageSize:"A4",
  orientation:"portrait",
  printMargins:{top:0,right:0,bottom:0,left:0},
  blocks:[
   {id:"company",type:"field",fieldKey:"company_name",x:6,y:4,w:50,h:4,visible:true},
   {id:"invoice-number",type:"field",fieldKey:"invoice_no",x:6,y:9,w:50,h:4,visible:true},
   {id:"amount-words",type:"field",fieldKey:"amount_words",x:6,y:14,w:50,h:4,visible:true},
   {id:"paid",type:"field",fieldKey:"amount_paid",x:6,y:19,w:30,h:4,visible:true},
   {id:"due",type:"field",fieldKey:"balance_due",x:38,y:19,w:30,h:4,visible:true},
   {id:"bank",type:"field",fieldKey:"bank_details",x:6,y:24,w:50,h:4,visible:true},
   {id:"terms",type:"field",fieldKey:"terms",x:6,y:29,w:50,h:4,visible:true},
   {id:"signature",type:"field",fieldKey:"signature",x:60,y:29,w:34,h:4,visible:true},
   {id:"items",type:"items_table",x:6,y:40,w:88,h:33,visible:true,fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns:[{key:"description",label:"Description",width:100,visible:true,order:0}]},
   {id:"totals",type:"totals",x:61,y:78,w:33,h:15,visible:true}
  ]
 };
 const items=Array.from({length:25},(_,index)=>({orderName:"Product "+(index+1)}));
 const pages=buildInvoiceDesignPages(template,items);
 assert.equal(pages.length,3);
 assert.deepEqual(pages.map(page=>page.rows.length),[9,8,8]);
 const firstIds=pages[0].blocks.map(block=>block.id);
 const middleIds=pages[1].blocks.map(block=>block.id);
 const finalIds=pages[2].blocks.map(block=>block.id);
 ["amount-words","paid","due","bank","terms","signature","totals"].forEach(id=>{
  assert.ok(!firstIds.includes(id),id+" must not repeat on the first page");
  assert.ok(!middleIds.includes(id),id+" must not repeat on continuation pages");
  assert.ok(finalIds.includes(id),id+" must appear together on the final page");
 });
 ["company","invoice-number"].forEach(id=>{
  assert.ok(firstIds.includes(id));
  assert.ok(middleIds.includes(id));
  assert.ok(finalIds.includes(id));
 });
 assert.equal(pages[2].reservedClosingSpaceMm,0);
 assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),items.map((_,index)=>index+1));
});

test("moving closing fields above the item table does not create an unnecessary closing-only page",()=>{
 const template=makeClosingReservationTemplate();
 const baseline=buildInvoiceDesignPages(template,Array.from({length:20},(_,index)=>({orderName:"Item "+(index+1)})));
 template.blocks.push(
  {id:"words",type:"field",fieldKey:"amount_words",x:6,y:4,w:50,h:4,visible:true},
  {id:"bank",type:"field",fieldKey:"bank_details",x:6,y:9,w:50,h:4,visible:true},
  {id:"signature",type:"field",fieldKey:"signature",x:60,y:9,w:34,h:4,visible:true}
 );
 const items=Array.from({length:20},(_,index)=>({orderName:"Item "+(index+1)}));
 const pages=buildInvoiceDesignPages(template,items);
 assert.equal(pages.length,baseline.length);
 assert.equal(pages.length,2);
 assert.ok(!pages.some(page=>page.closingOnly));
 assert.equal(pages[1].reservedClosingSpaceMm,baseline[1].reservedClosingSpaceMm);
 ["words","bank","signature"].forEach(id=>{
  assert.ok(!pages[0].blocks.some(block=>block.id===id),id+" must not repeat on the item continuation page");
  assert.ok(pages[1].blocks.some(block=>block.id===id),id+" must be grouped on the final page");
 });
 assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),items.map((_,index)=>index+1));
});



test("actual print pagination hints detect overlapping closing sections but allow side-by-side details",async()=>{
 const {analyzeInvoicePagination}=await import("../../frontend/src/utils/invoicePaginationHints.js");
 const warnings=analyzeInvoicePagination([{pageNumber:2,blocks:[
  {id:"totals",type:"totals",bounds:{left:420,top:760,right:760,bottom:900}},
  {id:"terms",type:"field",fieldKey:"terms",label:"Terms",bounds:{left:600,top:820,right:780,bottom:940}},
  {id:"paid",type:"field",fieldKey:"amount_paid",label:"Amount paid",bounds:{left:100,top:820,right:280,bottom:860}},
  {id:"bank",type:"field",fieldKey:"bank_details",label:"Bank details",bounds:{left:300,top:820,right:500,bottom:860}}
 ]}]);
 const collision=warnings.find(issue=>issue.id==="closing-block-overlap-2-totals-terms");
 assert.ok(collision);
 assert.equal(collision.severity,"error");
 assert.equal(collision.blockId,"totals");
 assert.equal(collision.relatedBlockId,"terms");
 assert.ok(!warnings.some(issue=>issue.id==="closing-block-overlap-2-paid-bank"));
});

test("actual final-page measurements flag only rows that can safely fit in unused space",async()=>{
 const {analyzeInvoicePagination}=await import("../../frontend/src/utils/invoicePaginationHints.js");
 const px=mm=>mm*96/25.4;
 const page=(pageNumber,capacity,heights)=>({pageNumber,itemCapacityMm:capacity,blocks:[{
  id:"items",type:"items_table",rows:heights.map((height,index)=>({itemNumber:height.number||index+1,height:px(height.value||height)}))
 }]});
 const canFit=analyzeInvoicePagination([
  page(1,40,[{value:10,number:1},{value:12,number:2}]),
  page(2,30,[{value:10,number:3}])
 ]);
 const hint=canFit.find(issue=>issue.id==="final-page-unused-capacity-2");
 assert.ok(hint);
 assert.equal(hint.itemNumber,2);
 assert.ok(hint.unusedCapacityMm>=hint.candidateRowHeightMm+1.5);
 const cannotFit=analyzeInvoicePagination([
  page(1,40,[{value:10,number:1},{value:12,number:2}]),
  page(2,15,[{value:10,number:3}])
 ]);
 assert.ok(!cannotFit.some(issue=>issue.id==="final-page-unused-capacity-2"));
});


test("three-or-more-page item tables balance measured row space across every page",()=>{
 const template={
  pageSize:"A4",
  orientation:"portrait",
  printMargins:{top:0,right:0,bottom:0,left:0},
  blocks:[{
   id:"items",type:"items_table",x:6,y:20,w:88,h:60,visible:true,
   fontSize:8,tableCellPadding:4,tableBorderWidth:1,
   columns:[{key:"description",label:"Description",width:100,visible:true,order:0}]
  }]
 };
 const items=Array.from({length:43},(_,index)=>({orderName:"Item "+(index+1)}));
 const pages=buildInvoiceDesignPages(template,items);
 assert.equal(pages.length,3);

 const itemNumbers=pages.flatMap(page=>page.rows.map(row=>row.itemNumber));
 assert.deepEqual(itemNumbers,items.map((_,index)=>index+1));

 const utilization=pages.map(page=>{
  assert.ok(page.rowHeightTotalMm<=page.itemCapacityMm+0.01);
  return page.rowHeightTotalMm/page.itemCapacityMm;
 });
 assert.ok(Math.max(...utilization)-Math.min(...utilization)<0.08,
  "all item pages should have similar printable-area utilization");
 assert.ok(pages.every(page=>page.rows.length>0));
});

test("multi-page balancing uses normal capacity before a separate closing-only page",()=>{
 const template={
  pageSize:"A4",
  orientation:"portrait",
  printMargins:{top:0,right:0,bottom:0,left:0},
  blocks:[
   {id:"items",type:"items_table",x:6,y:20,w:88,h:60,visible:true,fontSize:8,tableCellPadding:4,tableBorderWidth:1,columns:[{key:"description",label:"Description",width:100,visible:true,order:0}]},
   {id:"totals",type:"totals",x:6,y:20,w:88,h:60,visible:true}
  ]
 };
 const items=Array.from({length:43},(_,index)=>({orderName:"Item "+(index+1)}));
 const pages=buildInvoiceDesignPages(template,items);
 assert.equal(pages.length,4);
 assert.equal(pages[3].closingOnly,true);
 assert.equal(pages[3].rows.length,0);

 const itemPages=pages.slice(0,-1);
 assert.ok(itemPages.every(page=>page.itemCapacityMm===itemPages[0].itemCapacityMm));
 const rowNumbers=itemPages.flatMap(page=>page.rows.map(row=>row.itemNumber));
 assert.deepEqual(rowNumbers,items.map((_,index)=>index+1));

 const utilization=itemPages.map(page=>page.rowHeightTotalMm/page.itemCapacityMm);
 assert.ok(Math.max(...utilization)-Math.min(...utilization)<0.08,
  "item pages should balance independently of the final closing-only page");
});
