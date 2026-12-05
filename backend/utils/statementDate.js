function parseStatementDate(value,endOfDay=false){
  const raw=String(value||"").trim();
  if(!raw)return null;

  const dateOnly=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const isoDate=raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
  if(!isoDate)return null;

  // Validate the calendar portion separately so impossible dates cannot be
  // silently normalized and years 0000-0099 are not remapped by Date.UTC.
  const year=Number(isoDate[1]),month=Number(isoDate[2]),day=Number(isoDate[3]);
  const calendarDate=new Date(raw.slice(0,10)+"T00:00:00.000Z");
  if(
    Number.isNaN(calendarDate.getTime())
    ||calendarDate.getUTCFullYear()!==year
    ||calendarDate.getUTCMonth()+1!==month
    ||calendarDate.getUTCDate()!==day
  )return null;

  let normalized=raw;
  if(dateOnly){
    normalized=raw+"T"+(endOfDay?"23:59:59.999":"00:00:00.000")+"+05:30";
  }else if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(raw)){
    // API timestamp values must carry an explicit timezone. Local or
    // implementation-dependent date strings are deliberately rejected.
    return null;
  }

  const parsed=new Date(normalized);
  return Number.isNaN(parsed.getTime())?null:parsed;
}

module.exports={parseStatementDate};
