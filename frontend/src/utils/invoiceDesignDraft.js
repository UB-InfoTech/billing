const INVOICE_DESIGN_BACKGROUND_SOURCE_URL=/^\/uploads\/invoice-designs\/[a-f0-9]{24}-[a-f0-9]{24}\.(?:pdf|jpe?g|png|webp)$/i;
const INVOICE_DESIGN_BACKGROUND_PAGE_URL=/^\/uploads\/invoice-designs\/[a-f0-9]{24}-[a-f0-9]{24}-p[1-9][0-9]{0,3}-print\.(?:png|webp)$/i;

export function getInvoiceDesignBackgroundResourceUrls(design){
  const templates=Array.isArray(design?.templates)?design.templates:[];
  const resources=templates.flatMap(template=>[
    template?.background?.url,
    template?.background?.printImageUrl
  ]).map(value=>String(value||"").trim()).filter(Boolean);
  return Array.from(new Set(resources.filter(url=>
    INVOICE_DESIGN_BACKGROUND_SOURCE_URL.test(url)||
    INVOICE_DESIGN_BACKGROUND_PAGE_URL.test(url)
  )));
}

export function getInvoiceBackgroundResourcesToDiscard(sourceDesign,retainedDesign){
  const retained=new Set(getInvoiceDesignBackgroundResourceUrls(retainedDesign));
  return getInvoiceDesignBackgroundResourceUrls(sourceDesign).filter(url=>!retained.has(url));
}

export function snapshotInvoiceDesign(design){
  return design==null?null:JSON.parse(JSON.stringify(design));
}

export function buildInvoiceDesignDraft(configuration,design){
  const draft=snapshotInvoiceDesign(design);
  const enabledDesign=draft&&typeof draft==="object"
    ?{...draft,enabled:true}
    :{enabled:true};
  return {...(configuration&&typeof configuration==="object"?configuration:{}),design:enabledDesign};
}

export function getInvoiceBuilderCloseAction(savedDesign,draftDesign,isSaving=false){
  if(isSaving)return "wait";
  return hasUnsavedInvoiceDesignChanges(savedDesign,draftDesign)?"confirm":"close";
}

export function hasUnsavedInvoiceDesignChanges(savedDesign,draftDesign){
  return JSON.stringify(savedDesign??null)!==JSON.stringify(draftDesign??null);
}

export function restoreSavedInvoiceDesign(configuration,savedDesign){
  if(!configuration||typeof configuration!=="object")return configuration;
  return {...configuration,design:snapshotInvoiceDesign(savedDesign)};
}
