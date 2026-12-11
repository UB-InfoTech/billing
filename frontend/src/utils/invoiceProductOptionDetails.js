const currencyFormatter=new Intl.NumberFormat("en-IN",{
  style:"currency",
  currency:"INR",
  minimumFractionDigits:2,
  maximumFractionDigits:2
});
const quantityFormatter=new Intl.NumberFormat("en-IN",{maximumFractionDigits:3});

const hasValue=value=>value!==null&&value!==undefined&&String(value).trim()!=="";

export function getInvoiceProductOptionDetails(product={}){
  const identifiers=[
    hasValue(product.productCode)?"Code "+String(product.productCode).trim():"",
    hasValue(product.designNo)?"Design "+String(product.designNo).trim():"",
    hasValue(product.stockUnit)?"Unit "+String(product.stockUnit).trim().toUpperCase():""
  ].filter(Boolean);

  const rate=hasValue(product.rate)?Number(product.rate):null;
  const commercial=[];
  if(rate!==null&&Number.isFinite(rate)&&rate>=0){
    commercial.push("Rate "+currencyFormatter.format(rate));
  }

  let inventoryStatus="";
  let inventoryStatusType="";
  if(product.trackInventory===true){
    const stock=hasValue(product.quantity)?Number(product.quantity):null;
    const minimum=hasValue(product.minStock)?Number(product.minStock):null;
    const unit=String(product.stockUnit||"PCS").trim().toUpperCase();
    if(stock!==null&&Number.isFinite(stock)&&stock>=0){
      commercial.push("Stock "+quantityFormatter.format(stock)+" "+unit);
      if(stock===0){
        inventoryStatus="Out of stock";
        inventoryStatusType="out";
      }else if(minimum!==null&&Number.isFinite(minimum)&&minimum>0&&stock<=minimum){
        inventoryStatus="Low stock";
        inventoryStatusType="low";
      }
    }else{
      commercial.push("Inventory tracked");
    }
  }

  return {
    identifiers:identifiers.join(" · "),
    commercial:commercial.join(" · "),
    inventoryStatus,
    inventoryStatusType
  };
}
