import { createInvoiceDesignTemplate } from "./invoiceTemplateLibrary.js";

const QUOTATION_FIELD_LABELS = Object.freeze({
  company_name:"Business name",company_address:"Business address",company_gstin:"GSTIN",company_phone:"Phone",company_email:"Email",
  customer_name:"Customer name",customer_address:"Billing address",customer_phone:"Phone",customer_gstin:"GSTIN",customer_state:"State",
  invoice_title:"Quotation title",invoice_no:"Quotation number",invoice_date:"Quotation date",due_date:"Valid until",payment_terms:"Payment terms",
  subtotal:"Subtotal",discount:"Discount",taxable_value:"Taxable value",cgst:"CGST",sgst:"SGST",igst:"IGST",
  shipping_charges:"Shipping charges",other_charges:"Other charges",round_off:"Round-off",grand_total:"Quotation total",
  amount_words:"Amount in words",bank_details:"Bank details",terms:"Terms and conditions",signature:"Authorised signatory"
});

const QUOTATION_DESIGN_FIELD_KEYS = new Set(Object.keys(QUOTATION_FIELD_LABELS));

const QUOTATION_DESIGN_FIELD_GROUPS = Object.freeze([
  Object.freeze({title:"Business details",label:"Business details",items:[
    ["company_name","Business name"],["company_address","Business address"],["company_gstin","GSTIN"],["company_phone","Phone"],["company_email","Email"]
  ]}),
  Object.freeze({title:"Customer details",label:"Customer details",items:[
    ["customer_name","Customer name"],["customer_address","Billing address"],["customer_phone","Phone"],["customer_gstin","GSTIN"],["customer_state","State"]
  ]}),
  Object.freeze({title:"Quotation details",label:"Quotation details",items:[
    ["invoice_title","Quotation title"],["invoice_no","Quotation number"],["invoice_date","Quotation date"],["due_date","Valid until"],["payment_terms","Payment terms"]
  ]}),
  Object.freeze({title:"Pricing and terms",label:"Pricing and terms",items:[
    ["subtotal","Subtotal"],["discount","Discount"],["taxable_value","Taxable value"],["cgst","CGST"],["sgst","SGST"],["igst","IGST"],
    ["shipping_charges","Shipping charges"],["other_charges","Other charges"],["round_off","Round-off"],["grand_total","Quotation total"],
    ["amount_words","Amount in words"],["bank_details","Bank details"],["terms","Terms and conditions"],["signature","Authorised signatory"]
  ]})
]);

function createQuotationDesignDraft(templateKey="modern-business") {
  const template=createInvoiceDesignTemplate("quotation-"+String(templateKey||"modern-business"),templateKey||"modern-business");
  const blocks=(Array.isArray(template.blocks)?template.blocks:[])
    .filter(block=>block.type!=="field"||QUOTATION_DESIGN_FIELD_KEYS.has(String(block.fieldKey||"")))
    .map(block=>{
      if(block.type==="field")return {...block,label:QUOTATION_FIELD_LABELS[block.fieldKey]||block.label};
      if(block.type==="totals")return {...block,label:"Quotation totals"};
      if(block.type==="items_table")return {...block,label:"Quotation items"};
      if(block.type==="text"){
        const text=String(block.text||"")
          .replace(/ORIGINAL FOR RECIPIENT/gi,"QUOTATION")
          .replace(/INVOICE DETAILS/gi,"QUOTATION DETAILS")
          .replace(/INVOICE ITEMS/gi,"QUOTATION ITEMS");
        return {...block,text};
      }
      return block;
    });
  return {enabled:true,activeTemplateId:template.id,templates:[{...template,name:String(template.name||"Business")+" quotation",blocks}]};
}

function buildQuotationDesignerSampleValues(quotation={}) {
  const business=quotation.businessSnapshot||{},customer=quotation.customerSnapshot||{};
  const date=value=>value?new Date(value).toLocaleDateString("en-IN"):"—";
  const money=value=>"₹ "+Number(value||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
  return {
    company_name:business.companyName||business.legalName||"Your business",
    company_address:business.address||"Business address",company_gstin:business.gstin||"GSTIN",
    company_phone:business.phone||"Business phone",company_email:business.email||"Business email",
    customer_name:customer.displayName||customer.companyName||"Customer name",
    customer_address:customer.billingAddress||"Customer billing address",customer_phone:customer.phone||"Customer phone",
    customer_gstin:customer.gstNumber||"",customer_state:customer.state||"",
    invoice_title:"QUOTATION",invoice_no:quotation.quoteNumber||"QT-00001",
    invoice_date:date(quotation.quoteDate||new Date()),due_date:date(quotation.expiryDate),
    payment_terms:quotation.paymentTerms==="Advance"?"Pay in advance":"Net "+String(quotation.paymentTerms||"30")+" days",
    subtotal:money(quotation.subTotal),discount:money(quotation.discountAmount),taxable_value:money(quotation.taxableValue),
    cgst:money(quotation.cgstAmount),sgst:money(quotation.sgstAmount),igst:money(quotation.igstAmount),
    shipping_charges:money(quotation.shippingCharges),other_charges:money(quotation.otherCharges),
    round_off:money(quotation.roundOff),grand_total:money(quotation.grandTotal),
    amount_words:quotation.amountInWords||"Amount in words",
    bank_details:[
      business.bankName&&"Bank: "+business.bankName,
      business.accountNo&&"Account no.: "+business.accountNo,
      business.branchName&&"Branch: "+business.branchName,
      business.ifsc&&"IFSC: "+business.ifsc
    ].filter(Boolean).join("\n")||"Bank details not added yet",
    terms:(quotation.termsAndConditions||[]).join("\n"),
    signature:quotation.showSignature===true
      ? ["For, "+(business.companyName||business.legalName||"Your business"),business.contactPerson,quotation.signatureLabel||"Authorized Signatory"].filter(Boolean).join(" · ")
      : ""
  };
}

export {
  QUOTATION_DESIGN_FIELD_GROUPS,
  QUOTATION_DESIGN_FIELD_KEYS,
  createQuotationDesignDraft,
  buildQuotationDesignerSampleValues
};
