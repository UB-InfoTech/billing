export const MODULE_CATALOG=[
  {key:"dashboard",label:"Dashboard",route:"/dashboard",icon:"bi-speedometer2",description:"Your business overview"},
  {key:"analytics",label:"Reports",route:"/analytics",icon:"bi-graph-up-arrow",description:"Sales and business reports"},
  {key:"orders",label:"Invoices",route:"/orders",icon:"bi-receipt",description:"Create and manage invoices"},
  {key:"quotations",label:"Quotations",route:"/quotations",icon:"bi-file-earmark-text",description:"Create and manage customer quotations"},
  {key:"clients",label:"Customers",route:"/clients",icon:"bi-people",description:"Customer details and history"},
  {key:"deals",label:"Sales pipeline",route:"/deals",icon:"bi-kanban",description:"Track enquiries, opportunities, quotations and sales follow-ups"},
  {key:"sales-performance",label:"Sales performance",route:"/sales-performance",icon:"bi-graph-up-arrow",description:"Understand sales results, pipeline progress and follow-up effectiveness"},
  {key:"follow-ups",label:"Follow-ups",route:"/follow-ups",icon:"bi-bell",description:"Customer tasks, reminders and overdue follow-ups"},
  {key:"products",label:"Products",route:"/products",icon:"bi-box-seam",description:"Products, stock and pricing"},
  {key:"suppliers",label:"Suppliers",route:"/suppliers",icon:"bi-truck",description:"Supplier contacts and purchase balances"},
  {key:"purchases",label:"Purchases",route:"/purchases",icon:"bi-cart-check",description:"Record supplier bills and receive stock"},
  {key:"expense",label:"Expenses",route:"/expense",icon:"bi-wallet2",description:"Business expenses"},
  {key:"calendar",label:"Calendar",route:"/calendar",icon:"bi-calendar3",description:"Important dates and reminders"},
  {key:"bulk-payment",label:"Payments",route:"/bulk-payment",icon:"bi-cash-stack",description:"Receive and manage payments"},
  {key:"credit-notes",label:"Credit Notes",route:"/credit-notes",icon:"bi-file-earmark-minus",description:"Returns and adjustments"},
  {key:"financial-recovery",label:"Recovery issues",route:"/financial-recovery",icon:"bi-shield-exclamation",description:"Review incomplete financial recovery"},
  {key:"organization-profile",label:"Organization Profile",route:"/profile",icon:"bi-building",description:"Legal, contact, address and tax details for your business"},
  {key:"settings",label:"Settings",route:"/settings",icon:"bi-sliders2",description:"Customize your software"},
];

