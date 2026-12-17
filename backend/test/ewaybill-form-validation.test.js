const test=require("node:test");
const assert=require("node:assert/strict");
const {
  EWAYBILL_BASE_FIELDS,
  mergeConfiguredEwaybillFields,
  normalizeEwaybillValues
}=require("../utils/ewaybillFormValidation");

test("server keeps statutory E-Way Bill field types and choices fixed",()=>{
  const fields=mergeConfiguredEwaybillFields([
    {key:"supplyType",label:"Supply direction",fieldType:"text",required:false,options:["INVALID"]},
    {key:"transactionType",label:"Transaction option",fieldType:"text",options:["999"]},
    {key:"extraNote",label:"Extra note",custom:true,fieldType:"text",visible:true}
  ]);

  const supplyType=fields.find(field=>field.key==="supplyType");
  const transactionType=fields.find(field=>field.key==="transactionType");
  assert.equal(supplyType.label,"Supply direction");
  assert.equal(supplyType.fieldType,"select");
  assert.equal(supplyType.required,true);
  assert.deepEqual(supplyType.options,EWAYBILL_BASE_FIELDS[0].options);
  assert.equal(transactionType.fieldType,"select");
  assert.deepEqual(transactionType.options,EWAYBILL_BASE_FIELDS.find(field=>field.key==="transactionType").options);
  assert.ok(fields.some(field=>field.key==="extraNote"&&field.custom));
});

test("server accepts valid E-Way Bill statutory values and normalizes distance",()=>{
  const result=normalizeEwaybillValues({
    supplyType:"O",
    subSupplyType:1,
    transactionType:"1",
    transMode:3,
    transDocNo:"awb-12345",
    vehicleType:"R",
    transDistance:"125"
  });
  assert.equal(result.supplyType,"O");
  assert.equal(result.subSupplyType,"1");
  assert.equal(result.transactionType,"1");
  assert.equal(result.transMode,"3");
  assert.equal(result.transDocNo,"AWB-12345");
  assert.equal(result.vehicleType,"R");
  assert.equal(result.transDistance,125);
});

test("server rejects unsupported statutory values even if a saved builder option was tampered",()=>{
  for(const [key,value] of [
    ["supplyType","X"],
    ["subSupplyType","9"],
    ["transactionType","7"],
    ["transMode","9"],
    ["vehicleType","A"]
  ]){
    assert.throws(
      ()=>normalizeEwaybillValues({
        supplyType:"O",subSupplyType:"1",transactionType:"1",
        transMode:"5",vehicleType:"R",vehicleNo:"",transDocNo:"",transDistance:0,[key]:value
      }),
      /valid/i,
      `expected ${key} to be rejected`
    );
  }
});

test("server rejects negative and non-numeric transport distances",()=>{
  const base={supplyType:"O",subSupplyType:"1",transactionType:"1",transMode:"5",vehicleType:"R"};
  assert.throws(()=>normalizeEwaybillValues({...base,transDistance:-1}),/between 0 and 4,000/i);
  assert.throws(()=>normalizeEwaybillValues({...base,transDistance:"many"}),/between 0 and 4,000/i);
  assert.throws(()=>normalizeEwaybillValues({...base,transDistance:4001}),/between 0 and 4,000/i);
});


test("server supports the current In-transit and Metro Rail transport modes",()=>{
  const modeField=mergeConfiguredEwaybillFields([
    {key:"transMode",options:[{value:"1",label:"Road"}]}
  ]).find(field=>field.key==="transMode");
  assert.deepEqual(modeField.options.map(option=>option.value),["1","2","3","4","5","6"]);

  for(const transMode of ["5","6"]){
    const result=normalizeEwaybillValues({
      supplyType:"O",subSupplyType:"1",transactionType:"1",
      transMode,vehicleType:"R",transDistance:0,
      transDocNo:transMode==="6"?"METRO-12345":""
    });
    assert.equal(result.transMode,transMode);
  }
});

