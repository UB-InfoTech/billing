const FIELD_LABELS={
  company_name:"Business name",company_address:"Business address",company_gstin:"GSTIN",
  company_phone:"Phone",company_email:"Email",customer_name:"Customer name",
  customer_address:"Billing address",customer_phone:"Phone",customer_gstin:"GSTIN",
  customer_state:"State",invoice_title:"Invoice title",invoice_no:"Invoice number",
  invoice_date:"Invoice date",due_date:"Due date",lr_no:"LR / consignment no.",challan_no:"Challan no.",
  payment_terms:"Payment terms",eway_bill:"E-Way Bill",subtotal:"Subtotal",
  discount:"Discount",taxable_value:"Taxable value",cgst:"CGST",sgst:"SGST",
  igst:"IGST",shipping_charges:"Shipping charges",other_charges:"Other charges",round_off:"Round off",grand_total:"Invoice total",
  amount_paid:"Amount paid",credit_note_adjustment:"Credit Note adjustments applied",wallet_credit_applied:"Customer wallet credit applied",balance_due:"Balance due",amount_words:"Amount in words",
  bank_details:"Bank details",terms:"Terms and conditions",signature:"Authorised signatory"
};

const column=(key,label,width)=>({key,label,width,visible:true});
const INVOICE_DESIGN_PRESETS=[
 {key:"textile-wholesale",name:"Textile wholesale",category:"Textile & fabric",description:"Made for fabric wholesalers. Shows design numbers, fabric, pieces, cut, metres, rates and GST totals clearly.",accent:"#214a70",deep:"#122f4d",soft:"#edf3f8",border:"#c8d8e7",header:"band",pageSize:"A4",orientation:"landscape",columns:[column("sr","#",4),column("designNumber","Design No.",8),column("description","Fabric / item description",20),column("hsnCode","HSN",7),column("quantity","Pcs",5),column("qtyUnit","Unit",4),column("cut","Cut",5),column("MTR","MTR",8),column("shortPcs","Short",5),column("unitPrice","Rate",9),column("taxable","Taxable value",13),column("amount","Amount",12)]},
 {key:"garment-workshop",name:"Garment & job work",category:"Manufacturing",description:"For stitching and job-work businesses. Shows style references, garment details, quantities and work charges.",accent:"#32624f",deep:"#1e4034",soft:"#edf5f0",border:"#cbded3",header:"split",pageSize:"A4",orientation:"landscape",columns:[column("sr","#",4),column("designNumber","Style / design",11),column("description","Garment / work details",22),column("hsnCode","HSN",6),column("quantity","Quantity",7),column("qtyUnit","Unit",6),column("cut","Cut",6),column("shortPcs","Short pcs",6),column("unitPrice","Work rate",10),column("taxable","Taxable value",11),column("amount","Amount",11)]},
 {key:"embroidery-job-work",name:"Embroidery & textile job work",category:"Textile & manufacturing",description:"Made for embroidery and textile workshops. Keeps design, fabric, pieces, cut, metres and work charges together.",accent:"#70518f",deep:"#432d5c",soft:"#f4f0f8",border:"#ded2e9",header:"band",pageSize:"A4",orientation:"landscape",columns:[column("sr","#",4),column("designNumber","Design No.",10),column("description","Fabric / embroidery details",22),column("hsnCode","HSN",7),column("quantity","Pcs",10),column("qtyUnit","Unit",5),column("cut","Cut",5),column("MTR","MTR",7),column("shortPcs","Short",5),column("unitPrice","Work rate",9),column("taxable","Taxable value",8),column("amount","Amount",8)]},
 {key:"retail-counter",name:"Retail counter bill",category:"Retail & POS",description:"A compact counter bill for shops. Keeps product descriptions wide and prices easy to read on A5 paper.",accent:"#9a4b27",deep:"#6c3219",soft:"#fff3e9",border:"#efd5c1",header:"warm",pageSize:"A5",orientation:"portrait",columns:[column("sr","#",6),column("description","Product / item",40),column("quantity","Qty",10),column("qtyUnit","Unit",9),column("unitPrice","Rate",15),column("amount","Amount",20)]},
 {key:"fashion-retail",name:"Fashion & apparel store",category:"Retail & POS",description:"For clothing and fashion stores. Gives each style, colour or size a clear place beside its price.",accent:"#8c456f",deep:"#552943",soft:"#faf0f6",border:"#e8d0df",header:"center",pageSize:"A4",orientation:"portrait",columns:[column("sr","#",5),column("designNumber","Style No.",12),column("description","Item / colour / size",30),column("hsnCode","HSN",8),column("quantity","Qty",10),column("qtyUnit","Unit",5),column("unitPrice","Rate",13),column("amount","Amount",17)]},
 {key:"jewellery-premium",name:"Jewellery & ornaments",category:"Speciality retail",description:"A refined jewellery invoice for item codes, product details, quantities and transaction values.",accent:"#98763f",deep:"#332b1e",soft:"#f7f3e9",border:"#dccda9",header:"dark",pageSize:"A4",orientation:"portrait",columns:[column("sr","#",5),column("designNumber","Item code",15),column("description","Description / details",28),column("hsnCode","HSN",8),column("quantity","Qty",9),column("qtyUnit","Unit",5),column("unitPrice","Unit value",14),column("amount","Total value",16)]},
 {key:"electronics-distribution",name:"Electronics distribution",category:"Wholesale & distribution",description:"For electronics distributors. Gives model numbers, product details, quantities, discounts and GST values room to breathe.",accent:"#315ba0",deep:"#1b3769",soft:"#eef3ff",border:"#ccd8ef",header:"split",pageSize:"A4",orientation:"landscape",columns:[column("sr","#",5),column("designNumber","Model / SKU",12),column("description","Product description",22),column("hsnCode","HSN",9),column("quantity","Qty",8),column("qtyUnit","Unit",7),column("unitPrice","Rate",12),column("discount","Disc. %",6),column("taxable","Taxable value",10),column("amount","Amount",9)]},
 {key:"pharma-distribution",name:"Pharma distribution",category:"Wholesale & distribution",description:"For medicine stockists and pharmacies. Keeps batch or lot reference beside product, pack, quantity, discount and tax details.",accent:"#16766d",deep:"#104c47",soft:"#eaf6f4",border:"#c2e1dc",header:"center",pageSize:"A4",orientation:"landscape",columns:[column("sr","#",5),column("designNumber","Batch / lot",12),column("description","Medicine / product",22),column("hsnCode","HSN",9),column("quantity","Qty",8),column("qtyUnit","Pack",8),column("unitPrice","Rate",12),column("discount","Disc. %",6),column("taxable","Taxable value",9),column("amount","Amount",9)]},
 {key:"building-materials",name:"Building materials",category:"Construction & supplies",description:"For building-material suppliers. Keeps material grade or reference, descriptions, units, quantities and rates easy to compare.",accent:"#665747",deep:"#3e3429",soft:"#f5f1ec",border:"#ddd3c7",header:"band",pageSize:"A4",orientation:"landscape",columns:[column("sr","#",5),column("designNumber","Grade / size",10),column("description","Material description",22),column("hsnCode","HSN",9),column("quantity","Qty",9),column("qtyUnit","Unit",9),column("unitPrice","Rate",13),column("taxable","Taxable value",11),column("amount","Amount",12)]},
 {key:"professional-services",name:"Professional services",category:"Services",description:"For consultants and service businesses. Presents a service or project code, engagement, hours, fees and payment details with generous white space.",accent:"#3a596f",deep:"#233b4d",soft:"#eff4f7",border:"#d2dfe7",header:"minimal",pageSize:"A4",orientation:"portrait",columns:[column("sr","#",6),column("designNumber","Service code",10),column("description","Service / engagement",35),column("quantity","Hours / units",12),column("qtyUnit","Unit",9),column("unitPrice","Rate",13),column("amount","Fee",15)]},
 {key:"transport-logistics",name:"Transport & logistics",category:"Transport & logistics",description:"For transport businesses. Keeps consignment references with goods, packages and freight, while LR, delivery challan and E-Way Bill details stay in the header.",accent:"#3b556b",deep:"#243b4f",soft:"#eef3f7",border:"#d0dce5",header:"band",pageSize:"A4",orientation:"landscape",columns:[column("sr","#",5),column("designNumber","Consignment ref.",10),column("description","Goods / consignment",23),column("hsnCode","HSN",9),column("quantity","Packages",8),column("qtyUnit","Unit",8),column("unitPrice","Freight rate",13),column("taxable","Taxable value",11),column("amount","Freight",13)]},
 {key:"food-catering",name:"Food & catering",category:"Food & hospitality",description:"For caterers and food businesses. Lists package codes, menus, servings, unit rates and service charges clearly.",accent:"#a44f2c",deep:"#71361e",soft:"#fff3e9",border:"#f0d4c1",header:"warm",pageSize:"A4",orientation:"portrait",columns:[column("sr","#",5),column("designNumber","Package code",10),column("description","Menu / package",33),column("quantity","Servings",12),column("qtyUnit","Unit",9),column("unitPrice","Rate",14),column("taxable","Taxable value",8),column("amount","Amount",9)]},
 {key:"gst-wholesale",name:"GST wholesale invoice",category:"Wholesale & distribution",description:"For wholesale trade. Includes SKU or item code, product, HSN, quantity, taxable value, GST and payment details.",accent:"#364f68",deep:"#20364b",soft:"#eff3f7",border:"#cfd9e2",header:"split",pageSize:"A4",orientation:"portrait",columns:[column("sr","#",5),column("designNumber","SKU / item code",11),column("description","Product description",25),column("hsnCode","HSN",9),column("quantity","Qty",8),column("qtyUnit","Unit",7),column("unitPrice","Rate",12),column("taxable","Taxable value",11),column("amount","Amount",12)]},
 {key:"modern-business",name:"Modern business invoice",category:"General business",description:"A versatile everyday invoice with a clear customer section, item reference, description, totals and amount due.",accent:"#3569b6",deep:"#1d3c68",soft:"#edf4ff",border:"#cfddf1",header:"split",pageSize:"A4",orientation:"portrait",columns:[column("sr","#",5),column("designNumber","Reference",10),column("description","Description",27),column("hsnCode","HSN",9),column("quantity","Qty",8),column("qtyUnit","Unit",7),column("unitPrice","Rate",12),column("taxable","Taxable value",11),column("amount","Amount",11)]},
 {key:"executive-minimal",name:"Executive minimal",category:"General business",description:"A clean, understated design for businesses that prefer simple typography and plenty of white space.",accent:"#596473",deep:"#29323d",soft:"#f4f6f8",border:"#d8dee5",header:"minimal",pageSize:"A4",orientation:"portrait",columns:[column("sr","#",6),column("description","Description",43),column("quantity","Qty",11),column("qtyUnit","Unit",8),column("unitPrice","Rate",14),column("amount","Amount",18)]}
];

