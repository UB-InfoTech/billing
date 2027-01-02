const formatLocalDate=value=>{
  const year=String(value.getFullYear()).padStart(4,"0");
  const month=String(value.getMonth()+1).padStart(2,"0");
  const day=String(value.getDate()).padStart(2,"0");
  return year+"-"+month+"-"+day;
};

export function getInvoiceFollowUpEarliestDate(now=new Date()){
  if(!(now instanceof Date)||!Number.isFinite(now.getTime()))return "";
  const earliest=new Date(now.getFullYear(),now.getMonth(),now.getDate(),10,0,0,0);
  if(earliest.getTime()<=now.getTime())earliest.setDate(earliest.getDate()+1);
  return formatLocalDate(earliest);
}

export function getInvoiceFollowUpDueDate(dateValue,now=new Date()){
  if(typeof dateValue!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(dateValue))return null;
  if(!(now instanceof Date)||!Number.isFinite(now.getTime()))return null;
  const [year,month,day]=dateValue.split("-").map(Number);
  const dueDate=new Date(year,month-1,day,10,0,0,0);
  if(dueDate.getFullYear()!==year||dueDate.getMonth()!==month-1||dueDate.getDate()!==day)return null;
  return dueDate.getTime()>now.getTime()?dueDate:null;
}
