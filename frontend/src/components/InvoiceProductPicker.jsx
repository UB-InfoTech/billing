import React,{useEffect,useMemo,useRef,useState} from "react";

const normalize=value=>String(value??"").trim().toLocaleLowerCase();
const productName=product=>String(product?.productName||"Unnamed product").trim();
const productDetails=product=>[
  product?.productCode?("Code "+product.productCode):"",
  product?.designNo?("Design "+product.designNo):"",
  product?.stockUnit?("Unit "+product.stockUnit):""
].filter(Boolean).join(" · ");

export default function InvoiceProductPicker({
  id,
  label="Product",
  value="",
  records=[],
  valueField="_id",
  onSearch,
  searchField="productName",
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

  const selected=useMemo(()=>(
    (Array.isArray(records)?records:[]).find(record=>
      String(record?.[valueField]??"")===String(value??"")
    )||null
  ),[records,value,valueField]);

  const options=useMemo(()=>{
    const needle=normalize(query);
    const source=needle.length>=2?(results||[]):(needle.length===0?(records||[]):[]);
    const byId=new Map();
    source.forEach(record=>{
      const key=String(record?.[valueField]??"");
      if(key)byId.set(key,record);
    });
    return [...byId.values()]
      .sort((first,second)=>productName(first).localeCompare(productName(second),undefined,{sensitivity:"base"}))
      .slice(0,10);
  },[query,results,records,valueField]);

  useEffect(()=>{
    const close=event=>{
      if(root.current&&!root.current.contains(event.target)){
        setOpen(false);
        setQuery("");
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
    setActiveIndex(-1);
    setSearchError("");
  };

  const choose=record=>{
    onSelect?.(record||null);
    close();
  };

  const keyDown=event=>{
    if(event.key==="Escape"&&open){
      event.preventDefault();
      close();
      return;
    }
    if(event.key==="ArrowDown"){
      event.preventDefault();
      if(!open){
        setOpen(true);
        setQuery("");
        setActiveIndex(options.length?0:-1);
        return;
      }
      setActiveIndex(current=>Math.min(options.length-1,current+1));
      return;
    }
    if(event.key==="ArrowUp"){
      event.preventDefault();
      if(!open){
        setOpen(true);
        setQuery("");
        setActiveIndex(options.length?options.length-1:-1);
        return;
      }
      setActiveIndex(current=>current<=0?Math.max(0,options.length-1):current-1);
      return;
    }
    if(event.key==="Enter"&&open){
      if(activeIndex>=0&&options[activeIndex]){
        event.preventDefault();
        choose(options[activeIndex]);
      }
    }
  };

  const currentValue=open?query:(selected?productName(selected):(value?"Loading selected product…":""));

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
            setQuery(event.target.value);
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
        <div className="invoice-product-picker-menu">
          <div id={id+"-list"} role="listbox" aria-label={label+" choices"}>
            {searching?(
              <div className="invoice-product-picker-state" role="status" aria-live="polite">
                <span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Searching products…
              </div>
            ):options.length?options.map((record,index)=>{
              const optionId=String(record?.[valueField]??"");
              const selectedOption=optionId===String(value??"");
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
                    <small>{productDetails(record)||"No product code or design number"}</small>
                  </span>
                  {selectedOption&&<i className="bi bi-check-circle-fill text-primary" aria-hidden="true"></i>}
                </button>
              );
            }):(
              <div className="invoice-product-picker-state" role="status" aria-live="polite">
                {query.trim().length===1?"Type one more character to search products."
                  :query.trim().length>=2?"No matching product found. Try a product code, design number or barcode."
                  :"Start typing to search, or choose a recently loaded product."}
              </div>
            )}
          </div>
          {searchError&&<div className="invoice-product-picker-error" role="alert">{searchError}</div>}
        </div>
      )}

      {selected&&!open&&(
        <div className="invoice-product-picker-selected-hint">
          <i className="bi bi-check-circle-fill" aria-hidden="true"></i>
          {productDetails(selected)||"Product selected"}
        </div>
      )}
      {searchError&&!open&&<div className="form-text text-danger" role="alert">{searchError}</div>}
    </div>
  );
}
