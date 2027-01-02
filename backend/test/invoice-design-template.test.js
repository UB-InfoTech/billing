const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const ejs=require("ejs");
const {buildInvoiceDesignPages}=require("../utils/invoiceDesignPagination");
const {buildInvoiceLineFinancials}=require("../utils/orderLineFinancials");

const templatePath=path.join(__dirname,"../public/invoiceTable.ejs");
const baseConfig={
  pageSize:"A4",accentColor:"#172335",invoiceTitle:"TAX INVOICE",
  header:{showHeaderTitle:true,showCompanyName:true,showGST:true,showPhones:true,showAddress:true},
  receiver:{showName:true,showAddress:true,showMobile:true,showState:true,showGSTIN:true},
  invoiceDetails:{showChallan:true,showInvoiceNo:true,showInvoiceDate:true,showDueDate:true,showPaymentTerms:true,showEwayBill:true},
  itemColumns:[
    {key:"sr",label:"#",visible:true,order:0,width:5},
    {key:"description",label:"Description",visible:true,order:1,width:35},
    {key:"quantity",label:"Qty",visible:true,order:2,width:10},
    {key:"unitPrice",label:"Rate",visible:true,order:3,width:15},
    {key:"amount",label:"Amount",visible:true,order:4,width:15}
  ],
  summary:{showDiscount:true,showTax:true,showRoundOff:true,showBankDetails:true,showTerms:true,showWebCredit:true}
};
const locals={
  publicUploadBaseUrl:"https://billing.example.com",
  profileLogoUrl:"",profileHeaderTitle:"TAX INVOICE",profileCompanyName:"Sample Business",profileCompanyAddress:"Surat, Gujarat",
  profileEmailAddress:"office@example.com",profileWebsite:"example.com",profilePhoneNumber1:"9876543210",profilePhoneNumber2:"",
  profileGstNumber:"24ABCDE1234F1Z5",profilePanNumber:"ABCDE1234F",profileBankName:"Sample Bank",profileAccountNo:"1234567890",
  profileBranchName:"Surat",profileIfsc:"BANK0001234",clientChallanNumber:"CH-01",clientCompanyName:"Sample Customer",
  clientAddress:"Customer address",clientPhoneNumber:"9876543211",clientGstNumber:"24XYZDE1234F1Z5",clientState:"Gujarat",
  orderNumber:"INV-001",createdAt:"18/11/2026",dueDate:"25/11/2026",orderLrNo:"LR-01",paymentTerm:7,ewayBillNo:"N/A",
  subOrders:[{orderName:"Sample product",designNumber:"D-01",hsnCode:"5208",quantity:2,qtyUnit:"PCS",unitPrice:100,shortPcs:0}],
  orderPaidAmount:50,orderTotalCost:200,orderSubTotal:200,orderDisRate:0,orderDiscountAmount:0,orderTax:9,
  orderTaxAmount:9,orderSgstTaxAmount:9,orderIgstTax:0,orderIgstTaxAmount:0,orderFinalRevenue:236,orderFinalRevenueRoundOff:0,
  orderFinalRevenueAfterRoundOff:236,orderFinalRevenueInWords:"Two hundred thirty six only",paymentStatus:"Partial",
  dueAmount:186,creditAppliedAmount:0,payments:[]
};

