const test=require("node:test");
const assert=require("node:assert/strict");
const {createDefaultInvoiceDesign}=require("../utils/invoiceDesign");
const {QUOTATION_DESIGN_FIELD_KEYS,sanitizeQuotationDesign}=require("../utils/quotationDesign");

test("quotation designs retain the complete commercial field palette but strip invoice-only fields",()=>{
  const source=createDefaultInvoiceDesign();
  source.enabled=true;
  source.templates[0].blocks.push(
    {id:"quotation-grand-total",type:"field",fieldKey:"grand_total",x:4,y:4,w:20,h:5},
    {id:"malicious-paid",type:"field",fieldKey:"amount_paid",x:4,y:10,w:20,h:5},
    {id:"malicious-credit",type:"field",fieldKey:"credit_note_adjustment",x:4,y:10,w:20,h:5},
    {id:"malicious-wallet",type:"field",fieldKey:"wallet_credit_applied",x:4,y:16,w:20,h:5},
    {id:"malicious-due",type:"field",fieldKey:"balance_due",x:4,y:22,w:20,h:5},
    {id:"malicious-eway",type:"field",fieldKey:"eway_bill",x:4,y:28,w:20,h:5},
    {id:"malicious-lr",type:"field",fieldKey:"lr_no",x:4,y:34,w:20,h:5},
    {id:"malicious-challan",type:"field",fieldKey:"challan_no",x:4,y:40,w:20,h:5}
  );
  const safe=sanitizeQuotationDesign(source,"0123456789abcdef01234567");
  const blocks=safe.templates[0].blocks;
  const fieldKeys=blocks.filter(block=>block.type==="field").map(block=>block.fieldKey);
  assert.equal(safe.enabled,true);
  assert.ok(fieldKeys.includes("invoice_title"));
  assert.ok(fieldKeys.includes("grand_total"));
  assert.ok(fieldKeys.includes("terms"));
  assert.ok(blocks.some(block=>block.type==="items_table"));
  assert.ok(blocks.some(block=>block.type==="totals"));
  for(const forbidden of [
    "amount_paid","credit_note_adjustment","wallet_credit_applied",
    "balance_due","eway_bill","lr_no","challan_no"
  ]){
    assert.equal(fieldKeys.includes(forbidden),false,forbidden);
  }
  assert.deepEqual([...QUOTATION_DESIGN_FIELD_KEYS],[
    "company_name","company_address","company_gstin","company_phone","company_email",
    "customer_name","customer_address","customer_phone","customer_gstin","customer_state",
    "invoice_title","invoice_no","invoice_date","due_date","payment_terms",
    "subtotal","discount","taxable_value","cgst","sgst","igst","shipping_charges",
    "other_charges","round_off","grand_total","amount_words","bank_details","terms","signature"
  ]);
});
