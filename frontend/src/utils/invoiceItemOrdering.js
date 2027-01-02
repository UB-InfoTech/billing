export function moveInvoiceItemRow(items,fromIndex,toIndex){
  if(!Array.isArray(items))return items;
  if(!Number.isInteger(fromIndex)||!Number.isInteger(toIndex))return items;
  if(fromIndex===toIndex||fromIndex<0||toIndex<0||fromIndex>=items.length||toIndex>=items.length)return items;

  const reordered=items.slice();
  const [moved]=reordered.splice(fromIndex,1);
  reordered.splice(toIndex,0,moved);
  return reordered;
}
