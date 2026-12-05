const normalizeFilter=value=>String(value??"").trim().toLocaleLowerCase();

const includesFilter=(value,filter)=>!filter||normalizeFilter(value).includes(filter);

/**
 * Match an invoice against the visible sales-table filters.
 * Item names and design numbers may live on invoice line items rather than
 * the invoice header, so search both levels.
 */
export function matchesSalesAnalyticsFilters(order={},filters={}){
  const status=normalizeFilter(filters.status);
  const orderName=normalizeFilter(filters.orderName);
  const orderNumber=normalizeFilter(filters.orderNumber);
  const address=normalizeFilter(filters.address);
  const state=normalizeFilter(filters.state);
  const city=normalizeFilter(filters.city);
  const searchableItems=[
    order.orderName,
    ...(Array.isArray(order.subOrders)
      ?order.subOrders.flatMap(item=>[item?.orderName,item?.designNumber])
      :[])
  ].filter(Boolean).join(" ");

  return (
    includesFilter(order.status,status) &&
    includesFilter(searchableItems,orderName) &&
    includesFilter(order.orderNumber,orderNumber) &&
    includesFilter(order.Address??order.address,address) &&
    includesFilter(order.State??order.state,state) &&
    includesFilter(order.City??order.city,city)
  );
}