test("intra-state invoices print CGST and SGST while inter-state invoices print IGST only",async()=>{
  const intraStateHtml=await ejs.renderFile(templatePath,{
    ...locals,
    isInterStateSupply:false,
    orderTax:9,
    orderTaxAmount:18,
    orderSgstTaxAmount:18,
    orderIgstTax:0,
    orderIgstTaxAmount:0,
    invoiceConfig:baseConfig
  });
  assert.match(intraStateHtml,/CGST \(9%\)/);
  assert.match(intraStateHtml,/SGST \(9%\)/);
  assert.doesNotMatch(intraStateHtml,/IGST \(/);
  assert.match(intraStateHtml,/rowspan="5" class="bank"/);

  const interStateHtml=await ejs.renderFile(templatePath,{
    ...locals,
    isInterStateSupply:true,
    orderTax:0,
    orderTaxAmount:0,
    orderIgstTax:18,
    orderIgstTaxAmount:36,
    invoiceConfig:baseConfig
  });
  assert.match(interStateHtml,/IGST \(18%\)/);
  assert.doesNotMatch(interStateHtml,/CGST \(/);
  assert.doesNotMatch(interStateHtml,/SGST \(/);
  assert.match(interStateHtml,/rowspan="4" class="bank"/);
});

test("custom invoice designs show only the applicable GST field blocks",async()=>{
  const design={
    id:"tax-field-design",name:"Tax field check",pageSize:"A4",orientation:"portrait",
    blocks:[...["cgst","sgst","igst"].map((key,index)=>({
      id:"tax-"+key,type:"field",fieldKey:key,label:key.toUpperCase(),
      x:5+index*20,y:85,w:15,h:3,fontSize:9,bold:false,italic:false,
      fontFamily:"Arial",align:"left",lineHeight:1.2,letterSpacing:0,
      textDecoration:"none",textTransform:"none",color:"#172335",
      backgroundColor:"transparent",borderColor:"#d8e0e9",borderWidth:0,
      borderRadius:0,padding:0,opacity:1,visible:true,showLabel:true,verticalAlign:"top"
    })),{
      id:"invoice-totals",type:"totals",fieldKey:"totals",label:"Invoice totals",
      x:60,y:70,w:35,h:25,fontSize:9,color:"#172335",backgroundColor:"transparent",
      borderColor:"#d8e0e9",borderWidth:0,borderRadius:0,padding:0,opacity:1,
      visible:true,align:"right"
    }]
  };
  const render=async(tax)=>ejs.renderFile(templatePath,{
    ...locals,
    ...tax,
    invoiceConfig:{...baseConfig,design:{enabled:true,activeTemplateId:design.id,templates:[design]}},
    invoicePages:[{pageNumber:1,totalPages:1,firstItemNumber:1,lastItemNumber:1,rows:[],blocks:design.blocks}]
  });

  const interStateHtml=await render({
    isInterStateSupply:true,orderTax:0,orderTaxAmount:0,orderIgstTax:18,orderIgstTaxAmount:36
  });
  assert.doesNotMatch(interStateHtml,/class="field-label">CGST:/);
  assert.doesNotMatch(interStateHtml,/class="field-label">SGST:/);
  assert.match(interStateHtml,/class="field-label">IGST:/);

  const intraStateHtml=await render({
    isInterStateSupply:false,orderTax:9,orderTaxAmount:50.01,orderSgstTaxAmount:50,orderIgstTax:0,orderIgstTaxAmount:0
  });
  assert.match(intraStateHtml,/class="field-label">CGST:/);
  assert.match(intraStateHtml,/class="field-label">SGST:/);
  assert.doesNotMatch(intraStateHtml,/class="field-label">IGST:/);
  assert.match(intraStateHtml,/data-field-key="cgst"[^>]*>[\s\S]*?50\.01/);
  assert.match(intraStateHtml,/data-field-key="sgst"[^>]*>[\s\S]*?50(?:\.00)?/);
  assert.match(intraStateHtml,/SGST<\/span><b>₹ 50\.00<\/b>/,
    "the custom invoice summary preserves the exact SGST paise remainder");
});

test("legacy invoice print still renders from the existing print settings",async()=>{
  const html=await ejs.renderFile(templatePath,{...locals,invoiceConfig:baseConfig});
  assert.match(html,/Sample Business/);
  assert.match(html,/Sample Customer/);
  assert.match(html,/Sample product/);
  assert.match(html,/Invoice Total/);
});

test("custom invoice design renders mapped fields, item table and imported PDF reference",async()=>{
  const invoiceConfig={
    ...baseConfig,
    design:{
      enabled:true,
      activeTemplateId:"imported-design",
      templates:[{
        id:"imported-design",name:"Imported",pageSize:"A4",orientation:"portrait",
        background:{url:"/uploads/invoice-designs/64b000000000000000000001-0123456789abcdef01234567.pdf",type:"pdf",locked:true,visible:true},
        blocks:[
          {id:"business",type:"field",fieldKey:"company_name",label:"Business",x:5,y:5,w:40,h:5,fontSize:14,bold:true,align:"left",color:"#172335",visible:true},
          {id:"note",type:"text",text:"Thank you for your business",label:"",x:5,y:90,w:50,h:5,fontSize:9,bold:false,align:"left",color:"#172335",visible:true},
          {id:"items",type:"items_table",fieldKey:"",label:"Items",x:5,y:40,w:90,h:30,fontSize:8,bold:false,align:"left",color:"#172335",visible:true},
          {id:"totals",type:"totals",fieldKey:"",label:"Totals",x:65,y:75,w:30,h:15,fontSize:9,bold:false,align:"right",color:"#172335",visible:true}
        ]
      }]
    }
  };
  const html=await ejs.renderFile(templatePath,{...locals,invoiceConfig});
  assert.match(html,/design-sheet/);
  assert.match(html,/data-page-item-count="1"/);
  assert.match(html,/data-page-first-item="1"/);
  assert.match(html,/data-page-last-item="1"/);
  assert.match(html,/Imported invoice background/);
  assert.match(html,/Sample Business/);
  assert.match(html,/Thank you for your business/);
  assert.match(html,/Sample product/);
  assert.match(html,/Invoice total/);
  assert.doesNotMatch(html,/Receiver&#39;s Details/);
});



test("print renderer applies the row-specific fit measured by invoice pagination",async()=>{
  const {buildInvoiceDesignPages}=require("../utils/invoiceDesignPagination");
  const template={
    id:"auto-fit-print",
    name:"Auto-fit print",
    pageSize:"A4",
    orientation:"portrait",
    blocks:[
      {
        id:"items",type:"items_table",x:5,y:20,w:90,h:40,fontSize:12,
        tableCellPadding:4,visible:true,
        columns:[
          {key:"description",label:"Description",width:28,visible:true},
          {key:"amount",label:"Amount",width:72,visible:true}
        ]
      },
      {id:"totals",type:"totals",x:65,y:82,w:30,h:15,fontSize:11,visible:true}
    ]
  };
  const items=[{
    orderName:"cotton fabric garment finishing work ".repeat(40),
    quantity:1,qtyUnit:"PCS",unitPrice:100,shortPcs:0
  }];
  const pages=buildInvoiceDesignPages(template,items);
  const row=pages[0].rows[0];
  assert.equal(row.autoFitted,true);
  assert.ok(row.fontSize<12);
  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:items,
    invoiceConfig:{
      ...baseConfig,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    },
    invoicePages:pages
  });
  assert.match(html,/data-auto-fitted="true"/);
  assert.match(html,new RegExp('data-estimated-font-size="'+row.fontSize+'"'));
  assert.match(html,new RegExp('font-size:'+row.fontSize+'px'));
  assert.match(html,new RegExp('data-estimated-cell-padding="'+row.cellPaddingPx+'"'));
});
test("custom invoice tables align numeric columns and emphasize totals without changing amounts",async()=>{
  const invoiceConfig={
    ...baseConfig,
    design:{
      enabled:true,
      activeTemplateId:"readable-design",
      templates:[{
        id:"readable-design",
        name:"Readable design",
        pageSize:"A4",
        orientation:"portrait",
        blocks:[
          {
            id:"items",
            type:"items_table",
            x:5,y:20,w:90,h:40,fontSize:12,color:"#172335",visible:true,
            tableHeaderBackground:"#244d70",tableHeaderColor:"#ffffff",tableBorderColor:"#c8d8e7",
            columns:[
              {key:"sr",label:"#",width:10,visible:true},
              {key:"description",label:"Product",width:50,visible:true},
              {key:"quantity",label:"Qty",width:10,visible:true},
              {key:"unitPrice",label:"Rate",width:15,visible:true},
              {key:"amount",label:"Amount",width:15,visible:true}
            ]
          },
          {id:"totals",type:"totals",x:65,y:65,w:30,h:25,fontSize:11,visible:true}
        ]
      }]
    }
  };
  const html=await ejs.renderFile(templatePath,{...locals,invoiceConfig});
  assert.match(html,/class="design-cell is-centered"/);
  assert.match(html,/class="design-cell is-numeric"/);
  assert.doesNotMatch(html,/class="design-cell is-numeric is-nowrap"/,"numeric cells must be allowed to wrap instead of spilling into adjacent columns");
  assert.match(html,/text-align:right/);
  assert.match(html,/\.design-totals \.grand/);
  assert.match(html,/font-variant-numeric:tabular-nums/);
  assert.match(html,/>200\.00<\/span>/);
  assert.match(html,/>₹ 236\.00<\/b>/);
});


test("item-table headings keep fixed vertical padding while respecting editable horizontal padding",async()=>{
  const template={
    id:"header-padding-contract",
    name:"Header padding contract",
    pageSize:"A4",
    orientation:"portrait",
    blocks:[{
      id:"items",type:"items_table",x:5,y:20,w:90,h:40,fontSize:10,
      tableCellPadding:10,visible:true,
      columns:[
        {key:"description",label:"Description",width:60,visible:true,order:0},
        {key:"amount",label:"Amount",width:40,visible:true,order:1}
      ]
    }]
  };
  const items=[{orderName:"Cotton fabric",quantity:1,qtyUnit:"PCS",unitPrice:100,shortPcs:0}];
  const pages=buildInvoiceDesignPages(template,items);
  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:items,
    invoiceConfig:{
      ...baseConfig,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    },
    invoicePages:pages
  });
  const headerStart=html.indexOf("<th data-column-key");
  const headerEnd=headerStart<0?-1:html.indexOf(">",headerStart);
  const headerCell=headerStart>=0&&headerEnd>headerStart?html.slice(headerStart,headerEnd+1):"";
  assert.ok(headerCell,"the live item table must render its column heading");
  assert.ok(headerCell.includes("padding-left:10px"));
  assert.ok(headerCell.includes("padding-right:10px"));
  assert.equal(headerCell.includes("padding:"),false,
    "the inline shorthand must not override the stylesheet's fixed vertical header padding");
  assert.ok(html.includes("padding-top:2mm;padding-bottom:2mm"),
    "the rendered header keeps the same 2 mm top and bottom padding used by pagination");
});


