import React,{useEffect,useMemo,useRef,useState} from "react";
import {createInvoiceBackgroundCleanupQueue} from "../utils/invoiceBackgroundCleanupQueue.js";
import axios from "axios";
import "./InvoicePrintBuilder.css";
import {buildInvoiceSmartLayout,scanImportedInvoiceLayout,scanInvoicePdfPagePixels} from "../utils/invoiceLayoutScanner.js";
import {verifyInvoiceBackgroundImageFile} from "../utils/invoiceBackgroundFile.js";
import {getInvoiceImportedPaperSettings,getInvoiceImportedPaperWarning,isInvoiceImportedPaperWarning} from "../utils/invoicePaperMatching.js";
import {prepareInvoicePdfPage} from "../utils/invoicePdfPageScanner.js";
import {getInvoiceBackgroundResourcesToDiscard} from "../utils/invoiceDesignDraft.js";
import {inferOcrValueBox} from "../utils/invoiceOcrMapping.js";
import {planInvoiceOcrBatchPlacement} from "../utils/invoiceOcrBatchPlacement.js";
import {analyzeInvoiceLayout,buildInvoiceLayoutOptimizationSuggestions,buildInvoiceRenderedLayoutOptimizationSuggestions,buildInvoiceLayoutOptimizationPlanPreview,buildInvoiceColumnOptimizationPreview,buildInvoiceBlankTableColumnOptimizationPreview,applyInvoiceLayoutOptimizationSuggestion,reduceInvoiceBlockFontSize} from "../utils/invoiceLayoutQuality.js";
import {estimateInvoiceTextOverflow,getInvoiceMarginWarnings,getInvoicePrintGeometry,getInvoicePrintableAreaInset,isInvoiceBlockWithinPrintableArea} from "../utils/invoicePrintFit.js";
import {measureRenderedInvoiceDocument,analyzeRenderedInvoiceMetrics,buildSafeInvoicePrintGeometryFixPlan,applySafeInvoicePrintGeometryFix,buildSafeInvoiceTextBoxExpansionPlan} from "../utils/invoiceRenderedPrintCheck.js";
import {buildSafeInvoicePageMarginFixPlan,applySafeInvoicePageMarginFix,buildSafeInvoiceItemRowKeepTogetherFixPlan,applySafeInvoiceItemRowKeepTogetherFix,isInvoiceItemRowKeepTogetherIssue,findFirstVerifiedInvoiceItemRowIssue} from "../utils/invoicePrintStyles.js";
import {waitForInvoicePreviewAssets,isCurrentInvoicePreviewCheck,buildInvoicePreviewAssetWarnings} from "../utils/invoicePreviewReadiness.js";
import {createInvoicePreviewTransactionGate} from "../utils/invoicePreviewTransaction.js";
import {analyzeInvoicePagination,applyMeasuredPageRebalanceMoves,buildMeasuredPageRebalancePlan,hasMeasuredInvoicePageBalanceImproved,rollbackMeasuredPageRebalanceMoves} from "../utils/invoicePaginationHints.js";
import {buildInvoicePageNavigation,filterInvoicePreviewWarnings,INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS} from "../utils/invoicePreviewNavigation.js";
import {INVOICE_DESIGN_PRESETS,createInvoiceDesignTemplate,createBlankInvoiceDesignTemplate,shouldOpenInvoiceTemplateLibrary,getInvoiceTemplatePrimaryEditableBlockId,getInvoiceTemplatePaletteChoices,getInvoiceTemplateActivePaletteKey,applyInvoiceTemplateColorPalette} from "../utils/invoiceTemplateLibrary.js";
import {getInvoiceTemplatePreviewData} from "../utils/invoiceTemplatePreviewData.js";
import {getInvoiceBlockResizePatch,getInvoiceBlockAlignmentPatch,getInvoiceContextToolbarPosition,getInvoiceGroupAlignmentPatches,getInvoiceGroupDistributionPatches,getInvoiceGroupMovePatches,getInvoiceGroupResizePatches,getInvoiceGroupSnapMove,getInvoiceGridSnapPosition,getInvoiceGroupGridSnapMove,getInvoiceMarqueeSelection,getInvoiceBlockMeasurement,getInvoiceBlockMeasurementBounds,getInvoiceBlockMeasurementPatch,isInvoicePointerIdMatch,getInvoiceDragCancelSnapshot} from "../utils/invoiceBlockGeometry.js";
import {getInvoiceBlockPositionPresetPatch,getInvoiceTextFitHeightPatch} from "../utils/invoiceBlockPresets.js";
import {getInvoiceCanvasScaleSettings,getInvoiceCanvasZoomForMode} from "../utils/invoiceCanvasScale.js";
import {canStartInvoiceBlockDrag,getInvoicePointerDragThreshold,getInvoiceBlockSelectionMode} from "../utils/invoiceCanvasInteraction.js";
import {getInvoiceBuilderShortcutAction} from "../utils/invoiceBuilderKeyboard.js";
import {getInvoiceBlockGroupMemberIds,assignInvoiceBlockGroup,expandInvoiceBlockGroupSelection,moveInvoiceLayerStack,ungroupInvoiceBlocks} from "../utils/invoiceBlockGroups.js";
import {filterInvoiceLayerRows,isInvoiceLayerLocked,areInvoiceLayersMovable} from "../utils/invoiceLayerHelpers.js";
import {attachInvoiceDialogFrameEscapeHandler,focusInvoiceDialog,handleInvoiceDialogKeyDown,restoreInvoiceDialogFocus} from "../utils/invoiceDialogFocus.js";

const API=(import.meta.env.VITE_API_URL||"http://localhost:5000").replace(/\/$/,"");
const auth=()=>({headers:{"x-auth-token":localStorage.getItem("token")||""}});
const invoiceBackgroundCleanupQueue=createInvoiceBackgroundCleanupQueue();

async function fetchSavedInvoiceBackgroundFile(background,name="Invoice reference"){
  const url=String(background?.url||"");
  const match=url.match(/^\/uploads\/invoice-designs\/[a-f0-9]{24}-[a-f0-9]{24}\.(pdf|jpe?g|png|webp)$/i);
  if(!match)throw new Error("This saved reference could not be loaded. Import the original file again.");
  const extension=match[1].toLowerCase();
  const isPdf=extension==="pdf";
  if((isPdf&&background?.type!=="pdf")||(!isPdf&&background?.type!=="image")){
    throw new Error("The saved reference file type does not match its design settings.");
  }
  const response=await axios.get(API+url,{...auth(),responseType:"blob"});
  const blob=response.data;
  if(!blob||!Number(blob.size))throw new Error("The saved reference file is empty or unavailable.");
  if(Number(blob.size)>12*1024*1024)throw new Error("This saved reference is larger than the 12 MB import limit.");
  if(typeof File==="undefined")throw new Error("This browser cannot reopen the saved reference automatically.");
  const mimeType=isPdf?"application/pdf":extension==="png"?"image/png":extension==="webp"?"image/webp":"image/jpeg";
  const safeName=String(name||"Invoice reference").replace(/[^a-z0-9_-]+/gi,"-").replace(/^-+|-+$/g,"").slice(0,50)||"Invoice-reference";
  return new File([blob],safeName+"."+extension,{type:mimeType});
}

async function waitForInvoiceBackgroundDiscards(backgroundUrls){
  await invoiceBackgroundCleanupQueue.wait(backgroundUrls);
}

function discardInvoiceBackgroundResource(backgroundUrl){
  const key=String(backgroundUrl||"").trim();
  if(!key)return Promise.resolve();
  return invoiceBackgroundCleanupQueue.discard(key,async()=>{
    try{
      await axios.post(API+"/api/invoice-config/background-discard",{backgroundUrl:key},auth());
    }catch(error){
      if(error.response?.status!==409){
        console.warn("Unable to remove an unused invoice background:",error.response?.data?.message||error.message);
      }
    }
  });
}

async function discardInvoicePdfPrintBackground(backgroundUrl,pageNumber,preferredUrl=""){
  const preferred=String(preferredUrl||"");
  if(preferred){
    await discardInvoiceBackgroundResource(preferred);
    return;
  }
  const base=String(backgroundUrl||"").replace(/\.pdf$/i,"-p"+Math.max(1,Math.floor(Number(pageNumber)||1))+"-print");
  if(!base||base===backgroundUrl)return;
  await Promise.all([base+".webp",base+".png"].map(discardInvoiceBackgroundResource));
}

async function uploadPdfPrintBackgroundImage(rendered,backgroundUrl){
  const expectedBase=String(backgroundUrl||"").replace(/\.pdf$/i,"-p"+rendered.pageNumber+"-print");
  await waitForInvoiceBackgroundDiscards([expectedBase+".png",expectedBase+".webp"]);
  const form=new FormData();
  form.append("backgroundUrl",String(backgroundUrl||""));
  form.append("pageNumber",String(rendered.pageNumber));
  form.append("preview",rendered.file,rendered.file.name);
  let response;
  try{
    response=await axios.post(API+"/api/invoice-config/background-preview",form,auth());
  }catch(error){
    await discardInvoicePdfPrintBackground(backgroundUrl,rendered.pageNumber);
    throw error;
  }
  const result=response.data||{};
  if(![expectedBase+".webp",expectedBase+".png"].includes(String(result.url||""))){
    await discardInvoicePdfPrintBackground(backgroundUrl,rendered.pageNumber,result.url);
    throw new Error("The print-ready PDF page could not be saved for this business.");
  }
  return {...rendered,url:result.url};
}

async function createPdfPrintBackgroundImage(file,pageNumber,backgroundUrl){
  const prepared=await prepareInvoicePdfPage(file,pageNumber);
  return uploadPdfPrintBackgroundImage(prepared.printImage,backgroundUrl);
}

const FIELD_GROUPS=[
  {title:"Business details",items:[
    ["company_name","Business name"],["company_address","Business address"],["company_gstin","Business GSTIN"],["company_phone","Business phone"],["company_email","Business email"],["logo","Business logo"]
  ]},
  {title:"Customer details",items:[
    ["customer_name","Customer name"],["customer_address","Customer address"],["customer_phone","Customer phone"],["customer_gstin","Customer GSTIN"],["customer_state","Customer state"]
  ]},
  {title:"Invoice details",items:[
    ["invoice_title","Invoice title"],["invoice_no","Invoice number"],["invoice_date","Invoice date"],["due_date","Due date"],["lr_no","LR / consignment no."],["challan_no","Challan no."],["payment_terms","Payment terms"],["eway_bill","E-Way Bill"]
  ]},
  {title:"Amounts and payment",items:[
    ["subtotal","Subtotal"],["discount","Discount"],["taxable_value","Taxable value"],["cgst","CGST"],["sgst","SGST"],["igst","IGST"],["shipping_charges","Shipping charges"],["other_charges","Other charges"],["round_off","Round off"],["grand_total","Invoice total"],["amount_paid","Amount paid"],["credit_note_adjustment","Credit Note adjustments applied"],["wallet_credit_applied","Customer wallet credit applied"],["balance_due","Balance due"],["amount_words","Amount in words"],["bank_details","Bank details"],["terms","Terms and conditions"],["signature","Authorised signatory"]
  ]}
];
const FIELD_LABELS=Object.fromEntries(FIELD_GROUPS.flatMap(group=>group.items));
const FIELD_ICONS={
  company_name:"bi-building",company_address:"bi-geo-alt",company_gstin:"bi-shield-check",company_phone:"bi-telephone",company_email:"bi-envelope",logo:"bi-image",
  customer_name:"bi-person",customer_address:"bi-geo-alt",customer_phone:"bi-telephone",customer_gstin:"bi-shield-check",customer_state:"bi-geo",
  invoice_title:"bi-file-earmark-text",invoice_no:"bi-hash",invoice_date:"bi-calendar3",due_date:"bi-calendar-check",lr_no:"bi-truck",challan_no:"bi-file-earmark",payment_terms:"bi-clock",eway_bill:"bi-truck",
  subtotal:"bi-calculator",discount:"bi-tag",taxable_value:"bi-cash-coin",cgst:"bi-percent",sgst:"bi-percent",igst:"bi-percent",shipping_charges:"bi-truck",other_charges:"bi-plus-circle",round_off:"bi-arrow-left-right",grand_total:"bi-wallet2",
  amount_paid:"bi-check-circle",credit_note_adjustment:"bi-arrow-return-left",wallet_credit_applied:"bi-wallet2",balance_due:"bi-hourglass-split",amount_words:"bi-card-text",bank_details:"bi-bank",terms:"bi-list-check",signature:"bi-pen"
};
const DEFAULT_ITEM_COLUMNS=[
  {key:"sr",label:"#",width:5,order:0,visible:true},
  {key:"description",label:"Description",width:24,order:1,visible:true},
  {key:"designNumber",label:"Design No.",width:12,order:2,visible:true},
  {key:"hsnCode",label:"HSN",width:8,order:3,visible:true},
  {key:"quantity",label:"Qty",width:8,order:4,visible:true},
  {key:"qtyUnit",label:"Unit",width:6,order:5,visible:true},
  {key:"cut",label:"Cut",width:6,order:6,visible:true},
  {key:"MTR",label:"MTR",width:7,order:7,visible:true},
  {key:"shortPcs",label:"Short Pcs",width:8,order:8,visible:true},
  {key:"unitPrice",label:"Rate",width:9,order:9,visible:true},
  {key:"amount",label:"Amount",width:10,order:10,visible:true},
  {key:"discount",label:"Disc. %",width:7,order:11,visible:true},
  {key:"taxable",label:"Taxable",width:12,order:12,visible:true}
];
const ITEM_TABLE_COLUMN_OPTIONS=DEFAULT_ITEM_COLUMNS.map(({key,label})=>({key,label}));
const DEFAULT_PRINT_MARGINS=Object.freeze({top:0,right:0,bottom:0,left:0});
const SAMPLE_VALUES={
  company_name:"Your Business Name",company_address:"Business address · City · PIN",company_gstin:"GSTIN: 24ABCDE1234F1Z5",company_phone:"+91 98765 43210",company_email:"hello@yourbusiness.com",
  customer_name:"Customer / Company name",customer_address:"Customer billing address",customer_phone:"+91 98765 43210",customer_gstin:"Customer GSTIN",customer_state:"Gujarat",
  invoice_title:"TAX INVOICE",invoice_no:"INV-00001",invoice_date:"18 Nov 2026",due_date:"25 Nov 2026",lr_no:"LR-001",challan_no:"CH-001",payment_terms:"Net 7 days",eway_bill:"E-Way Bill number",
  subtotal:"₹ 10,000.00",discount:"− ₹ 500.00",taxable_value:"₹ 9,500.00",cgst:"₹ 855.00",sgst:"₹ 855.00",igst:"₹ 0.00",shipping_charges:"₹ 0.00",other_charges:"₹ 0.00",round_off:"₹ 0.00",grand_total:"₹ 11,210.00",amount_paid:"₹ 5,000.00",credit_note_adjustment:"₹ 0.00",wallet_credit_applied:"₹ 0.00",balance_due:"₹ 6,210.00",amount_words:"Eleven thousand two hundred ten only",bank_details:"Bank name · Account number · IFSC",terms:"Thank you for your business. Please contact us if you have any questions.",signature:"For Your Business · Authorised Signatory"
};
const makeBlock=(id,type,fieldKey,label,x,y,w,h,extra={})=>({id,type,fieldKey:fieldKey||"",label:label||"",text:"",x,y,w,h,fontSize:12,bold:false,align:"left",color:"#172335",backgroundColor:"transparent",borderColor:"#d8e0e9",borderWidth:0,borderRadius:0,padding:1,fontFamily:"Arial",italic:false,opacity:1,visible:true,showLabel:true,...extra});
const makeTemplate=(id,name,key)=>({...createInvoiceDesignTemplate(id,key),name:name||createInvoiceDesignTemplate(id,key).name});
const makeInitialDesign=()=>({enabled:false,activeTemplateId:"clean-default",templates:[makeTemplate("clean-default","Modern business","modern-business")]});
const createId=prefix=>prefix+"-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,7);
const RESIZE_HANDLES=["nw","n","ne","e","se","s","sw","w"];
const clamp=(value,min,max)=>Math.min(max,Math.max(min,Number(value)||min));
const snapAxis=(origin,size,lines)=>{
  let bestPosition=origin;
  let bestGuide=null;
  let bestDistance=1.25;
  [0,size/2,size].forEach(offset=>{
    lines.forEach(line=>{
      const candidate=line-offset;
      if(candidate<0||candidate>100-size)return;
      const distance=Math.abs(candidate-origin);
      if(distance<=bestDistance){
        bestDistance=distance;
        bestPosition=candidate;
        bestGuide=line;
      }
    });
  });
  return {position:bestPosition,guide:bestGuide};
};
const getSnappedPosition=(block,x,y,blocks)=>{
  const vertical=[5,50,95];
  const horizontal=[5,50,95];
  (blocks||[]).filter(item=>item.id!==block.id&&item.visible!==false).forEach(item=>{
    vertical.push(item.x,item.x+item.w/2,item.x+item.w);
    horizontal.push(item.y,item.y+item.h/2,item.y+item.h);
  });
  const snappedX=snapAxis(x,block.w,vertical);
  const snappedY=snapAxis(y,block.h,horizontal);
  return {
    x:snappedX.position,
    y:snappedY.position,
    guides:{
      vertical:snappedX.guide===null?[]:[snappedX.guide],
      horizontal:snappedY.guide===null?[]:[snappedY.guide]
    }
  };
};

const TEMPLATE_THUMBNAIL_VALUES={
  company_name:"Your Business Name",
  company_address:"Business address · City",
  company_gstin:"24ABCDE1234F1Z5",
  company_phone:"+91 98765 43210",
  company_email:"accounts@yourbusiness.in",
  customer_name:"Customer / Company",
  customer_address:"Customer billing address",
  customer_phone:"+91 98765 43210",
  customer_gstin:"24ABCDE1234F1Z5",
  customer_state:"Gujarat",
  invoice_title:"TAX INVOICE",
  invoice_no:"INV-001",
  invoice_date:"Invoice Date · 20/11/2026",
  due_date:"Due Date · 27/11/2026",
  lr_no:"LR-001",
  challan_no:"CH-001",
  payment_terms:"Net 7 days",
  eway_bill:"E-Way Bill · 2410 1234 5678",
  subtotal:"₹ 10,000.00",
  discount:"− ₹ 500.00",
  taxable_value:"₹ 9,500.00",
  cgst:"₹ 855.00",
  sgst:"₹ 855.00",
  grand_total:"₹ 11,210.00",
  amount_paid:"₹ 5,000.00",
  credit_note_adjustment:"₹ 0.00",
  wallet_credit_applied:"₹ 0.00",
  balance_due:"₹ 6,210.00",
  amount_words:"Eleven thousand two hundred ten only",
  bank_details:"Bank · Account · IFSC",
  terms:"Thank you for your business. Please contact us if you have any questions.",
  signature:"Authorised Signatory"
};

function formatInvoiceMeasurement(value){
  const number=Number(value);
  return Number.isFinite(number)?number.toFixed(1):"0.0";
}

function InvoiceMeasurementInput({label,value,min,max,disabled,onCommit}){
  const [draft,setDraft]=useState(()=>formatInvoiceMeasurement(value));
  useEffect(()=>setDraft(formatInvoiceMeasurement(value)),[value]);
  const commitDraft=()=>{
    if(String(draft).trim()===""){
      setDraft(formatInvoiceMeasurement(value));
      return;
    }
    const requested=Number(draft);
    if(!Number.isFinite(requested)){
      setDraft(formatInvoiceMeasurement(value));
      return;
    }
    const safeValue=Math.min(max,Math.max(min,requested));
    onCommit(safeValue);
    setDraft(formatInvoiceMeasurement(safeValue));
  };
  return (
    <label className="invoice-builder-measurement-field">
      <span>{label}<small>mm</small></span>
      <input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step="0.1"
        className="form-control form-control-sm"
        aria-label={label+" in millimetres"}
        value={draft}
        disabled={disabled}
        onChange={event=>setDraft(event.target.value)}
        onBlur={commitDraft}
        onKeyDown={event=>{
          if(event.key==="Enter"){
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function renderTemplateThumbnail(preset,documentType="invoice"){
  const template=createInvoiceDesignTemplate("gallery-"+preset.key,preset.key);
  const preview=getInvoiceTemplatePreviewData(preset.key);
  return (
    <div className="invoice-builder-template-thumb" style={{aspectRatio:preset.orientation==="landscape"?"297 / 210":"210 / 297"}} aria-hidden="true">
      {template.blocks.filter(block=>block.visible!==false).map((block,index)=>{
        const fontSize=Math.max(3.2,(Number(block.fontSize)||8)*0.38);
        const style={
          left:block.x+"%",
          top:block.y+"%",
          width:block.w+"%",
          height:block.h+"%",
          zIndex:index+1,
          fontSize:fontSize+"px",
          fontWeight:block.bold?800:500,
          fontStyle:block.italic?"italic":"normal",
          fontFamily:block.fontFamily||"Arial",
          lineHeight:Number(block.lineHeight)||1.12,
          letterSpacing:(Number(block.letterSpacing)||0)*.16+"px",
          textTransform:block.textTransform||"none",
          textAlign:block.align||"left",
          color:block.color||"#172335",
          backgroundColor:block.backgroundColor&&block.backgroundColor!=="transparent"?block.backgroundColor:"transparent",
          border:block.borderWidth?Math.max(.35,Number(block.borderWidth)*.2)+"px solid "+(block.borderColor||"#d8e0e9"):"none",
          borderRadius:Math.max(0,Number(block.borderRadius)||0)*.2+"px",
          padding:Math.max(0,Number(block.padding)||0)*.2+"px",
          opacity:block.opacity??1
        };
        let content=null;
        if(block.type==="field"){
          const value=preview.fields[block.fieldKey]??TEMPLATE_THUMBNAIL_VALUES[block.fieldKey]??block.label??"Invoice detail";
          content=<>{block.label&&block.showLabel!==false&&<span className="template-thumb-field-label">{block.label}: </span>}{value}</>;
        }else if(block.type==="text"){
          content=block.text||block.label;
        }else if(block.type==="items_table"){
          const columns=(block.columns||[]).filter(column=>column.visible!==false);
          const gridColumns=columns.map(column=>Math.max(1,Number(column.width)||1)+"fr").join(" ")||"1fr";
          content=(
            <div className="template-thumb-items" style={{borderColor:block.tableBorderColor||preset.border}}>
              <div
                className="template-thumb-items-head"
                style={{
                  gridTemplateColumns:gridColumns,
                  backgroundColor:block.tableHeaderBackground||preset.accent,
                  color:block.tableHeaderColor||"#ffffff",
                  borderBottomColor:block.tableBorderColor||preset.border
                }}
              >{columns.map(column=><span key={column.key}>{column.label}</span>)}</div>
              {preview.items.map((sampleRow,rowIndex)=>(
                <div className="template-thumb-items-row" key={sampleRow.sr||rowIndex} style={{gridTemplateColumns:gridColumns,backgroundColor:rowIndex%2?(block.tableAlternateRowBackground||"#f7f9fc"):(block.tableRowBackground||"#fff"),borderBottomColor:block.tableBorderColor||preset.border}}>
                  {columns.map(column=><span key={column.key}>{sampleRow[column.key]??"—"}</span>)}
                </div>
              ))}
            </div>
          );
        }else if(block.type==="totals"){
          content=(
            <div className="template-thumb-totals">
              <div><span>Subtotal</span><b>{preview.totals.subtotal}</b></div>
              <div><span>Discount</span><b>{preview.totals.discount}</b></div>
              <div><span>Taxable value</span><b>{preview.totals.taxable_value}</b></div>
              <div><span>CGST</span><b>{preview.totals.cgst}</b></div>
              <div><span>SGST</span><b>{preview.totals.sgst}</b></div>
              <div><span>Round off</span><b>{preview.totals.round_off}</b></div>
              <div className="template-thumb-total-final"><span>{documentType==="quotation"?"Quotation total":"Invoice total"}</span><b>{preview.totals.grand_total}</b></div>
              {documentType!=="quotation"&&<><div><span>Paid</span><b>{preview.totals.amount_paid}</b></div><div><span>Due</span><b>{preview.totals.balance_due}</b></div></>}
            </div>
          );
        }else if(block.type==="logo"){
          content=<div className="template-thumb-logo"><i className="bi bi-image"/></div>;
        }else if(block.type==="image"){
          content=<div className="template-thumb-image"/>;
        }else if(block.type==="divider"){
          content=<div className="template-thumb-divider"/>;
        }
        return <div key={block.id||index} className={"template-thumb-block template-thumb-"+block.type} style={style}>{content}</div>;
      })}
    </div>
  );
}

export default function InvoicePrintBuilder({
  design,onChange,onSave,onClose,backButtonRef,saving=false,saveError="",
  documentType="invoice",
  builderTitle="Invoice design builder",
  builderSubtitle="Import a design, position invoice details, then check the print preview",
  fieldGroupsOverride=null,
  sampleValuesOverride=null,
  previewRecordsEndpoint="/api/invoice-config/preview-records",
  previewDetailBaseUrl="/api/invoice-config/preview",
  samplePreviewEndpoint="/api/order/sample-invoice-preview",
  recordPreviewBaseUrl="/api/order",
  recordPreviewPathSuffix="/invoice-preview"
}){
  const builderFieldGroups=Array.isArray(fieldGroupsOverride)&&fieldGroupsOverride.length?fieldGroupsOverride:FIELD_GROUPS;
  const builderFieldLabels=Object.fromEntries(builderFieldGroups.flatMap(group=>group.items||[]));
  const builderFieldIcons=FIELD_ICONS;
  const builderSampleValues={...SAMPLE_VALUES,...(sampleValuesOverride||{})};
  const [localDesign,setLocalDesign]=useState(()=>design&&Array.isArray(design.templates)&&design.templates.length?design:makeInitialDesign());
  const [selectedBlockId,setSelectedBlockId]=useState("business-name");
  const [selectedBlockIds,setSelectedBlockIds]=useState(["business-name"]);
  const [dragging,setDragging]=useState(null);
  const [marqueeSelection,setMarqueeSelection]=useState(null);
  const [collapsedLayerGroups,setCollapsedLayerGroups]=useState([]);
  const [layerDropTargetId,setLayerDropTargetId]=useState("");
  const [layerSearch,setLayerSearch]=useState("");
  const [history,setHistory]=useState({past:[],future:[]});
  const [alignmentGuides,setAlignmentGuides]=useState({vertical:[],horizontal:[]});
  const [showGrid,setShowGrid]=useState(false);
  const [snapToGrid,setSnapToGrid]=useState(false);
  const [snapGridStep,setSnapGridStep]=useState(2);
  const [touchMoveMode,setTouchMoveMode]=useState(false);
  const [multiSelectMode,setMultiSelectMode]=useState(false);
  const [mobilePanel,setMobilePanel]=useState("fields");
  const switchMobilePanel=panel=>{
    setTouchMoveMode(false);
    setMultiSelectMode(false);
    setMobilePanel(panel);
  };
  const [canvasScale,setCanvasScale]=useState(1);
  const [canvasFitScale,setCanvasFitScale]=useState(1);
  const [canvasZoom,setCanvasZoom]=useState(1);
  const [canvasZoomMode,setCanvasZoomMode]=useState("auto");
  const [showPrintCheck,setShowPrintCheck]=useState(false);
  const [showAllDesignWarnings,setShowAllDesignWarnings]=useState(false);
  const [uploading,setUploading]=useState(false);
  const [htmlImporting,setHtmlImporting]=useState(false);
  const [elementImageLoading,setElementImageLoading]=useState(false);
  const [error,setError]=useState("");

  useEffect(()=>{
    backButtonRef?.current?.focus();
  },[backButtonRef]);

  useEffect(()=>{
    if(!uploading&&!htmlImporting&&!elementImageLoading&&!saving)return undefined;
    const preventLeaving=event=>{
      event.preventDefault();
      event.returnValue="";
    };
    window.addEventListener("beforeunload",preventLeaving);
    return ()=>window.removeEventListener("beforeunload",preventLeaving);
  },[uploading,htmlImporting,elementImageLoading,saving]);
  const [message,setMessage]=useState("");
  const [placementField,setPlacementField]=useState("company_name");
  const [placingField,setPlacingField]=useState(false);
  const [layoutScan,setLayoutScan]=useState(null);
  const [layoutScanLoading,setLayoutScanLoading]=useState(false);
  const [layoutScanError,setLayoutScanError]=useState("");
  const [layoutPlanPreview,setLayoutPlanPreview]=useState(null);
  const [renderedLayoutPlanPreview,setRenderedLayoutPlanPreview]=useState(null);
  const [importedFile,setImportedFile]=useState(null);
  const [importedFileUrl,setImportedFileUrl]=useState("");
  const [referencePageCount,setReferencePageCount]=useState(1);
  const [referencePageCountKnown,setReferencePageCountKnown]=useState(false);
  const [referencePageInput,setReferencePageInput]=useState("1");
  const [ocrScan,setOcrScan]=useState(null);
  const [ocrLoading,setOcrLoading]=useState(false);
  const [ocrProgress,setOcrProgress]=useState({stage:"",progress:0});
  const [ocrError,setOcrError]=useState("");
  const [ocrView,setOcrView]=useState("suggested");
  const [ocrShowAllLines,setOcrShowAllLines]=useState(false);
  const [highlightedOcrLineId,setHighlightedOcrLineId]=useState("");
  const [fieldSearch,setFieldSearch]=useState("");
  const [expandedFieldGroups,setExpandedFieldGroups]=useState(["Business details","Customer details"]);
  const [showTemplateLibrary,setShowTemplateLibrary]=useState(()=>shouldOpenInvoiceTemplateLibrary(design));
  const [templateSearch,setTemplateSearch]=useState("");
  const [templateCategory,setTemplateCategory]=useState("All industries");
  const [selectedTemplateKey,setSelectedTemplateKey]=useState("modern-business");
  const [confirmDeleteTemplate,setConfirmDeleteTemplate]=useState(false);
  const [previewRecords,setPreviewRecords]=useState([]);
  const [previewRecordId,setPreviewRecordId]=useState("");
  const [previewInvoice,setPreviewInvoice]=useState(null);
  const [previewLoading,setPreviewLoading]=useState(false);
  const [previewError,setPreviewError]=useState("");
  const [printPreviewOpen,setPrintPreviewOpen]=useState(false);
  const [mobilePrintPreviewPanel,setMobilePrintPreviewPanel]=useState("invoice");
  const [printPreviewHtml,setPrintPreviewHtml]=useState("");
  const [printPreviewLoading,setPrintPreviewLoading]=useState(false);
  const [printPreviewReady,setPrintPreviewReady]=useState(false);
  const [printPreviewAudit,setPrintPreviewAudit]=useState(null);
  const [coordinatedPrintPreviewOpen,setCoordinatedPrintPreviewOpen]=useState(false);
  const [coordinatedPrintPreviewHtml,setCoordinatedPrintPreviewHtml]=useState("");
  const [coordinatedPrintPreviewLoading,setCoordinatedPrintPreviewLoading]=useState(false);
  const [coordinatedPrintPreviewReady,setCoordinatedPrintPreviewReady]=useState(false);
  const [coordinatedPrintPreviewAudit,setCoordinatedPrintPreviewAudit]=useState(null);
  const [coordinatedPrintPreviewError,setCoordinatedPrintPreviewError]=useState("");
  const [showAllPrintWarnings,setShowAllPrintWarnings]=useState(false);
  const [selectedPrintIssuePage,setSelectedPrintIssuePage]=useState(null);
  const [printPreviewIsSample,setPrintPreviewIsSample]=useState(false);
  const [columnOptimizationPreview,setColumnOptimizationPreview]=useState(null);
  const [printPreviewError,setPrintPreviewError]=useState("");
  const [pageRebalanceBusy,setPageRebalanceBusy]=useState(false);
  const [pageRebalanceMessage,setPageRebalanceMessage]=useState("");
  const canvasRef=useRef(null);
  const canvasScrollRef=useRef(null);
  const printPreviewFrameRef=useRef(null);
  const printPreviewAuditRequestRef=useRef(0);
  const pageRebalanceTransactionRef=useRef(null);
  if(pageRebalanceTransactionRef.current===null){
    pageRebalanceTransactionRef.current=createInvoicePreviewTransactionGate();
  }
  const coordinatedPrintPreviewFrameRef=useRef(null);
  const coordinatedPrintPreviewRequestRef=useRef(0);
  const closeActualPrintPreviewRef=useRef(null);
  const closeCoordinatedPrintPreviewRef=useRef(null);
  const printCheckRef=useRef(null);
  const templateDialogRef=useRef(null);
  const templateDialogOpenerRef=useRef(null);
  const templateDialogWasOpenRef=useRef(false);
  const printPreviewDialogRef=useRef(null);
  const printPreviewOpenerRef=useRef(null);
  const printPreviewFrameEscapeCleanupRef=useRef(null);
  const coordinatedPrintPreviewFrameEscapeCleanupRef=useRef(null);
  const printPreviewWasOpenRef=useRef(false);
  const coordinatedPrintPreviewDialogRef=useRef(null);
  const coordinatedPrintPreviewOpenerRef=useRef(null);
  const coordinatedPrintPreviewWasOpenRef=useRef(false);
  const importRef=useRef(null);
  const htmlImportRef=useRef(null);
  const elementImageRef=useRef(null);
  const imageReplacementTargetRef=useRef("");
  const currentDesignRef=useRef(localDesign);
  const historyRef=useRef(history);
  const shortcutActionsRef=useRef(null);
  const draggingRef=useRef(null);
  const marqueeRef=useRef(null);
  const previewRequestRef=useRef(0);
  const starterTemplateSnapshotRef=useRef(null);
  const firstRunTemplateSelectionRef=useRef(shouldOpenInvoiceTemplateLibrary(design));
  const referenceScanRequestRef=useRef(0);
  const printBackgroundRequestRef=useRef(0);
  const updateActiveRef=useRef(null);

  useEffect(()=>{
    let active=true;
    const loadLatestPreview=async()=>{
      setPreviewLoading(true);
      setPreviewError("");
      try{
        const listResponse=await axios.get(API+previewRecordsEndpoint,auth());
        const records=Array.isArray(listResponse.data?.records)?listResponse.data.records:[];
        if(!active)return;
        setPreviewRecords(records);
        if(!records.length){
          setPreviewRecordId("");
          setPreviewInvoice(null);
          return;
        }
        setPreviewRecordId(records[0].id);
        const requestId=++previewRequestRef.current;
        const detailResponse=await axios.get(API+previewDetailBaseUrl+"/"+encodeURIComponent(records[0].id),auth());
        if(active&&requestId===previewRequestRef.current){
          setPreviewInvoice(detailResponse.data?.preview||null);
        }
      }catch(previewLoadError){
        if(active)setPreviewError(previewLoadError.response?.data?.message||"Saved invoice data could not be loaded. Sample data is available.");
      }finally{
        if(active)setPreviewLoading(false);
      }
    };
    loadLatestPreview();
    return ()=>{
      active=false;
      previewRequestRef.current+=1;
    };
  },[]);

  const handlePreviewRecordChange=async event=>{
    const id=event.target.value;
    setPreviewRecordId(id);
    setPrintPreviewHtml("");
    setPrintPreviewOpen(false);
    setPrintPreviewReady(false);
    setPrintPreviewAudit(null);
    setShowAllPrintWarnings(false);
    setSelectedPrintIssuePage(null);
    setPrintPreviewIsSample(false);
    setPreviewError("");
    const requestId=++previewRequestRef.current;
    if(!id){
      setPreviewInvoice(null);
      setPreviewLoading(false);
      return;
    }
    setPreviewLoading(true);
    try{
      const response=await axios.get(API+previewDetailBaseUrl+"/"+encodeURIComponent(id),auth());
      if(requestId===previewRequestRef.current)setPreviewInvoice(response.data?.preview||null);
    }catch(previewLoadError){
      if(requestId===previewRequestRef.current){
        setPreviewInvoice(null);
        setPreviewError(previewLoadError.response?.data?.message||"This invoice preview could not be loaded.");
      }
    }finally{
      if(requestId===previewRequestRef.current)setPreviewLoading(false);
    }
  };

  const openActualPrintPreview=async()=>{
    printPreviewOpenerRef.current=typeof document!=="undefined"?document.activeElement:null;
    pageRebalanceTransactionRef.current.invalidate();
    const requestId=++printPreviewAuditRequestRef.current;
    const useSampleInvoice=!previewRecordId;
    setPrintPreviewLoading(true);
    setPrintPreviewAudit(null);
    setShowAllPrintWarnings(false);
    setSelectedPrintIssuePage(null);
    setPrintPreviewIsSample(useSampleInvoice);
    setPrintPreviewReady(false);
    setMobilePrintPreviewPanel("invoice");
    setPrintPreviewError("");
    setPageRebalanceBusy(false);
    setPageRebalanceMessage("");
    try{
      const previewPath=useSampleInvoice
        ?samplePreviewEndpoint
        :recordPreviewBaseUrl+"/"+encodeURIComponent(previewRecordId)+recordPreviewPathSuffix;
      const response=await axios.post(
        API+previewPath,
        {design:{...localDesign,enabled:true}},
        {...auth(),responseType:"text"}
      );
      if(requestId!==printPreviewAuditRequestRef.current)return;
      const html=typeof response.data==="string"?response.data:"";
      const normalizedHtmlStart=html.trimStart().toLowerCase();
      if(!normalizedHtmlStart.startsWith("<!doctype html")&&!normalizedHtmlStart.startsWith("<html")){
        throw new Error("The "+(documentType==="quotation"?"quotation":"invoice")+" renderer did not return a printable preview.");
      }
      setPrintPreviewReady(false);
      setPrintPreviewHtml(html);
      setPrintPreviewOpen(true);
    }catch(previewRenderError){
      if(requestId!==printPreviewAuditRequestRef.current)return;
      const responseMessage=previewRenderError.response?.data;
      setPrintPreviewError(
        (typeof responseMessage==="string"&&responseMessage)
        ||responseMessage?.message
        ||previewRenderError.message
        ||"Unable to open the actual "+documentType+" preview."
      );
    }finally{
      if(requestId===printPreviewAuditRequestRef.current)setPrintPreviewLoading(false);
    }
  };

  const openCoordinatedPrintPreview=async()=>{
    if(!renderedLayoutPlanPreview)return;
    coordinatedPrintPreviewOpenerRef.current=typeof document!=="undefined"?document.activeElement:null;
    if(renderedLayoutPlanPreview.baseSnapshot!==JSON.stringify(activeTemplate.blocks)||
      renderedLayoutPlanPreview.suggestionsSnapshot!==JSON.stringify(renderedLayoutOptimizationSuggestions)
      ||renderedLayoutPlanPreview.contextSnapshot!==renderedLayoutPlanContextSnapshot){
      setRenderedLayoutPlanPreview(null);
      setCoordinatedPrintPreviewOpen(false);
      setCoordinatedPrintPreviewHtml("");
      setCoordinatedPrintPreviewAudit(null);
      setCoordinatedPrintPreviewReady(false);
      setMessage("The invoice changed while the proposal was open. Run the print check again before previewing it.");
      return;
    }
    if(coordinatedPrintPreviewHtml){
      setCoordinatedPrintPreviewOpen(true);
      return;
    }

    const requestId=++coordinatedPrintPreviewRequestRef.current;
    setCoordinatedPrintPreviewLoading(true);
    setCoordinatedPrintPreviewReady(false);
    setCoordinatedPrintPreviewAudit(null);
    setCoordinatedPrintPreviewError("");
    try{
      const proposedDesign={
        ...localDesign,
        enabled:true,
        templates:localDesign.templates.map(template=>template.id===activeTemplate.id
          ?{...template,blocks:renderedLayoutPlanPreview.blocks}
          :template)
      };
      const previewPath=!previewRecordId
        ?samplePreviewEndpoint
        :recordPreviewBaseUrl+"/"+encodeURIComponent(previewRecordId)+recordPreviewPathSuffix;
      const response=await axios.post(
        API+previewPath,
        {design:proposedDesign},
        {...auth(),responseType:"text"}
      );
      const html=typeof response.data==="string"?response.data:"";
      const normalizedHtmlStart=html.trimStart().toLowerCase();
      if(!normalizedHtmlStart.startsWith("<!doctype html")&&!normalizedHtmlStart.startsWith("<html")){
        throw new Error("The "+(documentType==="quotation"?"quotation":"invoice")+" renderer did not return a printable preview.");
      }
      if(requestId!==coordinatedPrintPreviewRequestRef.current)return;
      setCoordinatedPrintPreviewHtml(html);
      setCoordinatedPrintPreviewOpen(true);
    }catch(previewRenderError){
      if(requestId!==coordinatedPrintPreviewRequestRef.current)return;
      const responseMessage=previewRenderError.response?.data;
      setCoordinatedPrintPreviewError(
        (typeof responseMessage==="string"&&responseMessage)
        ||responseMessage?.message
        ||previewRenderError.message
        ||"Unable to render the proposed invoice preview."
      );
    }finally{
      if(requestId===coordinatedPrintPreviewRequestRef.current)setCoordinatedPrintPreviewLoading(false);
    }
  };

  const closeCoordinatedPrintPreview=()=>{
    coordinatedPrintPreviewFrameEscapeCleanupRef.current?.();
    coordinatedPrintPreviewFrameEscapeCleanupRef.current=null;
    setCoordinatedPrintPreviewOpen(false);
  };
  closeCoordinatedPrintPreviewRef.current=closeCoordinatedPrintPreview;

  const handleCoordinatedPrintPreviewLoad=async event=>{
    const requestId=coordinatedPrintPreviewRequestRef.current;
    const frame=event.currentTarget;
    const previewDocument=frame.contentDocument;
    const documentHtml=previewDocument?.documentElement?.innerHTML||"";
    if(!previewDocument||!documentHtml.trim())return;
    coordinatedPrintPreviewFrameEscapeCleanupRef.current?.();
    coordinatedPrintPreviewFrameEscapeCleanupRef.current=attachInvoiceDialogFrameEscapeHandler(
      frame,coordinatedPrintPreviewDialogRef.current,()=>closeCoordinatedPrintPreviewRef.current?.()
    );

    setCoordinatedPrintPreviewReady(false);
    setCoordinatedPrintPreviewAudit(null);
    try{
      const assetReadiness=await waitForInvoicePreviewAssets(previewDocument);
      const previewWindow=frame.contentWindow;
      if(previewWindow?.requestAnimationFrame){
        await new Promise(resolve=>previewWindow.requestAnimationFrame(()=>previewWindow.requestAnimationFrame(resolve)));
      }
      if(requestId!==coordinatedPrintPreviewRequestRef.current)return;
      const measurements=measureRenderedInvoiceDocument(previewDocument);
      const audit=analyzeRenderedInvoiceMetrics(measurements,{
        pageSize:activeTemplate.pageSize,
        orientation:activeTemplate.orientation,
        printMargins:activeTemplate.printMargins||{}
      });
      const warnings=[...audit.warnings,...analyzeInvoicePagination(measurements.pages),...buildInvoicePreviewAssetWarnings(assetReadiness)];
      if(assetReadiness.timedOut){
        const pendingAssets=[];
        if(assetReadiness.fontsPending)pendingAssets.push("invoice fonts");
        if(assetReadiness.pendingImageCount)pendingAssets.push(assetReadiness.pendingImageCount+" image"+(assetReadiness.pendingImageCount===1?"":"s"));
        if(assetReadiness.pendingBackgroundImageCount)pendingAssets.push(assetReadiness.pendingBackgroundImageCount+" CSS image asset"+(assetReadiness.pendingBackgroundImageCount===1?"":"s"));
        warnings.unshift({
          id:"proposed-invoice-preview-assets-still-loading",
          severity:"warning",
          title:"Some proposed print assets are still loading",
          detail:(pendingAssets.length?pendingAssets.join(" and "):"Some preview assets")+
            " did not finish loading within "+assetReadiness.timeoutMs+" ms. The proposal was measured anyway; reopen this preview to check those assets again."
        });
      }
      setCoordinatedPrintPreviewAudit({
        ...audit,
        warnings,
        hasErrors:warnings.some(issue=>issue.severity==="error"),
        measurementPages:measurements.pages
      });
      setCoordinatedPrintPreviewReady(true);
    }catch{
      if(requestId!==coordinatedPrintPreviewRequestRef.current)return;
      setCoordinatedPrintPreviewError("The proposed invoice loaded, but its layout could not be measured. Close and reopen the proposed preview.");
      setCoordinatedPrintPreviewReady(false);
    }
  };

  const closeActualPrintPreview=()=>{
    printPreviewFrameEscapeCleanupRef.current?.();
    printPreviewFrameEscapeCleanupRef.current=null;
    coordinatedPrintPreviewFrameEscapeCleanupRef.current?.();
    coordinatedPrintPreviewFrameEscapeCleanupRef.current=null;
    pageRebalanceTransactionRef.current.invalidate();
    printPreviewAuditRequestRef.current+=1;
    coordinatedPrintPreviewRequestRef.current+=1;
    setCoordinatedPrintPreviewOpen(false);
    setCoordinatedPrintPreviewHtml("");
    setCoordinatedPrintPreviewLoading(false);
    setCoordinatedPrintPreviewReady(false);
    setCoordinatedPrintPreviewAudit(null);
    setCoordinatedPrintPreviewError("");
    setColumnOptimizationPreview(null);
    setRenderedLayoutPlanPreview(null);
    setPrintPreviewOpen(false);
    setPrintPreviewReady(false);
    setMobilePrintPreviewPanel("invoice");
    setPrintPreviewAudit(null);
    setShowAllPrintWarnings(false);
    setSelectedPrintIssuePage(null);
    setPrintPreviewIsSample(false);
    setPageRebalanceBusy(false);
    setPageRebalanceMessage("");
  };

  closeActualPrintPreviewRef.current=closeActualPrintPreview;

  const handleActualPreviewLoad=async(event,assetWaitTimeoutMs=4000)=>{
    const frame=event.currentTarget;
    const previewDocument=frame.contentDocument;
    const documentHtml=previewDocument?.documentElement?.innerHTML||"";
    if(!previewDocument||!documentHtml.trim())return;
    printPreviewFrameEscapeCleanupRef.current?.();
    printPreviewFrameEscapeCleanupRef.current=attachInvoiceDialogFrameEscapeHandler(
      frame,printPreviewDialogRef.current,()=>closeActualPrintPreviewRef.current?.()
    );
    // A new preview audit supersedes any balance operation using older
    // measurements on this document.
    pageRebalanceTransactionRef.current.invalidate();
    setPageRebalanceBusy(false);
    const requestId=++printPreviewAuditRequestRef.current;
    const isCurrentCheck=()=>isCurrentInvoicePreviewCheck(
      requestId,printPreviewAuditRequestRef.current,frame,previewDocument
    );

    setPrintPreviewReady(false);
    setPrintPreviewAudit(null);
    setPrintPreviewError("");
    try{
      // Use a bounded wait: a stalled font or lazy image must not freeze print review.
      const assetReadiness=await waitForInvoicePreviewAssets(previewDocument,{timeoutMs:assetWaitTimeoutMs});
      if(!isCurrentCheck())return;
      const previewWindow=frame.contentWindow;
      if(previewWindow?.requestAnimationFrame){
        await new Promise(resolve=>previewWindow.requestAnimationFrame(()=>previewWindow.requestAnimationFrame(resolve)));
      }
      if(!isCurrentCheck())return;
      const measurements=measureRenderedInvoiceDocument(previewDocument);
      const audit=analyzeRenderedInvoiceMetrics(measurements,{pageSize:activeTemplate.pageSize,orientation:activeTemplate.orientation,printMargins:activeTemplate.printMargins||{}});
      const warnings=[...audit.warnings,...analyzeInvoicePagination(measurements.pages),...buildInvoicePreviewAssetWarnings(assetReadiness)];
      if(assetReadiness.fontsPending){
        const fontIssue=warnings.find(issue=>issue.id==="invoice-fonts-still-loading");
        if(fontIssue)fontIssue.severity="error";
        else warnings.unshift({
          id:"invoice-fonts-still-loading",
          severity:"error",
          title:"Invoice fonts are still loading",
          detail:"The font files did not finish loading within "+assetReadiness.timeoutMs+" ms. Text fit and page breaks cannot be verified reliably yet. Printing is paused; use “Wait and recheck” to measure again after the fonts have had more time to load."
        });
      }
      const hasMeasuredIncompleteImage=warnings.some(issue=>
        issue?.id?.startsWith("incomplete-image-")||
        issue?.id?.startsWith("incomplete-invoice-background-")
      );
      if(assetReadiness.timedOut&&assetReadiness.pendingImageCount>0&&!hasMeasuredIncompleteImage){
        warnings.unshift({
          id:"invoice-preview-images-still-loading",
          severity:"error",
          title:"Some invoice images are still loading",
          detail:assetReadiness.pendingImageCount+" image"+(assetReadiness.pendingImageCount===1?"":"s")+
            " did not finish decoding within "+assetReadiness.timeoutMs+" ms. Printing is paused until invoice images finish decoding. Wait and recheck the actual print preview."
        });
      }
      setPrintPreviewAudit({...audit,warnings,hasErrors:warnings.some(issue=>issue.severity==="error"),measurementPages:measurements.pages,printSheetGeometry:measurements.printSheetGeometry,printStyles:measurements.printStyles});
      setPrintPreviewReady(true);
    }catch{
      if(!isCurrentCheck())return;
      setPrintPreviewError("The invoice loaded, but its layout could not be measured. Close the preview and try again.");
      setPrintPreviewReady(false);
    }
  };


  const recheckActualPrintPreview=()=>{
    const frame=printPreviewFrameRef.current;
    const previewDocument=frame?.contentDocument;
    if(!frame||!previewDocument?.documentElement?.innerHTML?.trim())return;
    setPrintPreviewAudit(null);
    setPrintPreviewReady(false);
    setPrintPreviewError("");
    void handleActualPreviewLoad({currentTarget:frame},10000);
  };

  useEffect(()=>{
    if(!printPreviewOpen||!printPreviewHtml||printPreviewReady||printPreviewAudit||printPreviewError||
      typeof window==="undefined")return undefined;
    const requestId=printPreviewAuditRequestRef.current;
    const timeoutId=window.setTimeout(()=>{
      if(requestId!==printPreviewAuditRequestRef.current||!printPreviewOpen||
        printPreviewReady||printPreviewAudit||printPreviewError)return;
      const previewDocument=printPreviewFrameRef.current?.contentDocument;
      if(!previewDocument?.documentElement?.innerHTML?.trim()){
        setPrintPreviewError(
          "Critical: The invoice preview did not finish loading within 10 seconds. Printing is paused. Wait and recheck or close the preview and try again."
        );
        setPrintPreviewReady(false);
        return;
      }
      const isRequired=element=>
        element?.getAttribute?.("data-invoice-background-required")==="true"||
        element?.getAttribute?.("data-invoice-print-required")==="true";
      const hasUnpreparedPdfBackground=Boolean(previewDocument.querySelector(
        'iframe[data-invoice-background-unprepared="true"]'
      ));
      const requiredImages=Array.from(previewDocument.images||[]).filter(isRequired);
      const hasFailedRequiredImage=requiredImages.some(image=>
        image.complete===true&&Number(image.naturalWidth)<=0
      );
      const hasPendingRequiredImage=requiredImages.some(image=>
        image.complete!==true
      );
      const hasRequiredCssBackground=Array.from(
        previewDocument.querySelectorAll(".design-sheet, .design-sheet *")||[]
      ).some(element=>{
        if(!isRequired(element))return false;
        try{
          const backgroundImage=String(
            previewDocument.defaultView?.getComputedStyle?.(element)?.backgroundImage||""
          );
          return backgroundImage!=="none"&&/url\(/i.test(backgroundImage);
        }catch{
          return false;
        }
      });
      const message=hasUnpreparedPdfBackground
        ?"Critical: An imported PDF background is missing its print-ready page image. Printing is paused. Re-import the PDF or choose another reference."
        :hasFailedRequiredImage
          ?"Critical: A required invoice background image could not be loaded. Printing is paused. Choose another reference or restore the missing image."
          :hasPendingRequiredImage||hasRequiredCssBackground
            ?"Critical: A required invoice design image is still loading. Printing is paused. Wait and recheck after it finishes, or choose another reference if it remains unavailable."
            :"Critical: The actual invoice preview did not finish loading within 10 seconds. Printing is paused. Wait and recheck or choose another reference if the problem continues.";
      setPrintPreviewError(message);
      setPrintPreviewReady(false);
    },10000);
    return ()=>window.clearTimeout(timeoutId);
  },[printPreviewOpen,printPreviewHtml,printPreviewReady,printPreviewAudit,printPreviewError]);

  const applyMeasuredPageRebalance=async()=>{
    const plan=measuredPageRebalancePlan;
    const previewFrame=printPreviewFrameRef.current;
    const previewDocument=previewFrame?.contentDocument;
    const previewWindow=previewFrame?.contentWindow;
    const requestId=printPreviewAuditRequestRef.current;
    const beforePageLayouts=printPreviewAudit?.pageLayouts;
    const isCurrentCheck=()=>isCurrentInvoicePreviewCheck(
      requestId,printPreviewAuditRequestRef.current,previewFrame,previewDocument
    );
    if(pageRebalanceBusy||!printPreviewReady||printPreviewAudit?.hasErrors||
      !previewFrame||!previewDocument||!previewWindow||!plan?.moves?.length||!isCurrentCheck())return;

    const transactionId=pageRebalanceTransactionRef.current.begin();
    setPageRebalanceBusy(true);
    setPageRebalanceMessage("");
    setPrintPreviewReady(false);
    const appliedMoves=[];
    const changedSheets=new Set();
    const getItemBody=sheet=>sheet?.querySelector(
      '.design-block[data-block-type="items_table"] .design-items tbody'
    );
    const waitForLayout=async()=>{
      if(typeof previewWindow.requestAnimationFrame!=="function")return;
      await new Promise(resolve=>previewWindow.requestAnimationFrame(
        ()=>previewWindow.requestAnimationFrame(resolve)
      ));
    };
    const updateSheetItemMetadata=sheet=>{
      const body=getItemBody(sheet);
      if(!body)return;
      const rows=Array.from(body.querySelectorAll("tr[data-item-number]"));
      const itemNumbers=rows.map(row=>Number(row.getAttribute("data-item-number"))).filter(Number.isFinite);
      const estimatedHeight=rows.reduce((sum,row)=>{
        const value=Number(row.getAttribute("data-estimated-height-mm"));
        return sum+(Number.isFinite(value)?Math.max(0,value):0);
      },0);
      sheet.setAttribute("data-page-item-count",String(rows.length));
      sheet.setAttribute("data-page-first-item",String(itemNumbers[0]||0));
      sheet.setAttribute("data-page-last-item",String(itemNumbers[itemNumbers.length-1]||0));
      sheet.setAttribute("data-page-row-height-estimate-mm",estimatedHeight.toFixed(2));
    };
    const isPreviewDocumentStillMounted=()=>printPreviewFrameRef.current===previewFrame&&
      previewFrame?.contentDocument===previewDocument;
    const restoreRowsForStaleCheck=()=>{
      if(!appliedMoves.length)return {complete:true,restoredCount:0};
      const result=rollbackMeasuredPageRebalanceMoves(appliedMoves);
      changedSheets.forEach(updateSheetItemMetadata);
      if(isPreviewDocumentStillMounted()){
        if(result.complete){
          // A newer preview check may have started against the temporary row
          // positions. Replace it with a fresh measurement after restoration.
          void handleActualPreviewLoad({currentTarget:previewFrame},10000);
        }else{
          // Prevent an overlapping audit from enabling print on a partially
          // restored preview.
          printPreviewAuditRequestRef.current+=1;
          setPrintPreviewReady(false);
          setPrintPreviewError(
            "The original page layout could not be fully restored. Close and reopen Actual print before printing."
          );
        }
      }
      return result;
    };
    const measureCurrentPreview=()=>{
      const measurements=measureRenderedInvoiceDocument(previewDocument);
      const audit=analyzeRenderedInvoiceMetrics(measurements,{
        pageSize:activeTemplate.pageSize,
        orientation:activeTemplate.orientation,
        printMargins:activeTemplate.printMargins||{}
      });
      const warnings=[...audit.warnings,...analyzeInvoicePagination(measurements.pages)];
      return {
        ...audit,
        warnings,
        hasErrors:warnings.some(issue=>issue.severity==="error"),
        measurementPages:measurements.pages,
        printSheetGeometry:measurements.printSheetGeometry,
        printStyles:measurements.printStyles
      };
    };

    let refreshedSuccessfully=false;
    try{
      const moveResult=applyMeasuredPageRebalanceMoves(previewDocument,plan.moves);
      appliedMoves.push(...moveResult.appliedMoves);
      moveResult.changedSheets.forEach(sheet=>changedSheets.add(sheet));
      if(!moveResult.complete){
        throw moveResult.error||new Error("The measured page moves could not be applied.");
      }

      changedSheets.forEach(updateSheetItemMetadata);
      await waitForLayout();
      if(!isCurrentCheck()){
        restoreRowsForStaleCheck();
        return;
      }
      const nextAudit=measureCurrentPreview();
      const itemCountMatches=!Number.isFinite(nextAudit.expectedInvoiceItemCount)||
        nextAudit.renderedInvoiceItemCount===nextAudit.expectedInvoiceItemCount;
      const actualBalanceImproved=hasMeasuredInvoicePageBalanceImproved(
        beforePageLayouts,nextAudit.pageLayouts
      );
      if(nextAudit.hasErrors||!itemCountMatches||!actualBalanceImproved){
        throw new Error(
          !actualBalanceImproved
            ?"The actual print measurements did not show a meaningful page-balance improvement."
            :"The rebalanced preview did not pass every item and layout check."
        );
      }
      setPrintPreviewAudit(nextAudit);
      setPageRebalanceMessage(
        "Balanced "+appliedMoves.length+" item row"+(appliedMoves.length===1?"":"s")+
        " using the heights measured in this preview. Invoice data and the saved design were not changed."
      );
      refreshedSuccessfully=true;
    }catch(rebalanceError){
      if(!isCurrentCheck()){
        restoreRowsForStaleCheck();
        return;
      }
      const rollbackResult=rollbackMeasuredPageRebalanceMoves(appliedMoves);
      if(!rollbackResult.complete){
        setPrintPreviewError(
          "The original page layout could not be fully restored. Close and reopen Actual print before printing."
        );
        return;
      }
      changedSheets.forEach(updateSheetItemMetadata);
      try{
        await waitForLayout();
        if(!isCurrentCheck())return;
        setPrintPreviewAudit(measureCurrentPreview());
        setPageRebalanceMessage(
          "The preview could not confirm a safe page balance, so the original row positions were restored. "+
          (rebalanceError?.message||"No changes were kept.")
        );
        refreshedSuccessfully=true;
      }catch{
        if(!isCurrentCheck())return;
        setPrintPreviewError("The page-balance check could not be completed. Close and reopen Actual print before printing.");
      }
    }finally{
      // An older operation must never clear the busy state of a newer preview.
      if(pageRebalanceTransactionRef.current.isCurrent(transactionId)){
        setPageRebalanceBusy(false);
        if(isCurrentCheck())setPrintPreviewReady(refreshedSuccessfully);
      }
    }
  };

  const jumpToPrintPage=pageNumber=>{
    const previewDocument=printPreviewFrameRef.current?.contentDocument;
    const sheets=Array.from(previewDocument?.querySelectorAll?.(".design-sheet")||[]);
    const target=sheets.find((sheet,index)=>{
      const measuredNumber=Number(sheet.getAttribute("data-page-number"));
      return measuredNumber>0?measuredNumber===Number(pageNumber):index+1===Number(pageNumber);
    });
    if(!target)return;
    let navigationStyle=previewDocument.querySelector("style[data-invoice-page-navigation]");
    if(!navigationStyle){
      navigationStyle=previewDocument.createElement("style");
      navigationStyle.setAttribute("data-invoice-page-navigation","true");
      navigationStyle.textContent=INVOICE_PAGE_NAVIGATION_HIGHLIGHT_CSS;
      previewDocument.head?.appendChild(navigationStyle);
    }
    sheets.forEach(sheet=>sheet.classList.remove("invoice-preview-page-highlight"));
    target.classList.add("invoice-preview-page-highlight");
    target.scrollIntoView?.({behavior:"smooth",block:"start"});
    if(!target.hasAttribute("tabindex"))target.setAttribute("tabindex","-1");
    target.focus?.({preventScroll:true});
  };

  const showInvoicePreviewPage=pageNumber=>{
    setMobilePrintPreviewPanel("invoice");
    if(window.matchMedia?.("(max-width: 760px)").matches){
      window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>jumpToPrintPage(pageNumber)));
      return;
    }
    jumpToPrintPage(pageNumber);
  };

  const printActualInvoice=()=>{
    if(activeTemplate.background?.type==="pdf"&&!activeTemplate.background?.printImageUrl){
      setError("The imported PDF page is still being prepared. Printing is available once it is ready.");
      return;
    }
    const frameWindow=printPreviewFrameRef.current?.contentWindow;
    if(!frameWindow||!printPreviewReady||!printPreviewAudit?.pageCount||printPreviewAudit?.hasErrors)return;
    frameWindow.focus();
    frameWindow.print();
  };

  useEffect(()=>{
    if(design&&Array.isArray(design.templates)&&design.templates.length&&design!==currentDesignRef.current){
      currentDesignRef.current=design;
      setLocalDesign(design);
      historyRef.current={past:[],future:[]};
      setHistory(historyRef.current);
    }
  },[design]);

  const activeTemplate=useMemo(
    ()=>localDesign.templates.find(template=>template.id===localDesign.activeTemplateId)||localDesign.templates[0]||makeTemplate("clean-default","Clean","clean"),
    [localDesign]
  );
  useEffect(()=>{
    referenceScanRequestRef.current+=1;
    setLayoutScanLoading(false);
  },[activeTemplate.id,activeTemplate.background?.url]);
  useEffect(()=>{
    const background=activeTemplate.background||{};
    if(background.type==="pdf"){
      const known=background.pageCountKnown===true;
      const count=Math.max(1,Math.min(9999,Math.floor(Number(background.pageCount)||1)));
      const page=Math.max(1,Math.min(known?count:9999,Math.floor(Number(background.pageNumber)||1)));
      setReferencePageCount(count);
      setReferencePageCountKnown(known);
      setReferencePageInput(String(page));
    }else{
      setReferencePageCount(1);
      setReferencePageCountKnown(false);
      setReferencePageInput("1");
    }
  },[
    activeTemplate.id,
    activeTemplate.background,
    activeTemplate.background?.url,
    activeTemplate.background?.type,
    activeTemplate.background?.pageCount,
    activeTemplate.background?.pageCountKnown,
    activeTemplate.background?.pageNumber
  ]);
  const printPageNavigation=buildInvoicePageNavigation(printPreviewAudit?.pageLayouts,printPreviewAudit?.warnings);
  const visiblePrintWarnings=useMemo(
    ()=>filterInvoicePreviewWarnings(printPreviewAudit?.warnings||[],selectedPrintIssuePage),
    [printPreviewAudit?.warnings,selectedPrintIssuePage]
  );
  const measuredPageRebalancePlan=useMemo(
    ()=>buildMeasuredPageRebalancePlan(printPreviewAudit?.measurementPages||[]),
    [printPreviewAudit?.measurementPages]
  );
  const visibleTemplatePresets=INVOICE_DESIGN_PRESETS.filter(preset=>(templateCategory==="All industries"||preset.category===templateCategory)&&(!templateSearch.trim()||(preset.name+" "+preset.category+" "+preset.description).toLowerCase().includes(templateSearch.trim().toLowerCase())));
  const selectedTemplatePreset=visibleTemplatePresets.find(preset=>preset.key===selectedTemplateKey)||visibleTemplatePresets[0]||null;
  const activeTemplatePaletteChoices=getInvoiceTemplatePaletteChoices(activeTemplate);
  const activeTemplatePaletteKey=getInvoiceTemplateActivePaletteKey(activeTemplate);
  const openTemplateLibrary=()=>{
    templateDialogOpenerRef.current=typeof document!=="undefined"?document.activeElement:null;
    const currentPreset=INVOICE_DESIGN_PRESETS.find(preset=>preset.key===activeTemplate.templateKey);
    setTemplateSearch("");
    setTemplateCategory("All industries");
    setSelectedTemplateKey(currentPreset?.key||"modern-business");
    setShowTemplateLibrary(true);
  };
  const activateInvoiceBuilderStep=step=>{
    if(step===1){
      openTemplateLibrary();
      return;
    }
    if(step===2){
      switchMobilePanel("fields");
      window.requestAnimationFrame(()=>{
        const fieldsPanel=document.querySelector(".invoice-builder-fields");
        fieldsPanel?.scrollIntoView?.({behavior:"smooth",block:"nearest"});
        fieldsPanel?.querySelector('input[type="search"]')?.focus({preventScroll:true});
      });
      return;
    }
    if(step===3&&!printPreviewLoading){
      void openActualPrintPreview();
    }
  };
  const handleInvoiceBuilderStepKeyDown=(event,step)=>{
    if(event.key!=="Enter"&&event.key!==" ")return;
    event.preventDefault();
    activateInvoiceBuilderStep(step);
  };
  useEffect(()=>{
    if(showTemplateLibrary){
      templateDialogWasOpenRef.current=true;
      const dialog=templateDialogRef.current;
      focusInvoiceDialog(dialog,"[data-invoice-template-search=\"true\"]");
      const handleKeyDown=event=>handleInvoiceDialogKeyDown(
        event,dialog,()=>setShowTemplateLibrary(false)
      );
      window.addEventListener("keydown",handleKeyDown);
      return ()=>window.removeEventListener("keydown",handleKeyDown);
    }
    if(templateDialogWasOpenRef.current){
      templateDialogWasOpenRef.current=false;
      restoreInvoiceDialogFocus(templateDialogOpenerRef.current,backButtonRef?.current);
      templateDialogOpenerRef.current=null;
    }
  },[showTemplateLibrary,backButtonRef]);

  useEffect(()=>{
    if(printPreviewOpen&&printPreviewHtml){
      if(!coordinatedPrintPreviewOpen){
        if(!printPreviewWasOpenRef.current){
          printPreviewWasOpenRef.current=true;
          focusInvoiceDialog(printPreviewDialogRef.current,"[data-invoice-preview-initial-focus]");
        }
        const handleKeyDown=event=>{
          if(coordinatedPrintPreviewWasOpenRef.current)return;
          handleInvoiceDialogKeyDown(event,printPreviewDialogRef.current,()=>closeActualPrintPreviewRef.current?.());
        };
        window.addEventListener("keydown",handleKeyDown);
        return ()=>window.removeEventListener("keydown",handleKeyDown);
      }
      return undefined;
    }
    if(printPreviewWasOpenRef.current){
      printPreviewWasOpenRef.current=false;
      restoreInvoiceDialogFocus(printPreviewOpenerRef.current,backButtonRef?.current);
      printPreviewOpenerRef.current=null;
    }
  },[printPreviewOpen,printPreviewHtml,coordinatedPrintPreviewOpen,backButtonRef]);

  useEffect(()=>{
    if(coordinatedPrintPreviewOpen&&coordinatedPrintPreviewHtml){
      coordinatedPrintPreviewWasOpenRef.current=true;
      focusInvoiceDialog(coordinatedPrintPreviewDialogRef.current,"[data-invoice-coordinated-preview-initial-focus]");
      const handleKeyDown=event=>handleInvoiceDialogKeyDown(
        event,coordinatedPrintPreviewDialogRef.current,()=>closeCoordinatedPrintPreviewRef.current?.()
      );
      window.addEventListener("keydown",handleKeyDown);
      return ()=>window.removeEventListener("keydown",handleKeyDown);
    }
    if(coordinatedPrintPreviewWasOpenRef.current){
      coordinatedPrintPreviewWasOpenRef.current=false;
      restoreInvoiceDialogFocus(coordinatedPrintPreviewOpenerRef.current,printPreviewDialogRef.current);
      coordinatedPrintPreviewOpenerRef.current=null;
    }
  },[coordinatedPrintPreviewOpen,coordinatedPrintPreviewHtml]);

  useEffect(()=>{
    const updateCanvasScale=()=>{
      const isMobile=window.matchMedia?window.matchMedia("(max-width: 760px)").matches:window.innerWidth<=760;
      const pageWidth=activeTemplate.orientation==="landscape"?1123:794;
      const availableWidth=Math.max(280,(canvasScrollRef.current?.clientWidth||window.innerWidth||320)-24);
      const scale=getInvoiceCanvasScaleSettings(availableWidth,pageWidth,{
        isMobile,
        orientation:activeTemplate.orientation
      });
      setCanvasScale(scale.readableScale);
      setCanvasFitScale(scale.fitScale);
      const nextZoom=getInvoiceCanvasZoomForMode(scale,canvasZoomMode,isMobile);
      if(nextZoom!==null)setCanvasZoom(nextZoom);
    };
    updateCanvasScale();
    window.addEventListener("resize",updateCanvasScale);
    let observer=null;
    if(typeof ResizeObserver!=="undefined"&&canvasScrollRef.current){
      observer=new ResizeObserver(updateCanvasScale);
      observer.observe(canvasScrollRef.current);
    }
    return ()=>{
      window.removeEventListener("resize",updateCanvasScale);
      observer?.disconnect();
    };
  },[activeTemplate.orientation,canvasZoomMode]);
  useEffect(()=>{
    if(!showPrintCheck)return;
    const frame=window.requestAnimationFrame(()=>printCheckRef.current?.scrollIntoView({behavior:"smooth",block:"nearest"}));
    return ()=>window.cancelAnimationFrame(frame);
  },[showPrintCheck]);
  if(!starterTemplateSnapshotRef.current){
    starterTemplateSnapshotRef.current={
      id:activeTemplate.id,
      blocks:JSON.stringify(activeTemplate.blocks),
      pageSize:activeTemplate.pageSize,
      orientation:activeTemplate.orientation
    };
  }
  const selectedBlock=activeTemplate.blocks.find(block=>block.id===selectedBlockId)||null;
  const selectedBlocks=activeTemplate.blocks.filter(block=>selectedBlockIds.includes(block.id)&&block.visible!==false);
  const selectSingleBlock=blockId=>{
    setSelectedBlockId(blockId);
    setSelectedBlockIds(blockId?[blockId]:[]);
  };
  const selectedGroupCandidate=selectedBlocks[0]?.groupId||"";
  const selectedPersistentGroupId=Boolean(selectedGroupCandidate)&&selectedBlockIds.length>0
    &&selectedBlockIds.every(id=>activeTemplate.blocks.find(block=>block.id===id)?.groupId===selectedGroupCandidate)
    &&selectedBlocks.every(block=>block.groupId===selectedGroupCandidate)
    ?selectedGroupCandidate
    :"";
  const selectedPersistentGroupName=selectedPersistentGroupId
    ?(activeTemplate.blocks.find(block=>block.groupId===selectedPersistentGroupId)?.groupName||"Saved group")
    :"";
  const selectedPersistentGroupSize=selectedPersistentGroupId
    ?activeTemplate.blocks.filter(block=>block.groupId===selectedPersistentGroupId).length
    :0;
  const selectedArrangementBlocks=selectedPersistentGroupId
    ?activeTemplate.blocks.filter(block=>block.groupId===selectedPersistentGroupId)
    :selectedBlocks;
  const selectedArrangementCount=selectedArrangementBlocks.length;
  const selectedArrangementBounds=selectedArrangementBlocks.length?{
    left:Math.min(...selectedArrangementBlocks.map(block=>Number(block.x)||0)),
    top:Math.min(...selectedArrangementBlocks.map(block=>Number(block.y)||0)),
    right:Math.max(...selectedArrangementBlocks.map(block=>(Number(block.x)||0)+(Number(block.w)||0))),
    bottom:Math.max(...selectedArrangementBlocks.map(block=>(Number(block.y)||0)+(Number(block.h)||0)))
  }:null;
  const layerRows=[];
  const layerGroupRows=new Map();
  activeTemplate.blocks.slice().reverse().forEach(block=>{
    if(!block.groupId){
      layerRows.push({type:"block",block});
      return;
    }
    let row=layerGroupRows.get(block.groupId);
    if(!row){
      row={type:"group",id:block.groupId,name:block.groupName||"Saved group",blocks:[]};
      layerGroupRows.set(block.groupId,row);
      layerRows.push(row);
    }
    row.blocks.push(block);
  });
  const selectBlockOrGroup=blockId=>{
    const block=activeTemplate.blocks.find(item=>item.id===blockId);
    const groupIds=block?.groupId?getInvoiceBlockGroupMemberIds(activeTemplate.blocks,block.groupId,true):[];
    const ids=groupIds.length?groupIds:[blockId];
    setSelectedBlockId(blockId);
    setSelectedBlockIds(ids);
  };
  const filteredLayerRows=filterInvoiceLayerRows(layerRows,layerSearch);
  const toggleBlockLock=blockId=>{
    const block=activeTemplate.blocks.find(item=>item.id===blockId);
    if(!block)return;
    const locked=block.locked!==true;
    updateBlock(blockId,{locked});
    setMessage((locked?"Locked ":"Unlocked ")+(block.label||block.text||"element")+". "+(locked?"Its position and size are protected until you unlock it.":"You can move and resize it again."));
  };
  const toggleLayerGroupLock=groupId=>{
    const members=activeTemplate.blocks.filter(block=>block.groupId===groupId);
    if(!members.length)return;
    const locked=!members.every(block=>isInvoiceLayerLocked(block));
    updateActive({blocks:activeTemplate.blocks.map(block=>block.groupId===groupId?{...block,locked}:block)});
    setMessage((locked?"Locked ":"Unlocked ")+(members[0].groupName||"saved group")+". "+(locked?"Its elements cannot be moved or resized until unlocked.":"Its elements can be moved and resized again."));
  };
  const toggleBlockOrGroupSelection=blockId=>{
    const block=activeTemplate.blocks.find(item=>item.id===blockId);
    const groupIds=block?.groupId?getInvoiceBlockGroupMemberIds(activeTemplate.blocks,block.groupId,true):[];
    const ids=groupIds.length?groupIds:[blockId];
    const alreadySelected=ids.every(id=>selectedBlockIds.includes(id));
    const nextIds=alreadySelected
      ?selectedBlockIds.filter(id=>!ids.includes(id))
      :[...new Set([...selectedBlockIds,...ids])];
    setSelectedBlockIds(nextIds);
    setSelectedBlockId(alreadySelected
      ?(selectedBlockId&&!ids.includes(selectedBlockId)?selectedBlockId:nextIds[nextIds.length-1]||"")
      :blockId);
  };
  const selectLayerGroup=groupId=>{
    const ids=getInvoiceBlockGroupMemberIds(activeTemplate.blocks,groupId,true);
    setSelectedBlockIds(ids);
    setSelectedBlockId(ids[ids.length-1]||"");
  };
  const toggleCollapsedLayerGroup=groupId=>{
    setCollapsedLayerGroups(current=>current.includes(groupId)
      ?current.filter(id=>id!==groupId)
      :[...current,groupId]);
  };
  const renderLayerBlock=(block,canReorder=false)=>{
    const targetKey="block:"+block.id;
    return (
      <div
        className={(selectedBlockIds.includes(block.id)?"is-selected ":"")+(isInvoiceLayerLocked(block)?"is-locked ":"")+(canReorder&&layerDropTargetId===targetKey?"is-drop-target":"")}
        key={block.id}
        onDragOver={canReorder?event=>handleLayerDragOver(event,targetKey):undefined}
        onDrop={canReorder?event=>handleLayerDrop(event,[block.id]):undefined}
      >
        {canReorder&&<span className="invoice-builder-layer-grip" draggable onDragStart={event=>startLayerDrag(event,[block.id])} onDragEnd={clearLayerDrag} title="Drag to change layer order" aria-hidden="true"><i className="bi bi-grip-vertical"/></span>}
        <button type="button" className="invoice-builder-layer-select" onClick={()=>multiSelectMode?toggleBlockOrGroupSelection(block.id):selectBlockOrGroup(block.id)} aria-pressed={selectedBlockIds.includes(block.id)}>
          <i className={"bi "+(block.type==="field"?"bi-braces":block.type==="items_table"?"bi-table":block.type==="image"||block.type==="logo"?"bi-image":block.type==="shape"?"bi-square":block.type==="divider"?"bi-dash":"bi-fonts")}/>
          <span>{block.label||block.text||block.type.replace("_"," ")}</span>
          {isInvoiceLayerLocked(block)&&<i className="bi bi-lock-fill invoice-builder-layer-locked-mark" aria-label="Locked" title="Locked position and size"/>}
        </button>
        <button type="button" className="invoice-builder-layer-lock" aria-label={(isInvoiceLayerLocked(block)?"Unlock ":"Lock ")+(block.label||"element")} aria-pressed={isInvoiceLayerLocked(block)} title={isInvoiceLayerLocked(block)?"Unlock position and size":"Lock position and size"} onClick={()=>toggleBlockLock(block.id)}>
          <i className={"bi "+(isInvoiceLayerLocked(block)?"bi-lock-fill":"bi-unlock")}/>
        </button>
        <button type="button" className="invoice-builder-layer-visibility" aria-label={(block.visible===false?"Show ":"Hide ")+(block.label||"element")} aria-pressed={block.visible!==false} title={block.visible===false?"Show element":"Hide element"} onClick={()=>updateBlock(block.id,{visible:block.visible===false})}>
          <i className={"bi "+(block.visible===false?"bi-eye-slash":"bi-eye")}/>
        </button>
        {canReorder&&<span className="invoice-builder-layer-mobile-order" role="group" aria-label="Change layer order">
          <button type="button" aria-label="Bring element forward" title="Bring forward" onClick={()=>moveLayerIds([block.id],1)}><i className="bi bi-chevron-up"/></button>
          <button type="button" aria-label="Send element backward" title="Send backward" onClick={()=>moveLayerIds([block.id],-1)}><i className="bi bi-chevron-down"/></button>
        </span>}
      </div>
    );
  };
  const visibleOcrLines=useMemo(()=>{
    if(!ocrScan)return [];
    const source=ocrView==="suggested"?ocrScan.lines.filter(line=>line.selectedField):ocrScan.lines;
    return source.slice(0,ocrShowAllLines?60:30);
  },[ocrScan,ocrView,ocrShowAllLines]);
  const suggestedOcrCount=ocrScan?.lines.filter(line=>line.selectedField).length||0;
  const ocrAvailableLineCount=ocrView==="suggested"
    ?(ocrScan?.lines.filter(line=>line.selectedField).length||0)
    :(ocrScan?.lines.length||0);
  const ocrBatchPlan=planInvoiceOcrBatchPlacement(ocrScan?.lines||[],activeTemplate.blocks,activeTemplate.elementLimit);
  const filteredFieldGroups=useMemo(()=>{
    const query=fieldSearch.trim().toLowerCase();
    return builderFieldGroups.map(group=>({...group,items:group.items.filter(([key,label])=>!query||label.toLowerCase().includes(query)||key.replace(/_/g," ").includes(query))})).filter(group=>group.items.length);
  },[fieldSearch]);
  const highlightedOcrLine=ocrScan?.lines.find(line=>line.id===highlightedOcrLineId)||null;
  const referenceReady=Boolean(activeTemplate.background?.url);
  const importedReferenceFileReady=Boolean(importedFile&&importedFileUrl===activeTemplate.background?.url);
  const designChosen=referenceReady||!firstRunTemplateSelectionRef.current;
  const liveFieldCount=firstRunTemplateSelectionRef.current&&!referenceReady
    ?0
    :activeTemplate.blocks.filter(block=>block.visible!==false&&["field","items_table","totals","logo"].includes(block.type)).length;
  const previewFields=previewInvoice?.fields||builderSampleValues;
  const previewColumns=previewInvoice?.itemColumns?.length?previewInvoice.itemColumns:DEFAULT_ITEM_COLUMNS;
  const printMargins=activeTemplate.printMargins||DEFAULT_PRINT_MARGINS;
  const printGeometry=getInvoicePrintGeometry(activeTemplate.pageSize,activeTemplate.orientation,printMargins);
  const pageContentInset=getInvoicePrintableAreaInset(activeTemplate.pageSize,activeTemplate.orientation,printMargins);
  const designWarnings=useMemo(()=>[
    ...analyzeInvoiceLayout(activeTemplate.blocks,previewColumns),
    ...estimateInvoiceTextOverflow(activeTemplate.blocks,previewFields,{pageSize:activeTemplate.pageSize,orientation:activeTemplate.orientation,printMargins}),
    ...getInvoiceMarginWarnings(activeTemplate.pageSize,activeTemplate.orientation,printMargins)
  ],[activeTemplate.blocks,activeTemplate.pageSize,activeTemplate.orientation,previewColumns,previewFields,printMargins]);
  const layoutOptimizationSuggestions=useMemo(()=>buildInvoiceLayoutOptimizationSuggestions(activeTemplate.blocks,previewColumns,designWarnings),[activeTemplate.blocks,previewColumns,designWarnings]);
  const renderedLayoutPlanContext={
    templateId:activeTemplate.id,
    pageSize:activeTemplate.pageSize,
    orientation:activeTemplate.orientation,
    printMargins:activeTemplate.printMargins||{},
    background:activeTemplate.background||{},
    defaultColumns:previewColumns
  };
  const renderedLayoutPlanContextSnapshot=JSON.stringify(renderedLayoutPlanContext);
  const renderedLayoutOptimizationSuggestions=useMemo(()=>[
    ...layoutOptimizationSuggestions,
    ...buildInvoiceRenderedLayoutOptimizationSuggestions(activeTemplate.blocks,printPreviewAudit?.warnings||[],previewColumns)
  ],[activeTemplate.blocks,layoutOptimizationSuggestions,printPreviewAudit?.warnings,previewColumns]);
  useEffect(()=>{
    if(layoutPlanPreview&&(layoutPlanPreview.baseSnapshot!==JSON.stringify(activeTemplate.blocks)||layoutPlanPreview.suggestionsSnapshot!==JSON.stringify(layoutOptimizationSuggestions)
      ||layoutPlanPreview.contextSnapshot!==renderedLayoutPlanContextSnapshot)){
      setLayoutPlanPreview(null);
    }
  },[layoutPlanPreview,activeTemplate.blocks,layoutOptimizationSuggestions,renderedLayoutPlanContextSnapshot]);
  useEffect(()=>{
    if(renderedLayoutPlanPreview&&
      (renderedLayoutPlanPreview.baseSnapshot!==JSON.stringify(activeTemplate.blocks)||
       renderedLayoutPlanPreview.suggestionsSnapshot!==JSON.stringify(renderedLayoutOptimizationSuggestions)
      ||renderedLayoutPlanPreview.contextSnapshot!==renderedLayoutPlanContextSnapshot)){
      coordinatedPrintPreviewRequestRef.current+=1;
      setCoordinatedPrintPreviewOpen(false);
      setCoordinatedPrintPreviewHtml("");
      setCoordinatedPrintPreviewLoading(false);
      setCoordinatedPrintPreviewReady(false);
      setCoordinatedPrintPreviewAudit(null);
      setCoordinatedPrintPreviewError("");
      setRenderedLayoutPlanPreview(null);
    }
  },[renderedLayoutPlanPreview,activeTemplate.blocks,renderedLayoutOptimizationSuggestions,renderedLayoutPlanContextSnapshot]);

  const applyDesign=next=>{
    currentDesignRef.current=next;
    setLocalDesign(next);
    setPrintPreviewHtml("");
    setPrintPreviewOpen(false);
    setPrintPreviewReady(false);
    setPrintPreviewAudit(null);
    onChange?.(next);
  };
  const pushHistory=snapshot=>{
    const current=historyRef.current;
    const next={past:[...current.past.slice(-49),snapshot],future:[]};
    historyRef.current=next;
    setHistory(next);
  };
  const updateDesign=(next,options={})=>{
    if(options.recordHistory!==false&&currentDesignRef.current!==next)pushHistory(currentDesignRef.current);
    if(firstRunTemplateSelectionRef.current&&currentDesignRef.current!==next){
      firstRunTemplateSelectionRef.current=false;
    }
    applyDesign(next);
  };
  const undo=()=>{
    const current=historyRef.current;
    if(!current.past.length)return;
    const previous=current.past[current.past.length-1];
    const next={past:current.past.slice(0,-1),future:[currentDesignRef.current,...current.future].slice(0,50)};
    historyRef.current=next;
    setHistory(next);
    applyDesign(previous);
  };
  const redo=()=>{
    const current=historyRef.current;
    if(!current.future.length)return;
    const nextDesign=current.future[0];
    const next={past:[...current.past,currentDesignRef.current].slice(-50),future:current.future.slice(1)};
    historyRef.current=next;
    setHistory(next);
    applyDesign(nextDesign);
  };
  useEffect(()=>{
    const handleShortcut=event=>{
      const builderOverlay=event.target?.closest?.(".invoice-builder-overlay");
      const shortcuts=shortcutActionsRef.current;
      if(!shortcuts)return;
      const isActiveCanvasDrag=Boolean(shortcuts.isDragging);
      if(!builderOverlay&&!(event.key==="Escape"&&isActiveCanvasDrag))return;
      if(event.isComposing||event.altKey)return;
      if(builderOverlay&&event.target.closest("input,textarea,select,[contenteditable=true]"))return;
      const activeDialog=event.target?.closest?.('[role="dialog"],[role="alertdialog"]');
      if(activeDialog&&activeDialog!==builderOverlay)return;
      const busy=shortcuts.saving||shortcuts.uploading||shortcuts.htmlImporting||shortcuts.elementImageLoading;
      const action=getInvoiceBuilderShortcutAction(event,{
        snapToGrid:shortcuts.snapToGrid,
        snapGridStep:shortcuts.snapGridStep,
        isDragging:shortcuts.isDragging
      });
      if(!action)return;
      if(action==="cancel-drag"){
        if(!busy){
          event.preventDefault();
          shortcuts.cancelDrag?.();
        }
        return;
      }
      if(action==="save"){
        event.preventDefault();
        if(!busy)shortcuts.save();
        return;
      }
      if(busy)return;
      if(action==="undo"){
        event.preventDefault();
        shortcuts.undo();
        return;
      }
      if(action==="redo"){
        event.preventDefault();
        shortcuts.redo();
        return;
      }
      if(action==="duplicate"){
        if(!shortcuts.selectedBlock)return;
        event.preventDefault();
        shortcuts.duplicateSelectedBlock();
        return;
      }
      if(action==="delete"){
        if(!shortcuts.selectedBlockId)return;
        event.preventDefault();
        if(shortcuts.selectedArrangementBlocks.length>1)shortcuts.removeSelectedBlocks();
        else shortcuts.removeBlock();
        return;
      }
      if(action.type==="nudge"){
        if(!shortcuts.selectedBlockId)return;
        event.preventDefault();
        shortcuts.nudgeSelectedBlocks(action.dx,action.dy,action.step);
      }
    };
    window.addEventListener("keydown",handleShortcut);
    return ()=>window.removeEventListener("keydown",handleShortcut);
  },[]);
  const updateActive=(patch,options={})=>{
    updateDesign({...localDesign,templates:localDesign.templates.map(template=>template.id===activeTemplate.id?{...template,...patch}:template)},options);
  };
  updateActiveRef.current=updateActive;
  const updateBlock=(blockId,patch,options={})=>{
    updateActive({blocks:activeTemplate.blocks.map(block=>block.id===blockId?{...block,...patch}:block)},options);
  };
  const nudgeSelectedBlocks=(dx,dy,step=1)=>{
    const selection=selectedArrangementBlocks;
    if(!areInvoiceLayersMovable(selection)){setMessage("Unlock every selected element before moving it.");return;}
    if(selection.length>1&&selectedArrangementBounds){
      const bounds=selectedArrangementBounds;
      const gridPosition=snapToGrid
        ?getInvoiceGridSnapPosition(bounds.left+dx*step,bounds.top+dy*step,bounds.right-bounds.left,bounds.bottom-bounds.top,snapGridStep)
        :null;
      const moveX=gridPosition?gridPosition.x-bounds.left:clamp(dx*step,-bounds.left,100-bounds.right);
      const moveY=gridPosition?gridPosition.y-bounds.top:clamp(dy*step,-bounds.top,100-bounds.bottom);
      if(Math.abs(moveX)<0.0001&&Math.abs(moveY)<0.0001)return;
      const patches=getInvoiceGroupMovePatches(selection,moveX,moveY);
      const byId=new Map(patches.map(patch=>[patch.id,patch]));
      updateActive({blocks:activeTemplate.blocks.map(block=>byId.has(block.id)
        ?{...block,x:byId.get(block.id).x,y:byId.get(block.id).y}
        :block
      )});
      return;
    }
    const block=selection[0]||selectedBlock;
    if(!block)return;
    const nextPosition=snapToGrid
      ?getInvoiceGridSnapPosition(block.x+dx*step,block.y+dy*step,block.w,block.h,snapGridStep)
      :{
        x:clamp(block.x+dx*step,0,100-block.w),
        y:clamp(block.y+dy*step,0,100-block.h)
      };
    updateBlock(block.id,{x:nextPosition.x,y:nextPosition.y});
  };
  const groupSelectedBlocks=()=>{
    if(selectedBlocks.length<2)return;
    const existingGroupCount=new Set(activeTemplate.blocks.map(block=>block.groupId).filter(Boolean)).size;
    const groupId=createId("invoice-group");
    const groupName="Group "+(existingGroupCount+1);
    const memberIds=expandInvoiceBlockGroupSelection(activeTemplate.blocks,selectedBlockIds);
    const blocks=assignInvoiceBlockGroup(activeTemplate.blocks,memberIds,groupId,groupName);
    if(blocks===activeTemplate.blocks)return;
    updateActive({blocks});
    setSelectedBlockIds(memberIds);
    setSelectedBlockId(selectedBlocks[selectedBlocks.length-1].id);
    setMessage(groupName+" saved with "+memberIds.length+" elements. They will stay together when you reopen this design.");
  };
  const ungroupSelectedBlocks=()=>{
    const result=ungroupInvoiceBlocks(activeTemplate.blocks,selectedBlockIds);
    if(!result.affectedIds.length){
      setMessage("Select a saved group before ungrouping.");
      return;
    }
    updateActive({blocks:result.blocks});
    const visibleIds=new Set(activeTemplate.blocks.filter(block=>block.visible!==false).map(block=>block.id));
    const nextIds=selectedBlockIds.filter(id=>visibleIds.has(id));
    setSelectedBlockIds(nextIds);
    setSelectedBlockId(nextIds.includes(selectedBlockId)?selectedBlockId:nextIds[nextIds.length-1]||"");
    setMessage("Ungrouped "+result.affectedIds.length+" elements. Their positions and appearance are unchanged.");
  };
  const moveSelectedBlocksTo=(axis,value)=>{
    if(!selectedArrangementBounds||!["x","y"].includes(axis))return;
    if(!areInvoiceLayersMovable(selectedArrangementBlocks)){setMessage("Unlock every selected element before changing its position.");return;}
    if(String(value).trim()==="")return;
    const requested=Number(value);
    if(!Number.isFinite(requested))return;
    const currentStart=axis==="x"?selectedArrangementBounds.left:selectedArrangementBounds.top;
    const currentEnd=axis==="x"?selectedArrangementBounds.right:selectedArrangementBounds.bottom;
    const targetStart=clamp(requested,0,Math.max(0,100-(currentEnd-currentStart)));
    const delta=targetStart-currentStart;
    if(Math.abs(delta)<0.0001)return;
    const patches=getInvoiceGroupMovePatches(selectedArrangementBlocks,axis==="x"?delta:0,axis==="y"?delta:0);
    const byId=new Map(patches.map(patch=>[patch.id,patch]));
    if(!byId.size)return;
    updateActive({blocks:activeTemplate.blocks.map(block=>byId.has(block.id)
      ?{...block,...byId.get(block.id)}
      :block
    )});
  };
  const renameSelectedGroup=value=>{
    if(!selectedPersistentGroupId)return;
    const groupName=String(value||"").trim().slice(0,40);
    if(!groupName||groupName===selectedPersistentGroupName)return;
    updateActive({blocks:activeTemplate.blocks.map(block=>block.groupId===selectedPersistentGroupId
      ?{...block,groupName}
      :block
    )});
  };
  const toggleLayerGroupVisibility=groupId=>{
    const members=activeTemplate.blocks.filter(block=>block.groupId===groupId);
    if(!members.length)return;
    const nextVisible=members.every(block=>block.visible===false);
    updateActive({blocks:activeTemplate.blocks.map(block=>block.groupId===groupId
      ?{...block,visible:nextVisible}
      :block
    )});
  };
  const alignSelectedBlock=alignment=>{
    if(selectedBlock?.locked===true){setMessage("Unlock this element before changing its position.");return;}
    const patch=getInvoiceBlockAlignmentPatch(selectedBlock,alignment);
    if(patch)updateBlock(selectedBlock.id,patch);
  };
  const placeSelectedBlock=preset=>{
    if(!selectedBlock||!areInvoiceLayersMovable([selectedBlock])){
      setMessage("Unlock this element before changing its position.");
      return;
    }
    const patch=getInvoiceBlockPositionPresetPatch(selectedBlock,preset);
    if(!patch){
      setMessage("Choose a valid page position.");
      return;
    }
    const changed=Math.abs(Number(selectedBlock.x)-patch.x)>0.001||Math.abs(Number(selectedBlock.y)-patch.y)>0.001;
    if(!changed){
      setMessage("This element is already in that page position.");
      return;
    }
    updateBlock(selectedBlock.id,patch);
    setMessage("Placed "+(selectedBlock.label||"element")+" at "+preset.replace(/-/g," ")+". Its size and text size are unchanged.");
  };
  const fitSelectedTextBox=()=>{
    if(!selectedBlock||!["text","field"].includes(selectedBlock.type))return;
    if(!areInvoiceLayersMovable([selectedBlock])){
      setMessage("Unlock this element before changing its height.");
      return;
    }
    const isMobile=window.matchMedia?.("(max-width: 760px)").matches||false;
    const returnToEdit=isMobile&&mobilePanel==="settings";
    const measureAndFit=()=>{
      const canvas=canvasRef.current;
      const canvasHeight=canvas?.getBoundingClientRect()?.height||0;
      const element=canvas
        ?Array.from(canvas.querySelectorAll("[data-invoice-block-id]"))
          .find(node=>node.dataset.invoiceBlockId===selectedBlock.id)
        :null;
      const finish=()=>{if(returnToEdit)switchMobilePanel("settings");};
      if(!canvasHeight||!element){
        setMessage("The page could not be measured. Open the Page tab and try again.");
        finish();
        return;
      }
      const overflow=Math.max(0,element.scrollHeight-element.clientHeight);
      if(overflow<=1){
        setMessage("This text already fits inside its box. Font size has not been changed.");
        finish();
        return;
      }
      const fitPatch=getInvoiceTextFitHeightPatch(selectedBlock,{overflowPx:overflow,canvasHeight});
      if(!fitPatch||!fitPatch.changed){
        setMessage("There is no more room below this element. Move it higher or widen the box to show all text.");
        finish();
        return;
      }
      updateBlock(selectedBlock.id,{h:fitPatch.h});
      setMessage((fitPatch.capped
        ?"Expanded the text box as far as the page allows. Move it higher or widen it to show the remaining text. "
        :"Expanded the text box to reveal all content. "
      )+"Font size remains "+(Number(selectedBlock.fontSize)||12)+" px.");
      finish();
    };
    if(returnToEdit){
      switchMobilePanel("design");
      window.requestAnimationFrame(()=>window.requestAnimationFrame(measureAndFit));
      return;
    }
    measureAndFit();
  };
  const alignSelectedBlocks=alignment=>{
    if(!areInvoiceLayersMovable(selectedArrangementBlocks)){setMessage("Unlock every selected element before arranging their positions.");return;}
    const blocksToArrange=selectedPersistentGroupId
      ?activeTemplate.blocks.filter(block=>block.groupId===selectedPersistentGroupId)
      :selectedBlocks;
    const patches=getInvoiceGroupAlignmentPatches(blocksToArrange,alignment);
    const changed=patches.filter(patch=>{
      const current=activeTemplate.blocks.find(block=>block.id===patch.id);
      return current&&Object.entries(patch).some(([key,value])=>key!=="id"&&Math.abs(Number(current[key])-value)>0.001);
    });
    if(!changed.length){
      setMessage("Those elements are already aligned that way.");
      return;
    }
    const byId=new Map(changed.map(patch=>[patch.id,patch]));
    updateActive({blocks:activeTemplate.blocks.map(block=>byId.has(block.id)?{...block,...byId.get(block.id)}:block)});
    setMessage("Aligned "+changed.length+" selected elements. Use Undo to restore their previous positions.");
  };
  const distributeSelectedBlocks=axis=>{
    if(selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))){setMessage("Unlock every selected element before changing its spacing.");return;}
    const blocksToArrange=selectedPersistentGroupId
      ?activeTemplate.blocks.filter(block=>block.groupId===selectedPersistentGroupId)
      :selectedBlocks;
    const patches=getInvoiceGroupDistributionPatches(blocksToArrange,axis);
    if(!patches.length){
      setMessage("Select at least three elements with enough space between them to distribute evenly.");
      return;
    }
    const changed=patches.filter(patch=>{
      const current=activeTemplate.blocks.find(block=>block.id===patch.id);
      return current&&Object.entries(patch).some(([key,value])=>key!=="id"&&Math.abs(Number(current[key])-value)>0.001);
    });
    if(!changed.length){
      setMessage("Those elements are already evenly spaced.");
      return;
    }
    const byId=new Map(changed.map(patch=>[patch.id,patch]));
    updateActive({blocks:activeTemplate.blocks.map(block=>byId.has(block.id)?{...block,...byId.get(block.id)}:block)});
    setMessage("Evenly spaced "+changed.length+" selected elements. Use Undo to restore their previous positions.");
  };

  const openLayoutPlanPreview=()=>{
    const preview=buildInvoiceLayoutOptimizationPlanPreview(activeTemplate.blocks,layoutOptimizationSuggestions,previewColumns,renderedLayoutPlanContext);
    if(!preview||!preview.appliedCount){
      setLayoutPlanPreview(null);
      setMessage("No safe layout changes are ready to review. Check the current design suggestions.");
      return;
    }
    setLayoutPlanPreview(preview);
  };
  const applyLayoutPlanPreview=()=>{
    if(!layoutPlanPreview)return;
    if(layoutPlanPreview.baseSnapshot!==JSON.stringify(activeTemplate.blocks)||layoutPlanPreview.suggestionsSnapshot!==JSON.stringify(layoutOptimizationSuggestions)
      ||layoutPlanPreview.contextSnapshot!==renderedLayoutPlanContextSnapshot){
      setLayoutPlanPreview(null);
      setMessage("The design changed while this review was open. Review the latest suggestions before applying.");
      return;
    }
    if(!layoutPlanPreview.appliedCount||!layoutPlanPreview.changes.length){
      setLayoutPlanPreview(null);
      setMessage("There are no safe changes to apply.");
      return;
    }
    updateActive({blocks:layoutPlanPreview.blocks});
    selectSingleBlock(layoutPlanPreview.changes[0].blockId||selectedBlockId);
    const appliedCount=layoutPlanPreview.appliedCount;
    const skippedCount=layoutPlanPreview.skippedCount;
    setLayoutPlanPreview(null);
    setMessage(appliedCount+" reviewed layout change(s) applied in one step."+
      (skippedCount?" "+skippedCount+" suggestion(s) were skipped.":"")+
      " Use Undo to restore the previous design.");
  };
  const openRenderedLayoutPlanPreview=()=>{
    const preview=buildInvoiceLayoutOptimizationPlanPreview(activeTemplate.blocks,renderedLayoutOptimizationSuggestions,previewColumns,renderedLayoutPlanContext);
    if(!preview||!preview.appliedCount){
      setRenderedLayoutPlanPreview(null);
      setMessage("No coordinated layout changes are safe to apply. Review the remaining print findings manually.");
      return;
    }
    setRenderedLayoutPlanPreview(preview);
  };
  const applyRenderedLayoutPlanPreview=()=>{
    if(!renderedLayoutPlanPreview)return;
    if(renderedLayoutPlanPreview.baseSnapshot!==JSON.stringify(activeTemplate.blocks)||
      renderedLayoutPlanPreview.suggestionsSnapshot!==JSON.stringify(renderedLayoutOptimizationSuggestions)
      ||renderedLayoutPlanPreview.contextSnapshot!==renderedLayoutPlanContextSnapshot){
      setRenderedLayoutPlanPreview(null);
      setMessage("The invoice layout or measured findings changed. Run the print check again before applying.");
      return;
    }
    if(!renderedLayoutPlanPreview.appliedCount||!renderedLayoutPlanPreview.changes.length){
      setRenderedLayoutPlanPreview(null);
      setMessage("There are no safe coordinated changes to apply.");
      return;
    }
    updateActive({blocks:renderedLayoutPlanPreview.blocks});
    selectSingleBlock(renderedLayoutPlanPreview.changes[0].blockId||selectedBlockId);
    const count=renderedLayoutPlanPreview.appliedCount;
    setRenderedLayoutPlanPreview(null);
    closeActualPrintPreview();
    setMessage(count+" coordinated layout change(s) applied. The next Actual print check will recalculate row heights and page distribution. Use Undo to restore the previous design.");
  };
  const openColumnOptimizationPreview=issue=>{
    const block=activeTemplate.blocks.find(item=>item.id===issue?.blockId);
    const preview=block?.type==="blank_table"
      ?buildInvoiceBlankTableColumnOptimizationPreview(block,issue)
      :buildInvoiceColumnOptimizationPreview(block,issue,previewColumns);
    if(!preview){
      setMessage("A safe width change is not available for this column. Check that the table columns total 100% and try again.");
      return;
    }
    // The shared comparison panel expects a stable key on each display row.
    // Blank-table columns are persisted by ID; add a view-only key without
    // modifying the raw columns captured by the stale-preview apply check.
    const displayPreview=block?.type==="blank_table"?{
      ...preview,
      beforeColumns:preview.beforeColumns.map((column,index)=>({
        ...column,
        key:String(column?.id||("column-"+(index+1))),
        label:String(column?.label||("Column "+(index+1)))
      })),
      afterColumns:preview.afterColumns.map((column,index)=>({
        ...column,
        key:String(column?.id||("column-"+(index+1))),
        label:String(column?.label||("Column "+(index+1)))
      }))
    }:preview;
    setColumnOptimizationPreview(displayPreview);
  };
  const applyColumnOptimizationPreview=()=>{
    if(!columnOptimizationPreview)return;
    const result=applyInvoiceLayoutOptimizationSuggestion(
      activeTemplate.blocks,
      columnOptimizationPreview.suggestion,
      previewColumns
    );
    if(!result.changed){
      setMessage(result.reason||"The column layout changed. Preview the recommendation again.");
      setColumnOptimizationPreview(null);
      return;
    }
    updateActive({blocks:result.blocks});
    selectSingleBlock(columnOptimizationPreview.suggestion.blockId);
    const target=columnOptimizationPreview.targetColumnLabel;
    const nextWidth=columnOptimizationPreview.suggestedTargetWidth;
    setColumnOptimizationPreview(null);
    closeActualPrintPreview();
    setMessage(target+" column adjusted to "+nextWidth.toFixed(1)+"%. Use Undo to restore the previous widths, then reopen Actual print to check the result.");
  };
  const addBlock=(type,fieldKey,position,dimensions={},extra={})=>{
    const elementLimit=Math.min(300,Math.max(80,Number(activeTemplate.elementLimit)||80));
    if(activeTemplate.blocks.length>=elementLimit){setError("This design has reached its "+elementLimit+" element limit. Increase the limit in Design settings or remove an unused element.");return;}
    const label=type==="field"?(builderFieldLabels[fieldKey]||(documentType==="quotation"?"Quotation field":"Invoice field")):type==="items_table"?(documentType==="quotation"?"Quotation items":"Invoice items"):type==="blank_table"?"Blank table":type==="totals"?(documentType==="quotation"?"Quotation totals":"Invoice totals"):type==="text"?"Text":type==="divider"?"Divider":type==="shape"?"Accent shape":type==="image"?"Image":"Business logo";
    const id=createId("block");
    const width=dimensions.w??(type==="items_table"||type==="blank_table"?55:type==="totals"?28:type==="logo"?15:30);
    const height=dimensions.h??(type==="items_table"?18:type==="blank_table"?16:type==="totals"?16:type==="logo"?12:5);
    const x=clamp(position?.x??34,0,100-width);
    const y=clamp(position?.y??40,0,100-height);
    const newBlock=makeBlock(id,type,fieldKey,label,x,y,width,height,{showLabel:type==="field"?!activeTemplate.background?.url:false,...extra});
    if(type==="text")newBlock.text="Your text";
    if(type==="items_table"){
      newBlock.fontSize=10.8;
      newBlock.autoFitText=false;
    }
    if(type==="blank_table"){
      newBlock.fontSize=10.5;
      newBlock.tableColumns=[{id:"column-1",label:"",width:100}];
      newBlock.tableRows=[[""]];
      newBlock.tableShowHeader=false;
      newBlock.tableHeaderBackground="#edf2f7";
      newBlock.tableHeaderColor="#334155";
      newBlock.tableRowBackground="#ffffff";
      newBlock.tableAlternateRowBackground="#f8fafc";
      newBlock.tableBorderColor="#cbd5e1";
      newBlock.tableBorderWidth=0.7;
      newBlock.tableCellPadding=4;
      newBlock.alternateRows=true;
    }
    updateActive({blocks:type==="shape"?[newBlock,...activeTemplate.blocks]:[...activeTemplate.blocks,newBlock]});
    selectSingleBlock(id);
    switchMobilePanel("design");
  };
  const findOpenPalettePosition=(width,height)=>{
    const occupied=activeTemplate.blocks.filter(block=>block.visible!==false);
    const candidates=[];
    const rowGap=Math.max(7,height+2);
    const columnGap=Math.max(8,width+3);
    for(let y=6;y<=94-height;y+=rowGap){
      for(let x=6;x<=94-width;x+=columnGap){
        let overlap=0;
        occupied.forEach(block=>{
          const intersectionWidth=Math.max(0,Math.min(x+width,block.x+block.w)-Math.max(x,block.x));
          const intersectionHeight=Math.max(0,Math.min(y+height,block.y+block.h)-Math.max(y,block.y));
          overlap+=intersectionWidth*intersectionHeight;
        });
        candidates.push({x,y,score:overlap*100+Math.abs(x-35)+Math.abs(y-38)*0.45});
      }
    }
    candidates.sort((a,b)=>a.score-b.score);
    return candidates[0]?{x:candidates[0].x,y:candidates[0].y}:{x:6,y:6};
  };

  const addPaletteField=(fieldKey)=>{
    const type=fieldKey==="items"?"items_table":fieldKey==="totals"?"totals":fieldKey==="logo"?"logo":"field";
    const dimensions=type==="items_table"?{w:88,h:22}:type==="totals"?{w:32,h:15}:type==="logo"?{w:15,h:12}:{w:30,h:5};
    addBlock(type,fieldKey,findOpenPalettePosition(dimensions.w,dimensions.h),dimensions);
    switchMobilePanel("design");
  };

  const applySmartLayout=({repositionExisting=false}={})=>{
    if(!layoutScan)return;
    const plan=buildInvoiceSmartLayout(layoutScan);
    const blocks=activeTemplate.blocks.map(block=>({...block}));
    let tableBlockId="";
    let addedCount=0;
    let repositionedCount=0;
    let restoredCount=0;
    let lockedCount=0;
    let changed=false;
    plan.blocks.forEach(suggestion=>{
      const existingIndex=blocks.findIndex(block=>
        suggestion.type==="items_table"
          ?block.type==="items_table"
          :suggestion.type==="totals"
            ?block.type==="totals"
            :suggestion.type==="logo"
              ?block.type==="logo"
              :block.type==="field"&&block.fieldKey===suggestion.fieldKey
      );
      const patch={
        x:suggestion.x,y:suggestion.y,w:suggestion.w,h:suggestion.h,
        visible:true,
        ...(suggestion.type==="field"?{showLabel:false}:{}),
        ...(suggestion.fontSize?{fontSize:suggestion.fontSize}:{}),
        ...(suggestion.bold!==undefined?{bold:suggestion.bold}:{}),
        ...(suggestion.align?{align:suggestion.align}:{})
      };
      if(existingIndex>=0){
        const existing=blocks[existingIndex];
        if(suggestion.type==="items_table")tableBlockId=existing.id;
        if(isInvoiceLayerLocked(existing)){
          lockedCount+=1;
          return;
        }
        if(existing.visible===false)restoredCount+=1;
        if(repositionExisting){
          const hasGeometryChange=["x","y","w","h"].some(key=>Number(existing[key])!==Number(patch[key]));
          const hasStyleChange=["fontSize","bold","align","showLabel"].some(key=>
            Object.prototype.hasOwnProperty.call(patch,key)&&existing[key]!==patch[key]
          );
          if(hasGeometryChange)repositionedCount+=1;
          if(hasGeometryChange||hasStyleChange||existing.visible===false){
            blocks[existingIndex]={...existing,...patch};
            changed=true;
          }
        }else{
          const restorePatch={visible:true,...(suggestion.type==="field"?{showLabel:false}:{})};
          if(existing.visible===false||(suggestion.type==="field"&&existing.showLabel!==false)){
            blocks[existingIndex]={...existing,...restorePatch};
            changed=true;
          }
        }
      }else{
        const id=createId("auto");
        const created=makeBlock(id,suggestion.type,suggestion.fieldKey,suggestion.label,
          suggestion.x,suggestion.y,suggestion.w,suggestion.h,{
            ...patch,
            ...(suggestion.type==="items_table"?{autoFitText:false}:{})
          });
        blocks.push(created);
        addedCount+=1;
        changed=true;
        if(suggestion.type==="items_table")tableBlockId=id;
      }
    });
    if(changed)updateActive({blocks});
    if(tableBlockId)selectSingleBlock(tableBlockId);
    const actions=[];
    if(addedCount)actions.push("added "+addedCount+" missing field"+(addedCount===1?"":"s"));
    if(repositionedCount)actions.push("repositioned "+repositionedCount+" existing element"+(repositionedCount===1?"":"s"));
    if(restoredCount)actions.push("restored "+restoredCount+" hidden field"+(restoredCount===1?"":"s"));
    if(!changed){
      setMessage((repositionExisting
        ?"No matching editable fields needed repositioning."
        :"No missing fields needed adding. Existing positions were kept.")+
        (lockedCount?" "+lockedCount+" locked element"+(lockedCount===1?" was":"s were")+" left unchanged.":""));
      return;
    }
    const layoutDescription=plan.tableDetected
      ?"the detected item table"
      :"the standard starting layout";
    setMessage(actions.join(" and ")+". Applied around "+layoutDescription+". "+
      (repositionExisting
        ?"Undo restores the previous positions. "
        :"Existing positions were kept; use Reposition existing fields only when you want to move them. ")+
      (lockedCount?lockedCount+" locked element"+(lockedCount===1?" was":"s were")+" left unchanged. ":"")+
      "Review the page before printing.");
  };

  const placeFieldOnCanvas=event=>{
    if(!placingField||!placementField||!canvasRef.current)return;
    const rect=canvasRef.current.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const clickX=clamp((event.clientX-rect.left)/rect.width*100,0,100);
    const clickY=clamp((event.clientY-rect.top)/rect.height*100,0,100);
    const type=placementField==="items"?"items_table":placementField==="totals"?"totals":placementField==="logo"?"logo":"field";
    const dimensions=type==="items_table"?{w:88,h:22}
      :type==="totals"?{w:32,h:17}
      :type==="logo"?{w:15,h:12}
      :placementField==="terms"||placementField==="bank_details"?{w:44,h:10}
      :placementField==="amount_words"?{w:58,h:7}
      :placementField==="company_name"?{w:52,h:7}
      :{w:38,h:5};
    const x=clamp(clickX-dimensions.w/2,0,100-dimensions.w);
    const y=clamp(clickY-dimensions.h/2,0,100-dimensions.h);
    const existing=type==="field"
      ?activeTemplate.blocks.find(block=>block.type==="field"&&block.fieldKey===placementField)
      :activeTemplate.blocks.find(block=>block.type===type);
    if(existing){
      updateBlock(existing.id,{x,y,...dimensions,visible:true,...(type==="field"&&activeTemplate.background?.url?{showLabel:false}:{})});
      selectSingleBlock(existing.id);
    }else addBlock(type,placementField,{x,y},dimensions);
    setPlacingField(false);
    setMessage((builderFieldLabels[placementField]||"Invoice element")+" positioned. You can drag or resize it on the page.");
  };
  const canReplaceUntouchedStarterTemplate=()=>{
    const starter=starterTemplateSnapshotRef.current;
    return Boolean(
      firstRunTemplateSelectionRef.current&&
      !localDesign.enabled&&
      localDesign.templates.length===1&&
      starter&&
      activeTemplate.id===starter.id&&
      JSON.stringify(activeTemplate.blocks)===starter.blocks&&
      activeTemplate.pageSize===starter.pageSize&&
      activeTemplate.orientation===starter.orientation
    );
  };
  const installSelectedTemplate=template=>{
    const replaceStarter=canReplaceUntouchedStarterTemplate();
    const templates=replaceStarter
      ?[template]
      :[...localDesign.templates,template];
    firstRunTemplateSelectionRef.current=false;
    updateDesign({...localDesign,activeTemplateId:template.id,templates});
    selectSingleBlock(getInvoiceTemplatePrimaryEditableBlockId(template));
    switchMobilePanel("design");
    setShowTemplateLibrary(false);
    setConfirmDeleteTemplate(false);
    setMessage(template.name+" is ready. Business, customer, invoice, item and payment sections are already placed. Select any element to adjust it.");
  };
  const chooseTemplate=key=>{
    if(!canReplaceUntouchedStarterTemplate()&&localDesign.templates.length>=12){
      setError("You can keep up to 12 invoice designs. Delete an unused design before adding another.");
      return;
    }
    const template=createInvoiceDesignTemplate(createId("design"),key);
    installSelectedTemplate(template);
  };
  const createBlankDesign=()=>{
    if(!canReplaceUntouchedStarterTemplate()&&localDesign.templates.length>=12){
      setError("You can keep up to 12 invoice designs. Delete an unused design first.");
      return;
    }
    const template=createBlankInvoiceDesignTemplate(createId("blank"),"My blank invoice");
    const replaceStarter=canReplaceUntouchedStarterTemplate();
    firstRunTemplateSelectionRef.current=false;
    updateDesign({
      ...localDesign,
      activeTemplateId:template.id,
      templates:replaceStarter?[template]:[...localDesign.templates,template]
    });
    selectSingleBlock("");
    switchMobilePanel("design");
    setShowTemplateLibrary(false);
    setConfirmDeleteTemplate(false);
    setMessage("Blank design created. Add fields, text, images, dividers and accent shapes from the left panel.");
  };
  const deleteActiveTemplate=()=>{
    if(!confirmDeleteTemplate){setConfirmDeleteTemplate(true);return;}
    if(localDesign.templates.length===1){
      const blank=createBlankInvoiceDesignTemplate(createId("blank"),"My blank invoice");
      updateDesign({...localDesign,enabled:false,activeTemplateId:blank.id,templates:[blank]});
      selectSingleBlock("");setConfirmDeleteTemplate(false);
      setMessage("The design was deleted. A blank design is ready to customize.");return;
    }
    const remaining=localDesign.templates.filter(template=>template.id!==activeTemplate.id);
    const next=remaining[0];
    updateDesign({...localDesign,activeTemplateId:next.id,templates:remaining});
    selectSingleBlock(next.blocks[0]?.id||"");setConfirmDeleteTemplate(false);
    setMessage(activeTemplate.name+" deleted. Your other designs are unchanged.");
  };
  const duplicateSelectedBlock=()=>{
    if(!selectedBlock)return;
    const elementLimit=Math.min(300,Math.max(80,Number(activeTemplate.elementLimit)||80));
    if(activeTemplate.blocks.length>=elementLimit){setError("This design has reached its "+elementLimit+" element limit. Increase the limit in Design settings.");return;}
    const copy={...selectedBlock,id:createId("element"),x:clamp(selectedBlock.x+2,0,100-selectedBlock.w),y:clamp(selectedBlock.y+2,0,100-selectedBlock.h),label:(selectedBlock.label||"Element")+" copy"};
    updateActive({blocks:[...activeTemplate.blocks,copy]});selectSingleBlock(copy.id);
  };
  const moveLayerIds=(blockIds,direction)=>{
    const movingIds=expandInvoiceBlockGroupSelection(activeTemplate.blocks,blockIds);
    const movingIndexes=activeTemplate.blocks
      .map((block,index)=>movingIds.includes(block.id)?index:-1)
      .filter(index=>index>=0);
    if(!movingIndexes.length)return;
    const targetIndex=direction>0?Math.max(...movingIndexes)+1:Math.min(...movingIndexes)-1;
    const targetBlock=activeTemplate.blocks[targetIndex];
    if(!targetBlock)return;
    const result=moveInvoiceLayerStack(activeTemplate.blocks,movingIds,[targetBlock.id],direction>0?"above":"below");
    if(!result.changed)return;
    updateActive({blocks:result.blocks});
    setMessage((movingIds.length>1?"Moved "+movingIds.length+" selected elements":"Moved the selected element")+
      (direction>0?" in front of the next layer.":" behind the previous layer."));
  };
  const moveSelectedLayer=direction=>{
    if(!selectedBlock)return;
    const movingIds=selectedPersistentGroupId
      ?activeTemplate.blocks.filter(block=>block.groupId===selectedPersistentGroupId).map(block=>block.id)
      :selectedBlocks.length>1?selectedBlockIds:[selectedBlock.id];
    moveLayerIds(movingIds,direction);
  };
  const startLayerDrag=(event,blockIds)=>{
    const ids=expandInvoiceBlockGroupSelection(activeTemplate.blocks,blockIds);
    if(!event.dataTransfer||!ids.length){event.preventDefault();return;}
    event.dataTransfer.setData("application/x-invoice-layer-ids",JSON.stringify(ids));
    event.dataTransfer.effectAllowed="move";
    setLayerDropTargetId("");
  };
  const hasLayerDragData=transfer=>Array.from(transfer?.types||[]).includes("application/x-invoice-layer-ids");
  const handleLayerDragOver=(event,targetKey)=>{
    if(!hasLayerDragData(event.dataTransfer))return;
    event.preventDefault();
    event.dataTransfer.dropEffect="move";
    setLayerDropTargetId(current=>current===targetKey?current:targetKey);
  };
  const handleLayerDrop=(event,targetIds)=>{
    if(!hasLayerDragData(event.dataTransfer))return;
    event.preventDefault();
    event.stopPropagation();
    setLayerDropTargetId("");
    let movingIds=[];
    try{
      const parsed=JSON.parse(event.dataTransfer.getData("application/x-invoice-layer-ids")||"[]");
      if(Array.isArray(parsed))movingIds=parsed;
    }catch{
      setMessage("These layers could not be moved. Please try again.");
      return;
    }
    const rect=event.currentTarget.getBoundingClientRect();
    const placement=event.clientY<rect.top+rect.height/2?"above":"below";
    const expandedIds=expandInvoiceBlockGroupSelection(activeTemplate.blocks,movingIds);
    const result=moveInvoiceLayerStack(activeTemplate.blocks,expandedIds,targetIds,placement);
    if(!result.changed){
      setMessage("That layer is already in this position.");
      return;
    }
    updateActive({blocks:result.blocks});
    setSelectedBlockIds(expandedIds);
    setSelectedBlockId(expandedIds.includes(selectedBlockId)?selectedBlockId:expandedIds[0]||"");
    setMessage((expandedIds.length>1?"Moved "+expandedIds.length+" elements together":"Moved element")+
      (placement==="above"?" in front of the target layer.":" behind the target layer.")+" Use Undo to restore the previous order.");
  };
  const clearLayerDrag=()=>setLayerDropTargetId("");
  const duplicateTemplate=()=>{
    if(localDesign.templates.length>=12){setError("You can save up to 12 invoice designs.");return;}
    const copy={...activeTemplate,id:createId("copy"),name:activeTemplate.name+" copy",blocks:activeTemplate.blocks.map(block=>({...block,id:createId("block")})),background:{...activeTemplate.background}};
    updateDesign({...localDesign,activeTemplateId:copy.id,templates:[...localDesign.templates,copy]});
    selectSingleBlock(getInvoiceTemplatePrimaryEditableBlockId(copy));
    switchMobilePanel("design");
    setMessage("Design duplicated. Your original design is unchanged.");
  };
  const renameTemplate=value=>updateActive({name:value.slice(0,60)});
  const removeBlock=()=>{
    if(!selectedBlock)return;
    updateActive({blocks:activeTemplate.blocks.filter(block=>block.id!==selectedBlock.id)});
    selectSingleBlock("");
  };
  const removeSelectedBlocks=()=>{
    const ids=expandInvoiceBlockGroupSelection(activeTemplate.blocks,selectedBlockIds);
    if(ids.length<2)return;
    const removeIds=new Set(ids);
    const blocks=activeTemplate.blocks.filter(block=>!removeIds.has(block.id));
    if(blocks.length===activeTemplate.blocks.length)return;
    updateActive({blocks});
    selectSingleBlock("");
    setMessage("Deleted "+ids.length+" selected elements. Use Undo to restore them.");
  };
  const loadImportedReferenceFile=async()=>{
    const background=activeTemplate.background||{};
    const url=String(background.url||"");
    if(importedFile&&importedFileUrl===url)return importedFile;
    const file=await fetchSavedInvoiceBackgroundFile(background,activeTemplate.name);
    setImportedFile(file);
    setImportedFileUrl(url);
    return file;
  };

  const handleHtmlUpload=async file=>{
    if(!file)return;
    setError("");setMessage("");
    if(localDesign.templates.length>=12){setError("You can keep up to 12 invoice designs. Delete an unused design first.");if(htmlImportRef.current)htmlImportRef.current.value="";return;}
    setHtmlImporting(true);
    try{
      const {convertInvoiceHtml,getInvoiceHtmlImportTableSummary}=await import("../utils/invoiceHtmlImporter.js");
      const imported=await convertInvoiceHtml(file);
      const template=createBlankInvoiceDesignTemplate(createId("html"),imported.name);
      template.templateKey="html-import";template.pageSize=imported.pageSize||"A4";template.orientation=imported.orientation||"portrait";template.blocks=imported.blocks.slice(0,300);template.elementLimit=Math.min(300,Math.max(80,Math.ceil(template.blocks.length/20)*20));
      updateDesign({...localDesign,activeTemplateId:template.id,templates:[...localDesign.templates,template]});
      selectSingleBlock(template.blocks[0]?.id||"");setShowTemplateLibrary(false);
      const tableSummary=getInvoiceHtmlImportTableSummary(imported);
      const summary=imported.matchedFieldCount+" live fields, "+imported.staticTextCount+" text elements"+(imported.imageCount?", "+imported.imageCount+" embedded images":"");
      const details=[tableSummary.title,tableSummary.detail,tableSummary.warning,imported.warning].filter(Boolean).join(" ");
      setMessage("HTML design converted into editable elements: "+summary+". "+details);
    }catch(importError){setError(importError.message||"This HTML design could not be converted. Try PDF or image import instead.");}
    finally{setHtmlImporting(false);if(htmlImportRef.current)htmlImportRef.current.value="";}
  };

  const handleElementImageUpload=file=>{
    const replacementTargetId=imageReplacementTargetRef.current;
    imageReplacementTargetRef.current="";
    if(!file)return;
    if(elementImageRef.current)elementImageRef.current.value="";
    setError("");setMessage("");
    const allowed=["image/png","image/jpeg","image/webp","image/gif"];
    if(!allowed.includes(String(file.type||"").toLowerCase())){
      setError("Choose a PNG, JPG, WebP or GIF image.");
      return;
    }
    if(Number(file.size)>180*1024){
      setError("Images added as editable elements must be 180 KB or smaller. For larger artwork, import it as a PDF or image reference.");
      return;
    }
    const reader=new FileReader();
    setElementImageLoading(true);
    reader.onload=()=>{
      try{
        const imageUrl=String(reader.result||"");
        if(!imageUrl.startsWith("data:image/")){
          setError("This image could not be read.");
          return;
        }
        if(replacementTargetId){
          const target=activeTemplate.blocks.find(block=>block.id===replacementTargetId&&block.type==="image");
          if(!target){
            setError("That image element is no longer in this design. Select it again before replacing the image.");
            return;
          }
          updateBlock(replacementTargetId,{
            imageUrl,
            label:file.name||target.label||"Image"
          });
          selectSingleBlock(replacementTargetId);
          closeActualPrintPreview();
          setMessage("Image replaced. Reopen Actual print to confirm its quality and placement; use Undo to restore the previous image.");
          return;
        }
        addBlock("image","",findOpenPalettePosition(20,14),{w:20,h:14},{imageUrl,label:file.name||"Image",padding:0});
      }finally{
        setElementImageLoading(false);
      }
    };
    reader.onerror=()=>{
      setError("This image could not be read.");
      setElementImageLoading(false);
    };
    reader.onabort=()=>{
      setError("Image reading was interrupted. Choose the image again.");
      setElementImageLoading(false);
    };
    try{
      reader.readAsDataURL(file);
    }catch{
      setElementImageLoading(false);
      setError("This image could not be read.");
    }
  };

  const handleUpload=async file=>{
    if(!file)return;
    const fileName=String(file.name||"").toLowerCase();
    const fileType=String(file.type||"").toLowerCase();
    const supportedExtension=[".pdf",".jpg",".jpeg",".png",".webp"].some(extension=>fileName.endsWith(extension));
    const acceptedType=fileType==="application/pdf"||["image/jpeg","image/png","image/webp"].includes(fileType)||supportedExtension;
    if(!acceptedType){setError("Choose a PDF, JPG, PNG or WebP invoice design.");if(importRef.current)importRef.current.value="";return;}
    if(Number(file.size)>12*1024*1024){setError("This file is larger than 12 MB. Please choose a smaller invoice design.");if(importRef.current)importRef.current.value="";return;}
    printBackgroundRequestRef.current+=1;
    const importRequestId=++referenceScanRequestRef.current;
    setError("");
    setMessage("");
    setLayoutScan(null);
    setLayoutScanError("");
    setLayoutScanLoading(false);
    setImportedFile(null);
    setImportedFileUrl("");
    setReferencePageCount(1);
    setReferencePageCountKnown(false);
    setReferencePageInput("1");
    setOcrScan(null);
    setOcrError("");
    setOcrProgress({stage:"",progress:0});
    setUploading(true);
    let uploadedBackground=null;
    let uploadedPrintImageUrl="";
    try{
      const data=new FormData();
      data.append("background",file);
      const response=await axios.post(API+"/api/invoice-config/background",data,auth());
      const background=response.data||{};
      uploadedBackground=background;
      if(importRequestId!==referenceScanRequestRef.current){
        await discardInvoiceBackgroundResource(background.url);
        uploadedBackground=null;
        return;
      }
      setImportedFile(file);
      setImportedFileUrl(background.url||"");
      setOcrView("suggested");
      setHighlightedOcrLineId("");
      const isUntouchedStarter=!activeTemplate.background?.url
        &&activeTemplate.id===starterTemplateSnapshotRef.current?.id
        &&JSON.stringify(activeTemplate.blocks)===starterTemplateSnapshotRef.current?.blocks
        &&activeTemplate.pageSize===starterTemplateSnapshotRef.current?.pageSize
        &&activeTemplate.orientation===starterTemplateSnapshotRef.current?.orientation;
      const importedBlocks=isUntouchedStarter?[]:activeTemplate.blocks.map(block=>
        block.type==="field"?{...block,showLabel:false}:block
      );
      setLayoutScanLoading(true);
      let scan=null;
      let scanError="";
      let preparedPrintImage=null;
      let importedPageGeometry=null;
      try{
        if(background.type==="pdf"){
          const prepared=await prepareInvoicePdfPage(file,1);
          preparedPrintImage=prepared.printImage;
          importedPageGeometry=prepared.pageGeometry;
          scan=scanInvoicePdfPagePixels(prepared.scan);
        }else{
          scan=await scanImportedInvoiceLayout(file,1);
        }
      }catch(error){
        scanError=error.message||"This file could not be scanned automatically. Guided field placement is still available.";
      }
      if(background.type==="image"&&!scan){
        await verifyInvoiceBackgroundImageFile(file);
      }
      if(importRequestId!==referenceScanRequestRef.current){
        await discardInvoiceBackgroundResource(background.url);
        uploadedBackground=null;
        return;
      }
      const pageCount=Math.max(1,Math.min(9999,Math.floor(Number(scan?.pageCount)||1)));
      let pageNumber=Math.max(1,Math.min(pageCount,Math.floor(Number(scan?.pageNumber)||1)));
      let resolvedPageCount=pageCount;
      let pageCountKnown=background.type==="pdf"&&Boolean(scan?.pageCount);
      let printImageUrl="";
      if(background.type==="pdf"){
        if(!preparedPrintImage){
          throw new Error(scanError||
            "This PDF page could not be prepared for printing. Try a different PDF or export a fresh copy.");
        }
        const printImage=await uploadPdfPrintBackgroundImage(preparedPrintImage,background.url);
        uploadedPrintImageUrl=printImage.url;
        if(importRequestId!==referenceScanRequestRef.current){
          await discardInvoiceBackgroundResource(printImage.url);
          uploadedPrintImageUrl="";
          await discardInvoiceBackgroundResource(background.url);
          uploadedBackground=null;
          return;
        }
        pageNumber=printImage.pageNumber;
        resolvedPageCount=printImage.pageCount;
        pageCountKnown=true;
        printImageUrl=printImage.url;
      }
      const importedPaperMatch=getInvoiceImportedPaperSettings({
        isUntouchedStarter,
        currentPageSize:activeTemplate.pageSize,
        currentOrientation:activeTemplate.orientation,
        pageGeometry:importedPageGeometry,
        scanPage:scan?.page
      });
      const importedPaperWarning=getInvoiceImportedPaperWarning(
        importedPageGeometry,
        importedPaperMatch.pageSize||activeTemplate.pageSize,
        importedPaperMatch.orientation||activeTemplate.orientation
      );
      updateActive({
        templateKey:"imported",
        ...importedPaperMatch,
        ...(isUntouchedStarter?{name:file.name.replace(/\.[^.]+$/,"").slice(0,60)||"Imported invoice"}:{}),
        blocks:importedBlocks,
        background:{
          url:background.url||"",
          type:background.type||"image",
          locked:true,
          visible:true,
          pageNumber,
          pageCount:resolvedPageCount,
          pageCountKnown,
          printImageUrl
        }
      });
      uploadedBackground=null;
      uploadedPrintImageUrl="";
      setReferencePageCount(resolvedPageCount);
      setReferencePageCountKnown(pageCountKnown);
      setReferencePageInput(String(pageNumber));
      if(scan){
        setLayoutScan(scan);
        const paperMatchMessage=Object.keys(importedPaperMatch).length
          ?importedPageGeometry?.pageSize
            ?" The starter design was matched to "+importedPageGeometry.pageSize+" "+importedPaperMatch.orientation+"."
            :" The starter design's orientation was matched to "+importedPaperMatch.orientation+
              " while keeping "+activeTemplate.pageSize+" paper."
          :"";
        const completePaperMatchMessage=paperMatchMessage+importedPaperWarning;
        const pageScope=(resolvedPageCount>1
          ?" Page "+pageNumber+" of "+resolvedPageCount+" was scanned; choose another page to inspect a different part of the PDF."
          :"")+completePaperMatchMessage;
        setMessage(scan.table
          ?"Scan complete. A likely invoice item-table area was found. Apply the suggested layout and review the editable fields."+pageScope
          :"Scan complete. No clear item-table grid was found, so the assistant will use a standard layout as a starting point."+pageScope);
      }else{
        setLayoutScanError(scanError);
        setMessage((isUntouchedStarter
          ?"Your design is imported safely. The page is ready for editable fields; the original stays locked."
          :"Your new reference is imported. Existing fields were kept in place and their extra labels hidden; review their positions.")+
          importedPaperWarning);
      }
    }catch(uploadError){
      if(uploadedPrintImageUrl){
        await discardInvoiceBackgroundResource(uploadedPrintImageUrl);
      }
      if(uploadedBackground?.url){
        await discardInvoiceBackgroundResource(uploadedBackground.url);
      }
      if(importRequestId===referenceScanRequestRef.current){
        setError(uploadError.response?.data?.message||"Unable to import this design. Use a PDF, JPG, PNG or WebP file up to 12 MB.");
      }
    }finally{
      if(importRequestId===referenceScanRequestRef.current){
        setUploading(false);
        setLayoutScanLoading(false);
        if(importRef.current)importRef.current.value="";
      }
    }
  };

  const applyReferencePageSelection=async()=>{
    if(activeTemplate.background?.type!=="pdf")return;
    const requestedPage=Number(referencePageInput);
    if(!Number.isInteger(requestedPage)||requestedPage<1||requestedPage>9999
      ||(referencePageCountKnown&&requestedPage>referencePageCount)){
      setLayoutScanError(referencePageCountKnown
        ?"Choose a PDF page between 1 and "+referencePageCount+"."
        :"Choose a whole page number greater than zero.");
      return;
    }
    if(referencePageCountKnown&&requestedPage===(Number(activeTemplate.background.pageNumber)||1)){
      setLayoutScanError("");
      return;
    }
    printBackgroundRequestRef.current+=1;
    const requestId=++referenceScanRequestRef.current;
    setLayoutScanLoading(true);
    setLayoutScanError("");
    setLayoutScan(null);
    setOcrScan(null);
    setOcrError("");
    setHighlightedOcrLineId("");
    let uploadedPrintImageUrl="";
    try{
      const file=await loadImportedReferenceFile();
      if(requestId!==referenceScanRequestRef.current)return;
      const prepared=await prepareInvoicePdfPage(file,requestedPage);
      if(requestId!==referenceScanRequestRef.current)return;
      const scan=scanInvoicePdfPagePixels(prepared.scan);
      const pageCount=Math.max(1,Math.min(9999,Math.floor(Number(scan.pageCount)||1)));
      const pageNumber=Math.max(1,Math.min(pageCount,Math.floor(Number(scan.pageNumber)||requestedPage)));
      const printImage=await uploadPdfPrintBackgroundImage(prepared.printImage,activeTemplate.background.url);
      uploadedPrintImageUrl=printImage.url;
      if(requestId!==referenceScanRequestRef.current){
        await discardInvoiceBackgroundResource(printImage.url);
        uploadedPrintImageUrl="";
        return;
      }
      const nextBackground={
        ...activeTemplate.background,
        pageNumber:printImage.pageNumber,
        pageCount:printImage.pageCount||pageCount,
        pageCountKnown:true,
        printImageUrl:printImage.url
      };
      const nextDesign={
        ...localDesign,
        templates:localDesign.templates.map(template=>template.id===activeTemplate.id
          ?{...template,background:nextBackground}
          :template)
      };
      const obsoletePageResources=getInvoiceBackgroundResourcesToDiscard(localDesign,nextDesign);
      updateDesign(nextDesign);
      uploadedPrintImageUrl="";
      await Promise.all(obsoletePageResources.map(discardInvoiceBackgroundResource));
      const resolvedPageNumber=printImage.pageNumber||pageNumber;
      const resolvedPageCount=printImage.pageCount||pageCount;
      setReferencePageCount(resolvedPageCount);
      setReferencePageCountKnown(true);
      setReferencePageInput(String(resolvedPageNumber));
      setLayoutScan(scan);
      const pageScope=resolvedPageNumber!==requestedPage
        ?"This PDF has "+resolvedPageCount+" pages, so page "+resolvedPageNumber+" is the last available page."
        :resolvedPageCount>1
          ?"Page "+resolvedPageNumber+" of "+resolvedPageCount+" was scanned."
          :"The only PDF page was scanned.";
      const selectedPagePaperWarning=getInvoiceImportedPaperWarning(
        prepared.pageGeometry,
        activeTemplate.pageSize,
        activeTemplate.orientation
      );
      setMessage((scan.table
        ?"Likely item-table area found. "+pageScope+" Apply the suggested layout and review the editable fields."
        :"No clear item-table grid was found. "+pageScope+" Use the standard layout or guided field placement.")+
        selectedPagePaperWarning);
    }catch(scanError){
      if(uploadedPrintImageUrl){
        await discardInvoiceBackgroundResource(uploadedPrintImageUrl);
      }
      if(requestId===referenceScanRequestRef.current){
        setLayoutScanError(scanError.response?.data?.message||scanError.message||"This PDF page could not be scanned. The locked original remains available.");
      }
    }finally{
      if(requestId===referenceScanRequestRef.current)setLayoutScanLoading(false);
    }
  };
  useEffect(()=>{
    const background=activeTemplate.background||{};
    const url=String(background.url||"");
    const pageNumber=Math.max(1,Math.floor(Number(background.pageNumber)||1));
    if(background.type!=="pdf"||!url||background.printImageUrl)return undefined;
    const requestId=++printBackgroundRequestRef.current;
    let active=true;
    const prepareSavedPdfPage=async()=>{
      setUploading(true);
      setError("");
      try{
        const file=await fetchSavedInvoiceBackgroundFile(background,activeTemplate.name);
        if(!active||requestId!==printBackgroundRequestRef.current)return;
        const preview=await createPdfPrintBackgroundImage(file,pageNumber,url);
        if(!active||requestId!==printBackgroundRequestRef.current){
          await discardInvoiceBackgroundResource(preview.url);
          return;
        }
        updateActiveRef.current?.({
          background:{
            ...background,
            pageNumber:preview.pageNumber,
            pageCount:preview.pageCount,
            pageCountKnown:true,
            printImageUrl:preview.url
          }
        });
        setMessage("The imported PDF page is ready for printing.");
      }catch(error){
        if(active&&requestId===printBackgroundRequestRef.current){
          setError(error.response?.data?.message||error.message||"The imported PDF page could not be prepared for printing.");
        }
      }finally{
        if(active&&requestId===printBackgroundRequestRef.current)setUploading(false);
      }
    };
    prepareSavedPdfPage();
    return ()=>{
      active=false;
      if(printBackgroundRequestRef.current===requestId){
        printBackgroundRequestRef.current+=1;
        setUploading(false);
      }
    };
  },[
    activeTemplate.id,
    activeTemplate.name,
    activeTemplate.background
  ]);

  const runOcrScan=async()=>{
    if(!activeTemplate.background?.url){
      setOcrError("Import a PDF or image reference before reading printed text.");
      return;
    }
    const selectedPage=activeTemplate.background.type==="pdf"
      ?Math.max(1,Math.min(referencePageCountKnown?referencePageCount:9999,Math.floor(Number(activeTemplate.background.pageNumber)||1)))
      :1;
    setOcrLoading(true);
    setOcrError("");
    setOcrScan(null);
    setOcrProgress({stage:"Preparing page "+selectedPage,progress:0});
    try{
      const file=await loadImportedReferenceFile();
      const {scanImportedInvoiceText}=await import("../utils/invoiceOcrScanner.js");
      const result=await scanImportedInvoiceText(file,setOcrProgress,selectedPage);
      const resultPageCount=Math.max(1,Math.min(9999,Math.floor(Number(result.pageCount)||1)));
      const resultPage=Math.max(1,Math.min(resultPageCount,Math.floor(Number(result.page)||selectedPage)));
      setReferencePageCount(resultPageCount);
      setReferencePageCountKnown(activeTemplate.background.type==="pdf");
      setReferencePageInput(String(resultPage));
      if(activeTemplate.background.type==="pdf"
        &&(resultPageCount!==Number(activeTemplate.background.pageCount||1)
          ||resultPage!==Number(activeTemplate.background.pageNumber||1)
          ||activeTemplate.background.pageCountKnown!==true)){
        updateActive({background:{...activeTemplate.background,pageNumber:resultPage,pageCount:resultPageCount,pageCountKnown:true}});
      }
      setOcrScan({...result,lines:result.lines.map(line=>({...line,selectedField:line.fieldKey||"",applyToDesign:false}))});
      setOcrShowAllLines(false);
      setOcrView("suggested");
      setHighlightedOcrLineId("");
      setMessage(result.lines.length
        ?"Text recognition complete on page "+resultPage+" of "+resultPageCount+". Review each match before placing its live invoice field."
        :"No readable text was found on page "+resultPage+" of "+resultPageCount+". You can still use smart layout scanning and guided placement.");
    }catch(ocrScanError){
      setOcrError(ocrScanError.response?.data?.message||ocrScanError.message||"Text recognition could not read this file. Guided field placement is still available.");
    }finally{
      setOcrLoading(false);
    }
  };
  const updateOcrMapping=(lineId,fieldKey)=>{
    setOcrScan(previous=>previous?{
      ...previous,
      lines:previous.lines.map(line=>line.id===lineId
        ?{...line,selectedField:fieldKey,applyToDesign:false,valueBox:inferOcrValueBox({...line,selectedField:fieldKey},previous.lines)}
        :line)
    }:previous);
  };

  const toggleOcrBatchSelection=(lineId,checked)=>{
    setOcrScan(previous=>previous?{
      ...previous,
      lines:previous.lines.map(line=>line.id===lineId?{...line,applyToDesign:checked}:line)
    }:previous);
  };

  const placeOcrMapping=line=>{
    const fieldKey=line.selectedField||line.fieldKey;
    if(!fieldKey){
      setOcrError("Choose what this detected text represents before placing a field.");
      return;
    }
    const label=builderFieldLabels[fieldKey]||"invoice field";
    setPlacementField(fieldKey);
    setHighlightedOcrLineId(line.id);
    setPlacingField(true);
    setMessage("Click the value position for "+label+". The highlighted area shows what OCR matched.");
  };

  const placeOcrMappingAtDetectedArea=line=>{
    const fieldKey=line.selectedField||line.fieldKey;
    const box=line.valueBox;
    if(!fieldKey||!box){
      setOcrError("A clear printed value area was not found. Use manual placement for this line.");
      return;
    }
    const width=clamp(box.w,3,48);
    const height=clamp(box.h,2,10);
    const position={
      x:clamp(box.x,0,100-width),
      y:clamp(box.y,0,100-height)
    };
    const existing=activeTemplate.blocks.find(block=>block.type==="field"&&block.fieldKey===fieldKey);
    if(existing){
      updateBlock(existing.id,{...position,w:width,h:height,visible:true,showLabel:false});
      selectSingleBlock(existing.id);
    }else{
      addBlock("field",fieldKey,position,{w:width,h:height});
    }
    setPlacementField(fieldKey);
    setPlacingField(false);
    setHighlightedOcrLineId(line.id);
    setOcrError("");
    const placementDescription=box.kind==="estimated"?"in the suggested space":"over the detected value";
    setMessage((builderFieldLabels[fieldKey]||"Invoice field")+" placed "+placementDescription+". Check the preview and adjust its size or position if needed.");
  };
  
  const placeSelectedOcrFields=()=>{
    const plan=planInvoiceOcrBatchPlacement(ocrScan?.lines||[],activeTemplate.blocks,activeTemplate.elementLimit);
    if(!plan.placements.length){
      setOcrError("No checked fields have a clear printed value position to add or restore. Use the individual placement options for estimated or unclear positions.");
      return;
    }
    const positionPatch=item=>{
      const width=clamp(item.box.w,3,48);
      const height=clamp(item.box.h,2,10);
      return {
        x:clamp(item.box.x,0,100-width),
        y:clamp(item.box.y,0,100-height),
        w:width,
        h:height,
        visible:true,
        showLabel:false
      };
    };
    const restoreById=new Map(plan.restorations.map(item=>[
      item.existingBlockId,
      positionPatch(item)
    ]));
    const updatedBlocks=activeTemplate.blocks.map(block=>restoreById.has(block.id)
      ?{...block,...restoreById.get(block.id)}
      :block
    );
    const created=plan.additions.map(item=>{
      const position=positionPatch(item);
      return makeBlock(
        createId("ocr"),
        "field",
        item.fieldKey,
        builderFieldLabels[item.fieldKey]||"Invoice field",
        position.x,
        position.y,
        position.w,
        position.h,
        {showLabel:false}
      );
    });
    updateActive({blocks:[...updatedBlocks,...created]});
    const restoredIds=plan.restorations.map(item=>item.existingBlockId);
    const createdIds=created.map(block=>block.id);
    const selectedIds=[...restoredIds,...createdIds];
    setSelectedBlockIds(selectedIds);
    setSelectedBlockId(selectedIds[0]||"");
    setPlacementField(plan.additions[0]?.fieldKey||plan.restorations[0]?.fieldKey||"company_name");
    setPlacingField(false);
    switchMobilePanel("design");
    setOcrError("");
    const addedCount=created.length;
    const restoredCount=restoredIds.length;
    const actions=[];
    if(addedCount)actions.push("added "+addedCount+" new field"+(addedCount===1?"":"s"));
    if(restoredCount)actions.push("restored "+restoredCount+" hidden field"+(restoredCount===1?"":"s"));
    setMessage(actions.join(" and ")+". Check the selected fields on the page and adjust their position if needed. Use Undo to reverse the entire batch."+(plan.skippedCount?" "+plan.skippedCount+" checked line"+(plan.skippedCount===1?" was":"s were")+" left out because the field already exists, the position needs manual review, the field is locked, or the design limit was reached.":""));
  };

  const startMarqueeSelection=event=>{
    if(placingField||event.target!==event.currentTarget||event.button!==0||!canStartInvoiceBlockDrag(event.pointerType,touchMoveMode))return;
    const rect=canvasRef.current?.getBoundingClientRect();
    if(!rect||!rect.width||!rect.height)return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const startX=clamp((event.clientX-rect.left)/rect.width*100,0,100);
    const startY=clamp((event.clientY-rect.top)/rect.height*100,0,100);
    const next={
      pointerId:event.pointerId,
      startX,startY,currentX:startX,currentY:startY,
      startClientX:event.clientX,startClientY:event.clientY,
      didMove:false,
      additive:event.shiftKey||event.ctrlKey||event.metaKey
    };
    marqueeRef.current=next;
    setMarqueeSelection({x:startX,y:startY,w:0,h:0,didMove:false});
    setDragging({mode:"marquee"});
    setAlignmentGuides({vertical:[],horizontal:[]});
  };
  const startBlockDrag=(event,block)=>{
    if(isInvoiceLayerLocked(block))return;
    if(event.target.closest("[data-resize-handle]"))return;
    const nestedButton=event.target.closest("button");
    if(nestedButton&&nestedButton!==event.currentTarget)return;
    if(!canStartInvoiceBlockDrag(event.pointerType,touchMoveMode))return;
    if(event.shiftKey||event.ctrlKey||event.metaKey){
      event.preventDefault();
      return;
    }
    const savedGroupBlocks=block.groupId
      ?activeTemplate.blocks.filter(item=>item.groupId===block.groupId)
      :[];
    const isSavedGroupMove=savedGroupBlocks.length>1;
    const isSelectedGroupMove=selectedBlocks.length>1&&selectedBlocks.some(item=>item.id===block.id);
    const isGroupMove=isSavedGroupMove||isSelectedGroupMove;
    const moveBlocks=isSavedGroupMove?savedGroupBlocks:isSelectedGroupMove?selectedBlocks:[];
    if(!areInvoiceLayersMovable(moveBlocks))return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if(isSavedGroupMove){
      setSelectedBlockId(block.id);
      setSelectedBlockIds(savedGroupBlocks.map(item=>item.id));
    }else if(isSelectedGroupMove)setSelectedBlockId(block.id);
    else selectSingleBlock(block.id);
    const groupBlocks=isGroupMove?moveBlocks.map(item=>({id:item.id,x:item.x,y:item.y,w:item.w,h:item.h})):[];
    const next={id:block.id,mode:isGroupMove?"group-move":"move",groupBlocks,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,pointerType:event.pointerType,x:block.x,y:block.y,w:block.w,h:block.h,initialDesign:currentDesignRef.current,initialHistory:historyRef.current,didMove:false};
    draggingRef.current=next;
    setDragging(next);
  };
  const startBlockResize=(event,block,handle="se")=>{
    if(isInvoiceLayerLocked(block))return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const next={id:block.id,mode:"resize",handle,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,pointerType:event.pointerType,x:block.x,y:block.y,w:block.w,h:block.h,initialDesign:currentDesignRef.current,initialHistory:historyRef.current,didMove:false};
    draggingRef.current=next;
    selectSingleBlock(block.id);
    setDragging(next);
    setAlignmentGuides({vertical:[],horizontal:[]});
  };
  const startGroupResize=(event,blocks,handle="se")=>{
    if(!Array.isArray(blocks)||blocks.length<2)return;
    if(!areInvoiceLayersMovable(blocks)){setMessage("Unlock every selected element before resizing them together.");return;}
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const groupBlocks=blocks.map(block=>({id:block.id,x:block.x,y:block.y,w:block.w,h:block.h}));
    const next={
      id:"",
      mode:"group-resize",
      handle,
      groupBlocks,
      pointerId:event.pointerId,
      startX:event.clientX,
      startY:event.clientY,
      pointerType:event.pointerType,
      initialDesign:currentDesignRef.current,
      initialHistory:historyRef.current,
      didMove:false
    };
    draggingRef.current=next;
    setDragging(next);
    setAlignmentGuides({vertical:[],horizontal:[]});
  };
  const finishBlockDrag=event=>{
    const marquee=marqueeRef.current;
    const activeDrag=draggingRef.current;
    const activePointerId=marquee?.pointerId??activeDrag?.pointerId;
    if(event&&!isInvoicePointerIdMatch(activePointerId,event.pointerId))return;
    if(marquee){
      const rect=canvasRef.current?.getBoundingClientRect();
      let currentX=marquee.currentX;
      let currentY=marquee.currentY;
      if(rect&&rect.width&&rect.height&&event){
        currentX=clamp((event.clientX-rect.left)/rect.width*100,0,100);
        currentY=clamp((event.clientY-rect.top)/rect.height*100,0,100);
      }
      const didMove=marquee.didMove||Boolean(event&&Math.hypot(
        event.clientX-marquee.startClientX,
        event.clientY-marquee.startClientY
      )>=3);
      const selectionArea={
        x:Math.min(marquee.startX,currentX),
        y:Math.min(marquee.startY,currentY),
        w:Math.abs(currentX-marquee.startX),
        h:Math.abs(currentY-marquee.startY)
      };
      const visibleIds=new Set(activeTemplate.blocks.filter(block=>block.visible!==false).map(block=>block.id));
      const hitIds=didMove
        ?expandInvoiceBlockGroupSelection(activeTemplate.blocks,getInvoiceMarqueeSelection(activeTemplate.blocks,selectionArea))
        :[];
      const retainedIds=marquee.additive
        ?expandInvoiceBlockGroupSelection(activeTemplate.blocks,selectedBlockIds.filter(id=>visibleIds.has(id)))
        :[];
      const nextIds=[...new Set([...retainedIds,...hitIds])];
      setSelectedBlockIds(nextIds);
      setSelectedBlockId(
        hitIds.length?hitIds[hitIds.length-1]
          :nextIds.includes(selectedBlockId)?selectedBlockId
            :nextIds[nextIds.length-1]||""
      );
      marqueeRef.current=null;
      setMarqueeSelection(null);
      draggingRef.current=null;
      setDragging(null);
      setAlignmentGuides({vertical:[],horizontal:[]});
      return;
    }
    draggingRef.current=null;
    setDragging(null);
    setAlignmentGuides({vertical:[],horizontal:[]});
  };
  const cancelBlockDrag=event=>{
    const marquee=marqueeRef.current;
    if(marquee){
      if(event&&!isInvoicePointerIdMatch(marquee.pointerId,event.pointerId))return;
      marqueeRef.current=null;
      setMarqueeSelection(null);
      setDragging(null);
      setAlignmentGuides({vertical:[],horizontal:[]});
      return;
    }

    const current=draggingRef.current;
    if(!current||current.mode==="marquee")return;
    if(event&&!isInvoicePointerIdMatch(current.pointerId,event.pointerId))return;

    const snapshot=getInvoiceDragCancelSnapshot(current);
    if(snapshot){
      if(snapshot.history){
        historyRef.current=snapshot.history;
        setHistory(snapshot.history);
      }
      applyDesign(snapshot.design);
    }
    draggingRef.current=null;
    setDragging(null);
    setAlignmentGuides({vertical:[],horizontal:[]});
  };
  const moveBlock=event=>{
    if(!canvasRef.current)return;
    const current=draggingRef.current;
    if(current&&!isInvoicePointerIdMatch(current.pointerId,event.pointerId))return;
    if(!current){
      const marquee=marqueeRef.current;
      if(!marquee||marquee.pointerId!==event.pointerId)return;
      const rect=canvasRef.current.getBoundingClientRect();
      if(!rect.width||!rect.height)return;
      const currentX=clamp((event.clientX-rect.left)/rect.width*100,0,100);
      const currentY=clamp((event.clientY-rect.top)/rect.height*100,0,100);
      const didMove=marquee.didMove||Math.hypot(
        event.clientX-marquee.startClientX,
        event.clientY-marquee.startClientY
      )>=3;
      const next={...marquee,currentX,currentY,didMove};
      marqueeRef.current=next;
      setMarqueeSelection({
        x:Math.min(marquee.startX,currentX),
        y:Math.min(marquee.startY,currentY),
        w:Math.abs(currentX-marquee.startX),
        h:Math.abs(currentY-marquee.startY),
        didMove
      });
      return;
    }
    const rect=canvasRef.current.getBoundingClientRect();
    if(!rect.width||!rect.height)return;
    const dragDistance=Math.hypot(event.clientX-current.startX,event.clientY-current.startY);
    if(!current.didMove&&dragDistance<getInvoicePointerDragThreshold(current.pointerType))return;
    const dx=(event.clientX-current.startX)/rect.width*100;
    const dy=(event.clientY-current.startY)/rect.height*100;
    if(current.mode==="group-move"){
      const snapped=snapToGrid
        ?getInvoiceGroupGridSnapMove(current.groupBlocks,dx,dy,snapGridStep)
        :getInvoiceGroupSnapMove(current.groupBlocks,activeTemplate.blocks,dx,dy);
      const patches=getInvoiceGroupMovePatches(current.groupBlocks,snapped.deltaX,snapped.deltaY);
      if(!patches.length)return;
      setAlignmentGuides(snapped.guides);
      const byId=new Map(patches.map(item=>[item.id,item]));
      const changed=patches.some(item=>{
        const live=activeTemplate.blocks.find(block=>block.id===item.id);
        return live&&(Math.abs(live.x-item.x)>0.01||Math.abs(live.y-item.y)>0.01);
      });
      if(!changed)return;
      if(!current.didMove){
        pushHistory(current.initialDesign);
        const next={...current,didMove:true};
        draggingRef.current=next;
        setDragging(next);
      }
      updateActive({blocks:activeTemplate.blocks.map(block=>byId.has(block.id)?{...block,x:byId.get(block.id).x,y:byId.get(block.id).y}:block)},{recordHistory:false});
      return;
    }
    if(current.mode==="group-resize"){
      const patches=getInvoiceGroupResizePatches(current.groupBlocks,current.handle,dx,dy);
      if(!patches.length)return;
      const byId=new Map(patches.map(item=>[item.id,item]));
      const changed=patches.some(item=>{
        const live=activeTemplate.blocks.find(block=>block.id===item.id);
        return live&&["x","y","w","h"].some(key=>Math.abs(Number(live[key])-item[key])>0.01);
      });
      if(!changed)return;
      if(!current.didMove){
        pushHistory(current.initialDesign);
        const next={...current,didMove:true};
        draggingRef.current=next;
        setDragging(next);
      }
      setAlignmentGuides({vertical:[],horizontal:[]});
      updateActive({blocks:activeTemplate.blocks.map(block=>byId.has(block.id)?{...block,...byId.get(block.id)}:block)},{recordHistory:false});
      return;
    }
    let patch;
    if(current.mode==="resize"){
      patch=getInvoiceBlockResizePatch(current,current.handle,dx,dy);
      if(!patch)return;
      setAlignmentGuides({vertical:[],horizontal:[]});
    }else{
      const block=activeTemplate.blocks.find(item=>item.id===current.id);
      if(!block)return;
      const proposedX=clamp(current.x+dx,0,100-current.w);
      const proposedY=clamp(current.y+dy,0,100-current.h);
      const snapped=snapToGrid
        ?getInvoiceGridSnapPosition(proposedX,proposedY,current.w,current.h,snapGridStep)
        :getSnappedPosition(block,proposedX,proposedY,activeTemplate.blocks);
      patch={x:clamp(snapped.x,0,100-current.w),y:clamp(snapped.y,0,100-current.h)};
      setAlignmentGuides(snapped.guides);
    }
    const liveBlock=activeTemplate.blocks.find(item=>item.id===current.id);
    if(!liveBlock)return;
    const changed=Object.entries(patch).some(([key,value])=>Math.abs(Number(liveBlock[key])-value)>0.01);
    if(!changed)return;
    if(!current.didMove){
      pushHistory(current.initialDesign);
      const next={...current,didMove:true};
      draggingRef.current=next;
      setDragging(next);
    }
    updateBlock(current.id,patch,{recordHistory:false});
  };
  const handlePaletteDrop=event=>{
    event.preventDefault();
    const fieldKey=event.dataTransfer.getData("application/x-invoice-field");
    if(!fieldKey)return;
    const rect=canvasRef.current?.getBoundingClientRect();
    if(!rect)return;
    const x=clamp((event.clientX-rect.left)/rect.width*100,0,90);
    const y=clamp((event.clientY-rect.top)/rect.height*100,0,94);
    if(fieldKey==="items")addBlock("items_table","items",{x,y});
    else if(fieldKey==="totals")addBlock("totals","totals",{x,y});
    else if(fieldKey==="logo")addBlock("logo","logo",{x,y});
    else addBlock("field",fieldKey,{x,y});
  };
  const setPageSize=value=>updateActive({pageSize:value});
  const canvasRatio=activeTemplate.orientation==="landscape"
    ?(activeTemplate.pageSize==="Letter"?1.294:1.414)
    :(activeTemplate.pageSize==="Letter"?0.773:0.707);
  const basePageWidth=activeTemplate.orientation==="landscape"?1123:794;
  const effectiveCanvasScale=canvasScale*canvasZoom;
  const isMultiSelection=selectedArrangementBlocks.length>1&&selectedBlocks.length>0;
  const contextToolbarBlocks=isMultiSelection?selectedBlocks:(selectedBlock?[selectedBlock]:[]);
  const selectedContextToolbarPosition=contextToolbarBlocks.length&&!dragging&&!placingField
    ?getInvoiceContextToolbarPosition(isMultiSelection?selectedArrangementBlocks:contextToolbarBlocks,{
      pageWidth:basePageWidth,
      pageHeight:basePageWidth/canvasRatio,
      scale:effectiveCanvasScale,
      toolbarWidth:isMultiSelection?340:252,
      toolbarHeight:44
    })
    :null;
  const effectiveCanvasScalePercent=Math.round(effectiveCanvasScale*100);
  const backgroundUrl=activeTemplate.background?.url?API+activeTemplate.background.url:"";
  const previewItems=previewInvoice?.items||[
    {sr:"1",description:"Sample product",quantity:"2",unitPrice:"500.00",amount:"1000.00",qtyUnit:"PCS"},
    {sr:"2",description:"Another product",quantity:"1",unitPrice:"750.00",amount:"750.00",qtyUnit:"PCS"}
  ];
  const selectedTableColumns=selectedBlock?.type==="items_table"
    ?(Array.isArray(selectedBlock.columns)?selectedBlock.columns:previewColumns).map((column,index)=>({...column,order:index,visible:column.visible!==false}))
    :[];
  const updateSelectedTableColumns=columns=>updateBlock(selectedBlock.id,{columns:columns.map((column,index)=>({...column,order:index}))});
  const updateSelectedTableColumn=(index,patch)=>{
    const next=selectedTableColumns.map((column,columnIndex)=>columnIndex===index?{...column,...patch}:column);
    updateSelectedTableColumns(next);
  };
  const reorderSelectedTableColumn=(fromIndex,toIndex)=>{
    if(toIndex<0||toIndex>=selectedTableColumns.length||fromIndex===toIndex)return;
    const next=selectedTableColumns.slice();
    const [moved]=next.splice(fromIndex,1);
    next.splice(toIndex,0,moved);
    updateSelectedTableColumns(next);
  };
  const addSelectedTableColumn=key=>{
    if(!key||selectedTableColumns.some(column=>column.key===key)||selectedTableColumns.length>=14)return;
    const option=DEFAULT_ITEM_COLUMNS.find(column=>column.key===key);
    if(!option)return;
    updateSelectedTableColumns([...selectedTableColumns,{...option,order:selectedTableColumns.length}]);
  };

  const selectedBlankTableColumns=selectedBlock?.type==="blank_table"?(selectedBlock.tableColumns||[]):[];
  const selectedBlankTableRows=selectedBlock?.type==="blank_table"?(selectedBlock.tableRows||[]):[];
  const updateBlankTableColumns=columns=>{
    const safeColumns=columns.slice(0,20);
    const total=safeColumns.reduce((sum,column)=>sum+Math.max(1,Number(column.width)||1),0)||safeColumns.length;
    const normalized=safeColumns.map(column=>({...column,width:Math.max(.1,Math.round((Math.max(1,Number(column.width)||1)/total)*1000)/10)}));
    const rows=selectedBlankTableRows.map(row=>normalized.map((_,index)=>String(row?.[index]??"")));
    updateBlock(selectedBlock.id,{tableColumns:normalized,tableRows:rows});
  };
  const updateBlankTableColumn=(index,patch)=>updateBlankTableColumns(selectedBlankTableColumns.map((column,columnIndex)=>columnIndex===index?{...column,...patch}:column));
  const updateBlankTableCell=(rowIndex,columnIndex,value)=>{
    const rows=selectedBlankTableRows.map(row=>row.slice());
    if(rows[rowIndex])rows[rowIndex][columnIndex]=value;
    updateBlock(selectedBlock.id,{tableRows:rows});
  };
  const setBlankTableColumnCount=value=>{
    const count=Math.max(1,Math.min(20,Math.round(Number(value)||1)));
    if(count===selectedBlankTableColumns.length)return;
    updateBlankTableColumns(Array.from({length:count},(_,index)=>selectedBlankTableColumns[index]?{...selectedBlankTableColumns[index],width:100/count}:{id:createId("column"),label:"",width:100/count}));
  };
  const setBlankTableRowCount=value=>{
    const count=Math.max(0,Math.min(100,Math.round(Number(value)||0)));
    updateBlock(selectedBlock.id,{tableRows:Array.from({length:count},(_,index)=>selectedBlankTableRows[index]?selectedBlankTableRows[index].slice(0,selectedBlankTableColumns.length):selectedBlankTableColumns.map(()=>""))});
  };
  const updateBlankTableColumnWidth=(index,value)=>updateBlankTableColumn(index,{width:Math.max(1,Math.min(100,Number(value)||1))});
  const reorderBlankTableColumn=(fromIndex,toIndex)=>{
    if(fromIndex===toIndex||fromIndex<0||toIndex<0||fromIndex>=selectedBlankTableColumns.length||toIndex>=selectedBlankTableColumns.length)return;
    const columns=selectedBlankTableColumns.slice();
    const [moved]=columns.splice(fromIndex,1);columns.splice(toIndex,0,moved);
    const rows=selectedBlankTableRows.map(row=>{const next=row.slice();const [cell]=next.splice(fromIndex,1);next.splice(toIndex,0,cell);return next;});
    const total=columns.reduce((sum,column)=>sum+Number(column.width||1),0)||columns.length;
    updateBlock(selectedBlock.id,{tableColumns:columns.map(column=>({...column,width:Math.round(Number(column.width||1)/total*1000)/10})),tableRows:rows});
  };
  const addBlankTableColumn=()=>setBlankTableColumnCount(selectedBlankTableColumns.length+1);
  const removeBlankTableColumn=index=>{
    if(selectedBlankTableColumns.length<=1)return;
    const columns=selectedBlankTableColumns.filter((_,columnIndex)=>columnIndex!==index);
    const rows=selectedBlankTableRows.map(row=>row.filter((_,columnIndex)=>columnIndex!==index));
    const total=columns.reduce((sum,column)=>sum+Number(column.width||1),0)||columns.length;
    updateBlock(selectedBlock.id,{tableColumns:columns.map(column=>({...column,width:Math.round(Number(column.width||1)/total*1000)/10})),tableRows:rows});
  };
  const addBlankTableRow=()=>setBlankTableRowCount(selectedBlankTableRows.length+1);
  const removeBlankTableRow=index=>updateBlock(selectedBlock.id,{tableRows:selectedBlankTableRows.filter((_,rowIndex)=>rowIndex!==index)});
  const handleBlankTablePaste=(event,rowIndex,columnIndex)=>{
    const raw=event.clipboardData?.getData("text/plain")||"";
    if(!raw.includes("\t")&&!raw.includes("\n"))return;
    event.preventDefault();
    const pasted=raw.replace(/\r/g,"").split("\n").filter((line,index,array)=>line!==""||index<array.length-1).map(line=>line.split("\t"));
    if(!pasted.length)return;
    const requestedColumns=columnIndex+Math.max(...pasted.map(row=>row.length));
    const columnCount=Math.max(selectedBlankTableColumns.length,Math.min(20,requestedColumns));
    const rowCount=Math.max(selectedBlankTableRows.length,Math.min(100,rowIndex+pasted.length));
    if(requestedColumns>20||rowIndex+pasted.length>100)setError("The table can contain up to 20 columns and 100 rows. Extra pasted cells were not included.");
    const columns=Array.from({length:columnCount},(_,index)=>selectedBlankTableColumns[index]||{id:createId("column"),label:"",width:100/columnCount});
    const total=columns.reduce((sum,column)=>sum+Number(column.width||1),0)||columns.length;
    const normalized=columns.map(column=>({...column,width:Math.round(Number(column.width||1)/total*1000)/10}));
    const rows=Array.from({length:rowCount},(_,index)=>Array.from({length:columnCount},(_,col)=>String(selectedBlankTableRows[index]?.[col]??"")));
    pasted.forEach((cells,rowOffset)=>cells.forEach((value,colOffset)=>{const targetRow=rowIndex+rowOffset,targetColumn=columnIndex+colOffset;if(targetRow<rowCount&&targetColumn<columnCount)rows[targetRow][targetColumn]=value.slice(0,240);}));
    updateBlock(selectedBlock.id,{tableColumns:normalized,tableRows:rows});
    setMessage("Pasted spreadsheet cells into the blank table.");
  };

  shortcutActionsRef.current={
    snapToGrid,
    snapGridStep,
    undo,
    redo,
    selectedBlock,
    selectedBlockId,
    selectedArrangementBlocks,
    duplicateSelectedBlock,
    removeSelectedBlocks,
    removeBlock,
    nudgeSelectedBlocks,
    isDragging:Boolean(draggingRef.current||marqueeRef.current),
    cancelDrag:()=>{
      const active=marqueeRef.current||draggingRef.current;
      if(active)cancelBlockDrag({pointerId:active.pointerId});
    },
    save:()=>onSave?.({...localDesign,enabled:true}),
    saving,
    uploading,
    htmlImporting,
    elementImageLoading
  };

  const renderMobileNudgeControls=()=>selectedBlockId&&(
    <div className="invoice-builder-mobile-nudge" role="group" aria-label="Move selected invoice elements">
      <span>Move selection</span>
      <button type="button" disabled={!areInvoiceLayersMovable(selectedArrangementBlocks)} onClick={()=>nudgeSelectedBlocks(-1,0,1)} aria-label="Move selected elements left" title="Move left"><i className="bi bi-arrow-left" aria-hidden="true"/></button>
      <button type="button" disabled={!areInvoiceLayersMovable(selectedArrangementBlocks)} onClick={()=>nudgeSelectedBlocks(0,-1,1)} aria-label="Move selected elements up" title="Move up"><i className="bi bi-arrow-up" aria-hidden="true"/></button>
      <button type="button" disabled={!areInvoiceLayersMovable(selectedArrangementBlocks)} onClick={()=>nudgeSelectedBlocks(0,1,1)} aria-label="Move selected elements down" title="Move down"><i className="bi bi-arrow-down" aria-hidden="true"/></button>
      <button type="button" disabled={!areInvoiceLayersMovable(selectedArrangementBlocks)} onClick={()=>nudgeSelectedBlocks(1,0,1)} aria-label="Move selected elements right" title="Move right"><i className="bi bi-arrow-right" aria-hidden="true"/></button>
    </div>
  );

  const renderBlockContent=block=>{
    if(block.type==="shape")return null;
    if(block.type==="image")return <img className="invoice-builder-imported-image" style={{objectFit:block.imageFit||"contain"}} src={block.imageUrl} alt={block.label||"Imported invoice image"}/>;
    if(block.type==="text")return <span className="invoice-builder-custom-text-preview" style={{alignItems:block.verticalAlign==="middle"?"center":block.verticalAlign==="bottom"?"flex-end":"flex-start",justifyContent:block.align==="center"?"center":block.align==="right"?"flex-end":"flex-start"}}>{block.text||block.label}</span>;
    if(block.type==="divider")return <div className="invoice-builder-divider-line"/>;
    if(block.type==="logo"){
      const logo=previewInvoice?.logoUrl?(previewInvoice.logoUrl.startsWith("http")?previewInvoice.logoUrl:API+previewInvoice.logoUrl):"";
      return logo
        ?<img className="invoice-builder-live-logo" src={logo} alt="Business logo"/>
        :<div className="invoice-builder-logo-placeholder"><i className="bi bi-image"></i><small>{previewInvoice?"No business logo saved":"Business logo"}</small></div>;
    }
    if(block.type==="items_table"){
      const columns=(Array.isArray(block.columns)?block.columns:previewColumns).filter(column=>column.visible!==false).slice(0,14);
      const rows=previewItems.slice(0,4);
      const borderColor=block.tableBorderColor||"#b8c4d1";
      const cellPadding=Number(block.tableCellPadding??4);
      return (
        <div className="invoice-builder-sample-table" style={{color:block.color}}>
          <table>
            <thead><tr>{columns.map(column=><th key={column.key} style={{backgroundColor:block.tableHeaderBackground||"#edf2f7",color:block.tableHeaderColor||"#172335",borderColor,borderWidth:(block.tableBorderWidth??1)+"px",padding:cellPadding+"px",textAlign:block.align||"left"}}>{column.label}</th>)}</tr></thead>
            <tbody>{rows.map((item,index)=><tr key={item.sr||index}>{columns.map(column=><td key={column.key} style={{backgroundColor:block.alternateRows!==false&&index%2===1?(block.tableAlternateRowBackground||"#f7f9fc"):(block.tableRowBackground||"#ffffff"),borderColor,borderWidth:(block.tableBorderWidth??1)+"px",padding:cellPadding+"px",textAlign:block.align||"left"}}>{item[column.key]??""}</td>)}</tr>)}</tbody>
          </table>
          {previewItems.length>rows.length&&<small className="invoice-builder-more-items">+ {previewItems.length-rows.length} more saved items</small>}
        </div>
      );
    }
    if(block.type==="totals"){
      const totals=previewInvoice?.totals||{
        subtotal:builderSampleValues.subtotal,discount:builderSampleValues.discount,
        taxableValue:builderSampleValues.taxable_value,tax:"₹ 1,710.00",
        grandTotal:builderSampleValues.grand_total,paid:builderSampleValues.amount_paid,due:builderSampleValues.balance_due
      };
      return <div className="invoice-builder-totals">
        <span>Subtotal <b>{totals.subtotal}</b></span>
        <span>Discount <b>{totals.discount}</b></span>
        <span>Tax <b>{totals.tax}</b></span>
        <span className="invoice-builder-total">{documentType==="quotation"?"Quotation total":"Invoice total"} <b>{totals.grandTotal}</b></span>
        {documentType!=="quotation"&&<><span>Paid <b>{totals.paid}</b></span><span>Due <b>{totals.due}</b></span></>}
      </div>;
    }
    if(block.type==="blank_table"){
      const columns=Array.isArray(block.tableColumns)?block.tableColumns:[];
      const rows=Array.isArray(block.tableRows)?block.tableRows:[];
      return <div className="invoice-builder-static-table" style={{color:block.color}}>
        <table>
          <colgroup>{columns.map(column=><col key={column.id} style={{width:(column.width||10)+"%"}} />)}</colgroup>
          {block.tableShowHeader!==false&&<thead><tr>{columns.map(column=><th key={column.id} style={{backgroundColor:block.tableHeaderBackground||"#edf2f7",color:block.tableHeaderColor||"#172335",borderColor:block.tableBorderColor||"#b8c4d1",padding:(block.tableCellPadding??4)+"px"}}>{column.label}</th>)}</tr></thead>}
          <tbody>{rows.map((row,rowIndex)=><tr key={"row-"+rowIndex}>{columns.map((column,columnIndex)=><td key={column.id} style={{backgroundColor:block.alternateRows!==false&&rowIndex%2?(block.tableAlternateRowBackground||"#f7f9fc"):(block.tableRowBackground||"#ffffff"),borderColor:block.tableBorderColor||"#b8c4d1",padding:(block.tableCellPadding??4)+"px"}}>{row[columnIndex]||" "}</td>)}</tr>)}</tbody>
        </table>
      </div>;
    }
    const value=previewInvoice?(previewFields[block.fieldKey]||"—"):(builderSampleValues[block.fieldKey]||block.label||"Invoice field");
    return <span>{block.label&&block.showLabel!==false&&<small className="invoice-builder-field-label">{block.label}: </small>}{value}</span>;
  };

  return (
    <div className="invoice-builder-overlay" role="dialog" aria-modal={!showTemplateLibrary&&!printPreviewOpen&&!coordinatedPrintPreviewOpen} aria-label={"Custom "+documentType+" print builder"}>
      <div className="invoice-builder-app" aria-busy={saving||uploading||htmlImporting||elementImageLoading} inert={saving||uploading||htmlImporting||elementImageLoading||showTemplateLibrary||printPreviewOpen||coordinatedPrintPreviewOpen}>
        <header className="invoice-builder-topbar">
          <div className="invoice-builder-brand">
            <button ref={backButtonRef} type="button" className="btn btn-light border" onClick={onClose} disabled={saving||uploading||htmlImporting||elementImageLoading} title={saving?"Wait for the invoice design to finish saving":uploading?"Wait for the design to finish importing":htmlImporting?"Wait for HTML conversion to finish":elementImageLoading?"Wait for the image to finish reading":"Return to invoice settings"}><i className="bi bi-arrow-left me-1"></i>Back</button>
            <div><strong>{builderTitle}</strong><small>{builderSubtitle}</small></div>
          </div>
          <div className="invoice-builder-top-actions">
            <span className="invoice-builder-save-status">{localDesign.enabled?"Custom design active":"Current print design unchanged"}</span>
            
            <button type="button" className="btn btn-primary" disabled={saving||uploading||htmlImporting||elementImageLoading} aria-label={saving?"Saving invoice design":"Save and use this invoice design"} title="Save this design and make it your active invoice design" onClick={()=>onSave?.({...localDesign,enabled:true})}>{saving?<><span className="spinner-border spinner-border-sm me-2"/><span className="invoice-builder-save-label-full">Saving</span><span className="invoice-builder-save-label-compact">Saving…</span></>:<><span className="invoice-builder-save-label-full">Save &amp; use design</span><span className="invoice-builder-save-label-compact">Save</span></>}</button>
          </div>
        </header>
        {saveError&&<div className="invoice-builder-save-error" role="alert" aria-live="assertive">
          <i className="bi bi-exclamation-circle-fill" aria-hidden="true"/>
          <span>{saveError}</span>
        </div>}
        <nav className="invoice-builder-steps" aria-label="Invoice design steps">
          <div
            className={designChosen?"is-complete":"is-current"}
            role="button"
            tabIndex={0}
            aria-label="Step 1: Choose a design"
            onClick={()=>activateInvoiceBuilderStep(1)}
            onKeyDown={event=>handleInvoiceBuilderStepKeyDown(event,1)}
          ><span>{designChosen?<i className="bi bi-check-lg"/>:"1"}</span><div><strong>Choose a design</strong><small>{referenceReady?"Reference imported safely":activeTemplate.templateKey==="html-import"?"HTML design converted":firstRunTemplateSelectionRef.current?"Choose a layout for your business":"Design selected"}</small></div></div>
          <div
            className={liveFieldCount>0?"is-complete":referenceReady?"is-current":""}
            role="button"
            tabIndex={0}
            aria-label="Step 2: Place invoice details"
            onClick={()=>activateInvoiceBuilderStep(2)}
            onKeyDown={event=>handleInvoiceBuilderStepKeyDown(event,2)}
          ><span>{liveFieldCount>0?<i className="bi bi-check-lg"/>:"2"}</span><div><strong>Place invoice details</strong><small>{liveFieldCount>0?liveFieldCount+" editable elements":"Add the fields your invoice needs"}</small></div></div>
          <div
            className={printPreviewReady?"is-complete":printPreviewHtml?"is-current":liveFieldCount>0?"is-current":""}
            role="button"
            tabIndex={0}
            aria-label="Step 3: Check and save"
            aria-disabled={printPreviewLoading}
            onClick={()=>activateInvoiceBuilderStep(3)}
            onKeyDown={event=>handleInvoiceBuilderStepKeyDown(event,3)}
          ><span>{printPreviewReady?<i className="bi bi-check-lg"/>:"3"}</span><div><strong>Check and save</strong><small>{printPreviewReady?"Print preview checked":printPreviewHtml?"Loading actual print preview":"Preview the real invoice before saving"}</small></div></div>
        </nav>
        {error&&<div className="alert alert-danger m-3 mb-0">{error}</div>}
        {previewError&&<div className="alert alert-warning m-3 mb-0">{previewError} You can continue with sample data.</div>}
        {printPreviewError&&<div className="alert alert-warning m-3 mb-0">{printPreviewError}<button type="button" className="btn-close float-end" aria-label="Dismiss" onClick={()=>setPrintPreviewError("")}/></div>}
        {message&&<div className={"alert "+(isInvoiceImportedPaperWarning(message)?"alert-warning":"alert-info")+" m-3 mb-0"} role={isInvoiceImportedPaperWarning(message)?"alert":"status"}>{message}<button type="button" className="btn-close float-end" aria-label="Dismiss" onClick={()=>setMessage("")}/></div>}
        <div className={"invoice-builder-workspace mobile-panel-"+mobilePanel+(touchMoveMode?" is-touch-move-mode":"")}>
          <nav className="invoice-builder-mobile-tabs" aria-label="Invoice editor panels">
            <button type="button" className={mobilePanel==="fields"?"is-active":""} aria-pressed={mobilePanel==="fields"} onClick={()=>switchMobilePanel("fields")}><i className="bi bi-plus-square me-1"/>Add</button>
            <button type="button" className={mobilePanel==="design"?"is-active":""} aria-pressed={mobilePanel==="design"} onClick={()=>switchMobilePanel("design")}><i className="bi bi-file-earmark me-1"/>Page</button>
            <button type="button" className={mobilePanel==="settings"?"is-active":""} aria-pressed={mobilePanel==="settings"} onClick={()=>switchMobilePanel("settings")}><i className="bi bi-sliders me-1"/>Edit</button>
          </nav>
          <aside className="invoice-builder-sidebar invoice-builder-fields">
            <div className="invoice-builder-panel-heading">
              <strong>Add to invoice</strong>
              <small>Tap any item to add it. On a computer, you can also drag it onto the page.</small>
            </div>
            <div className="invoice-builder-field-search">
              <i className="bi bi-search"/>
              <input type="search" className="form-control form-control-sm" value={fieldSearch} onChange={event=>setFieldSearch(event.target.value)} placeholder={documentType==="quotation"?"Search quotation details…":"Search invoice details…"} aria-label={"Search "+documentType+" details"}/>
              {fieldSearch&&<button type="button" onClick={()=>setFieldSearch("")} aria-label="Clear search"><i className="bi bi-x-lg"/></button>}
            </div>
            <div className="invoice-builder-field-groups">
              {filteredFieldGroups.map(group=>{
                const isExpanded=Boolean(fieldSearch.trim())||expandedFieldGroups.includes(group.title);
                const groupId="invoice-field-group-"+group.title.toLowerCase().replace(/[^a-z0-9]+/g,"-");
                return (
                  <section className={"invoice-builder-field-group"+(isExpanded?" is-expanded":"")} key={group.title}>
                    <button type="button" className="invoice-builder-field-group-toggle" aria-expanded={isExpanded} aria-controls={groupId} onClick={()=>setExpandedFieldGroups(current=>current.includes(group.title)?current.filter(title=>title!==group.title):[...current,group.title])}>
                      <span><strong>{group.title}</strong><small>{group.items.length} fields</small></span>
                      <i className={"bi "+(isExpanded?"bi-chevron-up":"bi-chevron-down")}/>
                    </button>
                    <div className="invoice-builder-palette" id={groupId} hidden={!isExpanded}>
                      {group.items.map(([key,label])=>(
                        <button type="button" key={key} draggable onDragStart={event=>{event.dataTransfer.setData("application/x-invoice-field",key);event.dataTransfer.effectAllowed="copy";}} onClick={()=>addPaletteField(key)}>
                          <span><i className={"bi "+(builderFieldIcons[key]||"bi-plus-square")}></i></span>
                          <span className="invoice-builder-field-label">{label}</span>
                          <i className="bi bi-plus"/>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
            {!filteredFieldGroups.length&&<div className="invoice-builder-field-no-results">No invoice details match “{fieldSearch}”. Try a shorter search.</div>}
            <section className="invoice-builder-quick-add">
              <div><strong>Common invoice sections</strong><small>Add these as a single element</small></div>
              <div>
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>addBlock("items_table","items")}><i className="bi bi-table me-1"/>Item table</button>
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>addBlock("totals","totals")}><i className="bi bi-calculator me-1"/>Totals</button>
              </div>
            </section>
            <details className="invoice-builder-more-elements">
              <summary><span>More elements</span><small>Blank table, text, image and shapes</small></summary>
              <div className="invoice-builder-extra-tools">
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>addBlock("blank_table","")}><i className="bi bi-grid-3x3 me-1"/>Blank table</button>
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>addBlock("text","")}><i className="bi bi-fonts me-1"/>Text</button>
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>addBlock("divider","")}><i className="bi bi-dash-lg me-1"/>Divider</button>
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>addBlock("shape","",{x:8,y:40},{w:34,h:7})}><i className="bi bi-square me-1"/>Accent box</button>
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>{imageReplacementTargetRef.current="";elementImageRef.current?.click();}}><i className="bi bi-image me-1"/>Image</button>
                <input ref={elementImageRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={event=>handleElementImageUpload(event.target.files?.[0])}/>
              </div>
            </details>
          </aside>

          <main className="invoice-builder-center">
            <div className="invoice-builder-toolbar">
              <div className="invoice-builder-templates">
                <label htmlFor="invoice-design-template">Design</label>
                <select id="invoice-design-template" className="form-select form-select-sm" value={activeTemplate.id} onChange={event=>{updateDesign({...localDesign,activeTemplateId:event.target.value});setConfirmDeleteTemplate(false);}}>
                  {localDesign.templates.map(template=><option value={template.id} key={template.id}>{template.name}</option>)}
                </select>
                <button type="button" className="btn btn-sm btn-light border" onClick={undo} disabled={!history.past.length} title="Undo (Ctrl+Z)"><i className="bi bi-arrow-counterclockwise me-1"/>Undo</button>
                <button type="button" className="btn btn-sm btn-light border" onClick={redo} disabled={!history.future.length} title="Redo (Ctrl+Y)"><i className="bi bi-arrow-clockwise me-1"/>Redo</button>

              </div>
              <div className="invoice-builder-toolbar-actions">
                <button type="button" className="btn btn-sm btn-light border" onClick={openTemplateLibrary}><i className="bi bi-grid me-1"/>Templates</button>
                <details className="invoice-builder-more-menu invoice-builder-import-menu">
                  <summary><i className="bi bi-cloud-arrow-up me-1"/>{uploading||htmlImporting?"Importing…":"Import design"}</summary>
                  <div className="invoice-builder-more-menu-panel">
                    <div className="invoice-builder-import-menu-intro">Choose the file you already have</div>
                    <label className="invoice-builder-more-menu-item" htmlFor="invoice-design-import">
                      <i className="bi bi-file-earmark-pdf"/>
                      <span><strong>{uploading?"Importing…":"PDF or image"}</strong><small>Keep the original as a locked background · up to 12 MB</small></span>
                    </label>
                    <input ref={importRef} id="invoice-design-import" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" hidden onChange={event=>{event.currentTarget.closest("details")?.removeAttribute("open");handleUpload(event.target.files?.[0]);}}/>
                    <label className="invoice-builder-more-menu-item" htmlFor="invoice-html-import">
                      <i className="bi bi-code-slash"/>
                      <span><strong>{htmlImporting?"Reading HTML…":"HTML design"}</strong><small>Convert recognised text, fields and embedded images into editable elements · up to 1 MB</small></span>
                    </label>
                    <input ref={htmlImportRef} id="invoice-html-import" type="file" accept=".html,.htm,text/html" hidden onChange={event=>{event.currentTarget.closest("details")?.removeAttribute("open");handleHtmlUpload(event.target.files?.[0]);}}/>
                  </div>
                </details>
                <details className="invoice-builder-more-menu">
                  <summary><i className="bi bi-three-dots me-1"/>More tools</summary>
                  <div className="invoice-builder-more-menu-panel">
                    <button type="button" className="invoice-builder-more-menu-item" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");createBlankDesign();}}><i className="bi bi-file-earmark-plus"/><span>Start a blank design</span></button>
                    <button type="button" className="invoice-builder-more-menu-item" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");updateDesign({...localDesign,enabled:!localDesign.enabled});}}><i className="bi bi-check2-circle"/><span>{localDesign.enabled?"Stop using this design":"Use this design"}</span></button>
                  </div>
                </details>
              </div>
            </div>

            <div className="invoice-builder-designbar">
              <div className="invoice-builder-name"><label htmlFor="invoice-design-name">Design name</label><input id="invoice-design-name" value={activeTemplate.name} maxLength={60} onChange={event=>renameTemplate(event.target.value)}/></div>
              <div className="invoice-builder-preview-select">
                <label htmlFor="invoice-real-preview">Preview with</label>
                <select id="invoice-real-preview" className="form-select form-select-sm" value={previewRecordId} onChange={handlePreviewRecordChange} disabled={previewLoading&&!previewRecords.length}>
                  <option value="">Sample data</option>
                  {previewRecords.map(record=><option value={record.id} key={record.id}>{record.orderNumber} · {record.companyName}</option>)}
                </select>
                <span className={previewInvoice?"is-real":"is-sample"}>{previewLoading?"Loading preview…":previewInvoice?"Saved invoice data":"Sample data"}</span>
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={openActualPrintPreview} disabled={previewLoading||printPreviewLoading} title={previewRecordId?"Check the selected invoice using the real print template":"Check this design with an unsaved sample invoice"}>
                  {printPreviewLoading?<span className="spinner-border spinner-border-sm me-1"/>:<i className="bi bi-file-earmark-pdf me-1"/>}
                  {printPreviewLoading?"Preparing…":"Print check"}
                </button>
                {!previewRecordId&&<small className="invoice-builder-preview-help">No invoice needed. Check the design with sample details first; nothing will be saved.</small>}
              </div>
              <div className="invoice-builder-page-settings">
                <button type="button" className={"invoice-builder-layout-review-trigger "+(designWarnings.some(issue=>issue.severity==="error")?"has-errors":designWarnings.length?"has-warnings":"is-clear")} onClick={()=>setShowPrintCheck(value=>!value)} aria-expanded={showPrintCheck} aria-controls="invoice-builder-layout-review" title="Review invoice layout, text fit and overlapping elements"><i className="bi bi-clipboard2-check"/><span>{showPrintCheck?"Hide layout review":"Review layout"}</span><b>{designWarnings.length||"✓"}</b></button>
                <label>Paper</label><select value={activeTemplate.pageSize} onChange={event=>setPageSize(event.target.value)}><option value="A4">A4</option><option value="A5">A5</option><option value="Letter">Letter</option></select>
                <select aria-label="Page orientation" value={activeTemplate.orientation} onChange={event=>updateActive({orientation:event.target.value})}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select>
                <details className="invoice-builder-margin-settings"><summary>Margins</summary><div className="invoice-builder-margin-popover"><strong>Printable area (mm)</strong><div className="invoice-builder-margin-grid">{[["Top","top"],["Right","right"],["Bottom","bottom"],["Left","left"]].map(([label,key])=><label key={key}>{label}<input type="number" min="0" max="25" step="1" className="form-control form-control-sm" value={printMargins[key]??0} onChange={event=>updateActive({printMargins:{...printMargins,[key]:Math.max(0,Math.min(25,Number(event.target.value)||0))}})}/></label>)}</div><button type="button" className="btn btn-sm btn-outline-primary w-100 mt-2" onClick={()=>updateActive({printMargins:{top:4,right:4,bottom:4,left:4}})}>Set 4 mm printer-safe margins</button><small>4 mm is a common safe distance for ordinary printers, not a guarantee for every device. Elements are positioned inside this printable area. Imported reference backgrounds stay full-page.</small></div></details>
                <button type="button" className={"btn btn-sm "+(showGrid?"btn-primary":"btn-light border")} onClick={()=>setShowGrid(value=>!value)} aria-pressed={showGrid} title="Show the selected alignment grid"><i className="bi bi-grid-3x3 me-1"/>Grid</button>
                <button type="button" className={"btn btn-sm "+(snapToGrid?"btn-primary":"btn-light border")} onClick={()=>setSnapToGrid(value=>!value)} aria-pressed={snapToGrid} title="Snap moved elements to the selected grid spacing"><i className="bi bi-magnet me-1"/>Snap</button>
                {(showGrid||snapToGrid)&&<select className="form-select form-select-sm invoice-builder-grid-step-select" style={{width:"auto",minWidth:"136px"}} value={snapGridStep} onChange={event=>setSnapGridStep(Number(event.target.value))} aria-label="Grid spacing" title="Grid spacing">
                  <option value="0.5">Fine · 0.5%</option>
                  <option value="1">Standard · 1%</option>
                  <option value="2">Wide · 2%</option>
                  <option value="4">Extra wide · 4%</option>
                </select>}
              </div>
            </div>

            {showPrintCheck&&<section ref={printCheckRef} id="invoice-builder-layout-review" className="invoice-builder-print-check" aria-labelledby="invoice-builder-layout-review-title" aria-live="polite">
              <header className="invoice-builder-print-check-heading">
                <div className="invoice-builder-layout-review-title">
                  <div className="invoice-builder-layout-review-status">
                    <span className={designWarnings.some(issue=>issue.severity==="error")?"is-warning":designWarnings.length?"is-review":"is-clear"}>
                      <i className={"bi "+(designWarnings.some(issue=>issue.severity==="error")?"bi-exclamation-circle":designWarnings.length?"bi-info-circle":"bi-check-circle")}/>
                      {designWarnings.some(issue=>issue.severity==="error")?"Needs attention":designWarnings.length?"Review recommended":"Looking good"}
                    </span>
                    <span>{designWarnings.length} {designWarnings.length===1?"finding":"findings"}</span>
                  </div>
                  <h3 id="invoice-builder-layout-review-title">Invoice layout review</h3>
                  <p>Check text fit, page boundaries, spacing, item columns and overlapping elements before printing.</p>
                </div>
                <button type="button" className="invoice-builder-layout-review-close" onClick={()=>setShowPrintCheck(false)} aria-label="Close layout review"><i className="bi bi-x-lg"/></button>
              </header>
              <div className="invoice-builder-layout-review-summary">
                <div><strong>{designWarnings.length}</strong><span>Things to review</span></div>
                <div><strong>{layoutOptimizationSuggestions.length}</strong><span>Safe fixes available</span></div>
              </div>
              {layoutOptimizationSuggestions.length>0&&<section className="invoice-builder-optimization" aria-label="Suggested layout fixes">
                <div className="invoice-builder-optimization-heading">
                  <div><strong>Suggested fixes</strong><small>Preview the changes together before applying. Invoice amounts and tax calculations are not changed.</small></div>
                  <button type="button" className="btn btn-primary" onClick={openLayoutPlanPreview}>Preview {layoutOptimizationSuggestions.length} {layoutOptimizationSuggestions.length===1?"fix":"fixes"}</button>
                </div>
                <ul>{layoutOptimizationSuggestions.map(suggestion=><li key={suggestion.id}>
                  <div><b>{suggestion.title}</b><small>{suggestion.detail}</small></div>
                </li>)}</ul>
                {layoutPlanPreview&&<div className="invoice-builder-layout-plan-review" aria-live="polite">
                  <div className="invoice-builder-layout-plan-review-heading">
                    <div><strong>Before and after</strong><small>{layoutPlanPreview.appliedCount} safe change(s) ready to apply{layoutPlanPreview.skippedCount?" · "+layoutPlanPreview.skippedCount+" skipped":""}</small></div>
                    <button type="button" className="btn btn-light border" onClick={()=>setLayoutPlanPreview(null)}>Close preview</button>
                  </div>
                  {layoutPlanPreview.changes.length>0?<ul>{layoutPlanPreview.changes.map(change=><li key={change.id}><div><b>{change.title}</b><small>{change.summary}</small></div></li>)}</ul>:<p className="invoice-builder-layout-review-empty">No changes are available in this review.</p>}
                  {layoutPlanPreview.skippedCount>0&&<p className="invoice-builder-layout-plan-note">Some recommendations could not be applied safely. Those elements will remain unchanged.</p>}
                  <div className="invoice-builder-layout-plan-actions">
                    <button type="button" className="btn btn-light border" onClick={()=>setLayoutPlanPreview(null)}>Keep current layout</button>
                    <button type="button" className="btn btn-primary" onClick={applyLayoutPlanPreview} disabled={!layoutPlanPreview.appliedCount}>Apply {layoutPlanPreview.appliedCount} safe {layoutPlanPreview.appliedCount===1?"fix":"fixes"}</button>
                  </div>
                  <small className="invoice-builder-layout-review-undo">You can undo all applied changes together.</small>
                </div>}
              </section>}
              {designWarnings.length>0?<div className="invoice-builder-layout-findings">
                <div className="invoice-builder-layout-findings-heading"><strong>What needs checking</strong><span>{designWarnings.length} total</span></div>
                <ul>{(showAllDesignWarnings?designWarnings:designWarnings.slice(0,8)).map((issue,index)=>{
                  const canFitText=issue.fixAction==="fit-text"&&issue.blockId;
                  const canSetSafeMargins=issue.fixAction==="set-printer-safe-margins"&&issue.recommendedMargins;
                  const canNormalizeMargins=issue.fixAction==="normalize-print-margins"&&issue.normalizedMargins;
                  return <li key={issue.id||index} className={issue.severity==="error"?"is-error":"is-warning"}>
                    <div className="invoice-builder-layout-finding-copy">
                      <span className="invoice-builder-layout-finding-level">{issue.severity==="error"?"Needs attention":"Check"}</span>
                      <div><strong>{issue.title}</strong><p>{issue.detail}</p></div>
                    </div>
                    <div className="invoice-builder-layout-finding-actions">
                      {issue.blockId&&<button type="button" className="btn btn-light border" onClick={()=>selectSingleBlock(issue.blockId)}><i className="bi bi-cursor me-1"/>Select element</button>}
                      {issue.overlappingBlockId&&<button type="button" className="btn btn-light border" onClick={()=>selectSingleBlock(issue.overlappingBlockId)}><i className="bi bi-layers me-1"/>Select overlapping element</button>}
                      {canFitText&&<button type="button" className="btn btn-outline-primary" onClick={openLayoutPlanPreview}><i className="bi bi-eye me-1"/>Preview text fit</button>}
                      {canSetSafeMargins&&<button type="button" className="btn btn-outline-primary" onClick={()=>{updateActive({printMargins:issue.recommendedMargins});setMessage("Applied 4 mm printer-safe design margins. Recheck the actual print preview.");}}>Apply 4 mm safe margins</button>}
                      {canNormalizeMargins&&<button type="button" className="btn btn-outline-primary" onClick={()=>{updateActive({printMargins:issue.normalizedMargins});setMessage("Margin values normalized to the supported 0–25 mm range.");}}>Correct margin values</button>}
                    </div>
                  </li>;
                })}</ul>
                {designWarnings.length>8&&<button type="button" className="invoice-builder-layout-findings-toggle" onClick={()=>setShowAllDesignWarnings(value=>!value)}>{showAllDesignWarnings?"Show fewer findings":"Show all "+designWarnings.length+" findings"}</button>}
                <p className="invoice-builder-layout-review-footnote">These are design-time estimates. Run the actual print check to measure rendered text, images, item rows and page breaks in your browser.</p>
              </div>:<div className="invoice-builder-layout-review-success"><i className="bi bi-check-circle-fill"/><div><strong>No estimated layout problems found</strong><p>Run the actual print check once to confirm the final pages in your browser.</p></div></div>}
            </section>}
            <div ref={canvasScrollRef} className="invoice-builder-canvas-scroll">
              <div className="invoice-builder-page-frame" style={{width:Math.round(basePageWidth*effectiveCanvasScale)+"px",aspectRatio:String(canvasRatio)}}>
                <div className={"invoice-builder-page "+(activeTemplate.orientation==="landscape"?"is-landscape":"")} style={{width:basePageWidth+"px",minWidth:basePageWidth+"px",maxWidth:"none",height:"100%",aspectRatio:String(canvasRatio),transform:"scale("+effectiveCanvasScale+")",transformOrigin:"top left"}}>
                <div className="invoice-builder-canvas" onDragOver={event=>event.preventDefault()} onDrop={handlePaletteDrop} onPointerMove={moveBlock} onPointerUp={finishBlockDrag} onPointerCancel={cancelBlockDrag}>
                  {highlightedOcrLine?.box&&<div className="invoice-builder-ocr-highlight is-label" style={{left:highlightedOcrLine.box.x+"%",top:highlightedOcrLine.box.y+"%",width:highlightedOcrLine.box.w+"%",height:Math.max(2,highlightedOcrLine.box.h)+"%"}}><span>Matched text</span></div>}
                  {highlightedOcrLine?.valueBox&&<div className={"invoice-builder-ocr-highlight is-target "+(highlightedOcrLine.valueBox.kind==="estimated"?"is-estimated":"")} style={{left:highlightedOcrLine.valueBox.x+"%",top:highlightedOcrLine.valueBox.y+"%",width:highlightedOcrLine.valueBox.w+"%",height:highlightedOcrLine.valueBox.h+"%"}}><span>{highlightedOcrLine.valueBox.kind==="estimated"?"Suggested space":"Live field position"}</span></div>}
                  {activeTemplate.background?.url&&activeTemplate.background.visible!==false&&(
                    activeTemplate.background.type==="pdf"
                      ? <iframe className="invoice-builder-background" title="Imported PDF invoice reference" src={backgroundUrl+"#page="+(Number(activeTemplate.background.pageNumber)||1)+"&toolbar=0&navpanes=0&scrollbar=0"} tabIndex="-1"/>
                      : <img className="invoice-builder-background" src={backgroundUrl} alt="Imported invoice reference background" draggable="false"/>
                  )}
                  <div className="invoice-builder-safe-area" ref={canvasRef} style={pageContentInset}>
                    <div className={"invoice-builder-grid-overlay"+(showGrid?" is-visible":"")} style={{backgroundSize:snapGridStep+"% "+snapGridStep+"%"}} aria-hidden="true"/>
                  {placingField&&<button type="button" className="invoice-builder-placement-layer" onClick={placeFieldOnCanvas} aria-label={"Place "+(builderFieldLabels[placementField]||"invoice element")+" at the selected position"}><span>Click on the page to place {builderFieldLabels[placementField]||"the selected element"}</span></button>}
                  <div className="invoice-builder-alignment-guides" aria-hidden="true">
                    {alignmentGuides.vertical.map((position,index)=><span key={"v-"+index} className="invoice-builder-alignment-guide vertical" style={{left:position+"%"}}/>)}
                    {alignmentGuides.horizontal.map((position,index)=><span key={"h-"+index} className="invoice-builder-alignment-guide horizontal" style={{top:position+"%"}}/>)}
                  </div>
                  <div className="invoice-builder-block-layer" onPointerDown={startMarqueeSelection}>
                    {marqueeSelection?.didMove&&<div className="invoice-builder-marquee-selection" style={{left:marqueeSelection.x+"%",top:marqueeSelection.y+"%",width:marqueeSelection.w+"%",height:marqueeSelection.h+"%"}} aria-hidden="true"/>}
                    {activeTemplate.blocks.filter(block=>block.visible!==false).map(block=>(
                      <React.Fragment key={block.id}>
                        <button type="button" className={"invoice-builder-block "+(selectedBlockIds.includes(block.id)?"is-selected":"")+(dragging?.mode==="group-move"&&selectedBlockIds.includes(block.id)||dragging?.id===block.id?" is-dragging":"")} data-invoice-block-id={block.id} style={{overflowWrap:["field","text"].includes(block.type)?"anywhere":undefined,whiteSpace:["field","text"].includes(block.type)?"normal":undefined,left:block.x+"%",top:block.y+"%",width:block.w+"%",height:block.h+"%",fontSize:block.fontSize+"px",fontWeight:block.bold?700:400,fontStyle:block.italic?"italic":"normal",fontFamily:block.fontFamily||"Arial",textAlign:block.align,color:block.color,backgroundColor:block.backgroundColor||"transparent",border:block.borderWidth?block.borderWidth+"px solid "+(block.borderColor||"#d8e0e9"):undefined,borderRadius:block.borderRadius+"px",padding:block.padding+"px",opacity:block.opacity??1,lineHeight:block.lineHeight??1.25,letterSpacing:(block.letterSpacing??0)+"px",textDecoration:block.textDecoration||"none",textTransform:block.textTransform||"none"}} onClick={event=>{
                          if(placingField)return;
                          const isMobileEditor=window.matchMedia?.("(max-width: 760px)").matches||false;
                          const selectionMode=getInvoiceBlockSelectionMode({
                            multiSelectMode:isMobileEditor&&multiSelectMode,
                            shiftKey:event.shiftKey,
                            ctrlKey:event.ctrlKey,
                            metaKey:event.metaKey
                          });
                          if(isMobileEditor&&selectionMode!=="toggle")switchMobilePanel("settings");
                          if(selectionMode==="toggle"){
                            toggleBlockOrGroupSelection(block.id);
                          }else{
                            selectBlockOrGroup(block.id);
                          }
                        }} onPointerDown={event=>{if(!placingField)startBlockDrag(event,block);}} aria-label={"Move "+(block.label||"invoice element")}>
                          {renderBlockContent(block)}
                        </button>
                        {selectedBlockIds.length===1&&selectedBlockId===block.id&&block.locked!==true&&(
                          <div className="invoice-builder-resize-overlay" style={{left:block.x+"%",top:block.y+"%",width:block.w+"%",height:block.h+"%"}} aria-hidden="true">
                            {RESIZE_HANDLES.map(handle=>(
                              <span key={handle} className={"invoice-builder-resize-handle handle-"+handle} data-resize-handle={handle} onPointerDown={event=>startBlockResize(event,block,handle)}/>
                            ))}
                          </div>
                        )}
                        {selectedBlockIds.length===1&&selectedBlockId===block.id&&selectedContextToolbarPosition&&!dragging&&!placingField&&(
                          <div
                            className={"invoice-builder-context-toolbar is-"+selectedContextToolbarPosition.placement}
                            role="group"
                            aria-label="Selected element actions"
                            style={{
                              left:selectedContextToolbarPosition.left+"px",
                              top:selectedContextToolbarPosition.top+"px",
                              width:selectedContextToolbarPosition.width+"px",
                              transform:"scale("+selectedContextToolbarPosition.scale+")"
                            }}
                            onPointerDown={event=>event.stopPropagation()}
                          >
                            <button type="button" onClick={()=>switchMobilePanel("settings")} title="Edit this element" aria-label="Edit this element">
                              <i className="bi bi-pencil-square" aria-hidden="true"/> <span>Edit</span>
                            </button>
                            <button type="button" onClick={duplicateSelectedBlock} title="Make a copy of this element" aria-label="Duplicate this element">
                              <i className="bi bi-copy" aria-hidden="true"/> <span>Copy</span>
                            </button>
                            <details className="invoice-builder-context-align">
                              <summary title="Align this element on the page" aria-label="Align this element on the page">
                                <i className="bi bi-align-start" aria-hidden="true"/> <span>Align</span> <i className="bi bi-chevron-down" aria-hidden="true"/>
                              </summary>
                              <div className="invoice-builder-context-align-menu" role="group" aria-label="Choose alignment">
                                <button type="button" disabled={isInvoiceLayerLocked(selectedBlock)} onClick={event=>{alignSelectedBlock("left");event.currentTarget.closest("details")?.removeAttribute("open");}}>Left</button>
                                <button type="button" disabled={isInvoiceLayerLocked(selectedBlock)} onClick={event=>{alignSelectedBlock("center");event.currentTarget.closest("details")?.removeAttribute("open");}}>Center</button>
                                <button type="button" disabled={isInvoiceLayerLocked(selectedBlock)} onClick={event=>{alignSelectedBlock("right");event.currentTarget.closest("details")?.removeAttribute("open");}}>Right</button>
                              </div>
                            </details>
                            <button type="button" className="is-danger" onClick={removeBlock} title="Delete this element" aria-label="Delete this element">
                              <i className="bi bi-trash" aria-hidden="true"/> <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </React.Fragment>
                    ))}
                    {isMultiSelection&&selectedArrangementBounds&&!selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))&&(
                      <div
                        className="invoice-builder-resize-overlay invoice-builder-group-resize-overlay"
                        style={{
                          left:selectedArrangementBounds.left+"%",
                          top:selectedArrangementBounds.top+"%",
                          width:Math.max(0,selectedArrangementBounds.right-selectedArrangementBounds.left)+"%",
                          height:Math.max(0,selectedArrangementBounds.bottom-selectedArrangementBounds.top)+"%"
                        }}
                        aria-label="Resize selected elements together"
                      >
                        {RESIZE_HANDLES.map(handle=>(
                          <span
                            key={handle}
                            className={"invoice-builder-resize-handle handle-"+handle}
                            data-resize-handle={handle}
                            aria-hidden="true"
                            onPointerDown={event=>startGroupResize(event,selectedArrangementBlocks,handle)}
                          />
                        ))}
                      </div>
                    )}
                    {isMultiSelection&&selectedContextToolbarPosition&&!dragging&&!placingField&&(
                      <div
                        className={"invoice-builder-context-toolbar invoice-builder-context-multi-toolbar is-"+selectedContextToolbarPosition.placement}
                        role="group"
                        aria-label={"Actions for "+selectedArrangementCount+" selected elements"}
                        style={{
                          left:selectedContextToolbarPosition.left+"px",
                          top:selectedContextToolbarPosition.top+"px",
                          width:selectedContextToolbarPosition.width+"px",
                          transform:"scale("+selectedContextToolbarPosition.scale+")"
                        }}
                        onPointerDown={event=>event.stopPropagation()}
                      >
                        <details className="invoice-builder-context-position">
                          <summary title="Set the position of all selected elements" aria-label="Set the position of all selected elements">
                            <i className="bi bi-crosshair" aria-hidden="true"/> <span>Position</span> <i className="bi bi-chevron-down" aria-hidden="true"/>
                          </summary>
                          <div className="invoice-builder-context-position-menu">
                            <label>
                              <span>Left edge (%)</span>
                              <input key={"left-"+selectedArrangementBounds.left.toFixed(1)+"-"+selectedArrangementBlocks.map(block=>block.id).join(":")} type="number" disabled={selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} min="0" max={Math.max(0,100-(selectedArrangementBounds.right-selectedArrangementBounds.left))} step="0.1" defaultValue={selectedArrangementBounds.left.toFixed(1)} onBlur={event=>moveSelectedBlocksTo("x",event.target.value)} onKeyDown={event=>{if(event.key==="Enter")event.currentTarget.blur();}}/>
                            </label>
                            <label>
                              <span>Top edge (%)</span>
                              <input key={"top-"+selectedArrangementBounds.top.toFixed(1)+"-"+selectedArrangementBlocks.map(block=>block.id).join(":")} type="number" disabled={selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} min="0" max={Math.max(0,100-(selectedArrangementBounds.bottom-selectedArrangementBounds.top))} step="0.1" defaultValue={selectedArrangementBounds.top.toFixed(1)} onBlur={event=>moveSelectedBlocksTo("y",event.target.value)} onKeyDown={event=>{if(event.key==="Enter")event.currentTarget.blur();}}/>
                            </label>
                            <small>All selected elements move together. Press Enter or tap away to apply.</small>
                          </div>
                        </details>
                        <details className="invoice-builder-context-align">
                          <summary title="Arrange selected elements" aria-label="Arrange selected elements">
                            <i className="bi bi-grid-3x3-gap" aria-hidden="true"/> <span>Arrange</span> <i className="bi bi-chevron-down" aria-hidden="true"/>
                          </summary>
                          <div className="invoice-builder-context-align-menu invoice-builder-context-arrange-menu" role="group" aria-label="Arrangement actions">
                            <strong>Line up</strong>
                            <button type="button" disabled={selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} onClick={event=>{alignSelectedBlocks("left");event.currentTarget.closest("details")?.removeAttribute("open");}}>Left edges</button>
                            <button type="button" disabled={selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} onClick={event=>{alignSelectedBlocks("center");event.currentTarget.closest("details")?.removeAttribute("open");}}>Centres</button>
                            <button type="button" disabled={selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} onClick={event=>{alignSelectedBlocks("right");event.currentTarget.closest("details")?.removeAttribute("open");}}>Right edges</button>
                            <button type="button" disabled={selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} onClick={event=>{alignSelectedBlocks("top");event.currentTarget.closest("details")?.removeAttribute("open");}}>Top edges</button>
                            <button type="button" disabled={selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} onClick={event=>{alignSelectedBlocks("middle");event.currentTarget.closest("details")?.removeAttribute("open");}}>Middle</button>
                            <button type="button" disabled={selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} onClick={event=>{alignSelectedBlocks("bottom");event.currentTarget.closest("details")?.removeAttribute("open");}}>Bottom edges</button>
                            <span className="invoice-builder-context-menu-divider"/>
                            <strong>Space evenly</strong>
                            <button type="button" disabled={selectedArrangementCount<3||selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} onClick={event=>{distributeSelectedBlocks("horizontal");event.currentTarget.closest("details")?.removeAttribute("open");}}>Across the page</button>
                            <button type="button" disabled={selectedArrangementCount<3||selectedArrangementBlocks.some(block=>isInvoiceLayerLocked(block))} onClick={event=>{distributeSelectedBlocks("vertical");event.currentTarget.closest("details")?.removeAttribute("open");}}>Down the page</button>
                          </div>
                        </details>
                        {selectedPersistentGroupId
                          ?<button type="button" onClick={ungroupSelectedBlocks} title="Separate this saved group" aria-label="Ungroup selected elements"><i className="bi bi-unlock" aria-hidden="true"/> <span>Ungroup</span></button>
                          :<button type="button" onClick={groupSelectedBlocks} title="Keep these elements together" aria-label="Group selected elements"><i className="bi bi-link-45deg" aria-hidden="true"/> <span>Group</span></button>
                        }
                        <button type="button" className="is-danger" onClick={removeSelectedBlocks} title="Delete all selected elements" aria-label="Delete selected elements">
                          <i className="bi bi-trash" aria-hidden="true"/> <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </div>
                  </div>
                  {activeTemplate.background?.url&&<div className="invoice-builder-reference-hint">Reference background · {activeTemplate.background.type.toUpperCase()}</div>}
                </div>
              </div>
              </div>
            </div>
            <div className="invoice-builder-canvas-footer">
              <span className="invoice-builder-canvas-help"><i className="bi bi-arrows-move me-1"/>Drag blank space to select several. Drag an element to move it.</span>
              <details className="invoice-builder-shortcut-guide">
                <summary><i className="bi bi-keyboard me-1" aria-hidden="true"/>Keyboard tips</summary>
                <div className="invoice-builder-shortcut-guide-panel">
                  <span><kbd>← ↑ → ↓</kbd> Move selected elements</span>
                  <span><kbd>Shift</kbd> + arrow Move farther</span>
                  <span><kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>S</kbd> Save &amp; use this design</span>
                  <span><kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>D</kbd> Copy one element</span>
                  <span><kbd>Delete</kbd> Remove selection</span>
                  <span><kbd>Esc</kbd> Cancel a move, resize or selection</span>
                  <span><kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Z</kbd> Undo · <kbd>Shift</kbd> + <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Z</kbd> Redo</span>
                </div>
              </details>
              <button type="button" className={"invoice-builder-touch-move-toggle"+(touchMoveMode?" is-active":"")} onClick={()=>{setMultiSelectMode(false);setTouchMoveMode(value=>!value);}} aria-pressed={touchMoveMode} title={touchMoveMode?"Turn off drag mode so the page can scroll normally":"Turn on drag mode to move invoice elements with your finger"}>
                <i className="bi bi-arrows-move me-1"/>{touchMoveMode?"Move mode on":"Move elements"}
              </button>
              <button type="button" className={"invoice-builder-touch-multi-select-toggle"+(multiSelectMode?" is-active":"")} onClick={()=>{setTouchMoveMode(false);setMultiSelectMode(value=>!value);}} aria-pressed={multiSelectMode} title={multiSelectMode?"Turn off multi-select mode":"Turn on multi-select mode to tap several invoice elements"}>
                <i className="bi bi-check2-square me-1"/>{multiSelectMode?"Select mode on":"Select multiple"}
              </button>
              {multiSelectMode&&selectedBlocks.length>0&&<button
                type="button"
                className="invoice-builder-touch-selection-finish"
                onClick={()=>switchMobilePanel("settings")}
                aria-label={"Finish selecting and edit "+selectedBlocks.length+" selected elements"}
                title="Finish selecting and open actions for these elements"
              >
                <i className="bi bi-sliders me-1" aria-hidden="true"/>Edit {selectedBlocks.length} selected
              </button>}
              <span className="invoice-builder-touch-move-help">{touchMoveMode
                ?"Drag an element to move it. Turn Move mode off to scroll the page."
                :multiSelectMode
                  ?"Tap invoice elements to add or remove them from the selection. Turn off Select multiple when finished."
                  :"Swipe to scroll and tap an element to edit. Use Move elements to drag, or Select multiple to choose several."}</span>
              {renderMobileNudgeControls()}
              <div className="invoice-builder-canvas-zoom" aria-label="Page zoom controls">
                <button type="button" aria-label="Zoom out" title="Zoom out" onClick={()=>{setCanvasZoomMode("custom");setCanvasZoom(value=>Math.max(0.25,Math.round((value-0.1)*100)/100));}} disabled={canvasZoom<=0.25}><i className="bi bi-dash-lg"/></button>
                <span aria-live="polite">{effectiveCanvasScalePercent}%</span>
                <button type="button" aria-label="Zoom in" title="Zoom in" onClick={()=>{setCanvasZoomMode("custom");setCanvasZoom(value=>Math.min(2.5,Math.round((value+0.1)*100)/100));}} disabled={canvasZoom>=2.5}><i className="bi bi-plus-lg"/></button>
                <button type="button" onClick={()=>{setCanvasZoomMode("fit");setCanvasZoom(Math.max(0.25,Math.min(2.5,canvasFitScale/canvasScale)));}} title="Fit the full page into the available width">Fit width</button>
                <button type="button" onClick={()=>{setCanvasZoomMode("readable");setCanvasZoom(1);}} title="Use the readable editing size">Readable</button>
              </div>
              {selectedBlock&&<button type="button" className="invoice-builder-mobile-edit-link" onClick={()=>switchMobilePanel("settings")}>Edit selected</button>}
              <span className="invoice-builder-pagination-hint">Long invoices continue automatically. Headings repeat and totals move to the final page.</span>
              {activeTemplate.background?.url&&<button type="button" className="btn btn-sm btn-light border" onClick={()=>updateActive({background:{...activeTemplate.background,visible:activeTemplate.background.visible===false}})}>{activeTemplate.background.visible===false?"Show reference":"Hide reference"}</button>}
            </div>
          </main>

          <aside className="invoice-builder-sidebar invoice-builder-properties">
            <div className="invoice-builder-panel-heading"><strong>{selectedBlock?"Edit selected element":"Design settings"}</strong><small>{selectedBlock?"Change its text, size, position and appearance":"Manage your page, layers and saved designs"}</small></div>
            {activeTemplatePaletteChoices.length>0&&(
              <section className="invoice-builder-property-card invoice-builder-color-theme-picker" aria-label="Invoice colour style">
                <div className="invoice-builder-color-theme-heading">
                  <h3>Overall colour style</h3>
                  <p>Change the matching brand colours across the invoice together. Text, field links, table widths and element positions stay the same.</p>
                </div>
                <div className="invoice-builder-color-theme-options" role="group" aria-label="Choose invoice colours">
                  {activeTemplatePaletteChoices.map(choice=>(
                    <button
                      type="button"
                      key={choice.key}
                      className={activeTemplatePaletteKey===choice.key?"is-active":""}
                      aria-pressed={activeTemplatePaletteKey===choice.key}
                      onClick={()=>{
                        const themedTemplate=applyInvoiceTemplateColorPalette(activeTemplate,choice.key);
                        if(!themedTemplate)return;
                        updateActive({themeColors:themedTemplate.themeColors,blocks:themedTemplate.blocks});
                        setMessage(choice.key==="original"
                          ?"Restored the original colours for "+activeTemplate.name+"."
                          :choice.name+" colours applied across the invoice. Your content and layout are unchanged.");
                      }}
                    >
                      <span className="invoice-builder-color-theme-swatch" style={{
                        backgroundColor:choice.colors.accent,
                        borderColor:choice.colors.border
                      }}><i style={{backgroundColor:choice.colors.deep}}/></span>
                      <span>{choice.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            {(selectedBlocks.length>1||Boolean(selectedPersistentGroupId))&&(
              <section className="invoice-builder-property-card invoice-builder-group-arrange">
                <div className="d-flex justify-content-between align-items-center gap-2 mb-2">
                  <h3 className="mb-0">{selectedPersistentGroupId?"Saved element group":"Arrange selected elements"}</h3>
                  <span className="invoice-builder-selection-count">{selectedPersistentGroupId?selectedPersistentGroupSize+" in group":selectedBlocks.length+" selected"}</span>
                </div>
                <p>{selectedPersistentGroupId?"This group is saved with your design. Select any member to move the whole group.":"Tap elements while Select multiple is on, or use Shift-click or drag a selection area on a computer."}</p>
                <div className="invoice-builder-group-actions invoice-builder-saved-group-card">
                  {selectedPersistentGroupId?(
                    <>
                      <strong>Saved group name</strong>
                      <input key={selectedPersistentGroupId+"-"+selectedPersistentGroupName} className="form-control form-control-sm" aria-label="Saved group name" defaultValue={selectedPersistentGroupName} maxLength={40} onKeyDown={event=>{if(event.key==="Enter")event.currentTarget.blur();}} onBlur={event=>{if(!event.target.value.trim())event.target.value=selectedPersistentGroupName;else renameSelectedGroup(event.target.value);}}/>
                      <small>{selectedPersistentGroupSize} element(s) stay together, including hidden members.</small>
                      <div className="invoice-builder-saved-group-buttons">
                        <button type="button" className="btn btn-sm btn-outline-danger" onClick={ungroupSelectedBlocks}>Ungroup</button>
                      </div>
                    </>
                  ):(
                    <>
                      <strong>Keep these elements together</strong>
                      <div className="invoice-builder-saved-group-buttons">
                        <button type="button" className="btn btn-sm btn-primary" onClick={groupSelectedBlocks} disabled={selectedBlocks.length<2}>Save as group</button>
                        {selectedBlocks.some(block=>block.groupId)&&<button type="button" className="btn btn-sm btn-outline-danger" onClick={ungroupSelectedBlocks}>Ungroup selected</button>}
                      </div>
                      <small>Saved groups stay together after you close and reopen the invoice design.</small>
                    </>
                  )}
                </div>
                <div className="invoice-builder-group-actions">
                  <strong>Align edges</strong>
                  <div className="invoice-builder-group-button-row">
                    {["left","center","right"].map(value=><button type="button" className="btn btn-sm btn-light border" key={"x-"+value} onClick={()=>alignSelectedBlocks(value)}>{value==="center"?"Centre":value[0].toUpperCase()+value.slice(1)}</button>)}
                  </div>
                  <div className="invoice-builder-group-button-row">
                    {["top","middle","bottom"].map(value=><button type="button" className="btn btn-sm btn-light border" key={"y-"+value} onClick={()=>alignSelectedBlocks(value)}>{value==="middle"?"Middle":value[0].toUpperCase()+value.slice(1)}</button>)}
                  </div>
                </div>
                <div className="invoice-builder-group-actions">
                  <strong>Even spacing</strong>
                  <div className="invoice-builder-group-button-row">
                    <button type="button" className="btn btn-sm btn-light border" onClick={()=>distributeSelectedBlocks("horizontal")} disabled={selectedArrangementCount<3}>Across</button>
                    <button type="button" className="btn btn-sm btn-light border" onClick={()=>distributeSelectedBlocks("vertical")} disabled={selectedArrangementCount<3}>Down</button>
                  </div>
                  <small>Spacing keeps the first and last elements in place. Choose three or more elements.</small>
                </div>
                <button type="button" className="btn btn-sm btn-link p-0" onClick={()=>selectSingleBlock(selectedBlockId)}>Select only this element</button>
              </section>
            )}
            {!selectedBlock?(
              <div className="invoice-builder-empty-property">
                <i className="bi bi-cursor"/>
                <strong>Choose something on the invoice page</strong>
                <span>Click a field, table or text to edit it here. Drag it on the page to move it, or use its corner handles to resize it.</span>
              </div>
            ):(
              <section className="invoice-builder-property-card">
                <div className="d-flex justify-content-between align-items-center gap-2 mb-2"><h3 className="mb-0">Quick edits</h3><button type="button" className="btn btn-sm btn-outline-danger" onClick={removeBlock} title="Remove item"><i className="bi bi-trash"/></button></div><p className="invoice-builder-quick-help">Make the common changes here. Open the extra controls only for detailed layout or styling changes.</p>
                <label className="form-label">{selectedBlock.type==="field"?"Label on invoice":"Element name"}</label><input className="form-control form-control-sm mb-3" value={selectedBlock.label} onChange={event=>updateBlock(selectedBlock.id,{label:event.target.value})}/>
                {["field","text"].includes(selectedBlock.type)&&<button type="button" className="invoice-builder-fit-text-button" onClick={fitSelectedTextBox} disabled={isInvoiceLayerLocked(selectedBlock)} title="Expand the element height to show clipped text. Font size will stay the same."><i className="bi bi-arrows-vertical" aria-hidden="true"/> Fit box to text <small>Keep font size</small></button>}
                {selectedBlock.type==="field"&&(
                  <><label className="form-label">Invoice detail</label><select className="form-select form-select-sm mb-3" value={selectedBlock.fieldKey} onChange={event=>updateBlock(selectedBlock.id,{fieldKey:event.target.value,label:builderFieldLabels[event.target.value]||selectedBlock.label})}>{Object.entries(builderFieldLabels).filter(([key])=>key!=="logo").map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></>
                )}
                {selectedBlock.type==="field"&&<div className="form-check form-switch mb-3"><input id="invoice-block-show-label" className="form-check-input" type="checkbox" checked={selectedBlock.showLabel!==false} onChange={event=>updateBlock(selectedBlock.id,{showLabel:event.target.checked})}/><label className="form-check-label" htmlFor="invoice-block-show-label">Show label before the value</label></div>}
                {selectedBlock.type==="text"&&<><label className="form-label">Text</label><textarea className="form-control form-control-sm mb-3" rows={3} value={selectedBlock.text} onChange={event=>updateBlock(selectedBlock.id,{text:event.target.value})}/></>}
                {["field","text"].includes(selectedBlock.type)&&<div className="invoice-builder-quick-style">
                  <div className="invoice-builder-quick-style-row">
                    <span>Text size</span>
                    <div role="group" aria-label="Text size">
                      {[["Small",10],["Regular",12],["Large",14]].map(([label,size])=><button type="button" key={label} className={"btn btn-sm "+(Math.round(Number(selectedBlock.fontSize)||12)===size?"btn-primary":"btn-light border")} aria-pressed={Math.round(Number(selectedBlock.fontSize)||12)===size} onClick={()=>updateBlock(selectedBlock.id,{fontSize:size})}>{label}</button>)}
                    </div>
                  </div>
                  <div className="invoice-builder-quick-style-row">
                    <span>Alignment</span>
                    <div role="group" aria-label="Text alignment">
                      {["left","center","right"].map(value=><button type="button" key={value} className={"btn btn-sm "+(selectedBlock.align===value?"btn-primary":"btn-light border")} aria-pressed={selectedBlock.align===value} onClick={()=>updateBlock(selectedBlock.id,{align:value})}>{value==="center"?"Center":value[0].toUpperCase()+value.slice(1)}</button>)}
                    </div>
                  </div>
                  <div className="form-check form-switch mb-0"><input id="invoice-block-bold-quick" className="form-check-input" type="checkbox" checked={selectedBlock.bold===true} onChange={event=>updateBlock(selectedBlock.id,{bold:event.target.checked})}/><label className="form-check-label" htmlFor="invoice-block-bold-quick">Bold text</label></div>
                </div>}
                <div className="invoice-builder-quick-geometry">
                  <h4>Position and size</h4>
                  {renderMobileNudgeControls()}
                  {isInvoiceLayerLocked(selectedBlock)&&<p className="invoice-builder-lock-note"><i className="bi bi-lock-fill me-1"/>This element is locked. Unlock it in the Elements list to change its position or size.</p>}
                  <div className="invoice-builder-measurement-grid">
                    {[
                      ["Left from edge","x"],
                      ["Top from edge","y"],
                      ["Width","w"],
                      ["Height","h"]
                    ].map(([label,key])=>{
                      const bounds=getInvoiceBlockMeasurementBounds(selectedBlock,key,printGeometry.contentWidthMm,printGeometry.contentHeightMm);
                      return <InvoiceMeasurementInput
                        key={key}
                        label={label}
                        value={getInvoiceBlockMeasurement(selectedBlock,key,printGeometry.contentWidthMm,printGeometry.contentHeightMm)}
                        min={bounds?.min??0}
                        max={bounds?.max??0}
                        disabled={isInvoiceLayerLocked(selectedBlock)}
                        onCommit={millimetres=>{
                          const patch=getInvoiceBlockMeasurementPatch(selectedBlock,key,millimetres,printGeometry.contentWidthMm,printGeometry.contentHeightMm);
                          if(patch)updateBlock(selectedBlock.id,patch);
                        }}
                      />;
                    })}
                  </div>
                  <p className="invoice-builder-measurement-help">Measurements are in the printable area ({printGeometry.contentWidthMm.toFixed(1)} × {printGeometry.contentHeightMm.toFixed(1)} mm). Drag the element on the page for free placement.</p>
                </div>
                <details className="invoice-builder-advanced-controls"><summary><span>More design controls</span><small>Placement presets, table columns, colours and detailed text options</small></summary>
                {selectedBlock.type==="text"&&<div className="invoice-builder-custom-text-tools">
                  <h4>Detailed text formatting</h4>
                  <div className="invoice-builder-number-grid">
                    <div><label className="form-label">Line spacing</label><input type="number" min="1" max="2.5" step="0.1" className="form-control form-control-sm" value={selectedBlock.lineHeight??1.25} onChange={event=>updateBlock(selectedBlock.id,{lineHeight:clamp(event.target.value,1,2.5)})}/></div>
                    <div><label className="form-label">Letter spacing (px)</label><input type="number" min="-1" max="8" step="0.25" className="form-control form-control-sm" value={selectedBlock.letterSpacing??0} onChange={event=>updateBlock(selectedBlock.id,{letterSpacing:clamp(event.target.value,-1,8)})}/></div>
                    <div><label className="form-label">Text decoration</label><select className="form-select form-select-sm" value={selectedBlock.textDecoration||"none"} onChange={event=>updateBlock(selectedBlock.id,{textDecoration:event.target.value})}><option value="none">None</option><option value="underline">Underline</option><option value="line-through">Strike through</option><option value="overline">Overline</option></select></div>
                    <div><label className="form-label">Letter case</label><select className="form-select form-select-sm" value={selectedBlock.textTransform||"none"} onChange={event=>updateBlock(selectedBlock.id,{textTransform:event.target.value})}><option value="none">As typed</option><option value="uppercase">UPPERCASE</option><option value="lowercase">lowercase</option><option value="capitalize">Capitalize Words</option></select></div>
                    <div><label className="form-label">Vertical position</label><select className="form-select form-select-sm" value={selectedBlock.verticalAlign||"top"} onChange={event=>updateBlock(selectedBlock.id,{verticalAlign:event.target.value})}><option value="top">Top</option><option value="middle">Middle</option><option value="bottom">Bottom</option></select></div>
                  </div>
                </div>}
                {selectedBlock.type==="blank_table"&&(
                  <div className="invoice-builder-table-editor invoice-builder-blank-table-editor">
                    <h4>Build your blank table</h4>
                    <p>Start with an empty grid. Choose the exact number of columns and rows, name the headings, type into cells or paste a range copied from Excel. This table is separate from invoice items and never changes totals.</p>
                    <div className="invoice-builder-blank-table-counts">
                      <label>Number of columns<input className="form-control form-control-sm" type="number" min="1" max="20" value={selectedBlankTableColumns.length} onChange={event=>setBlankTableColumnCount(event.target.value)}/></label>
                      <label>Number of rows<input className="form-control form-control-sm" type="number" min="0" max="100" value={selectedBlankTableRows.length} onChange={event=>setBlankTableRowCount(event.target.value)}/></label>
                    </div>
                    <div className="invoice-builder-blank-table-columns">
                      {selectedBlankTableColumns.map((column,index)=>(
                        <div className="invoice-builder-blank-table-column" key={column.id} draggable onDragStart={event=>{event.dataTransfer.setData("application/x-blank-table-column",String(index));event.dataTransfer.effectAllowed="move";}} onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();const from=Number(event.dataTransfer.getData("application/x-blank-table-column"));if(Number.isInteger(from))reorderBlankTableColumn(from,index);}}>
                          <label className="small text-secondary">Column {index+1} heading</label>
                          <input className="form-control form-control-sm" value={column.label} maxLength={40} placeholder="Leave empty for no heading" onChange={event=>updateBlankTableColumn(index,{label:event.target.value})}/>
                          <div className="d-flex align-items-center gap-2 mt-1"><label className="small text-secondary mb-0">Width</label><input className="form-control form-control-sm invoice-builder-column-width" type="number" min="1" max="100" value={Math.round(column.width||100/Math.max(1,selectedBlankTableColumns.length))} onChange={event=>updateBlankTableColumnWidth(index,event.target.value)}/><span className="small text-secondary">%</span></div>
                          <button type="button" className="btn btn-sm btn-link text-danger p-0 mt-1" onClick={()=>removeBlankTableColumn(index)} disabled={selectedBlankTableColumns.length<=1}>Remove column</button>
                        </div>
                      ))}
                    </div>
                    <div className="invoice-builder-blank-table-actions">
                      <button type="button" className="btn btn-sm btn-light border" onClick={addBlankTableColumn} disabled={selectedBlankTableColumns.length>=20}><i className="bi bi-plus-lg me-1"/>Add column</button>
                      <button type="button" className="btn btn-sm btn-light border" onClick={addBlankTableRow} disabled={selectedBlankTableRows.length>=100}><i className="bi bi-plus-lg me-1"/>Add row</button>
                      <button type="button" className="btn btn-sm btn-light border" onClick={()=>removeBlankTableRow(selectedBlankTableRows.length-1)} disabled={!selectedBlankTableRows.length}><i className="bi bi-dash-lg me-1"/>Remove last row</button>
                    </div>
                    <div className="invoice-builder-blank-table-grid-scroll">
                      <table className="invoice-builder-blank-table-grid">
                        {selectedBlock.tableShowHeader!==false&&<thead><tr><th className="invoice-builder-blank-table-row-number">#</th>{selectedBlankTableColumns.map(column=><th key={column.id}>{column.label}</th>)}<th></th></tr></thead>}
                        <tbody>{selectedBlankTableRows.map((row,rowIndex)=><tr key={"row-"+rowIndex}><td className="invoice-builder-blank-table-row-number">{rowIndex+1}</td>{selectedBlankTableColumns.map((column,columnIndex)=><td key={column.id}><input aria-label={"Row "+(rowIndex+1)+", "+(column.label||"column "+(columnIndex+1))} className="form-control form-control-sm" value={row[columnIndex]||""} maxLength={240} placeholder="Blank cell" onPaste={event=>handleBlankTablePaste(event,rowIndex,columnIndex)} onChange={event=>updateBlankTableCell(rowIndex,columnIndex,event.target.value)}/></td>)}<td><button type="button" className="btn btn-sm btn-link text-danger p-0" title="Remove this row" aria-label={"Remove row "+(rowIndex+1)} onClick={()=>removeBlankTableRow(rowIndex)}><i className="bi bi-trash"/></button></td></tr>)}</tbody>
                      </table>
                    </div>
                    <p className="invoice-builder-blank-table-paste-hint">Copy a range of cells from Excel or Google Sheets and paste into a cell to fill the grid automatically. Drag the column cards above to change their order.</p>
                    <div className="form-check form-switch mt-3"><input id="invoice-blank-table-header" className="form-check-input" type="checkbox" checked={selectedBlock.tableShowHeader!==false} onChange={event=>updateBlock(selectedBlock.id,{tableShowHeader:event.target.checked})}/><label className="form-check-label small" htmlFor="invoice-blank-table-header">Show column headings</label></div>
                    <h4>Table appearance</h4>
                    <div className="invoice-builder-table-style-grid">
                      <label>Heading background<input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableHeaderBackground||"#edf2f7"} onChange={event=>updateBlock(selectedBlock.id,{tableHeaderBackground:event.target.value})}/></label>
                      <label>Heading text<input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableHeaderColor||"#334155"} onChange={event=>updateBlock(selectedBlock.id,{tableHeaderColor:event.target.value})}/></label>
                      <label>Row background<input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableRowBackground||"#ffffff"} onChange={event=>updateBlock(selectedBlock.id,{tableRowBackground:event.target.value})}/></label>
                      <label>Alternate row<input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableAlternateRowBackground||"#f8fafc"} onChange={event=>updateBlock(selectedBlock.id,{tableAlternateRowBackground:event.target.value})}/></label>
                      <label>Border colour<input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableBorderColor||"#cbd5e1"} onChange={event=>updateBlock(selectedBlock.id,{tableBorderColor:event.target.value})}/></label>
                      <label>Cell spacing<input type="number" min="0" max="10" className="form-control form-control-sm" value={selectedBlock.tableCellPadding??4} onChange={event=>updateBlock(selectedBlock.id,{tableCellPadding:clamp(event.target.value,0,10)})}/></label>
                    </div>
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2">
                      <div className="form-check form-switch"><input id="invoice-blank-table-alternate" type="checkbox" className="form-check-input" checked={selectedBlock.alternateRows!==false} onChange={event=>updateBlock(selectedBlock.id,{alternateRows:event.target.checked})}/><label className="form-check-label small" htmlFor="invoice-blank-table-alternate">Alternate row shading</label></div>
                      <label className="small text-secondary d-flex align-items-center gap-2">Border width <input type="number" min="0" max="3" className="form-control form-control-sm" style={{width:64}} value={selectedBlock.tableBorderWidth??1} onChange={event=>updateBlock(selectedBlock.id,{tableBorderWidth:clamp(event.target.value,0,3)})}/></label>
                    </div>
                    <div className="small text-secondary mt-2">{selectedBlankTableColumns.length} columns · {selectedBlankTableRows.length} rows · Empty headings and cells remain empty on the printed invoice.</div>
                  </div>
                )}
                {selectedBlock.type==="items_table"&&(
                  <div className="invoice-builder-table-editor">
                    <div className="invoice-builder-table-fit-setting">
                      <div className="invoice-builder-table-fit-setting-copy">
                        <strong>Auto-fit long item text</strong>
                        <small>When enabled, long descriptions may print in a smaller font to keep more rows on a page. Turn it off to keep your chosen font size and use an extra page when needed.</small>
                      </div>
                      <div className="form-check form-switch mb-0">
                        <input
                          id="invoice-table-auto-fit-text"
                          type="checkbox"
                          className="form-check-input"
                          checked={selectedBlock.autoFitText!==false}
                          onChange={event=>updateBlock(selectedBlock.id,{autoFitText:event.target.checked})}
                        />
                        <label className="form-check-label small" htmlFor="invoice-table-auto-fit-text">{selectedBlock.autoFitText===false?"Off":"On"}</label>
                      </div>
                    </div>
                    <h4>Columns in this table</h4>
                    <p>Rename, resize, hide or drag columns into the order you want. These changes apply only to this design.</p>
                    <div className="invoice-builder-table-columns">
                      {selectedTableColumns.map((column,index)=>(
                        <div className={"invoice-builder-table-column"+(column.visible===false?" is-hidden":"")} key={column.key} draggable onDragStart={event=>{event.dataTransfer.setData("application/x-invoice-table-column",String(index));event.dataTransfer.effectAllowed="move";}} onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();const from=Number(event.dataTransfer.getData("application/x-invoice-table-column"));if(Number.isInteger(from))reorderSelectedTableColumn(from,index);}}>
                          <span className="invoice-builder-column-grip" title="Drag to reorder"><i className="bi bi-grip-vertical"/></span>
                          <div className="invoice-builder-column-fields">
                            <input className="form-control form-control-sm" aria-label={"Column "+(index+1)+" heading"} value={column.label} maxLength={40} onChange={event=>updateSelectedTableColumn(index,{label:event.target.value})}/>
                            <div className="d-flex align-items-center gap-2">
                              <label className="small text-secondary mb-0">Width</label>
                              <input type="number" min="3" max="70" className="form-control form-control-sm invoice-builder-column-width" aria-label={column.label+" column width"} value={column.width??8} onChange={event=>updateSelectedTableColumn(index,{width:clamp(event.target.value,3,70)})}/>
                              <span className="small text-secondary">%</span>
                            </div>
                          </div>
                          <button type="button" className="invoice-builder-column-visibility" onClick={()=>updateSelectedTableColumn(index,{visible:column.visible===false})} aria-label={(column.visible===false?"Show ":"Hide ")+column.label} title={column.visible===false?"Show column":"Hide column"} disabled={column.visible!==false&&selectedTableColumns.filter(item=>item.visible!==false).length===1}><i className={"bi "+(column.visible===false?"bi-eye-slash":"bi-eye")}/></button>
                        </div>
                      ))}
                    </div>
                    <div className="invoice-builder-table-add">
                      <select className="form-select form-select-sm" value="" aria-label="Add an item table column" onChange={event=>addSelectedTableColumn(event.target.value)}>
                        <option value="">Add a column…</option>
                        {ITEM_TABLE_COLUMN_OPTIONS.filter(option=>!selectedTableColumns.some(column=>column.key===option.key)).map(option=><option value={option.key} key={option.key}>{option.label}</option>)}
                      </select>
                      <button type="button" className="btn btn-sm btn-light border" onClick={()=>updateBlock(selectedBlock.id,{columns:undefined})} title="Use the saved invoice column settings">Reset</button>
                    </div>
                    <h4>Table appearance</h4>
                    <div className="invoice-builder-number-grid">
                      <div><label className="form-label">Header background</label><input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableHeaderBackground||"#edf2f7"} onChange={event=>updateBlock(selectedBlock.id,{tableHeaderBackground:event.target.value})}/></div>
                      <div><label className="form-label">Header text</label><input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableHeaderColor||"#172335"} onChange={event=>updateBlock(selectedBlock.id,{tableHeaderColor:event.target.value})}/></div>
                      <div><label className="form-label">Row background</label><input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableRowBackground||"#ffffff"} onChange={event=>updateBlock(selectedBlock.id,{tableRowBackground:event.target.value})}/></div>
                      <div><label className="form-label">Alternate row</label><input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableAlternateRowBackground||"#f7f9fc"} onChange={event=>updateBlock(selectedBlock.id,{tableAlternateRowBackground:event.target.value})}/></div>
                      <div><label className="form-label">Border colour</label><input type="color" className="form-control form-control-color w-100" value={selectedBlock.tableBorderColor||"#b8c4d1"} onChange={event=>updateBlock(selectedBlock.id,{tableBorderColor:event.target.value})}/></div>
                      <div><label className="form-label">Cell spacing (px)</label><input type="number" min="1" max="10" className="form-control form-control-sm" value={selectedBlock.tableCellPadding??4} onChange={event=>updateBlock(selectedBlock.id,{tableCellPadding:clamp(event.target.value,1,10)})}/></div>
                    </div>
                    <div className="d-flex justify-content-between align-items-center gap-2 mt-3">
                      <div className="form-check form-switch"><input id="invoice-table-alternate-rows" type="checkbox" className="form-check-input" checked={selectedBlock.alternateRows!==false} onChange={event=>updateBlock(selectedBlock.id,{alternateRows:event.target.checked})}/><label className="form-check-label small" htmlFor="invoice-table-alternate-rows">Alternate row shading</label></div>
                      <div className="invoice-builder-column-border-width"><label className="small text-secondary">Border</label><input type="number" min="0" max="3" className="form-control form-control-sm" value={selectedBlock.tableBorderWidth??1} onChange={event=>updateBlock(selectedBlock.id,{tableBorderWidth:clamp(event.target.value,0,3)})}/></div>
                    </div>
                  </div>
                )}
                
                <div className="invoice-builder-selected-actions"><button type="button" className="btn btn-sm btn-light border" onClick={duplicateSelectedBlock}><i className="bi bi-copy me-1"/>Duplicate element</button><button type="button" className="btn btn-sm btn-light border" onClick={()=>moveSelectedLayer(1)} title="Bring forward"><i className="bi bi-front"/></button><button type="button" className="btn btn-sm btn-light border" onClick={()=>moveSelectedLayer(-1)} title="Send backward"><i className="bi bi-back"/></button></div>

                <h4>Place on page</h4>
                <p className="invoice-builder-position-help">Choose a page area. The element keeps its current size.</p>
                <div className="invoice-builder-position-pad" role="group" aria-label="Place selected element on page">
                  {[
                    ["top-left","Top left","bi-arrow-up-left"],
                    ["top-center","Top centre","bi-arrow-up"],
                    ["top-right","Top right","bi-arrow-up-right"],
                    ["middle-left","Middle left","bi-arrow-left"],
                    ["center","Centre","bi-bullseye"],
                    ["middle-right","Middle right","bi-arrow-right"],
                    ["bottom-left","Bottom left","bi-arrow-down-left"],
                    ["bottom-center","Bottom centre","bi-arrow-down"],
                    ["bottom-right","Bottom right","bi-arrow-down-right"]
                  ].map(([preset,label,icon])=><button type="button" key={preset} title={"Place "+label.toLowerCase()} aria-label={"Place "+label.toLowerCase()} disabled={isInvoiceLayerLocked(selectedBlock)} onClick={()=>placeSelectedBlock(preset)}><i className={"bi "+icon} aria-hidden="true"/><span>{label}</span></button>)}
                </div>
                <details className="invoice-builder-position-advanced"><summary>More positioning controls</summary><p className="invoice-builder-position-help">Set exact values or line the element up with a page edge.</p>
                <div className="invoice-builder-position-group">
                  <strong>Across the page</strong>
                  <div role="group" aria-label="Position across the page">
                    {["left","center","right"].map(value=><button type="button" disabled={isInvoiceLayerLocked(selectedBlock)} className="btn btn-sm btn-light border" key={value} onClick={()=>alignSelectedBlock(value)}>{value==="center"?"Center":value[0].toUpperCase()+value.slice(1)}</button>)}
                  </div>
                </div>
                <div className="invoice-builder-position-group">
                  <strong>Down the page</strong>
                  <div role="group" aria-label="Position down the page">
                    {["top","middle","bottom"].map(value=><button type="button" disabled={isInvoiceLayerLocked(selectedBlock)} className="btn btn-sm btn-light border" key={value} onClick={()=>alignSelectedBlock(value)}>{value[0].toUpperCase()+value.slice(1)}</button>)}
                  </div>
                </div>

                </details>
                <h4>Appearance</h4>
                {selectedBlock.type!=="shape"&&selectedBlock.type!=="image"&&<div className="invoice-builder-number-grid">
                  <div><label className="form-label">Text size</label><input type="number" min={6} max={48} className="form-control form-control-sm" value={selectedBlock.fontSize} onChange={event=>updateBlock(selectedBlock.id,{fontSize:clamp(event.target.value,6,48)})}/></div>
                  <div><label className="form-label">Text colour</label><input type="color" className="form-control form-control-color w-100" value={selectedBlock.color} onChange={event=>updateBlock(selectedBlock.id,{color:event.target.value})}/></div>
                </div>}
                <div className="invoice-builder-number-grid mt-3">
                  <div><label className="form-label">Background</label><input type="color" className="form-control form-control-color w-100" value={selectedBlock.backgroundColor&&selectedBlock.backgroundColor!=="transparent"?selectedBlock.backgroundColor:"#ffffff"} onChange={event=>updateBlock(selectedBlock.id,{backgroundColor:event.target.value})}/><button type="button" className="btn btn-link btn-sm p-0 mt-1" onClick={()=>updateBlock(selectedBlock.id,{backgroundColor:"transparent"})}>No fill</button></div>
                  <div><label className="form-label">Border colour</label><input type="color" className="form-control form-control-color w-100" value={selectedBlock.borderColor||"#d8e0e9"} onChange={event=>updateBlock(selectedBlock.id,{borderColor:event.target.value})}/></div>
                </div>
                <div className="invoice-builder-number-grid mt-2">
                  <div><label className="form-label">Border width (px)</label><input type="number" min={0} max={6} className="form-control form-control-sm" value={selectedBlock.borderWidth??0} onChange={event=>updateBlock(selectedBlock.id,{borderWidth:clamp(event.target.value,0,6)})}/></div>
                  <div><label className="form-label">Corner roundness</label><input type="number" min={0} max={24} className="form-control form-control-sm" value={selectedBlock.borderRadius??0} onChange={event=>updateBlock(selectedBlock.id,{borderRadius:clamp(event.target.value,0,24)})}/></div>
                  <div><label className="form-label">Inner spacing</label><input type="number" min={0} max={16} className="form-control form-control-sm" value={selectedBlock.padding??1} onChange={event=>updateBlock(selectedBlock.id,{padding:clamp(event.target.value,0,16)})}/></div>
                  <div><label className="form-label">Font family</label><select className="form-select form-select-sm" value={selectedBlock.fontFamily||"Arial"} onChange={event=>updateBlock(selectedBlock.id,{fontFamily:event.target.value})}><option>Arial</option><option>Helvetica</option><option>Georgia</option><option>Times New Roman</option><option>Verdana</option><option>Tahoma</option><optgroup label="Indian language fonts"><option>Noto Sans Bengali</option><option>Noto Sans Gurmukhi</option><option>Noto Sans Gujarati</option><option>Noto Sans Oriya</option><option>Noto Sans Tamil</option><option>Noto Sans Telugu</option><option>Noto Sans Kannada</option><option>Noto Sans Malayalam</option><option>Noto Sans Sinhala</option><option>Noto Sans Devanagari</option><option>Nirmala UI</option><option>Shruti</option><option>Raavi</option><option>Latha</option><option>Gautami</option><option>Tunga</option><option>Kartika</option><option>Iskoola Pota</option><option>Kalinga</option><option>Noto Sans</option></optgroup></select></div>
                </div>
                <label className="form-label mt-3">Alignment</label><div className="btn-group w-100 mb-3" role="group" aria-label="Text alignment">{["left","center","right"].map(value=><button type="button" className={"btn btn-sm "+(selectedBlock.align===value?"btn-primary":"btn-light border")} key={value} onClick={()=>updateBlock(selectedBlock.id,{align:value})}><i className={"bi bi-text-"+value}/></button>)}</div>
                <div className="form-check form-switch"><input id="invoice-block-bold" className="form-check-input" type="checkbox" checked={selectedBlock.bold} onChange={event=>updateBlock(selectedBlock.id,{bold:event.target.checked})}/><label className="form-check-label" htmlFor="invoice-block-bold">Bold text</label></div>
                {selectedBlock.type==="image"&&<div className="mt-3"><label className="form-label">Image fit</label><select className="form-select form-select-sm" value={selectedBlock.imageFit||"contain"} onChange={event=>updateBlock(selectedBlock.id,{imageFit:event.target.value})}><option value="contain">Show full image</option><option value="cover">Fill the element</option><option value="fill">Stretch to fit</option></select></div>}
                <div className="mt-3"><label className="form-label d-flex justify-content-between"><span>Transparency</span><span>{Math.round((selectedBlock.opacity??1)*100)}%</span></label><input className="form-range" type="range" min="0.1" max="1" step="0.05" value={selectedBlock.opacity??1} onChange={event=>updateBlock(selectedBlock.id,{opacity:Number(event.target.value)})}/></div>
                <div className="form-check form-switch mt-2"><input id="invoice-block-italic" className="form-check-input" type="checkbox" checked={selectedBlock.italic===true} onChange={event=>updateBlock(selectedBlock.id,{italic:event.target.checked})}/><label className="form-check-label" htmlFor="invoice-block-italic">Italic text</label></div>
                <div className="form-check form-switch mt-2"><input id="invoice-block-visible" className="form-check-input" type="checkbox" checked={selectedBlock.visible!==false} onChange={event=>updateBlock(selectedBlock.id,{visible:event.target.checked})}/><label className="form-check-label" htmlFor="invoice-block-visible">Show on invoice</label></div>
                </details>
              </section>
            )}
{activeTemplate.background?.url&&(
              <section className="invoice-builder-property-card">
                <div className="invoice-builder-import-guide-heading">
                  <div>
                    <span className="invoice-builder-import-guide-step">IMPORTED REFERENCE</span>
                    <h3>Your original design is safe</h3>
                    <p>The {activeTemplate.background.type==="pdf"?"PDF":"image"} stays locked in the background. Live invoice details are added above it and use your actual invoice data when printed.</p>
                  </div>
                  <span className="invoice-builder-import-guide-lock"><i className="bi bi-lock-fill me-1"/>Locked</span>
                </div>
                <div className="invoice-builder-import-file">
                  <i className={"bi "+(activeTemplate.background.type==="pdf"?"bi-file-earmark-pdf":"bi-image")}/>
                  <div><strong>{importedReferenceFileReady?importedFile.name:"Saved reference file"}</strong><small>{activeTemplate.background.type.toUpperCase()} reference · {importedReferenceFileReady?Math.max(1,Math.round(importedFile.size/1024))+" KB · ":""}Original kept safe</small></div>
                </div>
                {activeTemplate.background.type==="pdf"&&<div className="invoice-builder-reference-page-control">
                  <label htmlFor="invoice-reference-page">PDF page to work on</label>
                  <div>
                    <input
                      id="invoice-reference-page"
                      type="number"
                      min="1"
                      max={referencePageCountKnown?referencePageCount:9999}
                      step="1"
                      value={referencePageInput}
                      onChange={event=>setReferencePageInput(event.target.value)}
                      disabled={uploading||layoutScanLoading||ocrLoading}
                    />
                    <span>{referencePageCountKnown?"of "+referencePageCount:"PDF pages"}</span>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={applyReferencePageSelection}
                      disabled={uploading||layoutScanLoading||ocrLoading||!Number.isInteger(Number(referencePageInput))||Number(referencePageInput)<1||Number(referencePageInput)>9999||(referencePageCountKnown&&Number(referencePageInput)>referencePageCount)||(referencePageCountKnown&&Number(referencePageInput)===(Number(activeTemplate.background.pageNumber)||1))}
                    >Use page</button>
                  </div>
                  <small>The locked preview, table scan and text recognition all use this selected page.</small>
                  <small>This one selected page is reused as the background on each printed invoice page. The original multi-page PDF stays unchanged.</small>
                  {!importedFile&&<small className="invoice-builder-reference-page-note">The saved PDF is loaded automatically when you choose a page or run text recognition.</small>}
                </div>}
                <div className="invoice-builder-import-flow">
                  <div className="invoice-builder-import-flow-step">
                    <span>1</span><div><strong>Find the item table</strong><small>Look for table lines and suggest where invoice details should go. Nothing is moved until you choose the suggested layout.</small></div>
                  </div>
                  <div className="invoice-builder-import-flow-step">
                    <span>2</span><div><strong>Match the printed labels</strong><small>Recognise words on the selected page and match them to live invoice fields. Review each match before placing it.</small></div>
                  </div>
                  <div className="invoice-builder-import-flow-step">
                    <span>3</span><div><strong>Fine-tune on the page</strong><small>Place missing fields manually, then move and resize them to line up with the locked original.</small></div>
                  </div>
                </div>
                <div className="d-flex flex-wrap gap-2">
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={()=>{referenceScanRequestRef.current+=1;setPlacingField(false);setLayoutScan(null);setLayoutScanError("");setImportedFile(null);setImportedFileUrl("");setOcrScan(null);setOcrError("");setHighlightedOcrLineId("");updateActive({templateKey:"clean",background:{url:"",type:"none",locked:true,visible:true,pageNumber:1,pageCount:1},blocks:activeTemplate.blocks.map(block=>block.type==="field"?{...block,showLabel:true}:block)});}}>Remove</button>
                </div>
                <div className="invoice-builder-smart-scan mt-3">
                  <strong><span className="invoice-builder-import-step-tag">STEP 1</span><i className="bi bi-magic me-1"/>Find the layout</strong>
                  <p>Looks for table lines on the selected reference page and suggests positions for common invoice fields. This checks page structure only; it does not read printed words.</p>
                  {layoutScanLoading&&<div className="small text-primary mb-2"><span className="spinner-border spinner-border-sm me-1"/>Scanning imported design…</div>}
                  {layoutScan&&<div className="invoice-builder-scan-result mb-2">
                    <i className="bi bi-check-circle me-1"/>
                    {layoutScan.table
                      ?(layoutScan.pageCount>1?"Page "+(layoutScan.pageNumber||1)+" of "+layoutScan.pageCount+" · ":"")+"Likely item table found · "+layoutScan.table.rows+" horizontal rules"
                      :(layoutScan.pageCount>1?"Page "+(layoutScan.pageNumber||1)+" of "+layoutScan.pageCount+" scanned · ":"Page scanned · ")+"item table needs manual positioning"}
                  </div>}
                  {layoutScanError&&<div className="small text-warning mb-2">{layoutScanError}</div>}
                  <div className="invoice-builder-smart-scan-actions">
                    <button type="button" className="btn btn-sm btn-primary" onClick={()=>applySmartLayout()} disabled={!layoutScan||layoutScanLoading}>
                      <i className="bi bi-plus-circle me-1"/>Add missing fields
                    </button>
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={()=>applySmartLayout({repositionExisting:true})} disabled={!layoutScan||layoutScanLoading}>
                      <i className="bi bi-arrows-move me-1"/>Reposition existing fields
                    </button>
                  </div>
                  <small className="invoice-builder-import-step-footnote">Add missing fields keeps existing positions. Reposition moves matching unlocked fields to the detected layout; locked elements stay protected. Use Undo to restore the previous layout.</small>
                </div>
                <div className="invoice-builder-ocr-card mt-3">
                  <strong><span className="invoice-builder-import-step-tag">STEP 2</span><i className="bi bi-text-paragraph me-1"/>Match printed text</strong>
                  <p>Reads English text on the selected PDF page and suggests matching invoice fields. Check each suggestion before placing it; recognised text is not used as a saved invoice value.</p>
                  <button type="button" className="btn btn-sm btn-outline-primary w-100" onClick={runOcrScan} disabled={!activeTemplate.background?.url||ocrLoading}>
                    {ocrLoading?<><span className="spinner-border spinner-border-sm me-1"/>Reading text…</>:<><i className="bi bi-search me-1"/>Find text and suggest fields</>}
                  </button>
                  {!importedReferenceFileReady&&<div className="small text-secondary mt-2">The saved reference file is loaded automatically when you run text recognition.</div>}
                  {ocrLoading&&<div className="invoice-builder-ocr-progress mt-2">
                    <div className="d-flex justify-content-between gap-2"><span>{ocrProgress.stage||"Preparing"}</span><span>{Math.round((ocrProgress.progress||0)*100)}%</span></div>
                    <div className="progress mt-1" role="progressbar" aria-label="Text recognition progress" aria-valuenow={Math.round((ocrProgress.progress||0)*100)} aria-valuemin="0" aria-valuemax="100"><div className="progress-bar" style={{width:Math.round((ocrProgress.progress||0)*100)+"%"}}/></div>
                  </div>}
                  {ocrError&&<div className="small text-warning mt-2">{ocrError}</div>}
                  {ocrScan&&<div className="invoice-builder-ocr-results mt-3">
                    <div className="invoice-builder-ocr-results-heading">
                      <strong>{suggestedOcrCount} suggested fields · {ocrScan.lines.length} text lines</strong>
                      <small>{activeTemplate.background.type==="pdf"?"Page "+(ocrScan.page||1)+" of "+ocrScan.pageCount+" · English":"Image · English"}</small>
                    </div>
                    <div className="invoice-builder-ocr-batch">
                      <div>
                        <strong>{ocrBatchPlan.additions.length} new fields · {ocrBatchPlan.restorations.length} hidden to restore</strong>
                        <small>Tick the detected printed values you want to place together. Visible fields stay as they are; hidden fields can be restored. Estimated spaces still need individual review.</small>
                      </div>
                      <button type="button" className="btn btn-sm btn-primary" onClick={placeSelectedOcrFields} disabled={!ocrBatchPlan.placements.length}>
                        <i className="bi bi-check2-square me-1"/>Place checked fields
                      </button>
                    </div>
                    <div className="invoice-builder-ocr-view-switch" role="group" aria-label="Which detected text to show">
                      <button type="button" className={ocrView==="suggested"?"is-active":""} onClick={()=>setOcrView("suggested")}>Suggested fields</button>
                      <button type="button" className={ocrView==="all"?"is-active":""} onClick={()=>setOcrView("all")}>All detected text</button>
                    </div>
                    <p>Review each match. Preview its area on the page, then place the live field or choose a position yourself.</p>
                    {ocrScan.lines.length===0
                      ?<div className="small text-secondary">No readable text was found. Try a clearer scan or use guided placement.</div>
                      :visibleOcrLines.length===0
                        ?<div className="invoice-builder-ocr-empty">No field labels were confidently matched. Open <strong>All detected text</strong> to choose a field manually.</div>
                        :visibleOcrLines.map(line=>(
                        <div className="invoice-builder-ocr-row" key={line.id}>
                          <div className="invoice-builder-ocr-line">
                            <span>{line.text}</span>
                            <small>{line.confidence>0?Math.round(line.confidence)+"% confidence":"Text found"}</small>
                          </div>
                          <div className="invoice-builder-ocr-map">
                            <select className="form-select form-select-sm" aria-label={"Map detected text: "+line.text} value={line.selectedField||""} onChange={event=>updateOcrMapping(line.id,event.target.value)}>
                              <option value="">Choose field…</option>
                              {builderFieldGroups.map(group=>(
                                <optgroup label={group.title} key={group.title}>
                                  {group.items.filter(([key])=>key!=="logo").map(([key,label])=><option value={key} key={key}>{label}</option>)}
                                </optgroup>
                              ))}
                            </select>
                            {line.selectedField&&line.valueBox?.kind==="printed"&&<label className="invoice-builder-ocr-batch-select">
                              <input type="checkbox" checked={Boolean(line.applyToDesign)} onChange={event=>toggleOcrBatchSelection(line.id,event.target.checked)}/>
                              <span>Include</span>
                            </label>}
                            <div className="invoice-builder-ocr-map-actions">
                              <button type="button" className={"btn btn-sm "+(highlightedOcrLineId===line.id?"btn-outline-primary":"btn-light border")} onClick={()=>setHighlightedOcrLineId(highlightedOcrLineId===line.id?"":line.id)}><i className="bi bi-eye me-1"/>{highlightedOcrLineId===line.id?"Hide area":"Show area"}</button>
                              {line.valueBox&&<button type="button" className="btn btn-sm btn-primary" disabled={!line.selectedField} onClick={()=>placeOcrMappingAtDetectedArea(line)}>{line.valueBox.kind==="estimated"?"Place in suggested space":"Place over detected value"}</button>}
                              <button type="button" className="btn btn-sm btn-light border" disabled={!line.selectedField} onClick={()=>placeOcrMapping(line)}>{line.valueBox?"Choose position":"Place"}</button>
                            </div>
                            {line.valueBox&&<small className="invoice-builder-ocr-value-found">{line.valueBox.kind==="estimated"?"Space estimated from the label and nearby text":"Printed value area found"} · review after placing</small>}
                          </div>
                        </div>
                      ))}
                    {ocrAvailableLineCount>30&&<button type="button" className="invoice-builder-ocr-show-more" onClick={()=>setOcrShowAllLines(value=>!value)}>
                      {ocrShowAllLines?"Show first 30 detected lines":"Show all "+ocrAvailableLineCount+" detected lines"}
                    </button>}
                  </div>}
                  <div className="invoice-builder-import-step-footnote">Text recognition runs in your browser. Its English language file is downloaded on first use; your document is not sent to an external OCR service.</div>
                </div>
                <div className="invoice-builder-mapping-guide mt-3">
                  <strong>Guided field placement</strong>
                  <p>Choose an invoice field, then click its exact position on the reference. You can resize and style it afterwards.</p>
                  <label className="form-label" htmlFor="invoice-field-to-place">Field to add</label>
                  <select id="invoice-field-to-place" className="form-select form-select-sm" value={placementField} onChange={event=>{setPlacementField(event.target.value);setPlacingField(false);}}>
                    {builderFieldGroups.map(group=><optgroup label={group.title} key={group.title}>{group.items.map(([key,label])=><option value={key} key={key}>{label}</option>)}</optgroup>)}
                    <optgroup label="Invoice structure"><option value="items">Invoice items table</option><option value="totals">Invoice totals</option></optgroup>
                  </select>
                  <div className="d-flex gap-2 mt-2">
                    <button type="button" className="btn btn-sm btn-primary flex-grow-1" onClick={()=>{setPlacingField(true);setMessage("Click the location on the invoice page where "+(builderFieldLabels[placementField]||"the selected element")+" should appear.");}} disabled={!placementField}>Place on page</button>
                    {placingField&&<button type="button" className="btn btn-sm btn-light border" onClick={()=>setPlacingField(false)}>Cancel</button>}
                  </div>
                  {placingField&&<div className="small text-primary mt-2">Placement mode is on. Click the matching area on the invoice page.</div>}
                </div>
                <div className="small text-secondary mt-2">{activeTemplate.background.type==="pdf"?"PDF page shown as a locked reference. Map fields onto the visible page; the original file will not move.":"Image shown as a locked reference. Map fields onto the visible page; the original file will not move."}</div>
              </section>
            )}
            <section className="invoice-builder-property-card">
              <div className="d-flex justify-content-between align-items-center gap-2 mb-2"><h3 className="mb-0">Selected design</h3><button type="button" className="btn btn-sm btn-light border" onClick={openTemplateLibrary}>Browse templates</button></div>
              <p>{activeTemplate.name} · {activeTemplate.blocks.length} elements. Your other saved designs remain unchanged while you edit this one.</p>
              <div className="invoice-builder-element-capacity">
                <label htmlFor="invoice-element-capacity">Maximum elements on this design</label>
                <select id="invoice-element-capacity" className="form-select form-select-sm" value={Math.max(80,Number(activeTemplate.elementLimit)||80)} onChange={event=>updateActive({elementLimit:Number(event.target.value)})}>
                  {[80,100,120,160,200,250,300].filter(limit=>limit>=activeTemplate.blocks.length||limit===(Number(activeTemplate.elementLimit)||80)).map(limit=><option value={limit} key={limit}>{limit} elements</option>)}
                </select>
                <small>Increase this when the design reaches its current capacity. Existing elements are kept.</small>
              </div>
              <div className="invoice-builder-design-actions"><button type="button" className="btn btn-sm btn-light border" onClick={duplicateTemplate} disabled={localDesign.templates.length>=12}><i className="bi bi-copy me-1"/>Duplicate</button><button type="button" className="btn btn-sm btn-light border" onClick={()=>setConfirmDeleteTemplate(value=>!value)}><i className="bi bi-trash me-1"/>Delete</button><button type="button" className="btn btn-sm btn-primary" onClick={createBlankDesign} disabled={localDesign.templates.length>=12}><i className="bi bi-plus-lg me-1"/>New design</button></div>
              {confirmDeleteTemplate&&<div className="invoice-builder-delete-confirm"><span>Delete “{activeTemplate.name}”?</span><button type="button" className="btn btn-sm btn-danger" onClick={deleteActiveTemplate}>Delete design</button><button type="button" className="btn btn-sm btn-light border" onClick={()=>setConfirmDeleteTemplate(false)}>Keep it</button></div>}
            </section>
            <section className="invoice-builder-property-card invoice-builder-layers">
              <div className="d-flex justify-content-between align-items-center gap-2 mb-1"><h3 className="mb-0">Elements on this page</h3><small>{activeTemplate.blocks.length}/{activeTemplate.elementLimit||80}</small></div>
              <small className="invoice-builder-layer-hint">Search, lock or hide elements. Drag to reorder on desktop, or use the arrows on a phone.</small>
              <label className="invoice-builder-layer-search">
                <i className="bi bi-search" aria-hidden="true"/>
                <input type="search" value={layerSearch} onChange={event=>setLayerSearch(event.target.value)} placeholder="Find an element…" aria-label="Search invoice elements"/>
                {layerSearch&&<button type="button" aria-label="Clear element search" onClick={()=>setLayerSearch("")}><i className="bi bi-x-lg"/></button>}
              </label>
              {activeTemplate.blocks.length===0?<p>Start by adding a field, text, image, divider or accent shape.</p>:filteredLayerRows.length===0
                ?<div className="invoice-builder-layer-empty">No elements match “{layerSearch}”. Try another word.</div>
                :<div className="invoice-builder-layer-list" aria-live="polite">
                  {filteredLayerRows.map(row=>row.type==="group"?(
                    <div
                      className={"invoice-builder-layer-group"+(row.blocks.some(block=>selectedBlockIds.includes(block.id))?" is-selected":"")+(activeTemplate.blocks.some(block=>block.groupId===row.id&&isInvoiceLayerLocked(block))?" has-locked-elements":"")+(layerDropTargetId==="group:"+row.id?" is-drop-target":"")}
                      key={"group-"+row.id}
                      onDragOver={event=>handleLayerDragOver(event,"group:"+row.id)}
                      onDrop={event=>handleLayerDrop(event,activeTemplate.blocks.filter(block=>block.groupId===row.id).map(block=>block.id))}
                    >
                      <div className="invoice-builder-layer-group-heading">
                        <span className="invoice-builder-layer-grip" draggable onDragStart={event=>startLayerDrag(event,row.blocks.map(block=>block.id))} onDragEnd={clearLayerDrag} title="Drag to move this group" aria-hidden="true"><i className="bi bi-grip-vertical"/></span>
                        <button type="button" className="invoice-builder-layer-group-select" onClick={()=>selectLayerGroup(row.id)} aria-pressed={row.blocks.some(block=>selectedBlockIds.includes(block.id))}>
                          <i className="bi bi-folder-fill"/>
                          <span><strong>{row.name}</strong><small>{activeTemplate.blocks.filter(block=>block.groupId===row.id).length} element(s) · {activeTemplate.blocks.filter(block=>block.groupId===row.id&&isInvoiceLayerLocked(block)).length} locked</small></span>
                        </button>
                        <span className="invoice-builder-layer-mobile-order" role="group" aria-label="Change group layer order">
                          <button type="button" aria-label="Bring group forward" title="Bring forward" onClick={()=>moveLayerIds(row.blocks.map(block=>block.id),1)}><i className="bi bi-chevron-up"/></button>
                          <button type="button" aria-label="Send group backward" title="Send backward" onClick={()=>moveLayerIds(row.blocks.map(block=>block.id),-1)}><i className="bi bi-chevron-down"/></button>
                        </span>
                        <button type="button" className="invoice-builder-layer-collapse" onClick={()=>toggleCollapsedLayerGroup(row.id)} aria-label={collapsedLayerGroups.includes(row.id)?"Expand group":"Collapse group"} aria-expanded={!collapsedLayerGroups.includes(row.id)}>
                          <i className={"bi "+(collapsedLayerGroups.includes(row.id)?"bi-chevron-right":"bi-chevron-down")}/>
                        </button>
                        <button type="button" className="invoice-builder-layer-lock" aria-label={(activeTemplate.blocks.filter(block=>block.groupId===row.id).length>0&&activeTemplate.blocks.filter(block=>block.groupId===row.id).every(isInvoiceLayerLocked)?"Unlock ":"Lock ")+row.name} aria-pressed={activeTemplate.blocks.filter(block=>block.groupId===row.id).length>0&&activeTemplate.blocks.filter(block=>block.groupId===row.id).every(isInvoiceLayerLocked)} title={activeTemplate.blocks.filter(block=>block.groupId===row.id).length>0&&activeTemplate.blocks.filter(block=>block.groupId===row.id).every(isInvoiceLayerLocked)?"Unlock entire group":"Lock entire group"} onClick={()=>toggleLayerGroupLock(row.id)}>
                          <i className={"bi "+(activeTemplate.blocks.filter(block=>block.groupId===row.id).length>0&&activeTemplate.blocks.filter(block=>block.groupId===row.id).every(isInvoiceLayerLocked)?"bi-lock-fill":"bi-unlock")}/>
                        </button>
                        <button type="button" className="invoice-builder-layer-visibility" aria-label={(activeTemplate.blocks.filter(block=>block.groupId===row.id).every(block=>block.visible===false)?"Show ":"Hide ")+row.name} aria-pressed={activeTemplate.blocks.some(block=>block.groupId===row.id&&block.visible!==false)} title={activeTemplate.blocks.filter(block=>block.groupId===row.id).every(block=>block.visible===false)?"Show group":"Hide group"} onClick={()=>toggleLayerGroupVisibility(row.id)}>
                          <i className={"bi "+(activeTemplate.blocks.filter(block=>block.groupId===row.id).every(block=>block.visible===false)?"bi-eye-slash":"bi-eye")}/>
                        </button>
                      </div>
                      {!collapsedLayerGroups.includes(row.id)&&<div className="invoice-builder-layer-group-items">{row.blocks.map(block=>renderLayerBlock(block,false))}</div>}
                    </div>
                  ):renderLayerBlock(row.block,true))}
                </div>}
              {layerSearch&&filteredLayerRows.length>0&&<small className="invoice-builder-layer-result-count">Showing {filteredLayerRows.reduce((count,row)=>count+(row.type==="group"?row.blocks.length:1),0)} matching element(s)</small>}
            </section>
          </aside>
        </div>
        <footer className="invoice-builder-footer">
          <div><strong>{activeTemplate.blocks.length} / {activeTemplate.elementLimit||80} elements used</strong><span> · Your existing invoice data and calculations stay unchanged.</span></div>
        </footer>
      </div>
      {showTemplateLibrary&&<div ref={templateDialogRef} className="invoice-builder-template-modal" role="dialog" aria-modal="true" aria-label="Professional invoice templates" tabIndex={-1}>
        <div className="invoice-builder-template-dialog">
          <header className="invoice-builder-template-header">
            <div>
              <span className="invoice-builder-template-eyebrow">INVOICE DESIGN LIBRARY</span>
              <strong>Choose a professional invoice</strong>
              <small>Choose a complete layout for your business. Business, customer, invoice, item, totals and payment sections are already arranged; you can edit them afterwards.</small>
            </div>
            <button type="button" className="btn btn-light border" onClick={()=>setShowTemplateLibrary(false)} aria-label="Close templates"><i className="bi bi-x-lg"/></button>
          </header>
          <div className="invoice-builder-template-intro">
            <div><strong>{INVOICE_DESIGN_PRESETS.length} ready-to-use designs</strong><span>Industry-specific layouts with sample business, customer, item and payment details.</span></div>
            <button type="button" className="btn btn-outline-primary" onClick={createBlankDesign}><i className="bi bi-plus-lg me-1"/>Start with a blank page</button>
          </div>
          <div className="invoice-builder-template-filters">
            <label className="invoice-builder-template-search">
              <i className="bi bi-search" aria-hidden="true"/>
              <input type="search" data-invoice-template-search="true" value={templateSearch} onChange={event=>setTemplateSearch(event.target.value)} placeholder="Search by business type or design" aria-label="Search invoice templates"/>
              {templateSearch&&<button type="button" onClick={()=>setTemplateSearch("")} aria-label="Clear search"><i className="bi bi-x-lg"/></button>}
            </label>
            <div className="invoice-builder-template-categories" role="group" aria-label="Filter templates by industry">
              {["All industries",...Array.from(new Set(INVOICE_DESIGN_PRESETS.map(preset=>preset.category)))].map(category=>(
                <button type="button" key={category} className={templateCategory===category?"is-active":""} aria-pressed={templateCategory===category} onClick={()=>setTemplateCategory(category)}>{category}</button>
              ))}
            </div>
          </div>
          <div className="invoice-builder-template-browser">
            <div className="invoice-builder-template-results">
              <div className="invoice-builder-template-results-heading">
                <strong>{visibleTemplatePresets.length} {visibleTemplatePresets.length===1?"design":"designs"} found</strong>
                <small>Choose any card to inspect its complete layout and included details</small>
              </div>
              {visibleTemplatePresets.length?(
                <div className="invoice-builder-template-grid">
                  {visibleTemplatePresets.map(preset=>(
                    <article
                      key={preset.key}
                      className={"invoice-builder-template-card "+(selectedTemplatePreset?.key===preset.key?"is-selected":"")}
                      role="button"
                      tabIndex={0}
                      aria-pressed={selectedTemplatePreset?.key===preset.key}
                      aria-label={"Select "+preset.name+" invoice design"}
                      onClick={()=>setSelectedTemplateKey(preset.key)}
                      onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();setSelectedTemplateKey(preset.key);}}}
                    >
                      <div className="invoice-builder-template-card-top">
                        <span>{preset.pageSize||"A4"}</span>
                        <span>{preset.orientation==="landscape"?"Landscape":"Portrait"}</span>
                        {selectedTemplatePreset?.key===preset.key&&<span className="invoice-builder-template-selected-label"><i className="bi bi-check-circle-fill me-1"/>Selected</span>}
                      </div>
                      <div className="invoice-builder-template-card-preview">{renderTemplateThumbnail(preset,documentType)}</div>
                      <div className="invoice-builder-template-card-copy">
                        <strong>{preset.name}</strong>
                        <small>{preset.category}</small>
                        <span className="invoice-builder-template-card-description">{preset.description}</span>
                      </div>
                    </article>
                  ))}
                </div>
              ):(
                <div className="invoice-builder-template-empty">
                  <i className="bi bi-search"/>
                  <strong>No matching designs</strong>
                  <span>Try another search or choose a different industry.</span>
                  <button type="button" className="btn btn-sm btn-light border" onClick={()=>{setTemplateSearch("");setTemplateCategory("All industries");}}>Clear filters</button>
                </div>
              )}
            </div>
            {selectedTemplatePreset&&(
              <aside className="invoice-builder-template-detail">
                <div className="invoice-builder-template-detail-heading">
                  <span className="invoice-builder-template-eyebrow">SELECTED DESIGN</span>
                  <strong>{selectedTemplatePreset.name}</strong>
                  <small>{selectedTemplatePreset.category}</small>
                </div>
                <div className="invoice-builder-template-detail-preview">{renderTemplateThumbnail(selectedTemplatePreset,documentType)}</div>
                <p className="invoice-builder-template-best-for"><strong>Best for</strong>{selectedTemplatePreset.description}</p>
                <div className="invoice-builder-template-specs">
                  <span><i className="bi bi-file-earmark" aria-hidden="true"/>{selectedTemplatePreset.pageSize||"A4"} paper</span>
                  <span><i className="bi bi-arrows-angle-expand" aria-hidden="true"/>{selectedTemplatePreset.orientation==="landscape"?"Landscape":"Portrait"}</span>
                  <span><i className="bi bi-list-columns" aria-hidden="true"/>{selectedTemplatePreset.columns.filter(column=>column.visible!==false).length} item columns</span>
                </div>
                <button type="button" className="btn btn-primary invoice-builder-template-use" onClick={()=>chooseTemplate(selectedTemplatePreset.key)}>
                  Use this design <i className="bi bi-arrow-right ms-1"/>
                </button>
              </aside>
            )}
          </div>
          <footer className="invoice-builder-template-footer">
            <small>These gallery values are examples only. Your own customer, invoice and payment details appear in the actual print preview. Nothing changes until you select “Use this design”.</small>
            <button type="button" className="btn btn-light border" onClick={()=>setShowTemplateLibrary(false)}>Close</button>
          </footer>
        </div>
      </div>}
      {printPreviewOpen&&printPreviewHtml&&(
        <div ref={printPreviewDialogRef} className="invoice-builder-print-preview" role="dialog" aria-modal={!coordinatedPrintPreviewOpen} aria-hidden={coordinatedPrintPreviewOpen} inert={coordinatedPrintPreviewOpen} aria-label={printPreviewIsSample?"Sample invoice print preview":"Actual invoice print preview"} tabIndex={-1}>
          <div className="invoice-builder-print-preview-dialog">
            <header className="invoice-builder-print-preview-header">
              <div>
                <strong>{printPreviewIsSample?"Sample print preview":"Actual print preview"}</strong>
                <small>{printPreviewIsSample?"Example customer, item and payment details are used. This sample is not saved and does not create an invoice.":"This uses your current design edits and the selected saved invoice. Nothing is saved or changed."}</small>
              </div>
              <button type="button" className="btn btn-light border" data-invoice-preview-initial-focus="true" onClick={closeActualPrintPreview} aria-label="Close print preview"><i className="bi bi-x-lg"/></button>
            </header>
            <nav className="invoice-builder-print-preview-mobile-nav" aria-label="Print preview views">
              <button
                type="button"
                className={mobilePrintPreviewPanel==="invoice"?"is-active":""}
                onClick={()=>setMobilePrintPreviewPanel("invoice")}
                aria-pressed={mobilePrintPreviewPanel==="invoice"}
                aria-controls="invoice-print-preview-content"
              ><i className="bi bi-file-earmark-text me-1" aria-hidden="true"/>Invoice</button>
              <button
                type="button"
                className={mobilePrintPreviewPanel==="check"?"is-active":""}
                onClick={()=>setMobilePrintPreviewPanel("check")}
                aria-pressed={mobilePrintPreviewPanel==="check"}
                aria-controls="invoice-print-preview-content"
              ><i className="bi bi-clipboard2-check me-1" aria-hidden="true"/>Print check <span>{printPreviewError?"Needs attention":printPreviewReady?(printPreviewAudit?.warnings?.length?printPreviewAudit.warnings.length+" findings":"Ready"):"Checking…"}</span></button>
            </nav>
            {printPreviewError&&<div className="invoice-builder-print-preview-error" role="alert">
              <span>{printPreviewError}</span>
              <div className="invoice-builder-print-preview-error-actions">
                <button type="button" className="btn btn-sm btn-light border" onClick={recheckActualPrintPreview}>Wait and recheck</button>
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>{closeActualPrintPreview();importRef.current?.click();}}>Choose another reference</button>
                <button type="button" className="btn btn-sm btn-light border" onClick={()=>setPrintPreviewError("")}>Dismiss</button>
              </div>
            </div>}
            <div id="invoice-print-preview-content" className={"invoice-builder-print-preview-content is-mobile-"+mobilePrintPreviewPanel}>
              {mobilePrintPreviewPanel==="check"&&!printPreviewReady&&!printPreviewAudit&&!printPreviewError&&<div className="invoice-builder-print-preview-check-loading" role="status">
                <span className="spinner-border spinner-border-sm" aria-hidden="true"/>
                <span>Measuring the invoice pages and checking text, images and page breaks…</span>
              </div>}
              <iframe
                ref={printPreviewFrameRef}
                title="Rendered invoice print preview"
                srcDoc={printPreviewHtml}
                sandbox="allow-same-origin allow-modals"
                onLoad={handleActualPreviewLoad}
              />
              {printPreviewAudit&&(
                <aside className={"invoice-builder-rendered-audit "+(printPreviewAudit.hasErrors?"has-errors":printPreviewAudit.warnings.length?"has-warnings":"is-clear")} aria-labelledby="invoice-builder-rendered-audit-title" aria-live="polite">
                  <header className="invoice-builder-rendered-audit-header">
                    <div className="invoice-builder-rendered-audit-title">
                      <span className={"invoice-builder-rendered-audit-status "+(printPreviewAudit.hasErrors?"is-blocked":printPreviewAudit.warnings.length?"is-review":"is-clear")}>
                        <i className={"bi "+(printPreviewAudit.hasErrors?"bi-exclamation-octagon-fill":printPreviewAudit.warnings.length?"bi-exclamation-circle":"bi-check-circle-fill")}/>
                        {printPreviewAudit.hasErrors?"Printing paused":printPreviewAudit.warnings.length?"Review recommended":"Print looks good"}
                      </span>
                      <h3 id="invoice-builder-rendered-audit-title">Actual print check</h3>
                      <p>{printPreviewAudit.pageCount} page{printPreviewAudit.pageCount===1?"":"s"} measured in this browser{Number.isFinite(printPreviewAudit.expectedInvoiceItemCount)?" · "+printPreviewAudit.renderedInvoiceItemCount+" of "+printPreviewAudit.expectedInvoiceItemCount+" invoice items found":""}</p>
                    </div>
                  </header>
                  <div className="invoice-builder-rendered-audit-counts">
                    <div className={printPreviewAudit.hasErrors?"has-count-issues":""}>
                      <strong>{printPreviewAudit.warnings.filter(issue=>issue.severity==="error").length}</strong><span>Critical</span>
                    </div>
                    <div>
                      <strong>{printPreviewAudit.warnings.filter(issue=>issue.severity!=="error").length}</strong><span>Warnings</span>
                    </div>
                    <div>
                      <strong>{printPreviewAudit.pageCount}</strong><span>Pages checked</span>
                    </div>
                  </div>

                  {measuredPageRebalancePlan.moves.length>0&&!printPreviewAudit.hasErrors&&(
                    <section className="invoice-builder-coordinated-optimizer" aria-label="Measured invoice page balancing">
                      <div className="invoice-builder-coordinated-optimizer-heading">
                        <div>
                          <strong>Balance item pages</strong>
                          <small>{measuredPageRebalancePlan.moves.length} complete item row(s) can move to use page space more evenly</small>
                        </div>
                        <button type="button" className="btn btn-primary" onClick={applyMeasuredPageRebalance} disabled={pageRebalanceBusy||!printPreviewReady}>
                          {pageRebalanceBusy?"Balancing…":"Balance pages"}
                        </button>
                      </div>
                      <p>This uses the row heights measured in the open preview, keeps item order and closing space intact, and changes only this preview. The pages are checked again before printing is enabled.</p>
                    </section>
                  )}
                  {pageRebalanceMessage&&<p className="invoice-builder-coordinated-review-note" role="status">{pageRebalanceMessage}</p>}
                  {renderedLayoutOptimizationSuggestions.length>0&&(
                    <section className="invoice-builder-coordinated-optimizer" aria-label="Suggested layout improvements">
                      <div className="invoice-builder-coordinated-optimizer-heading">
                        <div><strong>Suggested layout improvements</strong><small>{renderedLayoutOptimizationSuggestions.length} safe change(s) available</small></div>
                        <button type="button" className="btn btn-primary" onClick={openRenderedLayoutPlanPreview}>Preview fixes</button>
                      </div>
                      <p>Review the changes before applying. Invoice quantities, rates, discounts, taxes, totals and payments stay unchanged.</p>
                      {renderedLayoutPlanPreview&&(
                        <div className="invoice-builder-coordinated-review">
                          <div className="invoice-builder-layout-plan-review-heading">
                            <div><strong>Before and after</strong><small>{printPreviewAudit.pageCount} page(s) measured · {renderedLayoutPlanPreview.appliedCount} safe change(s) ready</small></div>
                            <button type="button" className="btn btn-sm btn-light border" onClick={()=>setRenderedLayoutPlanPreview(null)}>Close</button>
                          </div>
                          <div className="invoice-builder-layout-map-comparison" aria-label="Current and proposed invoice layout maps">
                            {[
                              {key:"current",title:"Current layout",blocks:activeTemplate.blocks},
                              {key:"proposed",title:"Proposed layout",blocks:renderedLayoutPlanPreview.blocks}
                            ].map(view=>{
                              const visibleBlocks=(Array.isArray(view.blocks)?view.blocks:[]).filter(block=>
                                block&&block.visible!==false&&
                                [block.x,block.y,block.w,block.h].every(value=>Number.isFinite(Number(value)))&&
                                Number(block.w)>0&&Number(block.h)>0
                              );
                              const outsideCount=visibleBlocks.filter(block=>!isInvoiceBlockWithinPrintableArea(block)).length;
                              const overlapBlockIds=new Set(analyzeInvoiceLayout(view.blocks,previewColumns)
                                .filter(issue=>issue.title==="Possible element overlap")
                                .flatMap(issue=>[issue.blockId,issue.overlappingBlockId].filter(Boolean)));
                              const overlapCount=visibleBlocks.filter(block=>overlapBlockIds.has(block.id)).length;
                              return (
                                <div className={"invoice-builder-layout-map-panel"+(view.key==="proposed"?" is-proposed":"")} key={view.key}>
                                  <div className="invoice-builder-layout-map-heading">
                                    <strong>{view.title}</strong>
                                    <small>{visibleBlocks.length} visible elements · {activeTemplate.pageSize||"A4"} {activeTemplate.orientation||"portrait"}{outsideCount?" · "+outsideCount+" outside":""}{overlapCount?" · "+overlapCount+" overlapping":""}</small>
                                  </div>
                                  <div
                                    className={"invoice-builder-layout-map-page"+(activeTemplate.orientation==="landscape"?" is-landscape":"")}
                                    role="img"
                                    aria-label={view.title+" with "+visibleBlocks.length+" visible invoice elements"+(outsideCount?", "+outsideCount+" outside the printable area":"")+(overlapCount?", "+overlapCount+" overlapping elements":"")}
                                  >
                                    <div className="invoice-builder-layout-map-content" style={pageContentInset}>
                                    {visibleBlocks.map((block,index)=>{
                                      const changed=renderedLayoutPlanPreview.changes.some(change=>change.blockId===block.id);
                                      const outside=!isInvoiceBlockWithinPrintableArea(block);
                                      const overlapping=overlapBlockIds.has(block.id);
                                      const label=block.label||builderFieldLabels[block.fieldKey]||({items_table:"Item table",totals:"Invoice totals",logo:"Business logo",shape:"Shape",divider:"Divider"}[block.type])||"Invoice element";
                                      return (
                                        <div
                                          key={block.id||view.key+"-"+index}
                                          className={"invoice-builder-layout-map-element"+(changed?" is-changed":"")+(outside?" is-outside":"")+(overlapping?" is-overlapping":"")+(block.type==="items_table"?" is-table":"")+(block.type==="totals"?" is-totals":"")}
                                          style={{left:Number(block.x)+"%",top:Number(block.y)+"%",width:Number(block.w)+"%",height:Number(block.h)+"%"}}
                                          title={label}
                                          aria-hidden="true"
                                        >
                                          {changed&&Number(block.w)>=18&&Number(block.h)>=5.5&&<span>{label}</span>}
                                        </div>
                                      );
                                    })}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <div className="invoice-builder-layout-map-key" aria-label="Layout map key">
                            <span><i className="is-unchanged"/>Unchanged element</span>
                            <span><i className="is-changed"/>Element being adjusted</span>
                            <span><i className="is-printable"/>Printable area</span>
                            <span><i className="is-outside"/>Outside printable area</span>
                            <span><i className="is-overlapping"/>Overlapping elements</span>
                          </div>
                          <small className="invoice-builder-layout-map-caption">The shaded edge represents your print margins. Orange elements extend beyond the printable area; red elements overlap other content. Use the rendered invoice above to check final text, colours and page breaks.</small>
                          <ul>{renderedLayoutPlanPreview.changes.map(change=><li key={change.id}><div><b>{change.title}</b><small>{change.summary}</small></div></li>)}</ul>
                          <small className="invoice-builder-coordinated-review-note">These changes are not a promise of fewer pages. Reopen Actual print after applying to measure the result and recalculate page breaks.</small>
                          {coordinatedPrintPreviewError&&<p className="invoice-builder-coordinated-preview-error" role="alert">{coordinatedPrintPreviewError}</p>}
                          <div className="invoice-builder-layout-plan-actions">
                            <button type="button" className="btn btn-outline-primary" onClick={openCoordinatedPrintPreview} disabled={coordinatedPrintPreviewLoading}>
                              <i className="bi bi-file-earmark-check me-1"/>
                              {coordinatedPrintPreviewLoading?"Preparing preview…":coordinatedPrintPreviewHtml?"View proposed invoice":"Preview proposed invoice"}
                            </button>
                            <button type="button" className="btn btn-light border" onClick={()=>setRenderedLayoutPlanPreview(null)}>Keep current design</button>
                            <button type="button" className="btn btn-primary" onClick={applyRenderedLayoutPlanPreview} disabled={!renderedLayoutPlanPreview.appliedCount}>Apply {renderedLayoutPlanPreview.appliedCount} safe {renderedLayoutPlanPreview.appliedCount===1?"fix":"fixes"}</button>
                          </div>
                          <small className="invoice-builder-coordinated-review-undo">The proposed invoice is temporary and never changes the saved design. Review its measured pages, then return here to apply or discard the fixes.</small>
                          <small className="invoice-builder-coordinated-review-undo">Use Undo in the designer to restore the previous design.</small>
                        </div>
                      )}
                    </section>
                  )}
                  {printPreviewAudit.pageLayouts?.length>0&&(
                    <section className="invoice-builder-page-inspector" aria-label="Page-by-page print summary">
                      <div className="invoice-builder-audit-section-heading"><strong>Page-by-page summary</strong><span>{printPreviewAudit.pageLayouts.length} pages</span></div>
                      <div className="invoice-builder-page-inspector-list">
                        {printPageNavigation.map(page=>(
                          <div className={"invoice-builder-page-inspector-item"+(selectedPrintIssuePage===page.pageNumber?" is-selected":"")} key={page.pageNumber}>
                            <div className="invoice-builder-page-inspector-item-heading">
                              <div>
                                <b>Page {page.pageNumber}</b>
                                <span>{page.closingOnly?"Closing details only":page.expandedTableForItem?"Dedicated page · tall item":page.itemRangeLabel||page.itemCount+" item row"+(page.itemCount===1?"":"s")}</span>
                              </div>
                              <span className={"invoice-builder-page-inspector-state "+(page.errorCount?"has-errors":page.warningCount?"has-warnings":"is-clear")}>{page.errorCount?page.errorCount+" critical":page.warningCount?page.warningCount+" warning(s)":"Clear"}</span>
                            </div>
                            {page.renderedItemHeightMm!==null&&page.itemCapacityMm>0&&(
                              <div className="invoice-builder-page-utilization">
                                <div><span>Page space used</span><b>{page.itemSpaceUsedPercent}%</b></div>
                                <div className="invoice-builder-page-utilization-track" role="progressbar" aria-label={"Page "+page.pageNumber+" item-table space used"} aria-valuemin="0" aria-valuemax="100" aria-valuenow={clamp(page.itemSpaceUsedPercent,0,100)}>
                                  <span style={{width:clamp(page.itemSpaceUsedPercent,0,100)+"%"}}/>
                                </div>
                                <small>{page.renderedItemHeightMm.toFixed(1)} of {page.itemCapacityMm.toFixed(1)} mm used</small>
                              </div>
                            )}
                            {page.reservedClosingSpaceMm>0.5&&<small className="invoice-builder-page-reservation">Keeps {page.reservedClosingSpaceMm.toFixed(1)} mm clear for closing details</small>}
                            {page.pageNumberLabelChecked&&(
                              <small className={"invoice-builder-page-inspector-check "+(page.pageNumberLabelCorrect?"is-clear":"is-warning")}>
                                <i className={"bi "+(page.pageNumberLabelCorrect?"bi-check-circle-fill":"bi-exclamation-circle-fill")}/>
                                Page counter: {page.pageNumberLabelCorrect?"verified":"check label"}
                              </small>
                            )}
                            {page.pageNumberBadgePositionChecked&&(
                              <small className={"invoice-builder-page-inspector-check "+(page.pageNumberBadgePositionSafe?"is-clear":"is-warning")}>
                                <i className={"bi "+(page.pageNumberBadgePositionSafe?"bi-check-circle-fill":"bi-exclamation-circle-fill")}/>
                                Page number placement: {page.pageNumberBadgePositionSafe?"safe":"check position"}
                              </small>
                            )}
                            {page.continuationCaptionChecked&&(
                              <small className={"invoice-builder-page-inspector-check "+(page.continuationCaptionCorrect?"is-clear":"is-warning")}>
                                <i className={"bi "+(page.continuationCaptionCorrect?"bi-check-circle-fill":"bi-exclamation-circle-fill")}/>
                                Continued heading: {page.continuationCaptionCorrect?"visible":"check heading"}
                              </small>
                            )}
                            <button
                              type="button"
                              className={"btn "+(selectedPrintIssuePage===page.pageNumber?"btn-primary":"btn-outline-primary")}
                              onClick={()=>{setSelectedPrintIssuePage(page.pageNumber);showInvoicePreviewPage(page.pageNumber);}}
                              aria-pressed={selectedPrintIssuePage===page.pageNumber}
                              aria-label={"Review invoice page "+page.pageNumber}
                            >{selectedPrintIssuePage===page.pageNumber?"Reviewing this page":"Review this page"} <i className="bi bi-arrow-up-right ms-1"/></button>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                  {printPreviewAudit.warnings.length>0?(
                    <section className="invoice-builder-rendered-findings" aria-label="Print issues and corrections">
                      <div className="invoice-builder-audit-section-heading">
                        <div>
                          <strong>{selectedPrintIssuePage? "Page "+selectedPrintIssuePage+" review":"Issues to review"}</strong>
                          <small>{visiblePrintWarnings.length} of {printPreviewAudit.warnings.length} finding(s){selectedPrintIssuePage?" · Page-specific and invoice-wide findings":" in the measured preview"}</small>
                        </div>
                        {selectedPrintIssuePage&&<button type="button" className="btn btn-light border" onClick={()=>{setSelectedPrintIssuePage(null);setShowAllPrintWarnings(false);}}>Show all pages</button>}
                        {visiblePrintWarnings.length>8&&<button type="button" className="btn btn-light border" onClick={()=>setShowAllPrintWarnings(value=>!value)}>{showAllPrintWarnings?"Show fewer":"Show all "+visiblePrintWarnings.length}</button>}
                      </div>
                      {visiblePrintWarnings.length>0?(
                      <ul>{(showAllPrintWarnings?visiblePrintWarnings:visiblePrintWarnings.slice(0,8)).map((issue,index)=>{
                        const issueBlock=activeTemplate.blocks.find(block=>block.id===issue.blockId);
                        const shrinkableWarnings=["Text or totals may be clipped","Item table may be too wide","Item-table heading text may be clipped","An item cell is clipped","An item row is taller than planned","An item row overlaps invoice closing details","An item row exceeds the table area","An item row extends beyond the page","Blank table content may be clipped","Blank-table cell text may be clipped","Invoice items exceed their allocated page space"];
                        const canOptimizeItemColumn=Boolean(issueBlock&&issueBlock.type==="items_table"&&
                          ["An invoice item row is taller than planned","An item cell is clipped","Item-table heading text may be clipped"].includes(issue.title)&&
                          issue.columnKey&&issue.actualLines>issue.estimatedLines&&
                          buildInvoiceColumnOptimizationPreview(issueBlock,issue,previewColumns));
                        const canOptimizeBlankTableColumn=Boolean(issueBlock&&issueBlock.type==="blank_table"&&
                          issue.title==="Blank-table cell text may be clipped"&&
                          Number.isInteger(Number(issue.columnIndex))&&issue.actualLines>issue.estimatedLines&&
                          buildInvoiceBlankTableColumnOptimizationPreview(issueBlock,issue));
                        const canOptimizeColumn=canOptimizeItemColumn||canOptimizeBlankTableColumn;
                        const canReduceText=issueBlock&&issueBlock.visible!==false&&(
                          ["field","text","totals"].includes(issueBlock.type)||
                          (issueBlock.type==="blank_table"&&
                            ["Blank-table cell text may be clipped","Blank table content may be clipped"].includes(issue.title)&&
                            !canOptimizeColumn)||
                          (issueBlock.type==="items_table"&&
                            ["Item-table heading text may be clipped","An item cell is clipped"].includes(issue.title)&&
                            !canOptimizeColumn)
                        )&&shrinkableWarnings.includes(issue.title)&&Number(issueBlock.fontSize||10)>6;
                        const canReplaceImage=issueBlock?.type==="image"&&
                          /^(missing-image-source|broken-image|low-resolution-image)-/.test(String(issue.id||""));
                        const canRecheckAssets=issue.id==="invoice-fonts-still-loading"||
                          (String(issue.id||"").includes("assets")&&
                            /(required|unverified|failed|still-loading)/.test(String(issue.id||"")))||
                          issue.id==="invoice-preview-images-still-loading";
                        const printGeometryFixPlan=issue.id?.startsWith("print-preview-dimension-mismatch-")
                          ?buildSafeInvoicePrintGeometryFixPlan({
                            pages:printPreviewAudit.measurementPages,
                            printSheetGeometry:printPreviewAudit.printSheetGeometry
                          },{pageSize:activeTemplate.pageSize,orientation:activeTemplate.orientation})
                          :null;
                        const canFixPrintGeometry=Boolean(printGeometryFixPlan?.safe);
                        const pageMarginFixPlan=issue.id==="invoice-print-page-margin-mismatch"
                          ?buildSafeInvoicePageMarginFixPlan({
                            pages:printPreviewAudit.measurementPages,
                            printSheetGeometry:printPreviewAudit.printSheetGeometry,
                            printStyles:printPreviewAudit.printStyles
                          },{pageSize:activeTemplate.pageSize,orientation:activeTemplate.orientation})
                          :null;
                        const canFixPageMargins=Boolean(pageMarginFixPlan?.safe);
                        const itemRowKeepTogetherPlan=isInvoiceItemRowKeepTogetherIssue(issue)
                          ?buildSafeInvoiceItemRowKeepTogetherFixPlan(printPreviewAudit.measurementPages||[])
                          :null;
                        const isVerifiedItemRowTarget=Boolean(itemRowKeepTogetherPlan?.rows?.some(target=>
                          target.pageNumber===Number(issue.pageNumber)&&
                          target.blockId===issue.blockId&&
                          target.itemNumber===Number(issue.itemNumber)
                        ));
                        const firstVerifiedItemRowIssue=findFirstVerifiedInvoiceItemRowIssue(
                          visiblePrintWarnings,
                          itemRowKeepTogetherPlan
                        );
                        const canFixItemRowBreaks=Boolean(itemRowKeepTogetherPlan?.safe)&&
                          isVerifiedItemRowTarget&&firstVerifiedItemRowIssue?.id===issue.id;
                        const textBoxExpansionPlan=issue.id?.startsWith("rendered-text-overflow-")&&
                          ["field","text"].includes(issue.blockType)
                          ?buildSafeInvoiceTextBoxExpansionPlan(
                            activeTemplate.blocks,
                            issue,
                            printPreviewAudit.measurementPages||[]
                          )
                          :null;
                        const canExpandTextBox=Boolean(textBoxExpansionPlan?.safe);
                        const canChooseAnotherReference=issue.blockId==="page-background"&&
                          !visiblePrintWarnings.slice(0,index).some(previousIssue=>
                            previousIssue.blockId==="page-background"
                          );
                        return <li key={issue.id||index} className={issue.severity==="error"?"is-error":"is-warning"}>
                          <div className="invoice-builder-rendered-finding-meta">
                            <span className={issue.severity==="error"?"is-error":"is-warning"}>{issue.severity==="error"?"Critical":"Warning"}</span>
                            {Number(issue.pageNumber)>0&&<span>Page {issue.pageNumber}</span>}
                          </div>
                          <div className="invoice-builder-rendered-finding-copy"><strong>{issue.title}</strong><p>{issue.detail}</p></div>
                          <div className="invoice-builder-rendered-finding-actions">
                            {Number(issue.pageNumber)>0&&<button type="button" className="btn btn-light border" onClick={()=>{setSelectedPrintIssuePage(Number(issue.pageNumber));showInvoicePreviewPage(issue.pageNumber);}}><i className="bi bi-file-earmark-text me-1"/>View page {issue.pageNumber}</button>}
                            {canChooseAnotherReference&&<button type="button" className="btn btn-light border" onClick={()=>{closeActualPrintPreview();importRef.current?.click();}}><i className="bi bi-image me-1"/>Choose another reference</button>}
                            {issue.blockId&&activeTemplate.blocks.some(block=>block.id===issue.blockId)&&<button type="button" className="btn btn-light border" onClick={()=>{selectSingleBlock(issue.blockId);closeActualPrintPreview();}}><i className="bi bi-pencil me-1"/>Edit element</button>}
                            {canReplaceImage&&<button type="button" className="btn btn-outline-primary" onClick={()=>{imageReplacementTargetRef.current=issue.blockId;selectSingleBlock(issue.blockId);closeActualPrintPreview();elementImageRef.current?.click();}} disabled={!printPreviewReady||elementImageLoading}><i className="bi bi-arrow-repeat me-1"/>Replace image</button>}
                            {issue.overlappingBlockId&&<button type="button" className="btn btn-light border" onClick={()=>{selectSingleBlock(issue.overlappingBlockId);closeActualPrintPreview();}}><i className="bi bi-layers me-1"/>Edit overlapping element</button>}
                            {canReduceText&&<button type="button" className="btn btn-outline-primary" onClick={()=>{const result=reduceInvoiceBlockFontSize(activeTemplate.blocks,issue.blockId,1);if(result.changed){updateActive({blocks:result.blocks});selectSingleBlock(issue.blockId);closeActualPrintPreview();setMessage("Text size reduced by up to 1 pt. Reopen Actual print to check the result. Use Undo to restore the previous size.");}}}><i className="bi bi-type me-1"/>Reduce text by up to 1 pt</button>}
                            {canOptimizeColumn&&<button type="button" className="btn btn-outline-primary" onClick={()=>openColumnOptimizationPreview(issue)}><i className="bi bi-layout-three-columns me-1"/>Compare column widths</button>}
                            {canExpandTextBox&&<button type="button" className="btn btn-outline-primary" onClick={()=>{
                              const nextBlocks=activeTemplate.blocks.map(block=>block.id===textBoxExpansionPlan.blockId
                                ?textBoxExpansionPlan.axis==="width"
                                  ?{...block,w:textBoxExpansionPlan.nextWidth}
                                  :{...block,h:textBoxExpansionPlan.nextHeight}
                                :block);
                              updateActive({blocks:nextBlocks});
                              selectSingleBlock(textBoxExpansionPlan.blockId);
                              closeActualPrintPreview();
                              setMessage("Expanded the text area into verified empty space. Its wording and all invoice and financial values remain unchanged. Reopen Actual print to verify the result; use Undo to restore the previous size.");
                            }} disabled={!printPreviewReady}><i className="bi bi-arrows-expand me-1"/>Expand text area safely</button>}
                            {canFixPrintGeometry&&<button type="button" className="btn btn-outline-primary" onClick={()=>{
                              const frame=printPreviewFrameRef.current;
                              const previewDocument=frame?.contentDocument;
                              const measurements=measureRenderedInvoiceDocument(previewDocument);
                              const result=applySafeInvoicePrintGeometryFix(previewDocument,measurements,{
                                pageSize:activeTemplate.pageSize,
                                orientation:activeTemplate.orientation
                              });
                              if(!result.applied){
                                setPrintPreviewError("The print size could not be corrected safely. The invoice preview or print transform no longer matches the checked layout.");
                                return;
                              }
                              setPrintPreviewError("");
                              setPrintPreviewReady(false);
                              void handleActualPreviewLoad({currentTarget:frame});
                            }} disabled={!printPreviewReady}><i className="bi bi-rulers me-1"/>Match print size to preview</button>}
                            {canFixPageMargins&&<button type="button" className="btn btn-outline-primary" onClick={()=>{
                              const frame=printPreviewFrameRef.current;
                              const previewDocument=frame?.contentDocument;
                              const measurements=measureRenderedInvoiceDocument(previewDocument);
                              const result=applySafeInvoicePageMarginFix(previewDocument,measurements,{
                                pageSize:activeTemplate.pageSize,
                                orientation:activeTemplate.orientation
                              });
                              if(!result.applied){
                                setPrintPreviewError("Browser margins could not be corrected safely. The page size or print layout changed after it was checked.");
                                return;
                              }
                              setPrintPreviewError("");
                              setPrintPreviewReady(false);
                              void handleActualPreviewLoad({currentTarget:frame});
                            }} disabled={!printPreviewReady}><i className="bi bi-rulers me-1"/>Set browser margins to zero</button>}
                            {canFixItemRowBreaks&&<button type="button" className="btn btn-outline-primary" onClick={()=>{
                              const frame=printPreviewFrameRef.current;
                              const previewDocument=frame?.contentDocument;
                              if(!frame||!previewDocument){
                                setPrintPreviewError("The invoice preview is no longer available. Reopen Actual print and run the layout check again.");
                                return;
                              }
                              const measurements=measureRenderedInvoiceDocument(previewDocument);
                              const result=applySafeInvoiceItemRowKeepTogetherFix(previewDocument,measurements);
                              if(!result.applied){
                                setPrintPreviewError("The measured item rows changed and could not be protected safely. Recheck the actual print preview before trying again.");
                                return;
                              }
                              setPrintPreviewError("");
                              setPrintPreviewReady(false);
                              setMessage("Added keep-together rules to "+result.appliedCount+" measured item rows in this preview only. Rechecking page breaks.");
                              void handleActualPreviewLoad({currentTarget:frame});
                            }} disabled={!printPreviewReady}><i className="bi bi-layout-text-sidebar-reverse me-1"/>Keep {itemRowKeepTogetherPlan.rowCount} measured item rows together</button>}
                            {canRecheckAssets&&<button type="button" className="btn btn-outline-primary" onClick={recheckActualPrintPreview} disabled={!printPreviewReady}><i className="bi bi-arrow-repeat me-1"/>Wait and recheck</button>}
                          </div>
                        </li>;
                      })}</ul>
                      ):(
                        <div className="invoice-builder-page-review-empty">
                          <i className="bi bi-check-circle-fill"/>
                          <div><strong>No issues to review on page {selectedPrintIssuePage}</strong><p>This page has no page-specific findings. Invoice-wide checks remain included above.</p></div>
                        </div>
                      )}
                    </section>
                  ):(
                    <div className="invoice-builder-rendered-audit-success">
                      <i className="bi bi-check-circle-fill"/>
                      <div><strong>No measured clipping detected</strong><p>The rendered pages passed the current layout checks. Confirm the browser print-dialog settings below before printing.</p></div>
                    </div>
                  )}
                  {columnOptimizationPreview&&(
                    <section className="invoice-builder-column-width-preview" aria-label="Column width comparison">
                      <div className="invoice-builder-column-width-preview-heading">
                        <div><strong>Preview recommended column widths</strong><small>{columnOptimizationPreview.targetColumnLabel} · {columnOptimizationPreview.currentTargetWidth.toFixed(1)}% → {columnOptimizationPreview.suggestedTargetWidth.toFixed(1)}%</small></div>
                        <button type="button" className="btn btn-sm btn-light border" onClick={()=>setColumnOptimizationPreview(null)}>Close</button>
                      </div>
                      <p>Compare every visible column before applying. The total remains 100%; hidden columns and column order are preserved.</p>
                      <div className="invoice-builder-column-width-comparison">
                        <div><b>Current</b>{columnOptimizationPreview.beforeColumns.filter(column=>column&&column.visible!==false).map(column=><div className="invoice-builder-column-width-row" key={column.key}><span>{column.label||column.key}</span><strong>{Number(column.width).toFixed(1)}%</strong><div className="invoice-builder-column-width-track"><i style={{width:Math.max(0,Math.min(100,Number(column.width)))+"%"}}/></div></div>)}</div>
                        <div><b>Proposed</b>{columnOptimizationPreview.afterColumns.filter(column=>column&&column.visible!==false).map(column=><div className={"invoice-builder-column-width-row"+(column.key===columnOptimizationPreview.targetColumnKey?" is-target":"")} key={column.key}><span>{column.label||column.key}</span><strong>{Number(column.width).toFixed(1)}%</strong><div className="invoice-builder-column-width-track"><i style={{width:Math.max(0,Math.min(100,Number(column.width)))+"%"}}/></div></div>)}</div>
                      </div>
                      <div className="invoice-builder-column-width-preview-summary"><strong>Table width: {columnOptimizationPreview.visibleTotalBefore.toFixed(1)}% → {columnOptimizationPreview.visibleTotalAfter.toFixed(1)}%</strong><small>This gives the identified column more room to reduce wrapping. Review Actual print after applying; other rows may wrap differently too.</small></div>
                      <div className="invoice-builder-column-width-preview-actions">
                        <button type="button" className="btn btn-light border" onClick={()=>setColumnOptimizationPreview(null)}>Keep current widths</button>
                        <button type="button" className="btn btn-primary" onClick={applyColumnOptimizationPreview}>Apply recommended widths</button>
                      </div>
                    </section>
                  )}
                </aside>
              )}
              <div className="invoice-builder-print-settings-note">
                <strong>Print dialog settings</strong>
                <span>{activeTemplate.pageSize} · {activeTemplate.orientation==="landscape"?"Landscape":"Portrait"} · Scale 100% · Browser margins: None · Headers/footers: Off · Background graphics: On</span>
                <small>Design safe area: Top {printMargins.top??0} mm · Right {printMargins.right??0} mm · Bottom {printMargins.bottom??0} mm · Left {printMargins.left??0} mm. These margins are built into the invoice layout; keep browser margins set to None.</small>
                <small>In the print dialog, choose Actual size or 100% (not Fit to page), confirm the same paper and orientation, and keep headers/footers off. The browser does not expose those dialog settings to the invoice preview, so they must be checked manually.</small>
                <small>These are the design's intended settings. The selected printer may still clip edges; review the measured pages and do a physical test print when changing printers.</small>
              </div>
            </div>
            <footer className="invoice-builder-print-preview-footer">
              <span aria-live="polite">{printPreviewError?"Printing is paused until the preview finishes loading or the missing reference is replaced.":!printPreviewReady?"Loading fonts, images and invoice layout…":!printPreviewAudit?.pageCount?"No printable pages were measured. Printing is paused.":printPreviewAudit.hasErrors?"Printing is paused until the critical layout issues above are corrected.":printPreviewIsSample?"Sample only · printing will not create or save an invoice.":printPreviewAudit.pageCount+" page(s) checked in this browser. Review any findings before printing."}</span>
              <div>
                <button type="button" className="btn btn-light border" onClick={closeActualPrintPreview}>Back to designer</button>
                <button type="button" className="btn btn-primary" onClick={printActualInvoice} disabled={!printPreviewReady||!printPreviewAudit?.pageCount||printPreviewAudit?.hasErrors} title={printPreviewError?printPreviewError:!printPreviewReady?"Wait for the browser layout check to finish":!printPreviewAudit?.pageCount?"The invoice page could not be measured":printPreviewAudit?.hasErrors?"Resolve critical layout issues before printing":printPreviewIsSample?"Print this sample only":"Print the measured invoice preview"}><i className="bi bi-printer me-1"/>{printPreviewError?"Preview unavailable":!printPreviewReady?"Checking print…":!printPreviewAudit?.pageCount?"Preview unavailable":printPreviewAudit?.hasErrors?"Resolve layout issues":printPreviewIsSample?"Print sample":"Print invoice"}</button>
              </div>
            </footer>
          </div>
        </div>
      )}
      {coordinatedPrintPreviewOpen&&coordinatedPrintPreviewHtml&&(
        <div ref={coordinatedPrintPreviewDialogRef} className="invoice-builder-print-preview invoice-builder-coordinated-print-preview" role="dialog" aria-modal="true" aria-label="Proposed invoice print preview" tabIndex={-1}>
          <div className="invoice-builder-print-preview-dialog">
            <header className="invoice-builder-print-preview-header">
              <div>
                <strong>Proposed invoice preview</strong>
                <small>This uses the suggested layout with the same invoice data. It is temporary; your saved design and invoice values are unchanged.</small>
              </div>
              <button type="button" className="btn btn-light border" data-invoice-coordinated-preview-initial-focus="true" onClick={closeCoordinatedPrintPreview} aria-label="Close proposed invoice preview"><i className="bi bi-x-lg"/></button>
            </header>
            <div className="invoice-builder-proposed-preview-content">
              <iframe
                ref={coordinatedPrintPreviewFrameRef}
                title="Rendered proposed invoice print preview"
                srcDoc={coordinatedPrintPreviewHtml}
                sandbox="allow-same-origin allow-modals"
                onLoad={handleCoordinatedPrintPreviewLoad}
              />
              <aside className="invoice-builder-proposed-preview-audit" aria-live="polite">
                {!coordinatedPrintPreviewReady?(
                  <div className="invoice-builder-proposed-preview-status is-loading">
                    <i className="bi bi-hourglass-split"/>
                    <span>Measuring proposed pages and waiting for fonts and images…</span>
                  </div>
                ):(
                  <>
                    <div className={"invoice-builder-proposed-preview-status "+(coordinatedPrintPreviewAudit?.hasErrors?"has-errors":coordinatedPrintPreviewAudit?.warnings?.length?"has-warnings":"is-clear")}>
                      <i className={"bi "+(coordinatedPrintPreviewAudit?.hasErrors?"bi-exclamation-octagon-fill":coordinatedPrintPreviewAudit?.warnings?.length?"bi-exclamation-circle":"bi-check-circle-fill")}/>
                      <span>
                        <strong>{coordinatedPrintPreviewAudit?.hasErrors?"Critical layout issues found":coordinatedPrintPreviewAudit?.warnings?.length?"Review the proposed layout":"No measured layout issues found"}</strong>
                        <small>{coordinatedPrintPreviewAudit?.pageCount||0} page(s) measured in this browser{Number.isFinite(coordinatedPrintPreviewAudit?.expectedInvoiceItemCount)?" · "+coordinatedPrintPreviewAudit.renderedInvoiceItemCount+" of "+coordinatedPrintPreviewAudit.expectedInvoiceItemCount+" invoice items found":""}</small>
                      </span>
                    </div>
                    <div className="invoice-builder-proposed-preview-counts">
                      <span><strong>{coordinatedPrintPreviewAudit?.warnings?.filter(issue=>issue.severity==="error").length||0}</strong>Critical</span>
                      <span><strong>{coordinatedPrintPreviewAudit?.warnings?.filter(issue=>issue.severity!=="error").length||0}</strong>Warnings</span>
                      <span><strong>{coordinatedPrintPreviewAudit?.pageCount||0}</strong>Pages</span>
                    </div>
                    {coordinatedPrintPreviewAudit?.warnings?.length>0&&(
                      <ul className="invoice-builder-proposed-preview-findings">
                        {coordinatedPrintPreviewAudit.warnings.slice(0,5).map((issue,index)=>(
                          <li key={issue.id||index}>
                            <strong>{issue.title}</strong>
                            <small>{issue.detail}</small>
                            {Number(issue.pageNumber)>0&&<span>Page {issue.pageNumber}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
                {coordinatedPrintPreviewError&&<p role="alert" className="invoice-builder-coordinated-preview-error">{coordinatedPrintPreviewError}</p>}
                <small className="invoice-builder-proposed-preview-note">This preview is for comparison only. Return to the layout review to apply the changes or keep the original design.</small>
              </aside>
            </div>
            <footer className="invoice-builder-print-preview-footer">
              <span>{!coordinatedPrintPreviewReady?"Checking the proposed layout…":coordinatedPrintPreviewAudit?.hasErrors?"The proposal still has critical layout issues. Review them before applying.":coordinatedPrintPreviewAudit?.warnings?.length?"Review the proposed page findings before applying.":"The proposed pages passed the current browser layout checks."}</span>
              <div>
                <button type="button" className="btn btn-light border" onClick={closeCoordinatedPrintPreview}>Back to layout review</button>
              </div>
            </footer>
          </div>
        </div>
      )}
      {(saving||uploading||htmlImporting||elementImageLoading)&&(
        <div className="invoice-builder-busy-shield" role="status" aria-live="polite">
          <div>
            <span className="spinner-border text-primary" aria-hidden="true"/>
            <span>
              <strong>{saving?"Saving invoice design":htmlImporting?"Importing HTML design":elementImageLoading?"Adding image element":"Importing PDF or image"}</strong>
              <small>{saving
                ?"Please keep this window open. Your changes are being saved."
                :"Please keep this window open while your design is being imported."}</small>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
