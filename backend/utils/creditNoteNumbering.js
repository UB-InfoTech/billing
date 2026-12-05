function getCreditNoteCounterKey(userId,year){
  const ownerId=String(userId??"").trim();
  const yearValue=String(year??"").trim();
  if(!ownerId)throw new Error("Business owner is required for Credit Note numbering.");
  if(!/^\d{4}$/.test(yearValue))throw new Error("A four-digit Credit Note numbering year is required.");
  return "CN-"+ownerId+"-"+yearValue;
}

function parseGeneratedCreditNoteNumber(value){
  const number=String(value??"").trim().toUpperCase();
  const match=number.match(/^CN-(\d{4})-(\d+)$/);
  if(!match)return null;
  const sequence=Number(match[2]);
  if(!Number.isSafeInteger(sequence)||sequence<1)return null;
  return {year:Number(match[1]),sequence};
}

function formatGeneratedCreditNoteNumber(year,sequence){
  const yearValue=String(year??"").trim();
  const sequenceValue=Number(sequence);
  if(!/^\d{4}$/.test(yearValue))throw new Error("A four-digit Credit Note numbering year is required.");
  if(!Number.isSafeInteger(sequenceValue)||sequenceValue<1)throw new Error("Credit Note sequence must be a positive whole number.");
  return "CN-"+yearValue+"-"+String(sequenceValue).padStart(5,"0");
}

module.exports={
  getCreditNoteCounterKey,
  parseGeneratedCreditNoteNumber,
  formatGeneratedCreditNoteNumber
};
