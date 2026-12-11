function getTrackedProductUnitError(item={},product={},existingItem=null){
  if(product?.trackInventory!==true)return "";
  const sameProductAndUnit=existingItem
    &&String(existingItem.productId||"")===String(item.productId||"")
    &&String(existingItem.qtyUnit||"PCS").toUpperCase()===String(item.qtyUnit||"PCS").toUpperCase();
  const financialFields=["quantity","cut","MTR","unitPrice","shortPcs"];
  const financialValuesUnchanged=sameProductAndUnit&&financialFields.every(key=>{
    const previous=Number(existingItem[key]??0);
    const current=Number(item[key]??0);
    return Number.isFinite(previous)&&Number.isFinite(current)&&previous===current;
  });
  if(financialValuesUnchanged)return "";
  const stockUnit=String(product.stockUnit||"PCS").trim().toUpperCase();
  const billingUnit=String(item.qtyUnit||"PCS").trim().toUpperCase();
  if(stockUnit===billingUnit)return "";
  const error=new Error(
    "Product “"+String(product.productName||item.orderName||"selected product")
    +"” is tracked in "+stockUnit+". Change the billing unit to "+stockUnit+" or turn off inventory tracking for this product."
  );
  error.status=400;
  return error;
}

module.exports={getTrackedProductUnitError};
