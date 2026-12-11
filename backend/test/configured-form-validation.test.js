const test=require("node:test");
const assert=require("node:assert/strict");
const {
  getConfiguredFieldState,
  normalizeConfiguredFieldValue,
  validateConfiguredFormValues
}=require("../utils/configuredFormValidation");

test("conditional visibility and required rules match the selected customer type",()=>{
  const field={
    key:"gstNumber",
    label:"GST Number",
    custom:true,
    fieldType:"text",
    conditions:[
      {action:"show",fieldKey:"customerType",operator:"equals",value:"Business"},
      {action:"require",fieldKey:"customerType",operator:"equals",value:"Business"}
    ]
  };
  const individual=getConfiguredFieldState(field,{customerType:"Individual"});
  const business=getConfiguredFieldState(field,{customerType:"Business"});
  assert.equal(individual.visible,false);
  assert.equal(individual.required,false);
  assert.equal(business.visible,true);
  assert.equal(business.required,true);
});

test("conditional show rules support all or any matching while hide rules keep existing behavior",()=>{
  const field={key:"gstNumber",label:"GST number",showMatchMode:"any",conditions:[
    {action:"show",fieldKey:"customerType",operator:"equals",value:"Business"},
    {action:"show",fieldKey:"region",operator:"equals",value:"West"},
    {action:"hide",fieldKey:"accountStatus",operator:"equals",value:"Inactive"}
  ]};
  assert.equal(getConfiguredFieldState(field,{customerType:"Business",region:"East",accountStatus:"Active"}).visible,true);
  assert.equal(getConfiguredFieldState({...field,showMatchMode:"all"},{customerType:"Business",region:"East",accountStatus:"Active"}).visible,false);
  assert.equal(getConfiguredFieldState(field,{customerType:"Business",region:"East",accountStatus:"Inactive"}).visible,false);
});

test("conditional optional and disabled rules override configured required state",()=>{
  const field={
    key:"deliveryNote",
    label:"Delivery note",
    required:true,
    conditions:[
      {action:"optional",fieldKey:"deliveryType",operator:"equals",value:"Pickup"},
      {action:"disable",fieldKey:"deliveryType",operator:"equals",value:"Pickup"}
    ]
  };
  const pickup=getConfiguredFieldState(field,{deliveryType:"Pickup"});
  const delivery=getConfiguredFieldState(field,{deliveryType:"Delivery"});
  assert.deepEqual(pickup,{visible:true,required:false,disabled:true,readOnly:false});
  assert.deepEqual(delivery,{visible:true,required:true,disabled:false,readOnly:false});
});

test("server rejects missing visible conditional required fields",()=>{
  const fields=[
    {key:"customerType",label:"Customer type",custom:true,fieldType:"select",options:["Individual","Business"]},
    {key:"gstNumber",label:"GST Number",custom:true,fieldType:"text",conditions:[
      {action:"show",fieldKey:"customerType",operator:"equals",value:"Business"},
      {action:"require",fieldKey:"customerType",operator:"equals",value:"Business"}
    ]}
  ];
  assert.throws(
    ()=>validateConfiguredFormValues({
      fields,
      values:{},
      customFields:{customerType:"Business",gstNumber:""},
      validateAllValues:true
    }),
    /Please complete “GST Number”/i
  );
  assert.doesNotThrow(()=>validateConfiguredFormValues({
    fields,
    values:{},
    customFields:{customerType:"Individual",gstNumber:""},
    validateAllValues:true
  }));
});

test("server rejects values that are not in a saved dropdown",()=>{
  const field={key:"customerType",label:"Customer type",custom:true,fieldType:"select",options:[
    {value:"Individual",label:"Individual"},
    {value:"Business",label:"Business"}
  ]};
  assert.equal(normalizeConfiguredFieldValue(field,"Business"),"Business");
  assert.throws(()=>normalizeConfiguredFieldValue(field,"Unknown"),/available option/i);
});