test("road transport requires a valid vehicle number",()=>{
  const base={supplyType:"O",subSupplyType:"1",transactionType:"1",transMode:"1",vehicleType:"R",transDistance:0};
  assert.throws(()=>normalizeEwaybillValues(base),/vehicle number.*7 to 15/i);
  assert.throws(()=>normalizeEwaybillValues({...base,vehicleNo:"GJ123"}),/vehicle number.*7 to 15/i);
  assert.equal(normalizeEwaybillValues({...base,vehicleNo:"gj05ab1234"}).vehicleNo,"GJ05AB1234");
});

test("rail, air, ship and metro rail require a transport document number",()=>{
  for(const transMode of ["2","3","4","6"]){
    const base={supplyType:"O",subSupplyType:"1",transactionType:"1",transMode,vehicleType:"R",transDistance:0};
    assert.throws(()=>normalizeEwaybillValues(base),/transport document number is required/i);
    assert.throws(()=>normalizeEwaybillValues({...base,transDocNo:"X".repeat(16)}),/cannot exceed 15/i);
    assert.equal(normalizeEwaybillValues({...base,transDocNo:"DOC-12345"}).transDocNo,"DOC-12345");
  }
});


test("Bill To - Ship To requires and normalizes the actual destination",()=>{
  const base={supplyType:"O",subSupplyType:"1",transactionType:"2",transMode:"5",vehicleType:"R",transDistance:125};
  assert.throws(()=>normalizeEwaybillValues(base),/Ship-to address is required/i);
  const result=normalizeEwaybillValues({
    ...base,
    shipToAddress:"  Plot 21, Industrial Estate  ",
    shipToAddressLine2:" Near Ring Road ",
    shipToCity:" Ahmedabad ",
    shipToPinCode:"380015",
    shipToStateCode:" 24 "
  });
  assert.equal(result.shipToAddress,"Plot 21, Industrial Estate");
  assert.equal(result.shipToAddressLine2,"Near Ring Road");
  assert.equal(result.shipToCity,"Ahmedabad");
  assert.equal(result.shipToPinCode,"380015");
  assert.equal(result.shipToStateCode,"24");
});

test("Bill From - Dispatch From requires and normalizes the physical dispatch location",()=>{
  const base={supplyType:"O",subSupplyType:"1",transactionType:"3",transMode:"5",vehicleType:"R",transDistance:80};
  assert.throws(()=>normalizeEwaybillValues(base),/Dispatch-from address is required/i);
  const result=normalizeEwaybillValues({
    ...base,
    dispatchFromAddress:"  Warehouse 4, GIDC ",
    dispatchFromAddressLine2:" Phase 2 ",
    dispatchFromCity:" Vapi ",
    dispatchFromPinCode:"396195",
    dispatchFromStateCode:" 24 "
  });
  assert.equal(result.dispatchFromAddress,"Warehouse 4, GIDC");
  assert.equal(result.dispatchFromAddressLine2,"Phase 2");
  assert.equal(result.dispatchFromCity,"Vapi");
  assert.equal(result.dispatchFromPinCode,"396195");
  assert.equal(result.dispatchFromStateCode,"24");
});

test("Combination transaction requires both Ship-to and Dispatch-from locations",()=>{
  const base={supplyType:"O",subSupplyType:"1",transactionType:"4",transMode:"5",vehicleType:"R",transDistance:125};
  assert.throws(()=>normalizeEwaybillValues(base),/Dispatch-from address is required/i);
  const dispatch={dispatchFromAddress:"Warehouse",dispatchFromCity:"Surat",dispatchFromPinCode:"395010",dispatchFromStateCode:"24"};
  assert.throws(()=>normalizeEwaybillValues({...base,...dispatch}),/Ship-to address is required/i);
  const result=normalizeEwaybillValues({
    ...base,...dispatch,
    shipToAddress:"Customer warehouse",shipToCity:"Jaipur",shipToPinCode:"302001",shipToStateCode:"8"
  });
  assert.equal(result.transactionType,"4");
  assert.equal(result.dispatchFromStateCode,"24");
  assert.equal(result.shipToStateCode,"8");
});

