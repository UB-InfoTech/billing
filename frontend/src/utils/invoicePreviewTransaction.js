/**
 * Owns asynchronous operations tied to one invoice-preview generation.
 * Starting, reopening or remeasuring a preview invalidates every older
 * operation, so stale cleanup cannot change the state of a newer operation.
 */
export function createInvoicePreviewTransactionGate(){
  let generation=0;
  return {
    begin(){
      generation+=1;
      return generation;
    },
    invalidate(){
      generation+=1;
      return generation;
    },
    isCurrent(transactionId){
      return Number.isInteger(transactionId)&&transactionId===generation;
    }
  };
}
