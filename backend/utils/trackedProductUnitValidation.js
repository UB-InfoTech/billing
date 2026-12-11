function getTrackedProductUnitError(item={},product={},existingItem=null){
  if(product?.trackInventory!==true)return "";
  const sameSavedProduct=existingItem
    &&String(existingItem.productId||"")===String(item.productId||"")
    &&String(existingItem.qtyUnit||"PCS").toUpperCase()===String(item.qtyUnit||"PCS").toUpperCase();
  if(sameSavedProduct)return "";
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
