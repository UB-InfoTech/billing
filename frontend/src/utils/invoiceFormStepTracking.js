const INVOICE_FORM_STEPS=new Set(["details","items","review"]);

export function getActiveInvoiceFormStep(entries){
  if(!Array.isArray(entries))return null;

  const visible=entries
    .filter(entry=>{
      const id=entry?.target?.id||"";
      const step=id.startsWith("invoice-step-")?id.slice("invoice-step-".length):"";
      return entry?.isIntersecting===true&&INVOICE_FORM_STEPS.has(step);
    })
    .sort((a,b)=>{
      const heightA=Number(a.intersectionRect?.height)||0;
      const heightB=Number(b.intersectionRect?.height)||0;
      return heightB-heightA;
    });

  const activeId=visible[0]?.target?.id||"";
  return activeId.startsWith("invoice-step-")
    ?activeId.slice("invoice-step-".length)
    :null;
}
