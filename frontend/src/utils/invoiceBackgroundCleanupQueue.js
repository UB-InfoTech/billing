export function createInvoiceBackgroundCleanupQueue(){
  const pending=new Map();
  const normalize=url=>String(url||"").trim();

  return {
    discard(url,cleanup){
      const key=normalize(url);
      if(!key||typeof cleanup!=="function")return Promise.resolve();
      const existing=pending.get(key);
      if(existing)return existing;

      let request;
      request=Promise.resolve()
        .then(cleanup)
        .finally(()=>{
          if(pending.get(key)===request)pending.delete(key);
        });
      pending.set(key,request);
      return request;
    },

    wait(urls){
      const keys=Array.from(new Set((Array.isArray(urls)?urls:[urls])
        .map(normalize).filter(Boolean)));
      const requests=keys.map(key=>pending.get(key)).filter(Boolean);
      return Promise.all(requests);
    }
  };
}
