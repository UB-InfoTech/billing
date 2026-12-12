export function getFollowUpDueState(item={},now=new Date()){
 if(item?.status==="completed")return "completed";
 if(!item?.dueAt)return "no-date";
 const due=new Date(item.dueAt);
 const current=now instanceof Date?new Date(now):new Date(now);
 if(Number.isNaN(due.getTime())||Number.isNaN(current.getTime()))return "upcoming";
 const tomorrow=new Date(current);
 tomorrow.setHours(0,0,0,0);
 tomorrow.setDate(tomorrow.getDate()+1);
 if(due<current)return "overdue";
 if(due<tomorrow)return "today";
 return "upcoming";
}
