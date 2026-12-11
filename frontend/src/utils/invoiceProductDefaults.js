export function applyInvoiceProductDefaults(item={},product={}){
  const source=product&&typeof product==="object"?product:{};
  const stockUnit=String(source.stockUnit||"PCS").trim().toUpperCase();
  const safeStockUnit=["PCS","MTR"].includes(stockUnit)?stockUnit:"PCS";

  return {
    ...(item||{}),
    productId:source._id||null,
    orderName:source.productName||"",
    designNumber:source.designNo||"",
    unitPrice:source.rate??"",
    qtyUnit:safeStockUnit
  };
}
