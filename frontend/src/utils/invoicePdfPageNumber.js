function normalizeInvoicePdfPageNumber(requestedPage,pageCount){
  const total=Math.max(1,Math.floor(Number(pageCount)||1));
  const requested=Math.floor(Number(requestedPage)||1);
  return Math.min(total,Math.max(1,requested));
}

export {normalizeInvoicePdfPageNumber};