export const ORDER_FORM_FIELDS=[
 {key:"orderNumber",label:"Invoice No.",fieldType:"text",width:3,section:"invoice",required:true,order:1,system:true},
 {key:"clientId",label:"Customer link",fieldType:"text",width:3,section:"client",order:999,visible:false,locked:false,system:true,editable:false,readOnly:true},
 {key:"orderDate",label:"Invoice date",fieldType:"date",width:4,section:"invoice",required:true,order:2,system:true},
 {key:"lrNo",label:"Transport receipt no. (LR)",fieldType:"text",width:5,section:"shipping",order:3},
 {key:"State",label:"State",fieldType:"text",width:4,section:"shipping",order:4},
 {key:"Address",label:"Address",fieldType:"text",width:8,section:"shipping",order:5},
 {key:"City",label:"City",fieldType:"text",width:4,section:"shipping",order:6},
 {key:"pinCode",label:"Pin Code",fieldType:"text",width:4,section:"shipping",order:7},
 {key:"stateCode",label:"State Code",fieldType:"text",width:4,section:"shipping",order:8},
 {key:"status",label:"Status",fieldType:"select",width:4,section:"shipping",order:9,options:["Pending","In Process","Completed","Cancelled","Dispatched"],system:true},
 {key:"companyName",label:"Customer",fieldType:"reference",width:6,section:"invoice",required:true,order:0,system:true,dataSource:{type:"lookup",resource:"clients",valueField:"_id",labelField:"companyName",searchField:"companyName",multiple:false,autoFill:[
  {targetKey:"clientId",sourceKey:"_id"},
  {targetKey:"companyName",sourceKey:"companyName"},
  {targetKey:"Address",sourceKey:"address"},
  {targetKey:"State",sourceKey:"state"},
  {targetKey:"City",sourceKey:"city"},
  {targetKey:"pinCode",sourceKey:"pinCode"},
  {targetKey:"stateCode",sourceKey:"stateCode"},
  {targetKey:"gstNumber",sourceKey:"gstNumber"},
  {targetKey:"paymentTerms",sourceKey:"paymentTerms"},
  {targetKey:"discountRate",sourceKey:"discountRate"}
 ]}},
 {key:"gstNumber",label:"GST No.",fieldType:"text",width:4,section:"client",order:10},
 {key:"paymentTerms",label:"When should payment be made?",fieldType:"select",width:4,section:"client",defaultValue:"30",order:11,options:[{value:"30",label:"30 days"},{value:"60",label:"60 days"},{value:"90",label:"90 days"},{value:"Advance",label:"Pay in advance"}],system:true},
 {key:"challanNumber",label:"Delivery challan no.",fieldType:"text",width:4,section:"client",order:12,defaultValue:""},
 {key:"taxPercentage",label:"Tax %",fieldType:"percentage",width:4,section:"client",order:13,system:true,validation:{min:0,max:100}},
 {key:"discountRate",label:"Discount %",fieldType:"percentage",width:4,section:"client",order:14,system:true,validation:{min:0,max:100}},
 {key:"shippingCharges",label:"Shipping charges",fieldType:"currency",width:4,section:"client",order:15,defaultValue:0,system:true,validation:{min:0}},
 {key:"otherCharges",label:"Other charges",fieldType:"currency",width:4,section:"client",order:16,defaultValue:0,system:true,validation:{min:0}}
];

export const ORDER_ITEM_FIELDS=[
 {key:"designNumber",label:"Design No.",fieldType:"text",width:3,section:"details",order:1},
 {key:"productId",label:"Product link",fieldType:"text",width:1,section:"items",order:999,visible:false,locked:true,system:true,editable:false,readOnly:true},
 {key:"orderName",label:"Product",helpText:"Choose a saved product. Its design number, selling rate and stock unit fill in automatically.",fieldType:"reference",width:4,section:"items",order:0,dataSource:{type:"lookup",resource:"products",valueField:"_id",labelField:"productName",searchField:"productName",multiple:false,autoFill:[{targetKey:"productId",sourceKey:"_id"},{targetKey:"orderName",sourceKey:"productName"},{targetKey:"designNumber",sourceKey:"designNo"},{targetKey:"unitPrice",sourceKey:"rate"},{targetKey:"qtyUnit",sourceKey:"stockUnit"}]}},
 {key:"hsnCode",label:"HSN Code",fieldType:"number",width:3,section:"details",order:2},
 {key:"quantity",label:"Quantity",helpText:"Enter the number of pieces or units being sold.",fieldType:"number",width:2,section:"items",order:2,validation:{min:0}},
 {key:"cut",label:"Cut",helpText:"Length for one piece. Metres are calculated as Quantity × Cut.",fieldType:"number",width:2,section:"items",order:3,validation:{min:0}},
 {key:"MTR",label:"Meters (MTR)",helpText:"Calculated automatically from Quantity × Cut. This is used when the billing unit is MTR.",fieldType:"number",width:2,section:"items",order:4,formula:"quantity * cut",validation:{min:0}},
 {key:"unitPrice",label:"Rate / unit",helpText:"Selling price for one selected billing unit. Use 0 for free items.",fieldType:"currency",width:3,section:"items",order:5,validation:{min:0}},
 {key:"qtyUnit",label:"Billing unit",helpText:"The selected product's stock unit is filled in automatically. Keep it the same for tracked stock.",fieldType:"select",width:2,section:"items",order:6,options:["MTR","PCS","BOX","UNT"]},
 {key:"shortPcs",label:"Short quantity",helpText:"Deducted from the billable quantity in the selected billing unit.",fieldType:"number",width:2,section:"items",order:7,visible:true,validation:{min:0}}
];