const block=(id,type,fieldKey,label,x,y,w,h,extra={})=>({
  id,type,fieldKey:fieldKey||"",label:label||"",text:"",x,y,w,h,
  fontSize:10,bold:false,align:"left",color:"#172335",
  backgroundColor:"transparent",borderColor:"#d8e0e9",borderWidth:0,
  borderRadius:0,padding:1,fontFamily:"Arial",italic:false,opacity:1,
  lineHeight:1.22,letterSpacing:0,textDecoration:"none",
  textTransform:"none",verticalAlign:"top",visible:true,showLabel:true,...extra
});
const field=(id,key,x,y,w,h,extra={})=>block(id,"field",key,FIELD_LABELS[key]||"Invoice field",x,y,w,h,extra);
const text=(id,value,x,y,w,h,extra={})=>block(id,"text","",value,x,y,w,h,{text:value,label:value,...extra});
const shape=(id,x,y,w,h,backgroundColor,extra={})=>block(id,"shape","","",x,y,w,h,{backgroundColor,...extra});
const line=(id,x,y,w,color="#cbd5e1")=>block(id,"divider","","Divider",x,y,w,.55,{color,borderWidth:0});
const logo=(id,x,y,w,h,extra={})=>block(id,"logo","logo","Business logo",x,y,w,h,{align:"center",padding:0,...extra});
const items=(id,x,y,w,h,preset,fontSize,padding)=>{
  const minimal=preset.header==="minimal";
  const softHeader=preset.header==="split";
  const darkHeader=preset.header==="dark";
  return block(id,"items_table","items","Invoice items",x,y,w,h,{
    fontSize,
    tableHeaderBackground:minimal?"#ffffff":softHeader?preset.soft:darkHeader?preset.deep:preset.accent,
    tableHeaderColor:minimal||softHeader?"#263b50":"#ffffff",
    tableBorderColor:preset.border,
    tableBorderWidth:minimal?.55:.75,
    tableCellPadding:padding,
    tableRowBackground:"#ffffff",
    tableAlternateRowBackground:minimal?"#f7f9fb":preset.soft,
    alternateRows:true,
    autoFitText:false,
    columns:preset.columns.map((item,index)=>({...item,order:index}))
  });
};
const totals=(id,x,y,w,h,preset,fontSize)=>block(id,"totals","totals","Invoice totals",x,y,w,h,{
  fontSize,color:preset.deep
});

