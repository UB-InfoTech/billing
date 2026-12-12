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