export const PAYMENT_FORM_FIELDS=[
 {key:"amount",label:"Amount received",fieldType:"currency",width:3,section:"payment",required:true,order:0,system:true,locked:true,validation:{min:0.01}},
 {key:"method",label:"Payment method",fieldType:"select",width:3,section:"payment",required:true,order:1,system:true,locked:true,options:["Cash","Bank Transfer","UPI","Cheque","Bank"]},
 {key:"amountReference",label:"Reference",fieldType:"text",width:3,section:"payment",order:2,system:true,locked:true},
 {key:"paymentDate",label:"Date received",fieldType:"date",width:3,section:"payment",required:true,order:3,system:true,locked:true}
];

export const CREDIT_NOTE_FIELDS=[];

export const CLIENT_FORM_FIELDS=[
  {key:"name",label:"Contact person",fieldType:"text",width:6,section:"basic",order:1,system:true},
  {key:"email",label:"Email",fieldType:"text",width:6,section:"basic",order:3},
  {key:"phone",label:"Phone",fieldType:"text",width:6,section:"basic",order:2},
  {key:"address",label:"Address",fieldType:"textarea",width:6,section:"address",order:3},
  {key:"pinCode",label:"Pin Code",fieldType:"text",width:3,section:"address",order:4},
  {key:"stateCode",label:"State Code",fieldType:"text",width:3,section:"address",order:5},
  {key:"state",label:"State",fieldType:"select",width:6,section:"address",order:6},
  {key:"city",label:"City",fieldType:"select",width:6,section:"address",order:7},
  {key:"gstNumber",label:"GST Number",fieldType:"text",width:6,section:"business",order:8,system:true},
  {key:"companyName",label:"Customer or business name",helpText:"For a business, enter its company name.",fieldType:"text",width:12,section:"basic",required:true,order:0,system:true},
  {key:"businessType",label:"Business Type",fieldType:"select",width:6,section:"business",order:10,options:["Retail","Wholesale","Manufacturer","Trader","Supplier"]},
  {key:"paymentTerms",label:"When should payment be made?",fieldType:"select",width:6,section:"business",order:11,options:[{value:"30",label:"30 days"},{value:"60",label:"60 days"},{value:"90",label:"90 days"},{value:"Advance",label:"Pay in advance"}],system:true},
  {key:"discountRate",label:"Default discount (%)",fieldType:"percentage",width:4,section:"additional",order:12,system:true,validation:{min:0,max:100}},
  {key:"accountStatus",label:"Customer status",fieldType:"select",width:8,section:"additional",order:13,options:["Active","Inactive"],system:true},
  {key:"notes",label:"Notes",fieldType:"textarea",width:12,section:"additional",order:14}
];


export const PRODUCT_FORM_FIELDS=[
 {key:"productName",label:"Product Name",fieldType:"text",width:6,section:"basic",required:true,order:0,system:true},
 {key:"productCode",label:"Product Code",fieldType:"text",width:3,section:"basic",order:3,system:true},
 {key:"designNo",label:"Design No.",fieldType:"text",width:3,section:"basic",order:4},
 {key:"rate",label:"Selling price",fieldType:"currency",width:4,section:"pricing",required:true,order:1,system:true},
 {key:"purchasePrice",label:"Purchase Price",fieldType:"currency",width:4,section:"pricing",order:5},
 {key:"minStock",label:"Minimum Stock",fieldType:"number",width:4,section:"stock",order:6},
 {key:"quantity",label:"Current Stock",fieldType:"number",width:4,section:"stock",order:2},
 {key:"stockUnit",label:"Stock Unit",fieldType:"select",width:4,section:"stock",order:3,options:[{value:"PCS",label:"Pieces (PCS)"},{value:"MTR",label:"Metres (MTR)"}]},

 {key:"serialNumber",label:"Serial Number",fieldType:"text",width:4,section:"stock",order:7},
 {key:"barcode",label:"Barcode",fieldType:"text",width:4,section:"stock",order:8},
 {key:"purchaseDate",label:"Purchase Date",fieldType:"date",width:4,section:"stock",order:9},
 {key:"description",label:"Description",fieldType:"textarea",width:12,section:"details",order:10}
];