function createInvoiceDesignTemplate(id,key="modern-business"){
  const preset=INVOICE_DESIGN_PRESETS.find(item=>item.key===key)||INVOICE_DESIGN_PRESETS.find(item=>item.key==="modern-business");
  const compact=preset.pageSize==="A5";
  const landscape=preset.orientation==="landscape";
  const transportLayout=preset.key==="transport-logistics";
  const isBand=preset.header==="band";
  const isDark=preset.header==="dark";
  const isWarm=preset.header==="warm";
  const isCenter=preset.header==="center";
  const isSplit=preset.header==="split";
  const brandFont=["jewellery-premium","professional-services","executive-minimal"].includes(preset.key)?"Georgia":"Arial";
  const blocks=[];

  // Landscape invoices use a shorter identity area and more vertical room for
  // the line-item table. A5 keeps a deliberately compact table and a larger
  // closing area; portrait A4 balances both without compressing the totals.
  const tableTop=landscape?(transportLayout?43:40.8):45.5;
  const tableHeight=landscape?(transportLayout?33.3:35.5):compact?27:35.5;
  const footerTop=tableTop+tableHeight+1;
  const footerHeight=100-footerTop-1;
  const itemFont=compact?11.5:landscape?12.4:12.8;
  const smallFont=compact?10.8:11.4;
  const panelTop=landscape?22.2:25;
  const panelHeight=landscape?(transportLayout?18:15.6):17.2;
  const titleTop=landscape?16.2:19.2;
  const headerRuleY=landscape?15.4:18.2;

  if(isBand){
    const height=landscape?15.6:18.5;
    blocks.push(shape("brand-band",0,0,100,height,preset.deep));
    blocks.push(field("company-name","company_name",5.5,landscape?2.0:2.4,71,landscape?4.1:5.4,{
      fontSize:compact?20:landscape?20.5:21.5,bold:true,color:"#ffffff",showLabel:false,lineHeight:1.08,fontFamily:brandFont
    }));
    blocks.push(field("company-address","company_address",5.7,landscape?6.3:8.1,70,landscape?2.1:3.0,{
      fontSize:10.8,color:"#f5f8fb",showLabel:false,lineHeight:1.15
    }));
    blocks.push(field("company-phone","company_phone",5.7,landscape?9.0:11.4,31,landscape?1.8:2.2,{
      fontSize:10.4,color:"#ffffff",showLabel:false
    }));
    blocks.push(field("company-email","company_email",37.5,landscape?9.0:11.4,35,landscape?1.8:2.2,{
      fontSize:10.1,color:"#ffffff",showLabel:false
    }));
    blocks.push(field("company-gstin","company_gstin",5.7,landscape?11.5:14.2,67,landscape?2.1:2.4,{
      fontSize:10.2,bold:true,color:"#ffffff",showLabel:true
    }));
    blocks.push(logo("business-logo",84,landscape?2.0:2.5,10.5,landscape?11.2:13.5,{
      backgroundColor:"#ffffff",borderColor:"#ffffff",borderWidth:.4,borderRadius:2
    }));
  }else if(isDark){
    const height=landscape?15.6:18.2;
    blocks.push(shape("dark-brand-band",0,0,100,height,preset.deep));
    blocks.push(shape("premium-accent-stripe",0,0,1.4,height,preset.accent));
    blocks.push(field("company-name","company_name",6.5,landscape?2.0:2.5,68,landscape?4.0:5.0,{
      fontSize:compact?18.5:landscape?19:20,bold:true,color:"#ffffff",showLabel:false,lineHeight:1.08,fontFamily:"Georgia",padding:2
    }));
    blocks.push(field("company-address","company_address",6.7,landscape?6.2:7.8,66,landscape?2.2:2.8,{
      fontSize:10.8,color:"#f3eee2",showLabel:false
    }));
    blocks.push(field("company-phone","company_phone",6.7,landscape?9.0:10.9,29,2,{
      fontSize:10.4,color:"#ffffff",showLabel:false
    }));
    blocks.push(field("company-email","company_email",36.5,landscape?9.0:10.9,36,2,{
      fontSize:10.2,color:"#ffffff",showLabel:false
    }));
    blocks.push(field("company-gstin","company_gstin",6.7,landscape?11.6:13.6,65,2.1,{
      fontSize:10.2,bold:true,color:"#f4dfb5",showLabel:true
    }));
    blocks.push(logo("business-logo",84,landscape?2.0:2.6,10.5,landscape?11.2:13.1,{
      backgroundColor:"#ffffff",borderColor:preset.accent,borderWidth:.7,borderRadius:1
    }));
  }else if(isWarm){
    const height=landscape?15.6:compact?18.5:18;
    blocks.push(shape("warm-header-panel",0,0,100,height,preset.soft));
    blocks.push(shape("warm-header-accent",0,0,100,1.15,preset.accent));
    blocks.push(shape("warm-header-base-rule",5,height-.7,90,.35,preset.border));
    blocks.push(logo("business-logo",5,landscape?2.4:2.8,11.5,landscape?10.2:11.8,{
      backgroundColor:"#ffffff",borderColor:preset.border,borderWidth:.5,borderRadius:2
    }));
    blocks.push(field("company-name","company_name",19,landscape?2.2:2.6,61,compact?6.8:landscape?4.1:4.8,{
      fontSize:compact?20.5:landscape?20:21,bold:true,color:preset.deep,showLabel:false,lineHeight:1.08,fontFamily:brandFont
    }));
    blocks.push(field("company-address","company_address",19.2,landscape?6.4:compact?9.6:7.6,60,landscape?2.1:compact?4.1:2.8,{
      fontSize:10.8,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-phone","company_phone",19.2,landscape?9.1:compact?14.0:10.7,27,compact?2.2:2,{
      fontSize:10.4,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-email","company_email",47,landscape?9.1:compact?14.0:10.7,32,compact?2.2:2,{
      fontSize:10.1,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-gstin","company_gstin",19.2,landscape?11.7:compact?16.3:13.3,60,compact?2.0:2.1,{
      fontSize:10.2,bold:true,color:preset.accent,showLabel:true
    }));
  }else if(isCenter){
    blocks.push(shape("top-accent",0,0,100,landscape?1.0:1.2,preset.accent));
    blocks.push(logo("business-logo",5,landscape?2.5:3.0,11.5,landscape?9.4:11.5));
    blocks.push(field("company-name","company_name",18.5,landscape?2.2:2.8,63,landscape?4.3:5.2,{
      fontSize:landscape?20:21.5,bold:true,align:"center",color:preset.deep,showLabel:false,fontFamily:brandFont
    }));
    blocks.push(field("company-address","company_address",18.5,landscape?6.5:8.2,63,landscape?2.2:3.0,{
      fontSize:10.8,align:"center",color:"#536579",showLabel:false
    }));
    blocks.push(field("company-phone","company_phone",20,landscape?9.2:11.5,28,2,{
      fontSize:10.3,align:"center",color:"#536579",showLabel:false
    }));
    blocks.push(field("company-email","company_email",49,landscape?9.2:11.5,31,2,{
      fontSize:10.1,align:"center",color:"#536579",showLabel:false
    }));
    blocks.push(field("company-gstin","company_gstin",20,landscape?11.6:14.2,60,2.1,{
      fontSize:10.2,bold:true,align:"center",color:preset.accent,showLabel:true
    }));
    blocks.push(line("header-rule",5,headerRuleY,90,preset.border));
  }else if(isSplit){
    blocks.push(shape("top-accent",0,0,100,1.25,preset.accent));
    blocks.push(logo("business-logo",5,2.6,10.8,10.2));
    blocks.push(field("company-name","company_name",18.5,2.3,49.5,4.1,{
      fontSize:20,bold:true,color:preset.deep,showLabel:false,lineHeight:1.08,fontFamily:brandFont
    }));
    blocks.push(field("company-address","company_address",18.7,6.6,49,2.2,{
      fontSize:10.7,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-phone","company_phone",18.7,9.1,25.5,2,{
      fontSize:10.3,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-email","company_email",45.2,9.1,22.5,2,{
      fontSize:10,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-gstin","company_gstin",18.7,11.6,49,2.2,{
      fontSize:10.2,bold:true,color:preset.accent,showLabel:true
    }));
    blocks.push(shape("invoice-identity-card",72,2.1,23,14.4,preset.soft,{
      borderColor:preset.border,borderWidth:.5,borderRadius:2
    }));
    blocks.push(field("invoice-heading","invoice_title",74,3.0,19,3.2,{
      fontSize:18.5,bold:true,align:"right",color:preset.accent,showLabel:false,lineHeight:1.05,fontFamily:brandFont
    }));
    blocks.push(text("split-invoice-number-label","INVOICE NO.",74,6.3,19,1.8,{
      fontSize:9.2,bold:true,align:"right",color:"#61748a",letterSpacing:.35
    }));
    blocks.push(field("invoice-number","invoice_no",74,8.2,19,2,{
      fontSize:10.8,bold:true,align:"right",color:preset.deep,showLabel:false
    }));
    blocks.push(text("split-invoice-date-label","DATE",74,10.4,19,1.8,{
      fontSize:9.2,bold:true,align:"right",color:"#61748a",letterSpacing:.35
    }));
    blocks.push(field("invoice-date","invoice_date",74,12.3,19,2,{
      fontSize:9.6,bold:true,align:"right",color:preset.deep,showLabel:false
    }));
    blocks.push(line("header-rule",5,headerRuleY,90,preset.border));
  }else{
    blocks.push(shape("top-accent",0,0,100,landscape?1.0:1.1,preset.accent));
    blocks.push(logo("business-logo",5,landscape?2.5:3.0,11.5,landscape?9.5:11.5));
    blocks.push(field("company-name","company_name",19,landscape?2.2:2.8,59,landscape?4.3:5.4,{
      fontSize:brandFont==="Georgia"?(landscape?18.5:19):landscape?20:20.5,
      bold:true,color:preset.deep,showLabel:false,lineHeight:1.08,fontFamily:brandFont,
      padding:brandFont==="Georgia"?2:0
    }));
    blocks.push(field("company-address","company_address",19.2,landscape?6.5:8.3,59,landscape?2.2:3.0,{
      fontSize:10.8,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-phone","company_phone",19.2,landscape?9.2:11.6,27,2,{
      fontSize:10.5,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-email","company_email",47,landscape?9.2:11.6,31,2,{
      fontSize:10.1,color:"#596b7f",showLabel:false
    }));
    blocks.push(field("company-gstin","company_gstin",19.2,landscape?11.6:14.3,59,2.1,{
      fontSize:10.2,bold:true,color:preset.accent,showLabel:true
    }));
    blocks.push(line("header-rule",5,headerRuleY,90,preset.border));
  }

  if(!isSplit){
    blocks.push(field("invoice-heading","invoice_title",5.5,titleTop,58,landscape?4.1:4.8,{
      fontSize:brandFont==="Georgia"?(compact?17.5:landscape?18.5:19.5):compact?18:landscape?19:21,bold:true,color:preset.accent,showLabel:false,lineHeight:1.05,fontFamily:brandFont,padding:brandFont==="Georgia"?2:0
    }));
  }
  blocks.push(text("invoice-copy-type","ORIGINAL FOR RECIPIENT",65,landscape?17.5:20.8,30,2.4,{
    fontSize:9.2,bold:true,align:"right",color:"#61748a",textTransform:"uppercase",letterSpacing:.35
  }));

  blocks.push(shape("customer-panel",5,panelTop,55.5,panelHeight,preset.soft,{
    borderColor:preset.border,borderWidth:.5,borderRadius:preset.header==="minimal"?1:2
  }));
  blocks.push(shape("invoice-panel",62,panelTop,33,panelHeight,"#fbfcfd",{
    borderColor:preset.border,borderWidth:.5,borderRadius:preset.header==="minimal"?1:2
  }));
  blocks.push(text("bill-to-label","BILL TO",7,landscape?23.3:26.1,50,2,{
    fontSize:9.6,bold:true,color:preset.accent,letterSpacing:.35
  }));
  blocks.push(field("customer-name","customer_name",7,landscape?25.5:28.6,50.5,landscape?2.5:3,{
    fontSize:13.5,bold:true,color:preset.deep,showLabel:false
  }));
  blocks.push(field("customer-address","customer_address",7,landscape?28.2:31.8,50.5,landscape?2.8:compact?4.0:3.2,{
    fontSize:10.6,color:"#536477",showLabel:false,lineHeight:1.2
  }));
  blocks.push(field("customer-phone","customer_phone",7,landscape?31.3:compact?35.9:35.3,25,landscape?1.8:compact?2.2:2.1,{
    fontSize:landscape?10.1:10.5,color:"#536477"
  }));
  blocks.push(field("customer-gstin","customer_gstin",32.8,landscape?31.3:compact?35.9:35.3,25.5,landscape?1.8:compact?2.2:2.1,{
    fontSize:landscape?9.9:10.2,color:"#536477"
  }));
  blocks.push(field("customer-state","customer_state",7,landscape?33.6:compact?38.1:38,50,landscape?1.8:2,{
    fontSize:landscape?9.9:10.2,color:"#536477"
  }));

  blocks.push(text("invoice-details-label","INVOICE DETAILS",64.3,landscape?23.3:26.1,29,2,{
    fontSize:9.5,bold:true,color:preset.accent,letterSpacing:.3
  }));
  const metaRows=transportLayout?[
    ["invoice-no","invoice_no"],
    ["invoice-date","invoice_date"],
    ["lr-no","lr_no"],
    ["challan-no","challan_no"],
    ["due-date","due_date"],
    ["payment-terms","payment_terms"],
    ["eway-bill","eway_bill"]
  ]:isSplit?[
    ["due-date","due_date"],
    ["payment-terms","payment_terms"],
    ["challan-no","challan_no"],
    ["eway-bill","eway_bill"]
  ]:[
    ["invoice-no","invoice_no"],
    ["invoice-date","invoice_date"],
    ["due-date","due_date"],
    ["payment-terms","payment_terms"],
    ["challan-no","challan_no"],
    ["eway-bill","eway_bill"]
  ];
  metaRows.forEach(([fieldId,fieldKey],index)=>{
    const rowY=transportLayout
      ?25.5+index*1.95
      :landscape?25.5+index*(isSplit?2.55:1.95):28.5+index*2.15;
    const fieldOptions={
      fontSize:compact?8.6:transportLayout?9.0:landscape?10.0:10.5,
      color:preset.deep,bold:index===0,
      ...(transportLayout&&fieldKey==="challan_no"?{label:"Delivery challan no."}:{})
    };
    blocks.push(field(fieldId,fieldKey,64.3,rowY,29,transportLayout?1.8:landscape?1.8:1.95,fieldOptions));
  });

  const caption=preset.key==="embroidery-job-work"?"EMBROIDERY & JOB WORK DETAILS":
    preset.category==="Services"?"SERVICES PROVIDED":
    preset.category==="Transport & logistics"?"GOODS / CONSIGNMENT DETAILS":
    preset.category==="Textile & fabric"?"FABRIC & DESIGN DETAILS":
    preset.category==="Manufacturing"?"JOB WORK / PRODUCTION DETAILS":
    preset.category==="Food & hospitality"?"ORDER DETAILS":"ITEM DETAILS";
  blocks.push(text("items-caption",caption,5.3,tableTop-2.8,89.5,2.2,{
    fontSize:9.6,bold:true,color:preset.accent,letterSpacing:.35
  }));
  blocks.push(items("item-table",5,tableTop,90,tableHeight,preset,itemFont,compact?2.8:landscape?3.2:3.7));

  // The left footer carries readable remittance, amount-in-words and terms;
  // the right footer gives totals a dedicated panel and keeps the signatory
  // below it rather than squeezing it into the calculation area.
  const wordsTop=footerTop+.6;
  const amountWordsHeight=compact?5.5:3.7;
  const bankTop=footerTop+(compact?6.3:4.5);
  // Remittance details need room for real account, branch and routing values.
  // A5 has a narrower printable width, so its bank block receives more height
  // and a slightly smaller type size. Terms and the signatory move together
  // rather than allowing long bank details to disappear behind the next block.
  const bankHeight=compact?7.0:landscape?4.8:3.8;
  const termsTitleTop=bankTop+bankHeight+.2;
  const termsTop=termsTitleTop+1.85;
  const totalsPanelHeight=Math.max(10,footerHeight-(compact?1.0:.8));
  const totalsTop=footerTop+.2;
  const totalsBlockTop=footerTop+.6;
  const signatureHeight=compact?2.6:1.9;
  const signatureTop=footerTop+footerHeight-signatureHeight-.45;
  const signatureX=5.5;
  const signatureWidth=54;
  const signatureRuleX=37.5;
  const signatureRuleWidth=22;
  const termsHeight=Math.max(2.5,signatureTop-termsTop-1.8);

  const amountWordsWidth=compact?54:55.5;
  blocks.push(field("amount-in-words","amount_words",5.5,wordsTop,amountWordsWidth,amountWordsHeight,{
    fontSize:smallFont,bold:true,color:preset.deep,fontFamily:brandFont,lineHeight:1.15
  }));
  // A little extra width keeps long bank references inside the block in both
  // Chromium and Edge. Compact A5 layouts retain their tighter width because
  // their totals panel begins closer to the remittance column.
  const bankWidth=compact?54:55.5;
  blocks.push(field("bank-details","bank_details",5.5,bankTop,bankWidth,bankHeight,{
    fontSize:9.2,color:"#536477",lineHeight:1.08
  }));
  blocks.push(text("terms-heading","TERMS & CONDITIONS",5.5,termsTitleTop,54,1.7,{
    fontSize:9.6,bold:true,color:preset.accent,letterSpacing:.3
  }));
  blocks.push(field("terms","terms",5.5,termsTop,54,termsHeight,{
    fontSize:compact?9.5:10,color:"#5b6b7e",lineHeight:1.16,showLabel:false
  }));
  const totalsPanelX=compact?60:62;
  const totalsPanelWidth=compact?36:33;
  const totalsBlockX=compact?62:64;
  const totalsBlockWidth=compact?34:29;
  blocks.push(shape("totals-panel",totalsPanelX,totalsTop,totalsPanelWidth,totalsPanelHeight,preset.soft,{
    borderColor:preset.border,borderWidth:.5,borderRadius:preset.header==="minimal"?1:2
  }));
  blocks.push(totals("invoice-totals",totalsBlockX,totalsBlockTop,totalsBlockWidth,totalsPanelHeight-.7,preset,compact?10.8:landscape?11:11.2));
  blocks.push(line("signature-rule",signatureRuleX,signatureTop-.7,signatureRuleWidth,preset.border));
  blocks.push(field("signature","signature",signatureX,signatureTop,signatureWidth,signatureHeight,{
    fontSize:compact?8.8:9.2,bold:true,align:"right",color:preset.deep,showLabel:false,fontFamily:brandFont,lineHeight:1.12
  }));

  return {
    id,name:preset.name,templateKey:key,pageSize:preset.pageSize||"A4",
    orientation:preset.orientation||"portrait",elementLimit:80,
    printMargins:{top:4,right:4,bottom:4,left:4},
    background:{url:"",type:"none",locked:true,visible:true},
    blocks
  };
}

