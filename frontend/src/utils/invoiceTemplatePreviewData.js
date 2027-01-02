const DEFAULT_FIELDS={
 company_name:"Your Business Name",
 company_address:"Business address · Surat, Gujarat",
 company_gstin:"24ABCDE1234F1Z5",
 company_phone:"+91 98765 43210",
 company_email:"accounts@yourbusiness.in",
 customer_name:"Customer Company",
 customer_address:"Customer billing address · Gujarat",
 customer_phone:"+91 98765 00000",
 customer_gstin:"24XYZDE5678F1Z2",
 customer_state:"Gujarat",
 invoice_title:"TAX INVOICE",
 invoice_no:"INV-001",
 invoice_date:"18 Nov 2026",
 due_date:"25 Nov 2026",
 challan_no:"CH-001",
 payment_terms:"Net 7 days",
 eway_bill:"2410 1234 5678",
 shipping_charges:"₹ 0.00",
 other_charges:"₹ 0.00",
 credit_note_adjustment:"₹ 0.00",
 wallet_credit_applied:"₹ 0.00",
 amount_words:"Eleven thousand two hundred ten only",
 bank_details:"Sample Bank · A/c 123456 · IFSC BANK0001",
 terms:"Thank you for your business. Please contact us with any questions.",
 signature:"For Your Business · Authorised Signatory"
};

const DEFAULT_ROW={
 designNumber:"ST-240",
 hsnCode:"5208",
 quantity:"12",
 qtyUnit:"PCS",
 cut:"—",
 MTR:"—",
 shortPcs:"0",
 unitPrice:"₹ 450",
 amount:"₹ 5,400",
 discount:"—",
 taxable:"₹ 5,400"
};

const DEFAULT_TOTALS={
 subtotal:"₹ 10,000.00",
 discount:"− ₹ 500.00",
 taxable_value:"₹ 9,500.00",
 shipping_charges:"₹ 0.00",
 other_charges:"₹ 0.00",
 cgst:"₹ 855.00",
 sgst:"₹ 855.00",
 round_off:"₹ 0.00",
 grand_total:"₹ 11,210.00",
 amount_paid:"₹ 5,000.00",
 credit_note_adjustment:"₹ 0.00",
 wallet_credit_applied:"₹ 0.00",
 balance_due:"₹ 6,210.00"
};