export const EXPENSE_FORM_FIELDS=[
 {key:"date",label:"Date",fieldType:"date",width:4,section:"basic",required:true,order:0,system:true},
 {key:"title",label:"Short name (optional)",fieldType:"text",width:4,section:"details",order:19},
 {key:"description",label:"What was this expense for?",helpText:"For example: office rent, packing material or fuel.",fieldType:"textarea",width:4,section:"basic",required:true,order:2,system:true},
 {key:"amount",label:"Amount",fieldType:"currency",width:4,section:"amount",required:true,order:3,system:true},
 {key:"category",label:"Type of expense",fieldType:"select",width:4,section:"classification",required:true,order:4,options:["Production","Operational","Marketing","Financial","Miscellaneous","Raw Materials","Labor","Maintenance","Shipping","Utilities","Rent","Other"]},
 {key:"subCategory",label:"Sub Category",fieldType:"text",width:4,section:"classification",order:5},
 {key:"tags",label:"Tags",fieldType:"text",width:4,section:"classification",order:6},
 {key:"paymentMethod",label:"How did you pay?",fieldType:"select",width:4,section:"payment",order:7,options:["Cash","Bank Transfer","UPI","Cheque","Credit"]},
 {key:"currency",label:"Currency",fieldType:"text",width:4,section:"payment",order:8,defaultValue:"INR"},
 {key:"vendor",label:"Vendor",fieldType:"text",width:4,section:"payment",order:9},
 {key:"gstNo",label:"GST Number",fieldType:"text",width:4,section:"tax",order:10},
 {key:"taxDeductible",label:"Tax Deductible",fieldType:"boolean",width:4,section:"tax",order:11},
 {key:"taxRate",label:"Tax Rate %",fieldType:"number",width:4,section:"tax",order:12},
 {key:"taxAmount",label:"Tax Amount",fieldType:"currency",width:4,section:"tax",order:13,formula:"amount * taxRate / 100"},
 {key:"clientId",label:"Customer",fieldType:"reference",width:6,section:"links",order:14,dataSource:{type:"lookup",resource:"clients",valueField:"_id",labelField:"companyName",searchField:"companyName",multiple:false}},
 {key:"orderId",label:"Invoice / Order",fieldType:"reference",width:6,section:"links",order:15,dataSource:{type:"lookup",resource:"orders",valueField:"_id",labelField:"orderNumber",searchField:"orderNumber",multiple:false}},
 {key:"supplierId",label:"Supplier",fieldType:"reference",width:6,section:"links",order:16,dataSource:{type:"lookup",resource:"suppliers",valueField:"_id",labelField:"name",searchField:"name",multiple:false}},
 {key:"isRecurring",label:"Recurring Expense",fieldType:"boolean",width:4,section:"recurring",order:16},
 {key:"recurringInterval",label:"Recurring Interval",fieldType:"select",width:4,section:"recurring",order:17,options:["Daily","Weekly","Monthly","Yearly"],conditions:[{action:"show",fieldKey:"isRecurring",operator:"equals",value:"true"}]},
 {key:"recurringEndDate",label:"Recurrence End Date",fieldType:"date",width:4,section:"recurring",order:18,conditions:[{action:"show",fieldKey:"isRecurring",operator:"equals",value:"true"}]},
 {key:"notes",label:"Notes",fieldType:"textarea",width:12,section:"details",order:19}
];