test("large numeric invoice amounts wrap inside their own table cells",async()=>{
  const template={
    id:"large-number-wrapping",
    name:"Large number wrapping",
    pageSize:"A4",
    orientation:"portrait",
    blocks:[{
      id:"items",type:"items_table",x:5,y:20,w:90,h:40,fontSize:8,
      tableCellPadding:4,visible:true,
      columns:[
        {key:"amount",label:"Amount",width:5,visible:true,order:0},
        {key:"description",label:"Description",width:95,visible:true,order:1}
      ]
    }]
  };
  const items=[{
    orderName:"High-value order line",quantity:999,qtyUnit:"PCS",
    unitPrice:999999999999,shortPcs:0
  }];
  const pages=buildInvoiceDesignPages(template,items);
  const row=pages[0].rows[0];
  const amountEstimate=row.columnEstimates.find(column=>column.key==="amount");
  assert.ok(amountEstimate.estimatedLines>1,"long financial values should be measured as wrapped content");
  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:items,
    invoiceConfig:{
      ...baseConfig,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    },
    invoicePages:pages
  });
  assert.match(html,/class="design-cell is-numeric" data-column-key="amount"[^>]*data-estimated-lines="[2-9]/);
  assert.doesNotMatch(html,/class="design-cell is-numeric is-nowrap"/);
});

