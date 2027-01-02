const {sanitizeInvoiceDesign}=require("./invoiceDesign");

const QUOTATION_DESIGN_FIELD_KEYS=new Set([
  "company_name","company_address","company_gstin","company_phone","company_email",
  "customer_name","customer_address","customer_phone","customer_gstin","customer_state",
  "invoice_title","invoice_no","invoice_date","due_date","payment_terms",
  "subtotal","discount","taxable_value","cgst","sgst","igst","shipping_charges",
  "other_charges","round_off","grand_total","amount_words","bank_details","terms","signature"
]);

function sanitizeQuotationDesign(input,ownerId){
  const safe=sanitizeInvoiceDesign(input,ownerId);
  return {
    ...safe,
    templates:safe.templates.map(template=>({
      ...template,
      blocks:(Array.isArray(template.blocks)?template.blocks:[]).filter(block=>
        block.type!=="field"||QUOTATION_DESIGN_FIELD_KEYS.has(String(block.fieldKey||""))
      )
    }))
  };
}

module.exports={QUOTATION_DESIGN_FIELD_KEYS,sanitizeQuotationDesign};
