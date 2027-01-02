const toCents=value=>{
    if(value===null||value===undefined||String(value).trim()==="")return 0;
    const number=Number(value);
    return Number.isFinite(number)?Math.max(0,Math.round((number+Number.EPSILON)*100)):0;
};

export function getInvoicePaymentPreview({dueAmount,enteredAmount}={}){
    const dueCents=toCents(dueAmount);
    const enteredCents=toCents(enteredAmount);
    const hasAmount=enteredCents>0;
    const isOverpayment=hasAmount&&enteredCents>dueCents;
    const remainingCents=isOverpayment
        ?dueCents
        :Math.max(0,dueCents-enteredCents);
    const status=!hasAmount
        ?"empty"
        :isOverpayment
            ?"overpayment"
            :remainingCents===0
                ?"settled"
                :"partial";

    return {
        dueAmount:dueCents/100,
        enteredAmount:enteredCents/100,
        remainingDue:remainingCents/100,
        overpaymentAmount:Math.max(0,enteredCents-dueCents)/100,
        isOverpayment,
        willSettle:status==="settled",
        status
    };
}
