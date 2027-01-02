const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const ejs=require("ejs");
const {createDefaultInvoiceDesign,sanitizeInvoiceDesign}=require("../utils/invoiceDesign");
const {hasInvoiceBackgroundSignature}=require("../utils/invoiceBackground");
const {buildInvoiceDesignPages,getInvoiceRowsPerPage}=require("../utils/invoiceDesignPagination");
const {buildInvoicePrintPreview}=require("../utils/invoicePrintPreview");
const {buildSampleInvoiceOrder}=require("../utils/invoiceSampleData");

test("smart invoice layout scan finds a repeated table grid and builds editable field suggestions",async()=>{
  const {findTableRegion,buildInvoiceSmartLayout}=await import("../../frontend/src/utils/invoiceLayoutScanner.js");
  const table=findTableRegion([39,44,49,54,59,64,69],[5,35,65,95]);
  assert.ok(table);
  assert.equal(table.y,39);
  assert.equal(table.rows,7);
  assert.equal(table.x,5);
  assert.equal(table.w,90);
  const layout=buildInvoiceSmartLayout({table});
  assert.equal(layout.tableDetected,true);
  const generatedTable=layout.blocks.find(block=>block.type==="items_table");
  const customerAddress=layout.blocks.find(block=>block.fieldKey==="customer_address");
  assert.equal(generatedTable.y,40,"the smart layout adds a clear gap below the customer details");
  assert.ok(generatedTable.y>=customerAddress.y+customerAddress.h+2);
  assert.equal(layout.blocks.find(block=>block.fieldKey==="company_name").type,"field");
  assert.equal(layout.blocks.some(block=>block.fieldKey==="customer_name"),true);
  assert.equal(layout.blocks.some(block=>block.type==="totals"),true);
});

test("image layout scan detects a ruled invoice table from pixels without OCR",async()=>{
  const {analyzeInvoicePixels}=await import("../../frontend/src/utils/invoiceLayoutScanner.js");
  const width=100,height=100;
  const data=new Uint8ClampedArray(width*height*4);
  for(let index=0;index<data.length;index+=4){
    data[index]=255;data[index+1]=255;data[index+2]=255;data[index+3]=255;
  }
  const drawHorizontal=y=>{
    for(let x=5;x<96;x+=1){
      const offset=(y*width+x)*4;
      data[offset]=20;data[offset+1]=20;data[offset+2]=20;
    }
  };
  const drawVertical=x=>{
    for(let y=39;y<=70;y+=1){
      const offset=(y*width+x)*4;
      data[offset]=20;data[offset+1]=20;data[offset+2]=20;
    }
  };
  [39,44,49,54,59,64,69].forEach(drawHorizontal);
  [5,35,65,95].forEach(drawVertical);
  const result=analyzeInvoicePixels({width,height,data});
  assert.ok(result.table);
  assert.equal(result.table.y,39);
  assert.equal(result.table.rows,7);
  assert.equal(result.table.x,5);
  assert.equal(result.table.w,90);
});

test("OCR text matcher suggests common invoice field mappings without forcing a placement",async()=>{
  const {suggestInvoiceField,extractOcrLines}=await import("../../frontend/src/utils/invoiceOcrMapping.js");
  assert.equal(suggestInvoiceField("Invoice No: INV-101").fieldKey,"invoice_no");
  assert.equal(suggestInvoiceField("Due Date").fieldKey,"due_date");
  assert.equal(suggestInvoiceField("Bill To").fieldKey,"customer_name");
  assert.equal(suggestInvoiceField("Supplier GSTIN",{top:10}).fieldKey,"company_gstin");
  assert.equal(suggestInvoiceField("Customer GSTIN").fieldKey,"customer_gstin");
  assert.equal(suggestInvoiceField("Customer Phone").fieldKey,"customer_phone");
  assert.equal(suggestInvoiceField("GSTIN",{top:35}).fieldKey,"customer_gstin");
  assert.equal(suggestInvoiceField("Amount paid").fieldKey,"amount_paid");
  assert.equal(suggestInvoiceField("Credit Note adjustments applied").fieldKey,"credit_note_adjustment");
  assert.equal(suggestInvoiceField("Customer wallet credit applied").fieldKey,"wallet_credit_applied");
  assert.equal(suggestInvoiceField("random words"),null);
  const lines=extractOcrLines({
    blocks:[{paragraphs:[{lines:[{
      text:"Invoice No: INV-101",
      bbox:{x0:100,y0:200,x1:400,y1:240},
      words:[{confidence:92},{confidence:88}]
    }]}]}]
  },1000,2000);
  assert.equal(lines[0].fieldKey,"invoice_no");
  assert.equal(lines[0].confidence,90);
  assert.equal(lines[0].box.x,10);
  assert.equal(lines[0].box.y,10);
  assert.equal(lines[0].box.w,30);
  assert.equal(lines[0].box.h,2);
});

test("OCR detects the printed value area after an invoice label using word coordinates",async()=>{
  const {extractOcrLines}=await import("../../frontend/src/utils/invoiceOcrMapping.js");
  const lines=extractOcrLines({
    blocks:[{paragraphs:[{lines:[{
      text:"Invoice No: INV-101",
      bbox:{x0:100,y0:200,x1:400,y1:240},
      words:[
        {text:"Invoice",confidence:94,bbox:{x0:100,y0:205,x1:180,y1:235}},
        {text:"No:",confidence:91,bbox:{x0:185,y0:205,x1:225,y1:235}},
        {text:"INV-101",confidence:95,bbox:{x0:235,y0:205,x1:330,y1:235}}
      ]
    }]}]}]
  },1000,2000);
  assert.equal(lines[0].fieldKey,"invoice_no");
  assert.equal(lines[0].words.length,3);
  assert.ok(lines[0].valueBox);
  assert.ok(lines[0].valueBox.x<23.5);
  assert.ok(lines[0].valueBox.w>=14);
  assert.ok(lines[0].valueBox.h>=3.2);
});

test("OCR finds a separate value line beside its label but avoids another labelled field",async()=>{
  const {extractOcrLines}=await import("../../frontend/src/utils/invoiceOcrMapping.js");
  const lines=extractOcrLines({
    blocks:[{paragraphs:[{lines:[
      {
        text:"Invoice No:",
        bbox:{x0:100,y0:200,x1:200,y1:240},
        words:[
          {text:"Invoice",confidence:92,bbox:{x0:100,y0:205,x1:145,y1:235}},
          {text:"No:",confidence:92,bbox:{x0:150,y0:205,x1:200,y1:235}}
        ]
      },
      {
        text:"INV-2026-001",
        bbox:{x0:220,y0:200,x1:350,y1:240},
        words:[{text:"INV-2026-001",confidence:93,bbox:{x0:220,y0:205,x1:350,y1:235}}]
      },
      {
        text:"Invoice Date:",
        bbox:{x0:500,y0:200,x1:650,y1:240},
        words:[
          {text:"Invoice",confidence:92,bbox:{x0:500,y0:205,x1:560,y1:235}},
          {text:"Date:",confidence:92,bbox:{x0:565,y0:205,x1:650,y1:235}}
        ]
      },
      {
        text:"Due Date:",
        bbox:{x0:800,y0:200,x1:950,y1:240},
        words:[
          {text:"Due",confidence:92,bbox:{x0:800,y0:205,x1:850,y1:235}},
          {text:"Date:",confidence:92,bbox:{x0:855,y0:205,x1:950,y1:235}}
        ]
      }
    ]}]}]
  },1000,2000);
  const invoiceNumber=lines.find(line=>line.fieldKey==="invoice_no");
  assert.ok(invoiceNumber.valueBox);
  assert.equal(invoiceNumber.valueBox.kind,"printed");
  const invoiceDate=lines.find(line=>line.fieldKey==="invoice_date");
  const dueDate=lines.find(line=>line.fieldKey==="due_date");
  assert.equal(invoiceDate.valueBox.kind,"estimated");
  assert.ok(invoiceDate.valueBox.x+invoiceDate.valueBox.w<dueDate.box.x);
  const noCoordinates=extractOcrLines({
    blocks:[{paragraphs:[{lines:[{
      text:"Invoice No: INV-101",
      bbox:{x0:100,y0:200,x1:400,y1:240},
      words:[{text:"Invoice",confidence:90},{text:"No:",confidence:90},{text:"INV-101",confidence:90}]
    }]}]}]
  },1000,2000);
  assert.equal(noCoordinates[0].valueBox,null);
});

test("changing an OCR field match recalculates its placement instead of reusing the old field position",async()=>{
  const {inferOcrValueBox}=await import("../../frontend/src/utils/invoiceOcrMapping.js");
  const line={
    id:"ocr-invoice-number",fieldKey:"invoice_no",selectedField:"invoice_no",
    confidence:94,box:{x:10,y:10,w:30,h:2},
    words:[
      {text:"Invoice",confidence:94,box:{x:10,y:10.25,w:8,h:1.5}},
      {text:"No:",confidence:92,box:{x:18.5,y:10.25,w:4,h:1.5}},
      {text:"INV-101",confidence:95,box:{x:23.5,y:10.25,w:9.5,h:1.5}}
    ]
  };
  assert.ok(inferOcrValueBox(line,[line]));
  assert.equal(inferOcrValueBox({...line,selectedField:"grand_total"},[line]),null);
  assert.equal(inferOcrValueBox({...line,selectedField:""},[line]),null);
});

test("new invoice design keeps the existing print layout active until the owner selects a new design",()=>{
  const design=createDefaultInvoiceDesign();
  assert.equal(design.enabled,false);
  assert.equal(design.templates.length,1);
  assert.equal(design.templates[0].blocks.some(block=>block.type==="items_table"),true);
});

test("invoice design sanitization allows safe editable blocks and owner-owned PDF/image backgrounds",()=>{
  const owner="64b000000000000000000001";
  const url="/uploads/invoice-designs/"+owner+"-0123456789abcdef01234567.pdf";
  const design=sanitizeInvoiceDesign({
    enabled:true,
    activeTemplateId:"imported",
    templates:[{
      id:"imported",name:"Imported invoice",templateKey:"imported",
      background:{url,type:"pdf",locked:true,pageNumber:3,pageCount:5},
      blocks:[
        {id:"invoice-number",type:"field",fieldKey:"invoice_no",x:12,y:14,w:30,h:5,fontSize:13,bold:true,color:"#123456",showLabel:false},
        {id:"note",type:"text",text:"Thank you",x:8,y:90,w:40,h:5},
        {id:"unsafe",type:"field",fieldKey:"javascript:alert(1)",x:0,y:0,w:100,h:100},
        {id:"not-a-block",type:"html",text:"<script>alert(1)</script>"}
      ]
    }]
  },owner);
  assert.equal(design.enabled,true);
  assert.equal(design.activeTemplateId,"imported");
  assert.equal(design.templates[0].background.url,url);
  assert.equal(design.templates[0].background.type,"pdf");
  assert.equal(design.templates[0].background.pageNumber,3);
  assert.equal(design.templates[0].background.pageCount,5);
  assert.deepEqual(design.templates[0].blocks.map(block=>block.type),["field","text"]);
  assert.equal(design.templates[0].blocks[0].color,"#123456");
  assert.equal(design.templates[0].blocks[0].showLabel,false);
  assert.equal(design.templates[0].blocks[1].showLabel,false);
});

test("invoice design preserves separate Credit Note and customer-wallet fields",()=>{
  const owner="64b000000000000000000001";
  const design=sanitizeInvoiceDesign({
    enabled:true,activeTemplateId:"credit-fields",
    templates:[{
      id:"credit-fields",name:"Credit disclosures",templateKey:"imported",
      blocks:[
        {id:"credit-note",type:"field",fieldKey:"credit_note_adjustment",x:5,y:80,w:40,h:5},
        {id:"wallet",type:"field",fieldKey:"wallet_credit_applied",x:50,y:80,w:45,h:5}
      ]
    }]
  },owner);
  assert.deepEqual(
    design.templates[0].blocks.map(block=>block.fieldKey),
    ["credit_note_adjustment","wallet_credit_applied"]
  );
});

test("new default invoice designs keep item typography fixed while legacy tables retain auto-fit",()=>{
 const fresh=createDefaultInvoiceDesign().templates[0].blocks.find(block=>block.type==="items_table");
 assert.equal(fresh.autoFitText,false);
 const {sanitizeBlock}=require("../utils/invoiceDesign");
 const legacy=sanitizeBlock({id:"legacy-table",type:"items_table"});
 assert.equal(legacy.autoFitText,true);
});

test("invoice item table supports per-design columns and safely clamps its visual settings",()=>{
  const {sanitizeBlock}=require("../utils/invoiceDesign");
  const block=sanitizeBlock({
    id:"table-layout",type:"items_table",x:4,y:40,w:92,h:24,
    columns:[
      {key:"description",label:"Item / Description",width:36,visible:true},
      {key:"shortPcs",label:"Short pieces",width:9,visible:true},
      {key:"unsafeKey",label:"Injected",width:90,visible:true},
      {key:"amount",label:"Line total",width:18,visible:false}
    ],
    tableHeaderBackground:"#123456",tableHeaderColor:"#ffffff",
    tableRowBackground:"#ffffff",tableAlternateRowBackground:"#f1f5f9",
    tableBorderColor:"#334455",tableBorderWidth:8,tableCellPadding:24,
    alternateRows:false
  });
  assert.deepEqual(block.columns.map(column=>column.key),["description","shortPcs","amount"]);
  assert.equal(block.columns[0].label,"Item / Description");
  assert.equal(block.columns[0].width,36);
  assert.equal(block.columns[2].visible,false);
  assert.equal(block.tableHeaderBackground,"#123456");
  assert.equal(block.tableHeaderColor,"#ffffff");
  assert.equal(block.tableBorderWidth,3);
  assert.equal(block.tableCellPadding,10);
  assert.equal(block.alternateRows,false);
  assert.equal(block.autoFitText,true,"legacy tables keep their previous auto-fit behaviour");
  const fixed=sanitizeBlock({id:"fixed-table",type:"items_table",autoFitText:false});
  assert.equal(fixed.autoFitText,false,"the user's fixed-typography choice is persisted");
  const compact=sanitizeBlock({id:"compact-table",type:"items_table",autoFitText:true});
  assert.equal(compact.autoFitText,true,"compact auto-fit can be explicitly enabled");
  const unsafe=sanitizeBlock({id:"bad-table",type:"items_table",columns:[{key:"description"}],tableHeaderBackground:"url(javascript:alert(1))"});
  assert.equal(unsafe.tableHeaderBackground,"transparent");
});

