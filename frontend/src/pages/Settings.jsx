import React,{lazy,Suspense,useEffect,useMemo,useState} from "react";
import {useNavigate,useSearchParams} from "react-router-dom";
import axios from "axios";
import {
  MODULE_CATALOG,
  FORM_CATALOG,
  TABLE_CATALOG,
  WORKFLOW_RESOURCES,
  WORKFLOW_EVENTS,
  WORKFLOW_OPERATORS,
  WORKFLOW_FORM_KEYS,
  workflowFieldsFor,
  workflowActionFieldsFor
} from "../config/noCodeCatalog";
import {useSoftwareConfiguration} from "../hooks/useSoftwareConfiguration";
import {buildInvoiceDesignDraft,getInvoiceBackgroundResourcesToDiscard,getInvoiceBuilderCloseAction,hasUnsavedInvoiceDesignChanges,restoreSavedInvoiceDesign,snapshotInvoiceDesign} from "../utils/invoiceDesignDraft";
const InvoicePrintBuilder=lazy(()=>import("../components/InvoicePrintBuilder"));

const apiBase=(import.meta.env.VITE_API_URL||"http://localhost:5000").replace(/\/$/,"");
const auth=()=>({headers:{"x-auth-token":localStorage.getItem("token")||""}});

async function discardUnusedInvoiceDesignBackgroundResources(sourceDesign,retainedDesign){
  const resources=getInvoiceBackgroundResourcesToDiscard(sourceDesign,retainedDesign);
  await Promise.all(resources.map(async backgroundUrl=>{
    try{
      await axios.post(apiBase+"/api/invoice-config/background-discard",{backgroundUrl},auth());
    }catch(error){
      if(error.response?.status!==409){
        console.warn("Unable to clean up an unused invoice design file:",error.response?.data?.message||error.message);
      }
    }
  }));
}


const defaultWorkflow={
  name:"",
  active:true,
  trigger:{event:"record_updated",resource:"orders"},
  matchMode:"all",
  conditions:[],
  actions:[]
};

const workflowResourceLabel=key=>{
  const item=WORKFLOW_RESOURCES.find(resource=>resource.key===key);
  return item?.label||key||"Record";
};

const workflowEventLabel=key=>{
  const item=WORKFLOW_EVENTS.find(event=>event.key===key);
  return item?.label||key||"Changed";
};
const WORKFLOW_AUTOMATION_FIELD_TYPES=new Set(["text","textarea","number","currency","percentage","date","datetime","select","boolean","email","phone","url"]);
const workflowOptionsForField=field=>{
 if(field?.fieldType==="boolean")return [{value:"true",label:"Yes"},{value:"false",label:"No"}];
 if(!Array.isArray(field?.options))return [];
 return field.options.map(option=>{
  if(option&&typeof option==="object"){
   const value=String(option.value??option.label??"");
   return {value,label:String(option.label??option.value??"")};
  }
  const value=String(option??"");
  return {value,label:value};
 }).filter(option=>option.value);
};
const workflowActionValueForField=(field,value)=>{
 if(value==="")return "";
 if(field?.fieldType==="boolean")return value===true||value==="true";
 if(["number","currency","percentage"].includes(field?.fieldType)){
  const number=Number(value);
  return Number.isFinite(number)?number:value;
 }
 return String(value);
};
const workflowSelectValue=(value,field)=>field?.fieldType==="boolean"&&typeof value==="boolean"?String(value):value??"";
const workflowInputTypeForField=field=>{
 switch(field?.fieldType){
  case "number":case "currency":case "percentage":return "number";
  case "date":return "date";
  case "datetime":return "datetime-local";
  case "email":return "email";
  case "phone":return "tel";
  case "url":return "url";
  default:return "text";
 }
};



const FINANCIAL_INPUT_GROUPS=[
  {title:"Profit & loss",fields:[
    ["depreciation","Depreciation"],
    ["amortization","Amortization"],
    ["interestExpense","Interest / finance cost"],
    ["incomeTax","Income tax"],
    ["otherIncome","Other income"],
    ["otherExpenses","Other expenses"],
    ["rAndD","R&D expense"],
    ["sellingExpenses","Selling expenses"],
    ["administrativeExpenses","Administrative expenses"]
  ]},
  {title:"Balance sheet",fields:[
    ["equity","Equity / net worth"],
    ["averageEquity","Average equity"],
    ["totalAssets","Total assets"],
    ["averageAssets","Average assets"],
    ["currentAssets","Current assets"],
    ["currentLiabilities","Current liabilities"],
    ["cash","Cash & cash equivalents"],
    ["accountsReceivable","Accounts receivable"],
    ["averageReceivables","Average receivables"],
    ["inventory","Inventory"],
    ["averageInventory","Average inventory"],
    ["accountsPayable","Accounts payable"],
    ["averagePayables","Average payables"],
    ["debt","Total debt"],
    ["principalRepayments","Principal repayments"]
  ]},
  {title:"Shares & market",fields:[
    ["weightedAverageShares","Weighted average shares"],
    ["sharesOutstanding","Shares outstanding"],
    ["marketPricePerShare","Market price per share"],
    ["dividends","Dividends"]
  ]},
  {title:"Cash flow & unit economics",fields:[
    ["capitalExpenditure","CAPEX"],
    ["operatingCashFlow","Operating cash flow"],
    ["investingCashFlow","Investing cash flow"],
    ["financingCashFlow","Financing cash flow"],
    ["variableCosts","Variable costs"],
    ["fixedOperatingCosts","Fixed operating costs"]
  ]},
  {title:"Tax & return assumptions",fields:[
    ["wacc","WACC"],
    ["taxRate","Tax rate"]
  ]}
];