export const PROFILE_FORM_FIELDS=[
 {key:"headerTitle",label:"Invoice Header Title",fieldType:"text",width:6,section:"company",order:0},
 {key:"companyName",label:"Organization / Trade Name",helpText:"The name customers recognize and the name shown on your invoices.",fieldType:"text",width:6,section:"company",required:true,order:1},
 {key:"legalName",label:"Registered Legal Name",fieldType:"text",width:6,section:"company",order:2},
 {key:"organizationType",label:"Type of Organization",fieldType:"select",width:6,section:"company",order:3,options:["Proprietorship","Partnership","Limited Liability Partnership (LLP)","Private Limited Company","Public Limited Company","Trust","Society","Other"]},
 {key:"industry",label:"Industry / Business Activity",fieldType:"text",width:6,section:"company",order:4},
 {key:"contactPerson",label:"Contact Person",fieldType:"text",width:6,section:"contact",order:5},
 {key:"emailAddress",label:"Business Email",fieldType:"email",width:6,section:"contact",order:6},
 {key:"phoneNumber1",label:"Primary Phone Number",fieldType:"phone",width:6,section:"contact",order:7},
 {key:"phoneNumber2",label:"Alternate Phone Number",fieldType:"phone",width:6,section:"contact",order:8},
 {key:"website",label:"Website",fieldType:"url",width:6,section:"contact",order:9},
 {key:"companyAddress",label:"Address Line 1",fieldType:"textarea",width:12,section:"address",order:10},
 {key:"addressLine2",label:"Address Line 2",fieldType:"text",width:12,section:"address",order:11},
 {key:"city",label:"City",fieldType:"text",width:4,section:"address",order:12},
 {key:"district",label:"District",fieldType:"text",width:4,section:"address",order:13},
 {key:"state",label:"State",fieldType:"text",width:4,section:"address",order:14},
 {key:"country",label:"Country",fieldType:"text",width:4,section:"address",defaultValue:"India",order:15},
 {key:"pinCode",label:"PIN / Postal Code",fieldType:"text",width:4,section:"address",order:16},
 {key:"stateCode",label:"GST State Code",fieldType:"number",width:4,section:"address",order:17},
 {key:"gstin",label:"GSTIN",fieldType:"text",width:6,section:"tax",order:18},
 {key:"pan",label:"PAN",fieldType:"text",width:6,section:"tax",order:19},
 {key:"tan",label:"TAN",fieldType:"text",width:6,section:"tax",order:20},
 {key:"cin",label:"CIN / LLPIN",fieldType:"text",width:6,section:"tax",order:21},
 {key:"udyamNumber",label:"Udyam Registration Number",fieldType:"text",width:6,section:"tax",order:22},
 {key:"bankName",label:"Bank Name",fieldType:"text",width:4,section:"bank",order:23},
 {key:"accountNo",label:"Account Number",fieldType:"text",width:4,section:"bank",order:24},
 {key:"branchName",label:"Branch Name",fieldType:"text",width:4,section:"bank",order:25},
 {key:"ifsc",label:"IFSC",fieldType:"text",width:4,section:"bank",order:26},
 {key:"billNoPrefix",label:"Bill Number Prefix",fieldType:"text",width:4,section:"billing",order:27},
 {key:"billNoSequence",label:"Next Bill Number",fieldType:"number",width:4,section:"billing",defaultValue:1,validation:{min:0},order:28},
 {key:"billNoSuffix",label:"Bill Number Suffix",fieldType:"text",width:4,section:"billing",order:29},
 {key:"eWayUserName",label:"E-Way Bill User Name",fieldType:"text",width:6,section:"ewaybill",order:30},
 {key:"eWayPassword",label:"E-Way Bill Password",fieldType:"text",width:6,section:"ewaybill",order:31,helpText:"Used only by the server when generating E-Way Bills."}
];