test("older imported designs hide duplicated field labels while clean designs keep them",()=>{
  const owner="64b000000000000000000001";
  const importedUrl="/uploads/invoice-designs/"+owner+"-0123456789abcdef01234567.pdf";
  const imported=sanitizeInvoiceDesign({
    templates:[{id:"imported",background:{url:importedUrl,type:"pdf"},blocks:[
      {id:"invoice-number",type:"field",fieldKey:"invoice_no",label:"Invoice number",x:10,y:10,w:30,h:5}
    ]}]
  },owner);
  const clean=sanitizeInvoiceDesign({
    templates:[{id:"clean",background:{url:""},blocks:[
      {id:"invoice-number",type:"field",fieldKey:"invoice_no",label:"Invoice number",x:10,y:10,w:30,h:5}
    ]}]
  },owner);
  assert.equal(imported.templates[0].blocks[0].showLabel,false);
  assert.equal(clean.templates[0].blocks[0].showLabel,true);
});

test("invoice design rejects another owner's background and bounds layout values",()=>{
  const owner="64b000000000000000000001";
  const other="/uploads/invoice-designs/64b000000000000000000002-0123456789abcdef01234567.png";
  const design=sanitizeInvoiceDesign({
    enabled:true,templates:[{id:"test",background:{url:other},blocks:[
      {id:"x",type:"field",fieldKey:"invoice_no",x:500,y:-2,w:500,h:0,fontSize:999,color:"red"}
    ]}]
  },owner);
  const template=design.templates[0];
  assert.equal(template.background.url,"");
  assert.equal(template.blocks[0].x,97);
  assert.equal(template.blocks[0].y,0);
  assert.equal(template.blocks[0].w,3);
  assert.equal(template.blocks[0].h,2);
  assert.equal(template.blocks[0].fontSize,48);
  assert.equal(template.blocks[0].color,"#172335");
  assert.equal(template.blocks[0].showLabel,true);
});

test("invoice designs preserve professional element styling and safe imported images",()=>{
  const owner="64b000000000000000000001";
  const image="data:image/png;base64,"+"A".repeat(64);
  const design=sanitizeInvoiceDesign({
    enabled:true,
    templates:[{id:"custom",templateKey:"premium",background:{url:""},blocks:[
      {id:"accent",type:"shape",x:0,y:0,w:100,h:12,backgroundColor:"#172554",borderRadius:4},
      {id:"logo-image",type:"image",label:"Logo",imageUrl:image,imageFit:"cover",opacity:0.6,x:80,y:5,w:14,h:10},
      {id:"brand",type:"field",fieldKey:"company_name",label:"Business name",x:5,y:5,w:60,h:6,fontSize:19,fontFamily:"Georgia",italic:true,backgroundColor:"#ffffff",borderColor:"#1d4ed8",borderWidth:1,padding:2,showLabel:false}
    ]}]
  },owner);
  const blocks=design.templates[0].blocks;
  assert.equal(blocks.length,3);
  assert.equal(blocks[0].type,"shape");
  assert.equal(blocks[0].backgroundColor,"#172554");
  assert.equal(blocks[1].type,"image");
  assert.equal(blocks[1].imageUrl,image);
  assert.equal(blocks[1].imageFit,"cover");
  assert.equal(blocks[1].opacity,0.6);
  assert.equal(blocks[2].fontFamily,"Georgia");
  assert.equal(blocks[2].italic,true);
  assert.equal(blocks[2].borderWidth,1);
  assert.equal(blocks[2].showLabel,false);
});

test("invalid imported images and unsafe style values are rejected",()=>{
  const design=sanitizeInvoiceDesign({
    templates:[{id:"unsafe",blocks:[
      {id:"bad-image",type:"image",imageUrl:"https://example.com/logo.png",x:5,y:5,w:20,h:10},
      {id:"bad-shape",type:"shape",backgroundColor:"url(javascript:alert(1))",borderColor:"red",fontFamily:"Comic Sans MS",borderWidth:99,opacity:2,x:5,y:5,w:20,h:10}
    ]}]
  });
  assert.equal(design.templates[0].blocks.length,1);
  const shape=design.templates[0].blocks[0];
  assert.equal(shape.backgroundColor,"transparent");
  assert.equal(shape.borderColor,"#172335");
  assert.equal(shape.fontFamily,"Arial");
  assert.equal(shape.borderWidth,6);
  assert.equal(shape.opacity,1);
});

test("professional invoice design library contains distinct ready-to-use layouts",async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate,createBlankInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  assert.equal(INVOICE_DESIGN_PRESETS.length,15);
  const keys=INVOICE_DESIGN_PRESETS.map(preset=>preset.key);
  assert.equal(new Set(keys).size,15);
  assert.ok(keys.includes("embroidery-job-work"));
  const templates=keys.map(key=>createInvoiceDesignTemplate("tpl-"+key,key));
  assert.ok(templates.some(template=>template.blocks.some(block=>block.type==="shape")));
  assert.ok(templates.some(template=>template.pageSize==="A5"));
  assert.ok(templates.every(template=>template.blocks.some(block=>block.type==="items_table")));
  assert.equal(createBlankInvoiceDesignTemplate("blank").blocks.length,0);
});

test("every ready-made invoice template fits its own sample content and uses its full item-table width",async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const {getInvoiceTemplatePreviewData}=await import("../../frontend/src/utils/invoiceTemplatePreviewData.js");
  const {estimateInvoiceTextOverflow}=await import("../../frontend/src/utils/invoicePrintFit.js");

  assert.equal(INVOICE_DESIGN_PRESETS.length,15);
  for(const preset of INVOICE_DESIGN_PRESETS){
    const template=createInvoiceDesignTemplate("audit-"+preset.key,preset.key);
    const preview=getInvoiceTemplatePreviewData(preset.key);
    const itemTable=template.blocks.find(block=>block.type==="items_table"&&block.visible!==false);
    assert.ok(itemTable,preset.name+" must contain a visible item table");

    const visibleColumns=itemTable.columns.filter(column=>column.visible!==false);
    const visibleWidth=visibleColumns.reduce((sum,column)=>sum+Number(column.width||0),0);
    assert.ok(Math.abs(visibleWidth-100)<=0.1,
      preset.name+" visible item columns should fill exactly 100% (received "+visibleWidth+"%)");

    const textWarnings=estimateInvoiceTextOverflow(template.blocks,preview.fields,{
      pageSize:template.pageSize,
      orientation:template.orientation,
      printMargins:template.printMargins
    });
    assert.deepEqual(textWarnings,[],
      preset.name+" should fit its own preview text without any field or heading overflow");
  }
});

test("invoice backgrounds must match their declared file signatures",()=>{
  assert.equal(hasInvoiceBackgroundSignature(Buffer.from("%PDF-1.7"),"application/pdf"),true);
  assert.equal(hasInvoiceBackgroundSignature(Buffer.from("%PDX-1.7"),"application/pdf"),false);
  assert.equal(hasInvoiceBackgroundSignature(Buffer.from([137,80,78,71,13,10,26,10]),"image/png"),true);
  assert.equal(hasInvoiceBackgroundSignature(Buffer.from([255,216,255]),"image/jpeg"),true);
  assert.equal(hasInvoiceBackgroundSignature(Buffer.from("RIFFxxxxWEBP"),"image/webp"),true);
  assert.equal(hasInvoiceBackgroundSignature(Buffer.from("RIFFxxxxHTML"),"image/webp"),false);
});

test("long custom invoices continue on additional pages and repeat invoice header details",()=>{
  const template={
    pageSize:"A4",orientation:"portrait",
    blocks:[
      {id:"business",type:"field",fieldKey:"company_name",x:6,y:4,w:60,h:5,visible:true},
      {id:"invoice-number",type:"field",fieldKey:"invoice_no",x:6,y:12,w:60,h:4,visible:true},
      {id:"items",type:"items_table",x:6,y:43,w:88,h:33,visible:true},
      {id:"totals",type:"totals",x:61,y:78,w:33,h:15,visible:true},
      {id:"terms",type:"field",fieldKey:"terms",x:6,y:80,w:48,h:11,visible:true}
    ]
  };
  const rows=Array.from({length:25},(_,index)=>({orderName:"Product "+(index+1)}));
  const pages=buildInvoiceDesignPages(template,rows);
  assert.equal(pages.length,3);
  assert.deepEqual(pages.map(page=>page.rows.length),[9,8,8]);
  assert.deepEqual(pages.map(page=>page.pageNumber),[1,2,3]);
  assert.ok(pages.every(page=>page.blocks.some(block=>block.id==="business")));
  assert.ok(pages.every(page=>page.blocks.some(block=>block.id==="invoice-number")));
  assert.ok(pages.every(page=>page.blocks.some(block=>block.type==="items_table")));
  assert.equal(pages[0].blocks.some(block=>block.id==="totals"),false);
  assert.equal(pages[1].blocks.some(block=>block.id==="terms"),false);
  assert.equal(pages[2].blocks.some(block=>block.id==="totals"),true);
  assert.equal(pages[2].blocks.some(block=>block.id==="terms"),true);
  assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),Array.from({length:25},(_,index)=>index+1));
  pages.forEach((page,index)=>{
    assert.equal(page.firstItemNumber,page.rows[0].itemNumber);
    assert.equal(page.lastItemNumber,page.rows[page.rows.length-1].itemNumber);
    assert.equal(page.isContinuation,index>0);
    assert.equal(page.isFinalPage,index===pages.length-1);
    assert.equal(page.totalPages,pages.length);
  });
  const fillRatios=pages.map(page=>page.rowHeightTotalMm/page.itemCapacityMm);
  assert.ok(Math.max(...fillRatios)-Math.min(...fillRatios)<0.12,"item pages should have reasonably balanced printable-area utilization");
});

test("final-page row auto-fit avoids an unnecessary closing-only invoice page",()=>{
 const template={pageSize:"A4",orientation:"portrait",blocks:[
  {id:"items",type:"items_table",x:5,y:20,w:90,h:20,fontSize:8,tableCellPadding:4,autoFitText:true,visible:true,
   columns:[{key:"description",label:"Description",width:20,visible:true},{key:"amount",label:"Amount",width:80,visible:true}]},
  {id:"totals",type:"totals",x:65,y:35,w:30,h:8,visible:true}
 ]};
 const item={orderName:"premium embroidered fabric finishing instructions with custom measurements ".repeat(5),quantity:1,qtyUnit:"PCS",unitPrice:100,shortPcs:0};
 const pages=buildInvoiceDesignPages(template,[item]);
 assert.equal(pages.length,1,"a row that can be safely auto-fitted should share the final page with totals");
 const page=pages[0];
 assert.equal(page.closingOnly,false);
 assert.equal(page.rows.length,1);
 assert.equal(page.rows[0].finalPageAutoFitted,true);
 assert.equal(page.rows[0].autoFitted,true);
 assert.ok(page.rows[0].fontSize<8||page.rows[0].cellPaddingPx<4);
 assert.ok(page.rowHeightTotalMm<=page.itemCapacityMm+0.01);
 assert.ok(page.blocks.some(block=>block.id==="totals"));
 assert.equal(page.blocks.find(block=>block.id==="totals").y,35,"user-designed totals position must remain unchanged");
});

test("invoice pagination respects paper size and orientation and always keeps at least one row",()=>{
  const base={blocks:[{type:"items_table",x:5,y:10,w:90,h:25}]};
  assert.ok(getInvoiceRowsPerPage({...base,pageSize:"A5",orientation:"portrait"})<getInvoiceRowsPerPage({...base,pageSize:"A4",orientation:"portrait"}));
  assert.ok(getInvoiceRowsPerPage({...base,pageSize:"A4",orientation:"landscape"})<getInvoiceRowsPerPage({...base,pageSize:"A4",orientation:"portrait"}));
  assert.equal(getInvoiceRowsPerPage({pageSize:"A4",blocks:[{type:"items_table",h:2}]}),1);
});

test("single-page and empty-item invoices retain all visible design blocks",()=>{
  const template={pageSize:"A4",orientation:"portrait",blocks:[
    {id:"header",type:"field",fieldKey:"invoice_no",visible:true},
    {id:"items",type:"items_table",visible:true},
    {id:"totals",type:"totals",visible:true},
    {id:"hidden",type:"text",visible:false}
  ]};
  const single=buildInvoiceDesignPages(template,[{orderName:"One"}]);
  assert.equal(single.length,1);
  assert.deepEqual(single[0].blocks.map(block=>block.id),["header","items","totals"]);
  const empty=buildInvoiceDesignPages(template,[]);
  assert.equal(empty.length,1);
  assert.equal(empty[0].rows.length,0);
  assert.deepEqual(empty[0].blocks.map(block=>block.id),["header","items","totals"]);
});

