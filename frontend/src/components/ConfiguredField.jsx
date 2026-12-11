import React,{useCallback,useEffect,useId,useMemo,useRef,useState} from "react";
import axios from "axios";
import ArithmeticInput from "./ArithmeticInput";
import InvoiceProductPicker from "./InvoiceProductPicker";
import {normalizeBooleanValue} from "../utils/fieldValue";
import {normalizeNumericValidation} from "../utils/numericValidation";

export default function ConfiguredField({
  field,
  value,
  onChange,
  onRecordChange,
  lookupRecords=[],
  onLookupSearch,
  placeholder,
  icon,
  options=[],
  listId,
  listOptions=[],
  disabled=false,
  required=false,
  suffix,
  help,
  min,
  max,
  step,
  readOnly=false,
  autoFocus=false
}){
  const [lookupQuery,setLookupQuery]=useState("");
  const [lookupResults,setLookupResults]=useState(null);
  const [lookupSearching,setLookupSearching]=useState(false);
  const [lookupSearchError,setLookupSearchError]=useState("");
  const [fileUploading,setFileUploading]=useState(false);
  const [fileMetadata,setFileMetadata]=useState(null);
  const [filePreviewUrl,setFilePreviewUrl]=useState("");
  const [fileError,setFileError]=useState("");
  const lookupRequestSequence=useRef(0);
  const controlId=`configured-field-${useId()}`;
  const labelId=`${controlId}-label`;
  const helpId=`${controlId}-help`;

  const lookupResource=field?.dataSource?.type==="lookup"
    ?String(field.dataSource.resource||"")
    :"";
  const lookupValueField=field?.dataSource?.valueField||"_id";
  const lookupLabelField=field?.dataSource?.labelField||lookupValueField;
  const lookupSearchField=field?.dataSource?.searchField||lookupLabelField;
  const selectedLookupValues=useMemo(
    ()=> (Array.isArray(value)?value:[value])
      .filter(item=>item!==null&&item!==undefined&&item!=="")
      .map(String),
    [value]
  );
  const missingSelectedIds=useMemo(
    ()=>selectedLookupValues.filter(selectedId=>
      !lookupRecords.some(record=>String(record?.[lookupValueField]??"")===selectedId)
    ),
    [selectedLookupValues,lookupRecords,lookupValueField]
  );
  const searchProductRecords=useCallback(
    query=>onLookupSearch
      ?onLookupSearch(lookupResource,query,lookupSearchField)
      :Promise.resolve([]),
    [onLookupSearch,lookupResource,lookupSearchField]
  );

  useEffect(()=>{
    if(!lookupResource||!onLookupSearch||!missingSelectedIds.length)return;
    onLookupSearch(lookupResource,"",lookupSearchField,missingSelectedIds).catch(()=>{});
  },[lookupResource,lookupSearchField,missingSelectedIds,onLookupSearch]);

  useEffect(()=>{
    const query=lookupQuery.trim();
    if(!lookupResource||lookupResource==="products"||!onLookupSearch||query.length<2){
      setLookupResults(null);
      setLookupSearching(false);
      setLookupSearchError("");
      return;
    }

    let active=true;
    const requestSequence=++lookupRequestSequence.current;
    const timer=window.setTimeout(async()=>{
      setLookupSearching(true);
      setLookupSearchError("");
      try{
        const matches=await onLookupSearch(lookupResource,query,lookupSearchField);
        if(active&&requestSequence===lookupRequestSequence.current){
          setLookupResults(Array.isArray(matches)?matches:[]);
        }
      }catch(error){
        if(active&&requestSequence===lookupRequestSequence.current){
          setLookupResults([]);
          setLookupSearchError(error.response?.data?.message||"Could not search linked records. Try again.");
        }
      }finally{
        if(active&&requestSequence===lookupRequestSequence.current)setLookupSearching(false);
      }
    },250);

    return()=>{
      active=false;
      window.clearTimeout(timer);
    };
  },[lookupQuery,lookupResource,lookupSearchField,onLookupSearch]);

  const label=field?.label||field?.key||"";
  const effectiveReadOnly=readOnly||field.readOnly||field.editable===false;
  const effectiveRequired=field.required===true||required;
  const effectiveHelp=help??field.helpText;
  const effectiveDisabled=disabled||Boolean(field.disabled);
  const validation=normalizeNumericValidation(field.fieldType,field.validation);

  const handleValue=(next,recordOverride)=>{
    onChange?.(next);
    // Auto-fill uses one selected record. Multiple selections are stored as
    // values only, since there is no single source record to copy from.
    if(!Array.isArray(next)&&onRecordChange&&Array.isArray(lookupRecords)){
      const candidates=[...lookupRecords,...(lookupResults||[])];
      const selected=recordOverride!==undefined
        ?recordOverride
        :candidates.find(record=>String(record?.[lookupValueField]??"")===String(next??""));
      // Notify the form when a selection is cleared as well as when a record
      // is chosen, so previously auto-filled values and hidden IDs are cleared.
      onRecordChange(selected||null,next);
    }
  };

  const uploadConfiguredFile=async event=>{
    const selected=event.target.files?.[0];event.target.value="";if(!selected)return;
    if(!field.formKey||!field.key){setFileError("Refresh this form before uploading a file.");return;}
    const data=new FormData();data.append("formKey",field.formKey);data.append("fieldKey",field.key);data.append("file",selected);
    setFileUploading(true);setFileError("");
    try{
      const apiBase=(import.meta.env.VITE_API_URL||"http://localhost:5000").replace(/\/$/,"");
      const response=await axios.post(`${apiBase}/api/no-code-files/upload`,data,{headers:{"x-auth-token":localStorage.getItem("token")||""}});
      const file=response.data?.file;if(!file?.id)throw new Error("The uploaded file could not be saved.");
      setFileMetadata(file);handleValue(file.id);
    }catch(error){setFileError(error.response?.data?.message||error.message||"Unable to upload this file. Try again.");}
    finally{setFileUploading(false);}
  };

  useEffect(()=>{
    let active=true;let objectUrl="";
    const apiBase=(import.meta.env.VITE_API_URL||"http://localhost:5000").replace(/\/$/,"");
    if(!["image","file"].includes(field?.fieldType)||!value){setFileMetadata(null);setFilePreviewUrl("");setFileError("");return undefined;}
    const loadFile=async()=>{
      try{
        const headers={"x-auth-token":localStorage.getItem("token")||""};
        const metadataResponse=await axios.get(`${apiBase}/api/no-code-files/${encodeURIComponent(String(value))}`,{headers});
        const metadata=metadataResponse.data?.file;if(!metadata?.downloadUrl)throw new Error("The saved file is unavailable.");
        if(!active)return;setFileMetadata(metadata);
        const content=await axios.get(`${apiBase}${metadata.downloadUrl}`,{headers,responseType:"blob"});
        if(!active)return;objectUrl=URL.createObjectURL(content.data);setFilePreviewUrl(objectUrl);setFileError("");
      }catch(error){if(active){setFileMetadata(null);setFilePreviewUrl("");setFileError(error.response?.data?.message||"This saved file is unavailable. Upload it again.");}}
    };
    loadFile();
    return()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[field?.fieldType,field?.formKey,field?.key,value]);

  if(!field||field.visible===false)return null;

  const common={
    id:controlId,
    className:"form-control form-entry-control",
    autoFocus,
    "aria-describedby":effectiveHelp?helpId:undefined,
    value:value??"",
    onChange:event=>handleValue(event.target.value),
    placeholder:placeholder||(effectiveReadOnly?"Filled automatically":field.fieldType==="date"?"Choose a date":field.fieldType==="datetime"?"Choose date and time":field.fieldType==="number"||field.fieldType==="currency"||field.fieldType==="percentage"?"Enter "+label.toLowerCase():"Enter "+label.toLowerCase()),
    disabled:effectiveDisabled,
    required:effectiveRequired,
    readOnly:effectiveReadOnly,
    min:validation.min??undefined,
    max:validation.max??undefined,
    pattern:validation.pattern||undefined
  };

  let control=null;

  if(field.dataSource?.type==="lookup"&&Array.isArray(lookupRecords)){
    const multiple=field.fieldType==="multiselect"||Boolean(field.dataSource.multiple);
    if(lookupResource==="products"&&!multiple){
      control=(
        <InvoiceProductPicker
          id={controlId}
          label={label}
          value={value}
          records={lookupRecords}
          valueField={lookupValueField}
          searchField={lookupSearchField}
          onSearch={searchProductRecords}
          onSelect={record=>handleValue(record?.[lookupValueField]??"",record||null)}
          disabled={effectiveDisabled}
          readOnly={effectiveReadOnly}
          required={effectiveRequired}
          describedBy={effectiveHelp?helpId:undefined}
        />
      );
    }else{
    const selectedIds=new Set(selectedLookupValues);
    const currentOptions=lookupResults===null?lookupRecords:lookupResults;
    const optionMap=new Map();
    [...lookupRecords.filter(record=>selectedIds.has(String(record?.[lookupValueField]??""))),...currentOptions].forEach(record=>{
      const optionValue=record?.[lookupValueField];
      if(optionValue===undefined||optionValue===null)return;
      optionMap.set(String(optionValue),record);
    });
    const lookupOptions=[...optionMap.values()];

    control=(
      <div className="no-code-lookup-control">
        {onLookupSearch&&(
          <input
            type="search"
            className="form-control form-entry-control mb-2"
            value={lookupQuery}
            onChange={event=>setLookupQuery(event.target.value)}
            placeholder={lookupResource==="products"?"Search product name, code, design number or barcode":`Search ${label.toLowerCase()} by name or details`}
            aria-label={`Search records for ${label}`}
            disabled={effectiveDisabled||effectiveReadOnly}
            autoComplete="off"
          />
        )}
        <select
          id={controlId}
          aria-describedby={effectiveHelp?helpId:undefined}
          className="form-select form-entry-control"
          multiple={multiple}
          value={multiple?selectedLookupValues:String(value??"")}
          onChange={event=>{
            if(multiple){
              handleValue(Array.from(event.target.selectedOptions).map(option=>option.value));
              return;
            }
            handleValue(event.target.value);
          }}
          disabled={effectiveDisabled||effectiveReadOnly}
          required={effectiveRequired}
          style={multiple?{minHeight:100}:undefined}
        >
          {!multiple&&<option value="">Select {label}</option>}
          {lookupSearching&&<option value="" disabled>Searching records...</option>}
          {!lookupSearching&&lookupOptions.length===0&&lookupQuery.trim().length>=2&&(
            <option value="" disabled>No matching records</option>
          )}
          {lookupOptions.map(record=>{
            const optionValue=record?.[lookupValueField];
            const baseLabel=record?.[lookupLabelField]??optionValue;
            const optionLabel=lookupResource==="products"
              ?[
                String(baseLabel??""),
                record?.productCode?("Code "+record.productCode):"",
                record?.designNo?("Design "+record.designNo):"",
                record?.stockUnit?("Unit "+record.stockUnit):""
              ].filter(Boolean).join(" · ")
              :String(baseLabel??"");
            return <option key={String(optionValue)} value={String(optionValue)}>{String(optionLabel??"")}</option>;
          })}
        </select>
        {lookupSearchError&&<div className="form-text text-danger">{lookupSearchError}</div>}
        {lookupQuery.trim().length>0&&lookupQuery.trim().length<2&&(
          <div className="form-text">Type at least 2 characters to search more records.</div>
        )}
      </div>
    );
    }
  }else if(field.fieldType==="textarea"){
    control=<textarea {...common} rows={2}/>;
  }else if(field.fieldType==="select"){
    control=<select id={controlId} aria-describedby={effectiveHelp?helpId:undefined} autoFocus={autoFocus} className="form-select form-entry-control" value={value??""} onChange={event=>handleValue(event.target.value)} disabled={effectiveDisabled||effectiveReadOnly} required={effectiveRequired}>
      <option value="">Select {label}</option>
      {(options||[]).map(option=>typeof option==="string"
        ?<option key={option} value={option}>{option}</option>
        :<option key={option.value} value={option.value}>{option.label}</option>
      )}
    </select>;
  }else if(field.fieldType==="multiselect"){
    const selected=new Set(Array.isArray(value)?value.map(String):value===null||value===undefined||value===""?[]:[String(value)]);
    control=(
      <fieldset id={controlId} aria-labelledby={labelId} aria-describedby={effectiveHelp?helpId:undefined} className="no-code-multiselect border rounded p-3" disabled={effectiveDisabled||effectiveReadOnly}>
        <legend className="visually-hidden">{label} choices</legend>
        {Array.isArray(options)&&options.length?(
          <div className="d-flex flex-wrap gap-2">
            {options.map(option=>{
              const optionValue=String(typeof option==="string"?option:option?.value??option?.label??"");
              const optionLabel=String(typeof option==="string"?option:option?.label??option?.value??"");
              if(!optionValue)return null;
              const checked=selected.has(optionValue);
              return(
                <label
                  key={optionValue}
                  className={`no-code-multiselect-option d-inline-flex align-items-center gap-2 border rounded px-3 py-2 ${checked?"is-selected":""}`}
                >
                  <input
                    type="checkbox"
                    className="form-check-input m-0"
                    checked={checked}
                    disabled={effectiveDisabled||effectiveReadOnly}
                    onChange={event=>{
                      const next=new Set(selected);
                      if(event.target.checked)next.add(optionValue);
                      else next.delete(optionValue);
                      handleValue([...next]);
                    }}
                  />
                  <span>{optionLabel}</span>
                </label>
              );
            })}
          </div>
        ):(
          <div className="small text-muted">No choices have been added yet. Open Customize form to add the available choices.</div>
        )}
      </fieldset>
    );
  }else if(["image","file"].includes(field.fieldType)){
    const accept=field.fieldType==="image"?"image/jpeg,image/png,image/gif,image/webp":".jpg,.jpeg,.png,.gif,.webp,.pdf,image/jpeg,image/png,image/gif,image/webp,application/pdf";
    control=(
      <div className="no-code-file-field border rounded p-3">
        {fileMetadata&&value?(
          <div className="d-flex align-items-start gap-3 flex-wrap">
            {field.fieldType==="image"&&filePreviewUrl&&<img src={filePreviewUrl} alt={fileMetadata.name||label} style={{width:112,height:88,objectFit:"contain"}} className="border rounded bg-light"/>}
            <div className="flex-grow-1 min-w-0">
              <div className="fw-semibold text-break">{fileMetadata.name||"Uploaded file"}</div>
              <div className="small text-secondary">{Math.max(1,Math.ceil(Number(fileMetadata.size||0)/1024))} KB</div>
              {filePreviewUrl&&<a className="small" href={filePreviewUrl} download={fileMetadata.name||"download"}>Open or download</a>}
              {fileError&&<div className="small text-danger mt-1">{fileError}</div>}
              {!effectiveReadOnly&&!effectiveDisabled&&<button type="button" className="btn btn-sm btn-outline-danger mt-2" onClick={()=>{handleValue("");setFileMetadata(null);setFilePreviewUrl("");setFileError("");}}>Remove file</button>}
            </div>
          </div>
        ):(
          <>
            <input id={controlId} type="file" className="form-control" accept={accept} required={effectiveRequired&&!value} disabled={effectiveDisabled||effectiveReadOnly||fileUploading} onChange={uploadConfiguredFile} aria-describedby={effectiveHelp?helpId:undefined}/>
            <div className="form-text mt-2">{field.fieldType==="image"?"JPG, PNG, GIF or WebP image · Maximum 10 MB":"PDF or image · Maximum 10 MB"}</div>
            {fileUploading&&<div className="small text-primary mt-2"><span className="spinner-border spinner-border-sm me-2" role="status"></span>Uploading file...</div>}
            {fileError&&<div className="small text-danger mt-2" role="alert">{fileError}</div>}
          </>
        )}
      </div>
    );
  }else if(field.fieldType==="boolean"){
    control=<div className="form-check form-switch pt-2">
      <input id={controlId} aria-describedby={effectiveHelp?helpId:undefined} autoFocus={autoFocus} className="form-check-input" type="checkbox" checked={normalizeBooleanValue(value)} onChange={event=>handleValue(event.target.checked)} disabled={effectiveDisabled||effectiveReadOnly}/>
    </div>;
  }else if(field.fieldType==="percentage"){
    control=(
      <div className="input-group">
        <ArithmeticInput
          id={controlId}
          aria-describedby={effectiveHelp?helpId:undefined}
          value={value}
          onValueChange={handleValue}
          className="form-control form-entry-control"
          min={validation.min??min??0}
          max={validation.max??max??100}
          step="0.01"
          disabled={effectiveDisabled}
          required={effectiveRequired}
          readOnly={effectiveReadOnly}
          placeholder={placeholder||label}
        />
        <span className="input-group-text" aria-hidden="true">%</span>
      </div>
    );
  }else if(field.fieldType==="currency"){
    control=(
      <div className="input-group configured-currency-control">
        <span className="input-group-text configured-currency-prefix" aria-hidden="true">{field.currencySymbol||"₹"}</span>
        <ArithmeticInput
          id={controlId}
          aria-describedby={effectiveHelp?helpId:undefined}
          aria-label={label}
          value={value}
          onValueChange={handleValue}
          className="form-control form-entry-control"
          min={validation.min??min}
          max={validation.max??max}
          step={step||"0.01"}
          disabled={effectiveDisabled}
          required={effectiveRequired}
          readOnly={effectiveReadOnly}
          placeholder={placeholder||"Enter amount"}
        />
      </div>
    );
  }else if(field.fieldType==="number"){
    control=<ArithmeticInput
      id={controlId}
      aria-describedby={effectiveHelp?helpId:undefined}
      aria-label={label}
      value={value}
      onValueChange={handleValue}
      className="form-control form-entry-control"
      min={field.validation?.min??min}
      max={field.validation?.max??max}
      step={step||"0.01"}
      disabled={effectiveDisabled}
      required={effectiveRequired}
      readOnly={effectiveReadOnly}
      placeholder={placeholder||"Enter "+label.toLowerCase()}
    />;
  }else{
    const htmlType=field.key==="eWayPassword"?"password"
      :field.fieldType==="date"?"date"
      :field.fieldType==="datetime"?"datetime-local"
      :field.fieldType==="email"?"email"
      :field.fieldType==="phone"?"tel"
      :field.fieldType==="url"?"url"
      :"text";
    control=<div className="position-relative">
      <input {...common} type={htmlType} list={listId}/>
      {listId&&<datalist id={listId}>{listOptions.map(option=><option key={option} value={option}/>)}</datalist>}
    </div>;
  }

  return (
    <div className="form-config-field" data-field-key={field.key} style={{order:Number(field.order)||0}}>
      <label id={labelId} htmlFor={field.fieldType==="multiselect"&&field.dataSource?.type!=="lookup"?undefined:controlId} className="form-label form-entry-label">
        {icon&&<i className={icon+" me-1"}></i>}
        {label}
        {effectiveRequired?<span className="form-entry-required ms-2">Required</span>:<span className="form-entry-optional ms-2">Optional</span>}
        {effectiveReadOnly&&<span className="badge bg-light text-secondary border ms-2">Read only</span>}
      </label>
      {control}
      {effectiveHelp&&<div id={helpId} className="form-text">{effectiveHelp}</div>}
      {field.dataSource?.type==="lookup"&&<div className="form-text">Search and select an existing record from your business account.</div>}
      {suffix}
    </div>
  );
}
