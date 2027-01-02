const STORAGE_PREFIX="billing:customer-wallet-request:";

export function getCustomerWalletStorage(windowObject){
  try{
    return windowObject?.localStorage||null;
  }catch{
    return null;
  }
}

export function matchesPendingCustomerWalletRequest(request,action,amount){
  const normalized=normalizeRequest(request);
  const numericAmount=Number(amount);
  if(!normalized||!Number.isFinite(numericAmount))return false;
  const roundedAmount=Math.round((numericAmount+Number.EPSILON)*100)/100;
  return normalized.action===String(action||"").toLowerCase()
    &&Math.abs(normalized.amount-roundedAmount)<0.000001;
}

function storageKey(invoiceId){
  const id=String(invoiceId||"").trim();
  return id?STORAGE_PREFIX+id:"";
}

function normalizeRequest(value){
  if(!value||typeof value!=="object")return null;
  const action=String(value.action||"").toLowerCase();
  const amount=Number(value.amount);
  const requestId=String(value.requestId||"").trim();
  if(!["apply","reverse"].includes(action))return null;
  if(!Number.isFinite(amount)||amount<=0)return null;
  if(!/^[A-Za-z0-9._:-]{8,100}$/.test(requestId))return null;
  return {action,amount:Math.round((amount+Number.EPSILON)*100)/100,requestId};
}

export function readPendingCustomerWalletRequest(storage,invoiceId){
  const key=storageKey(invoiceId);
  if(!key||!storage||typeof storage.getItem!=="function")return null;
  try{
    return normalizeRequest(JSON.parse(storage.getItem(key)||"null"));
  }catch{
    return null;
  }
}

export function savePendingCustomerWalletRequest(storage,invoiceId,request){
  const key=storageKey(invoiceId);
  const normalized=normalizeRequest(request);
  if(!key||!normalized||!storage||typeof storage.setItem!=="function")return false;
  try{
    storage.setItem(key,JSON.stringify(normalized));
    return true;
  }catch{
    return false;
  }
}

export function clearPendingCustomerWalletRequest(storage,invoiceId,requestId){
  const key=storageKey(invoiceId);
  if(!key||!storage||typeof storage.getItem!=="function"||typeof storage.removeItem!=="function")return false;
  try{
    const existing=normalizeRequest(JSON.parse(storage.getItem(key)||"null"));
    if(!existing||existing.requestId!==String(requestId||""))return false;
    storage.removeItem(key);
    return true;
  }catch{
    return false;
  }
}
