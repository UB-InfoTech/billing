import React,{useEffect,useMemo,useRef,useState} from "react";
import axios from "axios";
import {useNoCodeDataSources} from "../hooks/useNoCodeDataSources";
import {getDynamicTableSortLabel,getVisibleSelectionState} from "../utils/dynamicTableUtils";

const apiBase=(import.meta.env.VITE_API_URL||"http://localhost:5000").replace(/\/$/,"");
const authConfig=()=>({headers:{"x-auth-token":localStorage.getItem("token")||""}});
const FIELD_TYPES=[
  {value:"text",label:"Text",icon:"bi-fonts",help:"Short text or names"},
  {value:"textarea",label:"Long Text",icon:"bi-text-paragraph",help:"Notes or longer descriptions"},
  {value:"number",label:"Number",icon:"bi-123",help:"Numeric values"},
  {value:"currency",label:"Currency",icon:"bi-currency-rupee",help:"Money values shown as ₹"},
  {value:"percentage",label:"Percentage",icon:"bi-percent",help:"Percentages from 0% to 100%"},
  {value:"date",label:"Date",icon:"bi-calendar3",help:"Calendar date"},
  {value:"datetime",label:"Date & Time",icon:"bi-calendar2-week",help:"Date with time"},
  {value:"boolean",label:"Yes / No",icon:"bi-toggle-on",help:"Simple true/false value"},
  {value:"select",label:"Dropdown",icon:"bi-menu-button-wide",help:"Choose one option"},
  {value:"multiselect",label:"Multiple choices",icon:"bi-check2-square",help:"Choose more than one option"},
  {value:"reference",label:"Existing record",icon:"bi-database",help:"Choose an existing record"},
  {value:"image",label:"Image attachment",icon:"bi-image",help:"Attach a private image to each row"},
  {value:"file",label:"File attachment",icon:"bi-paperclip",help:"Attach a private PDF or image to each row"},
];

const REFERENCE_RESOURCES={
  clients:{label:"Customers",labelField:"companyName",searchField:"companyName"},
  products:{label:"Products",labelField:"productName",searchField:"productName"},
  orders:{label:"Invoices",labelField:"orderNumber",searchField:"orderNumber"},
  expenses:{label:"Expenses",labelField:"title",searchField:"title"}
};

const referenceRecordLabel=(resource,record,labelField)=>{
  if(!record)return "";
  const preferred=record?.[labelField||REFERENCE_RESOURCES[resource]?.labelField||"_id"];
  const fallback=record?.name||record?.productName||record?.orderNumber||record?.title||record?._id;
  return String(preferred||fallback||"");
};

const getValue=(row,path)=>{
  if(row==null||!path)return "";
  return String(path).split(".").reduce((value,key)=>value==null?"":value[key],row)??"";
};

const displayValue=value=>{
  if(value==null)return "";
  if(typeof value==="object"){
    if(Array.isArray(value))return value.join(", ");
    return Object.values(value).join(", ");
  }
  return String(value);
};

const cloneColumns=columns=>columns.map((column,index)=>({
  key:String(column.key),
  label:column.label||String(column.key),
  visible:column.visible!==false,
  locked:Boolean(column.locked),
  kind:["merged","custom"].includes(column.kind)?column.kind:"field",
  fieldType:FIELD_TYPES.some(type=>type.value===column.fieldType)?column.fieldType:"text",
  options:Array.isArray(column.options)?column.options.slice():[],
  defaultValue:column.defaultValue??"",
  sourceKeys:Array.isArray(column.sourceKeys)?column.sourceKeys.slice():[],
  separator:column.separator??" ",
  editable:column.editable!==false,
  dataSource:column.dataSource&&typeof column.dataSource==="object"?{...column.dataSource}:null,
  width:Math.min(12,Math.max(0,Number(column.width)||0)),
  order:Number.isFinite(Number(column.order))?Number(column.order):index,
}));

const mergeSavedColumns=(baseColumns,savedColumns)=>{
  const base=cloneColumns(baseColumns);
  const saved=Array.isArray(savedColumns)?savedColumns:[];
  const savedByKey=new Map(saved.map(column=>[column.key,column]));

  const merged=base.map((column,index)=>{
    const savedColumn=savedByKey.get(column.key);
    if(!savedColumn)return {...column,order:index};
    return{
      ...column,
      label:savedColumn.label||column.label,
      visible:column.locked?true:savedColumn.visible!==false,
      order:Number.isFinite(Number(savedColumn.order))?Number(savedColumn.order):index,
      // Keep supported per-column settings when the column already exists in the
      // page definition. Previously only label/visibility/order/separator were
      // restored, so saved width, editability, lookup and field settings silently
      // reverted whenever the table configuration was loaded again.
      fieldType:FIELD_TYPES.some(type=>type.value===savedColumn.fieldType)?savedColumn.fieldType:column.fieldType,
      options:Array.isArray(savedColumn.options)?savedColumn.options.slice():column.options,
      defaultValue:savedColumn.defaultValue??column.defaultValue,
      sourceKeys:Array.isArray(savedColumn.sourceKeys)?savedColumn.sourceKeys.slice():column.sourceKeys,
      separator:savedColumn.separator??column.separator,
      editable:savedColumn.editable==null?column.editable:savedColumn.editable!==false,
      dataSource:savedColumn.dataSource&&typeof savedColumn.dataSource==="object"
        ?{...savedColumn.dataSource}
        :column.dataSource,
      width:savedColumn.width==null
        ?column.width
        :Math.min(12,Math.max(0,Number(savedColumn.width)||0)),
    };
  });

  saved.forEach(column=>{
    if(merged.some(item=>item.key===column.key))return;
    if(!["merged","custom"].includes(column.kind))return;

    // A merged column can combine built-in columns and custom columns that
    // were created in this same table. Keep those custom sources valid when
    // the saved configuration is loaded again.
    const availableSources=new Set([
      ...base.map(item=>item.key),
      ...saved.filter(item=>item.kind==="custom").map(item=>item.key),
    ]);
    const sourceKeys=(Array.isArray(column.sourceKeys)?column.sourceKeys:[]).filter(sourceKey=>availableSources.has(sourceKey));

    if(column.kind==="merged"&&sourceKeys.length<2)return;
    if(column.kind==="custom"){
      merged.push({
        key:column.key,
        label:column.label||column.key,
        visible:column.visible!==false,
        locked:false,
        kind:"custom",
        fieldType:FIELD_TYPES.some(type=>type.value===column.fieldType)?column.fieldType:"text",
        options:Array.isArray(column.options)?column.options:[],
        defaultValue:column.defaultValue??"",
        sourceKeys:[],
        separator:" ",
        editable:column.editable!==false,
        dataSource:column.dataSource&&typeof column.dataSource==="object"?{...column.dataSource}:null,
        width:column.width==null?0:Math.min(12,Math.max(0,Number(column.width)||0)),
        order:Number.isFinite(Number(column.order))?Number(column.order):merged.length,
      });
      return;
    }

    merged.push({
      key:column.key,
      label:column.label||column.key,
      visible:column.visible!==false,
      locked:false,
      kind:"merged",
      fieldType:"text",
      options:[],
      defaultValue:"",
      sourceKeys,
      separator:column.separator??" ",
      width:column.width==null?0:Math.min(12,Math.max(0,Number(column.width)||0)),
      order:Number.isFinite(Number(column.order))?Number(column.order):merged.length,
    });
  });

  const normalized=merged
    .sort((a,b)=>(a.order??0)-(b.order??0))
    .map((column,index)=>({...column,order:index}));

  if(normalized.length&&!normalized.some(column=>column.visible!==false)){
    normalized[0]={...normalized[0],visible:true};
  }

  return normalized;
};

