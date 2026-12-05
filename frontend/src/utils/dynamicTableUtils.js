export function getVisibleSelectionState(rows=[],selectedIds=[],getRowKey=(row,index)=>row?._id??index){
  const visibleRows=Array.isArray(rows)?rows:[];
  const selected=new Set((Array.isArray(selectedIds)?selectedIds:[]).map(value=>String(value)));
  const selectedCount=visibleRows.reduce((count,row,index)=>
    count+(selected.has(String(getRowKey(row,index)))?1:0),0);
  const allSelected=visibleRows.length>0&&selectedCount===visibleRows.length;
  return {selectedCount,allSelected,partiallySelected:selectedCount>0&&!allSelected};
}

export function getDynamicTableSortLabel(columnLabel,columnKey,sortKey,sortDirection){
  const label=String(columnLabel||"Column").trim()||"Column";
  if(String(sortKey)===String(columnKey)){
    const currentDirection=sortDirection==="desc"?"descending":"ascending";
    const nextDirection=sortDirection==="desc"?"ascending":"descending";
    return "Sort by "+label+". Currently sorted "+currentDirection+
      ". Activate to sort "+nextDirection+".";
  }
  return "Sort by "+label+". Activate to sort ascending.";
}