test("Regular transaction does not require additional Ship-to or Dispatch-from details",()=>{
  const result=normalizeEwaybillValues({
    supplyType:"O",subSupplyType:"1",transactionType:"1",transMode:"5",
    vehicleType:"R",transDistance:0
  });
  assert.equal(result.transactionType,"1");
});


test("saved form settings cannot hide statutory E-Way Bill party requirements",()=>{
  const fields=mergeConfiguredEwaybillFields([
    {key:"transactionType",visible:false,locked:false,conditions:[],options:[{value:"9",label:"Invalid"}]},
    {key:"transMode",visible:false,locked:false,conditions:[],options:[{value:"9",label:"Invalid"}]},
    {key:"shipToAddress",visible:false,locked:false,conditions:[],showMatchMode:"all"},
    {key:"shipToCity",visible:false,locked:false,conditions:[],showMatchMode:"all"},
    {key:"shipToPinCode",visible:false,locked:false,conditions:[],showMatchMode:"all"},
    {key:"shipToStateCode",visible:false,locked:false,conditions:[],showMatchMode:"all"},
    {key:"transporterName",visible:false,custom:false}
  ]);
  const shipTo=fields.find(field=>field.key==="shipToAddress");
  const transaction=fields.find(field=>field.key==="transactionType");
  const mode=fields.find(field=>field.key==="transMode");
  const optionalTransporter=fields.find(field=>field.key==="transporterName");

  assert.equal(shipTo.visible,true);
  assert.equal(shipTo.locked,true);
  assert.equal(shipTo.showMatchMode,"any");
  assert.ok(shipTo.conditions.some(rule=>rule.action==="require"&&rule.value==="2"));
  assert.equal(transaction.visible,true);
  assert.deepEqual(transaction.options,EWAYBILL_BASE_FIELDS.find(field=>field.key==="transactionType").options);
  assert.equal(mode.visible,true);
  assert.deepEqual(mode.options,["1","2","3","4","5","6"].map((value,index)=>({
    value,label:["Road","Rail","Air","Ship","In-transit","Metro Rail"][index]
  })));
  assert.equal(optionalTransporter.visible,false,
    "optional transporter details should still respect the business's saved layout");
});


test("Ship ODC transport requires a valid vehicle number",()=>{
  const base={supplyType:"O",subSupplyType:"1",transactionType:"1",transMode:"4",vehicleType:"O",transDocNo:"SHIP-12345",transDistance:0};
  assert.throws(()=>normalizeEwaybillValues(base),/vehicle number.*ship odc/i);
  assert.throws(()=>normalizeEwaybillValues({...base,vehicleNo:"GJ123"}),/vehicle number.*ship odc/i);
  assert.equal(normalizeEwaybillValues({...base,vehicleNo:"GJ01AB1234"}).vehicleNo,"GJ01AB1234");
});


test("Other sub-supply type requires a trimmed description of at most 20 characters",()=>{
  const base={supplyType:"O",subSupplyType:"8",transactionType:"1",transMode:"5",vehicleType:"R",transDistance:0};
  assert.throws(()=>normalizeEwaybillValues(base),/description when Sub Supply Type is Others/i);
  assert.throws(()=>normalizeEwaybillValues({...base,subSupplyDesc:"X".repeat(21)}),/cannot exceed 20 characters/i);
  assert.equal(normalizeEwaybillValues({...base,subSupplyDesc:"  Special movement  "}).subSupplyDesc,"Special movement");
  assert.equal(normalizeEwaybillValues({...base,subSupplyType:"1"}).subSupplyDesc,"");
});

test("saved form settings cannot remove the protected Other sub-supply rule",()=>{
  const field=mergeConfiguredEwaybillFields([
    {key:"subSupplyDesc",visible:false,locked:false,conditions:[],showMatchMode:"all"}
  ]).find(item=>item.key==="subSupplyDesc");
  assert.equal(field.visible,true);
  assert.equal(field.locked,true);
  assert.equal(field.showMatchMode,"any");
  assert.ok(field.conditions.some(rule=>rule.action==="require"&&rule.fieldKey==="subSupplyType"&&rule.value==="8"));
});