function createBlankInvoiceDesignTemplate(id,name="Blank design"){
  return {
    id,name,templateKey:"blank",pageSize:"A4",orientation:"portrait",elementLimit:80,
    printMargins:{top:4,right:4,bottom:4,left:4},
    background:{url:"",type:"none",locked:true,visible:true},blocks:[]
  };
}

const INVOICE_DESIGN_COLOR_PALETTES=[
  {key:"ocean",name:"Ocean blue",accent:"#2f6b9a",deep:"#183c59",soft:"#edf4f9",border:"#cbdce8"},
  {key:"forest",name:"Forest green",accent:"#347158",deep:"#1e4737",soft:"#edf5f0",border:"#cddfd3"},
  {key:"plum",name:"Plum",accent:"#76548e",deep:"#49315e",soft:"#f4f0f7",border:"#ddd2e8"},
  {key:"warm",name:"Warm amber",accent:"#a56b35",deep:"#69431f",soft:"#fbf4e9",border:"#ead8bd"},
  {key:"slate",name:"Slate",accent:"#596b7c",deep:"#354655",soft:"#f0f3f6",border:"#d7dfe6"}
];

function shouldOpenInvoiceTemplateLibrary(design){
  const templates=Array.isArray(design?.templates)?design.templates:[];
  if(!templates.length)return true;
  if(design?.enabled===true)return false;
  return templates.length===1&&
    templates[0]?.id==="clean-default"&&
    templates[0]?.templateKey==="clean";
}

