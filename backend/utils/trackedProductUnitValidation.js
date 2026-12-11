function getTrackedProductUnitError(item={},product={}){
  if(product?.trackInventory!==true)return "";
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