test("server validates numbers, dates, email, phone and website values",()=>{
  assert.equal(normalizeConfiguredFieldValue({key:"rate",label:"Rate",custom:true,fieldType:"currency",validation:{min:0,max:100}}, "12.345"),12.35);
  assert.throws(()=>normalizeConfiguredFieldValue({key:"rate",label:"Rate",fieldType:"currency",validation:{min:0,max:100}},"101"),/cannot be more than 100/i);
  assert.equal(normalizeConfiguredFieldValue({key:"billDate",label:"Bill date",fieldType:"date"},"2026-10-31"),"2026-10-31");
  assert.equal(normalizeConfiguredFieldValue({key:"billDate",label:"Bill date",fieldType:"date"},new Date("2026-10-31T00:00:00.000Z")).toISOString(),"2026-10-31T00:00:00.000Z");
  assert.equal(normalizeConfiguredFieldValue({key:"deliveryTime",label:"Delivery time",fieldType:"datetime"},new Date("2026-10-31T05:30:00.000Z")).toISOString(),"2026-10-31T05:30:00.000Z");
  assert.throws(()=>normalizeConfiguredFieldValue({key:"billDate",label:"Bill date",fieldType:"date"},"2026-02-30"),/valid date/i);
  assert.equal(normalizeConfiguredFieldValue({key:"email",label:"Email",custom:true,fieldType:"email"},"OWNER@EXAMPLE.COM"),"owner@example.com");
  assert.throws(()=>normalizeConfiguredFieldValue({key:"email",label:"Email",fieldType:"email"},"not-an-email"),/valid email/i);
  assert.equal(normalizeConfiguredFieldValue({key:"phone",label:"Phone",fieldType:"phone"},"+91 99999 88888"),"+91 99999 88888");
  assert.throws(()=>normalizeConfiguredFieldValue({key:"phone",label:"Phone",fieldType:"phone"},"call me"),/valid phone/i);
  assert.equal(normalizeConfiguredFieldValue({key:"website",label:"Website",custom:true,fieldType:"url"},"https://example.com"),"https://example.com");
  assert.throws(()=>normalizeConfiguredFieldValue({key:"website",label:"Website",fieldType:"url"},"javascript:alert(1)"),/valid website/i);
});

test("server validates percentage custom fields and enforces the 0 to 100 range",()=>{
  const field={key:"commissionRate",label:"Commission rate",custom:true,fieldType:"percentage",validation:{min:0,max:100}};
  assert.equal(normalizeConfiguredFieldValue(field,"18.25"),18.25);
  assert.equal(normalizeConfiguredFieldValue(field,0),0);
  assert.equal(normalizeConfiguredFieldValue(field,100),100);
  assert.throws(()=>normalizeConfiguredFieldValue(field,"-0.01"),/at least 0%/i);
  assert.throws(()=>normalizeConfiguredFieldValue(field,"100.01"),/more than 100%/i);
  assert.throws(()=>normalizeConfiguredFieldValue(field,true),/valid percentage/i);
  assert.equal(normalizeConfiguredFieldValue({key:"discountRate",label:"Discount",fieldType:"percentage"},"12"),"12");
});

test("server preserves an explicit false boolean and rejects ambiguous input",()=>{
  assert.equal(normalizeConfiguredFieldValue({key:"verified",label:"Verified",custom:true,fieldType:"boolean"},false),false);
  assert.equal(normalizeConfiguredFieldValue({key:"verified",label:"Verified",custom:true,fieldType:"boolean"},"false"),false);
  assert.throws(()=>normalizeConfiguredFieldValue({key:"verified",label:"Verified",fieldType:"boolean"},"maybe"),/choose yes or no/i);
});

test("server validation does not require a field hidden or disabled by its rules",()=>{
  const fields=[{
    key:"gstNumber",
    label:"GST Number",
    custom:true,
    fieldType:"text",
    required:true,
    conditions:[
      {action:"hide",fieldKey:"customerType",operator:"equals",value:"Individual"},
      {action:"disable",fieldKey:"accountStatus",operator:"equals",value:"Inactive"}
    ]
  }];
  assert.doesNotThrow(()=>validateConfiguredFormValues({
    fields,
    values:{},
    customFields:{customerType:"Individual",accountStatus:"Active",gstNumber:""},
    validateAllValues:true
  }));
  assert.doesNotThrow(()=>validateConfiguredFormValues({
    fields,
    values:{},
    customFields:{customerType:"Business",accountStatus:"Inactive",gstNumber:""},
    validateAllValues:true
  }));
  assert.throws(()=>validateConfiguredFormValues({
    fields,
    values:{},
    customFields:{customerType:"Business",accountStatus:"Active",gstNumber:""},
    validateAllValues:true
  }),/Please complete “GST Number”/i);
});


test("server marks fields read-only when a business condition is met",()=>{
  const field={
    key:"completionNote",
    label:"Completion note",
    custom:true,
    fieldType:"text",
    conditions:[{action:"readonly",fieldKey:"status",operator:"equals",value:"Completed"}]
  };
  assert.equal(getConfiguredFieldState(field,{status:"Pending"}).readOnly,false);
  assert.equal(getConfiguredFieldState(field,{status:"Completed"}).readOnly,true);
});