function getInvoiceTemplatePrimaryEditableBlockId(template){
  const blocks=Array.isArray(template?.blocks)?template.blocks:[];
  const preferred=
    blocks.find(item=>item.type==="field"&&item.fieldKey==="company_name")||
    blocks.find(item=>item.type==="items_table")||
    blocks.find(item=>item.type==="field")||
    blocks.find(item=>item.type==="text");
  return String(preferred?.id||"");
}

function getInvoiceTemplateOriginalThemeColors(template){
  const preset=INVOICE_DESIGN_PRESETS.find(item=>item.key===template?.templateKey);
  if(!preset)return null;
  return {accent:preset.accent,deep:preset.deep,soft:preset.soft,border:preset.border};
}

function getInvoiceTemplateThemeColors(template){
  const current=template?.themeColors;
  const isValid=current&&["accent","deep","soft","border"].every(key=>
    /^#[0-9a-f]{6}$/i.test(String(current[key]||""))
  );
  return isValid
    ?{accent:current.accent,deep:current.deep,soft:current.soft,border:current.border}
    :getInvoiceTemplateOriginalThemeColors(template);
}

function getInvoiceTemplatePaletteChoices(template){
  const original=getInvoiceTemplateOriginalThemeColors(template);
  if(!original)return [];
  return [
    {key:"original",name:"Original",colors:original},
    ...INVOICE_DESIGN_COLOR_PALETTES.map(palette=>({...palette,colors:{
      accent:palette.accent,deep:palette.deep,soft:palette.soft,border:palette.border
    }}))
  ];
}