const PROFILES={
 "textile-wholesale":{
  fields:{company_name:"Your Textile House",company_address:"Ring Road · Surat, Gujarat",customer_name:"Shree Fabric Traders",customer_address:"Market Yard · Ahmedabad",invoice_no:"TX-240",challan_no:"CH-TX-24",eway_bill:"2410 2400 0188",amount_words:"Ninety-seven thousand five hundred eighty-one only"},
  items:[
   {designNumber:"TX-240",description:"Premium cotton fabric",hsnCode:"5208",quantity:"24",qtyUnit:"PCS",cut:"5.5",MTR:"132",shortPcs:"2",unitPrice:"₹ 450",amount:"₹ 59,400",discount:"5%",taxable:"₹ 56,430"},
   {designNumber:"TX-318",description:"Printed satin fabric",hsnCode:"5407",quantity:"18",qtyUnit:"PCS",cut:"4.8",MTR:"86.4",shortPcs:"0",unitPrice:"₹ 320",amount:"₹ 27,648",discount:"5%",taxable:"₹ 26,266"}
  ],
  totals:{subtotal:"₹ 87,048.00",discount:"− ₹ 4,352.40",taxable_value:"₹ 82,695.60",cgst:"₹ 7,442.60",sgst:"₹ 7,442.60",round_off:"₹ 0.20",grand_total:"₹ 97,581.00",amount_paid:"₹ 50,000.00",balance_due:"₹ 47,581.00"}
 },
 "garment-workshop":{
  fields:{company_name:"Your Garment Studio",company_address:"Udhna Industrial Estate · Surat",customer_name:"Aarav Apparel Works",invoice_no:"GW-121",challan_no:"JOB-121",amount_words:"Fifty thousand thirty-two only"},
  items:[
   {designNumber:"ST-121",description:"Kurti stitching & finishing",hsnCode:"9988",quantity:"80",qtyUnit:"PCS",unitPrice:"₹ 280",amount:"₹ 22,400",taxable:"₹ 22,400"},
   {designNumber:"EM-042",description:"Embroidery work",hsnCode:"9988",quantity:"40",qtyUnit:"PCS",unitPrice:"₹ 500",amount:"₹ 20,000",taxable:"₹ 20,000"}
  ],
  totals:{subtotal:"₹ 42,400.00",discount:"₹ 0.00",taxable_value:"₹ 42,400.00",cgst:"₹ 3,816.00",sgst:"₹ 3,816.00",grand_total:"₹ 50,032.00",amount_paid:"₹ 20,000.00",balance_due:"₹ 30,032.00"}
 },
 "embroidery-job-work":{
  fields:{company_name:"Your Embroidery Studio",company_address:"Mota Varachha · Surat, Gujarat",customer_name:"Shree Garment House",invoice_no:"EM-018",challan_no:"JOB-018",amount_words:"Forty thousand three hundred fifty-six only"},
  items:[
   {designNumber:"EM-018",description:"Zari embroidery · floral",hsnCode:"5810",quantity:"60",qtyUnit:"PCS",cut:"5.5",MTR:"330",unitPrice:"₹ 420",amount:"₹ 25,200",taxable:"₹ 25,200"},
   {designNumber:"EM-025",description:"Thread work · border",hsnCode:"5810",quantity:"30",qtyUnit:"PCS",cut:"4.2",MTR:"126",unitPrice:"₹ 300",amount:"₹ 9,000",taxable:"₹ 9,000"}
  ],
  totals:{subtotal:"₹ 34,200.00",discount:"₹ 0.00",taxable_value:"₹ 34,200.00",cgst:"₹ 3,078.00",sgst:"₹ 3,078.00",grand_total:"₹ 40,356.00",amount_paid:"₹ 15,000.00",balance_due:"₹ 25,356.00"}
 },
 "retail-counter":{
  fields:{company_name:"Your Retail Store",company_address:"Main Market · Surat",customer_name:"Walk-in Customer",customer_address:"Retail counter sale",customer_phone:"",customer_gstin:"",invoice_title:"RETAIL BILL",invoice_no:"RC-084",invoice_date:"29 Nov 2026",due_date:"29 Nov 2026",payment_terms:"Paid at counter",amount_words:"Five thousand nine hundred only"},
  items:[
   {designNumber:"SKU-CK-01",description:"Cotton kurti",quantity:"2",qtyUnit:"PCS",unitPrice:"₹ 1,250",amount:"₹ 2,500",taxable:"₹ 2,500"},
   {designNumber:"SKU-DP-02",description:"Printed dupatta",quantity:"3",qtyUnit:"PCS",unitPrice:"₹ 850",amount:"₹ 2,550",taxable:"₹ 2,550"}
  ],
  totals:{subtotal:"₹ 5,050.00",discount:"− ₹ 50.00",taxable_value:"₹ 5,000.00",cgst:"₹ 450.00",sgst:"₹ 450.00",grand_total:"₹ 5,900.00",amount_paid:"₹ 5,900.00",balance_due:"₹ 0.00"}
 },
 "fashion-retail":{
  fields:{company_name:"Your Fashion Studio",company_address:"City Light · Surat, Gujarat",customer_name:"Riya Shah",customer_address:"Vesu · Surat",invoice_no:"FS-112",challan_no:"POS-112",amount_words:"Eight thousand two hundred sixty only"},
  items:[
   {designNumber:"FS-112",description:"Linen shirt · natural",hsnCode:"6205",quantity:"2",qtyUnit:"PCS",unitPrice:"₹ 1,850",amount:"₹ 3,700",taxable:"₹ 3,700"},
   {designNumber:"FS-126",description:"Patterned scarf · blue",hsnCode:"6214",quantity:"4",qtyUnit:"PCS",unitPrice:"₹ 950",amount:"₹ 3,800",taxable:"₹ 3,800"}
  ],
  totals:{subtotal:"₹ 7,500.00",discount:"− ₹ 500.00",taxable_value:"₹ 7,000.00",cgst:"₹ 630.00",sgst:"₹ 630.00",grand_total:"₹ 8,260.00",amount_paid:"₹ 4,000.00",balance_due:"₹ 4,260.00"}
 },
 "jewellery-premium":{
  fields:{company_name:"Your Jewellery House",company_address:"Zaveri Bazaar · Surat",customer_name:"Valued Customer",invoice_no:"JW-022",challan_no:"ORD-022",amount_words:"One lakh seventeen thousand seven hundred twenty only"},
  items:[
   {designNumber:"JW-022",description:"Gold pendant · 22K",hsnCode:"7113",quantity:"1",qtyUnit:"PCS",unitPrice:"₹ 72,000",amount:"₹ 72,000",taxable:"₹ 72,000"},
   {designNumber:"JW-031",description:"Silver chain · classic",hsnCode:"7113",quantity:"2",qtyUnit:"PCS",unitPrice:"₹ 28,000",amount:"₹ 56,000",taxable:"₹ 56,000"}
  ],
  totals:{subtotal:"₹ 1,28,000.00",discount:"− ₹ 20,000.00",taxable_value:"₹ 1,08,000.00",cgst:"₹ 4,860.00",sgst:"₹ 4,860.00",grand_total:"₹ 1,17,720.00",amount_paid:"₹ 50,000.00",balance_due:"₹ 67,720.00"}
 },
 "electronics-distribution":{
  fields:{company_name:"Your Electronics Supply",company_address:"Udhna · Surat, Gujarat",customer_name:"Metro Digital Retail",customer_address:"Adajan · Surat",invoice_no:"EL-320",challan_no:"DN-320",eway_bill:"2410 3200 0019",amount_words:"Eighty thousand one hundred twenty-two only"},
  items:[
   {designNumber:"LED-32X",description:"LED display · 32 inch",hsnCode:"8528",quantity:"8",qtyUnit:"PCS",unitPrice:"₹ 6,500",amount:"₹ 52,000",discount:"3%",taxable:"₹ 50,440"},
   {designNumber:"SPK-BT08",description:"Bluetooth speaker",hsnCode:"8518",quantity:"10",qtyUnit:"PCS",unitPrice:"₹ 1,800",amount:"₹ 18,000",discount:"3%",taxable:"₹ 17,460"}
  ],
  totals:{subtotal:"₹ 70,000.00",discount:"− ₹ 2,100.00",taxable_value:"₹ 67,900.00",cgst:"₹ 6,111.00",sgst:"₹ 6,111.00",grand_total:"₹ 80,122.00",amount_paid:"₹ 40,000.00",balance_due:"₹ 40,122.00"}
 },
 "pharma-distribution":{
  fields:{company_name:"Your Medical Supply",company_address:"Ring Road · Surat, Gujarat",customer_name:"City Care Pharmacy",customer_address:"Varachha · Surat",invoice_no:"PH-014",challan_no:"PH-DN-014",eway_bill:"2410 1400 0076",amount_words:"Twenty-six thousand three hundred eighty-five and fifty-two paise only"},
  items:[
   {designNumber:"BATCH-VT2402",description:"Vitamin tablets · pack of 10",hsnCode:"3004",quantity:"40",qtyUnit:"BOX",unitPrice:"₹ 320",amount:"₹ 12,800",discount:"2%",taxable:"₹ 12,544"},
   {designNumber:"BATCH-CS1801",description:"Cough syrup · 100 ml",hsnCode:"3004",quantity:"60",qtyUnit:"BTL",unitPrice:"₹ 210",amount:"₹ 12,600",discount:"2%",taxable:"₹ 12,348"}
  ],
  totals:{subtotal:"₹ 25,400.00",discount:"− ₹ 508.00",taxable_value:"₹ 24,892.00",cgst:"₹ 746.76",sgst:"₹ 746.76",grand_total:"₹ 26,385.52",amount_paid:"₹ 15,000.00",balance_due:"₹ 11,385.52"}
 },
 "building-materials":{
  fields:{company_name:"Your Building Supply",company_address:"Sachin GIDC · Surat, Gujarat",customer_name:"Sunrise Construction",customer_address:"Piplod · Surat",invoice_no:"BM-090",challan_no:"DC-090",eway_bill:"2410 0900 0021",amount_words:"Forty-eight thousand one hundred sixty only"},
  items:[
   {designNumber:"OPC-53-50",description:"Cement · 50 kg bags",hsnCode:"2523",quantity:"100",qtyUnit:"BAG",unitPrice:"₹ 360",amount:"₹ 36,000",taxable:"₹ 36,000"},
   {designNumber:"MS-ANGLE-6M",description:"Steel angle · 6 metre",hsnCode:"7216",quantity:"20",qtyUnit:"PCS",unitPrice:"₹ 350",amount:"₹ 7,000",taxable:"₹ 7,000"}
  ],
  totals:{subtotal:"₹ 43,000.00",discount:"₹ 0.00",taxable_value:"₹ 43,000.00",cgst:"₹ 2,580.00",sgst:"₹ 2,580.00",grand_total:"₹ 48,160.00",amount_paid:"₹ 20,000.00",balance_due:"₹ 28,160.00"}
 },
 "professional-services":{
  fields:{company_name:"Your Consulting Studio",company_address:"Vesu · Surat, Gujarat",customer_name:"Northstar Projects",customer_address:"Business Bay · Ahmedabad",invoice_no:"PS-064",challan_no:"ENG-064",amount_words:"Twenty-one thousand two hundred forty only"},
  items:[
   {designNumber:"SVC-ADV-01",description:"Business advisory session",quantity:"8",qtyUnit:"HRS",unitPrice:"₹ 1,500",amount:"₹ 12,000",taxable:"₹ 12,000"},
   {designNumber:"PRJ-SUP-02",description:"Project support & review",quantity:"6",qtyUnit:"HRS",unitPrice:"₹ 1,000",amount:"₹ 6,000",taxable:"₹ 6,000"}
  ],
  totals:{subtotal:"₹ 18,000.00",discount:"₹ 0.00",taxable_value:"₹ 18,000.00",cgst:"₹ 1,620.00",sgst:"₹ 1,620.00",grand_total:"₹ 21,240.00",amount_paid:"₹ 10,000.00",balance_due:"₹ 11,240.00"}
 },
 "transport-logistics":{
  fields:{company_name:"Your Logistics Company",company_address:"Hazira Road · Surat, Gujarat",customer_name:"Western Trade Movers",customer_address:"Pandesara · Surat",invoice_no:"LG-208",lr_no:"LR-208",challan_no:"DC-208",eway_bill:"2410 2080 0031",amount_words:"Thirty-one thousand eight hundred sixty only"},
  items:[
   {designNumber:"CN-2408",description:"Local freight · textile goods",hsnCode:"9965",quantity:"12",qtyUnit:"PKG",unitPrice:"₹ 1,500",amount:"₹ 18,000",taxable:"₹ 18,000"},
   {designNumber:"CN-HDL-09",description:"Handling & loading charges",hsnCode:"9967",quantity:"1",qtyUnit:"JOB",unitPrice:"₹ 9,000",amount:"₹ 9,000",taxable:"₹ 9,000"}
  ],
  totals:{subtotal:"₹ 27,000.00",discount:"₹ 0.00",taxable_value:"₹ 27,000.00",cgst:"₹ 2,430.00",sgst:"₹ 2,430.00",grand_total:"₹ 31,860.00",amount_paid:"₹ 15,000.00",balance_due:"₹ 16,860.00"}
 },
 "food-catering":{
  fields:{company_name:"Your Catering Studio",company_address:"City Light · Surat, Gujarat",customer_name:"Celebration Events",customer_address:"Pal · Surat",invoice_no:"FC-052",challan_no:"EV-052",amount_words:"Sixty thousand one hundred sixty-eight only"},
  items:[
   {designNumber:"PKG-MEAL-80",description:"Celebration meal package",quantity:"80",qtyUnit:"SERV",unitPrice:"₹ 450",amount:"₹ 36,000",taxable:"₹ 36,000"},
   {designNumber:"PKG-DRINK-80",description:"Beverage service package",quantity:"80",qtyUnit:"SERV",unitPrice:"₹ 240",amount:"₹ 19,200",taxable:"₹ 19,200"}
  ],
  totals:{subtotal:"₹ 55,200.00",discount:"₹ 0.00",taxable_value:"₹ 55,200.00",cgst:"₹ 2,484.00",sgst:"₹ 2,484.00",grand_total:"₹ 60,168.00",amount_paid:"₹ 30,000.00",balance_due:"₹ 30,168.00"}
 },
 "gst-wholesale":{
  fields:{company_name:"Your Wholesale Business",company_address:"Market Yard · Surat, Gujarat",customer_name:"Prime Trade Stores",customer_address:"Gandhidham · Gujarat",invoice_no:"GST-108",challan_no:"DN-108",eway_bill:"2410 1080 0038",amount_words:"Forty-two thousand four hundred eighty only"},
  items:[
   {designNumber:"SKU-6109-30",description:"Product consignment · assorted",hsnCode:"6109",quantity:"30",qtyUnit:"PCS",unitPrice:"₹ 800",amount:"₹ 24,000",taxable:"₹ 24,000"},
   {designNumber:"SKU-6307-20",description:"Bulk supplies · standard pack",hsnCode:"6307",quantity:"20",qtyUnit:"PCS",unitPrice:"₹ 600",amount:"₹ 12,000",taxable:"₹ 12,000"}
  ],
  totals:{subtotal:"₹ 36,000.00",discount:"₹ 0.00",taxable_value:"₹ 36,000.00",cgst:"₹ 3,240.00",sgst:"₹ 3,240.00",grand_total:"₹ 42,480.00",amount_paid:"₹ 20,000.00",balance_due:"₹ 22,480.00"}
 },
 "modern-business":{
  fields:{company_name:"Your Business Name",company_address:"Business District · Surat, Gujarat",customer_name:"Customer Company",customer_address:"Corporate Office · Ahmedabad",invoice_no:"INV-001",challan_no:"CH-001",amount_words:"Eleven thousand two hundred ten only"},
  items:[
   {designNumber:"REF-PROD-01",description:"Product or service",hsnCode:"8471",quantity:"4",qtyUnit:"PCS",unitPrice:"₹ 2,000",amount:"₹ 8,000",taxable:"₹ 7,600"},
   {designNumber:"REF-SUP-02",description:"Additional support",hsnCode:"9983",quantity:"2",qtyUnit:"HRS",unitPrice:"₹ 1,000",amount:"₹ 2,000",taxable:"₹ 1,900"}
  ]
 },
 "executive-minimal":{
  fields:{company_name:"Your Company",company_address:"Business District · Ahmedabad, Gujarat",customer_name:"Client Account",customer_address:"Corporate Office · Surat",invoice_no:"EX-007",challan_no:"PO-007",amount_words:"Twenty-one thousand two hundred forty only"},
  items:[
   {description:"Professional service",quantity:"12",qtyUnit:"HRS",unitPrice:"₹ 1,250",amount:"₹ 15,000",taxable:"₹ 15,000"},
   {description:"Project retainer",quantity:"1",qtyUnit:"JOB",unitPrice:"₹ 3,000",amount:"₹ 3,000",taxable:"₹ 3,000"}
  ],
  totals:{subtotal:"₹ 18,000.00",discount:"₹ 0.00",taxable_value:"₹ 18,000.00",cgst:"₹ 1,620.00",sgst:"₹ 1,620.00",grand_total:"₹ 21,240.00",amount_paid:"₹ 10,000.00",balance_due:"₹ 11,240.00"}
 }
};

