import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  buildInvoiceDesignDraft,
  getInvoiceBackgroundResourcesToDiscard,
  getInvoiceDesignBackgroundResourceUrls,
  getInvoiceBuilderCloseAction,
  hasUnsavedInvoiceDesignChanges,
  restoreSavedInvoiceDesign,
  snapshotInvoiceDesign
} from "./invoiceDesignDraft.js";

test("opening the invoice designer moves focus into it and closing returns focus to its launcher",()=>{
  const settings=readFileSync(new URL("../pages/Settings.jsx",import.meta.url),"utf8");
  const builder=readFileSync(new URL("../components/InvoicePrintBuilder.jsx",import.meta.url),"utf8");
  assert.ok(settings.includes("const invoiceBuilderLaunchButtonRef=React.useRef(null);"));
  assert.ok(settings.includes("ref={invoiceBuilderLaunchButtonRef}"));
  assert.ok(settings.includes("disabled={invoiceLoading||invoiceSaving||!invoiceConfig}"));
  assert.ok(builder.includes("backButtonRef?.current?.focus();"));
  assert.ok(settings.includes("invoiceBuilderWasOpenRef.current=true;"));
  assert.ok(settings.includes("invoiceBuilderWasOpenRef.current=false;"));
  assert.ok(settings.includes("invoiceBuilderLaunchButtonRef.current?.focus();"));
});

test("invoice discard confirmation is announced as a labelled modal dialog",()=>{
  const settings=readFileSync(new URL("../pages/Settings.jsx",import.meta.url),"utf8");
  assert.ok(settings.includes('role="alertdialog" aria-modal="true"'));
  assert.ok(settings.includes('aria-labelledby="invoice-builder-discard-title"'));
  assert.ok(settings.includes('aria-describedby="invoice-builder-discard-description"'));
  assert.ok(settings.includes("Leave the invoice designer?"));
  assert.ok(settings.includes("Your invoice layout has changes that haven’t been saved."));
});

test("discard confirmation moves focus inside and traps forward and reverse keyboard navigation",()=>{
  const settings=readFileSync(new URL("../pages/Settings.jsx",import.meta.url),"utf8");
  const effectStart=settings.indexOf("if(invoiceDiscardPending){");
  const effectEnd=settings.indexOf("if(invoiceDiscardWasPendingRef.current&&invoiceBuilderOpen){",effectStart);
  const effect=settings.slice(effectStart,effectEnd);
  assert.ok(effect.includes('querySelector("[data-invoice-discard-initial-focus]")?.focus();'));
  assert.ok(effect.includes('if(event.key==="Escape"){'));
  assert.ok(effect.includes("event.preventDefault();"));
  assert.ok(effect.includes("setInvoiceDiscardPending(false);"));
  assert.ok(effect.includes("event.key!==\"Tab\""));
  assert.ok(effect.includes("event.shiftKey&&document.activeElement===first"));
  assert.ok(effect.includes("!event.shiftKey&&document.activeElement===last"));
  assert.ok(effect.includes("last.focus();"));
  assert.ok(effect.includes("first.focus();"));
});

test("keeping editing restores focus to Back, while discarding does not focus a closed designer",()=>{
  const settings=readFileSync(new URL("../pages/Settings.jsx",import.meta.url),"utf8");
  assert.ok(settings.includes('if(invoiceDiscardWasPendingRef.current&&invoiceBuilderOpen){\n      invoiceBuilderBackButtonRef.current?.focus();'));
  const keepEditing=settings.slice(
    settings.indexOf('data-invoice-discard-initial-focus="true"'),
    settings.indexOf('data-invoice-discard-initial-focus="true"')+260
  );
  assert.ok(keepEditing.includes("setInvoiceDiscardPending(false)"));
  assert.ok(!keepEditing.includes("setInvoiceBuilderOpen(false)"));
  const discardStart=settings.indexOf("const discardInvoiceBuilderChanges=()=>{");
  const discardEnd=settings.indexOf("\n  };",discardStart);
  const discardHandler=settings.slice(discardStart,discardEnd);
  assert.ok(discardHandler.includes("setInvoiceConfig(current=>restoreSavedInvoiceDesign"));
  assert.ok(discardHandler.includes("setInvoiceDiscardPending(false);"));
  assert.ok(discardHandler.includes("setInvoiceBuilderOpen(false);"));

  const closeEffectAnchor=settings.indexOf("if(invoiceBuilderOpen){");
  const closeEffectStart=settings.lastIndexOf("useEffect(()=>{",closeEffectAnchor);
  const closeEffectEnd=settings.indexOf("},[invoiceBuilderOpen]);",closeEffectAnchor);
  const closeEffect=settings.slice(closeEffectStart,closeEffectEnd);
  assert.ok(closeEffectAnchor>=0&&closeEffectStart>=0&&closeEffectEnd>closeEffectStart);
  assert.ok(closeEffect.includes("if(invoiceBuilderWasOpenRef.current){"));
  assert.ok(closeEffect.includes("invoiceBuilderWasOpenRef.current=false;"));
  assert.ok(closeEffect.includes("invoiceBuilderLaunchButtonRef.current?.focus();"),
    "Discard must return focus to the button that opened the designer, not to a removed control");
});