export const CALENDAR_EVENT_FIELDS=[
 {key:"title",label:"Event Title",fieldType:"text",width:6,section:"event",required:true,order:0,system:true,locked:true},
 {key:"start",label:"Start",fieldType:"datetime",width:3,section:"event",required:true,order:1,system:true,locked:true},
 {key:"end",label:"End",fieldType:"datetime",width:3,section:"event",required:true,order:2,system:true,locked:true},
 {key:"clientId",label:"Related customer (optional)",fieldType:"reference",width:6,section:"event",order:3,system:true,locked:true,dataSource:{type:"lookup",resource:"clients",valueField:"_id",labelField:"companyName",searchField:"companyName",multiple:false,autoFill:[]}},
 {key:"color",label:"Color",fieldType:"text",width:4,section:"appearance",order:4,defaultValue:"#3788d8"},
];

export const EWAY_BILL_FIELDS=[
 {key:"supplyType",label:"Supply Type",fieldType:"select",width:4,section:"compliance",required:true,order:0,system:true,options:[{value:"O",label:"Outward"},{value:"I",label:"Inward"}]},
 {key:"subSupplyType",label:"Sub Supply Type",fieldType:"select",width:4,section:"compliance",required:true,order:1,system:true,options:[
   {value:"1",label:"Supply"},{value:"2",label:"Import"},{value:"3",label:"Export"},{value:"4",label:"Job Work"},{value:"5",label:"For Own Use"},{value:"6",label:"Job Work Returns"},{value:"7",label:"Sales Return"},{value:"8",label:"Others"}
 ]},
 {key:"subSupplyDesc",label:"Other sub-supply description",fieldType:"text",width:6,section:"compliance",order:1.5,system:true,locked:true,helpText:"Required when Sub Supply Type is Others. Maximum 20 characters.",showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"subSupplyType",operator:"equals",value:"8"},
   {action:"require",fieldKey:"subSupplyType",operator:"equals",value:"8"}
 ]},
 {key:"transactionType",label:"Transaction Type",fieldType:"select",width:4,section:"compliance",required:true,order:2,system:true,locked:true,options:[
   {value:"1",label:"Regular"},{value:"2",label:"Bill To - Ship To"},{value:"3",label:"Bill From - Dispatch From"},{value:"4",label:"Combination"}
 ]},
 {key:"transporterName",label:"Transporter Name",fieldType:"text",width:3,section:"transport",order:3},
 {key:"transporterId",label:"Transporter GST / ID",fieldType:"text",width:3,section:"transport",order:4},
 {key:"transDocNo",label:"Transport Document No.",fieldType:"text",width:3,section:"transport",order:5,system:true,locked:true},
 {key:"transDocDate",label:"Transport Document Date",fieldType:"date",width:3,section:"transport",order:6},
 {key:"transMode",label:"Transport Mode",fieldType:"select",width:3,section:"transport",order:7,defaultValue:"1",system:true,locked:true,options:[
   {value:"1",label:"Road"},{value:"2",label:"Rail"},{value:"3",label:"Air"},{value:"4",label:"Ship"},{value:"5",label:"In-transit"},{value:"6",label:"Metro Rail"}
 ]},
 {key:"vehicleNo",label:"Vehicle Number",fieldType:"text",width:3,section:"transport",order:8,system:true,locked:true},
 {key:"vehicleType",label:"Vehicle Type",fieldType:"select",width:3,section:"transport",order:9,defaultValue:"R",options:[
   {value:"R",label:"Regular"},{value:"O",label:"ODC"}
 ]},
 {key:"transDistance",label:"Distance (KM)",fieldType:"number",width:3,section:"transport",order:10,defaultValue:"0",validation:{min:0}},
 {key:"dispatchFromAddress",label:"Dispatch-from address",fieldType:"text",width:6,section:"dispatch",order:11,system:true,locked:true,helpText:"The actual place from which the goods leave the supplier.",showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"dispatchFromAddressLine2",label:"Dispatch-from address line 2",fieldType:"text",width:6,section:"dispatch",order:12,system:true,locked:true,showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"dispatchFromCity",label:"Dispatch-from city / place",fieldType:"text",width:3,section:"dispatch",order:13,system:true,locked:true,showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"dispatchFromPinCode",label:"Dispatch-from PIN code",fieldType:"text",width:3,section:"dispatch",order:14,system:true,locked:true,showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"dispatchFromStateCode",label:"Dispatch-from state code",fieldType:"text",width:3,section:"dispatch",order:15,system:true,locked:true,showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"3"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"shipToAddress",label:"Ship-to address",fieldType:"text",width:6,section:"shipping",order:16,system:true,locked:true,helpText:"The actual destination where the goods will be delivered.",showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"shipToAddressLine2",label:"Ship-to address line 2",fieldType:"text",width:6,section:"shipping",order:17,system:true,locked:true,showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"shipToCity",label:"Ship-to city / place",fieldType:"text",width:3,section:"shipping",order:18,system:true,locked:true,showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"shipToPinCode",label:"Ship-to PIN code",fieldType:"text",width:3,section:"shipping",order:19,system:true,locked:true,showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]},
 {key:"shipToStateCode",label:"Ship-to state code",fieldType:"text",width:3,section:"shipping",order:20,system:true,locked:true,showMatchMode:"any",conditions:[
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"show",fieldKey:"transactionType",operator:"equals",value:"4"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"2"},
   {action:"require",fieldKey:"transactionType",operator:"equals",value:"4"}
 ]}
];

