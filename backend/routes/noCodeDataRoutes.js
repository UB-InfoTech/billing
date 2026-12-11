const express=require("express");
const mongoose=require("mongoose");
const auth=require("../middleware/auth");
const Client=require("../models/Client");
const Product=require("../models/Product");
const Order=require("../models/Order2");
const Expense=require("../models/Expense");
const Supplier=require("../models/Supplier");
const Purchase=require("../models/Purchase");
const StockMovement=require("../models/StockMovement");
const Machine=require("../models/Machine");
const User=require("../models/User");
const Deal=require("../models/Deal");
const CreditNote=require("../models/CreditNote");
const CalendarEvent=require("../models/Calendar");
const {isNoCodeSourceSafe,buildNoCodeSourceQuery,getNoCodeSourceProjection}=require("../utils/noCodeSourcePolicy");
const {escapeRegex}=require("../utils/escapeRegex");

const router=express.Router();
const owner=req=>req.user.id;

const SOURCES={
  clients:{
    label:"Clients",
    model:Client,
    searchFields:["name","companyName","phone","gstNumber"],
    fields:[
      ["name","Client Name"],["companyName","Company Name"],["phone","Phone"],
      ["email","Email"],["address","Address"],["pinCode","Pin Code"],["stateCode","State Code"],
      ["gstNumber","GST Number"],["state","State"],["city","City"],
      ["paymentTerms","Payment Terms"],["discountRate","Discount Rate"],["accountStatus","Account Status"]
    ]
  },
  products:{
    label:"Products",
    model:Product,
    searchFields:["productName","productCode","designNo","barcode"],
    fields:[
      ["productName","Product Name"],["productCode","Product Code"],["designNo","Design No."],
      ["rate","Rate"],["quantity","Stock"],["stockUnit","Stock Unit"],["trackInventory","Inventory tracking"],["minStock","Minimum Stock"],["description","Description"],
      ["purchasePrice","Purchase Price"],["barcode","Barcode"]
    ]
  },
  orders:{
    label:"Invoices",
    model:Order,
    searchFields:["orderNumber","companyName","gstNumber","challanNumber"],
    fields:[
      ["orderNumber","Invoice No."],["companyName","Client"],["orderDate","Bill Date"],
      ["totalAmount","Total"],["paidAmount","Paid"],["dueAmount","Due"],
      ["paymentStatus","Payment Status"],["status","Status"]
    ]
  },
  deals:{
    label:"Sales opportunities",
    model:Deal,
    searchFields:["title","contactName","contactPhone","source"],
    fields:[
      ["title","Opportunity"],["contactName","Contact"],["value","Potential value"],
      ["stageKey","Sales stage"],["status","Outcome"],["probability","Win probability"],
      ["expectedCloseDate","Expected close date"],["nextAction","Next step"],
      ["nextActionAt","Next follow-up"],["source","Lead source"],["clientId","Linked customer"]
    ]
  },
  creditNotes:{
    label:"Credit Notes",
    model:CreditNote,
    searchFields:["creditNoteNumber","originalInvoiceNumber","companyName"],
    fields:[
      ["creditNoteNumber","Credit Note No."],["originalInvoiceNumber","Original invoice"],
      ["companyName","Customer"],["reason","Reason"],["creditNoteDate","Credit Note date"],
      ["status","Status"],["settlementStatus","Settlement status"],["clientId","Linked customer"],
      ["originalOrderId","Original invoice record"]
    ]
  },
  calendar:{
    label:"Calendar events",
    model:CalendarEvent,
    searchFields:["title"],
    fields:[
      ["title","Event"],["start","Starts"],["end","Ends"],["clientId","Linked customer"]
    ]
  },
  expenses:{
    label:"Expenses",
    model:Expense,
    searchFields:["title","category","subCategory","vendor","gstNo"],
    fields:[
      ["title","Title"],["category","Category"],["subCategory","Sub Category"],
      ["amount","Amount"],["paymentMethod","Payment Method"],["vendor","Vendor"],
      ["taxRate","Tax Rate"],["date","Date"]
    ]
  },
  suppliers:{
    label:"Suppliers",
    model:Supplier,
    searchFields:["name","legalName","gstin","contact.phone"],
    fields:[
      ["name","Supplier Name"],["legalName","Legal Name"],["gstin","GSTIN"],
      ["contact.person","Contact Person"],["contact.email","Email"],["contact.phone","Phone"],
      ["city","City"],["state","State"],["paymentTerms","Payment Terms"],["status","Status"]
    ]
  },
  stockMovements:{
    label:"Stock movements",
    model:StockMovement,
    searchFields:["productName","productCode","movementType","reference"],
    fields:[
      ["productName","Product"],["productCode","Product Code"],["movementType","Movement Type"],
      ["sourceType","Source"],["reference","Reference"],["unit","Unit"],
      ["quantityChange","Quantity Change"],["quantityBefore","Stock Before"],
      ["quantityAfter","Stock After"],["note","Reason"],["createdAt","Date"]
    ]
  },
  purchases:{
    label:"Purchases",
    model:Purchase,
    searchFields:["purchaseNumber","supplierName","supplierInvoiceNumber"],
    fields:[
      ["purchaseNumber","Purchase No."],["supplierName","Supplier"],
      ["supplierInvoiceNumber","Supplier Invoice No."],["purchaseDate","Purchase Date"],
      ["dueDate","Due Date"],["grandTotal","Total"],["paidAmount","Paid"],
      ["dueAmount","Due"],["status","Status"],["supplierId","Supplier Link"]
    ]
  },
  users:{
    label:"Team members",
    model:User,
    searchFields:["username","email"],
    fields:[["username","Name"],["email","Email"]]
  },
  machines:{
    label:"Machines",
    model:Machine,
    searchFields:["name"],
    fields:[["name","Machine Name"],["totalOrdersProcessed","Orders Processed"],["totalRevenueGenerated","Revenue Generated"],["downtimeHours","Downtime Hours"]]
  }
};