test("a first-time invoice design becomes a recoverable parent draft before the save request",()=>{
  const settings=readFileSync(new URL("../pages/Settings.jsx",import.meta.url),"utf8");
  const handlerStart=settings.indexOf("onSave={async design=>{");
  const handlerEnd=settings.indexOf("onClose={closeInvoiceBuilder}",handlerStart);
  const handler=settings.slice(handlerStart,handlerEnd);
  const storeDraft=handler.indexOf("setInvoiceConfig(nextConfig);");
  const startRequest=handler.indexOf('axios.put(apiBase+"/api/invoice-config",nextConfig,auth())');
  assert.ok(handlerStart>=0&&handlerEnd>handlerStart);
  assert.ok(storeDraft>=0&&startRequest>storeDraft,
    "the complete draft must be retained before awaiting the server");
  const catchStart=handler.indexOf("}catch(saveError){");
  const catchEnd=handler.indexOf("}finally",catchStart);
  const failureHandler=handler.slice(catchStart,catchEnd);
  assert.ok(failureHandler.includes('setInvoiceError(saveError.response?.data?.message||"Unable to save the invoice design.");'));
  assert.ok(!failureHandler.includes("setInvoiceBuilderOpen(false);"),
    "a failed save must leave the designer open for recovery");
  assert.ok(handler.includes("setInvoiceBuilderOpen(false);"),
    "a successful save should still close the designer");
});

test("a generated first-time design is retained as an enabled independent draft",()=>{
  const source={pageSize:"A4",design:null,invoiceTitle:"Tax Invoice"};
  const design={templates:[{id:"starter",blocks:[{id:"business",x:10}]}]};
  const draft=buildInvoiceDesignDraft(source,design);
  assert.equal(draft.pageSize,"A4");
  assert.equal(draft.invoiceTitle,"Tax Invoice");
  assert.equal(draft.design.enabled,true);
  assert.notEqual(draft.design,design);
  assert.notEqual(draft.design.templates,design.templates);
  assert.equal(source.design,null);
});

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


test("invoice design resource collection includes unique owned source files and PDF page images",()=>{
  const design={templates:[
    {background:{
      url:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb.pdf",
      pageNumber:2,
      printImageUrl:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p2-print.webp"
    }},
    {background:{
      url:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb.pdf",
      printImageUrl:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p3-print.png"
    }},
    {background:{url:"https://example.com/reference.pdf",printImageUrl:""}},
    {background:{url:"",printImageUrl:"/uploads/invoice-designs/short-p1-print.png"}}
  ]};
  assert.deepEqual(getInvoiceDesignBackgroundResourceUrls(design),[
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb.pdf",
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p2-print.webp",
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p3-print.png"
  ]);
});

test("only background files no longer referenced by any remaining template are marked for discard",()=>{
  const source={templates:[
    {background:{
      url:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb.pdf",
      pageNumber:1,
      printImageUrl:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p1-print.png"
    }},
    {background:{
      url:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-cccccccccccccccccccccccc.png",
      printImageUrl:""
    }}
  ]};
  const retained={templates:[
    {background:{
      url:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb.pdf",
      pageNumber:2,
      printImageUrl:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p2-print.webp"
    }}
  ]};
  assert.deepEqual(getInvoiceBackgroundResourcesToDiscard(source,retained),[
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p1-print.png",
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-cccccccccccccccccccccccc.png",
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p1-print.webp"
  ]);
  assert.deepEqual(getInvoiceBackgroundResourcesToDiscard(retained,source),[
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p2-print.webp",
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p2-print.png"
  ]);
});


test("PDF page cleanup includes unselected PNG and WebP variants without discarding a retained format",()=>{
  const pdf="/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb.pdf";
  const pagePng="/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p2-print.png";
  const pageWebp="/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p2-print.webp";
  const source={templates:[{background:{url:pdf,type:"pdf",pageNumber:2,printImageUrl:pageWebp}}]};
  const retainedPng={templates:[{background:{url:pdf,type:"pdf",pageNumber:2,printImageUrl:pagePng}}]};
  assert.deepEqual(getInvoiceBackgroundResourcesToDiscard(source,retainedPng),[pageWebp],
    "regenerating the same PDF page as lossless PNG must clean its old WebP sibling");
  assert.deepEqual(getInvoiceBackgroundResourcesToDiscard(retainedPng,source),[pagePng],
    "switching back to WebP must clean the unused PNG sibling only after the new design is retained");

  const nextPage={templates:[{background:{url:pdf,type:"pdf",pageNumber:3,printImageUrl:"/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p3-print.png"}}]};
  assert.deepEqual(getInvoiceBackgroundResourcesToDiscard(source,nextPage),[
    pageWebp,
    "/uploads/invoice-designs/aaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbbbbbbbbbb-p2-print.png"
  ]);
});