test("legacy invoice template renders major Indian scripts with safe script-specific font runs",async()=>{
 const html=await ejs.renderFile(path.join(__dirname,"../public/invoiceTable.ejs"),{
  useCustomDesign:false,
  invoiceConfig:{
   invoiceTitle:"ગુજરાતી TAX INVOICE",
   accentColor:"#172335",
   header:{showHeaderTitle:true,showCompanyName:true,showGST:true,showPhones:false,showAddress:true},
   receiver:{showName:true,showAddress:true,showMobile:false,showState:true,showGSTIN:false},
   invoiceDetails:{showChallan:false,showInvoiceNo:true,showInvoiceDate:true,showDueDate:false,showPaymentTerms:false,showEwayBill:false},
   summary:{showDiscount:false,showTax:false,showRoundOff:false,showBankDetails:true,showTerms:false,showWebCredit:false},
   itemColumns:[
    {key:"sr",label:"#",visible:true,order:0,width:8},
    {key:"description",label:"વસ્તુ / विवरण",visible:true,order:1,width:70},
    {key:"amount",label:"Amount",visible:true,order:2,width:22}
   ]
  },
  profileLogoUrl:"",
  profileHeaderTitle:"GST બિલ",
  profileCompanyName:"સુરત કપડાં ઘર",
  profileCompanyAddress:"રિંગ રોડ, સુરત",
  profileEmailAddress:"billing@example.in",
  profileWebsite:"",
  profilePhoneNumber1:"9876543210",
  profilePhoneNumber2:"",
  profileGstNumber:"24ABCDE1234F1Z5",
  profilePanNumber:"",
  profileBankName:"ગુજરાતી બેંક",
  profileAccountNo:"123456",
  profileBranchName:"સુરત મુખ્ય શાખા",
  profileIfsc:"EXAMPLE0001",
  clientChallanNumber:"",
  clientCompanyName:"श्री गणेश ट्रेडर्स",
  clientAddress:"મહિધરપુરા, સુરત",
  clientPhoneNumber:"",
  clientGstNumber:"",
  clientState:"ગુજરાત",
  orderNumber:"INV-LEGACY-001",
  createdAt:"16/12/2026",
  dueDate:"",
  paymentTerm:"",
  ewayBillNo:"",
  subOrders:[{
   orderName:"বাংলাગુજરાતીதமிழ்తెలుగు / ગુજરાતી\u1AB0தமிழ் / INV-101 ABC / કોટન કાપડ / सूती कपड़ा / ଓଡ଼ିଆ ପୋଷାକ ବିବରଣୀ / বাংলা চালান বিবরণ / ਪੰਜਾਬੀ ਵੇਰਵਾ / தமிழ் விவரம் / తెలుగు వివరాలు / ಕನ್ನಡ ವಿವರಗಳು / മലയാളം വിശദാംശങ്ങൾ / සිංහල විස්තර <script>invoice-xss-probe</script> & \"quoted\" 'single' / क्‍ष / क्‌ष / ક્‍ષ / ક્‌ષ",
   designNumber:"डिज़ाइन-01",
   hsnCode:"5208",
   quantity:2,
   qtyUnit:"PCS",
   unitPrice:100
  }],
  orderDisRate:0,
  orderSubTotal:200,
  orderDiscountAmount:0,
  orderTotalCost:200,
  orderTax:0,
  orderTaxAmount:0,
  orderIgstTax:0,
  orderIgstTaxAmount:0,
  orderFinalRevenue:200,
  orderFinalRevenueRoundOff:0,
  orderFinalRevenueAfterRoundOff:200,
  orderFinalRevenueInWords:"Two hundred only"
 });
 assert.match(html,/lang="gu" class="invoice-script-gu"/,
  "Gujarati legacy invoice content must use an explicit language and font run");
 assert.match(html,/lang="or" class="invoice-script-or"/,
  "Odia legacy invoice content must use an explicit language and font run");
 assert.match(html,/Noto Sans Oriya/,
  "Odia invoice text must request an Odia-specific font before generic fallback");
 assert.match(html,/lang="hi" class="invoice-script-hi"/,
  "Devanagari legacy invoice content must use an explicit language and font run");
 assert.match(html,/lang="bn" class="invoice-script-bn"/);
 assert.match(html,/class="invoice-script-bn" style="[^"]*">বাংলা<\/span><span lang="gu" class="invoice-script-gu" style="[^"]*">ગુજરાતી<\/span><span lang="ta" class="invoice-script-ta" style="[^"]*">தமிழ்<\/span><span lang="te" class="invoice-script-te" style="[^"]*">తెలుగు<\/span>/,
  "adjacent Bengali, Gujarati, Tamil and Telugu text must each retain a separate script font run");
 const extendedCombiningMark=String.fromCodePoint(0x1AB0);
 assert.ok(html.includes(">ગુજરાતી"+extendedCombiningMark+"</span><span lang=\"ta\" class=\"invoice-script-ta\""),
  "a combining mark outside the Gujarati Unicode block must stay with the preceding Gujarati grapheme");
 assert.ok(html.includes("</span> / INV-101 ABC / <span lang=\"gu\""),
  "Latin invoice identifiers and punctuation must remain outside Indic script-specific font runs");
 assert.match(html,/Noto Sans Bengali/);
 assert.match(html,/lang="pa" class="invoice-script-pa"/);
 assert.match(html,/lang="ta" class="invoice-script-ta"/);
 assert.match(html,/lang="te" class="invoice-script-te"/);
 assert.match(html,/lang="kn" class="invoice-script-kn"/);
 assert.match(html,/lang="ml" class="invoice-script-ml"/);
 assert.match(html,/lang="si" class="invoice-script-si"/);
 assert.ok(html.includes(">સુરત</span>"));
 assert.ok(html.includes(">श्री</span>"));
 assert.ok(html.includes(">सूती</span>"));
 assert.ok(html.includes(">कपड़ा</span>"));
 assert.ok(html.includes(">क्‍ष</span>"),
  "Devanagari ZWJ conjuncts must remain inside one font run");
 assert.ok(html.includes(">क्‌ष</span>"),
  "Devanagari ZWNJ conjuncts must remain inside one font run");
 assert.ok(html.includes(">ક્‍ષ</span>"),
  "Gujarati ZWJ conjuncts must remain inside one font run");
 assert.ok(html.includes(">ક્‌ષ</span>"),
  "Gujarati ZWNJ conjuncts must remain inside one font run");
 assert.ok(html.includes(">કોટન</span>"));
 assert.ok(html.includes(">विवरण</span>"));
 assert.ok(html.includes(">વસ્તુ</span>"));
 assert.ok(html.includes(">ଓଡ଼ିଆ</span>"));
 assert.ok(html.includes(">বাংলা</span>"));
 assert.ok(html.includes(">ਪੰਜਾਬੀ</span>"));
 assert.ok(html.includes(">தமிழ்</span>"));
 assert.ok(html.includes(">తెలుగు</span>"));
 assert.ok(html.includes(">ಕನ್ನಡ</span>"));
 assert.ok(html.includes(">മലയാളം</span>"));
 assert.ok(html.includes(">සිංහල</span>"));
 assert.ok(html.includes(">ପୋଷାକ</span>"));
 assert.ok(html.includes(">ବିବରଣୀ</span>"));
 assert.ok(html.includes(">ગુજરાતી</span>"));
 assert.ok(html.includes(">બેંક</span>"));
 assert.ok(html.includes("&lt;script&gt;invoice-xss-probe&lt;/script&gt;"),
  "customer-provided HTML in an item description must be rendered as visible text");
 assert.ok(html.includes("&amp; &quot;quoted&quot; &#39;single&#39;"),
  "ampersands and both quote types must be escaped without losing visible text");
 assert.equal(html.includes("<script>invoice-xss-probe</script>"),false,
  "customer-provided item text must never become executable markup");
});

test("custom and legacy invoice print template compiles as valid EJS",()=>{
  const templatePath=path.join(__dirname,"../public/invoiceTable.ejs");
  assert.doesNotThrow(()=>ejs.compile(fs.readFileSync(templatePath,"utf8")));
});

test("actual print template renders the in-session design and saved invoice rows",async()=>{
  const template={
    id:"in-session-preview",name:"Preview design",pageSize:"A4",orientation:"portrait",
    background:{
      url:"/uploads/invoice-designs/64b000000000000000000001-0123456789abcdef01234567.pdf",
      type:"pdf",pageNumber:4,pageCount:5,pageCountKnown:true,locked:true,visible:true
    },
    blocks:[
      {id:"accent-band",type:"shape",label:"",x:0,y:0,w:100,h:3,backgroundColor:"#172554",borderWidth:0,visible:true},
      {id:"imported-mark",type:"image",label:"Imported mark",imageUrl:"data:image/png;base64,AAAA",x:88,y:4,w:8,h:8,visible:true},
      {id:"invoice-no",type:"field",fieldKey:"invoice_no",label:"Invoice number",showLabel:false,x:8,y:10,w:45,h:6,fontSize:12,bold:true,align:"left",color:"#172335",visible:true},
      {id:"credit-note-adjustment",type:"field",fieldKey:"credit_note_adjustment",label:"Credit Note adjustments applied",showLabel:false,x:8,y:17,w:40,h:4,fontSize:8,visible:true},
      {id:"wallet-credit",type:"field",fieldKey:"wallet_credit_applied",label:"Customer wallet credit applied",showLabel:false,x:52,y:17,w:42,h:4,fontSize:8,visible:true},
      {id:"items-caption",type:"text",text:"વસ્તુની વિગતો <script>caption-xss-probe</script>",label:"Item details",x:5,y:21,w:90,h:3,fontSize:9,fontFamily:"Noto Sans Gujarati",bold:true,align:"left",color:"#172335",visible:true},
      {id:"items",type:"items_table",x:6,y:24,w:88,h:42,fontSize:8,fontFamily:"Latha",visible:true},
      {id:"unsafe-font",type:"text",text:"ગુજરાતી unsafe preview",x:6,y:95,w:40,h:4,fontSize:8,fontFamily:"Arial; color:red; background-image:url(javascript:alert(1))",visible:true},
      {id:"notes-grid",type:"blank_table",x:6,y:67,w:45,h:5,fontSize:8,fontFamily:"Shruti",visible:true,
        tableColumns:[{id:"gujarati-heading",label:"નોંધ",width:50},{id:"hindi-heading",label:"टिप्पणी",width:50}],
        tableRows:[["સૂતી કાપડ","ध्यान से रखें"]]},
      {id:"totals",type:"totals",x:62,y:72,w:32,h:20,fontSize:9,visible:true}
    ]
  };
  const invoicePages=buildInvoiceDesignPages(template,[{orderName:"કાપડ Cotton fabric தமிழ்",qtyUnit:"PCS",quantity:2,unitPrice:500}]);
  invoicePages[0].blocks.push({
    id:"unsafe-css-preview",type:"text",label:"Unsafe CSS preview",text:"CSS injection probe",
    x:"6%;position:fixed;left:0",y:"7;z-index:9999",w:"40;display:none",h:"4;background-image:url(javascript:alert(1))",
    fontSize:"8;color:red",fontFamily:"Arial",align:"left;background-image:url(javascript:alert(1))",
    lineHeight:"1.2;display:none",letterSpacing:"0;color:red",textDecoration:"none;background-image:url(javascript:alert(1))",
    textTransform:"none;position:fixed",color:"#123456;position:fixed",backgroundColor:"#ffffff;background-image:url(javascript:alert(1))",
    borderColor:"#ffffff;position:fixed",borderWidth:"1;z-index:999",borderRadius:"1;display:none",
    padding:"1;background-image:url(javascript:alert(1))",opacity:"1;display:none",visible:true
  });
  invoicePages[0].blocks.push({
    id:"unsafe-table",type:"blank_table",label:"Unsafe table preview",
    x:6,y:67,w:45,h:5,fontSize:8,fontFamily:"Arial",align:"left;color:red",
    tableColumns:[{id:"unsafe-col",label:"Safe cell",width:100}],tableRows:[["Value"]],
    tableHeaderBackground:"#ffffff;background-image:url(javascript:alert(1))",
    tableHeaderColor:"#000000;color:red",tableBorderColor:"#123456;position:fixed",
    tableBorderWidth:"1;display:none",tableCellPadding:"4;z-index:999",
    tableAlternateRowBackground:"#ffffff;background-image:url(javascript:alert(1))",
    tableRowBackground:"#f0f0f0;position:fixed",visible:true
  });
  invoicePages[0].blocks.push({
    id:"unsafe-image",type:"image",label:"Unsafe image",imageUrl:"javascript:alert(1)",
    imageFit:"cover;position:fixed",x:6,y:88,w:10,h:6,visible:true
  });
  invoicePages[0].totalPages=2;
  invoicePages[0].isContinuation=true;
  const html=await ejs.renderFile(path.join(__dirname,"../public/invoiceTable.ejs"),{
    invoiceConfig:{
      invoiceTitle:"TAX INVOICE",pageSize:"A4",accentColor:"#172335",
      itemColumns:[{key:"sr",label:"#",width:8,visible:true,order:0},{key:"description",label:"વસ્તુ / विवरण",width:52,visible:true,order:1},{key:"amount",label:"Amount",width:20,visible:true,order:2}],
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    },
    invoicePages,
    profileLogoUrl:"",publicUploadBaseUrl:"",
    profileHeaderTitle:"Invoice",profileCompanyName:"Example Business",profileCompanyAddress:"Surat",
    profileEmailAddress:"",profileWebsite:"",profilePhoneNumber1:"9876543210",profilePhoneNumber2:"",
    profileGstNumber:"",profilePanNumber:"",profileBankName:"Example Bank",profileAccountNo:"123456",
    profileBranchName:"Surat",profileIfsc:"EXAMPLE0001",
    clientChallanNumber:"",clientCompanyName:"Example Customer",clientAddress:"Ring Road",
    clientPhoneNumber:"",clientGstNumber:"",clientState:"Gujarat",
    orderNumber:"INV-PREVIEW-001",createdAt:"18/11/2026",dueDate:"18/12/2026",
    paymentTerm:"30",ewayBillNo:"N/A",
    subOrders:[{orderName:"Cotton fabric தமிழ்",qtyUnit:"PCS",quantity:2,unitPrice:500}],
    orderPaidAmount:0,orderTotalCost:1000,orderSubTotal:1000,orderDisRate:0,orderDiscountAmount:0,
    orderTax:9,orderTaxAmount:90,orderIgstTax:0,orderIgstTaxAmount:0,orderFinalRevenue:1180,
    orderFinalRevenueRoundOff:0,orderFinalRevenueAfterRoundOff:1180,orderFinalRevenueInWords:"One thousand one hundred eighty only",
    paymentStatus:"Partial",dueAmount:980,creditAppliedAmount:75,customerCreditAppliedAmount:125,payments:[]
  });
  assert.match(html,/INV-PREVIEW-001/);
  assert.ok(html.includes("0123456789abcdef01234567.pdf#page=4"));
  assert.doesNotMatch(html,/Invoice number:/);
  assert.match(html,/Cotton fabric/);
  assert.ok(html.includes("font-family:'Noto Sans Gujarati','Shruti','Nirmala UI'"),
    "custom text blocks must retain their selected Gujarati-capable font before safe fallbacks");
  assert.ok(html.includes("font-family:'Latha','Noto Sans Tamil','Nirmala UI','Noto Sans'"),
    "item-table cells must use Latha for Tamil and preserve a Tamil-specific fallback");
  assert.ok(html.includes("class=\"invoice-script-latin\" style=\"font-family:Arial,Helvetica,'Noto Sans',sans-serif\"")&&html.includes("Cotton fabric"),
    "Latin item identifiers must use a dependable Latin font when a script-only font is selected");
  assert.ok(html.includes("font-family:'Shruti','Noto Sans Gujarati','Nirmala UI'"),
    "blank-table Gujarati values must respect the selected Gujarati-capable font");
  assert.ok(html.includes("font-family:'Noto Sans Devanagari','Nirmala UI','Noto Sans'"),
    "a Gujarati-only font must not override Devanagari fallback selection");
  const unsafeFontBlock=html.match(/<div class="design-block" data-block-id="unsafe-font"[^>]*style="([^"]*)"/);
  assert.ok(unsafeFontBlock,"the hostile preview block must still render as ordinary invoice content");
  const unsafeCssBlock=html.match(/<div class="design-block" data-block-id="unsafe-css-preview"[^>]*style="([^"]*)"/);
  assert.ok(unsafeCssBlock,"the unsaved preview CSS block must still render as ordinary content");
  assert.match(unsafeCssBlock[1],/left:6%;top:6%;width:30%;height:5%;/);
  assert.ok(unsafeCssBlock[1].includes("font-size:10px")&&unsafeCssBlock[1].includes("font-family:Arial,"),
    "an invalid preview font size must use the default size and a safe allow-listed font");
  assert.match(unsafeCssBlock[1],/text-align:left;line-height:1.25;letter-spacing:0px;text-decoration:none;text-transform:none/);
  assert.match(unsafeCssBlock[1],/color:#172335;background-color:transparent;border:0px solid #d8e0e9/);
  assert.match(unsafeCssBlock[1],/border-radius:0px;padding:1px;opacity:1/);
  assert.doesNotMatch(unsafeCssBlock[1],/position:fixed|z-index:999|background-image|display:none|color:red|javascript:/i,
    "untrusted geometry, typography and colors must not inject additional CSS declarations");
  const unsafeTableBlock=html.match(/<div class="design-block" data-block-id="unsafe-table"[^>]*>[\s\S]*?<\/div>/);
  assert.ok(unsafeTableBlock,"the unsaved table style block must still render");
  assert.doesNotMatch(unsafeTableBlock[0],/background-image|position:fixed|color:red|display:none|z-index:999|javascript:/i,
    "table background, border, padding and text alignment must be constrained before CSS rendering");
  assert.ok(html.includes('data-block-id="unsafe-image"'),
    "the unsaved image block must remain in the rendered preview");
  assert.ok(html.includes('src="" alt="Unsafe image" style="display:block;width:100%;height:100%;object-fit:contain">'),
    "untrusted image URLs and fit values must fall back to a harmless empty source and contain fit");
  assert.match(unsafeFontBlock[1],/font-family:Arial,&quot;Noto Sans Bengali&quot;/,
    "an unsupported preview font must use the safe Arial fallback and normal Indic fallback stack");
  assert.doesNotMatch(unsafeFontBlock[1],/color:red|background-image|javascript:/i,
    "a hostile font name must not escape into the block inline CSS");
  assert.match(html,/class="invoice-script-gu" style="font-family:'Noto Sans Gujarati'/,
    "a hostile block font must not override the safe Gujarati script font fallback");

  assert.ok(html.includes('font-family:Arial,&quot;Noto Sans Bengali&quot;,&quot;Noto Sans Gurmukhi&quot;,&quot;Noto Sans Gujarati&quot;,&quot;Noto Sans Oriya&quot;,&quot;Noto Sans Tamil&quot;,&quot;Noto Sans Telugu&quot;,&quot;Noto Sans Kannada&quot;,&quot;Noto Sans Malayalam&quot;,&quot;Noto Sans Sinhala&quot;,&quot;Noto Sans Devanagari&quot;'),
    "custom design blocks must offer a matching fallback for all supported Indic scripts");
  assert.match(html,/class="design-item-caption-title"><span lang="gu" class="invoice-script-gu"/,
    "continuation captions must use the script-aware Gujarati text renderer");
  assert.ok(html.includes(">વસ્તુની</span> <span lang=\"gu\" class=\"invoice-script-gu\""));
  assert.ok(html.includes(">વિગતો</span>"));
  assert.ok(html.includes("· CONTINUED</span>"),
    "the continuation marker must remain in the same caption after the rendered Indic text");
  assert.ok(html.includes("&lt;script&gt;caption-xss-probe&lt;/script&gt;"),
    "caption content must be HTML-escaped while preserving visible text");
  assert.equal(html.includes("<script>caption-xss-probe</script>"),false,
    "caption text must never become executable HTML");
  assert.match(html,/lang="gu" class="invoice-script-gu"/,
    "Gujarati table headings and values use the script-aware font span");
  assert.match(html,/lang="hi" class="invoice-script-hi"/,
    "Devanagari blank-table headings and values use the script-aware font span");
  assert.ok(html.includes(">સૂતી</span>"));
  assert.ok(html.includes(">કાપડ</span>"));
  assert.ok(html.includes(">ध्यान</span>"));
  assert.ok(html.includes(">से</span>"));
  assert.ok(html.includes(">रखें</span>"));
  assert.match(html,/height:9\.00mm/);
  assert.match(html,/data-page-header-height-estimate-mm="[0-9]+\.[0-9]{2}"/);
  assert.match(html,/1000\.00/);
  assert.match(html,/left:8%;top:10%;width:45%;height:6%/);
  assert.match(html,/background-color:#172554/);
  assert.match(html,/data:image\/png;base64,AAAA/);
  assert.match(html,/Invoice total/);
  assert.match(html,/Credit Note adjustments applied/);
  assert.match(html,/Customer wallet credit applied/);
  assert.match(html,/₹ 75\.00/);
  assert.match(html,/₹ 125\.00/);
  assert.match(html,/Due/);
  assert.match(html,/980\.00/);
});

