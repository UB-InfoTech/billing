function parseStatementDate(value,endOfDay=false){
  const raw=String(value||"").trim();
  if(!raw)return null;

  const dateOnly=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let normalized=raw;
  if(dateOnly){
    // Parse the ISO date in UTC only to validate the calendar fields. This
    // avoids Date.UTC's special remapping of years 0000-0099 to 1900-1999.
    const calendarDate=new Date(raw+"T00:00:00.000Z");
    const year=Number(dateOnly[1]),month=Number(dateOnly[2]),day=Number(dateOnly[3]);
    if(
      Number.isNaN(calendarDate.getTime())
      ||calendarDate.getUTCFullYear()!==year
      ||calendarDate.getUTCMonth()+1!==month
      ||calendarDate.getUTCDate()!==day
    )return null;
    normalized=raw+"T"+(endOfDay?"23:59:59.999":"00:00:00.000")+"+05:30";
  }

  const parsed=new Date(normalized);
  return Number.isNaN(parsed.getTime())?null:parsed;
}

module.exports={parseStatementDate};