export const FORM_CATALOG=[
  {key:"orders.form",label:"Bill information",page:"/orders",query:"form",description:"Arrange bill fields, add your own fields, links, rules and calculations.",fields:ORDER_FORM_FIELDS},
  {key:"orders.items",label:"Bill items",page:"/orders",query:"items",description:"Arrange item columns and create calculations such as quantity × rate.",fields:ORDER_ITEM_FIELDS},
  {key:"orders.payments",label:"Payment form",page:"/orders",query:"payments",description:"Add optional collection details to payment records while keeping payment amounts and balances protected.",fields:PAYMENT_FORM_FIELDS},
  {key:"creditnotes.form",label:"Credit Note extra details",page:"/credit-notes",query:"form",description:"Add optional return and approval details to Credit Notes. Credit amounts, settlement, invoice links and stock stay protected.",fields:CREDIT_NOTE_FIELDS},
  {key:"clients.form",label:"Client form",page:"/clients",query:"form",description:"Customize customer details, linked records and conditional fields.",fields:CLIENT_FORM_FIELDS},
  {key:"products.form",label:"Product form",page:"/products",query:"form",description:"Customize product details, pricing, stock and your own business fields.",fields:PRODUCT_FORM_FIELDS},
  {key:"expenses.form",label:"Expense form",page:"/add-expense",query:"form",description:"Customize expense details, tax, links, recurring rules and your own business fields.",fields:EXPENSE_FORM_FIELDS},
  {key:"calendar.event",label:"Calendar event form",page:"/calendar",query:"form",description:"Customize event details and add your own event information.",fields:CALENDAR_EVENT_FIELDS},
  {key:"ewaybill.form",label:"E-Way Bill form",page:"/orders",query:"ewaybill",description:"Customize transport and compliance details used when generating an E-Way Bill.",fields:EWAY_BILL_FIELDS},
  {key:"profile.form",label:"Organization profile form",page:"/profile",query:"form",description:"Customize organization identity, contact details, address, registrations, bank information and invoice numbering.",fields:PROFILE_FORM_FIELDS},
];

