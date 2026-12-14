const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const ejs=require("ejs");
const {chromium}=require("playwright");
const {buildInvoiceDesignPages}=require("../utils/invoiceDesignPagination");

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
  publicUploadBaseUrl:"",
  profileLogoUrl:"data:image/svg+xml;base64,"+Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="256" viewBox="0 0 512 256"><rect width="512" height="256" fill="#214a70"/><circle cx="128" cy="128" r="70" fill="#ffffff"/><text x="230" y="150" font-size="90" fill="#ffffff">B</text></svg>').toString("base64"),
  profileHeaderTitle:"TAX INVOICE",profileCompanyName:"Sample Business",profileCompanyAddress:"Surat, Gujarat",
  profileEmailAddress:"office@example.com",profileWebsite:"example.com",profilePhoneNumber1:"9876543210",profilePhoneNumber2:"",
  profileGstNumber:"24ABCDE1234F1Z5",profilePanNumber:"ABCDE1234F",profileBankName:"Sample Bank",profileAccountNo:"1234567890",
  profileBranchName:"Surat",profileIfsc:"BANK0001234",clientChallanNumber:"CH-01",clientCompanyName:"Sample Customer",
  clientAddress:"Customer address",clientPhoneNumber:"9876543211",clientGstNumber:"24XYZDE1234F1Z5",clientState:"Gujarat",
  orderNumber:"INV-PRINT-001",createdAt:"14/12/2026",dueDate:"21/12/2026",paymentTerm:7,ewayBillNo:"N/A",
  orderPaidAmount:50,orderTotalCost:200,orderSubTotal:200,orderDisRate:0,orderDiscountAmount:0,orderTax:9,
  orderTaxAmount:9,orderIgstTax:0,orderIgstTaxAmount:0,orderFinalRevenue:236,orderFinalRevenueRoundOff:0,
  orderFinalRevenueAfterRoundOff:236,orderFinalRevenueInWords:"Two hundred thirty six only",paymentStatus:"Partial",
  dueAmount:186,creditAppliedAmount:0,payments:[]
};

function makeItems(count,{longDescriptions=false}={}){
  return Array.from({length:count},(_,index)=>({
    orderName:longDescriptions
      ?"Premium embroidered cotton fabric with custom finishing and measurement notes ".repeat(2)+" #"+(index+1)
      :"Product "+(index+1),
    designNumber:"D-"+String(index+1).padStart(3,"0"),
    hsnCode:"5208",
    quantity:1+(index%4),
    qtyUnit:"PCS",
    unitPrice:100+(index*5),
    shortPcs:0
  }));
}

function makeTemplate(pageSize="A4",orientation="portrait"){
  return {
    id:"browser-print-"+pageSize+"-"+orientation,
    name:"Browser print regression",
    pageSize,
    orientation,
    printMargins:{top:8,right:8,bottom:8,left:8},
    blocks:[
      {id:"logo",type:"logo",x:5,y:4,w:14,h:8,fontSize:10,visible:true},
      {id:"business",type:"field",fieldKey:"company_name",label:"Business",x:22,y:4,w:45,h:7,fontSize:16,bold:true,align:"left",color:"#172335",visible:true},
      {id:"invoice-no",type:"field",fieldKey:"invoice_no",label:"Invoice No.",x:72,y:4,w:23,h:7,fontSize:9,bold:true,align:"right",color:"#172335",visible:true},
      {id:"items-caption",type:"text",text:"ITEM DETAILS",label:"Item details",x:5,y:16,w:90,h:3,fontSize:9,bold:true,align:"left",color:"#172335",visible:true},
      {
        id:"items",type:"items_table",x:5,y:20,w:90,h:52,fontSize:8,
        tableCellPadding:3,visible:true,
        columns:[
          {key:"description",label:"Product description",width:70,visible:true},
          {key:"quantity",label:"Qty",width:10,visible:true},
          {key:"amount",label:"Amount",width:20,visible:true}
        ]
      },
      {id:"totals",type:"totals",x:65,y:78,w:30,h:12,fontSize:9,visible:true},
      {id:"gujarati-note",type:"text",text:"ગુજરાતી નોંધ · Thank you for your business",label:"Note",x:5,y:93,w:58,h:4,fontSize:9,visible:true}
    ]
  };
}