test("print renderer uses final-page auto-fit measurements beside invoice totals",async()=>{
  const template={
    id:"final-page-auto-fit",
    name:"Final page auto-fit",
    pageSize:"A4",
    orientation:"portrait",
    blocks:[
      {
        id:"items",type:"items_table",x:5,y:20,w:90,h:20,fontSize:8,
        tableCellPadding:4,visible:true,
        columns:[
          {key:"description",label:"Description",width:20,visible:true},
          {key:"amount",label:"Amount",width:80,visible:true}
        ]
      },
      {id:"totals",type:"totals",x:65,y:35,w:30,h:8,fontSize:9,visible:true}
    ]
  };
  const items=[{
    orderName:"premium embroidered fabric finishing instructions with custom measurements ".repeat(5),
    quantity:1,qtyUnit:"PCS",unitPrice:100,shortPcs:0
  }];
  const pages=buildInvoiceDesignPages(template,items);
  const row=pages[0].rows[0];
  assert.equal(pages.length,1);
  assert.equal(row.finalPageAutoFitted,true);
  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:items,
    invoiceConfig:{
      ...baseConfig,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    },
    invoicePages:pages
  });
  assert.match(html,/data-final-page-auto-fitted="true"/);
  assert.match(html,new RegExp('data-estimated-font-size="'+row.fontSize+'"'));
  assert.match(html,new RegExp('font-size:'+row.fontSize+'px'));
  assert.match(html,new RegExp('height:'+row.rowHeightMm.toFixed(2)+'mm'));
  assert.match(html,/data-block-id="totals"/);
});

test("multipage print shows page ranges and continued captions without overlapping the business header",async()=>{
  const template={
    id:"multipage-context",
    name:"Multipage context",
    pageSize:"A4",
    orientation:"portrait",
    blocks:[
      {id:"business",type:"field",fieldKey:"company_name",label:"",x:5,y:3,w:65,h:5,fontSize:18,bold:true,visible:true},
      {id:"items-caption",type:"text",text:"ITEM DETAILS",label:"Item details",x:5,y:17.2,w:90,h:2.2,fontSize:8.8,bold:true,visible:true},
      {
        id:"items",type:"items_table",x:5,y:20,w:90,h:22,fontSize:8,
        tableCellPadding:2,visible:true,
        columns:[
          {key:"description",label:"Product description",width:70,visible:true},
          {key:"amount",label:"Amount",width:30,visible:true}
        ]
      },
      {id:"totals",type:"totals",x:65,y:82,w:30,h:15,fontSize:9,visible:true},
      {id:"signature",type:"field",fieldKey:"signature",label:"",x:65,y:96,w:30,h:3,fontSize:8,visible:true}
    ]
  };
  const items=Array.from({length:20},(_,index)=>({
    orderName:"Product "+(index+1),quantity:1,qtyUnit:"PCS",unitPrice:100,shortPcs:0
  }));
  const pages=buildInvoiceDesignPages(template,items);
  assert.ok(pages.length>1);
  assert.equal(pages[0].isContinuation,false);
  assert.equal(pages[1].isContinuation,true);
  assert.equal(pages[0].firstItemNumber,1);
  assert.equal(pages[0].lastItemNumber,pages[1].firstItemNumber-1);
  assert.equal(pages[pages.length-1].isFinalPage,true);

  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:items,
    invoiceConfig:{
      ...baseConfig,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    },
    invoicePages:pages
  });
  assert.match(html,/ITEM DETAILS/);
  assert.match(html,/ITEM DETAILS · CONTINUED/);
  assert.match(html,new RegExp('Items 1–'+pages[0].lastItemNumber+' · Page 1 of '+pages.length));
  assert.match(html,new RegExp('data-page-continuation="true"'));
  assert.match(html,new RegExp('data-page-first-item="'+pages[1].firstItemNumber+'"'));
  assert.doesNotMatch(html,/class="design-page-number"/,"prebuilt caption should own page numbering instead of a floating badge near the logo");
});