const fieldTypeLabel=type=>FIELD_TYPES.find(item=>item.value===type)?.label||"Text";


export default function DynamicTable({
  tableKey,
  rows=[],
  columns=[],
  getRowKey=(row,index)=>row?._id||index,
  className="table table-striped table-hover align-middle mb-0",
  wrapperClassName="table-responsive",
  emptyText="No records found.",
  loading=false,
  rowClassName,
  onSort,
  sortKey="",
  sortDirection="asc",
  selectable,
  selectedIds=[],
  onToggleRow,
  onToggleAll,
  renderCell,
  actionColumn,
  footer,
  autoOpenSettings=false,
  allowCustomFields=true,
  mobileCardView=false,
  mobilePrimaryColumnKey="",
}){
  const [draft,setDraft]=useState(()=>cloneColumns(columns));
  const [customValues,setCustomValues]=useState({});
  const [loadingConfig,setLoadingConfig]=useState(true);
  const [loadingValues,setLoadingValues]=useState(false);
  const [saving,setSaving]=useState(false);
  const [showSettings,setShowSettings]=useState(false);
  const [savedDraftSignature,setSavedDraftSignature]=useState(()=>JSON.stringify(cloneColumns(columns)));
  const [draggedColumnKey,setDraggedColumnKey]=useState(null);
  const [dropTargetColumnKey,setDropTargetColumnKey]=useState(null);
  const [searchTerm,setSearchTerm]=useState("");
  const [editingCell,setEditingCell]=useState(null);
  const [editingValue,setEditingValue]=useState("");
  const [savingCells,setSavingCells]=useState(()=>new Set());
  const [uploadingFiles,setUploadingFiles]=useState(()=>new Set());
  const [error,setError]=useState("");
  const [attachmentPreview,setAttachmentPreview]=useState(null);
  const headerSelectAllRef=useRef(null);
  const mobileSelectAllRef=useRef(null);
  const [showColumnDetails,setShowColumnDetails]=useState(false);

  const [customForm,setCustomForm]=useState({
    label:"",
    fieldType:"text",
    defaultValue:"",
    optionsText:"",
    editable:true,
    referenceResource:"clients",
  });
  const [referenceSearchQueries,setReferenceSearchQueries]=useState({});
  const [referenceSearchLoading,setReferenceSearchLoading]=useState({});

  const [mergeForm,setMergeForm]=useState({
    label:"",
    sources:[],
    separator:" - ",
  });

  const baseColumnSignature=useMemo(
    ()=>JSON.stringify(columns.map(column=>({key:column.key,label:column.label,locked:column.locked,kind:column.kind}))),
    [columns]
  );
  // Keep the latest definitions without reloading settings whenever a page
  // re-renders with a new inline columns array.
  const columnsRef=useRef(columns);
  columnsRef.current=columns;
  const commitsInProgressRef=useRef(new Set());
  const cancelledEditRef=useRef(null);
  const referenceIdLookupAttemptsRef=useRef(new Set());

  const customColumns=useMemo(
    ()=>allowCustomFields?draft.filter(column=>column.kind==="custom"):[],
    [draft,allowCustomFields]
  );
  const mergeSources=useMemo(
    ()=>draft.filter(column=>column.kind!=="merged"&&(allowCustomFields||column.kind!=="custom")),
    [draft,allowCustomFields]
  );
  const referenceResources=useMemo(()=>Array.from(new Set(
    customColumns
      .filter(column=>column.fieldType==="reference"&&REFERENCE_RESOURCES[column.dataSource?.resource])
      .map(column=>column.dataSource.resource)
  )),[customColumns]);
  const {records:referenceRecords,searchRecords:searchReferenceRecords}=useNoCodeDataSources(referenceResources);
  const rowKeyList=useMemo(
    ()=>rows.map((row,index)=>String(getRowKey(row,index))).filter(Boolean),
    [rows,getRowKey]
  );
  const rowKeySignature=useMemo(()=>JSON.stringify(rowKeyList),[rowKeyList]);
  const customFieldSignature=useMemo(
    ()=>JSON.stringify(customColumns.map(column=>({key:column.key,fieldType:column.fieldType,options:column.options,defaultValue:column.defaultValue}))),
    [customColumns]
  );
  const visibleColumns=useMemo(()=>draft.filter(column=>column.visible!==false&&(allowCustomFields||column.kind!=="custom")),[draft,allowCustomFields]);
  const filteredDraft=useMemo(()=>{
    const query=searchTerm.trim().toLowerCase();
    if(!query)return draft;
    return draft.filter(column=>(allowCustomFields||column.kind!=="custom")&&column.label.toLowerCase().includes(query));
  },[draft,searchTerm,allowCustomFields]);

  const resetCustomForm=()=>setCustomForm({
    label:"",
    fieldType:"text",
    defaultValue:"",
    optionsText:"",
    editable:true,
    referenceResource:"clients",
  });

  useEffect(()=>{
    if(autoOpenSettings)setShowSettings(true);
  },[autoOpenSettings]);

  // Search linked records only while editing an Existing record column. The
  // lookup hook merges results by record ID so fast typing never loses a match.
  useEffect(()=>{
    const activeColumn=customColumns.find(column=>
      column.fieldType==="reference"&&editingCell?.endsWith("::"+column.key)
    );
    if(!activeColumn)return;
    const resource=activeColumn.dataSource?.resource;
    if(!REFERENCE_RESOURCES[resource])return;
    const query=String(referenceSearchQueries[resource]||"").trim();
    if(query.length<2){
      setReferenceSearchLoading(previous=>previous[resource]?({...previous,[resource]:false}):previous);
      return;
    }

    let cancelled=false;
    const timer=window.setTimeout(async()=>{
      setReferenceSearchLoading(previous=>({...previous,[resource]:true}));
      try{
        await searchReferenceRecords(
          resource,
          query,
          activeColumn.dataSource?.searchField||REFERENCE_RESOURCES[resource].searchField
        );
      }catch(searchError){
        if(!cancelled)setError(searchError.response?.data?.message||"Unable to search linked records.");
      }finally{
        if(!cancelled)setReferenceSearchLoading(previous=>({...previous,[resource]:false}));
      }
    },250);

    return()=>{
      cancelled=true;
      window.clearTimeout(timer);
    };
  },[editingCell,customColumns,referenceSearchQueries,searchReferenceRecords]);

  // Preserve the display label of a saved selection even when it is outside
  // the first page of the linked list.
  useEffect(()=>{
    const activeColumn=customColumns.find(column=>
      column.fieldType==="reference"&&editingCell?.endsWith("::"+column.key)
    );
    if(!activeColumn)return;
    const resource=activeColumn.dataSource?.resource;
    const currentValue=String(editingValue??"").trim();
    if(!REFERENCE_RESOURCES[resource]||!currentValue||!/^[a-f0-9]{24}$/i.test(currentValue))return;
    const valueField=activeColumn.dataSource?.valueField||"_id";
    if((referenceRecords[resource]||[]).some(record=>String(record?.[valueField]??"")===currentValue))return;
    const requestKey=resource+":"+currentValue;
    if(referenceIdLookupAttemptsRef.current.has(requestKey))return;
    referenceIdLookupAttemptsRef.current.add(requestKey);

    let active=true;
    searchReferenceRecords(
      resource,
      "",
      activeColumn.dataSource?.searchField||REFERENCE_RESOURCES[resource].searchField,
      [currentValue]
    ).catch(searchError=>{
      if(active)setError(searchError.response?.data?.message||"Unable to load the selected linked record.");
    });
    return()=>{active=false;};
  },[editingCell,editingValue,customColumns,referenceRecords,searchReferenceRecords]);

  useEffect(()=>{
    let cancelled=false;
    const load=async()=>{
      try{
        setLoadingConfig(true);
        setError("");
        const response=await axios.get(
          `${apiBase}/api/table-config/${encodeURIComponent(tableKey)}`,
          authConfig()
        );
        if(cancelled)return;
        const loadedDraft=mergeSavedColumns(columnsRef.current,response.data?.columns);
        setDraft(loadedDraft);
        setSavedDraftSignature(JSON.stringify(loadedDraft));
      }catch(loadError){
        if(!cancelled){
          const defaults=cloneColumns(columnsRef.current);
          setDraft(defaults);
          setSavedDraftSignature(JSON.stringify(defaults));
          setError(loadError.response?.data?.message||"Unable to load table settings.");
        }
      }finally{
        if(!cancelled)setLoadingConfig(false);
      }
    };
    load();
    return()=>{cancelled=true;};
  },[tableKey,baseColumnSignature]);

  useEffect(()=>{
    if(loadingConfig)return;
    const rowKeys=JSON.parse(rowKeySignature||"[]");
    const hasCustomFields=customFieldSignature!=="[]";
    if(!hasCustomFields||!rowKeys.length){
      setCustomValues({});
      return;
    }

    let cancelled=false;
    const loadValues=async()=>{
      try{
        setLoadingValues(true);
        const next={};
        // Keep each request below the backend's row cap and avoid long URLs.
        const batchSize=100;
        for(let start=0;start<rowKeys.length;start+=batchSize){
          const batch=rowKeys.slice(start,start+batchSize);
          const response=await axios.get(
            `${apiBase}/api/table-config/${encodeURIComponent(tableKey)}/values`,
            {...authConfig(),params:{rowKeys:batch.join(",")}}
          );
          if(cancelled)return;
          (response.data?.values||[]).forEach(item=>{
            next[`${item.rowKey}::${item.fieldKey}`]=item.value;
          });
        }

        // Warm reference labels for the saved IDs shown on this page. Without
        // this pass, older records outside the first lookup page display their
        // database ID instead of a readable customer/product/invoice name.
        const referenceIdsByResource=new Map();
        customColumns.filter(column=>
          column.fieldType==="reference"&&REFERENCE_RESOURCES[column.dataSource?.resource]
        ).forEach(column=>{
          const resource=column.dataSource.resource;
          const ids=new Set(referenceIdsByResource.get(resource)||[]);
          rowKeys.forEach(rowKey=>{
            const value=String(next[`${rowKey}::${column.key}`]??"").trim();
            if(/^[a-f0-9]{24}$/i.test(value))ids.add(value);
          });
          if(ids.size)referenceIdsByResource.set(resource,ids);
        });

        for(const [resource,idSet] of referenceIdsByResource){
          const ids=[...idSet];
          for(let start=0;start<ids.length;start+=50){
            if(cancelled)return;
            try{
              const referenceColumn=customColumns.find(column=>
                column.fieldType==="reference"&&column.dataSource?.resource===resource
              );
              await searchReferenceRecords(
                resource,
                "",
                referenceColumn?.dataSource?.searchField||REFERENCE_RESOURCES[resource].searchField,
                ids.slice(start,start+50)
              );
            }catch(lookupError){
              if(!cancelled)setError(lookupError.response?.data?.message||"Some linked record names could not be loaded.");
            }
          }
        }

        if(!cancelled)setCustomValues(next);
      }catch(loadError){
        if(!cancelled)setError(loadError.response?.data?.message||"Unable to load custom field values.");
      }finally{
        if(!cancelled)setLoadingValues(false);
      }
    };

    loadValues();
    return()=>{cancelled=true;};
  },[tableKey,loadingConfig,rowKeySignature,customFieldSignature,customColumns,searchReferenceRecords]);

  const findColumn=key=>draft.find(column=>column.key===key);
  const findBaseColumn=key=>columns.find(column=>column.key===key);
  const customValueKey=(rowKey,fieldKey)=>`${String(rowKey)}::${fieldKey}`;

  const resolvedValue=(sourceKey,row,rowIndex)=>{
    const column=findColumn(sourceKey);
    if(column?.kind==="custom"){
      const key=customValueKey(getRowKey(row,rowIndex),sourceKey);
      if(Object.prototype.hasOwnProperty.call(customValues,key))return customValues[key];
      if(row?.customFields&&Object.prototype.hasOwnProperty.call(row.customFields,sourceKey))return row.customFields[sourceKey];
      return column.defaultValue??"";
    }
    return getValue(row,sourceKey);
  };

  const formatCustomValue=(column,value)=>{
    if(value===null||value===undefined||value==="")return "—";
    if(column.fieldType==="image")return "Image attached";
    if(column.fieldType==="file")return "File attached";
    if(column.fieldType==="currency")return `₹${Number(value||0).toFixed(2)}`;
    if(column.fieldType==="percentage")return `${Number(value).toLocaleString("en-IN",{maximumFractionDigits:2})}%`;
    if(column.fieldType==="number")return Number(value||0).toLocaleString("en-IN",{maximumFractionDigits:2});
    if(column.fieldType==="boolean")return value===true||value==="true"?"Yes":"No";
    if(column.fieldType==="date"){
      const date=new Date(value);
      return Number.isNaN(date.getTime())?String(value):date.toLocaleDateString("en-IN");
    }
    if(column.fieldType==="datetime"){
      const date=new Date(value);
      return Number.isNaN(date.getTime())?String(value):date.toLocaleString("en-IN");
    }
    if(column.fieldType==="multiselect"&&Array.isArray(value))return value.map(item=>{
      const option=column.options.find(candidate=>String(candidate?.value??candidate)===String(item));
      return option?.label??option??item;
    }).join(", ");
    if(column.fieldType==="reference"){
      const resource=column.dataSource?.resource;
      const valueField=column.dataSource?.valueField||"_id";
      const record=(referenceRecords[resource]||[]).find(item=>String(item?.[valueField]??"")===String(value));
      return referenceRecordLabel(resource,record,column.dataSource?.labelField)||String(value);
    }
    return String(value);
  };

  const saveCustomValue=async(rowKey,fieldKey,value)=>{
    const stateKey=customValueKey(rowKey,fieldKey);
    const previous=customValues[stateKey];
    setCustomValues(prev=>({...prev,[stateKey]:value}));
    setEditingCell(null);
    try{
      setError("");
      await axios.put(
        `${apiBase}/api/table-config/${encodeURIComponent(tableKey)}/values`,
        {rowKey:String(rowKey),fieldKey,value},
        authConfig()
      );
      return true;
    }catch(saveError){
      setCustomValues(prev=>{
        const next={...prev};
        if(previous===undefined)delete next[stateKey];
        else next[stateKey]=previous;
        return next;
      });
      setError(saveError.response?.data?.message||"Unable to save custom field value.");
      return false;
    }
  };

  const openCustomAttachment=async(fileId)=>{
    try{
      setError("");
      const metadataResponse=await axios.get(`${apiBase}/api/no-code-files/${encodeURIComponent(String(fileId))}`,authConfig());
      const metadata=metadataResponse.data?.file;
      if(!metadata?.downloadUrl)throw new Error("The saved attachment is unavailable.");
      const downloadPath=metadata.downloadUrl.startsWith("/api/")?metadata.downloadUrl.slice(4):metadata.downloadUrl;
      const response=await axios.get(`${apiBase}${downloadPath}`,{...authConfig(),responseType:"blob"});
      const objectUrl=URL.createObjectURL(response.data);
      if(metadata.fieldType==="image"){
        setAttachmentPreview({url:objectUrl,name:metadata.name||"Attached image"});
      }else{
        const anchor=document.createElement("a");
        anchor.href=objectUrl;
        anchor.download=metadata.name||"attachment";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(()=>URL.revokeObjectURL(objectUrl),1500);
      }
    }catch(openError){
      setError(openError.response?.data?.message||openError.message||"Unable to open this attachment.");
    }
  };

  useEffect(()=>()=>{
    if(attachmentPreview?.url)URL.revokeObjectURL(attachmentPreview.url);
  },[attachmentPreview?.url]);

  const uploadTableFile=async(rowKey,column,file)=>{
    if(!file)return;
    const stateKey=customValueKey(rowKey,column.key);
    setUploadingFiles(previous=>new Set([...previous,stateKey]));
    setError("");
    try{
      const data=new FormData();
      data.append("scope","table");
      data.append("tableKey",tableKey);
      data.append("rowKey",String(rowKey));
      data.append("fieldKey",column.key);
      data.append("file",file);
      const response=await axios.post(`${apiBase}/api/no-code-files/upload`,data,authConfig());
      const uploadedFile=response.data?.file;
      if(!uploadedFile?.id)throw new Error("The uploaded file could not be saved.");
      const saved=await saveCustomValue(rowKey,column.key,uploadedFile.id);
      if(saved)setError("");
    }catch(uploadError){
      setError(uploadError.response?.data?.message||uploadError.message||"Unable to upload this attachment.");
    }finally{
      setUploadingFiles(previous=>{
        const next=new Set(previous);next.delete(stateKey);return next;
      });
    }
  };

  const startEdit=(rowKey,column,value)=>{
    const stateKey=customValueKey(rowKey,column.key);
    if(loadingValues||commitsInProgressRef.current.has(stateKey))return;
    cancelledEditRef.current=null;
    setEditingCell(stateKey);
    setEditingValue(value??"");
  };

  const commitEditing=(rowKey,column)=>{
    const stateKey=customValueKey(rowKey,column.key);
    if(editingCell!==stateKey)return;
    if(cancelledEditRef.current===stateKey){
      cancelledEditRef.current=null;
      return;
    }
    if(commitsInProgressRef.current.has(stateKey))return;

    // Enter and blur often fire back-to-back; prevent duplicate writes for the
    // same cell while the first save is in flight.
    commitsInProgressRef.current.add(stateKey);
    setSavingCells(previous=>{
      const next=new Set(previous);
      next.add(stateKey);
      return next;
    });
    saveCustomValue(rowKey,column.key,editingValue).finally(()=>{
      commitsInProgressRef.current.delete(stateKey);
      setSavingCells(previous=>{
        const next=new Set(previous);
        next.delete(stateKey);
        return next;
      });
    });
  };

  const renderCustomEditor=(rowKey,column)=>{
    const commit=()=>commitEditing(rowKey,column);
    const common={
      className:"form-control form-control-sm",
      autoFocus:true,
      value:editingValue,
      onChange:event=>setEditingValue(event.target.value),
      onBlur:commit,
      onKeyDown:event=>{
        if(event.key==="Enter"&&column.fieldType!=="textarea"){
          event.preventDefault();
          commit();
        }
        if(event.key==="Escape"){cancelledEditRef.current=customValueKey(rowKey,column.key);setEditingCell(null);}
      },
    };

    if(column.fieldType==="image"||column.fieldType==="file"){
      const uploading=uploadingFiles.has(customValueKey(rowKey,column.key));
      const accept=column.fieldType==="image"
        ?"image/jpeg,image/png,image/gif,image/webp"
        :".jpg,.jpeg,.png,.gif,.webp,.pdf,image/jpeg,image/png,image/gif,image/webp,application/pdf";
      return(
        <div className="dynamic-attachment-editor d-flex flex-column gap-2">
          {editingValue&&<div className="d-flex flex-wrap align-items-center gap-2 small text-secondary"><span><i className={`bi ${column.fieldType==="image"?"bi-image":"bi-file-earmark"} me-1`}></i>{column.fieldType==="image"?"An image is attached to this row.":"A file is attached to this row."}</span><button type="button" className="btn btn-sm btn-link p-0" onClick={()=>openCustomAttachment(editingValue)}>{column.fieldType==="image"?"Preview image":"Download file"}</button></div>}
          <input
            type="file"
            className="form-control form-control-sm"
            accept={accept}
            disabled={uploading}
            onChange={event=>{
              const selected=event.target.files?.[0];
              event.target.value="";
              if(selected)uploadTableFile(rowKey,column,selected);
            }}
            aria-label={`Upload ${column.fieldType==="image"?"image":"file"} for ${column.label}`}
          />
          <div className="form-text">{column.fieldType==="image"?"JPG, PNG, GIF or WebP · Maximum 10 MB":"PDF or image · Maximum 10 MB"}</div>
          {uploading&&<div className="small text-primary"><span className="spinner-border spinner-border-sm me-2" role="status"></span>Uploading...</div>}
          {editingValue&&!uploading&&<button type="button" className="btn btn-sm btn-outline-danger align-self-start" onClick={()=>saveCustomValue(rowKey,column.key,null)}>Remove attachment</button>}
        </div>
      );
    }
    if(column.fieldType==="textarea")return <textarea {...common} rows={2}/>;
    if(column.fieldType==="reference"){
      const resource=column.dataSource?.resource;
      const resourceMeta=REFERENCE_RESOURCES[resource];
      if(!resourceMeta)return <div className="small text-danger">This column needs a linked-record source. Open Change columns to fix it.</div>;
      const valueField=column.dataSource?.valueField||"_id";
      const labelField=column.dataSource?.labelField||resourceMeta.labelField;
      const query=String(referenceSearchQueries[resource]||"").trim().toLowerCase();
      const records=referenceRecords[resource]||[];
      const filteredRecords=query.length>=2
        ?records.filter(record=>[
          record?.[labelField],
          record?.[column.dataSource?.searchField||resourceMeta.searchField],
          record?.name,
          record?.companyName
        ].some(candidate=>String(candidate??"").toLowerCase().includes(query)))
        :records;
      const selectedValue=String(editingValue??"");
      const hasSelected=filteredRecords.some(record=>String(record?.[valueField]??"")===selectedValue);

      return(
        <div className="dynamic-reference-editor">
          <input
            type="search"
            className="form-control form-control-sm mb-2"
            value={referenceSearchQueries[resource]||""}
            onChange={event=>setReferenceSearchQueries(previous=>({...previous,[resource]:event.target.value}))}
            placeholder={`Search ${resourceMeta.label.toLowerCase()}`}
            aria-label={`Search ${resourceMeta.label.toLowerCase()}`}
            autoComplete="off"
          />
          <select
            className="form-select form-select-sm"
            value={selectedValue}
            onChange={event=>setEditingValue(event.target.value)}
            onBlur={commit}
            onKeyDown={common.onKeyDown}
            autoFocus
          >
            <option value="">Select {resourceMeta.label.toLowerCase().replace(/s$/,"")}</option>
            {selectedValue&&!hasSelected&&<option value={selectedValue}>Current selection</option>}
            {filteredRecords.map(record=>{
              const value=record?.[valueField];
              if(value===undefined||value===null)return null;
              return <option key={String(value)} value={String(value)}>{referenceRecordLabel(resource,record,labelField)||String(value)}</option>;
            })}
            {referenceSearchLoading[resource]&&<option value="" disabled>Searching...</option>}
          </select>
          <div className="form-text">Search by name, then choose a saved record.</div>
        </div>
      );
    }
    if(column.fieldType==="select"||column.fieldType==="multiselect"){
      const multiple=column.fieldType==="multiselect";
      return(
        <select
          {...common}
          multiple={multiple}
          value={multiple?(Array.isArray(editingValue)?editingValue:[]):editingValue??""}
          onChange={event=>{
            if(multiple){
              setEditingValue(Array.from(event.target.selectedOptions).map(option=>option.value));
              return;
            }
            setEditingValue(event.target.value);
          }}
          onBlur={multiple?commit:common.onBlur}
          style={multiple?{minHeight:90}:undefined}
        >
          {!multiple&&<option value="">Select...</option>}
          {column.options.map(option=>{
            const value=typeof option==="object"?option.value:option;
            const label=typeof option==="object"?option.label:option;
            return <option key={String(value)} value={value}>{label}</option>;
          })}
        </select>
      );
    }
    if(column.fieldType==="boolean"){
      return(
        <div className="form-check form-switch mb-0">
          <input
            className="form-check-input"
            type="checkbox"
            autoFocus
            checked={editingValue===true||editingValue==="true"}
            onChange={event=>saveCustomValue(rowKey,column.key,event.target.checked)}
          />
        </div>
      );
    }
    if(column.fieldType==="percentage")return <input {...common} type="number" min="0" max="100" step="0.01"/>;
    if(column.fieldType==="number"||column.fieldType==="currency")return <input {...common} type="number" step={column.fieldType==="currency"?"0.01":"any"}/>;
    if(column.fieldType==="date"||column.fieldType==="datetime"){
      return <input {...common} type={column.fieldType==="date"?"date":"datetime-local"}/>;
    }
    return <input {...common} type="text"/>;
  };

  const renderCustomCell=(column,row,rowIndex)=>{
    const rowKey=String(getRowKey(row,rowIndex));
    const stateKey=customValueKey(rowKey,column.key);
    const value=resolvedValue(column.key,row,rowIndex);
    const isSaving=savingCells.has(stateKey);

    if(column.editable===false){
      return(
        <div className="d-inline-flex align-items-center gap-1 flex-wrap">
          <span className={value===null||value===undefined||value===""?"text-muted":""}>{formatCustomValue(column,value)}</span>
          {["image","file"].includes(column.fieldType)&&value&&<button type="button" className="btn btn-sm btn-link px-1 py-0" onClick={()=>openCustomAttachment(value)}>{column.fieldType==="image"?"Preview":"Download"}</button>}
        </div>
      );
    }

    if(editingCell===stateKey){
      return <div className="dynamic-custom-editor">{renderCustomEditor(rowKey,column)}</div>;
    }

    return(
      <div className="d-inline-flex align-items-center gap-1 flex-wrap">
        <button
          type="button"
          className="dynamic-custom-cell"
          onClick={()=>startEdit(rowKey,column,value)}
          disabled={isSaving}
          aria-busy={isSaving}
          title={isSaving?"Saving this value…":"Click to edit"}
        >
          <span className={value===null||value===undefined||value===""?"text-muted":""}>
            {formatCustomValue(column,value)}
          </span>
          {isSaving
            ? <span className="spinner-border spinner-border-sm ms-2" role="status" aria-label="Saving"></span>
            : <i className="bi bi-pencil-square ms-2 opacity-0 dynamic-custom-edit-icon"></i>
          }
        </button>
        {["image","file"].includes(column.fieldType)&&value&&(
          <button type="button" className="btn btn-sm btn-link px-1 py-0" onClick={()=>openCustomAttachment(value)} title={column.fieldType==="image"?"Preview attached image":"Download attached file"}>
            {column.fieldType==="image"?"Preview":"Download"}
          </button>
        )}
      </div>
    );
  };

  const cellText=(column,row,rowIndex)=>{
    if(column.kind==="custom")return renderCustomCell(column,row,rowIndex);

    if(column.kind==="merged"){
      return column.sourceKeys
        .map(sourceKey=>{
          const value=displayValue(resolvedValue(sourceKey,row,rowIndex));
          const sourceColumn=findBaseColumn(sourceKey);
          if(sourceColumn?.format)return sourceColumn.format(value,row,rowIndex);
          return value;
        })
        .filter(Boolean)
        .join(column.separator??" ");
    }

    const baseColumn=findBaseColumn(column.key);
    if(renderCell)return renderCell(column,row,rowIndex);
    if(baseColumn?.render)return baseColumn.render(row,rowIndex);

    const raw=getValue(row,column.key);
    return baseColumn?.format?baseColumn.format(raw,row,rowIndex):displayValue(raw);
  };

  const toggleColumn=(index)=>{
    setDraft(prev=>{
      const target=prev[index];
      if(!target||target.locked)return prev;
      const visibleCount=prev.filter(column=>column.visible!==false).length;
      if(target.visible!==false&&visibleCount<=1)return prev;
      return prev.map((column,i)=>i===index?{...column,visible:!column.visible}:column);
    });
  };

  const showAll=()=>setDraft(prev=>prev.map(column=>({...column,visible:true})));
  const hideOptional=()=>setDraft(prev=>{
    const next=prev.map(column=>column.locked?{...column,visible:true}:{...column,visible:false});
    const first=next.findIndex(column=>column.visible);
    if(first===-1&&next.length)next[0]={...next[0],visible:true};
    return next;
  });

  const addCustomField=()=>{
    const label=customForm.label.trim();
    const options=customForm.optionsText.split(/\r?\n|,/).map(item=>item.trim()).filter(Boolean);
    if(!allowCustomFields)return;
    if(!label){
      setError("Enter a field name.");
      return;
    }
    if(["select","multiselect"].includes(customForm.fieldType)&&options.length===0){
      setError("Add at least one choice.");
      return;
    }
    if(customForm.fieldType==="reference"&&!REFERENCE_RESOURCES[customForm.referenceResource]){
      setError("Choose a list for this existing-record column.");
      return;
    }
    if(customForm.fieldType==="percentage"&&customForm.defaultValue.trim()!==""&&(!Number.isFinite(Number(customForm.defaultValue))||Number(customForm.defaultValue)<0||Number(customForm.defaultValue)>100)){
      setError("Starting percentage must be between 0 and 100.");
      return;
    }

    const slug=label.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"").slice(0,50)||"field";
    const key=`custom_${slug}_${Date.now()}`;
    const defaultValue=["image","file"].includes(customForm.fieldType)
      ? ""
      : customForm.fieldType==="boolean"
      ? customForm.defaultValue==="true"
      : customForm.fieldType==="percentage"
        ? (customForm.defaultValue.trim()===""?"":Number(customForm.defaultValue))
        : customForm.fieldType==="multiselect"
        ? customForm.defaultValue.split(/\r?\n|,/).map(value=>value.trim()).filter(Boolean)
        : customForm.fieldType==="reference"
          ? ""
          : customForm.defaultValue;
    const referenceMeta=REFERENCE_RESOURCES[customForm.referenceResource];

    setDraft(prev=>[...prev,{
      key,
      label,
      visible:true,
      locked:false,
      custom:true,
      kind:"custom",
      fieldType:customForm.fieldType,
      options:["select","multiselect"].includes(customForm.fieldType)?options.map(value=>({value,label:value})):[],
      defaultValue,
      editable:Boolean(customForm.editable),
      dataSource:customForm.fieldType==="reference"?{
        type:"lookup",
        resource:customForm.referenceResource,
        valueField:"_id",
        labelField:referenceMeta.labelField,
        searchField:referenceMeta.searchField,
        multiple:false
      }:null,
      sourceKeys:[],
      separator:" ",
      order:prev.length
    }].map((column,index)=>({...column,order:index})));

    setError("");
    resetCustomForm();
    setSearchTerm("");
  };

  const addMergedColumn=()=>{
    const label=mergeForm.label.trim();
    const sources=[...new Set(mergeForm.sources.filter(Boolean))];
    if(!label||sources.length<2)return;

    const key=`merged_${Date.now()}`;
    setDraft(prev=>[...prev,{
      key,
      label,
      visible:true,
      locked:false,
      kind:"merged",
      fieldType:"text",
      options:[],
      defaultValue:"",
      sourceKeys:sources,
      separator:mergeForm.separator,
      order:prev.length,
      width:6
    }].map((column,index)=>({...column,order:index})));

    setMergeForm({label:"",sources:[],separator:" - "});
  };

  const removeColumn=index=>{
    setDraft(prev=>{
      const removed=prev[index];
      if(!removed)return prev;

      return prev
        .filter((column,i)=>i!==index)
        .map(column=>{
          if(column.kind!=="merged")return column;
          const sourceKeys=column.sourceKeys.filter(sourceKey=>sourceKey!==removed.key);
          return {...column,sourceKeys};
        })
        .filter(column=>column.kind!=="merged"||column.sourceKeys.length>=2)
        .map((column,i)=>({...column,order:i}));
    });
  };

  const saveSettings=async()=>{
    try{
      setSaving(true);
      setError("");

      const payload={columns:draft.map((column,index)=>({
        ...column,
        order:index
      }))};

      const response=await axios.put(
        `${apiBase}/api/table-config/${encodeURIComponent(tableKey)}`,
        payload,
        authConfig()
      );

      const savedDraft=mergeSavedColumns(columnsRef.current,response.data?.columns);
      setDraft(savedDraft);
      setSavedDraftSignature(JSON.stringify(savedDraft));
      setShowSettings(false);
    }catch(saveError){
      setError(saveError.response?.data?.message||"Unable to save table settings.");
    }finally{
      setSaving(false);
    }
  };

  const resetSettings=async()=>{
    const customFieldCount=draft.filter(column=>column.kind==="custom").length;
    const warning=customFieldCount
      ? `Reset this list to its original columns? This will remove ${customFieldCount} custom column${customFieldCount===1?"":"s"} from this layout. Their saved values will be kept safely, not deleted.`
      : "Reset this list's columns and visibility to the original defaults?";
    if(!window.confirm(warning))return;

    try{
      setSaving(true);
      await axios.delete(`${apiBase}/api/table-config/${encodeURIComponent(tableKey)}`,authConfig());
      const defaults=cloneColumns(columnsRef.current);
      setDraft(defaults);
      setSavedDraftSignature(JSON.stringify(defaults));
      setCustomValues({});
      setError("");
      setShowSettings(false);
    }catch(resetError){
      setError(resetError.response?.data?.message||"Unable to reset table settings.");
    }finally{
      setSaving(false);
    }
  };

  const openSettings=()=>{
    setSearchTerm("");
    setError("");
    setShowSettings(true);
  };

  const requestCloseSettings=()=>{
    const hasUnsavedChanges=JSON.stringify(draft)!==savedDraftSignature;
    if(hasUnsavedChanges&&!window.confirm("Discard the unsaved list changes? Your saved layout will stay unchanged."))return;
    if(hasUnsavedChanges){
      setDraft(JSON.parse(savedDraftSignature));
    }
    setShowSettings(false);
    setSearchTerm("");
  };

  const visibleSelection=getVisibleSelectionState(rows,selectedIds,getRowKey);
  const visibleSelectedCount=visibleSelection.selectedCount;
  const allSelected=visibleSelection.allSelected;

  useEffect(()=>{
    [headerSelectAllRef.current,mobileSelectAllRef.current].forEach(input=>{
      if(input)input.indeterminate=visibleSelection.partiallySelected;
    });
  },[visibleSelection.partiallySelected]);

  return(
    <>
      <div className="dynamic-table-toolbar d-flex justify-content-between align-items-center gap-2 mb-2">
        {selectable&&mobileCardView&&(
          <div className="dynamic-table-mobile-selection">
            <label>
              <input
                ref={mobileSelectAllRef}
                type="checkbox"
                checked={allSelected}
                onChange={onToggleAll}
                disabled={!rows.length||loading}
                aria-label={"Select all "+rows.length+" visible rows"}
              />
              <span>Select all {rows.length} visible</span>
            </label>
            <span aria-live="polite">{visibleSelectedCount} selected</span>
          </div>
        )}
        <div className="ms-auto">
          <button
            type="button"
            className="btn btn-outline-primary btn-sm d-inline-flex align-items-center gap-2"
            onClick={openSettings}
            disabled={loadingConfig}
          >
            <i className="bi bi-sliders2"></i>
            Change columns
          </button>
        </div>
      </div>

      {error&&<div className="alert alert-warning py-2">{error}</div>}

      <div className={`${wrapperClassName}${mobileCardView?" dynamic-table-mobile-cards":""}`}>
        <table className={className}>
          <thead className="table-light">
            <tr>
              {selectable&&(
                <th scope="col" style={{width:50}}>
                  <input
                    ref={headerSelectAllRef}
                    type="checkbox"
                    checked={allSelected}
                    onChange={onToggleAll}
                    disabled={!rows.length||loading}
                    aria-label={"Select all "+rows.length+" visible rows"}
                  />
                </th>
              )}
              {visibleColumns.map(column=>(
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={onSort&&sortKey===column.key?(sortDirection==="asc"?"ascending":"descending"):undefined}
                  style={column.width?{width:`${(column.width/12)*100}%`}:undefined}
                >
                  {onSort?(
                    <button
                      type="button"
                      className="dynamic-table-sort-button"
                      onClick={()=>onSort(column.key)}
                      aria-label={getDynamicTableSortLabel(column.label,column.key,sortKey,sortDirection)}
                    >
                      <span>{column.label}</span>
                      {sortKey===column.key&&(
                        <span className="dynamic-table-sort-indicator" aria-hidden="true">
                          {sortDirection==="asc"?"↑":"↓"}
                        </span>
                      )}
                    </button>
                  ):<span>{column.label}</span>}
                </th>
              ))}
              {actionColumn&&<th className="text-end">{actionColumn.label||"Actions"}</th>}
            </tr>
          </thead>
          <tbody>
            {loading?(
              <tr className="dynamic-table-empty-row">
                <td colSpan={(selectable?1:0)+visibleColumns.length+(actionColumn?1:0)} className="text-center py-5">
                  <span className="spinner-border spinner-border-sm me-2"/>Loading...
                </td>
              </tr>
            ):rows.length===0?(
              <tr className="dynamic-table-empty-row">
                <td colSpan={(selectable?1:0)+visibleColumns.length+(actionColumn?1:0)} className="text-center py-5 text-muted">{emptyText}</td>
              </tr>
            ):(
              rows.map((row,index)=>(
                <tr key={getRowKey(row,index)} className={rowClassName?.(row,index)||""}>
                  {selectable&&(
                    <td className="dynamic-table-select-cell" data-label="Select">
                      <label className="dynamic-table-mobile-row-select">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(String(getRowKey(row,index)))}
                          onChange={()=>onToggleRow?.(String(getRowKey(row,index)))}
                          aria-label={`Select ${mobilePrimaryColumnKey
                            ?displayValue(getValue(row,mobilePrimaryColumnKey))||`row ${index+1}`
                            :`row ${index+1}`}`}
                        />
                      </label>
                    </td>
                  )}
                  {visibleColumns.map(column=>(
                    <td
                      key={column.key}
                      data-label={column.label}
                      data-primary={column.key===(mobilePrimaryColumnKey||visibleColumns[0]?.key)?"true":undefined}
                      style={column.width?{width:`${(column.width/12)*100}%`}:undefined}
                    >
                      {cellText(column,row,index)}
                    </td>
                  ))}
                  {actionColumn&&<td className="text-end dynamic-table-actions-cell" data-label={actionColumn.label||"Actions"}>{actionColumn.render(row,index)}</td>}
                </tr>
              ))
            )}
          </tbody>
          {footer&&(
            <tfoot>
              {footer({
                visibleColumns,
                visibleColumnCount:visibleColumns.length+(selectable?1:0)+(actionColumn?1:0),
                hasSelection:Boolean(selectable),
                hasActions:Boolean(actionColumn)
              })}
            </tfoot>
          )}
        </table>
      </div>

      {attachmentPreview&&(
        <div className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3" style={{background:"rgba(0,0,0,.65)",zIndex:1600}} onMouseDown={event=>{if(event.target===event.currentTarget)setAttachmentPreview(null);}}>
          <section className="bg-white rounded shadow p-3" style={{width:"min(900px,96vw)",maxHeight:"94vh",overflow:"auto"}} role="dialog" aria-modal="true" aria-label="Attached image preview">
            <div className="d-flex justify-content-between align-items-center gap-3 mb-3">
              <strong className="text-break">{attachmentPreview.name}</strong>
              <button type="button" className="btn btn-light border rounded-circle" onClick={()=>setAttachmentPreview(null)} aria-label="Close image preview"><i className="bi bi-x-lg"></i></button>
            </div>
            <img src={attachmentPreview.url} alt={attachmentPreview.name} className="d-block mx-auto" style={{maxWidth:"100%",maxHeight:"78vh",objectFit:"contain"}}/>
          </section>
        </div>
      )}

      {showSettings&&(
        <div className="dynamic-settings-overlay" onMouseDown={event=>{
          if(event.target===event.currentTarget)requestCloseSettings();
        }}>
          <section className="dynamic-settings-drawer dynamic-table-builder" role="dialog" aria-modal="true" aria-label="Customize table">
            <header className="dynamic-table-builder-header">
              <div className="min-w-0">
                <div className="dynamic-table-builder-kicker"><i className="bi bi-layout-three-columns me-1"></i>LIST OPTIONS</div>
                <h5 className="mb-1">Choose what this list shows</h5>
                <p className="mb-0">Show, hide, rename and move columns. These changes affect only your view of the list.</p>
              </div>
              <button type="button" className="btn btn-light border rounded-circle" onClick={requestCloseSettings} aria-label="Close table customization">
                <i className="bi bi-x-lg"></i>
              </button>
            </header>

            <div className="dynamic-settings-drawer-body">
              {error&&<div className="alert alert-danger py-2">{error}</div>}

              <div className="dynamic-table-builder-summary">
                <div>
                  <strong>{visibleColumns.length}</strong> of {draft.length} columns are visible
                  <div className="small text-secondary">Choose the columns people need for their daily work.</div>
                </div>
                <div className="d-flex flex-wrap gap-2 justify-content-end">
                  <button type="button" className="btn btn-sm btn-light border" onClick={showAll}><i className="bi bi-eye me-1"></i>Show all</button>
                  <button type="button" className="btn btn-sm btn-light border" onClick={hideOptional}>Hide extra columns</button>
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={()=>setShowColumnDetails(value=>!value)}><i className="bi bi-sliders2 me-1"></i>{showColumnDetails?"Hide extra settings":"More settings"}</button>
                </div>
              </div>

              <div className="dynamic-settings-section">
                <div className="dynamic-settings-section-title">
                  <div>
                    <div className="fw-semibold">Columns</div>
                    <div className="small text-secondary">Drag the handle to move a column. Edit the name or size directly.</div>
                  </div>
                </div>

                <div className="d-flex gap-2 mb-3">
                  <div className="input-group">
                    <span className="input-group-text bg-white"><i className="bi bi-search"></i></span>
                    <input className="form-control" value={searchTerm} onChange={event=>setSearchTerm(event.target.value)} placeholder="Find a column"/>
                  </div>
                </div>

                <div className="dynamic-simple-column-list">
                  {filteredDraft.length===0?(
                    <div className="text-center text-secondary py-4">No columns match your search.</div>
                  ):filteredDraft.map(column=>{
                    const index=draft.findIndex(item=>item.key===column.key);
                    return(
                      <div
                        key={column.key}
                        className={`dynamic-simple-column dynamic-table-builder-row ${column.visible!==false?"is-visible":"is-hidden"} ${draggedColumnKey===column.key?"is-dragging ":""}${dropTargetColumnKey===column.key&&draggedColumnKey!==column.key?"is-drop-target":""}`}
                        onDragOver={event=>{if(draggedColumnKey&&draggedColumnKey!==column.key){event.preventDefault();setDropTargetColumnKey(column.key);}}}
                        onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget))setDropTargetColumnKey(current=>current===column.key?null:current);}}
                        onDrop={event=>{
                          event.preventDefault();
                          if(!draggedColumnKey||draggedColumnKey===column.key){setDropTargetColumnKey(null);return;}
                          setDraft(prev=>{
                            const sourceIndex=prev.findIndex(item=>item.key===draggedColumnKey);
                            const targetIndex=prev.findIndex(item=>item.key===column.key);
                            if(sourceIndex<0||targetIndex<0)return prev;
                            const next=prev.slice();
                            const [moved]=next.splice(sourceIndex,1);
                            next.splice(targetIndex,0,moved);
                            return next.map((item,itemIndex)=>({...item,order:itemIndex}));
                          });
                          setDraggedColumnKey(null);
                          setDropTargetColumnKey(null);
                        }}
                        onDragEnd={()=>{setDraggedColumnKey(null);setDropTargetColumnKey(null);}}
                      >
                        <span
                          className="dynamic-column-drag-handle"
                          draggable={!column.locked}
                          onDragStart={event=>{event.stopPropagation();if(column.locked){event.preventDefault();return;}event.dataTransfer?.setData("text/plain",column.key);if(event.dataTransfer)event.dataTransfer.effectAllowed="move";setDraggedColumnKey(column.key);setDropTargetColumnKey(null);}}
                          onDragEnd={()=>{setDraggedColumnKey(null);setDropTargetColumnKey(null);}}
                          title={column.locked?"This column cannot be moved":"Drag this handle to move the column"}
                        >
                          <i className="bi bi-grip-vertical"></i>
                        </span>

                        <div className="flex-grow-1 min-w-0">
                          <div className="d-flex align-items-center gap-2">
                            {column.kind!=="field"&&<span className="badge bg-light text-dark border">{column.kind==="custom"?"Custom":"Combined"}</span>}
                            <input
                              className="form-control form-control-sm dynamic-column-name-input"
                              value={column.label}
                              disabled={column.locked}
                              onChange={event=>setDraft(prev=>prev.map((item,itemIndex)=>itemIndex===index?{...item,label:event.target.value}:item))}
                            />
                          </div>
                          <div className="small text-secondary mt-1">
                            {column.kind==="merged"?"Combines other columns":column.kind==="custom"?fieldTypeLabel(column.fieldType):"Existing column"}
                            {column.locked?" · Always shown":""}
                          </div>
                        </div>

                        {showColumnDetails&&(
                        <div className="dynamic-table-builder-width">
                          <select
                            className="form-select form-select-sm"
                            value={Math.min(12,Math.max(0,Number(column.width)||0))}
                            onChange={event=>setDraft(prev=>prev.map((item,itemIndex)=>itemIndex===index?{...item,width:Number(event.target.value)}:item))}
                            aria-label={`Width for ${column.label}`}
                          >
                            <option value="0">Automatic width</option><option value="3">25% width</option>
                            <option value="4">33% width</option>
                            <option value="6">50% width</option>
                            <option value="8">67% width</option>
                            <option value="9">75% width</option>
                            <option value="12">100% width</option>
                          </select>
                        </div>

                        )}
                        <button
                          type="button"
                          className={`btn btn-sm dynamic-visibility-btn ${column.visible!==false?"is-visible":"is-hidden"}`}
                          disabled={column.locked}
                          onClick={()=>toggleColumn(index)}
                          title={column.visible!==false?"Hide column":"Show column"}
                        >
                          <i className={`bi ${column.visible!==false?"bi-eye":"bi-eye-slash"}`}></i>
                          <span>{column.visible!==false?"Shown":"Hidden"}</span>
                        </button>

                        {column.kind==="custom"&&(
                          <>
                            <button
                              type="button"
                              className={`btn btn-sm ${column.editable!==false?"btn-outline-primary":"btn-outline-secondary"} dynamic-mini-btn`}
                              onClick={()=>setDraft(prev=>prev.map((item,itemIndex)=>itemIndex===index?{...item,editable:item.editable===false}:item))}
                              title={column.editable!==false?"Make this column read only":"Allow editing this column"}
                            >
                              {column.editable!==false?"Editable":"Read only"}
                            </button>
                            <button type="button" className="btn btn-sm btn-outline-danger dynamic-mini-btn" onClick={()=>removeColumn(index)} title="Remove custom column">
                              <i className="bi bi-trash"></i>
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {allowCustomFields&&(
              <details className="dynamic-builder-details">
                <summary><i className="bi bi-plus-lg me-2"></i>Add a new column</summary>
                <div className="dynamic-builder-details-body">
                  <div className="small text-secondary mb-3">Use this for information that is not already in the table.</div>
                  <div className="row g-3">
                    <div className="col-md-6">
                      <label className="form-label">Column name</label>
                      <input className="form-control" value={customForm.label} onChange={event=>setCustomForm(prev=>({...prev,label:event.target.value}))} placeholder="Example: Sales person"/>
                    </div>
                    <div className="col-md-6">
                      <label className="form-label">What kind of information?</label>
                      <select className="form-select" value={customForm.fieldType} onChange={event=>setCustomForm(prev=>({...prev,fieldType:event.target.value,defaultValue:"",optionsText:""}))}>
                        {FIELD_TYPES.map(type=><option key={type.value} value={type.value}>{type.label}</option>)}
                      </select>
                    </div>
                    {customForm.fieldType==="reference" ? (
                      <div className="col-md-6">
                        <label className="form-label">Choose which list to link</label>
                        <select
                          className="form-select"
                          value={customForm.referenceResource}
                          onChange={event=>setCustomForm(previous=>({...previous,referenceResource:event.target.value}))}
                        >
                          {Object.entries(REFERENCE_RESOURCES).map(([key,meta])=>(
                            <option key={key} value={key}>{meta.label}</option>
                          ))}
                        </select>
                        <div className="form-text">Each row can link to a saved record from this list.</div>
                      </div>
                    ) : ["select","multiselect"].includes(customForm.fieldType) ? (
                      <div className="col-12">
                        <label className="form-label">Choices</label>
                        <textarea className="form-control" rows={2} value={customForm.optionsText} onChange={event=>setCustomForm(prev=>({...prev,optionsText:event.target.value}))} placeholder="One choice per line"/>
                      </div>
                    ) : ["image","file"].includes(customForm.fieldType) ? (
                      <div className="col-12"><div className="small text-secondary">Each row can have its own private attachment. Files are limited to 10 MB.</div></div>
                    ) : (
                      <div className="col-md-6">
                        <label className="form-label">Starting value <span className="text-secondary">(optional)</span></label>
                        <input className="form-control" type={customForm.fieldType==="percentage"?"number":"text"} min={customForm.fieldType==="percentage"?0:undefined} max={customForm.fieldType==="percentage"?100:undefined} step={customForm.fieldType==="percentage"?"0.01":undefined} value={customForm.defaultValue} onChange={event=>setCustomForm(prev=>({...prev,defaultValue:event.target.value}))} placeholder="Leave blank for none"/>
                      </div>
                    )}
                    <div className="col-12">
                      <div className="form-check form-switch">
                        <input className="form-check-input" type="checkbox" checked={customForm.editable} onChange={event=>setCustomForm(prev=>({...prev,editable:event.target.checked}))}/>
                        <label className="form-check-label">People can edit this column directly</label>
                      </div>
                    </div>
                  </div>
                  <button type="button" className="btn btn-primary mt-3" onClick={addCustomField} disabled={!customForm.label.trim()}>Add column</button>
                </div>
              </details>
              )}

              <details className="dynamic-builder-details">
                <summary><i className="bi bi-link-45deg me-2"></i>Combine existing columns</summary>
                <div className="dynamic-builder-details-body">
                  <div className="small text-secondary mb-3">Example: Company + City can become one “Customer location” column.</div>
                  <div className="row g-3">
                    <div className="col-md-5">
                      <label className="form-label">New column name</label>
                      <input className="form-control" value={mergeForm.label} onChange={event=>setMergeForm(prev=>({...prev,label:event.target.value}))} placeholder="Customer location"/>
                    </div>
                    <div className="col-md-7">
                      <label className="form-label">Choose columns</label>
                      <div className="dynamic-merge-checklist">
                        {mergeSources.map(column=>(
                          <label key={column.key} className="dynamic-merge-option">
                            <input
                              type="checkbox"
                              checked={mergeForm.sources.includes(column.key)}
                              onChange={event=>setMergeForm(prev=>({
                                ...prev,
                                sources:event.target.checked
                                  ? [...prev.sources,column.key]
                                  : prev.sources.filter(key=>key!==column.key)
                              }))}
                            />
                            <span>{column.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="col-md-5">
                      <label className="form-label">Separator</label>
                      <input className="form-control" value={mergeForm.separator} onChange={event=>setMergeForm(prev=>({...prev,separator:event.target.value}))} placeholder="Example:  - "/>
                    </div>
                  </div>
                  <button type="button" className="btn btn-light border mt-3" onClick={addMergedColumn} disabled={mergeForm.sources.length<2||!mergeForm.label.trim()}>Combine columns</button>
                </div>
              </details>
            </div>

            <footer className="dynamic-settings-drawer-footer">
              <button type="button" className="btn btn-outline-danger" onClick={resetSettings} disabled={saving}>Reset to default</button>
              <div className="ms-auto d-flex gap-2">
                <button type="button" className="btn btn-light border" onClick={requestCloseSettings} disabled={saving}>Cancel</button>
                <button type="button" className="btn btn-primary px-4" onClick={saveSettings} disabled={saving||loadingConfig}>
                  {saving?<><span className="spinner-border spinner-border-sm me-2"></span>Saving</>:"Save changes"}
                </button>
              </div>
            </footer>
          </section>
        </div>
      )}

    </>
  );
}
