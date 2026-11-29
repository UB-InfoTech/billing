function normalizeLayerSearchText(value){
  return String(value||"").replace(/_/g," ").trim().toLowerCase();
}

function filterInvoiceLayerRows(rows,query=""){
  if(!Array.isArray(rows))return [];
  const search=normalizeLayerSearchText(query);
  if(!search)return rows;
  return rows.reduce((matches,row)=>{
    if(!row||!row.type)return matches;
    if(row.type==="group"){
      const groupMatches=normalizeLayerSearchText(row.name).includes(search);
      const blocks=groupMatches?row.blocks:(Array.isArray(row.blocks)?row.blocks.filter(block=>{
        const text=[block.label,block.text,block.type,block.fieldKey,block.groupName]
          .map(normalizeLayerSearchText).join(" ");
        return text.includes(search);
      }):[]);
      if(blocks.length)matches.push({...row,blocks});
      return matches;
    }
    const block=row.block||{};
    const text=[block.label,block.text,block.type,block.fieldKey]
      .map(normalizeLayerSearchText).join(" ");
    if(text.includes(search))matches.push(row);
    return matches;
  },[]);
}

function isInvoiceLayerLocked(block){
  return Boolean(block&&block.locked===true);
}

function areInvoiceLayersMovable(blocks){
  return Array.isArray(blocks)&&blocks.length>0&&!blocks.some(isInvoiceLayerLocked);
}

export {filterInvoiceLayerRows,isInvoiceLayerLocked,areInvoiceLayersMovable};