test("transport invoice prints the saved LR number separately from the delivery challan",async()=>{
  const {createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const design=createInvoiceDesignTemplate("transport-lr-regression","transport-logistics");
  const blocks=new Map(design.blocks.map(block=>[block.id,block]));
  const invoicePanel=blocks.get("invoice-panel");
  const lrField=blocks.get("lr-no");
  const challanField=blocks.get("challan-no");
  const itemsCaption=blocks.get("items-caption");
  const itemTable=blocks.get("item-table");

  assert.ok(invoicePanel&&lrField&&challanField&&itemsCaption&&itemTable,
    "the transport layout includes a dedicated LR field, delivery challan and item section");
  assert.equal(lrField.fieldKey,"lr_no");
  assert.equal(challanField.fieldKey,"challan_no");
  assert.equal(lrField.label,"LR / consignment no.");
  assert.equal(challanField.label,"Delivery challan no.","transport references use a transport-specific challan label");
  const standardDesign=createInvoiceDesignTemplate("standard-challan-label","modern-business");
  assert.equal(standardDesign.blocks.find(block=>block.id==="challan-no").label,"Challan no.",
    "non-transport designs must not imply every reference is a delivery challan");
  assert.ok(lrField.y+lrField.h<=invoicePanel.y+invoicePanel.h,
    "LR number remains inside the invoice details panel");
  assert.ok(challanField.y+challanField.h<=invoicePanel.y+invoicePanel.h,
    "delivery challan remains inside the invoice details panel");
  assert.ok(itemsCaption.y>=invoicePanel.y+invoicePanel.h,
    "item heading starts after the invoice details panel");
  assert.ok(itemTable.y>itemsCaption.y,
    "item table remains below its heading");

  const html=await ejs.renderFile(templatePath,{
    ...locals,
    orderLrNo:"LR-208",
    clientChallanNumber:"DC-208",
    invoiceConfig:{
      ...baseConfig,
      design:{enabled:true,activeTemplateId:design.id,templates:[design]}
    },
    invoicePages:buildInvoiceDesignPages(design,locals.subOrders,{
      itemColumns:design.blocks.find(block=>block.type==="items_table").columns,
      discountRate:0
    })
  });
  assert.match(html,/LR-208/,"the saved LR number is printed");
  assert.match(html,/DC-208/,"the delivery challan is printed separately");
});



test("transport preview shows a real LR number and a separate delivery challan",async()=>{
  const {getInvoiceTemplatePreviewData}=await import("../../frontend/src/utils/invoiceTemplatePreviewData.js");
  const preview=getInvoiceTemplatePreviewData("transport-logistics",new Date("2026-12-17T12:00:00Z"));
  assert.equal(preview.fields.lr_no,"LR-208");
  assert.equal(preview.fields.challan_no,"DC-208");
});

test("invoice payment terms never renders Advance as Net Advance days",async()=>{
  const {createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const design=createInvoiceDesignTemplate("advance-payment-terms","modern-business");
  const render=paymentTerm=>ejs.renderFile(templatePath,{
    ...locals,
    paymentTerm,
    invoiceConfig:{
      ...baseConfig,
      design:{enabled:true,activeTemplateId:design.id,templates:[design]}
    },
    invoicePages:buildInvoiceDesignPages(design,locals.subOrders,{
      itemColumns:design.blocks.find(block=>block.type==="items_table").columns,
      discountRate:0
    })
  });
  const advanceHtml=await render("Advance");
  assert.match(advanceHtml,/Pay in advance/);
  assert.doesNotMatch(advanceHtml,/Net Advance days/i);
  const netHtml=await render("30");
  assert.match(netHtml,/Net 30 days/);
  const customHtml=await render("Due on receipt");
  assert.match(customHtml,/Due on receipt/);
});

test("all ready-made industry templates keep page counters and continued headings on long invoices",async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const items=Array.from({length:24},(_,index)=>({
    orderName:"Industry sample product "+(index+1)+" with printed item detail",
    designNumber:"SKU-"+String(index+1).padStart(3,"0"),
    hsnCode:"5208",
    quantity:2,
    qtyUnit:"PCS",
    unitPrice:125,
    shortPcs:0
  }));

  for(const preset of INVOICE_DESIGN_PRESETS){
    const design=createInvoiceDesignTemplate("multipage-"+preset.key,preset.key);
    const pages=buildInvoiceDesignPages(design,items,{
      itemColumns:preset.columns,
      discountRate:0
    });
    assert.ok(pages.length>1,preset.key+" should paginate a long item list");
    assert.equal(pages[0].isContinuation,false,preset.key+" starts at the first item page");
    assert.ok(pages.some(page=>page.isContinuation),preset.key+" marks continued item pages");
    assert.equal(pages[pages.length-1].isFinalPage,true,preset.key+" marks its final page");
    assert.ok(pages.every(page=>page.totalPages===pages.length),preset.key+" gives every page the same total count");
    pages.forEach(page=>{
      assert.equal(
        page.blocks.some(block=>block.id==="items-caption"),
        true,
        preset.key+" keeps the item heading visible on page "+page.pageNumber
      );
      assert.equal(
        page.blocks.some(block=>block.type==="items_table"),
        page.rows.length>0,
        preset.key+" shows the item table only when that page has item rows"
      );
      assert.equal(
        page.blocks.some(block=>block.type==="totals"),
        page.isFinalPage,
        preset.key+" shows invoice totals only on the final page"
      );
      assert.equal(
        page.blocks.some(block=>block.fieldKey==="signature"),
        page.isFinalPage,
        preset.key+" shows the signatory only on the final page"
      );
    });

    let expectedItem=1;
    pages.forEach(page=>{
      if(!page.rows.length)return;
      assert.equal(page.firstItemNumber,expectedItem,preset.key+" keeps the item sequence continuous");
      assert.equal(page.lastItemNumber,expectedItem+page.rows.length-1,preset.key+" reports the correct final item on each page");
      expectedItem+=page.rows.length;
    });
    assert.equal(expectedItem,items.length+1,preset.key+" prints every item exactly once");

    const html=await ejs.renderFile(templatePath,{
      ...locals,
      subOrders:items,
      invoiceConfig:{
        ...baseConfig,
        design:{enabled:true,activeTemplateId:design.id,templates:[design]}
      },
      invoicePages:pages
    });
    const counterLabels=Array.from(html.matchAll(/class="design-item-caption-meta">([^<]*)<\/span>/g))
      .map(match=>match[1]);
    assert.equal(counterLabels.length,pages.length,preset.key+" renders one visible page counter per page");
    pages.forEach(page=>{
      assert.ok(
        counterLabels.some(label=>label.includes("Page "+page.pageNumber+" of "+pages.length)),
        preset.key+" displays the correct page counter on page "+page.pageNumber
      );
    });
    if(pages.some(page=>page.isContinuation)){
      assert.match(html,/class="design-item-caption-title">[^<]*· CONTINUED<\/span>/,
        preset.key+" displays a continued heading on later item pages");
    }
    assert.doesNotMatch(html,/class="design-page-number"/,
      preset.key+" uses its visible caption for numbering instead of a floating badge");
  }
});

test("all industry templates keep totals and signatures on a separate closing-only page when an item needs expanded space",async()=>{
  const {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate}=await import("../../frontend/src/utils/invoiceTemplateLibrary.js");
  const item={
    orderName:"Embroidered fabric finishing instructions with custom measurements ".repeat(8),
    designNumber:"LONG-JOB-001",
    hsnCode:"5208",
    quantity:1,
    qtyUnit:"PCS",
    unitPrice:125,
    shortPcs:0
  };

  for(const preset of INVOICE_DESIGN_PRESETS){
    const template=createInvoiceDesignTemplate("closing-only-"+preset.key,preset.key);
    const table=template.blocks.find(block=>block.type==="items_table");
    assert.ok(table,preset.key+" has an item table");
    table.h=5;
    table.autoFitText=false;

    const pages=buildInvoiceDesignPages(template,[item],{
      itemColumns:preset.columns,
      discountRate:0,
      autoFitText:false
    });
    assert.ok(pages.length>=2,preset.key+" creates a separate closing page");
    const itemPage=pages.find(page=>page.rows.length>0);
    const closingPage=pages[pages.length-1];
    assert.ok(itemPage,preset.key+" keeps its item on a printable page");
    assert.equal(itemPage.expandedTableForItem,true,preset.key+" expands the tall item table");
    assert.equal(itemPage.rows.length,1,preset.key+" does not duplicate or lose the item");
    assert.equal(closingPage.closingOnly,true,preset.key+" clearly identifies the summary page");
    assert.equal(closingPage.rows.length,0,preset.key+" summary page has no item rows");
    assert.equal(closingPage.blocks.some(block=>block.type==="items_table"),false,preset.key+" summary page has no empty item table");
    assert.equal(closingPage.blocks.some(block=>block.type==="totals"),true,preset.key+" totals remain on the summary page");
    assert.equal(closingPage.blocks.some(block=>block.fieldKey==="signature"),true,preset.key+" signatory remains on the summary page");
    assert.equal(itemPage.blocks.some(block=>block.type==="items_table"),true,preset.key+" expanded page retains its item table");
    assert.equal(itemPage.blocks.some(block=>block.type==="totals"),false,preset.key+" totals do not overlap the expanded table");

    const html=await ejs.renderFile(templatePath,{
      ...locals,
      subOrders:[item],
      invoiceConfig:{
        ...baseConfig,
        design:{enabled:true,activeTemplateId:template.id,templates:[template]}
      },
      invoicePages:pages
    });
    assert.match(html,/INVOICE SUMMARY/,preset.key+" labels the closing-only page");
    assert.match(html,new RegExp("Page "+closingPage.pageNumber+" of "+pages.length),preset.key+" numbers the summary page");
    assert.doesNotMatch(
      html.split('<div class="design-sheet').pop()||"",
      /data-block-type="items_table"/,
      preset.key+" does not print an empty item table on the summary page"
    );
  }
});

test("fallback page-number badge stays inside configured printer-safe margins",async()=>{
  const template={
    id:"badge-safe-margin",
    name:"Badge safe margin",
    pageSize:"A4",
    orientation:"portrait",
    printMargins:{top:10,right:8,bottom:4,left:4},
    blocks:[
      {id:"business",type:"field",fieldKey:"company_name",label:"",x:5,y:5,w:55,h:5,fontSize:14,visible:true},
      {id:"items",type:"items_table",x:5,y:30,w:90,h:45,fontSize:8,visible:true,
       columns:[{key:"description",label:"Description",width:70,visible:true},{key:"amount",label:"Amount",width:30,visible:true}]}
    ]
  };
  const invoiceConfig={
    ...baseConfig,
    design:{enabled:true,activeTemplateId:template.id,templates:[template]}
  };
  const pages=[{
    pageNumber:1,totalPages:2,firstItemNumber:1,lastItemNumber:1,
    blocks:template.blocks,rows:[]
  }];
  const html=await ejs.renderFile(templatePath,{...locals,invoiceConfig,invoicePages:pages});
  assert.match(html,/\.design-page-number\{[^}]*right:8mm;top:10mm;/);
  assert.match(html,/class="design-page-number">Page 1 of 2/);

  const zeroMargins={
    ...invoiceConfig,
    design:{
      ...invoiceConfig.design,
      templates:[{...template,printMargins:{top:0,right:0,bottom:0,left:0}}]
    }
  };
  const defaultSafeHtml=await ejs.renderFile(templatePath,{
    ...locals,invoiceConfig:zeroMargins,invoicePages:pages
  });
  assert.match(defaultSafeHtml,/\.design-page-number\{[^}]*right:4mm;top:4mm;/);
});

test("closing-only invoice page is clearly labelled as the invoice summary and has no empty item table",async()=>{
  const template={
    id:"closing-page-context",
    name:"Closing page context",
    pageSize:"A4",
    orientation:"portrait",
    blocks:[
      {id:"items-caption",type:"text",text:"ITEM DETAILS",label:"Item details",x:5,y:17.2,w:90,h:2.2,fontSize:8.8,bold:true,visible:true},
      {
        id:"items",type:"items_table",x:5,y:20,w:90,h:22,fontSize:8,
        tableCellPadding:2,visible:true,
        columns:[{key:"description",label:"Description",width:70,visible:true},{key:"amount",label:"Amount",width:30,visible:true}]
      },
      {id:"totals",type:"totals",x:65,y:25,w:30,h:15,fontSize:9,visible:true},
      {id:"signature",type:"field",fieldKey:"signature",label:"",x:65,y:48,w:30,h:4,fontSize:8,visible:true}
    ]
  };
  const items=Array.from({length:12},(_,index)=>({
    orderName:"Item "+(index+1),quantity:1,qtyUnit:"PCS",unitPrice:100,shortPcs:0
  }));
  const pages=buildInvoiceDesignPages(template,items);
  const closingPage=pages[pages.length-1];
  assert.equal(closingPage.closingOnly,true);
  assert.equal(closingPage.rows.length,0);
  assert.ok(closingPage.blocks.some(block=>block.type==="totals"));
  assert.ok(!closingPage.blocks.some(block=>block.type==="items_table"));

  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:items,
    invoiceConfig:{
      ...baseConfig,
      design:{enabled:true,activeTemplateId:template.id,templates:[template]}
    },
    invoicePages:pages
  });
  assert.match(html,/data-page-closing-only="true"/);
  assert.match(html,/INVOICE SUMMARY/);
  assert.match(html,new RegExp('Page '+closingPage.pageNumber+' of '+closingPage.totalPages));

  const renderedSheets=Array.from(html.matchAll(/<div class="design-sheet[^"]*"([^>]*)>/g))
    .map(match=>match[1]);
  assert.equal(renderedSheets.length,pages.length,"every physical page must render a measured page wrapper");
  const readSheetAttribute=(attributes,name)=>attributes.match(new RegExp(name+'="([^"]*)"'))?.[1]??null;
  renderedSheets.forEach((attributes,index)=>{
    const page=pages[index];
    assert.equal(readSheetAttribute(attributes,"data-page-number"),String(page.pageNumber));
    assert.equal(readSheetAttribute(attributes,"data-page-total-pages"),String(pages.length));
    assert.equal(readSheetAttribute(attributes,"data-invoice-total-items"),String(items.length));
    assert.equal(readSheetAttribute(attributes,"data-page-item-count"),String(page.rows.length));
    assert.equal(readSheetAttribute(attributes,"data-page-first-item"),String(Number(page.firstItemNumber)||0));
    assert.equal(readSheetAttribute(attributes,"data-page-last-item"),String(Number(page.lastItemNumber)||0));
  });
  const closingPageMarkup=html.split('<div class="design-sheet').pop()||"";
  assert.ok(closingPageMarkup.includes('data-block-type="totals"'));
  assert.ok(!closingPageMarkup.includes('data-block-type="items_table"'));
});


