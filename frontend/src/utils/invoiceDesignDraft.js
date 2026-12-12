export function snapshotInvoiceDesign(design){
  return design==null?null:JSON.parse(JSON.stringify(design));
}

export function hasUnsavedInvoiceDesignChanges(savedDesign,draftDesign){
  return JSON.stringify(savedDesign??null)!==JSON.stringify(draftDesign??null);
}

export function restoreSavedInvoiceDesign(configuration,savedDesign){
  if(!configuration||typeof configuration!=="object")return configuration;
  return {...configuration,design:snapshotInvoiceDesign(savedDesign)};
}