export const TABLE_CATALOG=[
  {key:"orders.list",label:"Bills list",page:"/orders",description:"Choose columns, reorder them and add custom business columns."},
  {key:"clients.list",label:"Clients list",page:"/clients",description:"Simplify the customer list and show the information your team needs."},
  {key:"products.list",label:"Products list",page:"/products",description:"Choose the product columns your team needs and add custom columns."},
  {key:"expenses.list",label:"Expenses list",page:"/expense",description:"Choose the expense columns your team needs and add custom columns."},
  {key:"calendar.events",label:"Calendar events",page:"/calendar",description:"Choose the columns shown in the event list and add custom columns."},
  {key:"sales-analytics.orders",label:"Report order list",page:"/analytics",description:"Choose the columns shown in the report order list and add custom columns."},
  {key:"sales-analytics.state-cities",label:"State city list",page:"/analytics",query:"state-table",description:"Choose the columns shown when you open a state on the sales map."},
  {key:"sales-analytics.period-orders",label:"Report period bill details",page:"/analytics",query:"period-orders",description:"Choose the columns shown when opening a reporting period."},
  {key:"credit-notes.list",label:"Credit Notes list",page:"/credit-notes",query:"list",description:"Choose the Credit Note list columns and keep the important reference details visible."},
  {key:"credit-notes.items",label:"Credit Note item details",page:"/credit-notes",query:"items",description:"Arrange the item details shown when preparing a Credit Note."},
  {key:"bulk-payments.selection",label:"Bulk payment invoice selection",page:"/bulk-payment",query:"selection",description:"Choose the invoice details shown when selecting bills for a bulk payment."},
  {key:"bulk-payments.allocation-preview",label:"Bulk payment allocation preview",page:"/bulk-payment",query:"allocation-preview",description:"Arrange the allocation summary columns before confirming a bulk payment."},
];

export const WORKFLOW_RESOURCES=[
  {key:"orders",label:"Bills"},
  {key:"clients",label:"Clients"},
  {key:"products",label:"Products"},
  {key:"expenses",label:"Expenses"},
  {key:"calendar",label:"Calendar"}
];

export const WORKFLOW_FORM_KEYS={orders:"orders.form",clients:"clients.form",products:"products.form",expenses:"expenses.form",calendar:"calendar.event"};

export const WORKFLOW_EVENTS=[
  {key:"record_created",label:"A new record is created"},
  {key:"record_updated",label:"A record is updated"}
];

export const WORKFLOW_OPERATORS=[
  {value:"equals",label:"is"},
  {value:"not_equals",label:"is not"},
  {value:"contains",label:"contains"},
  {value:"not_contains",label:"does not contain"},
  {value:"greater_than",label:"is greater than"},
  {value:"less_than",label:"is less than"},
  {value:"empty",label:"is empty"},
  {value:"not_empty",label:"is not empty"}
];

export const workflowSourceLabels={
  orders:{orderNumber:"Invoice No.",companyName:"Client",status:"Status",paymentStatus:"Payment Status",discountRate:"Discount %",taxPercentage:"Tax %",dueAmount:"Due Amount",roundOffFinalRevenue:"Invoice Total"},
  clients:{name:"Client Name",companyName:"Company Name",businessType:"Business Type",accountStatus:"Account Status",paymentTerms:"Payment Terms",discountRate:"Discount Rate"},
  products:{productName:"Product Name",productCode:"Product Code",rate:"Rate",quantity:"Stock"},
  expenses:{title:"Title",category:"Category",amount:"Amount",paymentMethod:"Payment Method"},
  calendar:{title:"Event title",start:"Start",end:"End",color:"Color"}
};

export const workflowFieldsFor=resource=>{
  const fields=workflowSourceLabels[resource]||{};
  return Object.entries(fields).map(([value,label])=>({value,label}));
};

const WORKFLOW_PROTECTED_ACTION_FIELDS=new Set([
  "orderNumber","clientId","status","statusHistory","paymentStatus",
  "payments","paidAmount","dueAmount","discountAmount","taxAmount",
  "totalCost","totalAmount","finalRevenue","roundOffFinalRevenue",
  "roundOff","creditAppliedAmount","customerCreditAppliedAmount","customerCreditHistory","creditNoteCount","createdBy",
  "creditBalance","creditBalanceAdjustment","outstanding_balance",
  "pendingPayments","totalPaid","totalRevenue","orderCount","lastOrderDate",
  "averageOrderValue","preferredProducts","orderFrequency"
]);

export const workflowActionFieldsFor=resource=>
  workflowFieldsFor(resource).filter(field=>!WORKFLOW_PROTECTED_ACTION_FIELDS.has(field.value));
