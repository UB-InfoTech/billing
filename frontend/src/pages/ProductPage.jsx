import BusinessPageHeader from "../components/BusinessPageHeader";
import React,{useEffect,useMemo,useState,useCallback,useRef} from "react";
import axios from "axios";
import {useNavigate,useSearchParams} from "react-router-dom";
import { createProduct, fetchProducts, updateProduct, deleteProduct, searchProductByBarcode } from "../services/productService";
import { Html5QrcodeScanner } from "html5-qrcode";
import FormConfigurator from "../components/FormConfigurator";
import ConfiguredField from "../components/ConfiguredField";
import DynamicTable from "../components/DynamicTable";
import ProductSalesHistory from "../components/ProductSalesHistory";
import ProductStockHistory from "../components/ProductStockHistory";
import { PRODUCT_FORM_FIELDS } from "../config/noCodeCatalog";
import {useNoCodeDataSources} from "../hooks/useNoCodeDataSources";
import { useFormConfiguration, applyFormulas, applyAutoFill, getFieldState, hydrateConfiguredValues, syncConfiguredCustomFields, buildConfiguredDefaults, buildNewRecordDefaults } from "../hooks/useFormConfiguration";
import {formatDateInput} from "../utils/dateInput";

const API=(import.meta.env.VITE_API_URL||"http://localhost:5000").replace(/\/$/,"");
const auth=()=>({headers:{"x-auth-token":localStorage.getItem("token")||""}});

const PRODUCT_PAGE_SIZE=100;

const emptyBase={
  productName:"",
  productCode:"",
  designNo:"",
  rate:"",
  purchasePrice:"",
  minStock:0,
  quantity:0,
  serialNumber:"",
  barcode:"",
  purchaseDate:"",
  description:"",
  customFields:{}
};

