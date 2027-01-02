import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  QUOTATION_DESIGN_FIELD_GROUPS,
  QUOTATION_DESIGN_FIELD_KEYS,
  createQuotationDesignDraft,
  buildQuotationDesignerSampleValues
} from "./quotationDesign.js";

test("quotation layouts retain the item table and only include quotation-safe fields",()=>{
  const design=createQuotationDesignDraft("modern-business");
  assert.equal(design.enabled,true);
  assert.equal(design.templates.length,1);
  const template=design.templates[0];
  assert.ok(template.blocks.some(block=>block.type==="items_table"));
  assert.ok(template.blocks.some(block=>block.type==="totals"));
  assert.ok(QUOTATION_DESIGN_FIELD_KEYS.has("grand_total"),"quotation total remains available in the field palette");
  for(const block of template.blocks.filter(item=>item.type==="field")){
    assert.ok(QUOTATION_DESIGN_FIELD_KEYS.has(block.fieldKey),block.fieldKey+" must be a quotation field");
  }
  assert.equal(template.blocks.some(block=>["amount_paid","credit_note_adjustment","wallet_credit_applied","balance_due","eway_bill","lr_no","challan_no"].includes(block.fieldKey)),false);
});

test("quotation layout field palette is organised for business owners",()=>{
  const titles=QUOTATION_DESIGN_FIELD_GROUPS.map(group=>group.title);
  assert.deepEqual(titles,["Business details","Customer details","Quotation details","Pricing and terms"]);
  assert.ok(QUOTATION_DESIGN_FIELD_GROUPS.flatMap(group=>group.items).some(item=>item[0]==="due_date"&&item[1]==="Valid until"));
});

test("quotation designer preview values use the saved proposal snapshots",()=>{
  const values=buildQuotationDesignerSampleValues({
    quoteNumber:"QT-00025",quoteDate:"2027-01-02T00:00:00.000Z",expiryDate:"2027-01-17T00:00:00.000Z",
    paymentTerms:"Advance",businessSnapshot:{
      companyName:"Sample Company",gstin:"24ABCDE1234F1Z5",bankName:"HDFC Bank",
      accountNo:"123456789012",branchName:"Ring Road, Surat",ifsc:"HDFC0000123"
    },
    customerSnapshot:{displayName:"Customer Ltd",billingAddress:"Surat",phone:"9999999999"},
    subTotal:1000,grandTotal:1180,amountInWords:"One thousand one hundred eighty only"
  });
  assert.equal(values.invoice_title,"QUOTATION");
  assert.equal(values.invoice_no,"QT-00025");
  assert.equal(values.company_name,"Sample Company");
  assert.equal(values.customer_name,"Customer Ltd");
  assert.equal(values.customer_address,"Surat");
  assert.equal(values.payment_terms,"Pay in advance");
  assert.equal(values.grand_total,"₹ 1,180.00");
  assert.equal(values.bank_details,"Bank: HDFC Bank\nAccount no.: 123456789012\nBranch: Ring Road, Surat\nIFSC: HDFC0000123");
});

test("quotation designer signatory field uses the saved business name and quotation preference",()=>{
  const enabled=buildQuotationDesignerSampleValues({
    showSignature:true,signatureLabel:"Sales Director",
    businessSnapshot:{companyName:"Sample Company",contactPerson:"Accounts Manager"}
  });
  const disabled=buildQuotationDesignerSampleValues({
    showSignature:false,signatureLabel:"Sales Director",
    businessSnapshot:{companyName:"Sample Company",contactPerson:"Accounts Manager"}
  });
  assert.equal(enabled.signature,"For, Sample Company · Accounts Manager · Sales Director");
  assert.equal(disabled.signature,"");
});

test("quotation field palette and backend design API share an invoice-safe field policy",()=>{
  const backend=readFileSync(new URL("../../../backend/utils/quotationDesign.js",import.meta.url),"utf8");
  for(const forbidden of ["amount_paid","credit_note_adjustment","wallet_credit_applied","balance_due","eway_bill","lr_no","challan_no"]){
    assert.ok(!backend.includes('"'+forbidden+'"'),"backend quotation allow-list must exclude "+forbidden);
  }
  for(const allowed of ["grand_total","payment_terms","terms","signature"]){
    assert.ok(backend.includes('"'+allowed+'"'),"backend quotation allow-list must include "+allowed);
  }
});

test("quotation builder and custom PDF preview are wired through quotation-only routes",()=>{
  const page=readFileSync(new URL("../pages/Quotations.jsx",import.meta.url),"utf8");
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  const publicPage=readFileSync(new URL("../pages/PublicQuotation.jsx",import.meta.url),"utf8");
  assert.ok(publicPage.includes("hasCustomPrintDesign"));
  assert.ok(publicPage.includes("/api/order/public-quotation-print/"));
  assert.ok(publicPage.includes('window.open(customPrintUrl,"_blank","noopener,noreferrer")'));
  assert.ok(page.includes("InvoicePrintBuilder"));
  assert.ok(page.includes("<span>Quotation total</span>"),"built-in quotation print must use quotation-specific totals");
  assert.ok(page.includes("data-quotation-section=\"bank-details\""),"built-in quotation print must show captured bank details when available");
  assert.ok(page.includes("quote.businessSnapshot?.bankName"),"built-in quotation print must use the saved business snapshot");
  assert.ok(page.includes("Customize layout"));
  assert.ok(page.includes('"/api/order/"+encodeURIComponent(quote._id)+"/quotation-design-preview"'));
  assert.ok(page.includes("frame.contentWindow.print()"));
  assert.ok(builder.includes('documentType="invoice"'),"invoice must remain the shared builder's default mode");
  assert.ok(builder.includes('documentType==="quotation"'),"quotation mode must switch its labels and totals");
  assert.ok(builder.includes("previewRecordsEndpoint"));
  assert.ok(builder.includes("samplePreviewEndpoint"));
});
