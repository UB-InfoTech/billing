import test from "node:test";
import assert from "node:assert/strict";
import {
  INVOICE_DESIGN_PRESETS,
  createInvoiceDesignTemplate,
  createBlankInvoiceDesignTemplate,
  getInvoiceTemplatePaletteChoices,
  getInvoiceTemplateActivePaletteKey,
  applyInvoiceTemplateColorPalette
} from "./invoiceTemplateLibrary.js";

test("built-in invoices offer the original style and five coordinated brand palettes",()=>{
  for(const preset of INVOICE_DESIGN_PRESETS){
    const template=createInvoiceDesignTemplate("palette-"+preset.key,preset.key);
    const choices=getInvoiceTemplatePaletteChoices(template);
    assert.equal(choices.length,6,preset.name+" should offer the original and five alternate colour styles");
    assert.equal(choices[0].key,"original");
    assert.equal(choices[0].colors.accent,preset.accent);
    assert.equal(getInvoiceTemplateActivePaletteKey(template),"original");
  }
  assert.deepEqual(getInvoiceTemplatePaletteChoices(createBlankInvoiceDesignTemplate("blank")),[]);
});

test("changing a brand palette recolours coordinated invoice sections without changing layout or values",()=>{
  const template=createInvoiceDesignTemplate("palette-textile","textile-wholesale");
  const preset=INVOICE_DESIGN_PRESETS.find(item=>item.key==="textile-wholesale");
  const before=template.blocks.map(block=>({
    id:block.id,x:block.x,y:block.y,w:block.w,h:block.h,
    fieldKey:block.fieldKey,text:block.text,columns:block.columns
  }));
  const themed=applyInvoiceTemplateColorPalette(template,"forest");
  assert.ok(themed);
  assert.equal(themed.themeColors.accent,"#347158");
  assert.equal(themed.themeColors.deep,"#1e4737");
  assert.equal(getInvoiceTemplateActivePaletteKey(themed),"forest");
  assert.deepEqual(themed.blocks.map(block=>({
    id:block.id,x:block.x,y:block.y,w:block.w,h:block.h,
    fieldKey:block.fieldKey,text:block.text,columns:block.columns
  })),before,"positions, sizes, field mappings, text and item columns must not change");

  const header=themed.blocks.find(block=>block.id==="brand-band");
  const table=themed.blocks.find(block=>block.type==="items_table");
  const totalsPanel=themed.blocks.find(block=>block.id==="totals-panel");
  assert.equal(header.backgroundColor,"#1e4737");
  assert.equal(table.tableHeaderBackground,"#347158");
  assert.equal(totalsPanel.backgroundColor,"#edf5f0");

  assert.equal(preset.accent,"#214a70");
});

test("palette changes preserve intentional custom element colours that are not part of the brand theme",()=>{
  const template=createInvoiceDesignTemplate("palette-custom","modern-business");
  template.blocks.push({
    id:"custom-note",type:"text",text:"Keep this custom colour",
    x:5,y:5,w:40,h:5,color:"#123456",
    backgroundColor:"#abcdef",borderColor:"#654321"
  });
  const themed=applyInvoiceTemplateColorPalette(template,"plum");
  const note=themed.blocks.find(block=>block.id==="custom-note");
  assert.equal(note.color,"#123456");
  assert.equal(note.backgroundColor,"#abcdef");
  assert.equal(note.borderColor,"#654321");
});

test("owners can restore original preset colours after trying another palette",()=>{
  const template=createInvoiceDesignTemplate("palette-restore","embroidery-job-work");
  const preset=INVOICE_DESIGN_PRESETS.find(item=>item.key==="embroidery-job-work");
  const themed=applyInvoiceTemplateColorPalette(template,"warm");
  const restored=applyInvoiceTemplateColorPalette(themed,"original");
  assert.equal(getInvoiceTemplateActivePaletteKey(restored),"original");
  assert.deepEqual(restored.themeColors,{
    accent:preset.accent,deep:preset.deep,soft:preset.soft,border:preset.border
  });
  assert.equal(restored.blocks.find(block=>block.id==="brand-band")?.backgroundColor,preset.deep);
});

test("palette requests cannot modify blank or unknown template designs",()=>{
  assert.equal(applyInvoiceTemplateColorPalette(createBlankInvoiceDesignTemplate("blank"),"ocean"),null);
  assert.equal(applyInvoiceTemplateColorPalette(null,"ocean"),null);
});
