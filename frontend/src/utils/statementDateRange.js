function parseCalendarDate(value){
  const normalized=String(value??"").trim();
  if(!normalized)return null;
  const match=normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!match)return null;
  const year=Number(match[1]);
  const month=Number(match[2]);
  const day=Number(match[3]);
  const parsed=new Date(Date.UTC(year,month-1,day));
  if(
    parsed.getUTCFullYear()!==year
    ||parsed.getUTCMonth()!==month-1
    ||parsed.getUTCDate()!==day
  )return null;
  return year*10000+month*100+day;
}

/**
 * A blank boundary means "use the customer's account start" or "today".
 * Non-blank values must be real YYYY-MM-DD calendar dates, and the start
 * cannot be later than the end. Returns an empty string when valid.
 */
export function getStatementDateRangeError(from,to){
  const startRaw=String(from??"").trim();
  const endRaw=String(to??"").trim();
  const start=startRaw?parseCalendarDate(startRaw):null;
  const end=endRaw?parseCalendarDate(endRaw):null;

  if(startRaw&&!start)return "Enter a valid start date.";
  if(endRaw&&!end)return "Enter a valid end date.";
  if(start!==null&&end!==null&&start>end){
    return "From date must be on or before To date.";
  }
  return "";
}
