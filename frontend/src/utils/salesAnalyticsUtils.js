const normalizeFilter=value=>String(value??"").trim().toLocaleLowerCase();

const includesFilter=(value,filter)=>!filter||normalizeFilter(value).includes(filter);

/**
 * Match an invoice against the visible sales-table filters.
 * Item names and design numbers may live on invoice line items rather than
 * the invoice header, so search both levels.
 */
export function matchesSalesAnalyticsFilters(order={},filters={}){
  const record=order&&typeof order==="object"?order:{};
  const status=normalizeFilter(filters.status);
  const orderName=normalizeFilter(filters.orderName);
  const orderNumber=normalizeFilter(filters.orderNumber);
  const address=normalizeFilter(filters.address);
  const state=normalizeFilter(filters.state);
  const city=normalizeFilter(filters.city);
  const searchableItems=[
    record.orderName,
    ...(Array.isArray(record.subOrders)
      ?record.subOrders.flatMap(item=>[item?.orderName,item?.designNumber])
      :[])
  ].filter(Boolean).join(" ");

  return (
    includesFilter(record.status,status) &&
    includesFilter(searchableItems,orderName) &&
    includesFilter(record.orderNumber,orderNumber) &&
    includesFilter(record.Address??record.address,address) &&
    includesFilter(record.State??record.state,state) &&
    includesFilter(record.City??record.city,city)
  );
}

/**
 * Toggle selection for the rows currently visible in a paginated table.
 * Selections from other pages are preserved so users can build a multi-page
 * selection without accidentally clearing items they already chose.
 */
export function toggleVisibleSalesSelection(selectedIds=[],visibleRows=[],getRowId=row=>row?._id){
  const selected=[...new Set((Array.isArray(selectedIds)?selectedIds:[])
    .filter(id=>id!==null&&id!==undefined&&id!=="")
    .map(String))];
  const visible=[...new Set((Array.isArray(visibleRows)?visibleRows:[])
    .map(row=>getRowId(row))
    .filter(id=>id!==null&&id!==undefined&&id!=="")
    .map(String))];
  if(!visible.length)return selected;
  const selectedSet=new Set(selected);
  const allVisibleSelected=visible.every(id=>selectedSet.has(id));
  if(allVisibleSelected){
    const visibleSet=new Set(visible);
    return selected.filter(id=>!visibleSet.has(id));
  }
  return [...selected,...visible.filter(id=>!selectedSet.has(id))];
}