test("printed invoice line values use the same currency rounding as the saved subtotal",async()=>{
  const line={orderName:"Fractional metre fabric",designNumber:"MTR-1234",hsnCode:"5208",
    qtyUnit:"MTR",MTR:1.234,quantity:0,shortPcs:0,unitPrice:12.34};
  const total=45.69;
  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:[line,line,line],
    orderSubTotal:total,
    orderTotalCost:total,
    orderDisRate:0,
    orderDiscountAmount:0,
    orderTax:0,
    orderTaxAmount:0,
    orderSgstTaxAmount:0,
    orderIgstTax:0,
    orderIgstTaxAmount:0,
    orderFinalRevenue:total,
    orderFinalRevenueRoundOff:0.31,
    orderFinalRevenueAfterRoundOff:46,
    orderFinalRevenueInWords:"Forty-six only",
    dueAmount:46,
    invoiceConfig:baseConfig
  });
  const roundedLineAmounts=html.match(/<td[^>]*>15\.23<\/td>/g)||[];
  assert.equal(roundedLineAmounts.length,3,
    "each displayed line must be rounded before it contributes to the subtotal");
  assert.match(html,/<td class="right"><b>45\.69<\/b><\/td>/,
    "the displayed subtotal must equal the sum of the printed line amounts");
});