export default function Settings(){
  const navigate=useNavigate();
  const [searchParams]=useSearchParams();
  const {
    configuration,
    loading,
    saving,
    error:configurationError,
    setError:setConfigurationError,
    save:saveConfiguration,
    reset:resetConfiguration
  }=useSoftwareConfiguration();

  const [section,setSection]=useState("home");
  const [navigationDraft,setNavigationDraft]=useState([]);
  const [dragKey,setDragKey]=useState(null);
  const [navigationDropTarget,setNavigationDropTarget]=useState(null);
  const [recentlyMovedNavigationKey,setRecentlyMovedNavigationKey]=useState(null);
  const navigationPointerDragRef=React.useRef(null);
  const [workflows,setWorkflows]=useState([]);
  const [workflow,setWorkflow]=useState(defaultWorkflow);
  const [workflowSaving,setWorkflowSaving]=useState(false);
  const [workflowError,setWorkflowError]=useState("");
  const [workflowLoading,setWorkflowLoading]=useState(true);
  const [workflowCustomFields,setWorkflowCustomFields]=useState([]);
  const [workflowCustomFieldsLoading,setWorkflowCustomFieldsLoading]=useState(false);
  const [workflowFieldError,setWorkflowFieldError]=useState("");
  const [invoiceConfig,setInvoiceConfig]=useState(null);
  const [invoiceLoading,setInvoiceLoading]=useState(true);
  const [invoiceSaving,setInvoiceSaving]=useState(false);
  const [invoiceError,setInvoiceError]=useState("");
  const [invoiceBuilderOpen,setInvoiceBuilderOpen]=useState(false);
  const [invoiceDiscardPending,setInvoiceDiscardPending]=useState(false);
  const invoiceSavedDesignRef=React.useRef(null);
  const invoiceDiscardDialogRef=React.useRef(null);
  const invoiceBuilderBackButtonRef=React.useRef(null);
  const invoiceBuilderLaunchButtonRef=React.useRef(null);
  const invoiceBuilderWasOpenRef=React.useRef(false);
  const invoiceDiscardWasPendingRef=React.useRef(false);
  const [invoiceDragKey,setInvoiceDragKey]=useState(null);
  const [reportConfig,setReportConfig]=useState(null);
  const [reportLoading,setReportLoading]=useState(true);
  const [reportSaving,setReportSaving]=useState(false);
  const [reportError,setReportError]=useState("");
  const [reportDragKey,setReportDragKey]=useState(null);
  const [dashboardConfig,setDashboardConfig]=useState(null);
  const [dashboardLoading,setDashboardLoading]=useState(true);
  const [dashboardSaving,setDashboardSaving]=useState(false);
  const [dashboardError,setDashboardError]=useState("");
  const [dashboardDragKey,setDashboardDragKey]=useState(null);

  useEffect(()=>{
    if(!recentlyMovedNavigationKey)return undefined;
    const timer=window.setTimeout(()=>setRecentlyMovedNavigationKey(null),600);
    return()=>window.clearTimeout(timer);
  },[recentlyMovedNavigationKey]);

  useEffect(()=>{
    if(searchParams.get("section")==="navigation")setSection("navigation");
  },[searchParams]);

  useEffect(()=>{
    if(configuration?.navigation){
      const legacyDefaultLabels={orders:"Bills",clients:"Clients"};
      const savedNavigation=configuration.navigation.slice().sort((a,b)=>a.order-b.order).map(item=>{
        const fallback=MODULE_CATALOG.find(module=>module.key===item.key);
        const savedLabel=String(item.label||"").trim();
        const isOldDefault=savedLabel&&savedLabel===legacyDefaultLabels[item.key];
        return {...item,label:!savedLabel||isOldDefault?(fallback?.label||item.label):savedLabel};
      });
      const organizationProfile=MODULE_CATALOG.find(module=>module.key==="organization-profile");
      if(organizationProfile&&!configuration.navigation.some(item=>item.key==="organization-profile")){
        savedNavigation.push({...organizationProfile,visible:true,order:savedNavigation.length});
      }
      setNavigationDraft(savedNavigation);
    }
  },[configuration]);

  const currentModuleMap=useMemo(
    ()=>new Map(MODULE_CATALOG.map(item=>[item.key,item])),
    []
  );

  const loadWorkflows=async()=>{
    try{
      setWorkflowLoading(true);
      const response=await axios.get(apiBase+"/api/workflows",auth());
      setWorkflows(response.data?.workflows||[]);
    }catch(loadError){
      setWorkflowError(loadError.response?.data?.message||"Unable to load workflows.");
    }finally{setWorkflowLoading(false);}
  };

  useEffect(()=>{loadWorkflows();},[]);
  useEffect(()=>{
   const formKey=WORKFLOW_FORM_KEYS[workflow.trigger.resource];
   let current=true;
   setWorkflowCustomFields([]);
   setWorkflowFieldError("");
   if(!formKey){setWorkflowCustomFieldsLoading(false);return ()=>{current=false;};}
   const loadFields=async()=>{
    try{
     setWorkflowCustomFieldsLoading(true);
     const response=await axios.get(apiBase+"/api/form-config/"+encodeURIComponent(formKey),auth());
     const fields=Array.isArray(response.data?.fields)?response.data.fields:[];
     const eligible=fields.filter(field=>field?.custom===true&&field?.visible!==false&&
      typeof field?.key==="string"&&field.key.startsWith("custom_")&&WORKFLOW_AUTOMATION_FIELD_TYPES.has(field.fieldType));
     if(current)setWorkflowCustomFields(eligible);
    }catch(loadError){
     if(current)setWorkflowFieldError(loadError.response?.data?.message||"Extra form fields could not be loaded. Built-in fields are still available.");
    }finally{if(current)setWorkflowCustomFieldsLoading(false);}
   };
   loadFields();
   return ()=>{current=false;};
  },[workflow.trigger.resource]);

  const loadInvoiceConfig=async()=>{
    try{
      setInvoiceLoading(true);
      setInvoiceError("");
      const response=await axios.get(apiBase+"/api/invoice-config",auth());
      const loadedConfig=response.data||null;
      invoiceSavedDesignRef.current=snapshotInvoiceDesign(loadedConfig?.design);
      setInvoiceConfig(loadedConfig);
    }catch(loadError){
      setInvoiceError(loadError.response?.data?.message||"Unable to load invoice settings.");
    }finally{setInvoiceLoading(false);}
  };

  useEffect(()=>{loadInvoiceConfig();},[]);

  const loadReportConfig=async()=>{
    try{
      setReportLoading(true);
      setReportError("");
      const response=await axios.get(apiBase+"/api/report-config",auth());
      setReportConfig(response.data||null);
    }catch(loadError){
      setReportError(loadError.response?.data?.message||"Unable to load report settings.");
    }finally{setReportLoading(false);}
  };

  useEffect(()=>{loadReportConfig();},[]);

  const loadDashboardConfig=async()=>{
    try{
      setDashboardLoading(true);
      setDashboardError("");
      const response=await axios.get(apiBase+"/api/dashboard-config",auth());
      setDashboardConfig(response.data||null);
    }catch(loadError){
      setDashboardError(loadError.response?.data?.message||"Unable to load dashboard settings.");
    }finally{setDashboardLoading(false);}
  };

  useEffect(()=>{loadDashboardConfig();},[]);

  const updateDashboardWidget=(key,patch)=>{
    setDashboardConfig(prev=>({...prev,widgets:(prev?.widgets||[]).map(widget=>widget.key===key?{...widget,...patch}:widget)}));
  };

  const moveDashboardWidget=(source,target)=>{
    if(!source||!target||source===target)return;
    setDashboardConfig(prev=>{
      const widgets=(prev?.widgets||[]).slice().sort((a,b)=>a.order-b.order);
      const sourceIndex=widgets.findIndex(item=>item.key===source);
      const targetIndex=widgets.findIndex(item=>item.key===target);
      if(sourceIndex<0||targetIndex<0)return prev;
      const next=widgets.slice();
      const [moved]=next.splice(sourceIndex,1);
      next.splice(targetIndex,0,moved);
      return {...prev,widgets:next.map((item,index)=>({...item,order:index}))};
    });
  };

  const saveDashboardConfig=async()=>{
    try{
      setDashboardSaving(true);
      setDashboardError("");
      const response=await axios.put(apiBase+"/api/dashboard-config",{widgets:(dashboardConfig?.widgets||[]).map((item,index)=>({...item,order:index}))},auth());
      setDashboardConfig(response.data||dashboardConfig);
    }catch(saveError){
      setDashboardError(saveError.response?.data?.message||"Unable to save dashboard settings.");
    }finally{setDashboardSaving(false);}
  };

  const resetDashboardConfig=async()=>{
    try{
      setDashboardSaving(true);
      setDashboardError("");
      const response=await axios.post(apiBase+"/api/dashboard-config/reset",{},auth());
      setDashboardConfig(response.data||null);
    }catch(resetError){
      setDashboardError(resetError.response?.data?.message||"Unable to reset dashboard settings.");
    }finally{setDashboardSaving(false);}
  };

  const updateFinancialInput=(key,value)=>{
    setReportConfig(prev=>({...prev,financialInputs:{...(prev?.financialInputs||{}),[key]:value}}));
  };

  const updateReportWidget=(key,patch)=>{
    setReportConfig(prev=>({...prev,widgets:(prev?.widgets||[]).map(widget=>widget.key===key?{...widget,...patch}:widget)}));
  };

  const moveReportWidget=(source,target)=>{
    if(!source||!target||source===target)return;
    setReportConfig(prev=>{
      const widgets=(prev?.widgets||[]).slice().sort((a,b)=>a.order-b.order);
      const sourceIndex=widgets.findIndex(item=>item.key===source);
      const targetIndex=widgets.findIndex(item=>item.key===target);
      if(sourceIndex<0||targetIndex<0)return prev;
      const next=widgets.slice();
      const [moved]=next.splice(sourceIndex,1);
      next.splice(targetIndex,0,moved);
      return {...prev,widgets:next.map((item,index)=>({...item,order:index}))};
    });
  };

  const saveReportConfig=async()=>{
    try{
      setReportSaving(true);
      setReportError("");
      const response=await axios.put(apiBase+"/api/report-config",{widgets:(reportConfig?.widgets||[]).map((item,index)=>({...item,order:index})),financialInputs:reportConfig?.financialInputs||{}},auth());
      setReportConfig(response.data||reportConfig);
    }catch(saveError){
      setReportError(saveError.response?.data?.message||"Unable to save report settings.");
    }finally{setReportSaving(false);}
  };

  const resetReportConfig=async()=>{
    try{
      setReportSaving(true);
      setReportError("");
      const response=await axios.post(apiBase+"/api/report-config/reset",{},auth());
      setReportConfig(response.data||null);
    }catch(resetError){
      setReportError(resetError.response?.data?.message||"Unable to reset report settings.");
    }finally{setReportSaving(false);}
  };

  const updateInvoiceSection=(section,patch)=>{
    setInvoiceConfig(prev=>({...prev,[section]:{...(prev?.[section]||{}),...patch}}));
  };

  const saveInvoiceConfig=async()=>{
    try{
      setInvoiceSaving(true);
      setInvoiceError("");
      const previousSavedDesign=invoiceSavedDesignRef.current;
      const response=await axios.put(apiBase+"/api/invoice-config",invoiceConfig,auth());
      const savedConfig=response.data||invoiceConfig;
      await discardUnusedInvoiceDesignBackgroundResources(previousSavedDesign,savedConfig?.design);
      invoiceSavedDesignRef.current=snapshotInvoiceDesign(savedConfig?.design);
      setInvoiceConfig(savedConfig);
      return true;
    }catch(saveError){
      setInvoiceError(saveError.response?.data?.message||"Unable to save invoice settings.");
      return false;
    }finally{setInvoiceSaving(false);}
  };

  const resetInvoiceConfig=async()=>{
    try{
      setInvoiceSaving(true);
      setInvoiceError("");
      const previousSavedDesign=invoiceSavedDesignRef.current;
      const response=await axios.post(apiBase+"/api/invoice-config/reset",{},auth());
      const resetConfig=response.data||null;
      await discardUnusedInvoiceDesignBackgroundResources(previousSavedDesign,resetConfig?.design);
      invoiceSavedDesignRef.current=snapshotInvoiceDesign(resetConfig?.design);
      setInvoiceConfig(resetConfig);
    }catch(resetError){
      setInvoiceError(resetError.response?.data?.message||"Unable to reset invoice settings.");
    }finally{setInvoiceSaving(false);}
  };

  const closeInvoiceBuilder=()=>{
    const action=getInvoiceBuilderCloseAction(
      invoiceSavedDesignRef.current,invoiceConfig?.design,invoiceSaving
    );
    if(action==="wait")return;
    if(action==="confirm"){
      setInvoiceDiscardPending(true);
      return;
    }
    setInvoiceBuilderOpen(false);
  };

  const discardInvoiceBuilderChanges=()=>{
    const discardedDraft=snapshotInvoiceDesign(invoiceConfig?.design);
    const savedDesign=invoiceSavedDesignRef.current;
    void discardUnusedInvoiceDesignBackgroundResources(discardedDraft,savedDesign);
    setInvoiceConfig(current=>restoreSavedInvoiceDesign(current,savedDesign));
    setInvoiceDiscardPending(false);
    setInvoiceBuilderOpen(false);
  };

  const invoiceDesign=invoiceConfig?.design;

  useEffect(()=>{
    if(!invoiceBuilderOpen||!invoiceDesign)return;
    if(!hasUnsavedInvoiceDesignChanges(invoiceSavedDesignRef.current,invoiceDesign))return;
    const warnBeforeLeaving=event=>{
      event.preventDefault();
      event.returnValue="";
    };
    window.addEventListener("beforeunload",warnBeforeLeaving);
    return ()=>window.removeEventListener("beforeunload",warnBeforeLeaving);
  },[invoiceBuilderOpen,invoiceDesign]);

  useEffect(()=>{
    if(invoiceBuilderOpen){
      invoiceBuilderWasOpenRef.current=true;
      return;
    }
    if(invoiceBuilderWasOpenRef.current){
      invoiceBuilderWasOpenRef.current=false;
      invoiceBuilderLaunchButtonRef.current?.focus();
    }
  },[invoiceBuilderOpen]);

  useEffect(()=>{
    if(invoiceDiscardPending){
      const dialog=invoiceDiscardDialogRef.current;
      dialog?.querySelector("[data-invoice-discard-initial-focus]")?.focus();
      invoiceDiscardWasPendingRef.current=true;
      const handleDialogKeyDown=event=>{
        if(event.key==="Escape"){
          event.preventDefault();
          event.stopPropagation();
          setInvoiceDiscardPending(false);
          return;
        }
        if(event.key!=="Tab"||!dialog)return;
        const focusable=Array.from(dialog.querySelectorAll(
          'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
        ));
        if(!focusable.length)return;
        const first=focusable[0];
        const last=focusable[focusable.length-1];
        if(!dialog.contains(document.activeElement)){
          event.preventDefault();
          first.focus();
        }else if(event.shiftKey&&document.activeElement===first){
          event.preventDefault();
          last.focus();
        }else if(!event.shiftKey&&document.activeElement===last){
          event.preventDefault();
          first.focus();
        }
      };
      window.addEventListener("keydown",handleDialogKeyDown);
      return ()=>window.removeEventListener("keydown",handleDialogKeyDown);
    }
    if(invoiceDiscardWasPendingRef.current&&invoiceBuilderOpen){
      invoiceBuilderBackButtonRef.current?.focus();
    }
    invoiceDiscardWasPendingRef.current=false;
  },[invoiceDiscardPending,invoiceBuilderOpen]);


  const moveInvoiceColumn=(source,target)=>{
    if(!source||!target||source===target)return;
    setInvoiceConfig(prev=>{
      const columns=(prev?.itemColumns||[]).slice().sort((a,b)=>a.order-b.order);
      const sourceIndex=columns.findIndex(item=>item.key===source);
      const targetIndex=columns.findIndex(item=>item.key===target);
      if(sourceIndex<0||targetIndex<0)return prev;
      const next=columns.slice();
      const [moved]=next.splice(sourceIndex,1);
      next.splice(targetIndex,0,moved);
      return {...prev,itemColumns:next.map((item,index)=>({...item,order:index}))};
    });
  };

  const updateInvoiceColumn=(key,patch)=>{
    setInvoiceConfig(prev=>({...prev,itemColumns:(prev?.itemColumns||[]).map(column=>column.key===key?{...column,...patch}:column)}));
  };

  const moveNavigation=(source,target)=>{
    if(!source||!target||source===target)return;
    setNavigationDraft(prev=>{
      const sourceIndex=prev.findIndex(item=>item.key===source);
      const targetIndex=prev.findIndex(item=>item.key===target);
      if(sourceIndex<0||targetIndex<0)return prev;
      const next=prev.slice();
      const [moved]=next.splice(sourceIndex,1);
      next.splice(targetIndex,0,moved);
      return next.map((item,index)=>({...item,order:index}));
    });
    setRecentlyMovedNavigationKey(source);
  };

  const startNavigationPointerDrag=(event,key)=>{
    if(event.pointerType==="mouse"||event.button!==0)return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    navigationPointerDragRef.current={pointerId:event.pointerId,sourceKey:key};
    setDragKey(key);
    setNavigationDropTarget(null);
  };

  const updateNavigationPointerDrag=event=>{
    const active=navigationPointerDragRef.current;
    if(!active||active.pointerId!==event.pointerId)return;
    const target=document.elementFromPoint(event.clientX,event.clientY)?.closest("[data-navigation-key]");
    const targetKey=target?.getAttribute("data-navigation-key")||"";
    setNavigationDropTarget(targetKey&&targetKey!==active.sourceKey?targetKey:null);
  };

  const finishNavigationPointerDrag=event=>{
    const active=navigationPointerDragRef.current;
    if(!active||active.pointerId!==event.pointerId)return;
    const target=document.elementFromPoint(event.clientX,event.clientY)?.closest("[data-navigation-key]");
    const targetKey=target?.getAttribute("data-navigation-key")||"";
    if(targetKey&&targetKey!==active.sourceKey)moveNavigation(active.sourceKey,targetKey);
    navigationPointerDragRef.current=null;
    setDragKey(null);
    setNavigationDropTarget(null);
  };

  const cancelNavigationPointerDrag=event=>{
    if(navigationPointerDragRef.current?.pointerId!==event.pointerId)return;
    navigationPointerDragRef.current=null;
    setDragKey(null);
    setNavigationDropTarget(null);
  };

  const moveNavigationBy=(key,direction)=>{
    const sourceIndex=navigationDraft.findIndex(item=>item.key===key);
    const targetIndex=sourceIndex+direction;
    if(sourceIndex<0||targetIndex<0||targetIndex>=navigationDraft.length)return;
    moveNavigation(key,navigationDraft[targetIndex].key);
  };

  const updateNavigation=(key,patch)=>{
    setNavigationDraft(prev=>prev.map(item=>item.key===key?{...item,...patch}:item));
  };

  const saveNavigation=async()=>{
    try{
      setConfigurationError("");
      await saveConfiguration({
        navigation:navigationDraft.map((item,index)=>({...item,order:index})),
        appearance:configuration?.appearance||{compactMode:false,showPageHelp:true}
      });
    }catch(saveError){
      setConfigurationError(saveError?.response?.data?.message||"Unable to save the menu.");
    }
  };

  const resetNavigation=async()=>{
    try{
      await resetConfiguration();
    }catch(resetError){
      setConfigurationError(resetError?.response?.data?.message||"Unable to reset the menu.");
    }
  };

  const newWorkflow=()=>{
    setWorkflow({...defaultWorkflow,trigger:{...defaultWorkflow.trigger}});
    setWorkflowError("");
  };

  const editWorkflow=item=>{
    setWorkflow({
      ...defaultWorkflow,
      ...item,
      trigger:{...defaultWorkflow.trigger,...(item.trigger||{})},
      matchMode:item.matchMode==="any"?"any":"all",
      conditions:Array.isArray(item.conditions)?item.conditions.map(condition=>({...condition})):[],
      actions:Array.isArray(item.actions)?item.actions.map(action=>({...action})):[],
    });
    setWorkflowError("");
  };

  const updateWorkflow=(patch)=>setWorkflow(prev=>({...prev,...patch}));

  const addCondition=()=>{
    setWorkflow(prev=>({
      ...prev,
      conditions:[...prev.conditions,{fieldKey:"",operator:"equals",value:""}]
    }));
  };

  const updateCondition=(index,patch)=>{
    setWorkflow(prev=>({
      ...prev,
      conditions:prev.conditions.map((condition,itemIndex)=>itemIndex===index?{...condition,...patch}:condition)
    }));
  };

  const removeCondition=index=>{
    setWorkflow(prev=>({...prev,conditions:prev.conditions.filter((_,itemIndex)=>itemIndex!==index)}));
  };

  const addAction=()=>{
    setWorkflow(prev=>({
      ...prev,
      actions:[...prev.actions,{type:"set_value",fieldKey:"",value:"",message:""}]
    }));
  };

  const updateAction=(index,patch)=>{
    setWorkflow(prev=>({
      ...prev,
      actions:prev.actions.map((action,itemIndex)=>itemIndex===index?{...action,...patch}:action)
    }));
  };

  const removeAction=index=>{
    setWorkflow(prev=>({...prev,actions:prev.actions.filter((_,itemIndex)=>itemIndex!==index)}));
  };

  const saveWorkflow=async()=>{
    try{
      setWorkflowSaving(true);
      setWorkflowError("");
      if(!workflow.name.trim()){
        setWorkflowError("Give this workflow a simple name.");
        return;
      }
      if(!workflow.actions.length){
        setWorkflowError("Add at least one action.");
        return;
      }

      const response=workflow._id
        ? await axios.put(apiBase+"/api/workflows/"+workflow._id,workflow,auth())
        : await axios.post(apiBase+"/api/workflows",workflow,auth());

      setWorkflows(prev=>{
        const next=prev.slice();
        const index=next.findIndex(item=>item._id===response.data._id);
        if(index>=0)next[index]=response.data;
        else next.unshift(response.data);
        return next;
      });
      setWorkflow(defaultWorkflow);
    }catch(saveError){
      setWorkflowError(saveError.response?.data?.message||"Unable to save workflow.");
    }finally{setWorkflowSaving(false);}
  };

  const deleteWorkflow=async(id)=>{
    if(!window.confirm("Remove this workflow?"))return;
    try{
      await axios.delete(apiBase+"/api/workflows/"+id,auth());
      setWorkflows(prev=>prev.filter(item=>item._id!==id));
      if(workflow._id===id)setWorkflow(defaultWorkflow);
    }catch(deleteError){
      setWorkflowError(deleteError.response?.data?.message||"Unable to remove workflow.");
    }
  };

  const customWorkflowFields=workflowCustomFields.map(field=>({...field,value:field.key,label:(field.label||field.key)+" (Custom)"}));
  const workflowFields=[...workflowFieldsFor(workflow.trigger.resource),...customWorkflowFields];
  const workflowActionFields=[
   ...workflowActionFieldsFor(workflow.trigger.resource),
   ...customWorkflowFields.filter(field=>field.editable!==false&&field.readOnly!==true&&field.disabled!==true&&field.locked!==true&&!String(field.formula||"").trim())
  ];
  const addUnavailableField=(list,key)=>key&&!list.some(field=>field.value===key)?[...list,{value:key,label:"Unavailable field — remove or choose another"}]:list;
  const conditionFieldOptions=workflow.conditions.reduce((list,condition)=>addUnavailableField(list,condition.fieldKey),workflowFields);
  const actionFieldOptions=workflow.actions.reduce((list,action)=>addUnavailableField(list,action.fieldKey),workflowActionFields);

  if(loading){
    return <div className="settings-page d-flex align-items-center justify-content-center min-vh-100"><div className="text-center text-secondary"><span className="spinner-border spinner-border-sm me-2"></span>Loading settings...</div></div>;
  }

  return(
    <div className="settings-page">
      <div className="settings-shell">
        <header className="settings-hero">
          <div>
            <div className="settings-kicker">Settings</div>
            <h1>Make the software fit your business</h1>
            <p>Change names, fields, lists and automations without code. Start with a simple task below.</p>
          </div>
          <button type="button" className="btn btn-light border" onClick={()=>navigate("/dashboard")}>Back to software</button>
        </header>

        <div className="settings-layout">
          <aside className="settings-menu">
            {[
              ["home","Overview","bi-house"],
              ["dashboard","Dashboard","bi-speedometer2"],
              ["navigation","Menu","bi-layout-sidebar"],
              ["forms","Forms & fields","bi-ui-checks-grid"],
              ["tables","Lists","bi-table"],
              ["reports","Reports","bi-bar-chart"],
              ["invoice","Invoice & print","bi-file-earmark-text"],
              ["workflows","Automations","bi-diagram-3"]
            ].map(([key,label,icon])=>(
              <button type="button" key={key} className={section===key?"active":""} onClick={()=>setSection(key)}>
                <i className={`bi ${icon}`}></i><span>{label}</span>
              </button>
            ))}
          </aside>

          <main className="settings-content">
            {configurationError&&<div className="alert alert-danger">{configurationError}</div>}

            {section==="dashboard"&&(
              <section className="settings-section">
                <div className="settings-section-heading">
                  <div>
                    <h2>Dashboard</h2>
                    <p>Choose the dashboard information your team sees first. Rename panels, hide what you do not need, and drag to reorder.</p>
                  </div>
                  <div className="d-flex gap-2">
                    <button type="button" className="btn btn-light border" onClick={resetDashboardConfig} disabled={dashboardSaving}>Reset</button>
                    <button type="button" className="btn btn-primary" onClick={saveDashboardConfig} disabled={dashboardSaving||dashboardLoading}>{dashboardSaving?"Saving...":"Save dashboard"}</button>
                  </div>
                </div>
                {dashboardError&&<div className="alert alert-danger">{dashboardError}</div>}
                {dashboardLoading||!dashboardConfig?(
                  <div className="text-center py-5 text-secondary"><span className="spinner-border spinner-border-sm me-2"></span>Loading dashboard settings...</div>
                ):(
                  <div className="settings-workflow-list">
                    {(dashboardConfig.widgets||[]).slice().sort((a,b)=>a.order-b.order).map(widget=>(
                      <div
                        className="settings-workflow-row"
                        key={widget.key}
                        draggable
                        onDragStart={()=>setDashboardDragKey(widget.key)}
                        onDragOver={event=>event.preventDefault()}
                        onDrop={()=>{moveDashboardWidget(dashboardDragKey,widget.key);setDashboardDragKey(null);}}
                        onDragEnd={()=>setDashboardDragKey(null)}
                      >
                        <div className="d-flex align-items-center gap-3 flex-grow-1">
                          <span className="text-secondary" style={{cursor:"grab"}} title="Drag to move"><i className="bi bi-grip-vertical"></i></span>
                          <div className="flex-grow-1">
                            <input className="form-control" value={widget.title||""} onChange={event=>updateDashboardWidget(widget.key,{title:event.target.value})}/>
                            <small className="text-secondary">Controls one area of the dashboard.</small>
                          </div>
                        </div>
                        <button type="button" className={`btn btn-sm ${widget.visible!==false?"btn-outline-primary":"btn-outline-secondary"}`} onClick={()=>updateDashboardWidget(widget.key,{visible:widget.visible===false})}>
                          <i className={`bi ${widget.visible!==false?"bi-eye":"bi-eye-slash"} me-1`}></i>
                          {widget.visible!==false?"Shown":"Hidden"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {section==="home"&&(
              <>
                <section className="settings-section settings-welcome-section">
                  <div className="settings-section-heading">
                    <div>
                      <span className="settings-eyebrow">START HERE</span>
                      <h2>What would you like to change?</h2>
                      <p>Choose one simple task. Advanced options are still available when you need them.</p>
                    </div>
                  </div>
                  <div className="row g-3">
                    {[
                      ["forms","Add or change fields","Add information such as Sales Person, Area or Credit Limit.","bi-plus-circle"],
                      ["tables","Change a list","Show, hide, rename or reorder the columns your team sees.","bi-table"],
                      ["navigation","Organize the menu","Put your most-used screens first and hide screens you do not use.","bi-layout-sidebar"],
                      ["workflows","Automate a task","Make the software fill, update or react automatically.","bi-lightning-charge"]
                    ].map(([key,title,description,icon])=>(
                      <div className="col-lg-6" key={key}>
                        <button type="button" className="settings-start-card settings-start-card-large" onClick={()=>setSection(key)}>
                          <span className="settings-start-icon"><i className={"bi "+icon}></i></span>
                          <span>
                            <strong>{title}</strong>
                            <small>{description}</small>
                          </span>
                          <i className="bi bi-arrow-right"></i>
                        </button>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="settings-section">
                  <div className="settings-section-heading">
                    <div>
                      <span className="settings-eyebrow">KEEP IT SIMPLE</span>
                      <h2>Everyday screens stay clean</h2>
                      <p>Your team does not need to see builder controls while doing normal work.</p>
                    </div>
                  </div>
                  <div className="settings-simple-box settings-simple-box-enhanced">
                    <div className="settings-simple-copy">
                      <strong>Customization stays here</strong>
                      <span>Your team can use invoices, clients, products and reports normally without seeing builder controls.</span>
                    </div>
                    <span className="badge bg-light text-dark border"><i className="bi bi-check2-circle me-1"></i>Simple by default</span>
                  </div>
                </section>
              </>
            )}

            {section==="navigation"&&(
              <section className="settings-section">
                <div className="settings-section-heading">
                  <div><h2>Menu & pages</h2><p>Drag the screens into the order your business follows. Hide anything you do not use.</p></div>
                  <button type="button" className="btn btn-primary" onClick={saveNavigation} disabled={saving}>{saving?"Saving...":"Save menu"}</button>
                </div>

                <div className="settings-builder-tip">
                  <strong>Arrange your menu</strong>
                  <span>Drag a screen on a computer, or use the move buttons on a phone. Rename or hide screens without losing their saved records.</span>
                </div>

                <div className="settings-drag-list">
                  {navigationDraft.map((item,index)=>{
                    const module=currentModuleMap.get(item.key);
                    if(!module)return null;
                    return(
                      <div
                        key={item.key}
                        data-navigation-key={item.key}
                        className={`settings-drag-row ${item.visible?"":"is-hidden"} ${dragKey===item.key?"is-dragging":""} ${navigationDropTarget===item.key&&dragKey!==item.key?"is-drop-target ":""}${recentlyMovedNavigationKey===item.key?"is-recently-moved":""}`}
                        draggable
                        onDragStart={event=>{
                          event.dataTransfer?.setData("text/plain",item.key);
                          if(event.dataTransfer)event.dataTransfer.effectAllowed="move";
                          setDragKey(item.key);
                          setNavigationDropTarget(null);
                        }}
                        onDragOver={event=>{event.preventDefault();setNavigationDropTarget(item.key);}}
                        onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget))setNavigationDropTarget(current=>current===item.key?null:current);}}
                        onDrop={event=>{
                          event.preventDefault();
                          const source=event.dataTransfer?.getData("text/plain")||dragKey;
                          if(source)moveNavigation(source,item.key);
                          setDragKey(null);
                          setNavigationDropTarget(null);
                        }}
                        onDragEnd={()=>{setDragKey(null);setNavigationDropTarget(null);}}
                      >
                        <span
                          className="settings-drag-handle"
                          title="Drag to move"
                          aria-hidden="true"
                          onPointerDown={event=>startNavigationPointerDrag(event,item.key)}
                          onPointerMove={updateNavigationPointerDrag}
                          onPointerUp={finishNavigationPointerDrag}
                          onPointerCancel={cancelNavigationPointerDrag}
                        ><i className="bi bi-grip-vertical"></i></span>
                        <span className="settings-row-icon"><i className={`bi ${module.icon}`}></i></span>
                        <div className="flex-grow-1 settings-navigation-copy">
                          <label className="visually-hidden" htmlFor={`navigation-label-${item.key}`}>Name shown for {module.label}</label>
                          <input id={`navigation-label-${item.key}`} className="form-control" value={item.label} onChange={event=>updateNavigation(item.key,{label:event.target.value})}/>
                          <small>{module.description}</small>
                        </div>
                        <div className="settings-drag-actions">
                          <div className="settings-drag-order-controls" aria-label={`Reorder ${module.label}`}>
                            <button type="button" className="btn btn-sm btn-light border" onClick={()=>moveNavigationBy(item.key,-1)} disabled={index===0} aria-label={`Move ${module.label} up`} title="Move up"><i className="bi bi-chevron-up"></i></button>
                            <button type="button" className="btn btn-sm btn-light border" onClick={()=>moveNavigationBy(item.key,1)} disabled={index===navigationDraft.length-1} aria-label={`Move ${module.label} down`} title="Move down"><i className="bi bi-chevron-down"></i></button>
                          </div>
                          <button type="button" className={`btn btn-sm ${item.visible?"btn-outline-primary":"btn-outline-secondary"}`} onClick={()=>updateNavigation(item.key,{visible:!item.visible})}>{item.visible?"Shown":"Hidden"}</button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="d-flex justify-content-end gap-2 mt-3">
                  <button type="button" className="btn btn-light border" onClick={resetNavigation}>Reset menu</button>
                </div>
              </section>
            )}

            {section==="forms"&&(
              <section className="settings-section">
                <div className="settings-section-heading">
                  <div><h2>Forms</h2><p>Add, rename or hide fields using a simple visual editor.</p></div>
                </div>
                <div className="row g-3">
                  {FORM_CATALOG.map(form=>(
                    <div className="col-lg-6" key={form.key}>
                      <div className="settings-feature-card">
                        <div className="d-flex gap-3 align-items-start">
                          <span className="settings-feature-icon"><i className="bi bi-ui-checks-grid"></i></span>
                          <div className="flex-grow-1">
                            <h3>{form.label}</h3>
                            <p>{form.description}</p>
                            <button type="button" className="btn btn-primary btn-sm" onClick={()=>navigate(form.page+"?customize="+form.query)}>Customize form</button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {section==="tables"&&(
              <section className="settings-section">
                <div className="settings-section-heading">
                  <div><h2>Lists & tables</h2><p>Choose the columns people see, then rename or reorder them.</p></div>
                </div>
                <div className="row g-3">
                  {TABLE_CATALOG.map(table=>(
                    <div className="col-lg-6" key={table.key}>
                      <div className="settings-feature-card">
                        <div className="d-flex gap-3 align-items-start">
                          <span className="settings-feature-icon"><i className="bi bi-table"></i></span>
                          <div className="flex-grow-1">
                            <h3>{table.label}</h3>
                            <p>{table.description}</p>
                            <button type="button" className="btn btn-primary btn-sm" onClick={()=>navigate(table.page+"?customize="+(table.query||"table"))}>Customize list</button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {section==="reports"&&(
              <section className="settings-section">
                <div className="settings-section-heading">
                  <div>
                    <h2>Reports</h2>
                    <p>Keep Reports simple. Turn sections on or off and rename them only when you need to.</p>
                  </div>
                  <div className="d-flex gap-2">
                    <button type="button" className="btn btn-light border" onClick={resetReportConfig} disabled={reportSaving}>Reset</button>
                    <button type="button" className="btn btn-primary" onClick={saveReportConfig} disabled={reportSaving||reportLoading}>{reportSaving?"Saving...":"Save report layout"}</button>
                  </div>
                </div>
                {reportError&&<div className="alert alert-danger">{reportError}</div>}
                {reportLoading||!reportConfig?(
                  <div className="text-center py-5 text-secondary"><span className="spinner-border spinner-border-sm me-2"></span>Loading report settings...</div>
                ):(
                  <div className="settings-workflow-list">
                    {(reportConfig.widgets||[]).slice().sort((a,b)=>a.order-b.order).map(widget=>(
                      <div
                        className="settings-workflow-row"
                        key={widget.key}
                        draggable
                        onDragStart={()=>setReportDragKey(widget.key)}
                        onDragOver={event=>event.preventDefault()}
                        onDrop={()=>{moveReportWidget(reportDragKey,widget.key);setReportDragKey(null);}}
                        onDragEnd={()=>setReportDragKey(null)}
                      >
                        <div className="d-flex align-items-center gap-3 flex-grow-1">
                          <span className="text-secondary" style={{cursor:"grab"}} title="Drag to move"><i className="bi bi-grip-vertical"></i></span>
                          <div className="flex-grow-1">
                            <input
                              className="form-control"
                              value={widget.title||""}
                              onChange={event=>updateReportWidget(widget.key,{title:event.target.value})}
                              aria-label={`Title for ${widget.title||widget.key}`}
                            />
                            <small className="text-secondary">This panel controls one part of the Reports screen.</small>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`btn btn-sm ${widget.visible!==false?"btn-outline-primary":"btn-outline-secondary"}`}
                          onClick={()=>updateReportWidget(widget.key,{visible:widget.visible===false})}
                        >
                          <i className={`bi ${widget.visible!==false?"bi-eye":"bi-eye-slash"} me-1`}></i>
                          {widget.visible!==false?"Shown":"Hidden"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {!reportLoading&&reportConfig&&(
                  <div className="mt-4">
                    <details className="settings-advanced-box">
                      <summary>
                        <div>
                          <strong>Advanced financial data</strong>
                          <span>Add extra business figures only when you want investor or accounting measures such as ROE, EPS, WACC or P/E.</span>
                        </div>
                        <i className="bi bi-chevron-down"></i>
                      </summary>
                      <div className="settings-advanced-box-body">
                        <div className="settings-builder-tip mb-3">
                          <i className="bi bi-info-circle me-2"></i>
                          Your normal sales, bills and expenses are calculated automatically. You only need these extra numbers when the software cannot know them from your billing data.
                        </div>
                        <div className="row g-3">
                          {FINANCIAL_INPUT_GROUPS.map(group=>(
                            <div className="col-lg-6" key={group.title}>
                              <div className="settings-feature-card h-100">
                                <h4>{group.title}</h4>
                                <div className="small text-secondary mb-3">Leave anything blank that does not apply to your business.</div>
                                <div className="row g-2">
                                  {group.fields.map(([key,label])=>(
                                    <div className="col-md-6" key={key}>
                                      <label className="form-label">{label}</label>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        className="form-control"
                                        value={reportConfig.financialInputs?.[key]??""}
                                        onChange={event=>updateFinancialInput(key,event.target.value)}
                                      />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="small text-secondary mt-3">Use Save report layout below after entering the numbers.</div>
                      </div>
                    </details>
                  </div>
                )}
              </section>
            )}

            {section==="invoice"&&(
              <section className="settings-section">
                <div className="settings-section-heading">
                  <div><h2>Invoice & print</h2><p>Change what appears on printed invoices without editing templates or code.</p></div>
                  <div className="d-flex flex-wrap gap-2">
                    <button ref={invoiceBuilderLaunchButtonRef} type="button" className="btn btn-light border" onClick={()=>{setInvoiceError("");setInvoiceBuilderOpen(true);}} disabled={invoiceLoading||invoiceSaving||!invoiceConfig} aria-haspopup="dialog"><i className="bi bi-layout-wtf me-1"></i>Open visual builder</button>
                    <button type="button" className="btn btn-light border" onClick={resetInvoiceConfig} disabled={invoiceSaving}>Reset</button>
                    <button type="button" className="btn btn-primary" onClick={saveInvoiceConfig} disabled={invoiceSaving||invoiceLoading}>{invoiceSaving?"Saving...":"Save invoice settings"}</button>
                  </div>
                </div>
                {invoiceError&&<div className="alert alert-danger">{invoiceError}</div>}
                {invoiceLoading||!invoiceConfig?(
                  <div className="text-center py-5 text-secondary"><span className="spinner-border spinner-border-sm me-2"></span>Loading invoice settings...</div>
                ):(
                  <>
                    <div className="row g-3">
                      <div className="col-lg-6">
                        <div className="settings-feature-card h-100">
                          <h3>Page & title</h3>
                          <p>Set the paper size and the main heading.</p>
                          <div className="row g-3">
                            <div className="col-md-6"><label className="form-label">Paper size</label><select className="form-select" value={invoiceConfig.pageSize} onChange={event=>setInvoiceConfig(prev=>({...prev,pageSize:event.target.value}))}><option>A4</option><option>A5</option><option>Letter</option></select></div>
                            <div className="col-md-6"><label className="form-label">Invoice title</label><input className="form-control" value={invoiceConfig.invoiceTitle||""} onChange={event=>setInvoiceConfig(prev=>({...prev,invoiceTitle:event.target.value}))}/></div>
                            <div className="col-md-6"><label className="form-label">Accent color</label><div className="input-group"><input type="color" className="form-control form-control-color" value={invoiceConfig.accentColor||"#111827"} onChange={event=>setInvoiceConfig(prev=>({...prev,accentColor:event.target.value}))}/><input className="form-control" value={invoiceConfig.accentColor||""} onChange={event=>setInvoiceConfig(prev=>({...prev,accentColor:event.target.value}))}/></div></div>
                          </div>
                        </div>
                      </div>

                      <div className="col-lg-6">
                        <div className="settings-feature-card h-100">
                          <h3>Company header</h3>
                          <p>Choose what customers see at the top.</p>
                          <div className="row g-2">
                            {[["showHeaderTitle","Header title"],["showCompanyName","Company name"],["showGST","GSTIN"],["showPhones","Phone numbers"],["showAddress","Company address"]].map(([key,label])=>(
                              <div className="col-md-6" key={key}><div className="form-check form-switch"><input className="form-check-input" type="checkbox" checked={invoiceConfig.header?.[key]!==false} onChange={event=>updateInvoiceSection("header",{[key]:event.target.checked})}/><label className="form-check-label">{label}</label></div></div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="col-lg-6">
                        <div className="settings-feature-card h-100">
                          <h3>Customer details</h3>
                          <p>Choose the customer information printed on the bill.</p>
                          <div className="row g-2">
                            {[["showName","Name"],["showAddress","Address"],["showMobile","Mobile"],["showState","State"],["showGSTIN","GSTIN"]].map(([key,label])=>(
                              <div className="col-md-6" key={key}><div className="form-check form-switch"><input className="form-check-input" type="checkbox" checked={invoiceConfig.receiver?.[key]!==false} onChange={event=>updateInvoiceSection("receiver",{[key]:event.target.checked})}/><label className="form-check-label">{label}</label></div></div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="col-lg-6">
                        <div className="settings-feature-card h-100">
                          <h3>Invoice details</h3>
                          <p>Choose the reference information printed beside the customer details.</p>
                          <div className="row g-2">
                            {[["showChallan","Challan number"],["showInvoiceNo","Invoice number"],["showInvoiceDate","Invoice date"],["showDueDate","Due date"],["showPaymentTerms","Payment terms"],["showEwayBill","E-Way Bill"]].map(([key,label])=>(
                              <div className="col-md-6" key={key}><div className="form-check form-switch"><input className="form-check-input" type="checkbox" checked={invoiceConfig.invoiceDetails?.[key]!==false} onChange={event=>updateInvoiceSection("invoiceDetails",{[key]:event.target.checked})}/><label className="form-check-label">{label}</label></div></div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="col-12">
                        <div className="settings-feature-card">
                          <div className="d-flex justify-content-between align-items-start gap-3 mb-3">
                            <div><h3>Item columns</h3><p>Drag to reorder columns, rename them, or hide anything you do not need.</p></div>
                          </div>
                          <div className="settings-drag-list">
                            {(invoiceConfig.itemColumns||[]).slice().sort((a,b)=>a.order-b.order).map(column=>(
                              <div key={column.key} className={`settings-drag-row ${column.visible===false?"is-hidden ":""}${invoiceDragKey===column.key?"is-dragging":""}`} draggable onDragStart={()=>setInvoiceDragKey(column.key)} onDragOver={event=>event.preventDefault()} onDrop={()=>{moveInvoiceColumn(invoiceDragKey,column.key);setInvoiceDragKey(null);}} onDragEnd={()=>setInvoiceDragKey(null)}>
                                <span className="settings-drag-handle"><i className="bi bi-grip-vertical"></i></span>
                                <span className="settings-row-icon"><i className="bi bi-layout-three-columns"></i></span>
                                <div className="flex-grow-1"><input className="form-control" value={column.label} onChange={event=>updateInvoiceColumn(column.key,{label:event.target.value})}/><small>{column.key}</small></div>
                                <button type="button" className={`btn btn-sm ${column.visible===false?"btn-outline-secondary":"btn-outline-primary"}`} onClick={()=>updateInvoiceColumn(column.key,{visible:column.visible===false})}>{column.visible===false?"Hidden":"Shown"}</button>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="col-12">
                        <div className="settings-feature-card">
                          <h3>Totals, bank details & footer</h3>
                          <p>Control the supporting sections of the printed invoice.</p>
                          <div className="row g-2">
                            {[["showDiscount","Discount row"],["showTax","Tax rows"],["showRoundOff","Round off"],["showBankDetails","Bank details"],["showTerms","Terms & conditions"],["showWebCredit","Footer credit"]].map(([key,label])=>(
                              <div className="col-md-4" key={key}><div className="form-check form-switch"><input className="form-check-input" type="checkbox" checked={invoiceConfig.summary?.[key]!==false} onChange={event=>updateInvoiceSection("summary",{[key]:event.target.checked})}/><label className="form-check-label">{label}</label></div></div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}

            {section==="workflows"&&(
              <section className="settings-section">
                <div className="settings-section-heading">
                  <div><h2>Automations</h2><p>Build simple “When this happens → do this” rules. Start small; add conditions only when you need them.</p></div>
                  <button type="button" className="btn btn-primary" onClick={newWorkflow}><i className="bi bi-plus-lg me-1"></i>New automation</button>
                </div>

                {workflowError&&<div className="alert alert-warning">{workflowError}</div>}
                {workflowFieldError&&<div className="alert alert-warning">{workflowFieldError}</div>}
                {workflowCustomFieldsLoading&&<div className="small text-secondary mb-2">Loading additional fields from this form…</div>}

                <div className="settings-workflow-builder">
                  <div className="settings-workflow-step">
                    <span className="settings-step-number">1</span>
                    <div className="flex-grow-1">
                      <label className="form-label">Give it a name</label>
                      <input className="form-control" value={workflow.name} onChange={event=>updateWorkflow({name:event.target.value})} placeholder="Example: Lock completed bills"/>
                    </div>
                    <div className="form-check form-switch pt-4">
                      <input className="form-check-input" type="checkbox" checked={workflow.active!==false} onChange={event=>updateWorkflow({active:event.target.checked})}/>
                      <label className="form-check-label">Active</label>
                    </div>
                  </div>

                  <div className="settings-workflow-step">
                    <span className="settings-step-number">2</span>
                    <div className="flex-grow-1">
                      <h4>When</h4>
                      <div className="row g-2">
                        <div className="col-md-5">
                          <select className="form-select" value={workflow.trigger.resource} onChange={event=>updateWorkflow({trigger:{...workflow.trigger,resource:event.target.value}})}>
                            {WORKFLOW_RESOURCES.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}
                          </select>
                        </div>
                        <div className="col-md-7">
                          <select className="form-select" value={workflow.trigger.event} onChange={event=>updateWorkflow({trigger:{...workflow.trigger,event:event.target.value}})}>
                            {WORKFLOW_EVENTS.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="settings-workflow-step">
                    <span className="settings-step-number">3</span>
                    <div className="flex-grow-1">
                      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                        <div><h4 className="mb-0">Only when</h4><small className="text-secondary">Choose the answers that decide whether this automation runs.</small></div>
                        <button type="button" className="btn btn-sm btn-light border" onClick={addCondition}>Add condition</button>
                      </div>
                      {workflow.conditions.length>1&&(
                        <div className="row g-2 align-items-center mb-3">
                          <div className="col-sm-4"><label className="form-label mb-0" htmlFor="workflow-match-mode">Match conditions</label></div>
                          <div className="col-sm-8">
                            <select id="workflow-match-mode" className="form-select" value={workflow.matchMode||"all"} onChange={event=>updateWorkflow({matchMode:event.target.value})}>
                              <option value="all">All conditions must be true</option>
                              <option value="any">At least one condition must be true</option>
                            </select>
                          </div>
                        </div>
                      )}
                      {!workflow.conditions.length&&<div className="settings-empty-inline">No condition. The workflow will run whenever the trigger happens.</div>}
                      {workflow.conditions.map((condition,index)=>(
                        <div className="row g-2 align-items-end mb-2" key={index}>
                          <div className="col-md-4">
                            <label className="form-label">Field</label>
                            <select className="form-select" value={condition.fieldKey} onChange={event=>updateCondition(index,{fieldKey:event.target.value,value:""})}>
                              <option value="">Choose a field</option>
                              {conditionFieldOptions.map(field=><option key={field.value} value={field.value}>{field.label}</option>)}
                            </select>
                          </div>
                          <div className="col-md-3">
                            <label className="form-label">Condition</label>
                            <select className="form-select" value={condition.operator} onChange={event=>updateCondition(index,{operator:event.target.value})}>
                              {WORKFLOW_OPERATORS.map(operator=><option key={operator.value} value={operator.value}>{operator.label}</option>)}
                            </select>
                          </div>
                          <div className="col-md-4">
                            <label className="form-label">Value</label>
                            {["select","boolean"].includes(workflowFields.find(field=>field.value===condition.fieldKey)?.fieldType) ? (
 <select className="form-select" value={condition.value||""} disabled={["empty","not_empty"].includes(condition.operator)} onChange={event=>updateCondition(index,{value:event.target.value})}>
  <option value="">Choose a value</option>
  {workflowOptionsForField(workflowFields.find(field=>field.value===condition.fieldKey)).map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
 </select>
) : (
 <input className="form-control" type={workflowInputTypeForField(workflowFields.find(field=>field.value===condition.fieldKey))} step={["number","currency","percentage"].includes(workflowFields.find(field=>field.value===condition.fieldKey)?.fieldType)?"any":undefined} value={condition.value||""} disabled={["empty","not_empty"].includes(condition.operator)} onChange={event=>updateCondition(index,{value:event.target.value})} placeholder={["empty","not_empty"].includes(condition.operator)?"No value needed":"Enter a value"}/>
)}
                          </div>
                          <div className="col-md-1">
                            <button type="button" className="btn btn-outline-danger w-100" onClick={()=>removeCondition(index)} aria-label="Remove condition"><i className="bi bi-trash"></i></button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="settings-workflow-step">
                    <span className="settings-step-number">4</span>
                    <div className="flex-grow-1">
                      <div className="d-flex justify-content-between align-items-center mb-2">
                        <h4 className="mb-0">Then do</h4>
                        <button type="button" className="btn btn-sm btn-light border" onClick={addAction}>Add action</button>
                      </div>
                      {!workflow.actions.length&&<div className="settings-empty-inline">Add an action to make the workflow useful.</div>}
                      {workflow.actions.map((action,index)=>(
                        <div className="row g-2 align-items-end mb-2" key={index}>
                          <div className="col-md-3">
                            <label className="form-label">Action</label>
                            <select className="form-select" value={action.type} onChange={event=>updateAction(index,{type:event.target.value,fieldKey:event.target.value==="change_status"?"":action.fieldKey,value:event.target.value==="change_status"?"":action.value})}>
                              <option value="set_value">Set a field</option>
                              <option value="change_status" disabled={workflow.trigger.resource!=="orders"}>Change status (invoices only)</option>
                            </select>
                          </div>
                          <div className="col-md-4">
                            {action.type==="change_status" ? (
                              <>
                                <label className="form-label">Status</label>
                                <div className="form-control bg-light">Invoice status</div>
                              </>
                            ) : (
                              <>
                                <label className="form-label">Field</label>
                                <select className="form-select" value={action.fieldKey||""} onChange={event=>updateAction(index,{fieldKey:event.target.value,value:""})}>
                                  <option value="">Choose a field</option>
                                  {actionFieldOptions.map(field=><option key={field.value} value={field.value}>{field.label}</option>)}
                                </select>
                              </>
                            )}
                          </div>
                              <div className="col-md-4">
                                <label className="form-label">New value</label>
                                {action.type==="change_status" ? (
                                  <select className="form-select" value={action.value||""} onChange={event=>updateAction(index,{value:event.target.value})}>
                                    <option value="">Choose status</option>
                                    <option>Pending</option>
                                    <option>In Process</option>
                                    <option>Completed</option>
                                    <option>Cancelled</option>
                                    <option>Dispatched</option>
                                  </select>
                                ) : (
                                  ["select","boolean"].includes(workflowActionFields.find(field=>field.value===action.fieldKey)?.fieldType) ? (
 <select className="form-select" value={workflowSelectValue(action.value,workflowActionFields.find(field=>field.value===action.fieldKey))} onChange={event=>updateAction(index,{value:workflowActionValueForField(workflowActionFields.find(field=>field.value===action.fieldKey),event.target.value)})}>
  <option value="">Choose a value</option>
  {workflowOptionsForField(workflowActionFields.find(field=>field.value===action.fieldKey)).map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
 </select>
) : (
 <input className="form-control" type={workflowInputTypeForField(workflowActionFields.find(field=>field.value===action.fieldKey))} step={["number","currency","percentage"].includes(workflowActionFields.find(field=>field.value===action.fieldKey)?.fieldType)?"any":undefined} min={workflowActionFields.find(field=>field.value===action.fieldKey)?.validation?.min??undefined} max={workflowActionFields.find(field=>field.value===action.fieldKey)?.validation?.max??(workflowActionFields.find(field=>field.value===action.fieldKey)?.fieldType==="percentage"?100:undefined)} value={action.value??""} onChange={event=>updateAction(index,{value:workflowActionValueForField(workflowActionFields.find(field=>field.value===action.fieldKey),event.target.value)})} placeholder="Enter the value"/>
)
                                )}
                              </div>
                          <div className="col-md-1">
                            <button type="button" className="btn btn-outline-danger w-100" onClick={()=>removeAction(index)} aria-label="Remove action"><i className="bi bi-trash"></i></button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="d-flex justify-content-end gap-2">
                    <button type="button" className="btn btn-light border" onClick={newWorkflow}>Clear</button>
                    <button type="button" className="btn btn-primary" disabled={workflowSaving||workflowCustomFieldsLoading} onClick={saveWorkflow}>{workflowSaving?"Saving...":workflow._id?"Update workflow":"Save workflow"}</button>
                  </div>
                </div>

                <div className="mt-4">
                  <h3 className="h5">Saved automations</h3>
                  {workflowLoading?<div className="text-secondary">Loading...</div>:workflows.length===0?<div className="settings-empty-inline">No workflows created yet.</div>:(
                    <div className="settings-workflow-list">
                      {workflows.map(item=>(
                        <div className="settings-workflow-row" key={item._id}>
                          <div>
                            <strong>{item.name}</strong>
                            <small>{workflowResourceLabel(item.trigger?.resource)} · {workflowEventLabel(item.trigger?.event)} · {(item.conditions||[]).length>1?(item.matchMode==="any"?"Any condition":"All conditions")+" · ":""}{item.active===false?"Off":"Active"}</small>
                          </div>
                          <div className="d-flex gap-2">
                            <button type="button" className="btn btn-sm btn-light border" onClick={()=>editWorkflow(item)}>Edit</button>
                            <button type="button" className="btn btn-sm btn-outline-danger" onClick={()=>deleteWorkflow(item._id)}>Delete</button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}
          </main>
        </div>
      </div>
      {invoiceBuilderOpen&&invoiceConfig&&(
        <Suspense fallback={
          <div
            className="position-fixed top-0 start-0 w-100 h-100 d-flex flex-column justify-content-center align-items-center bg-white"
            style={{zIndex:1700}}
            role="status"
            aria-live="polite"
          >
            <span className="spinner-border text-primary mb-2" aria-hidden="true"/>
            <span className="small text-secondary">Opening invoice designer…</span>
          </div>
        }>
          <InvoicePrintBuilder
            design={invoiceConfig.design}
            backButtonRef={invoiceBuilderBackButtonRef}
            saving={invoiceSaving}
            saveError={invoiceError}
            onChange={design=>setInvoiceConfig(previous=>({...previous,design}))}
            onSave={async design=>{
              try{
                setInvoiceSaving(true);
                setInvoiceError("");
                const previousSavedDesign=invoiceSavedDesignRef.current;
                const nextConfig=buildInvoiceDesignDraft(invoiceConfig,design);
                setInvoiceConfig(nextConfig);
                const response=await axios.put(apiBase+"/api/invoice-config",nextConfig,auth());
                const savedConfig=response.data||nextConfig;
                await discardUnusedInvoiceDesignBackgroundResources(previousSavedDesign,savedConfig?.design);
                invoiceSavedDesignRef.current=snapshotInvoiceDesign(savedConfig?.design);
                setInvoiceConfig(savedConfig);
                setInvoiceDiscardPending(false);
                setInvoiceBuilderOpen(false);
              }catch(saveError){
                setInvoiceError(saveError.response?.data?.message||"Unable to save the invoice design.");
              }finally{setInvoiceSaving(false);}
            }}
            onClose={closeInvoiceBuilder}
          />
        </Suspense>
      )}

       {invoiceDiscardPending&&(
         <div ref={invoiceDiscardDialogRef} className="modal d-block" role="alertdialog" aria-modal="true"
           aria-labelledby="invoice-builder-discard-title"
           aria-describedby="invoice-builder-discard-description"
           style={{zIndex:1800,background:"rgba(15,23,42,.56)"}}
         >
           <div className="modal-dialog modal-dialog-centered">
             <div className="modal-content border-0 shadow-lg">
               <div className="modal-header border-0 pb-0">
                 <span className="small fw-semibold text-warning"><i className="bi bi-exclamation-triangle-fill me-2" aria-hidden="true"/>Unsaved changes</span>
                 <button type="button" className="btn-close" aria-label="Keep editing" onClick={()=>setInvoiceDiscardPending(false)}/>
               </div>
               <div className="modal-body pt-2">
                 <h2 className="h5 mb-2" id="invoice-builder-discard-title">Leave the invoice designer?</h2>
                 <p className="text-secondary mb-0" id="invoice-builder-discard-description">
                   Your invoice layout has changes that haven’t been saved. Keep editing to save them, or discard them and return to the last saved design.
                 </p>
               </div>
               <div className="modal-footer border-0 pt-0">
                 <button type="button" className="btn btn-light border" data-invoice-discard-initial-focus="true" onClick={()=>setInvoiceDiscardPending(false)}>Keep editing</button>
                 <button type="button" className="btn btn-danger" onClick={discardInvoiceBuilderChanges}>Discard changes</button>
               </div>
             </div>
           </div>
         </div>
       )}
    </div>
  );
}