export default function ProductPage(){
  const navigate=useNavigate();
  const [searchParams,setSearchParams]=useSearchParams();
  const productFormConfig=useFormConfiguration("products.form",PRODUCT_FORM_FIELDS);
  const linkedProductSources=useMemo(()=>Array.from(new Set(productFormConfig.fields.map(field=>field.dataSource?.resource).filter(Boolean))),[productFormConfig.fields]);
  const {records:linkedRecords,searchRecords:searchLinkedRecords}=useNoCodeDataSources(linkedProductSources);
  const [products,setProducts]=useState([]);
  const [form,setForm]=useState(emptyBase);
  const [images,setImages]=useState([]);
  const [editingProduct,setEditingProduct]=useState(null);
  const [showForm,setShowForm]=useState(false);
  const [showBarcodeScanner,setShowBarcodeScanner]=useState(false);
  const [formSettingsOpen,setFormSettingsOpen]=useState(false);
  const [tableCustomizeRequested,setTableCustomizeRequested]=useState(false);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [recoveryIssueId,setRecoveryIssueId]=useState("");
  const [successMessage,setSuccessMessage]=useState("");
  const [search,setSearch]=useState("");
  const [searchInput,setSearchInput]=useState("");
  const [lowStock,setLowStock]=useState(false);
  const [currentPage,setCurrentPage]=useState(1);
  const [pagination,setPagination]=useState({page:1,pages:1,total:0});
  const [salesHistoryProduct,setSalesHistoryProduct]=useState(null);
  const [stockHistoryProduct,setStockHistoryProduct]=useState(null);
  const productLoadRequestRef=useRef(0);
  const visiblePageStart=Math.max(1,Math.min(currentPage-3,pagination.pages-6));
  const visiblePageNumbers=Array.from(
    {length:Math.min(7,pagination.pages)},
    (_,index)=>visiblePageStart+index
  );

  const configuredFields=productFormConfig.fields;

  // Keep the initial blank form in sync if a deep link opens it while saved
  // settings are still loading. The form is not editable until loading ends, so
  // defaults can safely be applied once without overwriting typed values later.
  const productDefaultsAppliedRef=useRef(false);
  useEffect(()=>{
    if(productFormConfig.loading||productDefaultsAppliedRef.current)return;
    productDefaultsAppliedRef.current=true;
    if(showForm&&!editingProduct){
      setForm(previous=>applyFormulas(configuredFields,buildNewRecordDefaults(previous,configuredFields)));
    }
  },[productFormConfig.loading,configuredFields,showForm,editingProduct]);
  const visibleFields=configuredFields.filter(field=>field.visible!==false);
  const primaryProductKeys=new Set(["productName","rate","quantity"]);
  const productFieldValues={...form,...(form.customFields||{})};
  const primaryProductFields=visibleFields.filter(field=>{
    const state=getFieldState(field,productFieldValues);
    return state.visible&&(state.required||primaryProductKeys.has(field.key));
  });
  const primaryProductKeySet=new Set(primaryProductFields.map(field=>field.key));
  const additionalProductFields=visibleFields.filter(field=>!primaryProductKeySet.has(field.key));

  const resetProduct=useCallback((openForm=true)=>{
    setEditingProduct(null);
    setImages([]);
    setForm(applyFormulas(configuredFields,buildNewRecordDefaults({...emptyBase},configuredFields)));
    setError("");
    setSuccessMessage("");
    setShowForm(openForm);
  },[configuredFields]);

  useEffect(()=>{
    const customize=searchParams.get("customize");
    const action=searchParams.get("action");
    if(customize==="form")setFormSettingsOpen(true);
    if(customize==="table")setTableCustomizeRequested(true);
    if(action==="new")resetProduct();
    if(customize||action){
      searchParams.delete("customize");
      searchParams.delete("action");
      setSearchParams(searchParams,{replace:true});
    }
  },[searchParams,setSearchParams,resetProduct]);

  const loadProducts=useCallback(async()=>{
    const requestId=++productLoadRequestRef.current;
    try{
      setLoading(true);
      setError("");
      const response=await fetchProducts({
        search:search.trim(),
        lowStock:lowStock?"true":"false",
        page:currentPage,
        limit:PRODUCT_PAGE_SIZE,
        sort:"productName",
        order:"asc"
      });

      // Search/filter requests can finish out of order. Only the newest
      // request may update the visible list, pagination, or error state.
      if(requestId!==productLoadRequestRef.current)return;

      const pageCount=Math.max(1,Number(response.data?.pages)||1);
      const total=Math.max(0,Number(response.data?.total)||0);
      setPagination({page:Math.min(currentPage,pageCount),pages:pageCount,total});
      if(currentPage>pageCount){
        setCurrentPage(pageCount);
        return;
      }
      setProducts(Array.isArray(response.data?.products)?response.data.products:[]);
    }catch(loadError){
      if(requestId===productLoadRequestRef.current){
        setError(loadError.response?.data?.message||"Unable to load products.");
      }
    }finally{
      if(requestId===productLoadRequestRef.current)setLoading(false);
    }
  },[search,lowStock,currentPage]);

  useEffect(()=>{
    const timer=window.setTimeout(()=>{setCurrentPage(1);setSearch(searchInput.trim());},250);
    return()=>window.clearTimeout(timer);
  },[searchInput]);

  useEffect(()=>{
    loadProducts();
    return()=>{productLoadRequestRef.current+=1;};
  },[loadProducts]);

  const handleEdit=useCallback(product=>{
    const hydrated=buildConfiguredDefaults(hydrateConfiguredValues(product,configuredFields),configuredFields);
    setEditingProduct(product);
    setForm({...hydrated,customFields:{...(product.customFields||{})}});
    setImages([]);
    setError("");
    setSuccessMessage("");
    setShowForm(true);
    window.scrollTo({top:0,behavior:"smooth"});
  },[configuredFields]);

  useEffect(()=>{
    const productId=searchParams.get("openProduct");
    if(!productId)return undefined;
    let active=true;
    const clearProductLink=()=>{
      if(!active)return;
      const params=new URLSearchParams(searchParams);
      params.delete("openProduct");
      setSearchParams(params,{replace:true});
    };
    axios.get(API+"/api/products/"+encodeURIComponent(productId),auth())
      .then(response=>{
        if(!active)return;
        if(response.data)handleEdit(response.data);
        clearProductLink();
      })
      .catch(loadError=>{
        if(!active)return;
        setError(loadError.response?.data?.message||"The linked product could not be opened.");
        clearProductLink();
      });
    return()=>{active=false;};
  },[searchParams,setSearchParams,handleEdit]);

  useEffect(()=>{
    if(!showBarcodeScanner)return undefined;
    const reader=document.getElementById("product-barcode-reader");
    if(!reader)return undefined;
    const scanner=new Html5QrcodeScanner("product-barcode-reader",{fps:8,qrbox:200});
    scanner.render(text=>{
      searchProductByBarcode(text).then(response=>{
        const product=response.data?.product;
        if(product){
          handleEdit(product);
          setShowBarcodeScanner(false);
        }else{
          setError("No product found for that barcode.");
        }
      }).catch(err=>setError(err.response?.data?.message||"Unable to find that barcode."));
    });
    return()=>{scanner.clear().catch(()=>{});};
  },[showBarcodeScanner,handleEdit]);

  const productValue=(field)=>{
    const raw=field.custom
      ? form.customFields?.[field.key]??form[field.key]??field.defaultValue??""
      : form[field.key]??field.defaultValue??"";
    if(field.fieldType==="date"&&raw){
      // Preserve calendar dates as written instead of converting through UTC,
      // which can move the displayed date back or forward in some time zones.
      return formatDateInput(raw)||String(raw);
    }
    return raw;
  };

  const updateField=(field,value,record=null)=>{
    setForm(prev=>{
      let next=field.custom
        ? {...prev,[field.key]:value,customFields:{...(prev.customFields||{}),[field.key]:value}}
        : {...prev,[field.key]:value};
      if(field?.dataSource?.autoFill?.length)next=applyAutoFill(field,record,next);
      next=syncConfiguredCustomFields(next,configuredFields);
      return applyFormulas(configuredFields,next);
    });
  };



  const handleSubmit=async event=>{
    event.preventDefault();
    setError("");
    setRecoveryIssueId("");

    const values={...applyFormulas(configuredFields,syncConfiguredCustomFields(form,configuredFields))};
    // Conditional rules may make optional-by-default fields required.
    // Evaluate every non-calculated field using its current runtime state.
    const requiredFields=configuredFields.filter(field=>!field.formula);
    const missing=requiredFields.find(field=>{
      const state=getFieldState(field,{...values,...(values.customFields||{})});
      if(!state.visible||!state.required||state.disabled)return false;
      const value=field.custom?values.customFields?.[field.key]??values[field.key]:values[field.key];
      return String(value??"").trim()==="";
    });
    if(missing){
      setError(`Please complete “${missing.label}” before saving.`);
      return;
    }

    try{
      setSaving(true);
      const data=new FormData();
      configuredFields.filter(field=>!field.custom).forEach(field=>{
        const value=values[field.key];
        if(value===undefined||value===null)return;
        if(value instanceof Date)data.append(field.key,value.toISOString());
        else if(typeof value==="object")data.append(field.key,JSON.stringify(value));
        else data.append(field.key,String(value));
      });
      data.append("customFields",JSON.stringify(values.customFields||{}));
      images.forEach(image=>data.append("images",image));

      const wasEditing=Boolean(editingProduct?._id);
      const response=wasEditing
        ?await updateProduct(editingProduct._id,data)
        :await createProduct(data);

      if(!wasEditing&&response.data?.openingStockRecorded===false){
        resetProduct(false);
        setError(response.data.message||"The product was created, but opening stock was not recorded.");
        if(response.data.product)setStockHistoryProduct(response.data.product);
        await loadProducts();
        return;
      }

      resetProduct(false);
      setSuccessMessage(wasEditing?"Product updated successfully.":"Product added successfully.");
      await loadProducts();
    }catch(saveError){
      const responseData=saveError.response?.data||{};
      if(responseData.productCreated){
        resetProduct(false);
        setError(responseData.message||"The product was created, but opening stock needs attention.");
        setRecoveryIssueId(responseData.recoveryIssueId?String(responseData.recoveryIssueId):"");
        if(responseData.product)setStockHistoryProduct(responseData.product);
        await loadProducts();
      }else{
        setError(responseData.message||saveError.message||"Unable to save product.");
      }
    }finally{setSaving(false);}
  };

  const handleDelete=async product=>{
    if(!window.confirm("Delete this product?"))return;
    try{
      await deleteProduct(product._id);
      if(editingProduct?._id===product._id)resetProduct(false);
      setSuccessMessage("Product deleted successfully.");
      await loadProducts();
    }catch(deleteError){
      setError(deleteError.response?.data?.message||"Unable to delete product.");
    }
  };

  const productSections=useMemo(
    ()=>[...new Set(additionalProductFields.map(field=>field.section||"General"))],
    [additionalProductFields]
  );
  const renderProductField=field=>{
    const state=getFieldState(field,{...form,...(form.customFields||{})});
    if(!state.visible)return null;
    const hasStockHistory=Boolean(editingProduct?.hasStockHistory);
    const hasPendingStockOperations=Boolean(editingProduct?.hasPendingStockOperations);
    const quantityManaged=Boolean(editingProduct?.trackInventory||hasStockHistory||hasPendingStockOperations);
    const stockUnitLocked=Boolean(hasStockHistory||hasPendingStockOperations);
    const isManagedStockField=field.key==="quantity"&&quantityManaged||field.key==="stockUnit"&&stockUnitLocked;
    const stockHelpText=field.key==="quantity"&&quantityManaged
      ?"Manage quantities through Stock history so every change is recorded."
      :field.key==="stockUnit"&&stockUnitLocked
        ?"The stock unit is fixed after stock history exists. Review the movement history before changing it."
        :field.helpText;
    const common={
      field:{...field,...state,...(isManagedStockField?{helpText:stockHelpText}:{})},
      value:productValue(field),
      onChange:value=>updateField(field,value,null),
      onRecordChange:record=>updateField(field,record?.[field.dataSource?.valueField||"_id"]??"",record),
      lookupRecords:field.dataSource?.resource?(linkedRecords[field.dataSource.resource]||[]):[],
      onLookupSearch:searchLinkedRecords,
      required:state.required,
      disabled:state.disabled||(field.key==="stockUnit"&&stockUnitLocked),
      readOnly:state.readOnly||(field.key==="quantity"&&quantityManaged)||(field.key==="stockUnit"&&stockUnitLocked)
    };
    return <div className={`col-12 col-md-${field.width||6}`} key={field.key}><ConfiguredField {...common}/></div>;
  };

  const tableColumns=useMemo(()=>{
    const base=[
      {key:"productName",label:"Product",sortKey:"productName"},
      {key:"productCode",label:"Code",sortKey:"productCode",visible:false},
      {key:"designNo",label:"Design No.",sortKey:"designNo",visible:false},
      {key:"rate",label:"Selling Rate",sortKey:"rate",render:product=>`₹${Number(product.rate||0).toFixed(2)}`},
      {key:"quantity",label:"Stock",sortKey:"quantity",render:product=>{
        const low=Number(product.quantity||0)<=Number(product.minStock||0);
        return <span className={low?"text-danger fw-bold":""}>{Number(product.quantity||0).toLocaleString("en-IN")}</span>;
      }},
      {key:"minStock",label:"Min Stock",sortKey:"minStock",visible:false},
      {key:"purchasePrice",label:"Purchase Price",sortKey:"purchasePrice",visible:false,render:product=>`₹${Number(product.purchasePrice||0).toFixed(2)}`},
      {key:"barcode",label:"Barcode",sortKey:"barcode",visible:false},
    ];
    const custom=configuredFields.filter(field=>field.custom).map(field=>({
      key:field.key,
      label:field.label,
      render:product=>product.customFields?.[field.key]??""
    }));
    return [...base,...custom];
  },[configuredFields]);

  const hasActiveProductFilters=Boolean(searchInput.trim()||lowStock);
  const clearProductFilters=()=>{
    setSearchInput("");
    setSearch("");
    setLowStock(false);
    setCurrentPage(1);
  };

  return(
    <div className="container-fluid py-3">
      <BusinessPageHeader
        eyebrow="YOUR CATALOGUE"
        title="Products"
        description="Keep product names, selling prices and stock in one place. Add the details you know; the rest can wait."
        className="mb-3"
      >
        <button type="button" className="btn btn-primary" onClick={resetProduct} disabled={productFormConfig.loading}><i className="bi bi-plus-lg me-1"></i>Add product</button>
      </BusinessPageHeader>

      {error&&(
        <div className="alert alert-danger d-flex flex-wrap align-items-center gap-2" role="alert">
          <div className="flex-grow-1">{error}</div>
          {recoveryIssueId&&(
            <button
              type="button"
              className="btn btn-outline-danger btn-sm"
              onClick={()=>navigate(`/financial-recovery?issueId=${encodeURIComponent(recoveryIssueId)}`)}
            >
              Open Financial Recovery
            </button>
          )}
        </div>
      )}
      {successMessage&&<div className="alert alert-success d-flex align-items-center gap-2" role="status"><i className="bi bi-check-circle-fill"></i><span>{successMessage}</span><button type="button" className="btn-close ms-auto" aria-label="Dismiss message" onClick={()=>setSuccessMessage("")}></button></div>}

      {showForm&&(
        <form
          onSubmit={handleSubmit}
          className="card border-0 shadow-sm mb-4 product-edit-form"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-form-title"
        >
          <div className="card-header bg-white d-flex flex-wrap justify-content-between align-items-center gap-2">
            <div>
              <h5 id="product-form-title" className="mb-1">{editingProduct?"Edit product details":"Add a product"}</h5>
              <div className="small text-muted">{editingProduct?"Update the details and save your changes.":"Enter the details you know. You can add more information later."}</div>
            </div>
            <div className="d-flex flex-wrap gap-2 align-items-center">
              {editingProduct&&(editingProduct.trackInventory||editingProduct.hasStockHistory||editingProduct.hasPendingStockOperations)&&(
                <button type="button" className="btn btn-sm btn-outline-primary" onClick={()=>setStockHistoryProduct(editingProduct)}>
                  <i className="bi bi-clock-history me-1" aria-hidden="true"></i>Stock history
                </button>
              )}
              <button type="button" className="btn btn-sm btn-light border" onClick={()=>{setShowForm(false);setEditingProduct(null);setImages([]);setError("");}} aria-label="Close product form">Close</button>
            </div>
          </div>

          <div className="card-body">
            {productFormConfig.loading?(
              <div className="text-center py-4"><span className="spinner-border spinner-border-sm me-2"></span>Loading product details...</div>
            ):(
              <>
                <section className="product-quick-fields">
                  <div className="product-fields-heading">
                    <span className="product-step-number">1</span>
                    <div>
                      <h6 className="mb-1">Basic details</h6>
                      <p className="mb-0">Start with the product name and selling price. Add stock or other details when needed.</p>
                    </div>
                  </div>
                  <div className="row g-3">{primaryProductFields.map(renderProductField)}</div>
                </section>

                <details className="product-additional-details mt-3" open>
                  <summary><i className="bi bi-chevron-down me-2" aria-hidden="true"></i>Additional product details <span>Codes, stock, purchase price, description and images</span></summary>
                  <div className="product-additional-details-body">
                    {productSections.map(section=>{
                      const sectionFields=additionalProductFields.filter(field=>(field.section||"General")===section);
                      if(!sectionFields.some(field=>getFieldState(field,{...form,...(form.customFields||{})}).visible))return null;
                      return (
                        <section className="product-detail-section mb-3" key={section}>
                          <h6>{String(section).replace(/[_-]+/g," ").replace(/\b\w/g,char=>char.toUpperCase())}</h6>
                          <div className="row g-3">{sectionFields.map(renderProductField)}</div>
                        </section>
                      );
                    })}

                    <div className="product-detail-section">
                      <h6>Product images</h6>
                      <div className="small text-muted mb-2">Optional. Add up to 5 images to help identify this product.</div>
                      <input type="file" className="form-control" accept="image/jpeg,image/png,image/webp,image/gif" multiple onChange={event=>setImages(Array.from(event.target.files||[]).slice(0,5))}/>
                      {editingProduct?.images?.length>0&&(
                        <div className="d-flex flex-wrap gap-2 mt-2">
                          {editingProduct.images.map((src,index)=><img key={index} src={src} alt={`${form.productName||"Product"} ${index+1}`} style={{width:72,height:72,objectFit:"cover"}} className="rounded border"/> )}
                        </div>
                      )}
                    </div>
                  </div>
                </details>
              </>
            )}
          </div>

          <div className="card-footer bg-white d-flex justify-content-end gap-2">
            <button type="submit" className="btn btn-primary px-4" disabled={saving||productFormConfig.loading}>{saving?<><span className="spinner-border spinner-border-sm me-2"></span>Saving...</>:(editingProduct?"Update product":"Add product")}</button>
          </div>
        </form>
      )}

      <div className="card border-0 shadow-sm">
        <div className="card-body">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
            <div className="d-flex flex-wrap gap-2">
              <div className="input-group" style={{maxWidth:360}}>
                <span className="input-group-text bg-white"><i className="bi bi-search"></i></span>
                <input className="form-control" placeholder="Search products, codes or designs" value={searchInput} onChange={event=>setSearchInput(event.target.value)} aria-label="Search products"/>
                {searchInput&&<button type="button" className="btn btn-light border" onClick={()=>{setSearchInput("");setSearch("");setCurrentPage(1);}} aria-label="Clear product search">Clear</button>}
              </div>
              <label className="form-check form-switch d-flex align-items-center gap-2 px-3 mb-0 border rounded">
                <input className="form-check-input" type="checkbox" checked={lowStock} onChange={event=>{setCurrentPage(1);setLowStock(event.target.checked);}}/>
                <span className="small">Low stock only</span>
              </label>
            </div>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <span className="small text-muted">{pagination.total} product{pagination.total===1?"":"s"} found</span>
              {hasActiveProductFilters&&<button type="button" className="btn btn-sm btn-light border" onClick={clearProductFilters}>Clear filters</button>}
            </div>
          </div>

          <DynamicTable
            tableKey="products.list"
            mobileCardView
            autoOpenSettings={tableCustomizeRequested}
            rows={products}
            getRowKey={product=>product._id}
            loading={loading}
            emptyText={hasActiveProductFilters?"No products match your current filters. Clear filters to see all products.":"No products yet. Add a product once and reuse its name and price on invoices."}
            columns={tableColumns}
            actionColumn={{
              label:"Actions",
              locked:true,
              render:product=>(
                <div className="d-flex justify-content-end gap-1 flex-wrap">
                  <button type="button" className="btn btn-sm btn-light border" onClick={()=>setStockHistoryProduct(product)} title="View or adjust stock"><i className="bi bi-boxes me-1"></i>Stock</button>
                  <button type="button" className="btn btn-sm btn-light border" onClick={()=>setSalesHistoryProduct(product)} title="View invoices that use this product"><i className="bi bi-receipt me-1"></i>Sales</button>
                  <button type="button" className="btn btn-sm btn-light border" onClick={()=>handleEdit(product)} title="Edit product"><i className="bi bi-pencil me-1"></i>Edit</button>
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={()=>handleDelete(product)} title="Delete product"><i className="bi bi-trash me-1"></i>Delete</button>
                </div>
              )
            }}
          />
          {pagination.pages>1&&(
            <nav aria-label="Product pages" className="d-flex flex-wrap align-items-center justify-content-between gap-3 mt-3">
              <div className="small text-secondary">
                Showing {(currentPage-1)*PRODUCT_PAGE_SIZE+1}–{Math.min(currentPage*PRODUCT_PAGE_SIZE,pagination.total)} of {pagination.total} products
              </div>
              <ul className="pagination mb-0">
                <li className={`page-item ${currentPage===1?"disabled":""}`}>
                  <button type="button" className="page-link" disabled={currentPage===1} onClick={()=>setCurrentPage(page=>Math.max(1,page-1))}>Previous</button>
                </li>
                {visiblePageNumbers.map(page=>(
                  <li key={page} className={`page-item ${currentPage===page?"active":""}`}>
                    <button type="button" className="page-link" aria-current={currentPage===page?"page":undefined} onClick={()=>setCurrentPage(page)}>{page}</button>
                  </li>
                ))}
                <li className={`page-item ${currentPage===pagination.pages?"disabled":""}`}>
                  <button type="button" className="page-link" disabled={currentPage===pagination.pages} onClick={()=>setCurrentPage(page=>Math.min(pagination.pages,page+1))}>Next</button>
                </li>
              </ul>
            </nav>
          )}
        </div>
      </div>

      <details className="barcode-lookup-panel mt-3" onToggle={event=>{if(!event.currentTarget.open)setShowBarcodeScanner(false);}}>
        <summary><i className="bi bi-upc-scan me-2"></i>Find a product by barcode <span className="text-secondary fw-normal">(optional)</span></summary>
        <div className="barcode-lookup-body">
          <div className="small text-muted mb-2">Type a barcode or open the scanner when you need it. Your camera will only start after you choose Scan.</div>
          <div className="d-flex flex-wrap gap-2">
            <input className="form-control flex-grow-1" style={{minWidth:220,maxWidth:480}} placeholder="Enter barcode and press Enter" onKeyDown={event=>{
              if(event.key!=="Enter")return;
              event.preventDefault();
              const code=event.currentTarget.value.trim();
              if(!code)return;
              searchProductByBarcode(code).then(response=>{
                const product=response.data?.product;
                if(product)handleEdit(product); else setError("No product found. Check the barcode and try again.");
              }).catch(err=>setError(err.response?.data?.message||"Unable to find that barcode."));
              event.currentTarget.value="";
            }}/>
            <button type="button" className="btn btn-outline-primary" onClick={()=>setShowBarcodeScanner(value=>!value)}>
              <i className={"bi "+(showBarcodeScanner?"bi-camera-video-off":"bi-camera-video")+" me-1"}></i>{showBarcodeScanner?"Stop scanner":"Scan barcode"}
            </button>
          </div>
          {showBarcodeScanner&&<div id="product-barcode-reader" className="barcode-reader mt-3"></div>}
        </div>
      </details>

      {salesHistoryProduct&&<ProductSalesHistory product={salesHistoryProduct} onClose={()=>setSalesHistoryProduct(null)}/>}
      {stockHistoryProduct&&<ProductStockHistory product={stockHistoryProduct} onClose={()=>setStockHistoryProduct(null)} onUpdated={loadProducts}/>}

      <FormConfigurator
        open={formSettingsOpen}
        onClose={()=>setFormSettingsOpen(false)}
        title="Customize Product Form"
        subtitle="Arrange product fields, add your own fields, set rules, defaults and calculations."
        fields={productFormConfig.fields}
        saving={productFormConfig.saving}
        onSave={productFormConfig.save}
        onReset={async()=>{
          const defaults=await productFormConfig.reset();
          productFormConfig.setFields(defaults);
          setFormSettingsOpen(false);
          resetProduct();
        }}
      />
    </div>
  );
}