async function renderInvoice(template,items){
  const pages=buildInvoiceDesignPages(template,items,{
    itemColumns:baseConfig.itemColumns,
    discountRate:0
  });
  const invoiceConfig={
    ...baseConfig,
    pageSize:template.pageSize,
    design:{enabled:true,activeTemplateId:template.id,templates:[template]}
  };
  const html=await ejs.renderFile(templatePath,{
    ...locals,
    subOrders:items,
    invoiceConfig,
    invoicePages:pages
  });
  return {html,pages};
}

function countPdfPages(pdfBuffer){
  const source=pdfBuffer.toString("latin1");
  return (source.match(/\/Type\s*\/Page\b/g)||[]).length;
}

function readFirstMediaBox(pdfBuffer){
  const source=pdfBuffer.toString("latin1");
  const match=source.match(/\/MediaBox\s*\[([^\]]+)\]/);
  if(!match)return null;
  const values=match[1].trim().split(/\s+/u).map(Number);
  if(values.length!==4||values.some(value=>!Number.isFinite(value)))return null;
  return {
    widthPt:Math.abs(values[2]-values[0]),
    heightPt:Math.abs(values[3]-values[1])
  };
}

const pageSizesMm={
  A4:{width:210,height:297},
  A5:{width:148,height:210},
  Letter:{width:215.9,height:279.4}
};

test("Chromium print output matches invoice page geometry across supported paper sizes and orientations",{
  timeout:180000
},async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    for(const [pageSize,orientation] of [
      ["A4","portrait"],["A4","landscape"],
      ["A5","portrait"],["A5","landscape"],
      ["Letter","portrait"],["Letter","landscape"]
    ]){
      const template=makeTemplate(pageSize,orientation);
      const {html,pages}=await renderInvoice(template,makeItems(1));
      assert.equal(pages.length,1,pageSize+" "+orientation+" should be a single invoice page");

      await page.setContent(html,{waitUntil:"load"});
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>{
        const logo=document.querySelector('.design-block[data-block-type="logo"] img');
        return Boolean(logo&&logo.complete&&logo.naturalWidth>0);
      });

      const expected=pageSizesMm[pageSize];
      const expectedWidthMm=orientation==="landscape"?expected.height:expected.width;
      const expectedHeightMm=orientation==="landscape"?expected.width:expected.height;
      const dom=await page.evaluate(()=>{
        const sheet=document.querySelector(".design-sheet");
        const rect=sheet.getBoundingClientRect();
        const logo=sheet.querySelector('.design-block[data-block-type="logo"] img');
        const note=sheet.querySelector('#unused')||sheet.querySelector('[data-block-id="gujarati-note"]');
        const range=document.createRange();
        if(note)range.selectNodeContents(note);
        return {
          widthPx:rect.width,
          heightPx:rect.height,
          logoWidth:logo?.naturalWidth||0,
          logoHeight:logo?.naturalHeight||0,
          gujaratiText:note?.textContent||"",
          gujaratiFragments:range.getClientRects().length
        };
      });
      assert.ok(Math.abs(dom.widthPx-expectedWidthMm*96/25.4)<1.1,
        pageSize+" "+orientation+" screen page width should match its physical size");
      assert.ok(Math.abs(dom.heightPx-expectedHeightMm*96/25.4)<1.1,
        pageSize+" "+orientation+" screen page height should match its physical size");
      assert.ok(dom.logoWidth>0&&dom.logoHeight>0,"the actual rendered logo image should load");
      assert.match(dom.gujaratiText,/ગુજરાતી નોંધ/u);
      assert.ok(dom.gujaratiFragments>0,"Gujarati and English note text should produce browser layout fragments");

      await page.emulateMedia({media:"print"});
      const printCss=await page.evaluate(()=>{
        const sheet=document.querySelector(".design-sheet");
        const style=getComputedStyle(sheet);
        return {
          breakAfter:style.breakAfter,
          width:style.width,
          height:style.height
        };
      });
      assert.equal(printCss.breakAfter,"auto","the only/final invoice page must not force a trailing page break");
      assert.ok(printCss.width&&printCss.height);

      const pdf=await page.pdf({
        preferCSSPageSize:true,
        printBackground:true,
        displayHeaderFooter:false
      });
      assert.equal(countPdfPages(pdf),1,pageSize+" "+orientation+" PDF must contain exactly one page");
      const mediaBox=readFirstMediaBox(pdf);
      assert.ok(mediaBox,"the generated PDF should declare a physical page size");
      assert.ok(Math.abs(mediaBox.widthPt/72*25.4-expectedWidthMm)<1.3,
        pageSize+" "+orientation+" PDF width should match its paper size");
      assert.ok(Math.abs(mediaBox.heightPt/72*25.4-expectedHeightMm)<1.3,
        pageSize+" "+orientation+" PDF height should match its paper size");
      await page.emulateMedia({media:"screen"});
    }
    await page.close();
  }finally{
    await browser.close();
  }
});