test("server preserves saved values when a field is conditionally read-only or hidden",()=>{
  const fields=[
    {
      key:"completionNote",
      label:"Completion note",
      custom:true,
      fieldType:"text",
      conditions:[{action:"readonly",fieldKey:"status",operator:"equals",value:"Completed"}]
    },
    {
      key:"personalNote",
      label:"Personal note",
      custom:true,
      fieldType:"text",
      conditions:[{action:"hide",fieldKey:"customerType",operator:"equals",value:"Business"}]
    }
  ];
  const preserved=require("../utils/configuredFormValidation").preserveNonEditableFields({
    fields,
    values:{status:"Completed",customerType:"Business"},
    customFields:{completionNote:"Forged completion note",personalNote:"Forged hidden note"},
    existingValues:{status:"Completed",customerType:"Business"},
    existingCustomFields:{completionNote:"Manager approved",personalNote:"Keep historical note"}
  });
  assert.equal(preserved.customFields.completionNote,"Manager approved");
  assert.equal(preserved.customFields.personalNote,"Keep historical note");
});

test("server preserves a non-editable field's configured default on new records",()=>{
  const fields=[{
    key:"origin",
    label:"Origin",
    custom:true,
    fieldType:"text",
    editable:false,
    defaultValue:"Created in billing"
  }];
  const preserved=require("../utils/configuredFormValidation").preserveNonEditableFields({
    fields,
    values:{},
    customFields:{origin:"Forged origin"},
    existingValues:{},
    existingCustomFields:{}
  });
  assert.equal(preserved.customFields.origin,"Created in billing");
});

test("legacy zero maximums do not block positive number or currency values",()=>{
  for(const fieldType of ["number","currency"]){
    const field={key:"value",label:"Value",fieldType,validation:{min:0,max:0}};
    assert.equal(normalizeConfiguredFieldValue(field,"125.50"),"125.50");
  }
});

test("minimum and real positive maximums remain enforced after legacy maximum repair",()=>{
  const field={key:"value",label:"Value",fieldType:"currency",validation:{min:10,max:0}};
  assert.throws(()=>normalizeConfiguredFieldValue(field,"9"),/at least 10/i);
  assert.equal(normalizeConfiguredFieldValue(field,"125"),"125");
  const bounded={...field,validation:{min:10,max:100}};
  assert.throws(()=>normalizeConfiguredFieldValue(bounded,"125"),/more than 100/i);
});

test("existing required fields may retain the same blank legacy value",()=>{
  const fields=[{key:"deliveryNote",label:"Delivery note",custom:true,fieldType:"text",required:true}];
  assert.doesNotThrow(()=>validateConfiguredFormValues({
    fields,
    values:{},
    customFields:{deliveryNote:""},
    existingValues:{_id:"invoice-1"},
    existingCustomFields:{deliveryNote:""},
    validateAllValues:false,
    preserveUnchangedRequiredValues:true
  }));
  assert.throws(()=>validateConfiguredFormValues({
    fields,
    values:{},
    customFields:{deliveryNote:""},
    existingValues:{_id:"invoice-1"},
    existingCustomFields:{deliveryNote:""},
    validateAllValues:false
  }),/Please complete “Delivery note”/);
});

test("new and newly-cleared required fields are still rejected",()=>{
  const fields=[{key:"deliveryNote",label:"Delivery note",custom:true,fieldType:"text",required:true}];
  assert.throws(()=>validateConfiguredFormValues({
    fields,values:{},customFields:{deliveryNote:""},existingValues:null,validateAllValues:true
  }),/Please complete “Delivery note”/);
  assert.throws(()=>validateConfiguredFormValues({
    fields,
    values:{},
    customFields:{deliveryNote:""},
    existingValues:{_id:"invoice-2"},
    existingCustomFields:{deliveryNote:"Previously supplied note"},
    validateAllValues:false,
    preserveUnchangedRequiredValues:true
  }),/Please complete “Delivery note”/);
});

test("unchanged built-in required values also retain legacy blanks",()=>{
  const fields=[{key:"referenceNumber",label:"Reference number",fieldType:"text",required:true}];
  assert.doesNotThrow(()=>validateConfiguredFormValues({
    fields,
    values:{referenceNumber:""},
    existingValues:{_id:"invoice-3",referenceNumber:""},
    validateAllValues:false,
    preserveUnchangedRequiredValues:true
  }));
  assert.throws(()=>validateConfiguredFormValues({
    fields,
    values:{referenceNumber:""},
    existingValues:{_id:"invoice-3",referenceNumber:"OLD-REF"},
    validateAllValues:false,
    preserveUnchangedRequiredValues:true
  }),/Please complete “Reference number”/);
});

test("an empty existing-values object is not treated as a persisted record",()=>{
  const fields=[{key:"deliveryNote",label:"Delivery note",custom:true,fieldType:"text",required:true}];
  assert.throws(()=>validateConfiguredFormValues({
    fields,
    values:{},
    customFields:{deliveryNote:""},
    existingValues:{},
    existingCustomFields:{deliveryNote:""},
    validateAllValues:false,
    preserveUnchangedRequiredValues:true
  }),/Please complete “Delivery note”/);
});