test("standard and visual-builder print layouts use the shared paise allocation",async()=>{
  const subOrders=Array.from({length:3},(_,index)=>({
    orderName:"Small taxable item "+(index+1),designNumber:"P-"+(index+1),hsnCode:"1234",
    qtyUnit:"PCS",quantity:1,shortPcs:0,unitPrice:0.05
  }));
  const lineFinancials=buildInvoiceLineFinancials(subOrders,10);
  const financialLocals={
    ...locals,
    subOrders,
    invoiceLineFinancials:lineFinancials.lines,
    orderSubTotal:0.15,
    orderDiscountAmount:0.02,
    orderDisRate:10,
    orderTotalCost:0.13,
    orderTax:0,
    orderTaxAmount:0,
    orderSgstTaxAmount:0,
    orderIgstTax:0,
    orderIgstTaxAmount:0,
    orderFinalRevenue:0.13,
    orderFinalRevenueRoundOff:0,
    orderFinalRevenueAfterRoundOff:0.13,
    orderFinalRevenueInWords:"Thirteen paise only",
    dueAmount:0.13,
    invoiceConfig:{
      ...baseConfig,
      itemColumns:[
        {key:"sr",label:"#",visible:true,order:0,width:10},
        {key:"description",label:"Description",visible:true,order:1,width:30},
        {key:"unitPrice",label:"Rate",visible:true,order:2,width:15},
        {key:"amount",label:"Amount",visible:true,order:3,width:20},
        {key:"taxable",label:"Taxable",visible:true,order:4,width:25}
      ]
    }
  };

  const standardHtml=await ejs.renderFile(templatePath,financialLocals);
  const standardItemTable=standardHtml.match(/<table class="items">([\s\S]*?)<\/table>/)?.[1]||"";
  const standardBody=standardItemTable.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1]||"";
  const standardTaxableValues=Array.from(standardBody.matchAll(/<tr>([\s\S]*?)<\/tr>/g))
    .map(match=>Array.from(match[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)).map(cell=>cell[1].replace(/<[^>]*>/g,"").trim()).at(-1))
    .filter(value=>["0.04","0.05"].includes(value))
    .slice(0,3);
  assert.deepEqual(standardTaxableValues,["0.04","0.04","0.05"],
    "standard print allocates the two discount paise to the exact taxable item cells");
  assert.match(standardHtml,/<td class="right total">0\.13<\/td>/,
    "standard print taxable line values reconcile exactly to its summary");

  const design={
    id:"paise-allocation-design",name:"Paise allocation",pageSize:"A4",orientation:"portrait",
    blocks:[
      {id:"items-caption",type:"text",text:"ITEM DETAILS",label:"Item details",x:5,y:10,w:90,h:3,fontSize:9,bold:true,visible:true},
      {id:"item-table",type:"items_table",x:5,y:15,w:90,h:35,fontSize:8,visible:true,columns:[
        {key:"description",label:"Item",width:40,visible:true,order:0},
        {key:"amount",label:"Amount",width:30,visible:true,order:1},
        {key:"taxable",label:"Taxable",width:30,visible:true,order:2}
      ]},
      {id:"invoice-totals",type:"totals",x:60,y:60,w:35,h:25,fontSize:9,color:"#172335",visible:true,align:"right"}
    ]
  };
  const pages=buildInvoiceDesignPages(design,subOrders,{
    discountRate:10,invoiceLineFinancials:lineFinancials.lines
  });
  const visualHtml=await ejs.renderFile(templatePath,{
    ...financialLocals,
    invoiceConfig:{...financialLocals.invoiceConfig,design:{enabled:true,activeTemplateId:design.id,templates:[design]}},
    invoicePages:pages
  });
  const taxableCells=Array.from(visualHtml.matchAll(/data-column-key="taxable"[^>]*><span class="design-cell-text">([\s\S]*?)<\/span>/g))
    .map(match=>match[1])
    .filter(value=>/^\d+\.\d{2}$/.test(value));
  assert.deepEqual(taxableCells,["0.04","0.04","0.05"],
    "visual-builder print uses the exact same per-line taxable allocation");
});
