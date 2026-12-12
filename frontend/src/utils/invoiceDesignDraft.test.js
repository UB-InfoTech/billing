import test from "node:test";
import assert from "node:assert/strict";
import {
  getInvoiceBuilderCloseAction,
  hasUnsavedInvoiceDesignChanges,
  restoreSavedInvoiceDesign,
  snapshotInvoiceDesign
} from "./invoiceDesignDraft.js";

test("saved invoice designs are captured as independent snapshots",()=>{
  const original={blocks:[{id:"company",style:{fontSize:12}}]};
  const snapshot=snapshotInvoiceDesign(original);
  original.blocks[0].style.fontSize=18;
  assert.equal(snapshot.blocks[0].style.fontSize,12);
  assert.notEqual(snapshot,original);
  assert.notEqual(snapshot.blocks,original.blocks);
});

test("the invoice designer cannot close or discard while a save is in progress",()=>{
  const saved={blocks:[{id:"company",x:10}]};
  const dirty={blocks:[{id:"company",x:20}]};
  assert.equal(getInvoiceBuilderCloseAction(saved,dirty,true),"wait");
  assert.equal(getInvoiceBuilderCloseAction(saved,saved,true),"wait");
});

test("a dirty design asks for discard confirmation and a clean design closes",()=>{
  const saved={blocks:[{id:"company",x:10}]};
  assert.equal(getInvoiceBuilderCloseAction(saved,{blocks:[{id:"company",x:20}]}),"confirm");
  assert.equal(getInvoiceBuilderCloseAction(saved,JSON.parse(JSON.stringify(saved))),"close");
});

test("an unchanged saved invoice design does not trigger a warning",()=>{
  const saved={enabled:true,blocks:[{id:"company",x:10,y:5}]};
  const draft=JSON.parse(JSON.stringify(saved));
  assert.equal(hasUnsavedInvoiceDesignChanges(saved,draft),false);
});

test("editing, adding or removing a design element is treated as unsaved",()=>{
  const saved={blocks:[{id:"company",x:10}]};
  assert.equal(hasUnsavedInvoiceDesignChanges(saved,{blocks:[{id:"company",x:12}]}),true);
  assert.equal(hasUnsavedInvoiceDesignChanges(saved,{blocks:[{id:"company",x:10},{id:"total",x:20}]}),true);
  assert.equal(hasUnsavedInvoiceDesignChanges(saved,{blocks:[]}),true);
});

test("a missing saved design and a missing draft are treated consistently",()=>{
  assert.equal(hasUnsavedInvoiceDesignChanges(null,undefined),false);
  assert.equal(hasUnsavedInvoiceDesignChanges(null,{blocks:[]}),true);
});

test("discarding a draft restores only a separate saved design copy and preserves other invoice settings",()=>{
  const draft={pageSize:"A5",invoiceTitle:"Tax Invoice",design:{blocks:[{id:"new"}]}};
  const savedDesign={blocks:[{id:"original",font:{size:12}}]};
  const restored=restoreSavedInvoiceDesign(draft,savedDesign);
  assert.deepEqual(restored,{
    pageSize:"A5",invoiceTitle:"Tax Invoice",design:savedDesign
  });
  assert.notEqual(restored.design,savedDesign);
  assert.notEqual(restored.design.blocks,savedDesign.blocks);
});

test("restoring a missing saved design explicitly clears the draft design",()=>{
  const draft={pageSize:"A4",design:{blocks:[{id:"new"}]}};
  assert.deepEqual(restoreSavedInvoiceDesign(draft,null),{pageSize:"A4",design:null});
  assert.equal(restoreSavedInvoiceDesign(null,{blocks:[]}),null);
});