test("real invoice preview maps saved business, customer, item and financial data without changing the invoice",()=>{
  const order={
    _id:"64b000000000000000000010",
    orderNumber:"INV-2026-018",
    orderDate:"2026-11-18T10:00:00.000Z",
    paymentTerms:"30",
    companyName:"Sample Customer Pvt Ltd",
    Address:"Ring Road, Surat",
    State:"Gujarat",
    stateCode:"24",
    gstNumber:"24ABCDE1234F1Z5",
    challanNumber:"CH-018",
    discountRate:10,
    discountAmount:100,
    totalCost:900,
    taxPercentage:18,
    taxAmount:162,
    finalRevenue:1062,
    roundOffFinalRevenue:1062,
    totalAmount:1062,
    paidAmount:400,
    creditAppliedAmount:25,
    customerCreditAppliedAmount:50,
    dueAmount:587,
    subOrders:[{
      orderName:"Cotton Fabric",designNumber:"CF-18",hsnCode:5208,
      quantity:10,qtyUnit:"PCS",unitPrice:100,shortPcs:0
    }]
  };
  const before=JSON.stringify(order);
  const preview=buildInvoicePrintPreview({
    order,
    profile:{
      companyName:"Bhanderi Textiles",companyAddress:"Market Yard",
      city:"Surat",state:"Gujarat",pinCode:395002,country:"India",
      gstin:"24ABCDE1234F1Z5",stateCode:24,phoneNumber1:"9876543210",
      emailAddress:"sales@example.com",bankName:"Sample Bank",accountNo:"123456",
      branchName:"Surat",ifsc:"BANK0001"
    },
    client:{name:"Customer Contact",phone:"9876500000",address:"Client Address",state:"Gujarat"},
    invoiceConfig:{invoiceTitle:"TAX INVOICE",itemColumns:[
      {key:"sr",label:"#",visible:true,order:0,width:5},
      {key:"description",label:"Product",visible:true,order:1,width:30},
      {key:"amount",label:"Amount",visible:true,order:2,width:15}
    ]},
    ownerId:"64b000000000000000000001"
  });
  assert.equal(preview.fields.company_name,"Bhanderi Textiles");
  assert.equal(preview.fields.customer_name,"Sample Customer Pvt Ltd");
  assert.equal(preview.fields.invoice_no,"INV-2026-018");
  assert.equal(preview.fields.customer_phone,"9876500000");
  assert.equal(preview.fields.subtotal,"₹ 1000.00");
  assert.equal(preview.fields.cgst,"₹ 81.00");
  assert.equal(preview.fields.sgst,"₹ 81.00");
  assert.equal(preview.fields.grand_total,"₹ 1062.00");
  assert.equal(preview.fields.amount_paid,"₹ 400.00");
  assert.equal(preview.fields.credit_note_adjustment,"₹ 25.00");
  assert.equal(preview.fields.wallet_credit_applied,"₹ 50.00");
  assert.equal(preview.fields.balance_due,"₹ 587.00");
  assert.equal(preview.items[0].description,"Cotton Fabric");
  assert.equal(preview.items[0].amount,"1000.00");
  assert.deepEqual(preview.itemColumns.map(column=>column.key),["sr","description","amount"]);
  assert.equal(JSON.stringify(order),before);
});

test("real invoice preview calculates interstate tax consistently with the invoice print route",()=>{
  const preview=buildInvoicePrintPreview({
    order:{orderDate:"2026-11-18",stateCode:"24",paymentTerms:"Advance",taxAmount:180,totalCost:1000,discountAmount:0,finalRevenue:1180,totalAmount:1180,roundOffFinalRevenue:1180,dueAmount:1180,subOrders:[]},
    profile:{companyName:"Business",stateCode:27,bankName:"Bank"},
    invoiceConfig:{invoiceTitle:"TAX INVOICE"},
    ownerId:"64b000000000000000000001"
  });
  assert.equal(preview.fields.cgst,"₹ 0.00");
  assert.equal(preview.fields.sgst,"₹ 0.00");
  assert.equal(preview.fields.igst,"₹ 180.00");
  assert.equal(preview.fields.payment_terms,"Advance");
  assert.equal(preview.fields.balance_due,"₹ 1180.00");
});


test("invoice layout analysis detects fixable overflow and safe corrections",async()=>{const {analyzeInvoiceLayout,applySafeInvoiceLayoutFixes}=await import("../../frontend/src/utils/invoiceLayoutQuality.js");const blocks=[{id:"off",type:"field",x:96,y:95,w:8,h:8,visible:true},{id:"table",type:"items_table",x:5,y:30,w:90,h:30,visible:true,columns:[{key:"a",width:70,visible:true},{key:"b",width:60,visible:true}]},{id:"overlap",type:"field",x:6,y:30,w:20,h:10,visible:true}];const warnings=analyzeInvoiceLayout(blocks,[]);assert.ok(warnings.some(w=>w.title==="Element outside page"&&w.fixable));assert.ok(warnings.some(w=>w.title==="Item table columns exceed 100%"&&w.fixable));assert.ok(warnings.some(w=>w.title==="Possible element overlap"&&!w.fixable));const fixed=applySafeInvoiceLayoutFixes(blocks,[]);assert.equal(fixed.changed,true);assert.ok(fixed.blocks[0].x+fixed.blocks[0].w<=100);assert.ok(fixed.blocks[0].y+fixed.blocks[0].h<=100);assert.ok(fixed.blocks[1].columns.reduce((s,c)=>s+c.width,0)<=100.0001);});
test("combined layout fix previews deep-clone the saved design and skip stale suggestions",async()=>{
 const {buildInvoiceLayoutOptimizationPlanPreview}=await import("../../frontend/src/utils/invoiceLayoutQuality.js");
 const blocks=[
  {id:"off-page",type:"field",x:96,y:95,w:8,h:8,visible:true,
   style:{color:"#123456",fontWeight:700},metadata:{labels:["business name"],flags:{locked:false}}},
  {id:"stale",type:"field",x:6,y:50,w:15,h:8,visible:true,
   style:{color:"#abcdef",fontSize:11}}
 ];
 const suggestions=[
  {id:"safe-move",blockId:"off-page",action:"move-inside-page",
   expected:{x:96,y:95,w:8,h:8},next:{x:90,y:90},title:"Move inside paper"},
  {id:"stale-move",blockId:"stale",action:"move-inside-page",
   expected:{x:7,y:50,w:15,h:8},next:{x:5,y:60},title:"Stale move"}
 ];
 const context={templateId:"invoice-a5",pageSize:"A5",orientation:"landscape",
  printMargins:{top:8,right:8,bottom:8,left:8},background:{visible:true,url:"reference.png"}};
 const sourceSnapshot=JSON.stringify(blocks);
 const suggestionSnapshot=JSON.stringify(suggestions);
 const contextSnapshot=JSON.stringify(context);

 const preview=buildInvoiceLayoutOptimizationPlanPreview(blocks,suggestions,[],context);
 assert.ok(preview);
 assert.equal(preview.appliedCount,1);
 assert.equal(preview.skippedCount,1);
 assert.deepEqual(preview.changes.map(change=>change.id),["safe-move"]);
 assert.deepEqual(preview.blocks.map(block=>({id:block.id,x:block.x,y:block.y})),[
  {id:"off-page",x:90,y:90},
  {id:"stale",x:6,y:50}
 ]);
 assert.equal(preview.baseSnapshot,sourceSnapshot);
 assert.equal(preview.suggestionsSnapshot,suggestionSnapshot);
 assert.equal(preview.contextSnapshot,contextSnapshot);

 assert.equal(JSON.stringify(blocks),sourceSnapshot,
  "building a preview must not move or otherwise mutate active design blocks");
 assert.notEqual(preview.blocks[0],blocks[0],
  "proposed blocks must not share their parent object with the live design");
 assert.notEqual(preview.blocks[0].style,blocks[0].style,
  "nested styling must also be isolated from the live design");
 assert.notEqual(preview.blocks[0].metadata,blocks[0].metadata);
 assert.notEqual(preview.blocks[0].metadata.flags,blocks[0].metadata.flags);

 preview.blocks[0].style.color="#ff0000";
 preview.blocks[0].metadata.labels.push("preview only");
 preview.blocks[0].metadata.flags.locked=true;
 assert.equal(blocks[0].style.color,"#123456",
  "changing preview styling must not change the saved design");
 assert.deepEqual(blocks[0].metadata,{labels:["business name"],flags:{locked:false}},
  "changing nested preview metadata must not leak into the saved design");
 assert.equal(JSON.stringify(blocks.slice(1)),JSON.stringify([
  {id:"stale",type:"field",x:6,y:50,w:15,h:8,visible:true,
   style:{color:"#abcdef",fontSize:11}}
 ]),"a stale suggestion must be skipped without a partial source mutation");
});

test("safe invoice layout corrections leave overlap-only and hidden elements unchanged",async()=>{const {applySafeInvoiceLayoutFixes}=await import("../../frontend/src/utils/invoiceLayoutQuality.js");const blocks=[{id:"a",type:"field",x:5,y:5,w:20,h:10,visible:true},{id:"b",type:"field",x:10,y:8,w:20,h:10,visible:true},{id:"hidden",type:"field",x:120,y:120,w:20,h:20,visible:false}];assert.deepEqual(applySafeInvoiceLayoutFixes(blocks,[]).blocks,blocks);});