const DEFAULT_ITEMS=[
 {description:"Product or service",...DEFAULT_ROW},
 {description:"Additional item",...DEFAULT_ROW,designNumber:"ST-241",quantity:"2",unitPrice:"₹ 320",amount:"₹ 640",taxable:"₹ 640"}
];

const SAMPLE_DATE_FORMATTER=new Intl.DateTimeFormat("en-GB",{
 day:"2-digit",month:"short",year:"numeric"
});

function normalizeRow(row={},index=0){
 return {
  ...DEFAULT_ROW,
  description:index===0?"Product or service":"Additional item",
  ...row,
  sr:String(index+1).padStart(2,"0")
 };
}

export function getInvoiceTemplatePreviewData(templateKey,referenceDate=new Date()){
 const profile=PROFILES[templateKey]||PROFILES["modern-business"];
 const baseDate=referenceDate instanceof Date?new Date(referenceDate.getTime()):new Date(referenceDate);
 const safeBaseDate=Number.isFinite(baseDate.getTime())?baseDate:new Date();
 const dueDate=new Date(safeBaseDate);
 dueDate.setDate(dueDate.getDate()+7);
 const items=(Array.isArray(profile.items)?profile.items:DEFAULT_ITEMS).slice(0,3).map(normalizeRow);
 return {
  fields:{
   ...DEFAULT_FIELDS,
   ...(profile.fields||{}),
   invoice_date:SAMPLE_DATE_FORMATTER.format(safeBaseDate),
   due_date:SAMPLE_DATE_FORMATTER.format(dueDate)
  },
  items,
  totals:{...DEFAULT_TOTALS,...(profile.totals||{})}
 };
}
