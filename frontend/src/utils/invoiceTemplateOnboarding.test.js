import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  INVOICE_DESIGN_PRESETS,
  createInvoiceDesignTemplate,
  createBlankInvoiceDesignTemplate,
  getInvoiceTemplatePrimaryEditableBlockId,
  shouldOpenInvoiceTemplateLibrary
} from "./invoiceTemplateLibrary.js";

const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");

test("every ready-made invoice template selects its business name as the first useful edit target",()=>{
  for(const preset of INVOICE_DESIGN_PRESETS){
    const template=createInvoiceDesignTemplate("test-"+preset.key,preset.key);
    const selectedId=getInvoiceTemplatePrimaryEditableBlockId(template);
    const selected=template.blocks.find(block=>block.id===selectedId);
    assert.ok(selected, preset.name+" must return an existing edit target");
    assert.equal(selected.type,"field",preset.name+" must start on a real editable field");
    assert.equal(selected.fieldKey,"company_name",preset.name+" should select the business name, not a decorative layer");
  }
});

test("template focus falls back to item table, then a normal editable field or text",()=>{
  assert.equal(getInvoiceTemplatePrimaryEditableBlockId({
    blocks:[{id:"stripe",type:"shape"},{id:"items",type:"items_table"}]
  }),"items");
  assert.equal(getInvoiceTemplatePrimaryEditableBlockId({
    blocks:[{id:"field",type:"field",fieldKey:"invoice_no"}]
  }),"field");
  assert.equal(getInvoiceTemplatePrimaryEditableBlockId({
    blocks:[{id:"caption",type:"text"}]
  }),"caption");
  assert.equal(getInvoiceTemplatePrimaryEditableBlockId({blocks:[{id:"stripe",type:"shape"}]}),"");
});

test("brand-new invoice designs open the ready-to-use template library first, including the server's untouched starter",()=>{
  assert.equal(shouldOpenInvoiceTemplateLibrary(null),true);
  assert.equal(shouldOpenInvoiceTemplateLibrary({templates:[]}),true);
  assert.equal(shouldOpenInvoiceTemplateLibrary({
    enabled:false,activeTemplateId:"clean-default",
    templates:[{id:"clean-default",templateKey:"clean",blocks:[]}]
  }),true);
  assert.ok(builder.includes("useState(()=>shouldOpenInvoiceTemplateLibrary(design))"));
  assert.ok(builder.includes("useRef(shouldOpenInvoiceTemplateLibrary(design))"));
});

test("an active or saved custom invoice design opens in the editor instead of forcing template selection",()=>{
  assert.equal(shouldOpenInvoiceTemplateLibrary({
    enabled:true,templates:[{id:"saved",templateKey:"modern-business"}]
  }),false);
  assert.equal(shouldOpenInvoiceTemplateLibrary({
    enabled:false,templates:[{id:"saved",templateKey:"modern-business"}]
  }),false);
  assert.equal(shouldOpenInvoiceTemplateLibrary({
    enabled:false,templates:[
      {id:"clean-default",templateKey:"clean"},
      {id:"saved",templateKey:"modern-business"}
    ]
  }),false);
});

test("selecting or starting a blank design replaces only an untouched first-run starter",()=>{
  assert.ok(builder.includes("const canReplaceUntouchedStarterTemplate=()=>{"));
  assert.ok(builder.includes("JSON.stringify(activeTemplate.blocks)===starter.blocks"));
  assert.ok(builder.includes("templates=replaceStarter"));
  assert.ok(builder.includes("templates:replaceStarter?[template]:[...localDesign.templates,template]"));
  assert.ok(builder.includes("firstRunTemplateSelectionRef.current=false;"));
});

test("existing saved designs are not forced back into the template library",()=>{
  assert.ok(builder.includes("useState(()=>shouldOpenInvoiceTemplateLibrary(design))"));
  assert.ok(builder.includes("useRef(shouldOpenInvoiceTemplateLibrary(design))"));
  assert.equal(shouldOpenInvoiceTemplateLibrary({
    enabled:true,templates:[{id:"active",templateKey:"modern-business"}]
  }),false);
  assert.equal(shouldOpenInvoiceTemplateLibrary({
    enabled:false,templates:[{id:"saved",templateKey:"modern-business"}]
  }),false);
  assert.equal(shouldOpenInvoiceTemplateLibrary({
    enabled:false,templates:[{id:"clean-default",templateKey:"clean"}]
  }),true,
  "only the untouched server-provided starter is routed to template selection");
});

test("setup progress does not count default placeholder content as work the owner has completed",()=>{
  assert.ok(builder.includes("const designChosen=referenceReady||!firstRunTemplateSelectionRef.current;"));
  assert.ok(builder.includes("liveFieldCount=firstRunTemplateSelectionRef.current&&!referenceReady"));
  assert.ok(builder.includes('firstRunTemplateSelectionRef.current?"Choose a layout for your business":"Design selected"'));
  assert.ok(builder.includes("if(firstRunTemplateSelectionRef.current&&currentDesignRef.current!==next){"));
  assert.ok(builder.includes("firstRunTemplateSelectionRef.current=false;"));
});

test("template selection opens a useful field instead of the first decorative block",()=>{
  assert.ok(builder.includes("selectSingleBlock(getInvoiceTemplatePrimaryEditableBlockId(template));"));
  assert.ok(builder.includes("selectSingleBlock(getInvoiceTemplatePrimaryEditableBlockId(copy));"));
  assert.ok(builder.includes("Choose a complete layout for your business."));
});

test("choosing, duplicating or starting a blank design opens the mobile invoice canvas",()=>{
  const installStart=builder.indexOf("const installSelectedTemplate=template=>{");
  const installEnd=builder.indexOf("const chooseTemplate=",installStart);
  const blankStart=builder.indexOf("const createBlankDesign=()=>{");
  const blankEnd=builder.indexOf("const deleteActiveTemplate=",blankStart);
  const duplicateStart=builder.indexOf("const duplicateTemplate=()=>{");
  const duplicateEnd=builder.indexOf("const renameTemplate=",duplicateStart);
  assert.ok(builder.slice(installStart,installEnd).includes('switchMobilePanel("design");'));
  assert.ok(builder.slice(blankStart,blankEnd).includes('switchMobilePanel("design");'));
  assert.ok(builder.slice(duplicateStart,duplicateEnd).includes('switchMobilePanel("design");'));
});

test("the three setup steps are actionable by mouse, Enter and Space",()=>{
  const start=builder.indexOf('<nav className="invoice-builder-steps"');
  const end=builder.indexOf("</nav>",start);
  const steps=builder.slice(start,end);
  assert.equal((steps.match(/role="button"/g)||[]).length,3);
  assert.equal((steps.match(/tabIndex=\{0\}/g)||[]).length,3);
  assert.ok(steps.includes('aria-label="Step 1: Choose a design"'));
  assert.ok(steps.includes('aria-label="Step 2: Place invoice details"'));
  assert.ok(steps.includes('aria-label="Step 3: Check and save"'));
  assert.ok(builder.includes("const activateInvoiceBuilderStep=step=>{"));
  assert.ok(builder.includes("openTemplateLibrary();"));
  assert.ok(builder.includes('switchMobilePanel("fields");'));
  assert.ok(builder.includes("void openActualPrintPreview();"));
  assert.ok(builder.includes('if(event.key!=="Enter"&&event.key!==" ")return;'));
  assert.ok(builder.includes("event.preventDefault();"));
});
