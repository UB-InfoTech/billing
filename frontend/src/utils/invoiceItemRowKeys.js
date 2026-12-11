let nextInvoiceItemRowKey=0;

export function createInvoiceItemRowKey(){
  nextInvoiceItemRowKey+=1;
  return "draft-item-"+nextInvoiceItemRowKey;
}

export function ensureInvoiceItemRowKeys(items=[]){
  return (Array.isArray(items)?items:[]).map(item=>{
    if(item?._clientRowKey)return item;
    const key=item?._id?("saved-item-"+String(item._id)):createInvoiceItemRowKey();
    return {...(item||{}),_clientRowKey:key};
  });
}

export function stripInvoiceItemRowKey(item={}){
  const {_clientRowKey,...persisted}=item||{};
  return persisted;
}