test("invoice print margins are sanitized, persisted and reflected by the print renderer",async()=>{
 const sanitized=sanitizeInvoiceDesign({templates:[{id:"margin",pageSize:"A5",orientation:"landscape",printMargins:{top:8,right:30,bottom:-4,left:"5"},blocks:[
  {id:"blank-notes",type:"blank_table",label:"Notes table",x:5,y:54,w:90,h:18,
   tableColumns:[{id:"material",label:"Material",width:60},{id:"notes",label:"Notes",width:40}],
   tableRows:[["Cotton fabric","Check stitching"]],tableHeaderBackground:"#123456",tableHeaderColor:"#ffffff",tableBorderColor:"#abcdef"},
  {id:"custom-note",type:"text",label:"Handling note",text:"Handle with care",x:5,y:76,w:90,h:5,
   lineHeight:1.8,letterSpacing:2.5,textDecoration:"underline",textTransform:"uppercase",verticalAlign:"middle"}
 ]}]});
 assert.deepEqual(sanitized.templates[0].printMargins,{top:8,right:25,bottom:0,left:5});
 const template=sanitized.templates[0];
 const html=await ejs.renderFile(path.join(__dirname,"../public/invoiceTable.ejs"),{
  invoiceConfig:{invoiceTitle:"TAX INVOICE",pageSize:"A4",accentColor:"#172335",itemColumns:[],design:{enabled:true,activeTemplateId:"margin",templates:[template]}},
  invoicePages:[{pageNumber:1,totalPages:1,blocks:template.blocks,rows:[]}],profileLogoUrl:"",publicUploadBaseUrl:"",
  profileHeaderTitle:"Invoice",profileCompanyName:"Example",profileCompanyAddress:"Surat",profileEmailAddress:"",profileWebsite:"",
  profilePhoneNumber1:"",profilePhoneNumber2:"",profileGstNumber:"",profilePanNumber:"",profileBankName:"",profileAccountNo:"",
  profileBranchName:"",profileIfsc:"",clientChallanNumber:"",clientCompanyName:"Customer",clientAddress:"Address",
  clientPhoneNumber:"",clientGstNumber:"",clientState:"Gujarat",orderNumber:"INV-MARGIN",createdAt:"",dueDate:"",
  paymentTerm:"",ewayBillNo:"",subOrders:[],orderPaidAmount:0,orderTotalCost:0,orderSubTotal:0,orderDisRate:0,
  orderDiscountAmount:0,orderTax:0,orderTaxAmount:0,orderIgstTax:0,orderIgstTaxAmount:0,orderFinalRevenue:0,
  orderFinalRevenueRoundOff:0,orderFinalRevenueAfterRoundOff:0,orderFinalRevenueInWords:"",paymentStatus:"Unpaid",dueAmount:0,
  creditAppliedAmount:0,payments:[]
 });
 assert.match(html,/size: A5 landscape/);

 assert.match(html,/class="design-blank-table"/);
 assert.ok(html.includes(">Material</th>"));
 assert.ok(html.includes(">Cotton fabric</span>"));
 assert.match(html,/text-decoration:underline/);
 assert.match(html,/text-transform:uppercase/);
 assert.match(html,/line-height:1\.8/);
 assert.match(html,/letter-spacing:2\.5px/);
 assert.match(html,/top:8mm;right:25mm;bottom:0mm;left:5mm/);
});
test("print pagination accounts for reduced printable height from top and bottom margins",()=>{
 const base={pageSize:"A4",orientation:"portrait",blocks:[{type:"items_table",x:5,y:10,w:90,h:33}]};
 const baseCapacity=getInvoiceRowsPerPage(base);
 const marginCapacity=getInvoiceRowsPerPage({...base,printMargins:{top:20,bottom:20}});
 assert.ok(marginCapacity<baseCapacity);
 const rows=Array.from({length:30},(_,index)=>({orderName:"Item "+index}));
 const pages=buildInvoiceDesignPages({...base,printMargins:{top:20,bottom:20}},rows);
 assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),Array.from({length:30},(_,index)=>index+1));
});
test("print geometry validates A4 and A5 landscape printable dimensions",async()=>{
 const {getInvoicePrintGeometry}=await import("../../frontend/src/utils/invoicePrintFit.js");
 const a4=getInvoicePrintGeometry("A4","portrait",{top:10,right:5,bottom:10,left:5});
 const a5=getInvoicePrintGeometry("A5","landscape",{top:5,right:5,bottom:5,left:5});
 assert.deepEqual([a4.widthMm,a4.heightMm,a4.contentWidthMm,a4.contentHeightMm],[210,297,200,277]);
 assert.deepEqual([a5.widthMm,a5.heightMm,a5.contentWidthMm,a5.contentHeightMm],[210,148,200,138]);
});
test("invoice text fit check warns when field content exceeds its estimated printable box",async()=>{
 const {estimateInvoiceTextOverflow}=await import("../../frontend/src/utils/invoicePrintFit.js");
 const warnings=estimateInvoiceTextOverflow([{id:"address",type:"field",fieldKey:"customer_address",label:"Customer address",showLabel:true,x:0,y:0,w:8,h:2,fontSize:12,padding:1,visible:true}],{customer_address:"A very long billing address with multiple words that cannot fit in a tiny field."},{pageSize:"A5",orientation:"portrait"});
 assert.equal(warnings.length,1);
 assert.equal(warnings[0].title,"Text may overflow its box");
});

test("safe table width correction also freezes inherited defaults into a valid design-specific fit",async()=>{
 const {applySafeInvoiceLayoutFixes}=await import("../../frontend/src/utils/invoiceLayoutQuality.js");
 const columns=[{key:"description",width:70,visible:true},{key:"amount",width:70,visible:true},{key:"taxable",width:70,visible:true}];
 const result=applySafeInvoiceLayoutFixes([{id:"table",type:"items_table",x:5,y:5,w:90,h:30,visible:true}],columns);
 assert.equal(result.changed,true);
 assert.equal(result.blocks[0].columns.length,3);
 assert.ok(result.blocks[0].columns.every(column=>column.width>=3));
 assert.ok(result.blocks[0].columns.reduce((sum,column)=>sum+column.width,0)<=100.0001);
});

test("variable-height item rows paginate by description wrapping and keep every item on one page",()=>{
 const template={pageSize:"A4",orientation:"portrait",blocks:[
  {id:"items",type:"items_table",x:5,y:20,w:90,h:22,fontSize:8,tableCellPadding:4,visible:true,
   columns:[{key:"sr",label:"#",width:8,visible:true},{key:"description",label:"Description",width:25,visible:true},{key:"amount",label:"Amount",width:20,visible:true}]},
  {id:"totals",type:"totals",x:65,y:80,w:30,h:15,visible:true}
 ]};
 const shortItems=Array.from({length:12},(_,index)=>({orderName:"Item "+(index+1),quantity:1,unitPrice:100}));
 const longItems=Array.from({length:12},(_,index)=>({orderName:"Premium embroidered fabric with an unusually detailed description "+("and special finishing details ").repeat(4)+index,quantity:1,unitPrice:100}));
 const shortPages=buildInvoiceDesignPages(template,shortItems,{itemColumns:[]});
 const longPages=buildInvoiceDesignPages(template,longItems,{itemColumns:[]});
 assert.ok(longPages.length>shortPages.length);
 assert.ok(longPages.some(page=>page.rows.some(row=>row.estimatedLines>1)));
 assert.deepEqual(longPages.flatMap(page=>page.rows.map(row=>row.itemNumber)),Array.from({length:12},(_,index)=>index+1));
 assert.ok(longPages.every(page=>page.rows.length===1||page.rowHeightTotalMm+11<=page.tableHeightMm+0.01));
 assert.ok(longPages[longPages.length-1].blocks.some(block=>block.type==="totals"));
 assert.ok(longPages.slice(0,-1).every(page=>!page.blocks.some(block=>block.type==="totals")));
});
test("invoice row measurements use the same display quantities as the printed item table",()=>{
 const {getInvoiceItemCellValue}=require("../utils/invoiceDesignPagination");
 const item={qtyUnit:"PCS",quantity:10,shortPcs:2,unitPrice:5};
 assert.equal(getInvoiceItemCellValue(item,{key:"amount"},0,1),"40.00");
 assert.equal(getInvoiceItemCellValue(item,{key:"sr"},0,7),7);
});
test("Odia descriptions use full-width script estimates when planning invoice rows",()=>{
 const {estimateInvoiceItemRow}=require("../utils/invoiceDesignPagination");
 const table={
  type:"items_table",
  fontSize:8,
  tableCellPadding:4,
  autoFitText:false,
  columns:[{key:"description",label:"Description",width:100,visible:true}]
 };
 const metrics={tableWidthMm:30};
 const item={
  orderName:"ଓଡ଼ିଆ ଗ୍ରାହକଙ୍କ ପାଇଁ ନୂଆ ବସ୍ତ୍ର ବିବରଣୀ",
  quantity:1,
  unitPrice:100
 };
 const estimate=estimateInvoiceItemRow(item,table.columns,metrics,table,{},1);
 assert.ok(estimate.columnEstimates[0].estimatedLines>1,
  "Odia glyphs should use full-width estimates so narrow item columns reserve enough row height");
 assert.equal(estimate.lineCount,estimate.columnEstimates[0].estimatedLines);
});

test("variable-height row measurement follows the visible table columns and font size",()=>{
 const {estimateInvoiceItemRow}=require("../utils/invoiceDesignPagination");
 const metrics={tableWidthMm:180};
 const item={orderName:"Long product description ".repeat(8),hsnCode:"5208",unitPrice:125};
 const narrow={type:"items_table",fontSize:8,tableCellPadding:4,columns:[{key:"description",width:20,visible:true}]};
 const wide={...narrow,columns:[{key:"description",width:70,visible:true}]};
 const largeFont={...wide,fontSize:12};
 const narrowHeight=estimateInvoiceItemRow(item,narrow.columns,metrics,narrow,{},1);
 const wideHeight=estimateInvoiceItemRow(item,wide.columns,metrics,wide,{},1);
 const largeFontHeight=estimateInvoiceItemRow(item,wide.columns,metrics,largeFont,{},1);
 assert.ok(narrowHeight.rowHeightMm>=wideHeight.rowHeightMm);
 assert.ok(largeFontHeight.rowHeightMm>=wideHeight.rowHeightMm);
});

test("very long item descriptions auto-fit their row typography before exceeding a printable table page",()=>{
 const {estimateInvoiceItemRow}=require("../utils/invoiceDesignPagination");
 const template={pageSize:"A4",orientation:"portrait",blocks:[
  {id:"items",type:"items_table",x:5,y:20,w:90,h:40,fontSize:12,tableCellPadding:4,autoFitText:true,visible:true,
   columns:[{key:"description",label:"Description",width:28,visible:true},{key:"amount",label:"Amount",width:72,visible:true}]},
  {id:"totals",type:"totals",x:65,y:82,w:30,h:15,visible:true}
 ]};
 const table=template.blocks[0];
 const rows=Array.from({length:8},(_,index)=>({
  orderName:"cotton fabric garment finishing work ".repeat(40)+" item "+index,
  quantity:1,unitPrice:100
 }));
 const metrics={
  tableWidthMm:180,
  tableHeightMm:297*table.h/100
 };
 const first=estimateInvoiceItemRow(rows[0],table.columns,metrics,table,{},1);
 assert.equal(first.autoFitted,true);
 assert.ok(first.fontSize<12,"the item row font should step down only when its measured height needs it");
 assert.ok(first.fontSize>=6,"the fallback must respect the readable six-pixel minimum");
 assert.ok(first.cellPaddingPx>=1&&first.cellPaddingPx<=4);
 assert.ok(first.rowHeightMm<=metrics.tableHeightMm-11+0.01,"the fitted row must fit the table's usable height");
 assert.equal(first.exceedsTableArea,false);

 const pages=buildInvoiceDesignPages(template,rows);
 assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),Array.from({length:8},(_,index)=>index+1));
 assert.ok(pages.every(page=>page.rows.every(row=>row.exceedsTableArea!==true)));
 assert.ok(pages.every(page=>page.rowHeightTotalMm+11<=page.tableHeightMm+0.01));
 assert.ok(pages[pages.length-1].blocks.some(block=>block.type==="totals"));
 assert.ok(pages.slice(0,-1).every(page=>!page.blocks.some(block=>block.type==="totals")));
 assert.ok(pages.some(page=>page.rows.some(row=>row.autoFitted===true&&row.fontSize<12)));
});

test("an unusually tall item gets a dedicated expanded table page without reducing its readable font",()=>{
 const template={pageSize:"A4",orientation:"portrait",blocks:[
  {id:"business",type:"field",fieldKey:"company_name",x:5,y:5,w:60,h:5,visible:true},
  {id:"items",type:"items_table",x:5,y:20,w:90,h:18,fontSize:10,tableCellPadding:4,autoFitText:false,visible:true,
   columns:[{key:"description",label:"Description",width:100,visible:true}]},
  {id:"totals",type:"totals",x:62,y:80,w:33,h:12,visible:true},
  {id:"signature",type:"field",fieldKey:"signature",x:62,y:93,w:33,h:5,visible:true}
 ]};
 const item={orderName:"Custom embroidery with detailed finishing ".repeat(50),quantity:1,unitPrice:100};
 const pages=buildInvoiceDesignPages(template,[item]);
 assert.equal(pages.length,2,"final-page closing blocks need their own page after the expanded item page");
 const itemPage=pages[0];
 const itemRow=itemPage.rows[0];
 const expandedTable=itemPage.blocks.find(block=>block.id==="items");
 assert.equal(itemPage.expandedTableForItem,true);
 assert.equal(itemPage.expandedTableItemNumber,1);
 assert.equal(itemRow.expandedTablePage,true);
 assert.equal(itemRow.exceedsTableArea,false);
 assert.equal(itemRow.fontSize,10,"the expansion must preserve the selected readable font size");
 assert.ok(itemRow.rowHeightMm>297*0.18-11,"the item exceeded the original table capacity");
 assert.equal(expandedTable.h,80,"the table is expanded from its original top to the printable page bottom");
 assert.ok(itemRow.rowHeightMm<=itemPage.itemCapacityMm+0.01);
 assert.equal(pages[1].closingOnly,true);
 assert.equal(pages[1].rows.length,0);
 assert.ok(pages[1].blocks.some(block=>block.id==="totals"));
 assert.ok(pages[1].blocks.some(block=>block.id==="signature"));
 assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),[1]);
});

test("an expanded tall-item page is not used when it would cover another non-closing design element",()=>{
 const template={pageSize:"A4",orientation:"portrait",blocks:[
  {id:"items",type:"items_table",x:5,y:20,w:90,h:18,fontSize:10,tableCellPadding:4,autoFitText:false,visible:true,
   columns:[{key:"description",label:"Description",width:100,visible:true}]},
  {id:"overlapping-note",type:"text",text:"Important note",x:5,y:32,w:90,h:10,visible:true}
 ]};
 const item={orderName:"Custom embroidery with detailed finishing ".repeat(50),quantity:1,unitPrice:100};
 const pages=buildInvoiceDesignPages(template,[item]);
 assert.equal(pages.length,1);
 assert.equal(pages[0].expandedTableForItem,false);
 assert.equal(pages[0].rows[0].expandedTablePage,false);
 assert.equal(pages[0].rows[0].exceedsTableArea,true);
 assert.equal(pages[0].blocks.find(block=>block.id==="items").h,18);
});