function getInvoiceTemplateActivePaletteKey(template){
  const current=getInvoiceTemplateThemeColors(template);
  if(!current)return "";
  const match=getInvoiceTemplatePaletteChoices(template).find(choice=>
    ["accent","deep","soft","border"].every(key=>
      String(current[key]).toLowerCase()===String(choice.colors[key]).toLowerCase()
    )
  );
  return match?.key||"custom";
}

function applyInvoiceTemplateColorPalette(template,paletteKey){
  if(!template||typeof template!=="object")return null;
  const choices=getInvoiceTemplatePaletteChoices(template);
  const targetChoice=choices.find(choice=>choice.key===paletteKey);
  const source=getInvoiceTemplateThemeColors(template);
  if(!targetChoice||!source)return null;
  const target=targetChoice.colors;
  const replacementMap=new Map([
    [source.accent.toLowerCase(),target.accent],
    [source.deep.toLowerCase(),target.deep],
    [source.soft.toLowerCase(),target.soft],
    [source.border.toLowerCase(),target.border]
  ]);
  const recolor=value=>{
    if(typeof value!=="string")return value;
    return replacementMap.get(value.toLowerCase())||value;
  };
  const blocks=(Array.isArray(template.blocks)?template.blocks:[]).map(block=>({
    ...block,
    color:recolor(block.color),
    backgroundColor:recolor(block.backgroundColor),
    borderColor:recolor(block.borderColor),
    tableHeaderBackground:recolor(block.tableHeaderBackground),
    tableHeaderColor:recolor(block.tableHeaderColor),
    tableRowBackground:recolor(block.tableRowBackground),
    tableAlternateRowBackground:recolor(block.tableAlternateRowBackground),
    tableBorderColor:recolor(block.tableBorderColor)
  }));
  return {...template,themeColors:{...target},blocks};
}

export {
  INVOICE_DESIGN_PRESETS,
  INVOICE_DESIGN_COLOR_PALETTES,
  createInvoiceDesignTemplate,
  createBlankInvoiceDesignTemplate,
  shouldOpenInvoiceTemplateLibrary,
  getInvoiceTemplatePrimaryEditableBlockId,
  getInvoiceTemplateOriginalThemeColors,
  getInvoiceTemplateThemeColors,
  getInvoiceTemplatePaletteChoices,
  getInvoiceTemplateActivePaletteKey,
  applyInvoiceTemplateColorPalette
};