test("Chromium PDF pagination preserves item sequence, continuation headings and invoice totals",{
  timeout:180000
},async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1200,height:1600}});
    const template=makeTemplate("A4","portrait");
    const items=makeItems(36,{longDescriptions:true});
    const {html,pages}=await renderInvoice(template,items);
    assert.ok(pages.length>1,"the pagination fixture should exercise multiple invoice pages");

    await page.setContent(html,{waitUntil:"load"});
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll(".design-block img"))
      .every(image=>image.complete&&image.naturalWidth>0));
    await page.emulateMedia({media:"print"});

    const rendered=await page.evaluate(()=>{
      const sheets=Array.from(document.querySelectorAll(".design-sheet"));
      return {
        pageCount:sheets.length,
        pageData:sheets.map(sheet=>{
          const rows=Array.from(sheet.querySelectorAll(".design-items tbody tr"));
          const captionTitle=sheet.querySelector(".design-item-caption-title");
          const captionMeta=sheet.querySelector(".design-item-caption-meta");
          const tableHeader=sheet.querySelector(".design-items thead");
          const totals=sheet.querySelector(".design-totals .grand b");
          return {
            itemNumbers:rows.map(row=>Number(row.getAttribute("data-item-number"))),
            headerVisible:Boolean(tableHeader&&tableHeader.getBoundingClientRect().height>0),
            headerDisplay:tableHeader?getComputedStyle(tableHeader).display:"",
            caption:[captionTitle?.textContent,captionMeta?.textContent].filter(Boolean).join(" ").replace(/\s+/gu," ").trim(),
            totalsText:totals?.textContent?.replace(/\s+/gu," ").trim()||"",
            breakAfter:getComputedStyle(sheet).breakAfter
          };
        }),
        invoiceNumber:document.querySelector('[data-block-id="invoice-no"]')?.textContent||"",
        businessName:document.querySelector('[data-block-id="business"]')?.textContent||""
      };
    });
    assert.equal(rendered.pageCount,pages.length);
    assert.match(rendered.invoiceNumber,/INV-PRINT-001/);
    assert.match(rendered.businessName,/Sample Business/);
    const itemNumbers=rendered.pageData.flatMap(pageData=>pageData.itemNumbers);
    assert.deepEqual(itemNumbers,items.map((item,index)=>index+1),
      "rendered rows across all printed sheets must preserve the saved item sequence");
    assert.ok(rendered.pageData.every(pageData=>pageData.headerVisible&&pageData.headerDisplay==="table-header-group"),
      "every continuation page should have a visible repeating table header");
    assert.ok(rendered.pageData.slice(1).every(pageData=>/continued/i.test(pageData.caption)),
      "continuation pages should identify their continued item section");
    assert.ok(rendered.pageData.slice(0,-1).every(pageData=>pageData.breakAfter==="page"),
      "every non-final invoice page should force a page break");
    assert.equal(rendered.pageData.at(-1).breakAfter,"auto",
      "the final invoice page should cancel the trailing page break");
    assert.ok(rendered.pageData.some(pageData=>/₹\s*236\.00/.test(pageData.totalsText)),
      "the rendered invoice grand total should remain unchanged");

    const pdf=await page.pdf({
      preferCSSPageSize:true,
      printBackground:true,
      displayHeaderFooter:false
    });
    assert.equal(countPdfPages(pdf),pages.length,
      "the Chromium-generated PDF page count must match the invoice page model");
    assert.ok(readFirstMediaBox(pdf),"the multipage PDF should declare its paper dimensions");
    await page.close();
  }finally{
    await browser.close();
  }
});