test("item rows that cannot fit even at minimum print typography remain explicitly flagged",()=>{
 const {estimateInvoiceItemRow}=require("../utils/invoiceDesignPagination");
 const table={type:"items_table",autoFitText:true,fontSize:12,tableCellPadding:4,columns:[{key:"description",width:100,visible:true}]};
 const metrics={tableWidthMm:180,tableHeightMm:24};
 const estimate=estimateInvoiceItemRow({orderName:"unbrokenfabricdescription".repeat(120)},table.columns,metrics,table,{},1);
 assert.equal(estimate.fontSize,6);
 assert.equal(estimate.cellPaddingPx,1);
 assert.equal(estimate.exceedsTableArea,true);
});
test("multi-page invoice pagination retains original line numbering and moves totals to the final page",()=>{
 const template={pageSize:"A5",orientation:"portrait",blocks:[
  {id:"items",type:"items_table",x:5,y:30,w:90,h:30,visible:true,columns:[{key:"description",width:40,visible:true}]},
  {id:"totals",type:"totals",x:60,y:70,w:35,h:20,visible:true},
  {id:"signature",type:"field",fieldKey:"signature",x:60,y:92,w:35,h:5,visible:true}
 ]};
 const rows=Array.from({length:18},(_,index)=>({orderName:"Item "+(index+1)}));
 const pages=buildInvoiceDesignPages(template,rows);
 assert.ok(pages.length>1);
 assert.deepEqual(pages.flatMap(page=>page.rows.map(row=>row.itemNumber)),Array.from({length:18},(_,index)=>index+1));
 assert.equal(pages[0].blocks.some(block=>block.type==="totals"),false);
 assert.ok(pages[pages.length-1].blocks.some(block=>block.type==="totals"));
 assert.ok(pages[pages.length-1].blocks.some(block=>block.id==="signature"));
});


test("browser-measured invoice print check detects clipped text, overflowing rows, page overflow and missing images",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[{
  pageNumber:1,width:800,height:1100,blocks:[
   {id:"address",type:"field",bounds:{left:20,top:30,right:220,bottom:65},contentHeight:58,clientHeight:35,rows:[],images:[]},
   {id:"items",type:"items_table",bounds:{left:20,top:200,right:780,bottom:500},contentHeight:350,clientHeight:300,rows:[{itemNumber:7,label:"Long fabric description",bottom:525}],images:[]},
   {id:"logo",type:"image",bounds:{left:810,top:10,right:860,bottom:60},contentHeight:0,clientHeight:0,rows:[],images:[{broken:true,alt:"Business logo"}]}
  ]
 }]});
 assert.equal(result.pageCount,1);
 assert.equal(result.hasErrors,true);
 assert.ok(result.warnings.some(warning=>warning.title==="Text or totals may be clipped"));
 assert.ok(result.warnings.some(warning=>warning.title==="An item row exceeds the table area"&&warning.itemNumber===7));
 assert.ok(result.warnings.some(warning=>warning.title==="Element extends beyond the paper"));
 assert.ok(result.warnings.some(warning=>warning.title==="An optional image could not be loaded"));
});
test("browser-measured invoice print check reports a clean multi-page layout",async()=>{
 const {analyzeRenderedInvoiceMetrics}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const result=analyzeRenderedInvoiceMetrics({pages:[
  {pageNumber:1,width:800,height:1100,blocks:[{id:"items",type:"items_table",bounds:{left:20,top:100,right:780,bottom:900},contentHeight:800,clientHeight:800,rows:[{itemNumber:1,label:"Shirt",bottom:400,breakInside:"avoid",pageBreakInside:"auto"}],images:[]}]},
  {pageNumber:2,width:800,height:1100,blocks:[{id:"totals",type:"totals",bounds:{left:600,top:900,right:780,bottom:1050},contentHeight:100,clientHeight:150,rows:[],images:[]}]}
 ]});
 assert.equal(result.pageCount,2);
 assert.deepEqual(result.warnings,[]);
 assert.equal(result.hasErrors,false);
});

 
test("browser invoice measurement extracts page, block, row and image geometry",async()=>{
 const {measureRenderedInvoiceDocument}=await import("../../frontend/src/utils/invoiceRenderedPrintCheck.js");
 const rect=(left,top,right,bottom)=>({left,top,right,bottom,width:right-left,height:bottom-top});
 const row={
  getBoundingClientRect:()=>rect(20,220,780,245),
  getAttribute:key=>({"data-item-number":"3","data-item-label":"Cotton fabric"}[key]||null)
 };
 const table={querySelectorAll:selector=>selector==="tbody tr"?[row]:[]};
 const image={complete:true,naturalWidth:0,getAttribute:key=>key==="alt"?"Business logo":null};
 const block={
  getBoundingClientRect:()=>rect(20,200,780,500),
  getAttribute:key=>({"data-block-id":"item-table","data-block-type":"items_table"}[key]||null),
  querySelector:selector=>selector===".design-items"?table:null,
  querySelectorAll:selector=>selector==="img"?[image]:[],
  scrollHeight:300,clientHeight:300,scrollWidth:760,clientWidth:760
 };
 const sheet={
  getBoundingClientRect:()=>rect(0,0,800,1100),
  querySelectorAll:selector=>selector===".design-block"?[block]:[],
  clientWidth:800,clientHeight:1100
 };
 const documentRef={querySelectorAll:selector=>selector===".design-sheet"?[sheet]:[]};
 const measured=measureRenderedInvoiceDocument(documentRef);
 assert.equal(measured.pages.length,1);
 assert.equal(measured.pages[0].blocks[0].id,"item-table");
 assert.equal(measured.pages[0].blocks[0].rows[0].itemNumber,3);
 assert.equal(measured.pages[0].blocks[0].rows[0].label,"Cotton fabric");
 assert.equal(measured.pages[0].blocks[0].images[0].broken,true);
});

 
test("sample invoice data creates a balanced preview without requiring a saved order",()=>{
 const order=buildSampleInvoiceOrder({ownerId:"64b000000000000000000001",stateCode:24,state:"Gujarat"});
 const itemSubtotal=order.subOrders.reduce((sum,item)=>sum+Number(item.quantity||0)*Number(item.unitPrice||0),0);
 assert.equal(order.orderNumber,"SAMPLE-INV-001");
 assert.equal(order.createdBy,"64b000000000000000000001");
 assert.equal(order.subOrders.length,2);
 assert.equal(itemSubtotal,10000);
 assert.equal(order.discountAmount,500);
 assert.equal(order.totalCost,9500);
 assert.equal(order.taxPercentage,18);
 assert.equal(order.taxAmount,1710);
 assert.equal(order.totalAmount,11210);
 assert.equal(order.paidAmount+order.dueAmount,order.totalAmount);
 assert.equal(order.paymentStatus,"Partial");
 assert.equal(order.stateCode,24);
 assert.equal(order.State,"Gujarat");
 assert.ok(order.orderDate instanceof Date);
});
test("sample invoice uses the account state code when one is available",()=>{
 const order=buildSampleInvoiceOrder({ownerId:"sample-owner",stateCode:"27",state:"Maharashtra"});
 assert.equal(order.stateCode,27);
 assert.equal(order.State,"Maharashtra");
});

 
test("blank invoice tables preserve safe editable headings, cells and print styles",async()=>{
 const design=sanitizeInvoiceDesign({enabled:true,templates:[{id:"blank-table",blocks:[{
  id:"custom-table",type:"blank_table",label:"Measurements",x:5,y:40,w:90,h:20,
  tableColumns:[{id:"fabric",label:"Fabric / Design",width:55},{id:"meters",label:"Meters",width:20},{id:"remarks",label:"Remarks",width:25}],
  tableRows:[["Cotton floral","12","Urgent"],["","", ""]],
  tableShowHeader:true,tableHeaderBackground:"#123456",tableHeaderColor:"#ffffff",tableBorderColor:"#abcdef",tableCellPadding:5
 }]}]});
 const table=design.templates[0].blocks[0];
 assert.equal(table.type,"blank_table");
 assert.deepEqual(table.tableColumns.map(column=>column.label),["Fabric / Design","Meters","Remarks"]);
 assert.deepEqual(table.tableRows,[["Cotton floral","12","Urgent"],["","",""]]);
 assert.equal(table.tableShowHeader,true);
 assert.equal(table.tableHeaderBackground,"#123456");
 assert.equal(table.tableCellPadding,5);
});
test("blank invoice table sanitization bounds columns, rows and cell text",()=>{
 const unsafe=sanitizeInvoiceDesign({templates:[{id:"limited",blocks:[{
  id:"static-grid",type:"blank_table",
  tableColumns:Array.from({length:24},(_,index)=>({id:"c"+index,label:"Column "+index,width:20})),
  tableRows:Array.from({length:110},()=>Array.from({length:14},()=>"x".repeat(500)))
 }]}]});
 const table=unsafe.templates[0].blocks[0];
 assert.equal(table.tableColumns.length,20);
 assert.equal(table.tableRows.length,100);
 assert.equal(table.tableRows[0].length,20);
 assert.equal(table.tableRows[0][0].length,240);
 assert.ok(Math.abs(table.tableColumns.reduce((sum,column)=>sum+column.width,0)-100)<0.1);
});
test("custom text styling is sanitized and survives invoice design saves",()=>{
 const design=sanitizeInvoiceDesign({templates:[{id:"text-style",blocks:[{
  id:"note",type:"text",text:"Delivery instructions\nHandle with care",
  lineHeight:1.8,letterSpacing:2.5,textDecoration:"underline",textTransform:"uppercase",verticalAlign:"middle"
 }]}]});
 const note=design.templates[0].blocks[0];
 assert.equal(note.text,"Delivery instructions\nHandle with care");
 assert.equal(note.lineHeight,1.8);
 assert.equal(note.letterSpacing,2.5);
 assert.equal(note.textDecoration,"underline");
 assert.equal(note.textTransform,"uppercase");
 assert.equal(note.verticalAlign,"middle");
 const safe=sanitizeInvoiceDesign({templates:[{id:"unsafe",blocks:[{id:"note",type:"text",text:"Safe",lineHeight:9,letterSpacing:99,textDecoration:"blink",textTransform:"insert",verticalAlign:"sideways"}]}]});
 const safeNote=safe.templates[0].blocks[0];
 assert.equal(safeNote.lineHeight,2.5);
 assert.equal(safeNote.letterSpacing,8);
 assert.equal(safeNote.textDecoration,"none");
 assert.equal(safeNote.textTransform,"none");
 assert.equal(safeNote.verticalAlign,"top");
});
test("professional built-in templates include complete, readable business and invoice details",async()=>{
 const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
 assert.equal(INVOICE_DESIGN_PRESETS.length,15);
 for(const preset of INVOICE_DESIGN_PRESETS){
  const template=createInvoiceDesignTemplate("test-"+preset.key,preset.key);
  const fields=new Set(template.blocks.filter(block=>block.type==="field").map(block=>block.fieldKey));
  const field=key=>template.blocks.find(block=>block.type==="field"&&block.fieldKey===key);
  const table=template.blocks.find(block=>block.type==="items_table");
  assert.ok(fields.has("company_name"),preset.key+" has business name");
  for(const key of ["company_address","company_gstin","company_phone","company_email","customer_name","customer_address","customer_phone","customer_gstin","customer_state","invoice_title","invoice_no","invoice_date","due_date","challan_no","payment_terms","eway_bill","amount_words","bank_details","terms","signature"])assert.ok(fields.has(key),preset.key+" has "+key);
  assert.ok(field("company_name").fontSize>=(field("company_name").fontFamily==="Georgia"?18.5:20),preset.key+" has readable business name with a premium serif size");
  assert.ok(field("customer_name").fontSize>=11,preset.key+" has readable customer name");
  assert.ok(field("invoice_title").fontSize>=17,preset.key+" has readable invoice title");
  assert.ok(table.fontSize>=(preset.pageSize==="A5"?8.4:9),preset.key+" has readable item text");
  assert.ok(table.y<=46,preset.key+" starts the item table high enough to leave more room for billable rows");
  assert.ok(table.h>=(preset.pageSize==="A5"?26:preset.orientation==="landscape"?31:33),preset.key+" reserves a generous item-table area");
  assert.ok(Math.abs(table.columns.reduce((sum,column)=>sum+column.width,0)-100)<0.1,preset.key+" item columns use the full table width");
  assert.ok(template.blocks.some(block=>block.type==="totals"),preset.key+" has invoice totals");
  assert.ok(template.blocks.filter(block=>block.visible!==false).every(block=>block.x>=0&&block.y>=0&&block.x+block.w<=100.001&&block.y+block.h<=100.001),preset.key+" stays on the page");
 }
});


test("blank invoice tables start as a genuinely empty editable grid and preserve zero rows",()=>{
 const design=sanitizeInvoiceDesign({templates:[{id:"empty-grid",elementLimit:120,blocks:[{
  id:"blank",type:"blank_table",tableColumns:[{id:"column-1",label:"",width:100}],tableRows:[[""]],tableShowHeader:false
 }]}]});
 const template=design.templates[0],table=template.blocks[0];
 assert.equal(template.elementLimit,120);
 assert.deepEqual(table.tableColumns.map(column=>column.label),[""]);
 assert.deepEqual(table.tableRows,[[""]]);
 assert.equal(table.tableShowHeader,false);
 const zeroRows=sanitizeInvoiceDesign({templates:[{id:"zero-rows",blocks:[{
  id:"blank",type:"blank_table",tableColumns:[{id:"column-1",label:"",width:100}],tableRows:[]
 }]}]});
 assert.deepEqual(zeroRows.templates[0].blocks[0].tableRows,[]);
});

test("invoice design element capacity is configurable and safely bounded",()=>{
 const blocks=Array.from({length:175},(_,index)=>({id:"element-"+index,type:"text",text:"Note "+index,x:2,y:2,w:20,h:3}));
 const expanded=sanitizeInvoiceDesign({templates:[{id:"expanded",elementLimit:200,blocks}]});
 assert.equal(expanded.templates[0].elementLimit,200);
 assert.equal(expanded.templates[0].blocks.length,175);
 const capped=sanitizeInvoiceDesign({templates:[{id:"capped",elementLimit:999,blocks}]});
 assert.equal(capped.templates[0].elementLimit,300);
 assert.equal(capped.templates[0].blocks.length,175);
 const defaulted=sanitizeInvoiceDesign({templates:[{id:"default-limit",blocks}]});
 assert.equal(defaulted.templates[0].elementLimit,80);
 assert.equal(defaulted.templates[0].blocks.length,80);
});

