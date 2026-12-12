import React,{useEffect,useMemo,useRef,useState} from "react";
import {getInvoiceProductPickerKeyboardAction,getInvoiceProductPickerMenuPlacement} from "../utils/invoiceProductPickerKeyboard.js";
import {getInvoiceProductOptionDetails} from "../utils/invoiceProductOptionDetails.js";
import {getInvoiceProductPickerOptions} from "../utils/invoiceProductPickerOptions.js";

const normalize=value=>String(value??"").trim().toLocaleLowerCase();
const productName=product=>String(product?.productName||"Unnamed product").trim();
const productDetails=product=>getInvoiceProductOptionDetails(product);

export default function InvoiceProductPicker({
  id,
  label="Product",
  value="",
  records=[],
  valueField="_id",
  onSearch,
  onSelect,
  disabled=false,
  readOnly=false,
  required=false,
  describedBy
}){
  const root=useRef(null);
  const input=useRef(null);
  const optionRefs=useRef([]);
  const requestSequence=useRef(0);
  const [query,setQuery]=useState("");
  const [open,setOpen]=useState(false);
  const [activeIndex,setActiveIndex]=useState(-1);
  const [results,setResults]=useState(null);
  const [searching,setSearching]=useState(false);
  const [searchError,setSearchError]=useState("");
  const [menuPlacement,setMenuPlacement]=useState("down");
  const [menuMaxHeight,setMenuMaxHeight]=useState(350);

  const selected=useMemo(()=>(
    (Array.isArray(records)?records:[]).find(record=>
      String(record?.[valueField]??"")===String(value??"")
    )||null
  ),[records,value,valueField]);

  const options=useMemo(()=>getInvoiceProductPickerOptions({
    records,
    results,
    query,
    selected,
    valueField,
    limit:10
  }),[query,results,records,selected,valueField]);

  useEffect(()=>{
    const close=event=>{
      if(root.current&&!root.current.contains(event.target)){
        setOpen(false);
        setQuery("");
        setResults(null);
        setSearching(false);
        setActiveIndex(-1);
        setSearchError("");
      }
    };
    document.addEventListener("pointerdown",close);
    return()=>document.removeEventListener("pointerdown",close);
  },[]);

  useEffect(()=>{
    if(!open||activeIndex<0)return;
    optionRefs.current[activeIndex]?.scrollIntoView?.({block:"nearest"});
  },[open,activeIndex,query]);

  useEffect(()=>{
    if(!open){
      setMenuPlacement("down");
      setMenuMaxHeight(350);
      return undefined;
    }

    const updatePlacement=()=>{
      const bounds=input.current?.getBoundingClientRect();
      if(!bounds)return;
      const visualViewport=window.visualViewport;
      const viewportHeight=Math.max(0,Number(visualViewport?.height)||window.innerHeight||0);
      const viewportOffsetTop=Number(visualViewport?.offsetTop)||0;
      const menuLimit=window.innerWidth<=767?320:350;
      const maxHeight=Math.max(120,Math.min(menuLimit,Math.floor(viewportHeight*0.48)));
      setMenuMaxHeight(maxHeight);
      setMenuPlacement(getInvoiceProductPickerMenuPlacement({
        top:bounds.top-viewportOffsetTop,
        bottom:bounds.bottom-viewportOffsetTop,
        viewportHeight,
        minimumMenuHeight:maxHeight
      }));
    };

    updatePlacement();
    window.addEventListener("resize",updatePlacement);
    window.addEventListener("scroll",updatePlacement,true);
    const visualViewport=window.visualViewport;
    visualViewport?.addEventListener("resize",updatePlacement);
    visualViewport?.addEventListener("scroll",updatePlacement);
    return()=>{
      window.removeEventListener("resize",updatePlacement);
      window.removeEventListener("scroll",updatePlacement,true);
      visualViewport?.removeEventListener("resize",updatePlacement);
      visualViewport?.removeEventListener("scroll",updatePlacement);
    };
  },[open]);

  useEffect(()=>{
    const needle=query.trim();
    if(!open||needle.length<2||!onSearch){
      setResults(null);
      setSearching(false);
      setSearchError("");
      return;
    }

    let active=true;
    const sequence=++requestSequence.current;
    const timer=window.setTimeout(async()=>{
      setSearching(true);
      setSearchError("");
      try{
        const matches=await onSearch(needle);
        if(active&&sequence===requestSequence.current){
          setResults(Array.isArray(matches)?matches:[]);
          setActiveIndex(Array.isArray(matches)&&matches.length?0:-1);
        }
      }catch(error){
        if(active&&sequence===requestSequence.current){
          setResults([]);
          setActiveIndex(-1);
          setSearchError(error.response?.data?.message||"Could not search products. Try again.");
        }
      }finally{
        if(active&&sequence===requestSequence.current)setSearching(false);
      }
    },220);

    return()=>{
      active=false;
      window.clearTimeout(timer);
    };
  },[query,open,onSearch]);

  const close=()=>{
    setOpen(false);
    setQuery("");
    setResults(null);
    setSearching(false);
    setActiveIndex(-1);
    setSearchError("");
  };

  const choose=record=>{
    onSelect?.(record||null);
    close();
  };

  const keyDown=event=>{
    const action=getInvoiceProductPickerKeyboardAction({
      key:event.key,
      open,
      activeIndex,
      optionCount:options.length
    });
    if(!action)return;
    event.preventDefault();
    if(action.type==="close")close();
    if(action.type==="open"){
      setOpen(true);
      setQuery("");
      setActiveIndex(action.activeIndex);
    }
    if(action.type==="move")setActiveIndex(action.activeIndex);
    if(action.type==="select")choose(options[action.index]);
  };

  const selectedDetails=selected?productDetails(selected):null;
  const currentValue=open?query:(selected?productName(selected):(value?"Selected product":""));

  return(
    <div className="invoice-product-picker" ref={root}>
      <div className="invoice-product-picker-input-wrap">
        <i className="bi bi-search invoice-product-picker-search-icon" aria-hidden="true"></i>
        <input
          id={id}
          ref={input}
          type="search"
          className="form-control form-entry-control invoice-product-picker-input"
          value={currentValue}
          placeholder="Search product name, code, design number or barcode"
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={id+"-list"}
          aria-activedescendant={open&&activeIndex>=0&&options[activeIndex]?id+"-option-"+activeIndex:undefined}
          aria-labelledby={id+"-label"}
          aria-describedby={describedBy}
          aria-required={required}
          required={required&&!value}
          autoComplete="off"
          disabled={disabled||readOnly}
          readOnly={readOnly}
          onFocus={()=>{
            if(!disabled&&!readOnly&&!open){
              setQuery("");
              setOpen(true);
              setActiveIndex(0);
            }
          }}
          onClick={()=>{
            if(!disabled&&!readOnly&&!open){
              setQuery("");
              setOpen(true);
              setActiveIndex(0);
            }
          }}
          onChange={event=>{
            const nextQuery=event.target.value;
            setQuery(nextQuery);
            setResults(null);
            setSearching(nextQuery.trim().length>=2);
            setActiveIndex(-1);
            setOpen(true);
            setSearchError("");
          }}
          onKeyDown={keyDown}
        />
        {Boolean(value)&&!disabled&&!readOnly&&(
          <button
            type="button"
            className="invoice-product-picker-clear"
            title="Clear selected product"
            aria-label="Clear selected product"
            onMouseDown={event=>event.preventDefault()}
            onClick={()=>{
              onSelect?.(null);
              setQuery("");
              setResults(null);
              setSearching(false);
              setSearchError("");
              setOpen(true);
              setActiveIndex(0);
              input.current?.focus();
            }}
          >
            <i className="bi bi-x-lg" aria-hidden="true"></i>
          </button>
        )}
      </div>

      {open&&(
        <div
          className={"invoice-product-picker-menu"+(menuPlacement==="up"?" is-open-up":"")}
          style={{"--invoice-product-picker-max-height":menuMaxHeight+"px"}}
        >
          {searching&&(
            <div className="invoice-product-picker-state" role="status" aria-live="polite">
              <span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Searching products…
            </div>
          )}
          <div id={id+"-list"} role="listbox" aria-label={label+" choices"}>
            {!searching&&options.map((record,index)=>{
              const optionId=String(record?.[valueField]??"");
              const selectedOption=optionId===String(value??"");
              const details=productDetails(record);
              return(
                <button
                  key={optionId}
                  id={id+"-option-"+index}
                  ref={element=>{optionRefs.current[index]=element;}}
                  type="button"
                  role="option"
                  aria-selected={selectedOption}
                  tabIndex={-1}
                  className={"invoice-product-picker-option"+(selectedOption?" is-selected":"")+(activeIndex===index?" is-active":"")}
                  onMouseDown={event=>event.preventDefault()}
                  onMouseEnter={()=>setActiveIndex(index)}
                  onClick={()=>choose(record)}
                >
                  <span className="invoice-product-picker-avatar" aria-hidden="true">
                    {productName(record).charAt(0).toUpperCase()||"P"}
                  </span>
                  <span className="invoice-product-picker-copy">
                    <strong>{productName(record)}</strong>
                    <small>{details.identifiers||"No product code or design number"}</small>
                    {details.commercial&&<small className="invoice-product-picker-commercial">{details.commercial}</small>}
                    {details.inventoryStatus&&<small className={"invoice-product-picker-stock-status is-"+details.inventoryStatusType}>{details.inventoryStatus}</small>}
                  </span>
                  {selectedOption&&<i className="bi bi-check-circle-fill text-primary" aria-hidden="true"></i>}
                </button>
              );
            })}
          </div>
          {!searching&&!options.length&&(
            <div className="invoice-product-picker-state" role="status" aria-live="polite">
              {query.trim().length===1?"Type one more character to search products."
                :query.trim().length>=2?"No matching product found. Try a product code, design number or barcode."
                :"Start typing to search, or choose a recently loaded product."}
            </div>
          )}
          {searchError&&<div className="invoice-product-picker-error" role="alert">{searchError}</div>}
        </div>
      )}

      {selected&&!open&&(
        <div className="invoice-product-picker-selected-hint">
          <i className="bi bi-check-circle-fill" aria-hidden="true"></i>
          {selectedDetails.identifiers||"Product selected"}
          {selectedDetails.commercial&&<span>{selectedDetails.commercial}</span>}
          {selectedDetails.inventoryStatus&&<span className={"invoice-product-picker-stock-status is-"+selectedDetails.inventoryStatusType}>{selectedDetails.inventoryStatus}</span>}
        </div>
      )}
      {value&&!selected&&!open&&(
        <div className="invoice-product-picker-selected-hint" role="status">
          Saved product details are unavailable. Search and select the product again.
        </div>
      )}
      {searchError&&!open&&<div className="form-text text-danger" role="alert">{searchError}</div>}
    </div>
  );
}