const cleanString=(value,max=120)=>String(value??"").trim().slice(0,max);

router.get("/sources",auth,(req,res)=>{
  res.json({
    sources:Object.entries(SOURCES).filter(([,source])=>isNoCodeSourceSafe(source.model,User)).map(([key,source])=>({
      key,
      label:source.label,
      fields:source.fields.map(([value,label])=>({value,label}))
    }))
  });
});

router.get("/:source",auth,async(req,res)=>{
  try{
    const key=cleanString(req.params.source,50);
    const source=SOURCES[key];
    if(!source)return res.status(404).json({message:"Data source not available."});

    const q=cleanString(req.query.q,100);
    const limit=Math.min(Math.max(Number(req.query.limit)||100,1),200);
    const query=buildNoCodeSourceQuery(source.model,owner(req),User);
    if(!query){
      return res.status(409).json({
        message:"This linked list is not available yet because it is not separated by business account."
      });
    }
    const visibleFields=getNoCodeSourceProjection(source,source.model);
    const rawIds=String(req.query.ids||"").trim();
    const selectedIds=rawIds
      ? [...new Set(rawIds.split(",").map(value=>value.trim()).filter(value=>mongoose.isValidObjectId(value)))].slice(0,50)
      : [];

    if(rawIds&&!selectedIds.length){
      return res.json({source:key,label:source.label,fields:source.fields.map(([value,label])=>({value,label})),records:[]});
    }
    if(selectedIds.length){
      // User records are restricted to the current user's login record.
      if(source.model===User){
        if(!selectedIds.includes(String(owner(req)))){
          return res.json({source:key,label:source.label,fields:source.fields.map(([value,label])=>({value,label})),records:[]});
        }
      }else{
        query._id={$in:selectedIds};
      }
    }

    if(q){
      const regex=new RegExp(escapeRegex(q),"i");
      const requestedSearchField=cleanString(req.query.searchField,80);
      const allowedSearchFields=new Set(source.fields.map(([field])=>field));
      const searchFields=[...new Set([
        ...(requestedSearchField&&allowedSearchFields.has(requestedSearchField)?[requestedSearchField]:[]),
        ...source.searchFields
      ])].filter(field=>visibleFields.includes(field)&&source.model.schema.path(field)?.instance==="String");
      if(searchFields.length)query.$or=searchFields.map(field=>({[field]:regex}));
      else query.$or=[{_id:{$exists:false}}];
    }

    let cursor=source.model.find(query).select(visibleFields.join(" ")).limit(limit);
    const sortField=source.searchFields.find(field=>visibleFields.includes(field)&&source.model.schema.path(field)?.instance==="String");
    if(sortField)cursor=cursor.sort({[sortField]:1});

    const records=await cursor.lean();
    return res.json({
      source:key,
      label:source.label,
      fields:source.fields.map(([value,label])=>({value,label})),
      records
    });
  }catch(error){
    return res.status(500).json({message:error.message});
  }
});

module.exports=router;