test("industry templates define their own business-specific invoice item columns",async()=>{
 const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
 const textile=createInvoiceDesignTemplate("textile","textile-wholesale");
 const services=createInvoiceDesignTemplate("services","professional-services");
 const retail=createInvoiceDesignTemplate("retail","retail-counter");
 const textileColumns=textile.blocks.find(block=>block.type==="items_table").columns.map(column=>column.key);
 const serviceColumns=services.blocks.find(block=>block.type==="items_table").columns.map(column=>column.key);
 const retailColumns=retail.blocks.find(block=>block.type==="items_table").columns.map(column=>column.key);
 assert.ok(textileColumns.includes("MTR"));
 assert.ok(textileColumns.includes("cut"));
 assert.ok(textileColumns.includes("designNumber"));
 assert.ok(serviceColumns.includes("description"));
 assert.ok(!serviceColumns.includes("MTR"));
 assert.ok(retail.pageSize==="A5");
 assert.ok(INVOICE_DESIGN_PRESETS.every(preset=>preset.columns.length>=5));
});


test("ready-made textile invoice uses prominent type and pre-placed GST, customer and payment content",async()=>{
 const {createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
 const template=createInvoiceDesignTemplate("ready","textile-wholesale");
 const get=key=>template.blocks.find(block=>block.type==="field"&&block.fieldKey===key);
 const table=template.blocks.find(block=>block.type==="items_table");
 assert.ok(get("company_name").fontSize>=20);
 assert.ok(get("company_address").fontSize>=9);
 assert.ok(get("customer_name").fontSize>=11);
 assert.ok(get("invoice_title").fontSize>=19);
 assert.equal(get("customer_name").showLabel,false);
 assert.ok(table.columns.some(column=>column.key==="taxable"));
 assert.ok(table.columns.some(column=>column.key==="MTR"));
 assert.ok(table.columns.some(column=>column.key==="hsnCode"));
 assert.ok(template.blocks.some(block=>block.type==="totals"));
 assert.ok(get("eway_bill"));
});

test("empty invoice metadata values do not print orphaned field labels",async()=>{
 const template=sanitizeInvoiceDesign({templates:[{id:"empty-meta",blocks:[{
  id:"eway",type:"field",fieldKey:"eway_bill",label:"E-Way Bill",showLabel:true,x:5,y:5,w:40,h:4
 }]}]}).templates[0];
 const html=await ejs.renderFile(path.join(__dirname,"../public/invoiceTable.ejs"),{
  invoiceConfig:{invoiceTitle:"TAX INVOICE",pageSize:"A4",accentColor:"#172335",itemColumns:[],design:{enabled:true,activeTemplateId:"empty-meta",templates:[template]}},
  invoicePages:[{pageNumber:1,totalPages:1,blocks:template.blocks,rows:[]}],profileLogoUrl:"",publicUploadBaseUrl:"",
  profileHeaderTitle:"Invoice",profileCompanyName:"Example",profileCompanyAddress:"Surat",profileEmailAddress:"",profileWebsite:"",
  profilePhoneNumber1:"",profilePhoneNumber2:"",profileGstNumber:"",profilePanNumber:"",profileBankName:"",profileAccountNo:"",
  profileBranchName:"",profileIfsc:"",clientChallanNumber:"",clientCompanyName:"Customer",clientAddress:"Address",
  clientPhoneNumber:"",clientGstNumber:"",clientState:"Gujarat",orderNumber:"INV-EMPTY",createdAt:"",dueDate:"",
  paymentTerm:"",ewayBillNo:"",subOrders:[],orderPaidAmount:0,orderTotalCost:0,orderSubTotal:0,orderDisRate:0,
  orderDiscountAmount:0,orderTax:0,orderTaxAmount:0,orderIgstTax:0,orderIgstTaxAmount:0,orderFinalRevenue:0,
  orderFinalRevenueRoundOff:0,orderFinalRevenueAfterRoundOff:0,orderFinalRevenueInWords:"",paymentStatus:"Unpaid",dueAmount:0,
  creditAppliedAmount:0,payments:[]
 });
 const ewayBlock=html.match(/data-block-id="eway"[\s\S]*?<\/div>/)?.[0]||"";
 assert.ok(ewayBlock);
 assert.ok(!ewayBlock.includes("E-Way Bill:"));
});


test("industry invoice presets render readable live business, customer, item and payment sections",async()=>{
 const {createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
 for(const key of ["textile-wholesale","retail-counter","professional-services"]){
  const source=createInvoiceDesignTemplate("render-"+key,key);
  const template=sanitizeInvoiceDesign({enabled:true,activeTemplateId:source.id,templates:[source]}).templates[0];
  const html=await ejs.renderFile(path.join(__dirname,"../public/invoiceTable.ejs"),{
   invoiceConfig:{invoiceTitle:"TAX INVOICE",pageSize:template.pageSize,accentColor:"#214a70",itemColumns:[],design:{enabled:true,activeTemplateId:template.id,templates:[template]}},
   invoicePages:[{pageNumber:1,totalPages:1,blocks:template.blocks,rows:[{
    item:{orderName:"Premium cotton fabric",designNumber:"TX-100",hsnCode:"5208",quantity:4,qtyUnit:"MTR",MTR:48,cut:12,shortPcs:1,unitPrice:350},
    itemNumber:1,rowHeightMm:9
   }]}],
   profileLogoUrl:"",publicUploadBaseUrl:"",profileHeaderTitle:"Invoice",
   profileCompanyName:"A1 Textiles",profileCompanyAddress:"Surat, Gujarat 395002",
   profileEmailAddress:"accounts@a1textiles.in",profileWebsite:"www.a1textiles.in",
   profilePhoneNumber1:"+91 98765 43210",profilePhoneNumber2:"",profileGstNumber:"24ABCDE1234F1Z5",
   profilePanNumber:"",profileBankName:"HDFC Bank",profileAccountNo:"1234567890",
   profileBranchName:"Surat Main",profileIfsc:"HDFC0001234",
   clientChallanNumber:"CH-2026-01",clientCompanyName:"Sample Garments",
   clientAddress:"Ring Road, Surat",clientPhoneNumber:"+91 98765 00000",
   clientGstNumber:"24XYZDE1234F1Z5",clientState:"Gujarat",
   orderNumber:"INV-2026-001",createdAt:"20 Nov 2026",dueDate:"27 Nov 2026",
   paymentTerm:"7",ewayBillNo:"241012345678",subOrders:[],
   orderPaidAmount:500,orderTotalCost:1400,orderSubTotal:1400,orderDisRate:0,
   orderDiscountAmount:0,orderTax:18,orderTaxAmount:126,orderIgstTax:0,
   orderIgstTaxAmount:0,orderFinalRevenue:1652,orderFinalRevenueRoundOff:0,
   orderFinalRevenueAfterRoundOff:1652,orderFinalRevenueInWords:"One thousand six hundred fifty two only",
   paymentStatus:"Partially Paid",dueAmount:1152,creditAppliedAmount:0,payments:[]
  });
  assert.ok(html.includes("A1 Textiles"),key+" renders business name");
  assert.ok(html.includes("Sample Garments"),key+" renders customer name");
  assert.ok(html.includes("INV-2026-001"),key+" renders invoice number");
  assert.ok(html.includes("Premium cotton fabric"),key+" renders live item description");
  assert.ok(html.includes("24ABCDE1234F1Z5"),key+" renders GSTIN");
  assert.ok(html.includes("241012345678"),key+" renders E-Way Bill");
  assert.ok(html.includes("Bank details"),key+" renders bank details label");
  assert.ok(html.includes("font-size:21.5px")||html.includes("font-size:20.5px")||html.includes("font-size:20px")||html.includes("font-size:19px"),key+" renders prominent business typography");
  assert.ok(html.includes("data-block-type=\"items_table\""),key+" renders item table");
  assert.ok(html.includes("data-block-type=\"totals\""),key+" renders invoice totals");
 }
});


test("built-in and blank invoice templates use printer-safe default margins",async()=>{
 const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate,createBlankInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
 const expected={top:4,right:4,bottom:4,left:4};
 INVOICE_DESIGN_PRESETS.forEach(preset=>{
  assert.deepEqual(createInvoiceDesignTemplate("margin-"+preset.key,preset.key).printMargins,expected,preset.key+" starts printer-safe");
 });
 assert.deepEqual(createBlankInvoiceDesignTemplate("blank-safe").printMargins,expected);
});


test("PDF background page numbers are clamped and image references always use page one",()=>{
 const owner="64b000000000000000000001";
 const pdfUrl="/uploads/invoice-designs/"+owner+"-0123456789abcdef01234567.pdf";
 const imageUrl="/uploads/invoice-designs/"+owner+"-1123456789abcdef01234567.png";
 const saved=sanitizeInvoiceDesign({
  templates:[
   {id:"too-low",background:{url:pdfUrl,pageNumber:0},blocks:[]},
   {id:"too-high",background:{url:pdfUrl,pageNumber:12000},blocks:[]},
   {id:"image",background:{url:imageUrl,pageNumber:8},blocks:[]}
  ]
 },owner);
 assert.equal(saved.templates[0].background.pageNumber,1);
 assert.equal(saved.templates[1].background.pageNumber,9999);
 assert.equal(saved.templates[2].background.pageNumber,1);
});


test("PDF reference page settings are bounded by the saved page count",()=>{
 const owner="64b000000000000000000001";
 const pdfUrl="/uploads/invoice-designs/"+owner+"-0123456789abcdef01234567.pdf";
 const imageUrl="/uploads/invoice-designs/"+owner+"-1123456789abcdef01234567.png";
 const saved=sanitizeInvoiceDesign({
  templates:[
   {id:"too-low",background:{url:pdfUrl,pageNumber:0,pageCount:6},blocks:[]},
   {id:"too-high",background:{url:pdfUrl,pageNumber:9,pageCount:6},blocks:[]},
   {id:"missing-count",background:{url:pdfUrl,pageNumber:8},blocks:[]},
   {id:"image",background:{url:imageUrl,pageNumber:8,pageCount:9},blocks:[]}
  ]
 },owner);
 assert.deepEqual(saved.templates.map(template=>[
  template.background.pageNumber,template.background.pageCount,template.background.pageCountKnown
 ]),[[1,6,true],[6,6,true],[8,1,false],[1,1,false]]);
});


test("built-in invoice template terms stay clear of the authorised signature area",async()=>{
 const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
 for(const preset of INVOICE_DESIGN_PRESETS){
  const template=createInvoiceDesignTemplate("footer-spacing-"+preset.key,preset.key);
  const byId=new Map(template.blocks.map(block=>[block.id,block]));
  const terms=byId.get("terms");
  const termsHeading=byId.get("terms-heading");
  const bank=byId.get("bank-details");
  const amountWords=byId.get("amount-in-words");
  const signature=byId.get("signature");
  const signatureRule=byId.get("signature-rule");
  assert.ok(terms&&termsHeading&&bank&&amountWords&&signature&&signatureRule,preset.key+" includes all closing sections");
  assert.ok(terms.y+terms.h<=signature.y-1.79,preset.key+" keeps terms above the signature");
  assert.ok(termsHeading.y+termsHeading.h<=terms.y,preset.key+" keeps the terms heading above the terms text");
  assert.ok(bank.y+bank.h<=termsHeading.y,preset.key+" keeps bank details above the terms heading");
  assert.ok(amountWords.y+amountWords.h<=bank.y,preset.key+" separates amount in words and bank details");
  assert.ok(signatureRule.y+signatureRule.h<=signature.y,preset.key+" places the signature rule above the signatory");
 }
});


test("built-in template section labels use readable print sizes",async()=>{
 const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
 const readableLabelIds=new Set([
  "split-invoice-number-label","split-invoice-date-label",
  "invoice-copy-type","bill-to-label","invoice-details-label",
  "items-caption","terms-heading"
 ]);
 for(const preset of INVOICE_DESIGN_PRESETS){
  const template=createInvoiceDesignTemplate("readable-labels-"+preset.key,preset.key);
  const labels=template.blocks.filter(block=>readableLabelIds.has(block.id));
  assert.ok(labels.length>=5,preset.key+" includes its key section captions");
  labels.forEach(label=>{
   assert.ok(label.fontSize>=9.2,preset.key+" "+label.id+" stays at a readable print size");
   assert.ok(label.h>=1.2,preset.key+" "+label.id+" has enough vertical room");
  });
 }
});


test("new built-in invoice tables keep their selected type size by default",async()=>{
 const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
 for(const preset of INVOICE_DESIGN_PRESETS){
  const design=createInvoiceDesignTemplate("fixed-font-"+preset.key,preset.key);
  const table=design.blocks.find(block=>block.type==="items_table");
  assert.equal(table.autoFitText,false,preset.key+" keeps its chosen item font by default");
 }
});

test("fixed item-table typography does not shrink long descriptions",()=>{
 const {estimateInvoiceItemRow}=require("../utils/invoiceDesignPagination");
 const table={
  type:"items_table",autoFitText:false,fontSize:12,tableCellPadding:4,
  columns:[{key:"description",width:100,visible:true}]
 };
 const metrics={tableWidthMm:180,tableHeightMm:24};
 const estimate=estimateInvoiceItemRow({
  orderName:"unbrokenfabricdescription".repeat(120)
 },table.columns,metrics,table,{},1);
 assert.equal(estimate.fontSize,12);
 assert.equal(estimate.cellPaddingPx,4);
 assert.equal(estimate.autoFitted,false);
 assert.equal(estimate.exceedsTableArea,true);
});

test("a closing reservation that cannot fit even one item row creates a closing-only page",()=>{
 const template={pageSize:"A4",orientation:"portrait",blocks:[
  {id:"items",type:"items_table",x:5,y:20,w:90,h:40,fontSize:8,tableCellPadding:4,autoFitText:false,visible:true,
   columns:[{key:"description",label:"Description",width:100,visible:true}]},
  {id:"totals",type:"totals",x:65,y:20.5,w:30,h:15,visible:true}
 ]};
 const pages=buildInvoiceDesignPages(template,[{
  orderName:"Cotton fabric",quantity:1,unitPrice:100
 }]);
 assert.equal(pages.length,2,
  "a final-page reservation smaller than the minimum row height must not share the item page");
 assert.equal(pages[0].rows.length,1);
 assert.ok(pages[0].itemCapacityMm>pages[0].rowHeightTotalMm,
  "the item still fits within normal page capacity");
 assert.equal(pages[0].blocks.some(block=>block.type==="totals"),false);
 assert.equal(pages[1].rows.length,0);
 assert.equal(pages[1].closingOnly,true);
 assert.ok(pages[1].blocks.some(block=>block.type==="totals"));
 assert.equal(pages[1].reservedClosingSpaceMm>0,true);
});

test("fixed item-table typography uses a separate closing page instead of shrinking rows",()=>{
 const template={pageSize:"A4",orientation:"portrait",blocks:[
  {id:"items",type:"items_table",x:5,y:20,w:90,h:20,fontSize:8,tableCellPadding:4,autoFitText:false,visible:true,
   columns:[{key:"description",label:"Description",width:20,visible:true},{key:"amount",label:"Amount",width:80,visible:true}]},
  {id:"totals",type:"totals",x:65,y:35,w:30,h:8,visible:true}
 ]};
 const item={
  orderName:"premium embroidered fabric finishing instructions with custom measurements ".repeat(5),
  quantity:1,qtyUnit:"PCS",unitPrice:100,shortPcs:0
 };
 const pages=buildInvoiceDesignPages(template,[item]);
 assert.equal(pages.length,2,"closing details move to their own final page when the chosen text size needs the space");
 assert.equal(pages[0].rows.length,1);
 assert.equal(pages[0].rows[0].fontSize,8);
 assert.equal(pages[0].rows[0].cellPaddingPx,4);
 assert.equal(pages[0].rows[0].autoFitted,false);
 assert.equal(pages[0].blocks.some(block=>block.type==="totals"),false);
 assert.equal(pages[1].rows.length,0);
 assert.equal(pages[1].closingOnly,true);
 assert.ok(pages[1].blocks.some(block=>block.type==="totals"));
});


test("invoice design preserves all supported Indic font choices without accepting CSS injection",()=>{
  const owner="64b000000000000000000001";
  const supported=["Noto Sans Bengali","Noto Sans Gurmukhi","Noto Sans Gujarati","Noto Sans Oriya","Noto Sans Tamil","Noto Sans Telugu","Noto Sans Kannada","Noto Sans Malayalam","Noto Sans Sinhala","Noto Sans Devanagari","Nirmala UI","Shruti","Raavi","Latha","Gautami","Tunga","Kartika","Iskoola Pota","Kalinga","Noto Sans"];
  const blocks=supported.map((fontFamily,index)=>({
    id:"language-font-"+index,type:"text",text:"ગુજરાતી हिन्दी",x:5,y:5+index*8,w:80,h:5,fontSize:10,fontFamily
  }));
  const saved=sanitizeInvoiceDesign({
    enabled:true,activeTemplateId:"language-fonts",
    templates:[{id:"language-fonts",name:"Language fonts",blocks}]
  },owner);
  assert.deepEqual(saved.templates[0].blocks.map(block=>block.fontFamily),supported);

  const unsafe=sanitizeInvoiceDesign({
    enabled:true,activeTemplateId:"unsafe-font",
    templates:[{id:"unsafe-font",blocks:[{
      id:"unsafe-font-family",type:"text",text:"Invoice",x:5,y:5,w:80,h:5,
      fontFamily:"Arial; color:red"
    }]}]
  },owner);
  assert.equal(unsafe.templates[0].blocks[0].fontFamily,"Arial",
    "unknown font declarations must fall back to a known safe family");
});


test("invoice design persists complete safe brand colour themes and rejects unsafe values",()=>{
  const owner="64b000000000000000000001";
  const themeColors={
    accent:"#2f6b9a",
    deep:"#183c59",
    soft:"#edf4f9",
    border:"#cbdce8"
  };
  const saved=sanitizeInvoiceDesign({
    enabled:true,
    activeTemplateId:"branded",
    templates:[{
      id:"branded",
      templateKey:"modern-business",
      themeColors,
      blocks:[]
    }]
  },owner);
  assert.deepEqual(saved.templates[0].themeColors,themeColors);

  const unsafe=sanitizeInvoiceDesign({
    enabled:true,
    activeTemplateId:"unsafe-theme",
    templates:[{
      id:"unsafe-theme",
      templateKey:"modern-business",
      themeColors:{...themeColors,deep:"url(javascript:alert(1))"},
      blocks:[]
    }]
  },owner);
  assert.equal(unsafe.templates[0].themeColors,null,
    "incomplete or unsafe colour sets must not be stored as an active brand theme");
});

test("invoice PDF background keeps only its owner-matched print image for the selected page",()=>{
  const owner="64b000000000000000000001";
  const token="0123456789abcdef01234567";
  const pdfUrl="/uploads/invoice-designs/"+owner+"-"+token+".pdf";
  const pageTwoImage="/uploads/invoice-designs/"+owner+"-"+token+"-p2-print.webp";
  const save=printImageUrl=>sanitizeInvoiceDesign({
    enabled:true,activeTemplateId:"pdf-reference",
    templates:[{id:"pdf-reference",background:{
      url:pdfUrl,type:"pdf",pageNumber:2,pageCount:4,pageCountKnown:true,printImageUrl
    },blocks:[]}]
  },owner).templates[0].background;
  assert.equal(save(pageTwoImage).printImageUrl,pageTwoImage);
  assert.equal(save("/uploads/invoice-designs/"+owner+"-"+token+"-p3-print.webp").printImageUrl,"");
  assert.equal(save("/uploads/invoice-designs/64b000000000000000000002-"+token+"-p2-print.webp").printImageUrl,"");
  assert.equal(save("https://example.com/page.webp").printImageUrl,"");
});


test("custom invoice designs accept the saved LR number as a safe printable field",()=>{
 const owner="64b000000000000000000001";
 const saved=sanitizeInvoiceDesign({
  enabled:true,
  activeTemplateId:"transport",
  templates:[{
   id:"transport",
   templateKey:"transport-logistics",
   blocks:[{
    id:"lr-no",type:"field",fieldKey:"lr_no",label:"LR / consignment no.",
    x:64,y:30,w:30,h:2,fontSize:9
   }]
  }]
 },owner);
 assert.equal(saved.templates[0].blocks.length,1);
 assert.equal(saved.templates[0].blocks[0].fieldKey,"lr_no");
 assert.equal(saved.templates[0].blocks[0].label,"LR / consignment no.");
});

test("invoice row estimator follows tab stops for consecutive and word-separated tabs",()=>{
 const {estimateInvoiceItemRow}=require("../utils/invoiceDesignPagination");
 const columns=[
  {key:"description",label:"Description",width:8,visible:true,order:0},
  {key:"quantity",label:"Qty",width:92,visible:true,order:1}
 ];
 const table={
  type:"items_table",fontSize:12,tableCellPadding:1,tableBorderWidth:1,
  lineHeight:1.25,autoFitText:false,columns
 };
 const metrics={tableWidthMm:170,tableHeightMm:120};
 const consecutive=estimateInvoiceItemRow(
  {orderName:"A"+"\t".repeat(20)+"X",quantity:1},columns,metrics,table,{},1
 );
 const wordSeparated=estimateInvoiceItemRow(
  {orderName:Array.from({length:20},(_,index)=>index%2?"B":"A").join("\t"),quantity:1},
  columns,metrics,table,{},1
 );
 const consecutiveDescription=consecutive.columnEstimates.find(column=>column.key==="description");
 const separatedDescription=wordSeparated.columnEstimates.find(column=>column.key==="description");
 assert.equal(consecutiveDescription.estimatedLines,2,
  "a consecutive tab run must hang as one sequence before the following word");
 assert.equal(separatedDescription.estimatedLines,11,
  "multiple word-separated tab stops reserve one conservative line for Chromium/Edge wrapping differences");
 assert.ok(wordSeparated.rowHeightMm>30,
  "the row height must reserve the browser-measured lines created by separated tab stops");
});


test("invoice pagination measures item-table headers using their rendered font size and minimum row height",()=>{
 const makeTemplate=fontSize=>({
  pageSize:"A4",
  orientation:"portrait",
  printMargins:{top:0,right:0,bottom:0,left:0},
  blocks:[{
   id:"items",type:"items_table",x:5,y:20,w:90,h:30,fontSize,
   tableCellPadding:4,tableBorderWidth:1,visible:true,
   columns:[{key:"description",label:"Invoice item description",width:100,visible:true,order:0}]
  }]
 });
 const item={orderName:"A short item",quantity:1,unitPrice:10};
 const smallFontPage=buildInvoiceDesignPages(makeTemplate(8),[item])[0];
 const largeFontPage=buildInvoiceDesignPages(makeTemplate(24),[item])[0];

 assert.ok(smallFontPage.estimatedHeaderHeightMm>=9,
  "the printed header row must reserve at least the 9 mm table-row minimum");
 assert.ok(largeFontPage.estimatedHeaderHeightMm>smallFontPage.estimatedHeaderHeightMm,
  "larger table typography must reserve more physical header height");
 assert.ok(largeFontPage.itemCapacityMm<smallFontPage.itemCapacityMm,
  "the available item-row area must shrink when the rendered header grows");
});


test("invoice row estimator greedily wraps long unbroken words at grapheme boundaries",()=>{
 const {estimateInvoiceItemRow}=require("../utils/invoiceDesignPagination");
 const columns=[
  {key:"description",label:"Description",width:3,visible:true,order:0},
  {key:"quantity",label:"Qty",width:97,visible:true,order:1}
 ];
 const table={
  type:"items_table",fontSize:12,tableCellPadding:1,tableBorderWidth:1,
  lineHeight:1.25,autoFitText:false,columns
 };
 const metrics={tableWidthMm:170,tableHeightMm:50};
 const row=estimateInvoiceItemRow({orderName:"ЖЖЖ",quantity:1},columns,metrics,table,{},1);
 const description=row.columnEstimates.find(column=>column.key==="description");
 assert.equal(description.estimatedLines,3,
  "three Cyrillic graphemes that cannot pair in the narrow column must reserve three visual lines");
 assert.ok(row.rowHeightMm>9,
  "the measured three-line description must increase the physical row height beyond its minimum");
});

test("invoice row measurements preserve repeated spaces and tabs in pre-wrapped multilingual descriptions",()=>{
 const {estimateInvoiceItemRow}=require("../utils/invoiceDesignPagination");
 const columns=[{key:"description",label:"Description",width:100,visible:true,order:0}];
 const table={
  type:"items_table",fontSize:12,tableCellPadding:1,tableBorderWidth:1,
  lineHeight:1.25,autoFitText:false,columns
 };
 const metrics={tableWidthMm:25,tableHeightMm:50};
 const compact=estimateInvoiceItemRow(
  {orderName:"ગુજરાતી fabric description"},columns,metrics,table,{},1
 );
 const spaced=estimateInvoiceItemRow(
  {orderName:"ગુજરાતી"+" ".repeat(60)+"fabric description"},columns,metrics,table,{},1
 );
 const tabbed=estimateInvoiceItemRow(
  {orderName:"ગુજરાતી"+"\t".repeat(8)+"fabric description"},columns,metrics,table,{},1
 );

 assert.ok(spaced.lineCount>compact.lineCount,
  "repeated spaces rendered by white-space: pre-wrap must reserve extra visual lines");
 assert.ok(tabbed.lineCount>compact.lineCount,
  "tabs must reserve their rendered tab-stop width instead of one ordinary word gap: "+JSON.stringify({compact,tabbed}));
 assert.ok(spaced.rowHeightMm>compact.rowHeightMm,
  "the row height estimate must grow when preserved spacing creates more lines: "+JSON.stringify({compact,spaced}));
});


test("invoice print preview keeps Credit Note adjustments and wallet applications separate from payments",()=>{
  const order={
    orderDate:"2026-11-18",
    paymentTerms:"30",
    totalCost:1000,
    finalRevenue:1180,
    roundOffFinalRevenue:1180,
    paidAmount:200,
    creditAppliedAmount:75,
    customerCreditAppliedAmount:125,
    dueAmount:780,
    subOrders:[]
  };
  const preview=buildInvoicePrintPreview({
    order,
    profile:{companyName:"Example",stateCode:24},
    invoiceConfig:{invoiceTitle:"TAX INVOICE"},
    ownerId:"64b000000000000000000001"
  });
  assert.equal(preview.fields.grand_total,"₹ 1180.00");
  assert.equal(preview.fields.amount_paid,"₹ 200.00");
  assert.equal(preview.fields.credit_note_adjustment,"₹ 75.00");
  assert.equal(preview.fields.wallet_credit_applied,"₹ 125.00");
  assert.equal(preview.fields.balance_due,"₹ 780.00");
});


test("editable invoice designs retain separate shipping and other charge fields", () => {
  const base = createDefaultInvoiceDesign();
  const template = {
    ...base.templates[0],
    id: "charge-fields",
    blocks: [
      ...base.templates[0].blocks,
      {
        id: "shipping-charge",
        type: "field",
        fieldKey: "shipping_charges",
        label: "Shipping charges",
        x: 5, y: 70, w: 30, h: 4,
        fontSize: 9, bold: false, align: "right", color: "#172335"
      },
      {
        id: "other-charge",
        type: "field",
        fieldKey: "other_charges",
        label: "Other charges",
        x: 5, y: 75, w: 30, h: 4,
        fontSize: 9, bold: false, align: "right", color: "#172335"
      }
    ]
  };
  const sanitized = sanitizeInvoiceDesign({
    enabled: true,
    activeTemplateId: template.id,
    templates: [template]
  }, "business-owner");
  const blocks = sanitized.templates[0].blocks;
  assert.ok(blocks.some(block => block.fieldKey === "shipping_charges"));
  assert.ok(blocks.some(block => block.fieldKey === "other_charges"));
});

test("invoice print preview maps shipping and other charges without changing the GST base", () => {
  const preview = buildInvoicePrintPreview({
    order: {
      orderNumber: "INV-CHARGE-01",
      orderDate: new Date("2027-01-02T00:00:00.000Z"),
      subOrders: [{ orderName: "Service", quantity: 1, qtyUnit: "PCS", unitPrice: 100 }],
      totalCost: 100,
      discountAmount: 0,
      taxPercentage: 18,
      taxAmount: 18,
      shippingCharges: 10,
      otherCharges: 5,
      finalRevenue: 133,
      roundOffFinalRevenue: 133,
      totalAmount: 133,
      dueAmount: 133,
      paidAmount: 0,
      stateCode: "24",
      State: "Gujarat",
      paymentTerms: "30"
    },
    profile: { stateCode: 24, state: "Gujarat", companyName: "Supplier" },
    invoiceConfig: {}
  });
  assert.equal(preview.fields.shipping_charges, "₹ 10.00");
  assert.equal(preview.fields.other_charges, "₹ 5.00");
  assert.equal(preview.fields.taxable_value, "₹ 100.00");
  assert.equal(preview.fields.grand_total, "₹ 133.00");
});
