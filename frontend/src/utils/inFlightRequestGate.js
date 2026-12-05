export function createInFlightRequestGate(){
  const active=new Set();
  const normalize=key=>String(key??"").trim();

  return {
    begin(key){
      const normalized=normalize(key);
      if(!normalized||active.has(normalized))return false;
      active.add(normalized);
      return true;
    },
    complete(key){
      return active.delete(normalize(key));
    },
    has(key){
      return active.has(normalize(key));
    },
    snapshot(){
      return Array.from(active);
    }
  };
}
