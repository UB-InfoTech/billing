import BusinessPageHeader from "../components/BusinessPageHeader";
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {useNavigate,useSearchParams} from "react-router-dom";
import {ORDER_FORM_FIELDS,ORDER_ITEM_FIELDS,PAYMENT_FORM_FIELDS} from "../config/noCodeCatalog";
import axios from "axios";
import 'bootstrap/dist/css/bootstrap.min.css'; // Ensure Bootstrap CSS is imported
import EWayBillForm from "../components/EWayBillForm";
import ClientActivityPanel from "../components/ClientActivityPanel";
import DynamicTable from "../components/DynamicTable";
import FormConfigurator from "../components/FormConfigurator";
import InvoiceCustomerPicker from "../components/InvoiceCustomerPicker";
import ConfiguredField from "../components/ConfiguredField";
import ArithmeticInput from "../components/ArithmeticInput";
import {useFormConfiguration,applyFormulas,hydrateConfiguredValues,applyAutoFill,getFieldState,syncConfiguredCustomFields,buildConfiguredDefaults,groupFieldsBySection} from "../hooks/useFormConfiguration";
import {useNoCodeDataSources} from "../hooks/useNoCodeDataSources";
import {fetchAllProducts} from "../services/productService";
import {formatDateInput,getDateRangeBoundary} from "../utils/dateInput";
import {readPendingCustomerWalletRequest,savePendingCustomerWalletRequest,clearPendingCustomerWalletRequest,getCustomerWalletStorage,matchesPendingCustomerWalletRequest} from "../utils/customerWalletIdempotency";
import {applyInvoiceProductDefaults} from "../utils/invoiceProductDefaults";
import * as XLSX from 'xlsx';
import Report from '../components/Report';

const getInvoiceTotal = (order = {}) => {
    const roundedRevenue = Number(order.roundOffFinalRevenue);
    if (Number.isFinite(roundedRevenue) && roundedRevenue > 0) return roundedRevenue;

    const totalAmount = Number(order.totalAmount);
    if (Number.isFinite(totalAmount) && totalAmount > 0) return totalAmount;

    const finalRevenue = Number(order.finalRevenue);
    return Number.isFinite(finalRevenue) && finalRevenue > 0
        ? Math.round(finalRevenue)
        : 0;
};
import { useReactToPrint } from "react-to-print";
import {formatInvoiceItemSummary} from "../utils/invoiceItemSummary";
import {getInvoiceItemValidationIssue,getInvoiceItemLiveIssue,isUnchangedExistingRequiredValue} from "../utils/invoiceItemValidation";
import {createInvoiceItemRowKey,ensureInvoiceItemRowKeys,stripInvoiceItemRowKey} from "../utils/invoiceItemRowKeys.js";
import {moveInvoiceItemRow} from "../utils/invoiceItemOrdering.js";
import {getActiveInvoiceFormStep} from "../utils/invoiceFormStepTracking";
import {buildInvoiceReviewSummary} from "../utils/invoiceReviewSummary.js";
import {getInvoicePaymentPreview} from "../utils/invoicePaymentPreview.js";
import {getClientInvoiceDueStatus} from "../utils/clientBilling.js";
import {getInvoiceDueExportFields} from "../utils/clientBilling.js";
import {getInvoiceExportQuantitySummary} from "../utils/orderExport.js";
import {getInvoiceItemMetres} from "../utils/invoiceMeasurements.js";
import {getInvoiceFollowUpDueDate,getInvoiceFollowUpEarliestDate} from "../utils/invoiceFollowUpSchedule.js";

function Order2() {
    const navigate=useNavigate();
    const linkone = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");
    
    const [orders, setOrders] = useState([]);
    const [clients, setClients] = useState([]);
    const [clientsLoading,setClientsLoading]=useState(true);
    const [products, setProducts] = useState([]);
    const [profile, setProfile] = useState({
        headerTitle: '',
        companyName: '',
        companyAddress: '',
        phoneNumber1: '',
        phoneNumber2: '',
        gstin: '',
        pan: '',
        bankName: '',
        accountNo: '',
        branchName: '',
        ifsc: '',
        pinCode: '',
        stateCode: '',
        billNoPrefix: '',
        billNoSequence: 1,
        billNoSuffix: '',
        eWayUserName: '',
        eWayPassword: ''
    });
    const OrderBillNo=(profile.billNoPrefix||"")+profile.billNoSequence+(profile.billNoSuffix||"");
   
    const [showModal, setShowModal] = useState(false);
    const [invoiceFormStep,setInvoiceFormStep]=useState("details");
    const invoiceModalBodyRef=useRef(null);
    const [statusModal, setStatusModal] = useState(false);
    const [showPaymentModal, setShowPaymentModal] = useState(false);
    const [showEwayBillModal, setShowEwayBillModal] = useState(false);
    const [orderId, setOrderId] = useState(null);
    const [formSettingsOpen,setFormSettingsOpen]=useState(false);
    const [itemSettingsOpen,setItemSettingsOpen]=useState(false);
    const [paymentFormSettingsOpen,setPaymentFormSettingsOpen]=useState(false);
    const [tableCustomizeRequested,setTableCustomizeRequested]=useState(false);
    const [ewayCustomizeRequested,setEwayCustomizeRequested]=useState(false);
    const [searchParams,setSearchParams]=useSearchParams();
    const [crmPrefillClientId,setCrmPrefillClientId]=useState("");
    const [crmPrefillProductId,setCrmPrefillProductId]=useState("");

    const goToInvoiceFormStep=step=>{
        setInvoiceFormStep(step);
        invoiceModalBodyRef.current?.querySelector("#invoice-step-"+step)?.scrollIntoView({behavior:"smooth",block:"start"});
    };

    useEffect(()=>{
        if(!showModal)return undefined;
        const root=invoiceModalBodyRef.current;
        if(!root||typeof window.IntersectionObserver!=="function")return undefined;

        const activeSections=new Map();
        const observer=new window.IntersectionObserver(entries=>{
            entries.forEach(entry=>{
                const sectionId=entry.target?.id;
                const step=sectionId?.startsWith("invoice-step-")
                    ?sectionId.slice("invoice-step-".length)
                    :"";
                if(!["details","items","review"].includes(step))return;
                if(entry.isIntersecting)activeSections.set(step,entry);
                else activeSections.delete(step);
            });

            const nextStep=getActiveInvoiceFormStep([...activeSections.values()]);
            if(nextStep)setInvoiceFormStep(current=>current===nextStep?current:nextStep);
        },{
            root,
            rootMargin:"-12% 0px -62% 0px",
            threshold:0
        });

        ["details","items","review"].forEach(step=>{
            const section=root.querySelector("#invoice-step-"+step);
            if(section)observer.observe(section);
        });

        return()=>observer.disconnect();
    },[showModal]);






    const orderFormConfig=useFormConfiguration("orders.form",ORDER_FORM_FIELDS);
    const orderItemConfig=useFormConfiguration("orders.items",ORDER_ITEM_FIELDS);
    const paymentFormConfig=useFormConfiguration("orders.payments",PAYMENT_FORM_FIELDS);
    const emptyOrderItem=useCallback(()=>({
        ...buildConfiguredDefaults({designNumber:"",orderName:"",productId:null,hsnCode:0,qtyUnit:"PCS",quantity:0,cut:0,MTR:0,unitPrice:0,shortPcs:0,customFields:{}},orderItemConfig.fields),
        _clientRowKey:createInvoiceItemRowKey()
    }),[orderItemConfig.fields]);
    const emptyPaymentRecord=useCallback(()=>buildConfiguredDefaults({amount:"",method:"Cash",amountReference:"",paymentDate:formatDateInput(new Date()),customFields:{}},paymentFormConfig.fields),[paymentFormConfig.fields]);
    const emptyOrder=useCallback(()=>buildConfiguredDefaults({orderDate:new Date(),orderNumber:OrderBillNo,lrNo:"",challanNumber:"",Address:"",State:"",City:"",pinCode:"",stateCode:"",clientId:"",gstNumber:"",companyName:"",subOrders:[],status:"Pending",paymentTerms:"30",taxPercentage:5,discountRate:0,note:"",customFields:{}},orderFormConfig.fields),[orderFormConfig.fields,OrderBillNo]);
    const linkedOrderSources=useMemo(()=>Array.from(new Set([
        ...orderFormConfig.fields.map(field=>field.dataSource?.resource).filter(Boolean),
        ...orderItemConfig.fields.map(field=>field.dataSource?.resource).filter(Boolean),
        ...paymentFormConfig.fields.map(field=>field.dataSource?.resource).filter(Boolean)
    ])),[orderFormConfig.fields,orderItemConfig.fields,paymentFormConfig.fields]);
    const {records:linkedRecords,searchRecords:searchLinkedRecords}=useNoCodeDataSources(linkedOrderSources);

    useEffect(()=>{
        const customize=searchParams.get("customize");
        const action=searchParams.get("action");
        const clientId=searchParams.get("clientId");
        const productId=searchParams.get("productId");
        if(customize==="form")setFormSettingsOpen(true);
        if(customize==="items")setItemSettingsOpen(true);
        if(customize==="payments")setPaymentFormSettingsOpen(true);
        if(customize==="table")setTableCustomizeRequested(true);
        if(customize==="ewaybill")setEwayCustomizeRequested(true);
        if(action==="new"){
            setCrmPrefillClientId(clientId||"");
            setCrmPrefillProductId(productId||"");
            const newSubOrders=[emptyOrderItem()];
            setShowModal(true);
            setInvoiceFormStep("details");
            setEditingOrder(null);
            setInvoiceFormError("");
            setOrdersMessage("");
            setSubOrders(newSubOrders);
            setFormData({...emptyOrder(),subOrders:newSubOrders});
        }
        if(customize||action||clientId){
            searchParams.delete("customize");
            searchParams.delete("action");
            searchParams.delete("clientId");
            searchParams.delete("productId");
            setSearchParams(searchParams,{replace:true});
        }
    },[searchParams,setSearchParams,emptyOrder,emptyOrderItem]);

    useEffect(()=>{
        if(!crmPrefillClientId||!showModal||!clients.length)return;
        const client=clients.find(item=>String(item._id)===String(crmPrefillClientId));
        if(!client){
            setCrmPrefillClientId("");
            return;
        }
        setFormData(previous=>({
            ...previous,
            clientId:client._id||"",
            companyName:client.companyName||client.name||"",
            Address:client.address||"",
            State:client.state||"",
            City:client.city||"",
            pinCode:client.pinCode||"",
            stateCode:client.stateCode||"",
            gstNumber:client.gstNumber||"",
            paymentTerms:client.paymentTerms||"30",
            discountRate:client.discountRate??0
        }));
        setCrmPrefillClientId("");
    },[crmPrefillClientId,showModal,clients]);

    useEffect(()=>{
        if(!crmPrefillProductId||!showModal||!products.length)return;
        const product=products.find(item=>String(item._id)===String(crmPrefillProductId));
        if(!product){
            setInvoiceFormError("The selected product could not be found. Choose a product from the catalogue.");
            setCrmPrefillProductId("");
            return;
        }
        const firstItem=applyInvoiceProductDefaults(emptyOrderItem(),product);
        setSubOrders([firstItem]);
        setFormData(previous=>({...previous,subOrders:[firstItem]}));
        setCrmPrefillProductId("");
    },[crmPrefillProductId,showModal,products,emptyOrderItem]);


    const [editingOrder, setEditingOrder] = useState(null);
    const [viewingOrder,setViewingOrder]=useState(null);
    const [invoiceDetailPayments,setInvoiceDetailPayments]=useState([]);
    const [invoiceDetailPaymentsLoading,setInvoiceDetailPaymentsLoading]=useState(false);
    const [invoiceDetailPaymentsError,setInvoiceDetailPaymentsError]=useState("");
    const [invoiceLedger,setInvoiceLedger]=useState(null);
    const [invoiceLedgerLoading,setInvoiceLedgerLoading]=useState(false);
    const [invoiceLedgerError,setInvoiceLedgerError]=useState("");
    const [invoiceFinancialRefreshKey,setInvoiceFinancialRefreshKey]=useState(0);
    const [customerWalletAmount,setCustomerWalletAmount]=useState("");
    const [customerWalletSubmitting,setCustomerWalletSubmitting]=useState(false);
    const [customerWalletFeedback,setCustomerWalletFeedback]=useState(null);
    const customerWalletSubmittingRef=useRef(false);
    const customerWalletRequestRef=useRef(0);
    const customerWalletIdempotencyKeysRef=useRef(new Map());
    const [invoiceActivityRefreshKey,setInvoiceActivityRefreshKey]=useState(0);
    const invoiceDetailPaymentsRequestRef=useRef(0);
    const invoiceWorkspaceActionRequestRef=useRef(0);
    const invoiceViewDialogRef=useRef(null);
    const invoiceViewReturnFocusRef=useRef(null);
    const invoiceViewShouldRestoreFocusRef=useRef(false);

    const invoiceLedgerRequestRef=useRef(0);
    const [invoiceCommunicationFeedback,setInvoiceCommunicationFeedback]=useState(null);
    const [invoiceFollowUpOpen,setInvoiceFollowUpOpen]=useState(false);
    const [invoiceFollowUpDate,setInvoiceFollowUpDate]=useState(()=>getInvoiceFollowUpEarliestDate());
    const [invoiceFollowUpNote,setInvoiceFollowUpNote]=useState("");
    const [invoiceFollowUpSaving,setInvoiceFollowUpSaving]=useState(false);
    const [invoiceFollowUpFeedback,setInvoiceFollowUpFeedback]=useState(null);



    const [payments, setPayments] = useState([]);
    const [editPayment, setEditPayment] = useState(null);
    const [newPayment, setNewPayment] = useState(()=>emptyPaymentRecord());
    const [paymentSubmitting,setPaymentSubmitting]=useState(false);
    const paymentSubmittingRef=useRef(false);
    paymentSubmittingRef.current=paymentSubmitting;
    const paymentDialogRef=useRef(null);
    const paymentDialogReturnFocusRef=useRef(null);
    const [paymentFeedback,setPaymentFeedback]=useState(null);
    const [recentPaymentReceipt,setRecentPaymentReceipt]=useState(null);
    const [paymentsLoading,setPaymentsLoading]=useState(false);
    const [paymentsLoadError,setPaymentsLoadError]=useState("");
    const paymentHistoryRequestRef=useRef(0);
    const authConfig = () => ({ headers: { "x-auth-token": localStorage.getItem("token") || "" } });

    // const date = new DateObject()
    // const [editIndex, setEditIndex] = useState(null);

    const [subOrders, setSubOrders] = useState([
        { designNumber: "", orderName: "", hsnCode: 0, qtyUnit: "", quantity: 0, cut: 0, MTR: 0, unitPrice: 0, shortPcs: 0, customFields: {} }
    ]);
    const [draggedItemIndex,setDraggedItemIndex]=useState(null);
    const [dropItemIndex,setDropItemIndex]=useState(null);



    // ----------------
    // State declarations
    const [search, setSearch] = useState('');

    const loading=false;
    const [loadingOrders,setLoadingOrders]=useState(true);
    const [ordersError,setOrdersError]=useState("");
    const ordersListRequestRef=useRef(0);
    const [ordersMessage,setOrdersMessage]=useState("");
    const [ordersMessageType,setOrdersMessageType]=useState("success");
    const showOrdersMessage=(type,message)=>{setOrdersMessageType(type);setOrdersMessage(message);};
    const [invoiceFormError,setInvoiceFormError]=useState("");
    const [orderSubmitting, setOrderSubmitting] = useState(false);

    useEffect(()=>{
        if(!showModal||!orderSubmitting)return undefined;
        const preventLeaving=event=>{
            event.preventDefault();
            event.returnValue="";
        };
        window.addEventListener("beforeunload",preventLeaving);
        return ()=>window.removeEventListener("beforeunload",preventLeaving);
    },[showModal,orderSubmitting]);
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage] = useState(10);
    // const [sortConfig, setSortConfig] = useState({ key: null, direction: 'asc' });
    // const [sortKey, setSortKey] = useState('orderDate'); // default
    // const [sortKey, setSortKey] = useState('orderNumber'); // default
    const [sortKey, setSortKey] = useState('orderDate'); // default
    const [sortOrder, setSortOrder] = useState('desc'); // show the newest invoices first


    const [filters, setFilters] = useState({
        status: '',
        paymentStatus: '',
        dateRange: [],
        minTotal: '',
        maxTotal: '',
        // startDate: '01/04/2026',
        startDate: '',
        endDate: '',
    });

    //     fabricType: "Cotton",
    //     priority: "Medium",
    //     rawMaterialCost: 0,
    //     labourCost: 0,
    //     machineUsageCost: 0,
    const [formData, setFormData] = useState({
        orderDate: new Date(),
        orderNumber: "",
        lrNo: "",
        challanNumber: "",
        Address: "",
        State: "",
        City: "",
        pinCode: "",
        stateCode: "",
        clientId: "",
        gstNumber: "",
        companyName: "",
        subOrders: subOrders,

        status: "Pending",
        paymentTerms: "30",

        taxPercentage: 5,
        discountRate: 0,
        customFields: {},
    });




    const token = localStorage.getItem('token');

    const fetchOrders=useCallback(async () => {
        const requestId=++ordersListRequestRef.current;
        setLoadingOrders(true);
        setOrdersError("");
        try {
            const endpoint = `${linkone}/api/order/orders`;
            const headers = { "x-auth-token": token };
            const pageSize = 200;
            const firstResponse = await axios.get(endpoint, {
                headers,
                params: { page: 1, limit: pageSize }
            });
            if(requestId!==ordersListRequestRef.current)return;
            const allOrders = Array.isArray(firstResponse.data?.orders)
                ? [...firstResponse.data.orders]
                : [];
            const pageCount = Math.max(1, Number(firstResponse.data?.pagination?.pages) || 1);

            // The list filters, totals, export and print report operate on the
            // full invoice set. The API is paginated, so fetch remaining pages
            // in small batches instead of silently hiding invoices after page 1.
            for (let firstPage = 2; firstPage <= pageCount; firstPage += 4) {
                const pageNumbers = Array.from(
                    { length: Math.min(4, pageCount - firstPage + 1) },
                    (_, index) => firstPage + index
                );
                const pageResponses = await Promise.all(pageNumbers.map(page =>
                    axios.get(endpoint, { headers, params: { page, limit: pageSize } })
                ));
                if(requestId!==ordersListRequestRef.current)return;
                pageResponses.forEach(response => {
                    if (Array.isArray(response.data?.orders)) {
                        allOrders.push(...response.data.orders);
                    }
                });
            }

            if(requestId!==ordersListRequestRef.current)return;
            setOrders(allOrders);
        } catch (error) {
            if(requestId!==ordersListRequestRef.current)return;
            if (error.response?.data?.msg === "Token is not valid") {
                localStorage.removeItem("token");
                window.location.reload();
                return;
            }
            setOrdersError(error.response?.data?.message||"Invoices could not be loaded. Refresh the page to try again.");
            console.error("Error fetching invoices",error);
        } finally {
            if(requestId===ordersListRequestRef.current)setLoadingOrders(false);
        }
    },[linkone,token]);


    const crmInvoiceOpenRef=useRef("");
    const crmInvoiceOpenRequestRef=useRef(0);
    const openInvoiceDetails=order=>{
        const activeElement=document.activeElement;
        invoiceViewReturnFocusRef.current=activeElement&&typeof activeElement.focus==="function"
            ?activeElement
            :null;
        invoiceViewShouldRestoreFocusRef.current=true;
        setViewingOrder(order);
    };
    const closeInvoiceDetails=useCallback(({restoreFocus=true}={})=>{
        crmInvoiceOpenRequestRef.current+=1;
        invoiceDetailPaymentsRequestRef.current+=1;
        invoiceLedgerRequestRef.current+=1;
        invoiceWorkspaceActionRequestRef.current+=1;
        customerWalletRequestRef.current+=1;
        customerWalletSubmittingRef.current=false;
        setCustomerWalletSubmitting(false);
        setCustomerWalletAmount("");
        setCustomerWalletFeedback(null);
        crmInvoiceOpenRef.current="";
        if(!restoreFocus)invoiceViewShouldRestoreFocusRef.current=false;
        setViewingOrder(null);
    },[]);
    useEffect(()=>{
        const invoiceId=searchParams.get("openInvoice");
        if(!invoiceId||crmInvoiceOpenRef.current===invoiceId)return;
        crmInvoiceOpenRef.current=invoiceId;
        const requestId=++crmInvoiceOpenRequestRef.current;
        const params=new URLSearchParams(searchParams);
        params.delete("openInvoice");
        setSearchParams(params,{replace:true});
        axios.get(linkone+"/api/order/orders/"+encodeURIComponent(invoiceId),authConfig())
            .then(response=>{
                if(requestId!==crmInvoiceOpenRequestRef.current)return;
                if(response.data?.order){
                    invoiceViewReturnFocusRef.current=null;
                    invoiceViewShouldRestoreFocusRef.current=false;
                    setViewingOrder(response.data.order);
                }else{
                    crmInvoiceOpenRef.current="";
                    setOrdersError("The linked invoice could not be opened. Please try again.");
                }
            })
            .catch(error=>{
                if(requestId!==crmInvoiceOpenRequestRef.current)return;
                crmInvoiceOpenRef.current="";
                setOrdersError(error.response?.data?.message||"The linked invoice could not be opened.");
            });
    },[searchParams,setSearchParams,linkone]);

    useEffect(()=>{
        if(!viewingOrder){
            if(invoiceViewShouldRestoreFocusRef.current){
                const returnTarget=invoiceViewReturnFocusRef.current;
                if(returnTarget?.isConnected)returnTarget.focus();
            }
            invoiceViewReturnFocusRef.current=null;
            invoiceViewShouldRestoreFocusRef.current=false;
            return undefined;
        }
        if(showPaymentModal||showModal)return undefined;
        const dialog=invoiceViewDialogRef.current;
        if(!dialog)return undefined;
        const initialFocus=dialog.querySelector("[data-invoice-view-initial-focus]");
        (initialFocus||dialog).focus();
        const handleInvoiceViewKeyDown=event=>{
            if(event.key==="Escape"){
                event.preventDefault();
                event.stopPropagation();
                closeInvoiceDetails();
                return;
            }
            if(event.key!=="Tab")return;
            const focusable=Array.from(dialog.querySelectorAll(
                'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]:not([tabindex="-1"])'
            )).filter(element=>element.getClientRects().length>0&&element.getAttribute("aria-hidden")!=="true");
            if(!focusable.length){
                event.preventDefault();
                dialog.focus();
                return;
            }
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
        window.addEventListener("keydown",handleInvoiceViewKeyDown);
        return ()=>window.removeEventListener("keydown",handleInvoiceViewKeyDown);
    },[viewingOrder,showPaymentModal,showModal,closeInvoiceDetails]);

    // const fetchOrdersLength = orders.length + 1;
    // OrderBillNo = profile.billNoPrefix + billNoSequence + billNoSuffix


    const fetchProfile=useCallback(async () => {
        try {
            const response = await axios.get(`${linkone}/api/profile`, {
                headers: {
                    'x-auth-token': token
                },
            });
            setProfile(response.data);

        } catch (error) {
            console.error("Error fetching profile", error);
        }
    },[linkone,token]);

    // const OrderBillNo = profile.billNoPrefix + profile.billNoSequence + profile.billNoSuffix;

    useEffect(()=>{
        fetchProfile();
    },[fetchProfile]);

    const fetchClients=useCallback(async () => {
        setClientsLoading(true);
        try {
            const response = await axios.get(linkone+"/api/clients", {
                headers: { 'x-auth-token': token || '' }
            });
            const incoming=Array.isArray(response.data)?response.data:[];
            setClients(previous=>{
                const incomingIds=new Set(incoming.map(client=>String(client._id)));
                return [...incoming,...previous.filter(client=>!incomingIds.has(String(client._id)))];
            });
        } catch (error) {
            showOrdersMessage("warning",
                error.response?.data?.message ||
                'Customer records could not be loaded. Refresh the page and try again.'
            );
            console.error('Error fetching invoice customers', error);
        } finally {
            setClientsLoading(false);
        }
    },[linkone,token]);

    const fetchProducts=useCallback(async () => {
        try {
            const response = await fetchAllProducts();
            setProducts(Array.isArray(response.data?.products) ? response.data.products : []);
        } catch (error) {
            showOrdersMessage("warning",
                error.response?.data?.message ||
                'Product records could not be loaded. Refresh the page and try again.'
            );
            console.error('Error fetching invoice products', error);
        }
    },[]);

    useEffect(() => {
        fetchOrders();
        fetchClients();
        fetchProducts();
        // fetchSuppliers();
        // fetchMachines();

        return () => { ordersListRequestRef.current += 1; };
    },[fetchOrders,fetchClients,fetchProducts]);

    const handleSubOrderValueChange=(index,name,value,record=null,field=null)=>{
        const updatedOrders=[...subOrders];
        const current={...(updatedOrders[index]||{}),customFields:{...((updatedOrders[index]||{}).customFields||{})}};
        let next={...current,[name]:value};

        if(field?.custom)next.customFields={...next.customFields,[name]:value};
        if(field?.dataSource?.autoFill?.length)next=applyAutoFill(field,record,next);
        next=syncConfiguredCustomFields(next,orderItemConfig.fields);

        if(name==="orderName"&&!record&&!field?.custom){
            const selectedProduct=products.find(product=>product.productName===value);
            next.productId=selectedProduct?._id||null;
            if(selectedProduct){
                next.unitPrice=selectedProduct.rate||"";
                next.designNumber=selectedProduct.designNo||"";
            }
        }
        if(record&&field?.dataSource?.resource==="products"){
            next=applyInvoiceProductDefaults(next,record);
        }

        next=applyFormulas(orderItemConfig.fields,next);
        updatedOrders[index]={...next,customFields:next.customFields||{}};
        setSubOrders(updatedOrders);
        setFormData(prev=>({...prev,subOrders:updatedOrders}));
    };

    const handleInvoiceCustomerSelect=customer=>{
        const customerField=orderFormConfig.fields.find(field=>field.key==="companyName"&&!field.custom);
        setFormData(previous=>{
            const selectedId=customer?String(customer._id||""):"";
            const selectedName=customer?(customer.companyName||customer.name||""):"";
            let next={...previous,clientId:selectedId,companyName:selectedName};
            next=applyAutoFill(customerField,customer,next);
            next.clientId=selectedId;
            next.companyName=selectedName;
            return applyFormulas(orderFormConfig.fields,syncConfiguredCustomFields(next,orderFormConfig.fields));
        });
        setInvoiceFormError("");
    };

    const handleCreateInvoiceCustomer=async values=>{
        const response=await axios.post(linkone+"/api/clients",values,authConfig());
        const created=response.data?.client||response.data;
        if(!created?._id)throw new Error("The customer was saved but could not be selected. Refresh the customer list and try again.");
        setClients(previous=>[created,...previous.filter(client=>String(client._id)!==String(created._id))]);
        return created;
    };

    const handleConfiguredOrderValue=(name,value,record=null,field=null)=>{
        const currentCustomFields={...(formData.customFields||{})};
        let next={...formData,[name]:value,customFields:currentCustomFields};

        if(field?.custom)next.customFields={...currentCustomFields,[name]:value};
        if(field?.dataSource?.autoFill?.length)next=applyAutoFill(field,record,next);
        next=syncConfiguredCustomFields(next,orderFormConfig.fields);

        if(name==="companyName"&&!record&&!field?.custom){
            const selectedClient=clients.find(client=>client.companyName===value);
            if(selectedClient){
                next={...next,companyName:value,clientId:selectedClient._id||"",Address:selectedClient.address||"",State:selectedClient.state||"",City:selectedClient.city||"",pinCode:selectedClient.pinCode||"",stateCode:selectedClient.stateCode||"",gstNumber:selectedClient.gstNumber||"",paymentTerms:selectedClient.paymentTerms||"30",discountRate:selectedClient.discountRate||"0"};
            }
        }
        setFormData(applyFormulas(orderFormConfig.fields,next));
    };

    const lookupRecordId=(field,values)=>{
        const idMapping=(field?.dataSource?.autoFill||[]).find(mapping=>mapping.sourceKey==="_id");
        if(!idMapping)return undefined;
        return values?.customFields?.[idMapping.targetKey]??values?.[idMapping.targetKey];
    };
    const configuredOrderValue=field=>{
        if(field.fieldType==="reference"&&field.dataSource?.type==="lookup"){
            const id=lookupRecordId(field,formData);
            if(id!==undefined&&id!==null)return id;
        }
        if(field.custom)return formData.customFields?.[field.key]??formData[field.key]??field.defaultValue??"";
        return formData[field.key]??field.defaultValue??"";
    };
    const configuredItemValue=(item,field)=>{
        if(field.fieldType==="reference"&&field.dataSource?.type==="lookup"){
            const id=lookupRecordId(field,item);
            if(id!==undefined&&id!==null)return id;
        }
        if(field.custom)return item.customFields?.[field.key]??item[field.key]??field.defaultValue??"";
        return item[field.key]??field.defaultValue??"";
    };
    const visibleOrderFields=orderFormConfig.fields.filter(field=>field.visible!==false);
    const orderFormSections=groupFieldsBySection(visibleOrderFields);


    // const addSubOrderRow = () => {
    //     setSubOrders([
    //         ...subOrders,
    //         { designNumber: "", orderName: "", hsnCode: 0, qtyUnit: "", quantity: 0, cut: 0, MTR: 0, unitPrice: 0, shortPcs: 0 }
    //     ]);
    // };

    const addSubOrderRow = useCallback(() => {
        setSubOrders(previous=>[...previous,emptyOrderItem()]);
    },[emptyOrderItem]);

    const deleteSubOrder = (index) => {
        const updated = subOrders.filter((_, i) => i !== index);
        setSubOrders(updated);
    };

    const moveSubOrder=(fromIndex,toIndex)=>{
        const updated=moveInvoiceItemRow(subOrders,fromIndex,toIndex);
        if(updated===subOrders)return;
        setSubOrders(updated);
        setFormData(previous=>({...previous,subOrders:updated}));
    };

    const handleSubOrderDrop=(event,targetIndex)=>{
        event.preventDefault();
        const raw=event.dataTransfer?.getData("text/plain");
        const sourceIndex=raw===""||raw===undefined?draggedItemIndex:Number(raw);
        if(Number.isInteger(sourceIndex))moveSubOrder(sourceIndex,targetIndex);
        setDraggedItemIndex(null);
        setDropItemIndex(null);
    };

    // Bind '+' key only when modal is open
    useEffect(() => {
        const handleKeyPress = (e) => {
            if (showModal && (e.key === '+' || e.key === '=')) {
                e.preventDefault();
                addSubOrderRow();
            }
        };

        window.addEventListener('keydown', handleKeyPress);
        return () => window.removeEventListener('keydown', handleKeyPress);
    }, [showModal, addSubOrderRow]);

    const modalRef = useRef(null);
    const invoiceFormReturnFocusRef = useRef(null);
    const invoiceFormWasOpenRef = useRef(false);

    const closeInvoiceForm = useCallback(()=>{
        if(orderSubmitting)return;
        setShowModal(false);
        setInvoiceFormError("");
    },[orderSubmitting]);

    useEffect(()=>{
        if(!showModal){
            if(invoiceFormWasOpenRef.current){
                const returnTarget=invoiceFormReturnFocusRef.current;
                if(returnTarget?.isConnected&&typeof returnTarget.focus==="function"){
                    returnTarget.focus();
                }
            }
            invoiceFormWasOpenRef.current=false;
            invoiceFormReturnFocusRef.current=null;
            return undefined;
        }

        // Settings drawers and the E-Way Bill dialog own focus while they are open.
        if(formSettingsOpen||itemSettingsOpen||paymentFormSettingsOpen||showEwayBillModal){
            return undefined;
        }

        const dialog=modalRef.current;
        if(!dialog)return undefined;

        if(!invoiceFormWasOpenRef.current){
            invoiceFormWasOpenRef.current=true;
            const activeElement=document.activeElement;
            invoiceFormReturnFocusRef.current=activeElement&&activeElement!==document.body&&typeof activeElement.focus==="function"
                ?activeElement
                :null;
        }

        const getFocusableElements=()=>Array.from(dialog.querySelectorAll(
            'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]:not([tabindex="-1"])'
        )).filter(element=>
            element.getClientRects().length>0&&
            element.getAttribute("aria-hidden")!=="true"&&
            !element.closest("[inert]")
        );

        const focusable=getFocusableElements();
        const savingTarget=dialog.querySelector("[data-invoice-saving-focus]");
        const initialTarget=orderSubmitting
            ?savingTarget
            :dialog.querySelector("[data-invoice-form-initial-focus]");
        if(orderSubmitting&&savingTarget){
            savingTarget.focus();
        }else if(!focusable.includes(document.activeElement)){
            (initialTarget||focusable[0]||dialog).focus();
        }

        const handleInvoiceFormKeyDown=event=>{
            if(event.key==="Escape"){
                event.preventDefault();
                event.stopPropagation();
                if(!orderSubmitting)closeInvoiceForm();
                return;
            }
            if(event.key!=="Tab")return;

            const currentFocusable=getFocusableElements();
            if(!currentFocusable.length){
                event.preventDefault();
                dialog.focus();
                return;
            }
            const first=currentFocusable[0];
            const last=currentFocusable[currentFocusable.length-1];
            if(!currentFocusable.includes(document.activeElement)){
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

        document.addEventListener("keydown",handleInvoiceFormKeyDown);
        return ()=>document.removeEventListener("keydown",handleInvoiceFormKeyDown);
    },[
        showModal,orderSubmitting,formSettingsOpen,itemSettingsOpen,
        paymentFormSettingsOpen,showEwayBillModal,closeInvoiceForm
    ]);



    const orderTotals = useMemo(() => {
        const round = value => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
        const discountRate = Math.min(100, Math.max(0, Number(formData.discountRate ?? 0)));
        const taxRate = Math.min(100, Math.max(0, Number(formData.taxPercentage ?? 0)));

        const lines = subOrders.map(item => {
            const unit = item.qtyUnit || "PCS";
            const toNonNegativeNumber=value=>{
                const number=Number(value??0);
                return Number.isFinite(number)?Math.max(0,number):0;
            };
            const quantity=toNonNegativeNumber(item.quantity);
            const cut=toNonNegativeNumber(item.cut);
            const mtr=getInvoiceItemMetres(item);
            const shortQuantity=toNonNegativeNumber(item.shortPcs);
            const unitPrice=toNonNegativeNumber(item.unitPrice);
            const grossQuantity=unit==="MTR"?mtr:quantity;
            const billableQty=Math.max(0,grossQuantity-shortQuantity);

            return {
                billableQty,
                grossQuantity,
                sourceQuantity:quantity,
                cut,
                shortQuantity,
                amount:round(billableQty*unitPrice),
                unit,
            };
        });

        const subtotal = round(lines.reduce((sum, line) => sum + line.amount, 0));
        const discount = round(subtotal * discountRate / 100);
        const taxable = round(subtotal - discount);
        const tax = round(taxable * taxRate / 100);
        const shippingCharges = round(Math.max(0, Number(formData.shippingCharges || 0)));
        const otherCharges = round(Math.max(0, Number(formData.otherCharges || 0)));
        const finalRevenue = round(taxable + tax + shippingCharges + otherCharges);
        const grandTotal = Math.round(finalRevenue);
        const roundOff = round(grandTotal - finalRevenue);
        const paid = round(
            Array.isArray(formData.payments)
                ? formData.payments.reduce((sum, payment) => sum + Math.max(0, Number(payment.amount || 0)), 0)
                : Number(formData.paidAmount ?? editingOrder?.paidAmount ?? 0)
        );
        const creditApplied = Math.min(
            grandTotal,
            Math.max(0, round(Number(formData.creditAppliedAmount || editingOrder?.creditAppliedAmount || 0)))
        );
        const due = Math.max(0, round(grandTotal - paid - creditApplied));

        return { lines, subtotal, discount, taxable, taxRate, tax, shippingCharges, otherCharges, finalRevenue, grandTotal, roundOff, paid, creditApplied, due };
    }, [
        subOrders,
        formData.discountRate,
        formData.taxPercentage,
        formData.shippingCharges,
        formData.otherCharges,
        formData.payments,
        formData.paidAmount,
        formData.creditAppliedAmount,
        editingOrder?.paidAmount,
        editingOrder?.creditAppliedAmount,
    ]);

    const invoiceReviewCustomer = useMemo(
        () => clients.find(client => String(client?._id || "") === String(formData.clientId || "")) || null,
        [clients, formData.clientId]
    );
    const invoiceReviewSummary = useMemo(() => buildInvoiceReviewSummary({
        customer: invoiceReviewCustomer,
        payments: formData.payments ?? editingOrder?.payments,
        paidAmount: orderTotals.paid,
        creditAppliedAmount: orderTotals.creditApplied,
        dueAmount: orderTotals.due,
    }), [
        invoiceReviewCustomer,
        formData.payments,
        editingOrder?.payments,
        orderTotals.paid,
        orderTotals.creditApplied,
        orderTotals.due,
    ]);

    const focusInvoiceField = (fieldKey, itemIndex = null) => {
        if (!fieldKey) return;
        window.requestAnimationFrame(() => {
            const workspace = document.querySelector(".invoice-form-workspace");
            if (!workspace) return;
            const scope = itemIndex === null
                ? workspace
                : workspace.querySelectorAll(".order-config-item-row")[itemIndex];
            if (!scope) return;
            const fieldContainer = Array.from(scope.querySelectorAll(".form-config-field"))
                .find(element => element.dataset.fieldKey === String(fieldKey));
            const control = fieldContainer?.querySelector(
                'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])'
            );
            if (control) {
                fieldContainer.scrollIntoView({ behavior: "smooth", block: "center" });
                control.focus({ preventScroll: true });
            }
        });
    };

    const handleSubmit = async (e) => {
        e.preventDefault();

        setInvoiceFormError("");
        setOrdersMessage("");
        const orderValues={...formData,...(formData.customFields||{})};
        const requiredOrderFields=orderFormConfig.fields.filter(field=>{
            const state=getFieldState(field,orderValues);
            return state.visible&&state.required&&!state.disabled&&!field.formula;
        });
        const missingOrderField=requiredOrderFields.find(field=>String(configuredOrderValue(field)??"").trim()==="");
        if(missingOrderField){
            setInvoiceFormError(`Please complete “${missingOrderField.label}” before saving.`);
            focusInvoiceField(missingOrderField.key);
            return;
        }

        // A rule can make an otherwise optional item field required at runtime,
        // so evaluate all non-calculated fields rather than filtering on the saved default.
        const requiredItemFields=orderItemConfig.fields.filter(field=>!field.formula);
        const savedItemsById=new Map((editingOrder?.subOrders||[]).filter(item=>item?._id).map(item=>[String(item._id),item]));
        const getMissingRequiredItemField=item=>{
            const existingItem=item?._id?savedItemsById.get(String(item._id)):null;
            return requiredItemFields.find(field=>{
                const state=getFieldState(field,{...item,...(item.customFields||{})});
                const currentValue=configuredItemValue(item,field);
                const previousValue=field.custom
                    ?existingItem?.customFields?.[field.key]??existingItem?.[field.key]
                    :existingItem?.[field.key];
                const unchangedEmpty=isUnchangedExistingRequiredValue(currentValue,previousValue,Boolean(existingItem));
                return state.visible&&state.required&&!state.disabled
                    &&String(currentValue??"").trim()===""
                    &&!unchangedEmpty;
            });
        };
        const missingItem=subOrders.find(item=>getMissingRequiredItemField(item));
        if(missingItem){
            const missingField=getMissingRequiredItemField(missingItem);
            setInvoiceFormError(`Please complete “${missingField?.label||"the item details"}” for the item before saving.`);
            focusInvoiceField(missingField?.key, subOrders.findIndex(item => item === missingItem));
            return;
        }

        const invoiceItemIssue=getInvoiceItemValidationIssue(subOrders,[...products,...(linkedRecords.products||[])],editingOrder?.subOrders||[]);
        if(invoiceItemIssue){
            setInvoiceFormStep("items");
            goToInvoiceFormStep("items");
            setInvoiceFormError(invoiceItemIssue.message);
            focusInvoiceField(invoiceItemIssue.fieldKey,invoiceItemIssue.index);
            return;
        }

        const customOrderFields=orderFormConfig.fields.filter(field=>field.custom);
        const orderCustomFields=Object.fromEntries(customOrderFields.map(field=>[
            field.key,
            formData.customFields?.[field.key]??formData[field.key]??field.defaultValue??""
        ]));

        const cleanItems = subOrders.map(item => ({
            ...stripInvoiceItemRowKey(item),
            customFields:Object.fromEntries(orderItemConfig.fields.filter(field=>field.custom).map(field=>[
                field.key,
                item.customFields?.[field.key]??item[field.key]??field.defaultValue??""
            ])),
            quantity: Math.max(0, Number(item.quantity || 0)),
            cut: Math.max(0, Number(item.cut || 0)),
            MTR: getInvoiceItemMetres(item),
            unitPrice: Math.max(0, Number(item.unitPrice || 0)),
            shortPcs: Math.max(0, Number(item.shortPcs || 0)),
            hsnCode: item.hsnCode === "" ? 0 : Number(item.hsnCode || 0),
        }));

        if (editingOrder && !String(formData.orderNumber || "").trim()) {
            setInvoiceFormError("Invoice number is missing. Check the invoice number field.");
            focusInvoiceField("orderNumber");
            return;
        }
        if (!String(formData.companyName || "").trim() || (!editingOrder&&!String(formData.clientId||"").trim())) {
            setInvoiceFormError("Choose a saved customer, or create one from the Customer field, before saving this invoice.");
            focusInvoiceField("companyName");
            return;
        }
        if (!cleanItems.length || cleanItems.every(item => !String(item.orderName || "").trim())) {
            setInvoiceFormError("Add at least one item before saving this invoice.");
            focusInvoiceField("orderName", 0);
            return;
        }

        try {
            setOrderSubmitting(true);
            const payload = {
                ...formData,
                orderNumber: String(formData.orderNumber || "").trim(),
                companyName: String(formData.companyName || "").trim(),
                taxPercentage: Math.min(100, Math.max(0, Number(formData.taxPercentage ?? 0))),
                discountRate: Math.min(100, Math.max(0, Number(formData.discountRate ?? 0))),
                subOrders: cleanItems,
                customFields:orderCustomFields,
            };

            const wasEditing=Boolean(editingOrder);
            // New invoice numbers are reserved atomically by the backend.
            if(!wasEditing)delete payload.orderNumber;
            if (wasEditing) {
                await axios.put(
                    `${linkone}/api/order/orders/${editingOrder._id}/update`,
                    payload,
                    authConfig()
                );
            } else {
                await axios.post(
                    `${linkone}/api/order/orders/create`,
                    payload,
                    authConfig()
                );
                await fetchProfile();
            }

            setShowModal(false);
            setEditingOrder(null);
            setSubOrders([]);
            setCurrentPage(1);
            if (!wasEditing) {
                // A newly created invoice should be immediately visible, even
                // when the user had an old search or status/date filter active.
                setSearch("");
                setFilters({
                    status: "",
                    paymentStatus: "",
                    dateRange: [],
                    minTotal: "",
                    maxTotal: "",
                    startDate: "",
                    endDate: "",
                });
            }
            showOrdersMessage("success",wasEditing?"Invoice updated successfully.":"Invoice created successfully.");
            await Promise.all([fetchOrders(),fetchClients()]);
        } catch (error) {
            setInvoiceFormError(error.response?.data?.message || error.message || "We could not save this invoice. Check the details and try again.");
        } finally {
            setOrderSubmitting(false);
        }
    };

    const handleEdit = (order) => {
        setInvoiceFormError("");
        setOrdersMessage("");
        setEditingOrder(order);
        setInvoiceFormStep("details");
        const configuredOrder=buildConfiguredDefaults(hydrateConfiguredValues(order,orderFormConfig.fields),orderFormConfig.fields);
        const configuredItems=(order.subOrders||[]).map(item=>buildConfiguredDefaults(hydrateConfiguredValues(item,orderItemConfig.fields),orderItemConfig.fields));
        setSubOrders(ensureInvoiceItemRowKeys(configuredItems.map(item=>({...item,customFields:{...(item.customFields||{})}}))));
        setFormData({...configuredOrder,customFields:{...(order.customFields||{})}});
        setShowModal(true);
    };

    const handlePaymentEdit = (order) => {
        const activeElement=document.activeElement;
        paymentDialogReturnFocusRef.current=activeElement&&typeof activeElement.focus==="function"
            ?activeElement
            :null;
        setEditingOrder(order);
        setFormData(order);
        setEditPayment(null);
        setPaymentFeedback(null);
        setRecentPaymentReceipt(null);
        setPayments([]);
        setPaymentsLoadError("");
        paymentHistoryRequestRef.current += 1;
        setNewPayment(emptyPaymentRecord());
        setShowPaymentModal(true);
    };

    const submitCustomerWalletCredit=async action=>{
        const invoiceId=String(viewingOrder?._id||"");
        if(!invoiceId||!viewingClientId||customerWalletSubmittingRef.current)return;
        const storage=getCustomerWalletStorage(typeof window!=="undefined"?window:null);
        const persistedRequest=readPendingCustomerWalletRequest(storage,invoiceId);
        const memoryRequest=customerWalletIdempotencyKeysRef.current.get(invoiceId)||null;
        const pendingRequest=persistedRequest||memoryRequest;
        let amount=Math.round((Number(customerWalletAmount)+Number.EPSILON)*100)/100;
        if(pendingRequest){
            if(pendingRequest.action!==action){
                setCustomerWalletFeedback({type:"warning",message:"A previous wallet update is awaiting confirmation. Retry the same action and amount before starting a different wallet update."});
                return;
            }
            if(!customerWalletAmount.trim()){
                amount=Number(pendingRequest.amount);
                setCustomerWalletAmount(amount.toFixed(2));
            }else if(Math.abs(amount-Number(pendingRequest.amount))>0.000001){
                setCustomerWalletFeedback({type:"warning",message:"A previous wallet update is awaiting confirmation. Retry its original amount to safely confirm the result."});
                return;
            }
        }
        if(!Number.isFinite(amount)||amount<=0){
            setCustomerWalletFeedback({type:"warning",message:"Enter an amount greater than zero."});
            return;
        }
        const isPendingRetry=Boolean(pendingRequest&&matchesPendingCustomerWalletRequest(pendingRequest,action,amount));
        const availableCredit=Number(viewingClient?.creditBalance||0);
        const alreadyApplied=Number(viewingOrder?.customerCreditAppliedAmount||0);
        const maximum=action==="apply"?Math.min(availableCredit,viewingInvoiceDue):alreadyApplied;
        if(!isPendingRetry&&amount>maximum+0.000001){
            setCustomerWalletFeedback({
                type:"warning",
                message:action==="apply"
                    ?"You can apply up to "+formatInvoiceWorkspaceMoney(maximum)+" from the available wallet and remaining invoice due."
                    :"You can return up to "+formatInvoiceWorkspaceMoney(maximum)+" of the wallet credit already applied to this invoice."
            });
            return;
        }
        if(action==="apply"&&viewingOrder?.status==="Cancelled"){
            setCustomerWalletFeedback({type:"warning",message:"Cancelled invoices cannot receive customer wallet credit."});
            return;
        }

        const walletRequest=pendingRequest||{
            action,
            amount,
            requestId:globalThis.crypto?.randomUUID?.()
                ||("wallet-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,12))
        };
        customerWalletIdempotencyKeysRef.current.set(invoiceId,walletRequest);
        savePendingCustomerWalletRequest(storage,invoiceId,walletRequest);
        const walletRequestId=walletRequest.requestId;
        const requestId=++customerWalletRequestRef.current;
        customerWalletSubmittingRef.current=true;
        setCustomerWalletSubmitting(true);
        setCustomerWalletFeedback(null);
        try{
            const response=await axios.post(
                linkone+"/api/order/orders/"+encodeURIComponent(invoiceId)+"/customer-credit",
                {
                    action,
                    amount,
                    requestId:walletRequestId,
                    reason:action==="apply"
                        ?"Applied from the invoice workspace"
                        :"Returned from the invoice workspace"
                },
                authConfig()
            );
            const updatedOrder=response.data?.order;
            if(!updatedOrder)throw new Error("The invoice response was incomplete. Refresh the invoice and check its balance.");
            if(customerWalletIdempotencyKeysRef.current.get(invoiceId)?.requestId===walletRequestId){
                customerWalletIdempotencyKeysRef.current.delete(invoiceId);
            }
            clearPendingCustomerWalletRequest(storage,invoiceId,walletRequestId);
            if(requestId!==customerWalletRequestRef.current||String(viewingOrder?._id||"")!==invoiceId)return;
            setViewingOrder(updatedOrder);
            setOrders(previous=>previous.map(order=>
                String(order._id)===invoiceId?{...order,...updatedOrder}:order
            ));
            setCustomerWalletAmount("");
            setCustomerWalletFeedback({
                type:"success",
                message:action==="apply"
                    ?"Customer wallet credit applied. The invoice due and customer wallet have both been updated."
                    :"Customer wallet credit returned to the customer's available balance."
            });
            await Promise.all([
                fetchOrders(),
                fetchClients(),
                loadInvoiceLedger(invoiceId)
            ]);
        }catch(error){
            const status=Number(error.response?.status||0);
            if(status>=400&&status<500&&status!==409){
                if(customerWalletIdempotencyKeysRef.current.get(invoiceId)?.requestId===walletRequestId){
                    customerWalletIdempotencyKeysRef.current.delete(invoiceId);
                }
                clearPendingCustomerWalletRequest(storage,invoiceId,walletRequestId);
            }
            if(requestId===customerWalletRequestRef.current&&String(viewingOrder?._id||"")===invoiceId){
                setCustomerWalletFeedback({
                    type:"danger",
                    message:error.response?.data?.message||error.message||"Customer wallet credit could not be updated. Retry the same action and amount if the result is uncertain."
                });
            }
        }finally{
            if(requestId===customerWalletRequestRef.current){
                customerWalletSubmittingRef.current=false;
                setCustomerWalletSubmitting(false);
            }
        }
    };

    const handleStatusChange = async (orderId, newStatus) => {
        if (!orders.some(order => String(order._id) === String(orderId))) return;

        try {
            // The backend validates the status and records exactly one history entry.
            await axios.patch(
                `${linkone}/api/order/orders/${orderId}/upd`,
                { status: newStatus },
                authConfig()
            );
            showOrdersMessage("success","Invoice status updated successfully.");
            await fetchOrders();
        } catch (error) {
            showOrdersMessage("danger",
                error.response?.data?.message ||
                error.message ||
                "We could not update the invoice status. Please try again."
            );
        }
    };




    const fetchPayments=useCallback(async () => {
        const currentOrderId = editingOrder?._id;
        if (!currentOrderId) return false;
        const requestId = ++paymentHistoryRequestRef.current;
        setPaymentsLoading(true);
        setPaymentsLoadError("");
        try {
            const response = await axios.get(`${linkone}/api/order/orders/${currentOrderId}/payments`, {headers:{"x-auth-token":localStorage.getItem("token")||""}});
            if (requestId !== paymentHistoryRequestRef.current) return false;
            setPayments(Array.isArray(response.data) ? response.data : []);
            return true;
        } catch (error) {
            const message = error.response?.data?.message || error.message || "Unable to load payment history.";
            if (requestId === paymentHistoryRequestRef.current) {
                setPaymentsLoadError(message);
                console.error("Error fetching payments:", message);
            }
            return false;
        } finally {
            if (requestId === paymentHistoryRequestRef.current) setPaymentsLoading(false);
        }
    },[editingOrder?._id,linkone]);

    useEffect(()=>{
        if(showPaymentModal)fetchPayments();
    },[showPaymentModal,fetchPayments]);

    const closePaymentManager=useCallback(()=>{
        if(paymentSubmittingRef.current)return;
        setShowPaymentModal(false);
        setPaymentFeedback(null);
        setRecentPaymentReceipt(null);
    },[]);

    useEffect(()=>{
        if(!showPaymentModal){
            const returnTarget=paymentDialogReturnFocusRef.current;
            if(returnTarget?.isConnected)returnTarget.focus();
            paymentDialogReturnFocusRef.current=null;
            return undefined;
        }
        const dialog=paymentDialogRef.current;
        if(!dialog)return undefined;
        const initialFocus=dialog.querySelector("[data-payment-modal-initial-focus]");
        (initialFocus||dialog).focus();
        const handlePaymentModalKeyDown=event=>{
            if(event.key==="Escape"){
                event.preventDefault();
                event.stopPropagation();
                if(!paymentSubmittingRef.current)closePaymentManager();
                return;
            }
            if(event.key!=="Tab")return;
            const focusable=Array.from(dialog.querySelectorAll(
                'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex]:not([tabindex="-1"])'
            )).filter(element=>element.getClientRects().length>0&&element.getAttribute("aria-hidden")!=="true");
            if(!focusable.length){
                event.preventDefault();
                dialog.focus();
                return;
            }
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
        window.addEventListener("keydown",handlePaymentModalKeyDown);
        return ()=>window.removeEventListener("keydown",handlePaymentModalKeyDown);
    },[showPaymentModal,closePaymentManager]);



    const loadInvoiceDetailPayments=useCallback(async invoiceId=>{
        if(!invoiceId)return false;
        const requestId=++invoiceDetailPaymentsRequestRef.current;
        setInvoiceDetailPaymentsLoading(true);
        setInvoiceDetailPaymentsError("");
        setInvoiceDetailPayments([]);
        try{
            const response=await axios.get(
                linkone+"/api/order/orders/"+encodeURIComponent(invoiceId)+"/payments",
                {headers:{"x-auth-token":localStorage.getItem("token")||""}}
            );
            if(requestId!==invoiceDetailPaymentsRequestRef.current)return false;
            setInvoiceDetailPayments(Array.isArray(response.data)?response.data:[]);
            return true;
        }catch(error){
            if(requestId===invoiceDetailPaymentsRequestRef.current){
                setInvoiceDetailPaymentsError(error.response?.data?.message||"Payment history could not be loaded. Please try again.");
                setInvoiceDetailPayments([]);
            }
            return false;
        }finally{
            if(requestId===invoiceDetailPaymentsRequestRef.current)setInvoiceDetailPaymentsLoading(false);
        }
    },[linkone]);

    useEffect(()=>{
        if(!viewingOrder?._id||showPaymentModal)return;
        loadInvoiceDetailPayments(viewingOrder._id);
        return ()=>{invoiceDetailPaymentsRequestRef.current+=1;};
    },[viewingOrder?._id,showPaymentModal,loadInvoiceDetailPayments]);


    const loadInvoiceLedger=useCallback(async invoiceId=>{
        if(!invoiceId)return false;
        const requestId=++invoiceLedgerRequestRef.current;
        setInvoiceLedgerLoading(true);
        setInvoiceLedgerError("");
        setInvoiceLedger(null);
        try{
            const response=await axios.get(
                linkone+"/api/order/orders/"+encodeURIComponent(invoiceId)+"/ledger",
                {headers:{"x-auth-token":localStorage.getItem("token")||""}}
            );
            if(requestId!==invoiceLedgerRequestRef.current)return false;
            setInvoiceLedger(response.data?.ledger||null);
            return true;
        }catch(error){
            if(requestId===invoiceLedgerRequestRef.current){
                setInvoiceLedgerError(error.response?.data?.message||"Financial history could not be loaded. Please try again.");
                setInvoiceLedger(null);
            }
            return false;
        }finally{
            if(requestId===invoiceLedgerRequestRef.current)setInvoiceLedgerLoading(false);
        }
    },[linkone]);

    useEffect(()=>{
        if(!viewingOrder?._id||showPaymentModal)return;
        loadInvoiceLedger(viewingOrder._id);
        return ()=>{invoiceLedgerRequestRef.current+=1;};
    },[viewingOrder?._id,showPaymentModal,invoiceFinancialRefreshKey,loadInvoiceLedger]);

    useEffect(()=>{
        invoiceWorkspaceActionRequestRef.current+=1;
        customerWalletRequestRef.current+=1;
        customerWalletSubmittingRef.current=false;
        setCustomerWalletSubmitting(false);
        setCustomerWalletAmount("");
        setCustomerWalletFeedback(null);
        setInvoiceCommunicationFeedback(null);
        setInvoiceFollowUpFeedback(null);
        setInvoiceFollowUpOpen(false);
        setInvoiceFollowUpNote("");
        setInvoiceFollowUpDate(getInvoiceFollowUpEarliestDate());
        setInvoiceFollowUpSaving(false);
    },[viewingOrder?._id]);

    const updatePaymentField=(setter,field,value,record=null)=>{
        setter(previous=>{
            let next={
                ...previous,
                [field.key]:value,
                customFields:{...(previous.customFields||{})}
            };
            if(field.custom)next.customFields[field.key]=value;
            if(field.dataSource?.autoFill?.length)next=applyAutoFill(field,record,next);
            next=applyFormulas(paymentFormConfig.fields,next);
            return syncConfiguredCustomFields(next,paymentFormConfig.fields);
        });
    };

    const renderPaymentCustomFields=(values,setter,disabled=false)=>{
        const formValues={...(values||{}),...((values||{}).customFields||{})};
        return paymentFormConfig.fields.filter(field=>field.custom).map(field=>{
            const state=getFieldState(field,formValues);
            if(!state.visible)return null;
            return(
                <div className={`col-md-${Math.min(12,Math.max(1,Number(field.width)||6))}`} key={field.key}>
                    <ConfiguredField
                        field={field}
                        value={values?.[field.key]??values?.customFields?.[field.key]??field.defaultValue??""}
                        onChange={value=>updatePaymentField(setter,field,value)}
                        onRecordChange={record=>updatePaymentField(
                            setter,
                            field,
                            record?.[field.dataSource?.valueField||"_id"]??"",
                            record
                        )}
                        lookupRecords={field.dataSource?.resource?linkedRecords[field.dataSource.resource]||[]:[]}
                        onLookupSearch={searchLinkedRecords}
                        options={field.options||[]}
                        required={state.required}
                        readOnly={state.readOnly}
                        disabled={disabled||state.disabled}
                        help={field.helpText}
                    />
                </div>
            );
        });
    };

    const getPaymentCustomFieldError=values=>{
        const formValues={...(values||{}),...((values||{}).customFields||{})};
        const missing=paymentFormConfig.fields.filter(field=>field.custom&&!field.formula).find(field=>{
            const state=getFieldState(field,formValues);
            if(!state.visible||!state.required||state.disabled)return false;
            const value=values?.customFields?.[field.key]??values?.[field.key];
            return value===undefined||value===null||String(value).trim()==="";
        });
        return missing? `Please complete “${missing.label}” before saving the payment.`:"";
    };

    const preparedPaymentValues=values=>applyFormulas(
        paymentFormConfig.fields,
        syncConfiguredCustomFields(values,paymentFormConfig.fields)
    );

    const paymentEntryPreview=getInvoicePaymentPreview({
        dueAmount:editingOrder?.dueAmount,
        enteredAmount:newPayment.amount
    });

    const addPayment = async (orderId) => {
        const amount = Number(newPayment.amount);
        const due = Number(editingOrder?.dueAmount || 0);
        const showPaymentError = message => setPaymentFeedback({type:"danger",message});

        if(editingOrder?.status==="Cancelled"){
            showPaymentError("This invoice is cancelled. Change its status before recording another payment.");
            return;
        }

        if (!Number.isFinite(amount) || amount <= 0) {
            showPaymentError("Enter a payment amount greater than ₹0.00.");
            return;
        }
        // Keep the same cent-level limit as the API so a valid-looking
        // payment is not submitted when it exceeds the current due balance.
        if (Math.round(amount * 100) > Math.round(due * 100)) {
            showPaymentError(`Payment cannot exceed the current due balance of ₹${due.toFixed(2)}.`);
            return;
        }
        if (!newPayment.paymentDate) {
            showPaymentError("Choose the date the payment was received.");
            return;
        }
        const customFieldError=getPaymentCustomFieldError(newPayment);
        if(customFieldError){
            showPaymentError(customFieldError);
            return;
        }

        setPaymentSubmitting(true);
        setPaymentFeedback(null);
        try {
            const response = await axios.post(
                `${linkone}/api/order/orders/${orderId}/pay`,
                {
                    ...preparedPaymentValues(newPayment),
                    amount,
                    paymentDate: newPayment.paymentDate,
                },
                authConfig()
            );
            const updatedOrder=response.data?.order||editingOrder;
            const recordedPayment=response.data?.payment;
            const receiptPaymentId=recordedPayment?._id?String(recordedPayment._id):"";
            setRecentPaymentReceipt(receiptPaymentId?{
                orderId:String(updatedOrder?._id||orderId),
                paymentId:receiptPaymentId
            }:null);
            const historyLoaded = await fetchPayments();
            setEditingOrder(updatedOrder);
            if(viewingOrder&&String(viewingOrder._id)===String(updatedOrder?._id))setViewingOrder(updatedOrder);
            setInvoiceFinancialRefreshKey(current=>current+1);
            setInvoiceActivityRefreshKey(current=>current+1);
            setNewPayment(emptyPaymentRecord());
            await Promise.all([fetchOrders(),fetchClients()]);
            setPaymentFeedback(historyLoaded&&receiptPaymentId
                ? {type:"success",message:"Payment recorded successfully."}
                : {type:"warning",message:historyLoaded
                    ?"Payment was saved, but its receipt link is unavailable. Refresh payment history to continue."
                    :"Payment was recorded successfully, but payment history could not refresh. Use Refresh history to check the latest list."});
        } catch (error) {
            showPaymentError(error.response?.data?.message || error.message || "Unable to record the payment. Please try again.");
        } finally {
            setPaymentSubmitting(false);
        }
    };

    const updatePayment = async () => {
        if (!editingOrder || !editPayment) return;
        const amount=Number(editPayment.amount);
        if(!Number.isFinite(amount)||amount<=0){
            setPaymentFeedback({type:"danger",message:"Enter a payment amount greater than ₹0.00."});
            return;
        }
        if(!editPayment.paymentDate){
            setPaymentFeedback({type:"danger",message:"Choose the date the payment was received."});
            return;
        }
        const customFieldError=getPaymentCustomFieldError(editPayment);
        if(customFieldError){
            setPaymentFeedback({type:"danger",message:customFieldError});
            return;
        }
        setPaymentSubmitting(true);
        setPaymentFeedback(null);
        try {
            const response = await axios.put(
                `${linkone}/api/order/orders/${editingOrder._id}/payments/${editPayment._id}`,
                {
                    ...preparedPaymentValues(editPayment),
                    amount,
                    paymentDate: editPayment.paymentDate,
                },
                authConfig()
            );
            const historyLoaded = await fetchPayments();
            const updatedOrder=response.data?.order||editingOrder;
            setEditingOrder(updatedOrder);
            if(viewingOrder&&String(viewingOrder._id)===String(updatedOrder?._id))setViewingOrder(updatedOrder);
            setInvoiceFinancialRefreshKey(current=>current+1);
            setInvoiceActivityRefreshKey(current=>current+1);
            setEditPayment(null);
            await Promise.all([fetchOrders(),fetchClients()]);
            setPaymentFeedback(historyLoaded
                ? {type:"success",message:"Payment updated successfully."}
                : {type:"warning",message:"Payment changes were saved, but payment history could not refresh. Use Refresh history to check the latest list."});
        } catch (error) {
            setPaymentFeedback({type:"danger",message:error.response?.data?.message || error.message || "Unable to update the payment. Please try again."});
        } finally {
            setPaymentSubmitting(false);
        }
    };

    const deletePayment = async (paymentId) => {
        if (!editingOrder?._id || !paymentId) return;
        const paymentToDelete=payments.find(payment=>String(payment._id)===String(paymentId));
        const paymentDate=paymentToDelete?.paymentDate||paymentToDelete?.createdAt;
        const paymentDateLabel=paymentDate&&!Number.isNaN(new Date(paymentDate).getTime())
            ? new Date(paymentDate).toLocaleDateString("en-IN")
            : "an earlier date";
        const paymentDescription=paymentToDelete
            ? `₹${Number(paymentToDelete.amount||0).toFixed(2)} received on ${paymentDateLabel}`
            : "this payment";
        if (!window.confirm(`Delete ${paymentDescription}? The invoice's received and due amounts will be recalculated. This action cannot be undone.`)) return;

        setPaymentSubmitting(true);
        setPaymentFeedback(null);
        try {
            const response = await axios.delete(
                `${linkone}/api/order/orders/${editingOrder._id}/payments/${paymentId}`,
                authConfig()
            );
            const historyLoaded = await fetchPayments();
            const updatedOrder=response.data?.order||editingOrder;
            setEditingOrder(updatedOrder);
            if(viewingOrder&&String(viewingOrder._id)===String(updatedOrder?._id))setViewingOrder(updatedOrder);
            if(recentPaymentReceipt?.paymentId===String(paymentId))setRecentPaymentReceipt(null);
            setInvoiceFinancialRefreshKey(current=>current+1);
            setInvoiceActivityRefreshKey(current=>current+1);
            await Promise.all([fetchOrders(),fetchClients()]);
            setPaymentFeedback(historyLoaded
                ? {type:"success",message:"Payment deleted and invoice balances recalculated."}
                : {type:"warning",message:"Payment was deleted and balances recalculated, but history could not refresh. Use Refresh history to check the latest list."});
        } catch (error) {
            setPaymentFeedback({type:"danger",message:error.response?.data?.message || error.message || "Unable to delete the payment. Please try again."});
        } finally {
            setPaymentSubmitting(false);
        }
    };

    const handleDeleteOrder = async (orderId) => {
        const confirmed = window.confirm(
            "Delete this invoice? This action cannot be undone. Invoices with a pending balance or posted credit notes cannot be deleted."
        );
        if (!confirmed) return;

        setOrdersMessage("");
        try {
            await axios.delete(
                `${linkone}/api/order/orders/${orderId}/delete`,
                authConfig()
            );
            showOrdersMessage("success","Invoice deleted successfully.");
            await Promise.all([fetchOrders(),fetchClients()]);
        } catch (error) {
            showOrdersMessage("danger",
                error.response?.data?.message ||
                error.message ||
                "We could not delete this invoice. Please try again."
            );
        }
    };

    const printInvoice = async (order) => {
        const printWindow = window.open("", "_blank");
        if (!printWindow) {
            showOrdersMessage("warning","Allow pop-ups in your browser to open or print this invoice.");
            return;
        }

        const esc = (value) => String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");

        const buildFallbackInvoice = () => {
            const roundMoney = value => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
            const invoiceItems = (order.subOrders || []).map((item, index) => {
                const unit = item.qtyUnit || "PCS";
                const enteredQty = Math.max(0, Number(unit === "MTR" ? item.MTR || 0 : item.quantity || 0));
                const shortQty = Math.max(0, Number(item.shortPcs || 0));
                const billableQty = Math.max(0, enteredQty - shortQty);
                const rate = Math.max(0, Number(item.unitPrice || 0));
                return {
                    index: index + 1,
                    item,
                    unit,
                    enteredQty,
                    shortQty,
                    billableQty,
                    rate,
                    amount: roundMoney(billableQty * rate),
                };
            });
            const rows = invoiceItems.map(line =>
                `<tr><td>${line.index}</td><td>${esc(line.item.orderName)}</td><td>${esc(line.item.designNumber)}</td><td>${esc(line.item.hsnCode)}</td><td>${line.enteredQty.toFixed(2)} ${esc(line.unit)}</td><td>${line.shortQty.toFixed(2)}</td><td>${line.billableQty.toFixed(2)} ${esc(line.unit)}</td><td>${line.rate.toFixed(2)}</td><td>${line.amount.toFixed(2)}</td></tr>`
            ).join("");

            const subtotal = roundMoney(invoiceItems.reduce((sum, line) => sum + line.amount, 0));
            const discountRate = Math.min(100, Math.max(0, Number(order.discountRate || 0)));
            const storedDiscount = Number(order.discountAmount || 0);
            const discount = discountRate > 0 && storedDiscount <= 0
                ? roundMoney(subtotal * discountRate / 100)
                : roundMoney(Math.max(0, storedDiscount));
            const computedTaxable = roundMoney(Math.max(0, subtotal - discount));
            const storedTaxable = Number(order.totalCost);
            const taxable = Number.isFinite(storedTaxable) && (storedTaxable > 0 || computedTaxable === 0)
                ? roundMoney(storedTaxable)
                : computedTaxable;
            const taxRate = Math.min(100, Math.max(0, Number(order.taxPercentage || 0)));
            const storedTax = Number(order.taxAmount || 0);
            const tax = taxRate > 0 && storedTax <= 0 && taxable > 0
                ? roundMoney(taxable * taxRate / 100)
                : roundMoney(Math.max(0, storedTax));
            const finalRevenue = Number(order.finalRevenue) > 0
                ? roundMoney(order.finalRevenue)
                : roundMoney(taxable + tax);
            const grandTotal = getInvoiceTotal(order) || Math.round(finalRevenue);
            const roundOff = Math.abs(grandTotal - finalRevenue) > 0.0001
                ? roundMoney(grandTotal - finalRevenue)
                : roundMoney(order.roundOff || 0);

            return `<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${esc(order.orderNumber)}</title><style>
            body{font-family:Arial,sans-serif;padding:24px;color:#111} .wrap{max-width:1100px;margin:auto}
            .head{display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:14px}
            table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #222;padding:7px;font-size:12px}
            th{background:#f2f2f2}.right{text-align:right}.totals{display:inline-block;min-width:280px}.totals div{display:flex;justify-content:space-between;gap:24px;padding:3px 0}
            @media print{body{padding:0}}
            </style></head><body><div class="wrap"><div class="head">
            <div><h2>${esc(profile.companyName || "Company")}</h2><div>${esc(profile.companyAddress || "")}</div><div>GSTIN: ${esc(profile.gstin || "")}</div></div>
            <div><h2>INVOICE</h2><div>Invoice: <b>${esc(order.orderNumber)}</b></div><div>Date: ${new Date(order.orderDate).toLocaleDateString("en-IN")}</div><div>LR / Consignment No.: <b>${esc(order.lrNo||"")}</b></div><div>Delivery Challan: <b>${esc(order.challanNumber||"")}</b></div></div>
            </div><p><b>Bill To:</b> ${esc(order.companyName || "Customer")}</p><p>${esc(order.Address || "")}</p>
            <table><thead><tr><th>#</th><th>Item</th><th>Design</th><th>HSN</th><th>Entered Qty</th><th>Short</th><th>Billable Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${rows || '<tr><td colspan="9">No items</td></tr>'}</tbody></table>
            <div class="right" style="margin-top:18px"><div class="totals">
            <div><span>Subtotal</span><span>₹${subtotal.toFixed(2)}</span></div>
            <div><span>Discount (${discountRate.toFixed(2)}%)</span><span>- ₹${discount.toFixed(2)}</span></div>
            <div><span>Taxable amount</span><span>₹${taxable.toFixed(2)}</span></div>
            <div><span>Tax (${taxRate.toFixed(2)}%)</span><span>₹${tax.toFixed(2)}</span></div>
            <div><span>Round off</span><span>₹${roundOff.toFixed(2)}</span></div>
            <h3>Grand Total: ₹${grandTotal.toFixed(2)}</h3>
            <div><span>Paid</span><span>₹${Number(order.paidAmount || 0).toFixed(2)}</span></div>
            <div><span>Due</span><span>₹${Number(order.dueAmount || 0).toFixed(2)}</span></div>
            </div></div>
            </div></body></html>`;
        };

        printWindow.document.write("<p style='font-family:sans-serif;padding:24px'>Loading invoice...</p>");

        try {
            const response = await axios.get(
                `${linkone}/api/order/${order._id}/invoice`,
                {
                    ...authConfig(),
                    responseType: "text"
                }
            );

            printWindow.document.open();
            printWindow.document.write(response.data);
            printWindow.document.close();
            printWindow.focus();
        } catch (error) {
            console.error("Error opening invoice:", error);
            try {
                printWindow.document.open();
                printWindow.document.write(buildFallbackInvoice());
                printWindow.document.close();
                printWindow.focus();
            } catch (fallbackError) {
                console.error("Fallback invoice error:", fallbackError);
                printWindow.close();
                showOrdersMessage("danger",error.response?.data?.message || error.message || "The invoice could not be opened.");
            }
        }
    };

    const printReceipt = async (paymentId, invoiceId = editingOrder?._id) => {
        if (!invoiceId || !paymentId) return;

        const printWindow = window.open("", "_blank");
        if (!printWindow) {
            setPaymentFeedback({type:"warning",message:"Allow pop-ups in your browser to open the payment receipt."});
            return;
        }

        printWindow.document.open();
        printWindow.document.write("<p style='font-family:Arial,sans-serif;padding:24px'>Preparing receipt...</p>");
        printWindow.document.close();

        try {
            const response = await axios.get(
                `${linkone}/api/order/${invoiceId}/payments/${paymentId}/invoice`,
                { ...authConfig(), responseType: "text" }
            );
            printWindow.document.open();
            printWindow.document.write(response.data);
            printWindow.document.close();
            printWindow.focus();
        } catch (error) {
            printWindow.close();
            setPaymentFeedback({type:"danger",message:error.response?.data?.message || error.message || "Unable to open the payment receipt."});
        }
    };

    // Filtering is independent of sort order. Apply the selected sort once,
    // after filters, so pagination and the active sort indicator stay aligned.
    const sortedOrders = useMemo(() => [...orders], [orders]);

    // Filtering
    const filteredOrders = useMemo(() => {
        const selectedRangeStart = filters.dateRange.length
            ? getDateRangeBoundary(filters.dateRange[0], false)
            : null;
        const selectedRangeEnd = filters.dateRange.length > 1
            ? getDateRangeBoundary(filters.dateRange[1], true)
            : null;
        const fromDate = getDateRangeBoundary(filters.startDate, false);
        const toDate = getDateRangeBoundary(filters.endDate, true);

        const searchTerm = search.trim().toLowerCase();
        return sortedOrders.filter(order => {
            const linkedClient = clients.find(client => String(client._id) === String(order.clientId));
            // Use the invoice's saved customer name as a fallback for older or
            // unlinked invoices; the customer record may have been renamed later.
            const customerName = String(
                linkedClient?.companyName || linkedClient?.name || order.companyName || ""
            ).toLowerCase();
            const invoiceNumber = String(order.orderNumber || "").toLowerCase();
            const orderDate = new Date(order.orderDate);
            const hasValidOrderDate = !Number.isNaN(orderDate.getTime());
            return (
                (!searchTerm || customerName.includes(searchTerm) || invoiceNumber.includes(searchTerm)) &&
                (filters.status === '' || order.status === filters.status) &&
                (filters.paymentStatus === '' || (filters.paymentStatus === "Outstanding" ? Number(order.dueAmount||0)>0 : order.paymentStatus === filters.paymentStatus)) &&
                (!selectedRangeStart || (hasValidOrderDate && orderDate >= selectedRangeStart)) &&
                (!selectedRangeEnd || (hasValidOrderDate && orderDate <= selectedRangeEnd)) &&
                // (filters.minTotal === '' || order.totalCost >= parseInt(filters.minTotal)) &&
                // (filters.maxTotal === '' || order.totalCost <= parseInt(filters.maxTotal)) &&
                (!fromDate || (hasValidOrderDate && orderDate >= fromDate)) &&
                (!toDate || (hasValidOrderDate && orderDate <= toDate))
            );
        });
    }, [sortedOrders, search, filters, clients]);

    // // Handlers
    // const handleSort = (key) => {
    //     setSortConfig({
    //         key,
    //         direction: sortConfig.key === key && sortConfig.direction === 'asc' ? 'desc' : 'asc'
    //     });
    // };

    // const handleSort = (key) => {
    //     setSortConfig(prev => {
    //         const direction = prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc';
    //         return { key, direction };
    //     });
    // };

    const handleSort = (key) => {
        if (sortKey === key) {
            setSortOrder(previous => previous === 'asc' ? 'desc' : 'asc');
        } else {
            setSortKey(key);
            setSortOrder('asc');
        }
        setCurrentPage(1);
    };


    // -----------------------------
    // using    
    // const sortedData = [...filteredOrders].sort((a, b) => {

    //         // const sortedData = [...orders].sort((a, b) => {
    //         let aVal = a[sortKey];
    //         let bVal = b[sortKey];

    //         // Handle date comparison
    //         if (sortKey === 'orderDate') {
    //             aVal = new Date(aVal);
    //             bVal = new Date(bVal);
    //         }

    //         // Handle number comparison
    //         if (typeof aVal === 'number' && typeof bVal === 'number') {
    //             return sortOrder === 'asc' ? aVal - bVal : bVal - aVal;
    //         }

    //         // Default string comparison
    //         return sortOrder === 'asc'
    //             ? aVal?.toString().localeCompare(bVal?.toString())
    //             : bVal?.toString().localeCompare(aVal?.toString());
    //     });
    // ---------------
    const sortedData = [...filteredOrders].sort((a, b) => {
        let aVal = a[sortKey];
        let bVal = b[sortKey];

        // OrderNumber (natural sort: SS-1, SS-2, ..., SS-100)
        if (sortKey === 'orderNumber') {
            const orderNumberA = String(aVal ?? "");
            const orderNumberB = String(bVal ?? "");
            const numA = parseInt(orderNumberA.match(/\d+/)?.[0] ?? "0", 10);
            const numB = parseInt(orderNumberB.match(/\d+/)?.[0] ?? "0", 10);

            if (numA !== numB) {
                return sortOrder === 'asc' ? numA - numB : numB - numA;
            }

            // Keep natural ordering while safely supporting older records without an invoice number.
            return sortOrder === 'asc'
                ? orderNumberA.localeCompare(orderNumberB, undefined, { sensitivity: 'base' })
                : orderNumberB.localeCompare(orderNumberA, undefined, { sensitivity: 'base' });
        }

        // Date comparison
        if (sortKey === 'orderDate') {
            return sortOrder === 'asc'
                ? new Date(aVal) - new Date(bVal)
                : new Date(bVal) - new Date(aVal);
        }

        // Number comparison
        if (typeof aVal === 'number' && typeof bVal === 'number') {
            return sortOrder === 'asc' ? aVal - bVal : bVal - aVal;
        }

        // String (default) comparison
        const strA = aVal?.toString() ?? "";
        const strB = bVal?.toString() ?? "";
        return sortOrder === 'asc'
            ? strA.localeCompare(strB, undefined, { sensitivity: 'base' })
            : strB.localeCompare(strA, undefined, { sensitivity: 'base' });
    });


    const totalPages = Math.ceil(sortedData.length / itemsPerPage);
    const indexOfLastItem = currentPage * itemsPerPage;
    const indexOfFirstItem = indexOfLastItem - itemsPerPage;
    const currentOrders = sortedData.slice(indexOfFirstItem, indexOfLastItem);
    const pageWindowStart = Math.max(1, Math.min(currentPage - 3, totalPages - 6));
    const visiblePageNumbers = Array.from(
        { length: Math.min(7, totalPages) },
        (_, index) => pageWindowStart + index
    );

    // Deleting the last invoice on the current page can reduce the page count.
    // Keep the view on the last available page instead of showing an empty list.
    useEffect(() => {
        const lastAvailablePage = Math.max(1, totalPages);
        if (currentPage > lastAvailablePage) setCurrentPage(lastAvailablePage);
    }, [currentPage, totalPages]);

    const handleExportExcel = () => {
        // const exportData = filteredOrders.map(order => ({
        const exportData = sortedData.map(order => ({
            Bill_Date: new Date(order.orderDate).toLocaleDateString("en-IN", {
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
            }),
            Inv_No: order.orderNumber,
            Ch_No: order.challanNumber,
            Company_Name: order.companyName,
            ...getInvoiceExportQuantitySummary(order.subOrders),
            Inv_Amt: order.roundOffFinalRevenue,
            Paid_Amt: order.paidAmount,
            Due_Amt: order.dueAmount,
            // new Date(order.orderDate).toLocaleDateString("en-IN", {
            //     year: "numeric",
            //     month: "2-digit",
            //     day: "2-digit",
            //     hour: "2-digit",
            //     minute: "2-digit",
            //     second: "2-digit",
            // }),
            ...getInvoiceDueExportFields(order),

        }));
        const worksheet = XLSX.utils.json_to_sheet(exportData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Orders');
        XLSX.writeFile(workbook, 'orders_report.xlsx');
    };

    const reportRef = useRef();
    const contentRef = useRef(null);
    const reactToPrintFn = useReactToPrint({ contentRef });

    if (loading) {
        return (
            <div className="d-flex justify-content-center align-items-center" style={{ height: '100vh' }}>
                <div className="spinner-border" role="status">
                    <span className="visually-hidden">Loading...</span>
                </div>
            </div>
        );
    }

    // const handleDelete = (index) => {
    //     const updated = subOrders.filter((_, i) => i !== index);
    //     setSubOrders(updated);
    // };
    const handleDownloadEwayBill = async (ewbNo, orderId = editingOrder?._id) => {
        if (!ewbNo || !orderId) {
            showOrdersMessage("warning","Choose an invoice with an E-Way Bill number before downloading the PDF.");
            return;
        }

        try {
            const response = await axios.get(
                `${linkone}/api/ewaybill/pdf/${encodeURIComponent(ewbNo)}`,
                {
                    params: { orderId },
                    responseType: "blob",
                    headers: { "x-auth-token": localStorage.getItem("token") || "" }
                }
            );

            const blob = new Blob([response.data], { type: "application/pdf" });
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `ewaybill_${ewbNo}.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => window.URL.revokeObjectURL(url), 60000);
            showOrdersMessage("success","E-Way Bill PDF downloaded successfully.");
        } catch (err) {
            let message = err.response?.data?.message || err.message || "Unable to download the E-Way Bill PDF.";
            if (err.response?.data instanceof Blob) {
                try {
                    const body = JSON.parse(await err.response.data.text());
                    message = body.message || message;
                } catch {
                    // Keep the generic download error if the response is not JSON.
                }
            }
            console.error("Error downloading E-Way Bill PDF:", err);
            showOrdersMessage("danger","Unable to download the E-Way Bill PDF: "+message);
        }
    };
const styles = {
        pageReport: {
            '@media print': {
                body: {
                    '-webkit-print-color-adjust': 'exact',
                },
            },
        },
    };


    const hasActiveInvoiceFilters=Boolean(
        search.trim()||filters.status||filters.paymentStatus||filters.startDate||filters.endDate||
        (Array.isArray(filters.dateRange)&&filters.dateRange.length)
    );
    const clearInvoiceFilters=()=>{
        setSearch("");
        setFilters({status:"",paymentStatus:"",dateRange:[],minTotal:"",maxTotal:"",startDate:"",endDate:""});
        setCurrentPage(1);
    };

    const viewingClientId=viewingOrder?.clientId?._id||viewingOrder?.clientId||"";
    const viewingClient=clients.find(client=>String(client._id)===String(viewingClientId));
    const viewingInvoiceTotal=Math.max(0,getInvoiceTotal(viewingOrder||{}));
    const paidAmountValue=Number(viewingOrder?.paidAmount||0);
    const viewingInvoicePaid=Number.isFinite(paidAmountValue)?Math.max(0,paidAmountValue):0;
    const dueAmountValue=Number(viewingOrder?.dueAmount||0);
    const viewingInvoiceDue=Number.isFinite(dueAmountValue)?Math.max(0,dueAmountValue):0;
    const viewingInvoiceDueStatus=getClientInvoiceDueStatus({
        type:"Invoice",
        date:viewingOrder?.orderDate||viewingOrder?.createdAt,
        paymentTerms:viewingOrder?.paymentTerms,
        due:viewingInvoiceDue,
        orderStatus:viewingOrder?.status
    });
    const viewingInvoiceDueHint=viewingInvoiceDue<=0
        ?"No balance due"
        :viewingInvoiceDueStatus.isOverdue
            ?"Overdue by "+viewingInvoiceDueStatus.daysOverdue+" day"+(viewingInvoiceDueStatus.daysOverdue===1?"":"s")+
                (viewingInvoiceDueStatus.dueDate?" · Due "+viewingInvoiceDueStatus.dueDate.toLocaleDateString("en-IN",{dateStyle:"medium"}):"")
            :viewingInvoiceDueStatus.isDueToday
                ?"Due today"
                :viewingInvoiceDueStatus.dueDate
                    ?"Due "+viewingInvoiceDueStatus.dueDate.toLocaleDateString("en-IN",{dateStyle:"medium"})
                    :"";
    const viewingPaymentProgress=viewingInvoiceTotal>0
        ?Math.min(100,Math.max(0,(viewingInvoicePaid/viewingInvoiceTotal)*100))
        :0;
    const viewingPaymentStatus=viewingOrder?.paymentStatus
        ||(viewingInvoiceDue<=0?"Paid":viewingInvoicePaid>0?"Partly paid":"Unpaid");
    const invoiceDetailSummary=buildInvoiceReviewSummary({
        customer:viewingClient,
        payments:invoiceDetailPayments,
        paidAmount:viewingInvoicePaid,
        creditAppliedAmount:viewingOrder?.creditAppliedAmount,
        customerCreditAppliedAmount:viewingOrder?.customerCreditAppliedAmount,
        dueAmount:viewingInvoiceDue
    });
    const formatInvoiceWorkspaceMoney=value=>{
        const amount=Number(value||0);
        return "₹"+(Number.isFinite(amount)?amount:0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
    };

    const formatInvoiceWorkspaceDateTime=value=>{
        const date=value?new Date(value):null;
        return date&&!Number.isNaN(date.getTime())
            ?date.toLocaleString("en-IN",{dateStyle:"medium",timeStyle:"short"})
            :"Date not available";
    };
    const formatInvoiceWorkspaceDate=value=>{
        const date=value?new Date(value):null;
        return date&&!Number.isNaN(date.getTime())
            ?date.toLocaleDateString("en-IN",{dateStyle:"medium"})
            :"Date not available";
    };
    const viewingClientName=viewingClient?.companyName||viewingClient?.name||viewingOrder?.companyName||"Customer";
    const viewingPhoneDigits=String(viewingClient?.phone||"").replace(/\D/g,"");
    const viewingWhatsAppNumber=viewingPhoneDigits.length===10
        ?"91"+viewingPhoneDigits
        :viewingPhoneDigits.length===11&&viewingPhoneDigits.startsWith("0")
            ?"91"+viewingPhoneDigits.slice(1)
            :viewingPhoneDigits.length>=8&&viewingPhoneDigits.length<=15
                ?viewingPhoneDigits
                :"";
    const canSendInvoiceReminder=Boolean(viewingClientId&&viewingInvoiceDue>0&&viewingOrder?.status!=="Cancelled");
    const viewingReminderMessage="Dear "+viewingClientName+", this is a gentle reminder regarding invoice "+(viewingOrder?.orderNumber||"")+". The outstanding amount is "+formatInvoiceWorkspaceMoney(viewingInvoiceDue)+". Kindly arrange payment at your convenience. Please ignore this message if payment has already been made. Thank you.";
    const viewingReminderEmailSubject="Payment reminder — Invoice "+(viewingOrder?.orderNumber||"");
    const viewingReminderEmailBody="Dear "+viewingClientName+",\n\nThis is a gentle reminder regarding invoice "+(viewingOrder?.orderNumber||"")+", dated "+formatInvoiceWorkspaceDate(viewingOrder?.orderDate)+". The outstanding amount is "+formatInvoiceWorkspaceMoney(viewingInvoiceDue)+".\n\nKindly arrange payment at your convenience. Please ignore this email if payment has already been made.\n\nThank you.";
    const recordInvoiceContactActivity=async(type,subject,description)=>{
        if(!viewingClientId)return;
        const requestId=invoiceWorkspaceActionRequestRef.current;
        try{
            await axios.post(
                linkone+"/api/clients/"+encodeURIComponent(viewingClientId)+"/activities",
                {type,subject,description},
                authConfig()
            );
            if(requestId!==invoiceWorkspaceActionRequestRef.current)return;
            setInvoiceActivityRefreshKey(current=>current+1);
            setInvoiceCommunicationFeedback({
                type:"success",
                message:"The "+(type==="whatsapp"?"WhatsApp":"email")+" draft was opened and this action was added to the customer timeline. It has not been marked as sent."
            });
        }catch(error){
            if(requestId!==invoiceWorkspaceActionRequestRef.current)return;
            setInvoiceCommunicationFeedback({
                type:"warning",
                message:error.response?.data?.message||"The draft opened, but this contact action could not be added to the customer timeline."
            });
        }
    };
    const createInvoicePaymentFollowUp=async event=>{
        event.preventDefault();
        if(!viewingClientId||!canSendInvoiceReminder)return;
        if(!invoiceFollowUpDate){
            setInvoiceFollowUpFeedback({type:"danger",message:"Choose a date for the payment follow-up."});
            return;
        }
        const dueDate=getInvoiceFollowUpDueDate(invoiceFollowUpDate);
        if(!dueDate){
            setInvoiceFollowUpFeedback({
                type:"danger",
                message:"Choose a date whose 10:00 AM reminder time is still in the future."
            });
            return;
        }
        const requestId=invoiceWorkspaceActionRequestRef.current;
        setInvoiceFollowUpSaving(true);
        setInvoiceFollowUpFeedback(null);
        try{
            const response=await axios.post(
                linkone+"/api/clients/"+encodeURIComponent(viewingClientId)+"/activities",
                {
                    type:"follow_up",
                    automationKey:"invoice_collection_reminder",
                    subject:"Follow up on payment — Invoice "+(viewingOrder.orderNumber||""),
                    description:[
                        "Outstanding amount: "+formatInvoiceWorkspaceMoney(viewingInvoiceDue),
                        "Invoice date: "+formatInvoiceWorkspaceDate(viewingOrder.orderDate),
                        invoiceFollowUpNote.trim()
                    ].filter(Boolean).join("\n"),
                    dueAt:dueDate.toISOString(),
                    relatedOrderId:String(viewingOrder._id)
                },
                authConfig()
            );
            if(requestId!==invoiceWorkspaceActionRequestRef.current)return;
            setInvoiceActivityRefreshKey(current=>current+1);
            setInvoiceFollowUpOpen(false);
            setInvoiceFollowUpNote("");
            setInvoiceFollowUpFeedback({
                type:"success",
                message:response.data?.alreadyExists
                    ?"A payment follow-up is already scheduled for this invoice. Review it in the customer timeline."
                    :"Payment follow-up scheduled and added to the customer timeline."
            });
        }catch(error){
            if(requestId!==invoiceWorkspaceActionRequestRef.current)return;
            setInvoiceFollowUpFeedback({
                type:"danger",
                message:error.response?.data?.message||"The payment follow-up could not be saved. Please try again."
            });
        }finally{
            if(requestId===invoiceWorkspaceActionRequestRef.current)setInvoiceFollowUpSaving(false);
        }
    };

    return (
        <div className="container-fluid invoice-page py-4">

            <BusinessPageHeader
                eyebrow="SALES"
                title="Invoices"
                description="Create invoices, see what customers have paid, and follow up on amounts still due."
                className="invoice-page-heading mb-3"
            >
                <button type="button" className="btn btn-primary d-inline-flex align-items-center gap-2" onClick={() => {
                    const newSubOrders=[emptyOrderItem()];
                    const nextOrder={...emptyOrder(),subOrders:newSubOrders};
                    setShowModal(true);
                    setInvoiceFormStep("details");
                    setEditingOrder(null);
                    setInvoiceFormError("");
                    setOrdersMessage("");
                    setSubOrders(newSubOrders);
                    setFormData(nextOrder);
                }}>
                    <i className="bi bi-plus-lg"></i> New invoice
                </button>
               {/* <Link to="/bulk-payment" className="btn btn-light border d-inline-flex align-items-center gap-2">
                    <i className="bi bi-cash-stack"></i> Record a payment
                </Link>*/}
            </BusinessPageHeader>

            {ordersError&&(
                <div className="alert alert-danger d-flex flex-wrap align-items-center gap-2" role="alert">
                    <div className="flex-grow-1">
                        <div className="fw-semibold">Invoices could not be refreshed.</div>
                        <div className="small">{orders.length?"Your last loaded invoice records are still shown below.":ordersError}</div>
                    </div>
                    <button type="button" className="btn btn-outline-danger btn-sm" onClick={fetchOrders} disabled={loadingOrders}>
                        {loadingOrders?"Refreshing…":"Try again"}
                    </button>
                </div>
            )}
            {ordersMessage&&<div className={"alert alert-"+ordersMessageType+" d-flex align-items-center gap-2"} role={ordersMessageType==="danger"?"alert":"status"}><i className={"bi "+(ordersMessageType==="success"?"bi-check-circle-fill":"bi-exclamation-triangle-fill")} aria-hidden="true"></i><span>{ordersMessage}</span><button type="button" className="btn-close ms-auto" aria-label="Dismiss message" onClick={()=>setOrdersMessage("")}></button></div>}

            <div className="py-2">

            <div className="invoice-overview-cards mb-3">
                <div className="invoice-overview-card">
                    <span className="invoice-overview-icon"><i className="bi bi-receipt"></i></span>
                    <div><span className="invoice-overview-label">All invoices</span><strong>{orders.length}</strong><small>Every invoice in your records</small></div>
                </div>
                <div className="invoice-overview-card">
                    <span className="invoice-overview-icon sales"><i className="bi bi-graph-up-arrow"></i></span>
                    <div><span className="invoice-overview-label">Total invoiced</span><strong>₹{orders.reduce((sum,order)=>sum+getInvoiceTotal(order),0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong><small>Total value of your invoices</small></div>
                </div>
                <div className="invoice-overview-card">
                    <span className="invoice-overview-icon due"><i className="bi bi-hourglass-split"></i></span>
                    <div><span className="invoice-overview-label">Still to collect</span><strong>₹{orders.reduce((sum,order)=>sum+Number(order.dueAmount||0),0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}</strong><small>Money customers still owe</small></div>
                </div>
            </div>

                <div className="card p-3">
                    <section className="invoice-filter-panel mb-3" aria-label="Find invoices">
                        <div className="invoice-search-and-status">
                            <div className="invoice-search-control">
                                <label className="visually-hidden" htmlFor="invoice-search">Search invoices</label>
                                <div className="input-group">
                                    <span className="input-group-text bg-white"><i className="bi bi-search"></i></span>
                                    <input id="invoice-search" type="search" className="form-control" placeholder="Search by invoice number or customer name" value={search} onChange={event=>{setSearch(event.target.value);setCurrentPage(1);}}/>
                                    {search&&<button type="button" className="btn btn-light border" onClick={()=>{setSearch("");setCurrentPage(1);}}>Clear</button>}
                                </div>
                            </div>
                            <div className="invoice-quick-filters" role="group" aria-label="Filter invoices by payment">
                                {[
                                    ["","All invoices",orders.length],
                                    ["Outstanding","Needs payment",orders.filter(order=>Number(order.dueAmount||0)>0).length],
                                    ["Partial","Partly paid",orders.filter(order=>order.paymentStatus==="Partial").length],
                                    ["Paid","Paid",orders.filter(order=>order.paymentStatus==="Paid").length]
                                ].map(([value,label,count])=>(
                                    <button key={value||"all"} type="button" className={filters.paymentStatus===value?"active":""} onClick={()=>{setFilters(prev=>({...prev,paymentStatus:value}));setCurrentPage(1);}}>
                                        <span>{label}</span><span className="invoice-filter-count">{count}</span>
                                    </button>
                                ))}
                            </div>
                        </div>

                        <details className="filter-details mt-3">
                            <summary><i className="bi bi-funnel me-2"></i>More filters <span className="text-secondary fw-normal">(optional)</span></summary>
                            <div className="row g-2 pt-3 align-items-end">
                                <div className="col-md-4">
                                    <label className="form-label small" htmlFor="invoice-status-filter">Invoice status</label>
                                    <select id="invoice-status-filter" className="form-select" value={filters.status} onChange={event=>{setFilters(prev=>({...prev,status:event.target.value}));setCurrentPage(1);}}>
                                        <option value="">All statuses</option>
                                        <option value="Pending">Pending</option>
                                        <option value="In Process">In progress</option>
                                        <option value="Cancelled">Cancelled</option>
                                        <option value="Completed">Completed</option>
                                        <option value="Dispatched">Dispatched</option>
                                    </select>
                                </div>
                                <div className="col-md-3">
                                    <label className="form-label small" htmlFor="invoice-date-from">From date</label>
                                    <input id="invoice-date-from" type="date" className="form-control" value={filters.startDate||""} onChange={event=>{setFilters(prev=>({...prev,startDate:event.target.value}));setCurrentPage(1);}}/>
                                </div>
                                <div className="col-md-3">
                                    <label className="form-label small" htmlFor="invoice-date-to">To date</label>
                                    <input id="invoice-date-to" type="date" className="form-control" value={filters.endDate||""} onChange={event=>{setFilters(prev=>({...prev,endDate:event.target.value}));setCurrentPage(1);}}/>
                                </div>
                                <div className="col-md-2">
                                    <button type="button" className="btn btn-light border w-100" onClick={()=>{setFilters(prev=>({...prev,status:"",startDate:"",endDate:"",dateRange:[]}));setCurrentPage(1);}}>Clear status &amp; dates</button>
                                </div>
                            </div>
                        </details>

                        <div className="invoice-list-toolbar mt-3">
                            <span className="small text-secondary">{filteredOrders.length} invoice{filteredOrders.length===1?"":"s"}{hasActiveInvoiceFilters?" match your filters":" found"}</span>
                            <div className="d-flex flex-wrap gap-2">
                                {hasActiveInvoiceFilters&&<button type="button" className="btn btn-sm btn-light border" onClick={clearInvoiceFilters}>Clear filters</button>}
                                <button type="button" className="btn btn-sm btn-light border" onClick={handleExportExcel}><i className="bi bi-download me-1"></i>Export Excel</button>
                                <button type="button" className="btn btn-sm btn-light border" onClick={reactToPrintFn}><i className="bi bi-printer me-1"></i>Print report</button>
                            </div>
                            <div ref={contentRef} className="d-print-block d-none">
                                <div style={styles.pageReport}><Report ref={reportRef} data={sortedData}/></div>
                            </div>
                        </div>
                    </section>
                    {/* Table */}
                    <DynamicTable
                        tableKey="orders.list"
                        mobileCardView
                        mobilePrimaryColumnKey="orderNumber"
                        autoOpenSettings={tableCustomizeRequested}
                        rows={currentOrders}
                        loading={loadingOrders}
                        getRowKey={order=>order._id}
                        emptyText={ordersError&&!orders.length?"Invoice records could not be loaded. Try again above.":hasActiveInvoiceFilters?"No invoices match these filters. Clear the filters to see all invoices.":"No invoices yet. Select New invoice to create your first invoice."}
                        columns={[
                            {key:"__rowNumber",label:"#",visible:false,render:(_row,index)=>index+1},
                            {key:"orderDate",label:"Date",render:order=>order.orderDate?new Date(order.orderDate).toLocaleDateString("en-IN"):""},
                            {key:"orderNumber",label:"Invoice no."},
                            {key:"challanNumber",label:"Challan No",visible:false},
                            {key:"companyName",label:"Customer",render:order=>clients.find(client=>client._id===order.clientId)?.companyName||order.companyName||""},
                            {key:"status",label:"Status",render:order=>(
                                <select className="form-select form-select-sm" value={order.status||"Pending"} onChange={e=>handleStatusChange(order._id,e.target.value)}>
                                    <option value="Pending">Pending</option>
                                    <option value="In Process">In Process</option>
                                    <option value="Cancelled">Cancelled</option>
                                    <option value="Completed">Completed</option>
                                    <option value="Dispatched">Dispatched</option>
                                </select>
                            )},
                            {key:"paymentStatus",label:"Payment Status",render:order=>(
                                <span className={`badge ${order.paymentStatus==="Paid"?"bg-success":order.paymentStatus==="Partial"?"bg-warning text-dark":"bg-secondary"}`}>
                                    {order.paymentStatus||"Unpaid"}
                                </span>
                            )},
                            {key:"quantity",label:"Qty",visible:false,render:order=>(order.subOrders||[]).reduce((sum,item)=>sum+(Number(item.quantity)||0),0).toFixed(2)},
                            {key:"cut",label:"Cut",visible:false,render:order=>(order.subOrders||[]).reduce((sum,item)=>sum+(Number(item.cut)||0),0).toFixed(2)},
                            {key:"unitPrice",label:"Unit Price",visible:false,render:order=>(order.subOrders||[]).length?((order.subOrders||[]).reduce((sum,item)=>sum+(Number(item.unitPrice)||0),0)/(order.subOrders||[]).length).toFixed(2):"0.00"},
                            {key:"roundOffFinalRevenue",label:"Invoice total",render:order=>`₹${getInvoiceTotal(order).toFixed(2)}`},
                            {key:"paidAmount",label:"Paid Amount",render:order=>`₹${Number(order.paidAmount||0).toFixed(2)}`},
                            {key:"dueAmount",label:"Due Amount",render:order=>{
                                const rawDue=Number(order.dueAmount||0);
                                const due=Number.isFinite(rawDue)?Math.max(0,rawDue):0;
                                return <strong className={"invoice-mobile-due-value "+(due>0?"is-outstanding":"is-settled")}>₹{due.toFixed(2)}</strong>;
                            }},
                        ]}
                        onSort={handleSort}
                        sortKey={sortKey}
                        sortDirection={sortOrder}
                        actionColumn={{
                            label:"Actions",
                            locked:true,
                            render:order=>(
                                <div className="invoice-row-actions">
                                    <button type="button" className="btn btn-sm btn-light border" onClick={()=>openInvoiceDetails(order)} title="View invoice details">
                                        <i className="bi bi-eye me-1"></i>View
                                    </button>
                                    <button type="button" className="btn btn-sm btn-light border" onClick={()=>handleEdit(order)} title="Edit this invoice">
                                        <i className="bi bi-pencil me-1"></i>Edit
                                    </button>
                                    <button type="button" className="btn btn-sm btn-light border" onClick={()=>handlePaymentEdit(order)} title="Record a payment">
                                        <i className="bi bi-cash-stack me-1"></i>Payment
                                    </button>
                                    <button type="button" className="btn btn-sm btn-light border" onClick={()=>printInvoice(order)} title="Print invoice">
                                        <i className="bi bi-printer me-1"></i>Print
                                    </button>
                                    <details className="invoice-row-more">
                                        <summary aria-label="More invoice actions" title="More actions"><i className="bi bi-three-dots"></i></summary>
                                        <div className="invoice-row-more-menu">
                                            <button type="button" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");setEditingOrder(order);setStatusModal(true);}}>
                                                <i className="bi bi-clock-history me-2"></i>View status history
                                            </button>
                                            <button type="button" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");setShowEwayBillModal(true);setOrderId(order._id);}} disabled={Boolean(order.ewbDetails?.ewbNo)}>
                                                <i className="bi bi-truck me-2"></i>{order.ewbDetails?.ewbNo?"E-Way Bill created":"Create E-Way Bill"}
                                            </button>
                                            <button type="button" className="is-danger" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");handleDeleteOrder(order._id);}}>
                                                <i className="bi bi-trash me-2"></i>Delete invoice
                                            </button>
                                        </div>
                                    </details>
                                </div>
                            )
                        }}
                        footer={({visibleColumns,hasActions})=>{
                            const totals={
                                roundOffFinalRevenue:sortedData.reduce((sum,item)=>sum+getInvoiceTotal(item),0).toFixed(2),
                                paidAmount:sortedData.reduce((sum,item)=>sum+Number(item.paidAmount||0),0).toFixed(2),
                                dueAmount:sortedData.reduce((sum,item)=>sum+Number(item.dueAmount||0),0).toFixed(2)
                            };
                            return (
                                <tr>
                                    {visibleColumns.map((column,index)=>(
                                        <td key={column.key} className={totals[column.key]?"fw-bold":index===0?"text-end fw-bold":""}>
                                            {totals[column.key] ? "₹"+totals[column.key] : index===0 ? "Total:" : ""}
                                        </td>
                                    ))}
                                    {hasActions&&<td></td>}
                                </tr>
                            );
                        }}
                    />

                    {totalPages > 1 && (
                        <nav aria-label="Invoice pages" className="d-flex flex-wrap align-items-center justify-content-between gap-3 mt-3">
                            <div className="small text-secondary">
                                Showing {indexOfFirstItem + 1}–{Math.min(indexOfLastItem, sortedData.length)} of {sortedData.length} invoices
                            </div>
                            <ul className="pagination justify-content-center mb-0">
                                <li className={`page-item ${currentPage === 1 ? "disabled" : ""}`}>
                                    <button
                                        type="button"
                                        className="page-link"
                                        onClick={() => setCurrentPage(page => Math.max(1, page - 1))}
                                        disabled={currentPage === 1}
                                    >
                                        Previous
                                    </button>
                                </li>
                                {visiblePageNumbers.map(page => (
                                    <li key={page} className={`page-item ${currentPage === page ? "active" : ""}`}>
                                        <button
                                            type="button"
                                            className="page-link"
                                            aria-current={currentPage === page ? "page" : undefined}
                                            onClick={() => setCurrentPage(page)}
                                        >
                                            {page}
                                        </button>
                                    </li>
                                ))}
                                <li className={`page-item ${currentPage === totalPages ? "disabled" : ""}`}>
                                    <button
                                        type="button"
                                        className="page-link"
                                        onClick={() => setCurrentPage(page => Math.min(totalPages, page + 1))}
                                        disabled={currentPage === totalPages}
                                    >
                                        Next
                                    </button>
                                </li>
                            </ul>
                        </nav>
                    )}
                </div>
            </div>


            {viewingOrder&&(
                <div ref={invoiceViewDialogRef} className="modal show d-block invoice-view-backdrop" tabIndex="-1" role="dialog" aria-modal="true" aria-labelledby="invoice-view-dialog-title">
                    <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable invoice-view-dialog">
                        <div className="modal-content invoice-view-modal border-0">
                            <div className="modal-header invoice-view-toolbar">
                                <div className="invoice-view-heading">
                                    <div className="invoice-view-heading-top">
                                        <span>INVOICE WORKSPACE</span>
                                        <span className={"invoice-view-heading-status "+(viewingOrder.status==="Cancelled"?"is-cancelled":viewingOrder.status==="Completed"?"is-complete":"")}>{viewingOrder.status||"Pending"}</span>
                                    </div>
                                    <h5 className="modal-title" id="invoice-view-dialog-title">Invoice {viewingOrder.orderNumber||"Details"}</h5>
                                    <div className="invoice-view-heading-meta">
                                        <span>{viewingClient?.companyName||viewingClient?.name||viewingOrder.companyName||"Customer not linked"}</span>
                                        <span><i className="bi bi-calendar3" aria-hidden="true"></i>{viewingOrder.orderDate?formatInvoiceWorkspaceDate(viewingOrder.orderDate):"Date not available"}</span>
                                    </div>
                                </div>
                                <div className="invoice-view-toolbar-actions">
                                    <button type="button" className="btn btn-primary" onClick={()=>handlePaymentEdit(viewingOrder)} disabled={viewingOrder.status==="Cancelled"||viewingInvoiceDue<=0}>
                                        <i className="bi bi-cash-stack me-1" aria-hidden="true"></i>Record payment
                                    </button>
                                    <button type="button" className="btn btn-light border" onClick={()=>printInvoice(viewingOrder)}>
                                        <i className="bi bi-printer me-1" aria-hidden="true"></i>Print
                                    </button>
                                    <details className="invoice-view-more-actions">
                                        <summary className="btn btn-light border"><i className="bi bi-three-dots me-1" aria-hidden="true"></i>More</summary>
                                        <div className="invoice-view-more-menu">
                                            {viewingClientId&&<button type="button" onClick={()=>navigate("/clients?openClient="+encodeURIComponent(viewingClientId))}><i className="bi bi-person me-2" aria-hidden="true"></i>Open customer</button>}
                                            <button type="button" onClick={()=>navigate("/credit-notes?originalOrderId="+encodeURIComponent(viewingOrder._id))}><i className="bi bi-arrow-return-left me-2" aria-hidden="true"></i>Create Credit Note</button>
                                            <button type="button" onClick={()=>navigate("/add-expense?"+new URLSearchParams({orderId:String(viewingOrder._id),...(viewingClientId?{clientId:String(viewingClientId)}:{})}).toString())}><i className="bi bi-wallet2 me-2" aria-hidden="true"></i>Add expense</button>
                                            <button type="button" onClick={()=>{handleEdit(viewingOrder);closeInvoiceDetails({restoreFocus:false});}}><i className="bi bi-pencil me-2" aria-hidden="true"></i>Edit invoice</button>
                                        </div>
                                    </details>
                                    <button type="button" className="invoice-view-close" data-invoice-view-initial-focus="true" aria-label="Close invoice details" onClick={closeInvoiceDetails}>
                                        <i className="bi bi-x-lg" aria-hidden="true"></i>
                                    </button>
                                </div>
                            </div>
                            <div className="modal-body invoice-view-body invoice-workspace-body">
                                <div className="invoice-workspace">
                                    <section id="invoice-workspace-metrics" className="invoice-workspace-metrics" aria-label="Invoice payment summary" aria-live="polite">
                                        <div className="invoice-workspace-metric">
                                            <span>Invoice total</span>
                                            <strong>{formatInvoiceWorkspaceMoney(viewingInvoiceTotal)}</strong>
                                            <small>{viewingOrder.orderDate?"Issued "+formatInvoiceWorkspaceDate(viewingOrder.orderDate):"Invoice date not available"}</small>
                                        </div>
                                        <div className="invoice-workspace-metric is-received">
                                            <span>Received so far</span>
                                            <strong>{formatInvoiceWorkspaceMoney(viewingInvoicePaid)}</strong>
                                            <small>{viewingPaymentProgress.toFixed(0)+"% of the invoice total"}</small>
                                        </div>
                                        <div className={"invoice-workspace-metric "+(viewingInvoiceDue>0?"is-outstanding":"is-received")}>
                                            <span>Outstanding amount</span>
                                            <strong>{formatInvoiceWorkspaceMoney(viewingInvoiceDue)}</strong>
                                            <small>
                                                <span className="invoice-workspace-payment-status">{viewingPaymentStatus}</span>
                                                {viewingInvoiceDueHint&&<span className={"invoice-workspace-due-hint "+(viewingInvoiceDueStatus.isOverdue?"is-overdue":viewingInvoiceDueStatus.isDueToday?"is-due-today":"")}>{viewingInvoiceDueHint}</span>}
                                            </small>
                                        </div>
                                        <div className="invoice-workspace-metric is-credit">
                                            <span>Credit Note adjustments applied</span>
                                            <strong>{formatInvoiceWorkspaceMoney(invoiceDetailSummary.creditAppliedAmount)}</strong>
                                            <small>Reduces this invoice's due; separate from wallet credit.</small>
                                        </div>
                                    </section>

                                    <nav className="invoice-workspace-jump-nav" aria-label="Invoice sections">
                                        <a href="#invoice-workspace-metrics">Summary</a>
                                        <a href="#invoice-workspace-invoice">Invoice</a>
                                        <a href="#invoice-workspace-payments">Payments</a>
                                        <a href="#invoice-workspace-account">Customer account</a>
                                        <a href="#invoice-workspace-reminders">Reminders</a>
                                        <a href="#invoice-workspace-financial-history">Financial history</a>
                                        <a href="#invoice-workspace-activity">Customer activity</a>
                                    </nav>

                                    <div className="invoice-workspace-grid">
                                        <article id="invoice-workspace-invoice" className="invoice-view-sheet invoice-workspace-invoice">
                                            <div className="invoice-view-paper-heading invoice-workspace-document-heading">
                                                <div>
                                                    <div className="small text-secondary text-uppercase fw-semibold">BILLING INFORMATION</div>
                                                    <h2>Invoice details</h2>
                                                    <div className="small text-secondary">Customer, billing address and items</div>
                                                </div>
                                            </div>

                                            <section className="invoice-workspace-customer" aria-label="Customer details">
                                                <div>
                                                    <span>Bill to</span>
                                                    <strong>{viewingClient?.companyName||viewingClient?.name||viewingOrder.companyName||"Customer not linked"}</strong>
                                                    <small>{viewingClient?.phone||"Phone not available"}</small>
                                                    <small>{viewingClient?.email||"Email not available"}</small>
                                                </div>
                                                <div>
                                                    <span>Billing address</span>
                                                    <strong>{[viewingOrder.Address,viewingOrder.City,viewingOrder.State,viewingOrder.pinCode].filter(Boolean).join(", ")||viewingClient?.address||"Address not available"}</strong>
                                                    <small>{(viewingOrder.gstNumber||viewingClient?.gstNumber)?"GSTIN: "+(viewingOrder.gstNumber||viewingClient?.gstNumber):"GSTIN not available"}</small>
                                                </div>
                                            </section>

                                            {orderFormSections.map(section=>{
                                                const fields=section.fields.filter(field=>getFieldState(field,{...viewingOrder,...(viewingOrder.customFields||{})}).visible);
                                                if(!fields.length)return null;
                                                return (
                                                    <section className="invoice-view-section" key={section.key}>
                                                        <h6>{section.label}</h6>
                                                        <div className="row g-3">
                                                            {fields.map(field=>{
                                                                const value=field.custom
                                                                    ?viewingOrder.customFields?.[field.key]??viewingOrder[field.key]
                                                                    :viewingOrder[field.key];
                                                                const displayValue=Array.isArray(value)
                                                                    ?value.join(", ")
                                                                    :field.key==="orderDate"&&value
                                                                        ?formatInvoiceWorkspaceDate(value)
                                                                        :field.key==="paymentTerms"&&value&&value!=="Advance"
                                                                            ?String(value)+" days"
                                                                            :field.key==="discountRate"&&value!==undefined&&value!==null
                                                                                ?String(value)+"%"
                                                                                :value===null||value===undefined||value===""
                                                                                    ?"—"
                                                                                    :String(value);
                                                                return <div className={"col-12 col-sm-"+(field.width||6)} key={field.key}>
                                                                    <div className="invoice-view-field">
                                                                        <div className="invoice-view-field-label">{field.label}</div>
                                                                        <div className="invoice-view-field-value">{displayValue}</div>
                                                                    </div>
                                                                </div>;
                                                            })}
                                                        </div>
                                                    </section>
                                                );
                                            })}

                                            <section className="invoice-view-section">
                                                <h6>Items on this invoice</h6>
                                                {(viewingOrder.subOrders||[]).length===0
                                                    ?<div className="text-secondary small">No items recorded.</div>
                                                    :(viewingOrder.subOrders||[]).map((item,index)=>{
                                                        const fields=orderItemConfig.fields.filter(field=>getFieldState(field,{...item,...(item.customFields||{})}).visible).sort((a,b)=>a.order-b.order);
                                                        const itemViewSections=groupFieldsBySection(fields);
                                                        return (
                                                            <div className="invoice-view-item" key={item._id||index}>
                                                                <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap mb-2">
                                                                    <div className="invoice-view-item-title">Item {index+1}: {item.orderName||item.productName||"Item"}</div>
                                                                    {item.productId&&<button type="button" className="btn btn-sm btn-light border" onClick={()=>navigate("/products?openProduct="+encodeURIComponent(item.productId?._id||item.productId))}><i className="bi bi-box-seam me-1"></i>Open product</button>}
                                                                </div>
                                                                {itemViewSections.map(section=>(
                                                                    <section className="invoice-view-item-section" key={section.key}>
                                                                        <div className="invoice-view-field-label">{section.label}</div>
                                                                        <div className="row g-2">
                                                                            {section.fields.map(field=>{
                                                                                const value=field.custom
                                                                                    ?item.customFields?.[field.key]??item[field.key]
                                                                                    :item[field.key];
                                                                                if(value===undefined||value===null||value==="")return null;
                                                                                const displayValue=Array.isArray(value)?value.join(", "):String(value);
                                                                                return <div className={"col-12 col-md-"+(field.width||4)} key={field.key}>
                                                                                    <div className="invoice-view-field invoice-view-item-field">
                                                                                        <div className="invoice-view-field-label">{field.label}</div>
                                                                                        <div className="invoice-view-field-value">{displayValue}</div>
                                                                                    </div>
                                                                                </div>;
                                                                            })}
                                                                        </div>
                                                                    </section>
                                                                ))}
                                                            </div>
                                                        );
                                                    })
                                                }
                                            </section>
                                        </article>

                                        <aside className="invoice-workspace-sidebar">
                                            <section id="invoice-workspace-payments" className="invoice-workspace-card invoice-workspace-payments" aria-labelledby="invoice-workspace-payment-title">
                                                <div className="invoice-workspace-card-heading">
                                                    <div>
                                                        <h6 id="invoice-workspace-payment-title">Payment history</h6>
                                                        <p>All payments received against this invoice.</p>
                                                    </div>
                                                    <button type="button" className="btn btn-sm btn-light border" onClick={()=>loadInvoiceDetailPayments(viewingOrder._id)} disabled={invoiceDetailPaymentsLoading} aria-label="Refresh payment history">
                                                        <i className={"bi "+(invoiceDetailPaymentsLoading?"bi-arrow-repeat":"bi-arrow-clockwise")}></i>
                                                    </button>
                                                </div>
                                                <div className="invoice-workspace-progress">
                                                    <div className="invoice-workspace-progress-label">
                                                        <span>Paid amount</span>
                                                        <strong>{viewingPaymentProgress.toFixed(0)+"% paid"}</strong>
                                                    </div>
                                                    <div className="invoice-workspace-progress-track" role="progressbar" aria-label="Invoice payment progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(viewingPaymentProgress)}>
                                                        <span style={{width:viewingPaymentProgress+"%"}}></span>
                                                    </div>
                                                </div>
                                                {invoiceDetailPaymentsError&&(
                                                    <div className="alert alert-warning py-2 mb-2" role="alert">
                                                        <div>{invoiceDetailPaymentsError}</div>
                                                        <button type="button" className="btn btn-sm btn-outline-secondary mt-2" onClick={()=>loadInvoiceDetailPayments(viewingOrder._id)}>Try again</button>
                                                    </div>
                                                )}
                                                {!invoiceDetailPaymentsLoading&&!invoiceDetailPaymentsError&&invoiceDetailSummary.paymentAmountsMatch===false&&(
                                                    <div className="invoice-workspace-payment-warning" role="alert">
                                                        <strong>Payment history and the saved paid amount differ.</strong>
                                                        <span>
                                                            Payment entries total {formatInvoiceWorkspaceMoney(invoiceDetailSummary.paymentEntryTotal)}, while the invoice records {formatInvoiceWorkspaceMoney(invoiceDetailSummary.paidAmount)} received.
                                                            Difference: {formatInvoiceWorkspaceMoney(Math.abs(invoiceDetailSummary.paymentEntryTotal-invoiceDetailSummary.paidAmount))}.
                                                            Review Financial history before making a manual adjustment.
                                                        </span>
                                                    </div>
                                                )}
                                                {invoiceDetailPaymentsLoading?(
                                                    <div className="invoice-workspace-payment-state"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Loading payments…</div>
                                                ):invoiceDetailPaymentsError?null:!invoiceDetailPayments.length?(
                                                    <div className="invoice-workspace-payment-empty">
                                                        <i className="bi bi-cash-coin" aria-hidden="true"></i>
                                                        <strong>No payments recorded yet</strong>
                                                        <span>New payments for this invoice will appear here.</span>
                                                    </div>
                                                ):(
                                                    <div className="invoice-workspace-payment-list">
                                                        {invoiceDetailPayments.map((payment,index)=>(
                                                            <article className="invoice-workspace-payment-row" key={payment._id||index}>
                                                                <div>
                                                                    <strong>{formatInvoiceWorkspaceMoney(payment.amount)}</strong>
                                                                    <span>{[payment.method,payment.amountReference].filter(Boolean).join(" · ")||"Payment received"}</span>
                                                                    <time>{formatInvoiceWorkspaceDate(payment.paymentDate||payment.createdAt)}</time>
                                                                </div>
                                                                <button type="button" className="btn btn-sm btn-light border" onClick={()=>printReceipt(payment._id,viewingOrder._id)} disabled={!payment._id} title="Print receipt">
                                                                    <i className="bi bi-printer me-1" aria-hidden="true"></i>Receipt
                                                                </button>
                                                            </article>
                                                        ))}
                                                    </div>
                                                )}
                                                {!invoiceDetailPaymentsLoading&&!invoiceDetailPaymentsError&&(
                                                    <div className="invoice-workspace-payment-total">
                                                        <span>Total in payment history</span>
                                                        <strong>{formatInvoiceWorkspaceMoney(invoiceDetailSummary.paymentEntryTotal)}</strong>
                                                    </div>
                                                )}
                                                <button type="button" className="btn btn-primary w-100 mt-3" onClick={()=>handlePaymentEdit(viewingOrder)} disabled={viewingOrder.status==="Cancelled"||viewingInvoiceDue<=0}>
                                                    <i className="bi bi-plus-lg me-2"></i>Record a payment
                                                </button>
                                                {!invoiceDetailPaymentsLoading&&!invoiceDetailPaymentsError&&invoiceDetailPayments.length>0&&(
                                                    <button type="button" className="btn btn-light border w-100 mt-2" onClick={()=>handlePaymentEdit(viewingOrder)}>
                                                        <i className="bi bi-pencil-square me-2" aria-hidden="true"></i>Manage payments
                                                    </button>
                                                )}
                                                {viewingOrder.status==="Cancelled"&&<small className="d-block text-secondary mt-2">Cancelled invoices cannot receive payments. Existing payment records can still be reviewed.</small>}
                                                {viewingInvoiceDue<=0&&viewingOrder.status!=="Cancelled"&&<small className="d-block text-secondary mt-2">This invoice has no outstanding amount.</small>}
                                            </section>

                                            <section id="invoice-workspace-account" className="invoice-workspace-card invoice-workspace-account" aria-labelledby="invoice-workspace-account-title">
                                                <div className="invoice-workspace-card-heading">
                                                    <div>
                                                        <h6 id="invoice-workspace-account-title">Customer account</h6>
                                                        <p>Current balances across this customer's invoices.</p>
                                                    </div>
                                                    {viewingClientId&&(
                                                        <button type="button" className="btn btn-sm btn-light border" onClick={()=>navigate("/clients?openClient="+encodeURIComponent(viewingClientId))}>
                                                            <i className="bi bi-person me-1" aria-hidden="true"></i>Open account
                                                        </button>
                                                    )}
                                                </div>
                                                {viewingClient?(
                                                    <>
                                                        <div className="invoice-workspace-account-customer">{viewingClient.companyName||viewingClient.name||"Customer"}</div>
                                                        <div className="invoice-workspace-account-values">
                                                            <div>
                                                                <span>Outstanding across customer invoices</span>
                                                                <strong>{invoiceDetailSummary.customerOutstandingBalance===null?"Not available":formatInvoiceWorkspaceMoney(invoiceDetailSummary.customerOutstandingBalance)}</strong>
                                                            </div>
                                                            <div>
                                                                <span>Credit available in customer account</span>
                                                                <strong className="is-credit">{invoiceDetailSummary.customerCreditBalance===null?"Not available":formatInvoiceWorkspaceMoney(invoiceDetailSummary.customerCreditBalance)}</strong>
                                                            </div>
                                                            <div>
                                                                <span>Wallet credit applied to this invoice</span>
                                                                <strong>{formatInvoiceWorkspaceMoney(invoiceDetailSummary.customerCreditAppliedAmount)}</strong>
                                                            </div>
                                                        </div>
                                                        <p className="invoice-workspace-account-note">Available wallet credit is separate from Credit Note adjustments. Applying wallet credit reduces this invoice's due; returning it restores the customer's available balance.</p>
                                                        <div className="invoice-workspace-credit-actions">
                                                            <div className="invoice-workspace-credit-entry">
                                                                <label htmlFor="invoice-customer-wallet-amount" className="form-label">Credit amount</label>
                                                                <input
                                                                    id="invoice-customer-wallet-amount"
                                                                    className="form-control"
                                                                    type="number"
                                                                    min="0.01"
                                                                    step="0.01"
                                                                    inputMode="decimal"
                                                                    value={customerWalletAmount}
                                                                    onChange={event=>setCustomerWalletAmount(event.target.value)}
                                                                    disabled={customerWalletSubmitting}
                                                                    placeholder="0.00"
                                                                />
                                                            </div>
                                                            <div className="invoice-workspace-credit-buttons">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-success"
                                                                    onClick={()=>submitCustomerWalletCredit("apply")}
                                                                    disabled={customerWalletSubmitting||viewingOrder.status==="Cancelled"||viewingInvoiceDue<=0||invoiceDetailSummary.customerCreditBalance===null||invoiceDetailSummary.customerCreditBalance<=0}
                                                                >
                                                                    {customerWalletSubmitting?"Updating…":"Apply wallet credit"}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-outline-secondary"
                                                                    onClick={()=>submitCustomerWalletCredit("reverse")}
                                                                    disabled={customerWalletSubmitting||invoiceDetailSummary.customerCreditAppliedAmount<=0}
                                                                >
                                                                    Return to wallet
                                                                </button>
                                                            </div>
                                                        </div>
                                                        {customerWalletFeedback&&(
                                                            <div className={"alert alert-"+customerWalletFeedback.type+" py-2 mt-2 mb-0"} role="status" aria-live="polite">
                                                                {customerWalletFeedback.message}
                                                            </div>
                                                        )}
                                                    </>
                                                ):(
                                                    <div className="invoice-workspace-no-customer">
                                                        <strong>Customer account details are not available</strong>
                                                        <span>Link this invoice to a customer record to see their account balances.</span>
                                                    </div>
                                                )}
                                            </section>

                                            <section id="invoice-workspace-reminders" className="invoice-workspace-card invoice-workspace-reminders" aria-labelledby="invoice-workspace-reminder-title">
                                                <div className="invoice-workspace-card-heading">
                                                    <div>
                                                        <h6 id="invoice-workspace-reminder-title">Customer reminders</h6>
                                                        <p>Contact the customer or schedule your next collection follow-up.</p>
                                                    </div>
                                                </div>
                                                {canSendInvoiceReminder?(
                                                    <>
                                                        <div className="invoice-workspace-contact-actions">
                                                            {viewingWhatsAppNumber&&(
                                                                <a
                                                                    className="btn btn-outline-success"
                                                                    href={"https://wa.me/"+viewingWhatsAppNumber+"?text="+encodeURIComponent(viewingReminderMessage)}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    onClick={()=>recordInvoiceContactActivity("whatsapp","WhatsApp payment reminder opened","Prepared a payment reminder for invoice "+(viewingOrder.orderNumber||"")+" with an outstanding amount of "+formatInvoiceWorkspaceMoney(viewingInvoiceDue)+". The message was opened in WhatsApp and is not confirmed as sent.")}
                                                                >
                                                                    <i className="bi bi-whatsapp me-1" aria-hidden="true"></i>WhatsApp reminder
                                                                </a>
                                                            )}
                                                            {viewingClient?.email&&(
                                                                <a
                                                                    className="btn btn-light border"
                                                                    href={"mailto:"+viewingClient.email+"?subject="+encodeURIComponent(viewingReminderEmailSubject)+"&body="+encodeURIComponent(viewingReminderEmailBody)}
                                                                    onClick={()=>recordInvoiceContactActivity("email","Payment reminder email draft opened","Prepared an email reminder for invoice "+(viewingOrder.orderNumber||"")+" with an outstanding amount of "+formatInvoiceWorkspaceMoney(viewingInvoiceDue)+". The email draft was opened and is not confirmed as sent.")}
                                                                >
                                                                    <i className="bi bi-envelope me-1" aria-hidden="true"></i>Email reminder
                                                                </a>
                                                            )}
                                                        </div>
                                                        {!viewingWhatsAppNumber&&!viewingClient?.email&&(
                                                            <p className="invoice-workspace-contact-empty">Add a valid mobile number or email address to this customer's profile to send a reminder.</p>
                                                        )}
                                                        <button
                                                            type="button"
                                                            className="btn btn-light border w-100 mt-3"
                                                            onClick={()=>{setInvoiceFollowUpOpen(value=>!value);setInvoiceFollowUpFeedback(null);}}
                                                        >
                                                            <i className="bi bi-calendar2-check me-2" aria-hidden="true"></i>
                                                            {invoiceFollowUpOpen?"Close follow-up":"Schedule payment follow-up"}
                                                        </button>
                                                        {invoiceFollowUpOpen&&(
                                                            <form className="invoice-workspace-followup-form" onSubmit={createInvoicePaymentFollowUp}>
                                                                <label htmlFor="invoice-payment-followup-date" className="form-label">Remind me on</label>
                                                                <input
                                                                    id="invoice-payment-followup-date"
                                                                    type="date"
                                                                    className="form-control"
                                                                    value={invoiceFollowUpDate}
                                                                    min={getInvoiceFollowUpEarliestDate()}
                                                                    onChange={event=>setInvoiceFollowUpDate(event.target.value)}
                                                                    required
                                                                />
                                                                <label htmlFor="invoice-payment-followup-note" className="form-label mt-3">Note <span className="text-secondary fw-normal">(optional)</span></label>
                                                                <textarea
                                                                    id="invoice-payment-followup-note"
                                                                    className="form-control"
                                                                    rows={2}
                                                                    maxLength={1000}
                                                                    value={invoiceFollowUpNote}
                                                                    onChange={event=>setInvoiceFollowUpNote(event.target.value)}
                                                                    placeholder="Add a note for your next conversation..."
                                                                />
                                                                <button type="submit" className="btn btn-primary w-100 mt-3" disabled={invoiceFollowUpSaving}>
                                                                    {invoiceFollowUpSaving?<><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Saving follow-up…</>:<><i className="bi bi-check2 me-1" aria-hidden="true"></i>Save follow-up</>}
                                                                </button>
                                                            </form>
                                                        )}
                                                        {invoiceFollowUpFeedback&&(
                                                            <div className={"alert alert-"+invoiceFollowUpFeedback.type+" py-2 mt-3 mb-0"} role="status">
                                                                {invoiceFollowUpFeedback.message}
                                                            </div>
                                                        )}
                                                        {invoiceCommunicationFeedback&&(
                                                            <div className={"alert alert-"+invoiceCommunicationFeedback.type+" py-2 mt-3 mb-0"} role="status">
                                                                {invoiceCommunicationFeedback.message}
                                                            </div>
                                                        )}
                                                        <p className="invoice-workspace-reminder-note">Messages open in your own WhatsApp or email app. Nothing is sent automatically.</p>
                                                    </>
                                                ):viewingOrder.status==="Cancelled"?(
                                                    <p className="invoice-workspace-contact-empty mb-0">This invoice is cancelled. Review its status before contacting the customer about payment.</p>
                                                ):(
                                                    <p className="invoice-workspace-contact-empty mb-0">No payment is outstanding on this invoice. You can still add a note or activity in the customer timeline below.</p>
                                                )}
                                            </section>
                                        </aside>
                                    </div>


                                    <section id="invoice-workspace-financial-history" className="invoice-workspace-financial-history" aria-labelledby="invoice-financial-history-title">
                                        <div className="invoice-workspace-ledger-heading">
                                            <div>
                                                <h6 id="invoice-financial-history-title">Financial history</h6>
                                                <p>See when the bill changed, payments were updated, and Credit Notes affected the balance.</p>
                                            </div>
                                            <div className="invoice-workspace-ledger-balance">
                                                <span>Balance from history</span>
                                                <strong>{invoiceLedger?.summary?formatInvoiceWorkspaceMoney(invoiceLedger.summary.ledgerBalance):"—"}</strong>
                                            </div>
                                        </div>

                                        {invoiceLedgerLoading?(
                                            <div className="invoice-workspace-ledger-state">
                                                <span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>
                                                Loading financial history…
                                            </div>
                                        ):invoiceLedgerError?(
                                            <div className="alert alert-warning py-2 mb-0" role="alert">
                                                <div>{invoiceLedgerError}</div>
                                                <button type="button" className="btn btn-sm btn-outline-secondary mt-2" onClick={()=>loadInvoiceLedger(viewingOrder._id)}>Try again</button>
                                            </div>
                                        ):(
                                            <>
                                                {invoiceLedger?.warnings?.length>0&&(
                                                    <div className="invoice-workspace-ledger-warnings" role="note">
                                                        <strong>History notes</strong>
                                                        {invoiceLedger.warnings.map((warning,index)=><p key={index}>{warning}</p>)}
                                                    </div>
                                                )}
                                                <div className="invoice-workspace-ledger-table">
                                                    <div className="invoice-workspace-ledger-columns" aria-hidden="true">
                                                        <span>Activity</span>
                                                        <div><span>Increase</span><span>Decrease</span><span>Balance</span></div>
                                                    </div>
                                                    <div className="invoice-workspace-ledger-list">
                                                    {(invoiceLedger?.transactions||[]).map((transaction,index)=>{
                                                        const titles={
                                                            Invoice:"Invoice created",
                                                            "Invoice adjustment":"Invoice amount changed",
                                                            Payment:"Payment received",
                                                            "Payment adjustment":"Payment changed",
                                                            "Payment reversal":"Payment removed",
                                                            "Credit Note":"Credit Note activity"
                                                        };
                                                        return (
                                                            <article className="invoice-workspace-ledger-row" key={transaction.sequence??index}>
                                                                <div className="invoice-workspace-ledger-main">
                                                                    <time>{formatInvoiceWorkspaceDateTime(transaction.date)}</time>
                                                                    <strong>{titles[transaction.type]||transaction.type}</strong>
                                                                    <span>{transaction.description||"Financial record updated"}{transaction.reference?" · "+transaction.reference:""}</span>
                                                                    {transaction.reconstructed&&<small>Earlier value reconstructed from saved records</small>}
                                                                </div>
                                                                <div className="invoice-workspace-ledger-values">
                                                                    <div className="is-increase">
                                                                        <span>Increase</span>
                                                                        <strong>{Number(transaction.debit||0)>0?formatInvoiceWorkspaceMoney(transaction.debit):"—"}</strong>
                                                                    </div>
                                                                    <div className="is-decrease">
                                                                        <span>Decrease</span>
                                                                        <strong>{Number(transaction.credit||0)>0?formatInvoiceWorkspaceMoney(transaction.credit):"—"}</strong>
                                                                    </div>
                                                                    <div className="is-balance">
                                                                        <span>Balance</span>
                                                                        <strong>{formatInvoiceWorkspaceMoney(transaction.balanceAfter)}</strong>
                                                                    </div>
                                                                </div>
                                                            </article>
                                                        );
                                                    })}
                                                    </div>
                                                </div>
                                                {!invoiceLedger?.transactions?.length&&(
                                                    <div className="invoice-workspace-ledger-empty">No financial events are available for this invoice yet.</div>
                                                )}
                                                {invoiceLedger?.summary&&(
                                                    <div className="invoice-workspace-ledger-summary">
                                                        <span>Current saved outstanding: <strong>{formatInvoiceWorkspaceMoney(invoiceLedger.summary.savedDueAmount)}</strong></span>
                                                        <span className={invoiceLedger.summary.reconcilesWithSavedDue?"is-reconciled":"is-unreconciled"}>
                                                            {invoiceLedger.summary.reconcilesWithSavedDue?"History matches the saved balance":"History and saved balance differ"}
                                                        </span>
                                                    </div>
                                                )}
                                                <p className="invoice-workspace-ledger-footnote">“Added” increases the amount due. “Reduced” decreases it. Refunds and customer-account credit are described in the Credit Note entry but do not reduce this invoice's balance.</p>
                                            </>
                                        )}
                                    </section>

                                    <section id="invoice-workspace-activity" className="invoice-workspace-activity" aria-label="Customer activity">
                                        {viewingClientId
                                            ?<ClientActivityPanel key={String(viewingClientId)+":"+String(viewingOrder._id)+":"+invoiceActivityRefreshKey} clientId={viewingClientId} apiBase={linkone}/>
                                            :<div className="invoice-workspace-card invoice-workspace-no-customer">
                                                <strong>Customer activity is unavailable</strong>
                                                <span>This invoice is not linked to a customer record yet.</span>
                                            </div>
                                        }
                                    </section>
                                </div>
                            </div>
                            <div className="modal-footer invoice-view-footer">
                                <span className="small text-secondary">Amounts shown are the saved invoice and payment records.</span>
                                <button type="button" className="btn btn-light border" onClick={closeInvoiceDetails}>Close</button>
                                <button type="button" className="btn btn-primary" onClick={()=>printInvoice(viewingOrder)}><i className="bi bi-printer me-2"></i>Print invoice</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {showModal && (
                <div ref={modalRef} className="modal show d-block invoice-modal-backdrop" tabIndex="-1" role="dialog" aria-modal="true" aria-labelledby="invoice-modal-title">
                    <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable invoice-a4-dialog">
                        <div className="modal-content invoice-create-modal border-0" aria-busy={orderSubmitting} inert={orderSubmitting}>
                            <div className="modal-header invoice-create-header p-4">
                                <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 w-100">
                                    <div className="d-flex align-items-center gap-2">
                                        <div>
                                            <div className="small text-primary text-uppercase fw-semibold mb-1">INVOICE</div>
                                            <h5 id="invoice-modal-title" className="modal-title fw-bold mb-1">
                                                {editingOrder ? "Edit invoice" : "Create an invoice"}
                                            </h5>
                                            <div className="small text-secondary">Fill in the invoice details, add the items sold, then review the total and save.</div>
                                        </div>
                                        <details className="invoice-more-options">
                                            <summary><i className="bi bi-three-dots me-1"></i>More options</summary>
                                            <div className="invoice-more-options-panel">
                                                <button type="button" className="btn btn-sm btn-light border" onClick={()=>setFormSettingsOpen(true)}>Customize invoice fields</button>
                                                <button type="button" className="btn btn-sm btn-light border" onClick={()=>setItemSettingsOpen(true)}>Customize item fields</button>
                                            </div>
                                        </details>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="btn-close"
                                    onClick={closeInvoiceForm}
                                    aria-label="Close invoice form"
                                    disabled={orderSubmitting}
                                ></button>
                            </div>
                            <div className="modal-body p-4 invoice-create-body" ref={invoiceModalBodyRef}>
                                <form className="invoice-form-workspace" onSubmit={handleSubmit} noValidate>
                                    {invoiceFormError&&<div className="alert alert-danger d-flex gap-2 align-items-start" role="alert"><i className="bi bi-exclamation-circle-fill mt-1"></i><div>{invoiceFormError}</div></div>}
                                    <nav className="invoice-mobile-step-nav" aria-label="Invoice form steps">
                                        {[
                                            ["details","1","Details"],
                                            ["items","2","Items"],
                                            ["review","3","Review"]
                                        ].map(([step,number,label])=>(
                                            <button
                                                key={step}
                                                type="button"
                                                className={invoiceFormStep===step?"is-active":""}
                                                aria-current={invoiceFormStep===step?"step":undefined}
                                                data-invoice-form-initial-focus={step==="details"?"true":undefined}
                                                onClick={()=>goToInvoiceFormStep(step)}
                                            >
                                                <span>{number}</span>{label}
                                            </button>
                                        ))}
                                    </nav>
                                    <section id="invoice-step-details" className="invoice-configured-fields">
                                        <div className="invoice-configured-heading">
                                            <span className="invoice-step-number">1</span>
                                            <div>
                                                <h6>Invoice details</h6>
                                                <p>Choose the customer and enter the invoice details. Linked customer information may fill in automatically.</p>
                                            </div>
                                        </div>
                                        {orderFormSections.map((section,sectionIndex)=>{
                                            const sectionFields=section.fields.filter(field=>getFieldState(field,{...formData,...(formData.customFields||{})}).visible);
                                            if(!sectionFields.length)return null;
                                            return (
                                                <section className="invoice-form-section" key={section.key}>
                                                    <div className="invoice-form-section-heading">
                                                        <span>{sectionIndex+1}</span>
                                                        <h6>{section.label}</h6>
                                                    </div>
                                                    <div className="row g-3">
                                                        {sectionFields.map(field=>{
                                                            const state=getFieldState(field,{...formData,...(formData.customFields||{})});
                                                            const source=field.dataSource?.resource?linkedRecords[field.dataSource.resource]||[]:[];
                                                            const value=field.key==="orderDate"
                                                                ? formatDateInput(configuredOrderValue(field))
                                                                : configuredOrderValue(field);
                                                            const customerPicker=field.key==="companyName"&&!field.custom;
                                                            if(customerPicker){
                                                                return <div key={field.key} className={`col-12 col-md-${field.width||6}`}>
                                                                    <InvoiceCustomerPicker
                                                                        field={field}
                                                                        clients={clients}
                                                                        loading={clientsLoading}
                                                                        selectedClientId={formData.clientId||""}
                                                                        selectedLabel={formData.companyName||""}
                                                                        required={state.required}
                                                                        disabled={state.disabled}
                                                                        onSelect={handleInvoiceCustomerSelect}
                                                                        onCreateCustomer={handleCreateInvoiceCustomer}
                                                                    />
                                                                </div>;
                                                            }
                                                            return <div key={field.key} className={`col-12 col-md-${field.width||6}`}>
                                                                <ConfiguredField
                                                                    field={{...field,required:state.required,readOnly:state.readOnly,disabled:state.disabled}}
                                                                    value={value}
                                                                    onChange={next=>{setInvoiceFormError("");handleConfiguredOrderValue(field.key,next,null,field);}}
                                                                    onRecordChange={record=>{setInvoiceFormError("");handleConfiguredOrderValue(field.key,record?.[field.dataSource?.valueField||"_id"]??"",record,field);}}
                                                                    lookupRecords={source}
                                                                    onLookupSearch={searchLinkedRecords}
                                                                    options={field.options||[]}
                                                                    icon=""
                                                                    required={state.required}
                                                                />
                                                            </div>;
                                                        })}
                                                    </div>
                                                </section>
                                            );
                                        })}
                                    </section>

                                    <div className="row g-3">
                                        <div className="col-12">
                                            <section id="invoice-step-items" className="card border-0 shadow-sm">
                                                <div className="card-header bg-white d-flex align-items-center justify-content-between py-3">
                                                    <div className="d-flex align-items-center gap-2">
                                                        <i className="bi bi-box-seam text-primary"></i>
                                                        <div><h6 className="mb-1 fw-semibold">Step 2: Items being sold</h6><div className="small text-secondary">Add one row for each product or service in this invoice.</div></div>
                                                    </div>
                                                    <button type="button" className="btn btn-primary btn-sm" onClick={()=>{setInvoiceFormError("");addSubOrderRow();}}>
                                                        <i className="bi bi-plus-lg me-1"></i>Add item
                                                    </button>
                                                </div>
                                                <div className="card-body">
                                                    {subOrders.map((order,index)=>{
                                                        const itemValues={...order,...(order.customFields||{})};
                                                        const lineSummary=formatInvoiceItemSummary(orderTotals.lines[index],order.unitPrice);
                                                        const lineValidationIssue=getInvoiceItemLiveIssue(order,[...products,...(linkedRecords.products||[])],editingOrder?.subOrders||[]);
                                                        const itemFields=orderItemConfig.fields.filter(field=>getFieldState(field,itemValues).visible).sort((a,b)=>a.order-b.order);
                                                        const itemSections=groupFieldsBySection(itemFields);
                                                        const renderItemField=field=>(
                                                            <div key={field.key} className={`col-12 col-md-${field.width||6}`}>
                                                                <ConfiguredField
                                                                    field={{...field,...getFieldState(field,itemValues)}}
                                                                    value={configuredItemValue(order,field)}
                                                                    onChange={next=>handleSubOrderValueChange(index,field.key,next,null,field)}
                                                                    onRecordChange={record=>handleSubOrderValueChange(index,field.key,record?.[field.dataSource?.valueField||"_id"]??"",record,field)}
                                                                    lookupRecords={field.dataSource?.resource?linkedRecords[field.dataSource.resource]||[]:[]}
                                                                    onLookupSearch={searchLinkedRecords}
                                                                    options={field.options||[]}
                                                                    listId={field.key==="orderName"&&!field.custom?"orderItemName":undefined}
                                                                    listOptions={field.key==="orderName"&&!field.custom?products.map(product=>product.productName):[]}
                                                                    required={getFieldState(field,itemValues).required}
                                                                    readOnly={getFieldState(field,itemValues).readOnly}
                                                                    disabled={getFieldState(field,itemValues).disabled}
                                                                />
                                                            </div>
                                                        );
                                                        return (
                                                            <div key={order._clientRowKey||order._id||index} className={`order-config-item-row border rounded-3 bg-light p-3 mb-3 ${dropItemIndex===index&&draggedItemIndex!==index?"border-primary shadow-sm":""}`} onDragOver={event=>{if(draggedItemIndex!==null&&draggedItemIndex!==index){event.preventDefault();setDropItemIndex(index);}}} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget))setDropItemIndex(current=>current===index?null:current);}} onDrop={event=>handleSubOrderDrop(event,index)}>
                                                                <div className="d-flex align-items-center justify-content-between mb-3">
                                                                    <div className="d-flex align-items-center gap-2">
                                                                        <button type="button" className="btn btn-sm btn-light border order-config-item-drag-handle" draggable onDragStart={event=>{event.dataTransfer?.setData("text/plain",String(index));if(event.dataTransfer)event.dataTransfer.effectAllowed="move";setDraggedItemIndex(index);setDropItemIndex(null);}} onDragEnd={()=>{setDraggedItemIndex(null);setDropItemIndex(null);}} title="Drag to change item order" aria-label={`Drag to move item ${index+1}`}><i className="bi bi-grip-vertical"></i></button>
                                                                        <span className="fw-semibold">Item {index+1}</span>
                                                                         {subOrders.length>1&&(
                                                                             <div className="order-config-item-reorder-controls" role="group" aria-label={`Reorder item ${index+1}`}>
                                                                                 <button type="button" className="btn btn-sm btn-light border" disabled={orderSubmitting||index===0} title="Move item up" aria-label={`Move item ${index+1} up`} onClick={()=>moveSubOrder(index,index-1)}><i className="bi bi-chevron-up" aria-hidden="true"></i></button>
                                                                                 <button type="button" className="btn btn-sm btn-light border" disabled={orderSubmitting||index===subOrders.length-1} title="Move item down" aria-label={`Move item ${index+1} down`} onClick={()=>moveSubOrder(index,index+1)}><i className="bi bi-chevron-down" aria-hidden="true"></i></button>
                                                                             </div>
                                                                         )}
                                                                    </div>
                                                                    {subOrders.length>1&&(
                                                                        <button type="button" className="btn btn-sm btn-light border" onClick={()=>deleteSubOrder(index)} aria-label={`Remove item ${index+1}`}>
                                                                            <i className="bi bi-trash me-1"></i>Remove
                                                                        </button>
                                                                    )}
                                                                </div>
                                                                {subOrders.length>1&&(
                                                                    <small className="order-config-item-reorder-hint text-muted d-block mb-2">
                                                                        On larger screens, drag the grip to reorder items; on phones, use Move up and Move down.
                                                                    </small>
                                                                )}
                                                                {itemSections.map(section=>(
                                                                    <section className="invoice-item-section" key={section.key}>
                                                                        <div className="invoice-item-section-heading">{section.label}</div>
                                                                        <div className="row g-3">
                                                                            {section.fields.map(renderItemField)}
                                                                        </div>
                                                                    </section>
                                                                ))}
                                                                <div className="invoice-item-line-summary" aria-label={`Calculated amount for item ${index+1}`}>
                                                                    <div className="invoice-item-summary-value">
                                                                        <span>Billable quantity</span>
                                                                        <strong>{lineSummary.quantity}</strong>
                                                                        <small>{lineSummary.calculation}</small>
                                                                        {lineSummary.deduction&&<small>{lineSummary.deduction}</small>}
                                                                    </div>
                                                                    <div className="invoice-item-summary-value">
                                                                        <span>{lineSummary.rateLabel}</span>
                                                                        <strong>{lineSummary.rate}</strong>
                                                                    </div>
                                                                    <div className="invoice-item-summary-value invoice-item-summary-total" role="status" aria-live="polite" aria-atomic="true">
                                                                        <span>Item total</span>
                                                                        <strong>{lineSummary.amount}</strong>
                                                                        {lineSummary.amountCalculation&&<small>{lineSummary.amountCalculation}</small>}
                                                                        {!lineSummary.isCalculated&&<small>Enter a quantity and rate to calculate.</small>}
                                                                    </div>
                                                                </div>
                                                                {lineValidationIssue&&(
                                                                    <div className="invoice-item-line-validation" role="alert">
                                                                        <i className="bi bi-exclamation-circle-fill" aria-hidden="true"></i>
                                                                        <span>{lineValidationIssue.message}</span>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                    <div className="small text-secondary">
                                                        <i className="bi bi-lightbulb me-1"></i>
                                                        Choose a product, enter its quantity, and check the rate. On larger screens, drag the grip to reorder items; on phones, use Move up and Move down. Amounts and invoice totals update automatically.
                                                    </div>
                                                </div>
                                            </section>
                                        </div>
                                    </div>

                                    <div id="invoice-step-review" className="card border-0 shadow-sm mt-3 invoice-review-card">
                                        <div className="card-body p-4">
                                            <div className="invoice-review-heading">
                                                <div>
                                                    <span className="invoice-review-eyebrow">Step 3 of 3</span>
                                                    <h6>Review invoice</h6>
                                                    <p>Confirm the final amount, payments already received and the customer's account position.</p>
                                                </div>
                                                <div className="invoice-review-grand-total">
                                                    <span>Final invoice total</span>
                                                    <strong>{formatInvoiceWorkspaceMoney(orderTotals.grandTotal)}</strong>
                                                </div>
                                            </div>
                                            <div className="invoice-review-grid">
                                                <section className="invoice-review-breakdown" aria-label="Invoice amount breakdown">
                                                    <div className="invoice-review-section-title">Invoice breakdown</div>
                                                    <div className="invoice-review-breakdown-row"><span>Items subtotal</span><strong>{formatInvoiceWorkspaceMoney(orderTotals.subtotal)}</strong></div>
                                                    <div className="invoice-review-breakdown-row"><span>Discount</span><strong className="is-negative">− {formatInvoiceWorkspaceMoney(orderTotals.discount)}</strong></div>
                                                    <div className="invoice-review-breakdown-row"><span>Tax</span><strong>{formatInvoiceWorkspaceMoney(orderTotals.tax)}</strong></div>
                                                    {orderTotals.shippingCharges > 0 && <div className="invoice-review-breakdown-row"><span>Shipping charges</span><strong>{formatInvoiceWorkspaceMoney(orderTotals.shippingCharges)}</strong></div>}
                                                    {orderTotals.otherCharges > 0 && <div className="invoice-review-breakdown-row"><span>Other charges</span><strong>{formatInvoiceWorkspaceMoney(orderTotals.otherCharges)}</strong></div>}
                                                    <div className="invoice-review-breakdown-row"><span>Round off</span><strong>{formatInvoiceWorkspaceMoney(orderTotals.roundOff)}</strong></div>
                                                    <div className="invoice-review-breakdown-total"><span>Amount payable</span><strong>{formatInvoiceWorkspaceMoney(orderTotals.grandTotal)}</strong></div>
                                                </section>
                                                <section className="invoice-review-settlement" aria-label="Payment and customer account summary">
                                                    <div className="invoice-review-section-title">Payments and balance</div>
                                                    <div className="invoice-review-settlement-stats">
                                                        <div>
                                                            <span>Paid so far</span>
                                                            <strong className="is-paid">{formatInvoiceWorkspaceMoney(orderTotals.paid)}</strong>
                                                        </div>
                                                        <div>
                                                            <span>Credit Note adjustments applied</span>
                                                            <strong>{formatInvoiceWorkspaceMoney(orderTotals.creditApplied)}</strong>
                                                        </div>
                                                        <div className={orderTotals.due>0?"is-due":"is-settled"}>
                                                            <span>Balance due</span>
                                                            <strong>{formatInvoiceWorkspaceMoney(orderTotals.due)}</strong>
                                                        </div>
                                                    </div>
                                                    <div className="invoice-review-subsection">
                                                        <div className="invoice-review-subsection-heading">
                                                            <strong>Payment records</strong>
                                                            <span>{invoiceReviewSummary.paymentEntryCount} {invoiceReviewSummary.paymentEntryCount===1?"entry":"entries"}</span>
                                                        </div>
                                                        {invoiceReviewSummary.paymentEntries.length>0?(
                                                            <div className="invoice-review-payment-list">
                                                                {invoiceReviewSummary.paymentEntries.map(payment=>(
                                                                    <div className="invoice-review-payment-row" key={payment.id}>
                                                                        <div>
                                                                            <strong>{payment.method}</strong>
                                                                            <span>{formatInvoiceWorkspaceDate(payment.date)}</span>
                                                                            {payment.reference&&<small>Ref: {payment.reference}</small>}
                                                                        </div>
                                                                        <strong>{formatInvoiceWorkspaceMoney(payment.amount)}</strong>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        ):orderTotals.paid>0?(
                                                            <p className="invoice-review-empty-copy">A payment total is saved for this invoice, but its individual entries are not available in this review.</p>
                                                        ):(
                                                            <p className="invoice-review-empty-copy">No payment has been recorded yet. You can record one after saving the invoice.</p>
                                                        )}
                                                        {invoiceReviewSummary.paymentAmountsMatch===false&&(
                                                            <div className="invoice-review-payment-warning" role="note">
                                                                The listed payment entries total {formatInvoiceWorkspaceMoney(invoiceReviewSummary.paymentEntryTotal)}, which differs from the paid amount shown above. Check the payment history before saving changes.
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="invoice-review-subsection invoice-review-account">
                                                        <div className="invoice-review-subsection-heading">
                                                            <strong>Customer account</strong>
                                                            <span>{invoiceReviewCustomer?(invoiceReviewCustomer.companyName||invoiceReviewCustomer.name||"Selected customer"):"No customer selected"}</span>
                                                        </div>
                                                        {invoiceReviewCustomer?(
                                                            <>
                                                                <div className="invoice-review-account-values">
                                                                    <div>
                                                                        <span>Outstanding across customer invoices</span>
                                                                        <strong>{invoiceReviewSummary.customerOutstandingBalance===null?"Not available":formatInvoiceWorkspaceMoney(invoiceReviewSummary.customerOutstandingBalance)}</strong>
                                                                    </div>
                                                                    <div>
                                                                        <span>Credit available in customer account</span>
                                                                        <strong className="is-credit">{invoiceReviewSummary.customerCreditBalance===null?"Not available":formatInvoiceWorkspaceMoney(invoiceReviewSummary.customerCreditBalance)}</strong>
                                                                    </div>
                                                                </div>
                                                                <p className="invoice-review-account-note">Available wallet credit is shown separately from Credit Note adjustments and is not automatically used on this invoice.</p>
                                                            </>
                                                        ):(
                                                            <p className="invoice-review-empty-copy">Choose a customer in Invoice details to see their saved outstanding balance and available credit.</p>
                                                        )}
                                                    </div>
                                                </section>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="invoice-save-footer mt-4">
                                        <div className="small text-secondary"><i className="bi bi-shield-check me-1"></i>You can print or record a payment after saving.</div>
                                        <div className="d-flex justify-content-end gap-2">
                                            <button type="button" className="btn btn-light border" onClick={closeInvoiceForm} disabled={orderSubmitting}>Cancel</button>
                                            <button type="submit" className="btn btn-primary px-4" disabled={orderSubmitting}>
                                                {orderSubmitting?<><span className="spinner-border spinner-border-sm me-2"></span>Saving...</>:(editingOrder?"Save invoice changes":"Save invoice")}
                                            </button>
                                        </div>
                                    </div>
                                </form>
                            </div>
                        </div>
                        {orderSubmitting&&(
                            <div className="invoice-submission-shield" data-invoice-saving-focus="true" tabIndex="0" role="status" aria-live="polite">
                                <div>
                                    <span className="spinner-border text-primary" aria-hidden="true"></span>
                                    <span>
                                        <strong>Saving invoice</strong>
                                        <small>Please keep this window open while your invoice is being saved.</small>
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            <FormConfigurator
                open={formSettingsOpen}
                onClose={()=>setFormSettingsOpen(false)}
                title="Customize Bill Form"
                subtitle="Arrange Order fields, show or hide them, change field type and width, and add automatic formulas."
                fields={orderFormConfig.fields}
                saving={orderFormConfig.saving}
                onSave={orderFormConfig.save}
                onReset={async()=>{const defaults=await orderFormConfig.reset();orderFormConfig.setFields(defaults);setFormSettingsOpen(false);}}
            />
            {ewayCustomizeRequested&&(
                <EWayBillForm
                    customizeOnly
                    onClose={()=>{setEwayCustomizeRequested(false);setSearchParams({}, {replace:true});}}
                />
            )}

            <FormConfigurator
                open={paymentFormSettingsOpen}
                onClose={()=>setPaymentFormSettingsOpen(false)}
                title="Customize payment form"
                subtitle="Add your own collection details, set choices, defaults and rules. Payment amount, method, reference and date stay protected."
                fields={paymentFormConfig.fields}
                saving={paymentFormConfig.saving}
                onSave={paymentFormConfig.save}
                onReset={async()=>{const defaults=await paymentFormConfig.reset();paymentFormConfig.setFields(defaults);setPaymentFormSettingsOpen(false);}}
            />

            <FormConfigurator
                open={itemSettingsOpen}
                onClose={()=>setItemSettingsOpen(false)}
                title="Customize Bill Information"
                subtitle="Drag and drop item columns, change their width/type, or set formulas for numeric columns."
                fields={orderItemConfig.fields}
                saving={orderItemConfig.saving}
                onSave={orderItemConfig.save}
                onReset={async()=>{const defaults=await orderItemConfig.reset();orderItemConfig.setFields(defaults);setItemSettingsOpen(false);}}
            />

            {showEwayBillModal && (
                <div className="modal fade show d-block orders-fullscreen-backdrop" tabIndex="-1">
                    <div className="modal-dialog orders-fullscreen-dialog">
                        <div className="modal-content orders-fullscreen-content">
                            <div className="modal-header">
                                <h5 className="modal-title">E-Way Bill Details</h5>
                                <button type="button" className="btn-close" onClick={() => setShowEwayBillModal(false)}></button>
                            </div>
                            <div className="modal-body orders-fullscreen-body">
                                <EWayBillForm orderId={orderId} profile={profile} />
                                {/* <EWayBillForm orderId={editingOrder} /> */}
                            </div>
                        </div>
                    </div>
                </div>
            )}




            {loading && (
                <span
                    className="spinner-border spinner-border-sm"
                    role="status"
                    aria-hidden="true"
                >
                </span>
            )
            }
            {/* {loading ? 'Downloading...' : 'Download PDF'} */}
            {statusModal && (
                <div className="modal show d-block orders-fullscreen-backdrop status-history-fullscreen" tabIndex="-1">
                    <div className="modal-dialog orders-fullscreen-dialog">
                        <div className="modal-content orders-fullscreen-content">
                            <div className="modal-header">
                                <h5 className="modal-title">Status History · {editingOrder?.orderNumber||"Invoice"}</h5>
                                <button type="button" className="btn-close" onClick={() => setStatusModal(false)}></button>
                            </div>
                            <div className="modal-body orders-fullscreen-body">

                                {/* e way bill generated  */}
                                <h6 className="d-flex">e-way bill Generated : {

                                    editingOrder.ewbDetails && editingOrder.ewbDetails.ewbNo ?

                                        // editingOrder.ewbDetails.ewbNo
                                        <details>
                                            <summary>{editingOrder.ewbDetails.ewbNo || "Not Generated"}</summary>
                                            <p><b>Generated on:</b> {editingOrder.ewbDetails.ewbDate}</p>
                                            <p><b>Valid Till:</b> {editingOrder.ewbDetails.validTill}</p>
                                            <p><b>alert:</b> {editingOrder.ewbDetails.alert}</p>
                                            {/* <button className="btn btn-primary" onClick={() => (window.location.href = `http://localhost:5000/api/ewaybill/pdf/${editingOrder.ewbDetails.ewbNo}`)}>
                                                <i className="bi bi-file-earmark-pdf"></i>
                                            </button> */}

                                            <button className="btn btn-primary" onClick={() => handleDownloadEwayBill(editingOrder.ewbDetails.ewbNo, editingOrder._id)}>
                                                <i className="bi bi-file-earmark-arrow-down"></i>
                                            </button>
                                        </details>
                                        : "not"}</h6>
                                {/* <a
                                    className="btn btn-success mt-3"
                                    href={`/api/ewaybill/pdf/${response.data.ewayBillNo}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    Iscsdc
                                </a> */}





                                {/* <h6>Status History:</h6> */}
                                <ul>
                                    {/* {editingOrder?.statusHistory?.map((entry, index) => (
                    
                    <li key={index}>{entry.status} - {new Date(entry.timestamp).toLocaleString()}</li>
                  ))} */}

                                    {editingOrder?.statusHistory && editingOrder.statusHistory.length > 0 ? (
                                        editingOrder.statusHistory.map((entry, index) => (
                                            <li key={index}>{entry.status} - {new Date(entry.timestamp).toLocaleString()}</li>
                                        ))
                                    ) : (
                                        <li>No status history available</li> // Show message if empty
                                    )}
                                </ul>

                            </div>
                        </div>
                    </div>
                </div>
            )
            }



            {
                showPaymentModal && (
                    <div ref={paymentDialogRef} className="modal fade show d-block orders-fullscreen-backdrop payments-fullscreen" tabIndex="-1" role="dialog" aria-modal="true" aria-labelledby="payment-modal-title">
                        <div className="modal-dialog orders-fullscreen-dialog">
                            <div className="modal-content orders-fullscreen-content">
                                <div className="modal-header">
                                    <div>
                                        <h5 id="payment-modal-title" className="modal-title mb-0">Payments</h5>
                                        <div className="small text-secondary">
                                            {editingOrder?.companyName || "Customer"}
                                            {editingOrder?.orderNumber ? ` · Invoice ${editingOrder.orderNumber}` : ""}
                                        </div>
                                    </div>
                                    <button type="button" className="btn-close" data-payment-modal-initial-focus="true" onClick={closePaymentManager} aria-label="Close payment manager" disabled={paymentSubmitting}></button>
                                </div>
                                <div className="modal-body orders-fullscreen-body">

                                    <section className="mb-4" aria-label="Invoice payment summary" aria-live="polite">
                                        <div className="row g-3">
                                            <div className="col-12 col-sm-4">
                                                <div className="h-100 rounded-3 border bg-light p-3">
                                                    <div className="small text-secondary">Invoice total</div>
                                                    <div className="fs-5 fw-semibold text-dark">₹{getInvoiceTotal(editingOrder).toFixed(2)}</div>
                                                </div>
                                            </div>
                                            <div className="col-12 col-sm-4">
                                                <div className="h-100 rounded-3 border bg-light p-3">
                                                    <div className="small text-secondary">Received so far</div>
                                                    <div className="fs-5 fw-semibold text-success">₹{Number(editingOrder?.paidAmount || 0).toFixed(2)}</div>
                                                </div>
                                            </div>
                                            <div className="col-12 col-sm-4">
                                                <div className="h-100 rounded-3 border bg-light p-3">
                                                    <div className="small text-secondary">Remaining due</div>
                                                    <div className={`fs-5 fw-semibold ${Number(editingOrder?.dueAmount || 0)>0?"text-danger":"text-success"}`}>₹{Number(editingOrder?.dueAmount || 0).toFixed(2)}</div>
                                                </div>
                                            </div>
                                        </div>
                                    </section>

                                    <section className="payment-entry-panel mb-4" aria-labelledby="payment-entry-title">
                                        <div className="mb-3">
                                            <h6 id="payment-entry-title" className="mb-1">Record a payment</h6>
                                            <p className="small text-secondary mb-0">Enter the amount received and how it was paid.</p>
                                        </div>
                                        <div className="row g-3 orders-payment-entry-row">
                                            <div className="col-12 col-md-4">
                                                <label htmlFor="payment-amount" className="form-label">Amount received (₹)<span className="text-danger ms-1" aria-hidden="true">*</span></label>
                                                <ArithmeticInput
                                                    id="payment-amount"
                                                    aria-describedby="payment-amount-help"
                                                    value={newPayment.amount}
                                                    onValueChange={value=>{setPaymentFeedback(null);setNewPayment(prev=>preparedPaymentValues({...prev,amount:value}));}}
                                                    className="form-control"
                                                    placeholder="Enter amount"
                                                    min="0.01"
                                                    max={Number(editingOrder?.dueAmount || 0)}
                                                    step="0.01"
                                                    disabled={paymentSubmitting||editingOrder?.status==="Cancelled"||Number(editingOrder?.dueAmount||0)<=0}
                                                    required
                                                />
                                                <div id="payment-amount-help" className="form-text">Cannot exceed the current due balance.</div>
                                                <button
                                                    type="button"
                                                    className="invoice-payment-full-due"
                                                    onClick={()=>{setPaymentFeedback(null);setNewPayment(prev=>preparedPaymentValues({...prev,amount:paymentEntryPreview.dueAmount.toFixed(2)}));}}
                                                    disabled={paymentSubmitting||editingOrder?.status==="Cancelled"||paymentEntryPreview.dueAmount<=0}
                                                >
                                                    <i className="bi bi-arrow-down-circle me-1" aria-hidden="true"></i>
                                                    Use full due · {formatInvoiceWorkspaceMoney(paymentEntryPreview.dueAmount)}
                                                </button>
                                            </div>
                                            <div className="col-12 col-md-4">
                                                <label htmlFor="payment-method" className="form-label">Payment method</label>
                                                <select id="payment-method" className="form-select" value={newPayment.method} onChange={(e) => {setPaymentFeedback(null);setNewPayment(prev => preparedPaymentValues({ ...prev, method: e.target.value }));}} disabled={paymentSubmitting}>
                                                    <option>Cash</option>
                                                    <option>Bank Transfer</option>
                                                    <option>UPI</option>
                                                    <option>Cheque</option>
                                                    <option>Bank</option>
                                                </select>
                                            </div>
                                            <div className="col-12 col-md-4">
                                                <label htmlFor="payment-reference" className="form-label">Reference (optional)</label>
                                                <input id="payment-reference" type="text" className="form-control" placeholder="UPI ID, cheque no. or bank reference" maxLength="100" value={newPayment.amountReference} onChange={(e) => {setPaymentFeedback(null);setNewPayment(prev => preparedPaymentValues({ ...prev, amountReference: e.target.value }));}} disabled={paymentSubmitting} />
                                            </div>
                                            <div className="col-12 col-md-4">
                                                <label htmlFor="payment-date" className="form-label">Date received</label>
                                                <input id="payment-date" type="date" className="form-control" value={newPayment.paymentDate || ""} onChange={(e) => {setPaymentFeedback(null);setNewPayment(prev => preparedPaymentValues({ ...prev, paymentDate: e.target.value }));}} disabled={paymentSubmitting} required />
                                            </div>
                                        </div>
                                        <div
                                            className={"invoice-payment-preview is-"+paymentEntryPreview.status}
                                            role={paymentEntryPreview.isOverpayment?"alert":"status"}
                                            aria-live="polite"
                                        >
                                            <div className="invoice-payment-preview-balance">
                                                <span>Balance after this payment</span>
                                                <strong>{formatInvoiceWorkspaceMoney(paymentEntryPreview.remainingDue)}</strong>
                                            </div>
                                            <div className="invoice-payment-preview-copy">
                                                {paymentEntryPreview.status==="empty"&&"Enter an amount to preview the remaining invoice balance."}
                                                {paymentEntryPreview.status==="partial"&&"After this payment, this amount will still be outstanding."}
                                                {paymentEntryPreview.status==="settled"&&"This payment will settle the invoice in full."}
                                                {paymentEntryPreview.status==="overpayment"&&"This is "+formatInvoiceWorkspaceMoney(paymentEntryPreview.overpaymentAmount)+" more than the outstanding balance. Reduce the amount before recording it."}
                                            </div>
                                        </div>
                                        {paymentFormConfig.loading
                                            ? <div className="small text-muted mt-3"><span className="spinner-border spinner-border-sm me-2"></span>Loading your extra payment fields…</div>
                                            : renderPaymentCustomFields(newPayment,setNewPayment,paymentSubmitting).some(Boolean)&&(
                                                <div className="row g-3 mt-1">
                                                    {renderPaymentCustomFields(newPayment,setNewPayment,paymentSubmitting)}
                                                </div>
                                            )}
                                        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mt-3">
                                            <button type="button" className="btn btn-sm btn-light border" onClick={()=>setPaymentFormSettingsOpen(true)}>
                                                <i className="bi bi-sliders me-1"></i>Customize payment form
                                            </button>
                                            <span className="small text-muted">Extra details are saved with this payment only.</span>
                                        </div>
                                        {paymentFeedback&&(
                                            <div className={`alert alert-${paymentFeedback.type} mt-3 mb-0`} role={paymentFeedback.type==="danger"?"alert":"status"}>
                                                {paymentFeedback.message}
                                            </div>
                                        )}
                                        {recentPaymentReceipt?.orderId===String(editingOrder?._id)&&recentPaymentReceipt?.paymentId&&(
                                            <div className="invoice-payment-receipt-ready" role="status">
                                                <div className="invoice-payment-receipt-ready-copy">
                                                    <strong>Payment saved</strong>
                                                    <span>Your receipt is ready to print or save as a PDF.</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    className="btn btn-outline-primary btn-sm invoice-payment-receipt-ready-button"
                                                    onClick={()=>printReceipt(recentPaymentReceipt.paymentId,recentPaymentReceipt.orderId)}
                                                >
                                                    <i className="bi bi-printer me-1" aria-hidden="true"></i>Print receipt
                                                </button>
                                            </div>
                                        )}
                                        {editingOrder?.status==="Cancelled"&&(
                                            <div className="alert alert-warning mt-3 mb-0" role="note">This invoice is cancelled. Change its status before recording another payment.</div>
                                        )}
                                        <button type="button" className="btn btn-primary mt-3" disabled={paymentSubmitting||editingOrder?.status==="Cancelled"||Number(editingOrder?.dueAmount || 0) <= 0 || !newPayment.amount || !newPayment.paymentDate || paymentEntryPreview.isOverpayment} onClick={() => addPayment(editingOrder._id)}>
                                            {paymentSubmitting?<><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Saving payment…</>:"Record payment"}
                                        </button>
                                    </section>


                                    <div className="d-flex align-items-center justify-content-between gap-2 flex-wrap mb-2">
                                        <h6 className="mb-0">Payment history</h6>
                                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={()=>{setPaymentFeedback(null);fetchPayments();}} disabled={paymentsLoading||paymentSubmitting}>
                                            <i className={`bi ${paymentsLoading?"bi-arrow-repeat":"bi-arrow-clockwise"} me-1`} aria-hidden="true"></i>
                                            {paymentsLoading?"Loading history…":"Refresh history"}
                                        </button>
                                    </div>
                                    {paymentsLoading?(
                                        <div className="border rounded-3 bg-light text-center p-4" role="status">
                                            <span className="spinner-border spinner-border-sm text-primary me-2" aria-hidden="true"></span>
                                            Loading payment history…
                                        </div>
                                    ):paymentsLoadError?(
                                        <div className="alert alert-danger" role="alert">
                                            <div className="fw-semibold">Payment history could not be loaded.</div>
                                            <div className="small mt-1">{paymentsLoadError}</div>
                                            <button type="button" className="btn btn-sm btn-outline-danger mt-2" onClick={()=>fetchPayments()} disabled={paymentsLoading||paymentSubmitting}>Try again</button>
                                        </div>
                                    ):payments.length===0?(
                                        <div className="border rounded-3 bg-light text-center p-4">
                                            <i className="bi bi-receipt text-secondary fs-4 d-block mb-2" aria-hidden="true"></i>
                                            <div className="fw-semibold">No payments recorded yet</div>
                                            <div className="small text-secondary mt-1">Payments for this invoice will appear here.</div>
                                        </div>
                                    ):(
                                        <DynamicTable
                                        tableKey="orders.payments"
                                        mobileCardView
                                        mobilePrimaryColumnKey="paymentDate"
                                        rows={payments}
                                        getRowKey={payment=>payment._id}
                                        columns={[
                                            {key:"paymentDate",label:"Date",render:p=>new Date(p.paymentDate||p.createdAt).toLocaleDateString("en-IN")},
                                            {key:"method",label:"Method"},
                                            {key:"amount",label:"Amount",render:p=>`₹${Number(p.amount||0).toFixed(2)}`},
                                            {key:"amountReference",label:"Reference"},
                                        ]}
                                        actionColumn={{
                                            label:"Actions",
                                            locked:true,
                                            render:p=>(
                                                <div className="d-flex flex-wrap gap-1 justify-content-end">
                                                    <button type="button" className="btn btn-outline-primary btn-sm" onClick={()=>{setPaymentFeedback(null);setEditPayment(preparedPaymentValues(hydrateConfiguredValues(p,paymentFormConfig.fields)));}} title="Edit payment" disabled={paymentSubmitting}>
                                                        <i className="bi bi-pencil me-1" aria-hidden="true"></i>Edit
                                                    </button>
                                                    <button type="button" className="btn btn-outline-danger btn-sm" onClick={()=>deletePayment(p._id)} title="Delete payment" disabled={paymentSubmitting}>
                                                        <i className="bi bi-trash me-1" aria-hidden="true"></i>Delete
                                                    </button>
                                                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={()=>printReceipt(p._id)} title="Print receipt" disabled={paymentSubmitting}>
                                                        <i className="bi bi-printer me-1" aria-hidden="true"></i>Receipt
                                                    </button>
                                                </div>
                                            )
                                        }}
                                        footer={({visibleColumns,hasActions})=>{
                                            const total=payments.reduce((sum,p)=>sum+Number(p.amount||0),0).toFixed(2);
                                            return (
                                                <tr>
                                                    {visibleColumns.map((column,index)=>(
                                                        <td key={column.key} className={column.key==="amount"?"fw-bold":index===0?"text-end fw-bold":""}>
                                                            {column.key==="amount" ? "₹"+total : index===0 ? "Total:" : ""}
                                                        </td>
                                                    ))}
                                                    {hasActions&&<td></td>}
                                                </tr>
                                            );
                                        }}
                                        />
                                    )}

                                    {editPayment && (
                                        <div>
                                            <section className="payment-edit-panel mt-4" aria-labelledby="payment-edit-title">
                                                <div className="d-flex align-items-start justify-content-between gap-2 mb-3">
                                                    <h6 id="payment-edit-title" className="mb-0">Edit payment</h6>
                                                    <button type="button" className="btn btn-sm btn-light border" disabled={paymentSubmitting} onClick={()=>setEditPayment(null)}>Cancel edit</button>
                                                </div>
                                                <div className="row g-3">
                                                    <div className="col-12 col-md-4">
                                                        <label htmlFor="edit-payment-amount" className="form-label">Amount (₹)</label>
                                                        <ArithmeticInput id="edit-payment-amount" value={editPayment.amount} onValueChange={value=>setEditPayment(prev=>preparedPaymentValues({...prev,amount:value}))} className="form-control" min="0.01" step="0.01" required />
                                                    </div>
                                                    <div className="col-12 col-md-4">
                                                        <label htmlFor="edit-payment-date" className="form-label">Date received</label>
                                                        <input id="edit-payment-date" type="date" className="form-control" value={formatDateInput(editPayment.paymentDate)} onChange={(e) => setEditPayment(prev => preparedPaymentValues({ ...prev, paymentDate: e.target.value }))} required />
                                                    </div>
                                                    <div className="col-12 col-md-4">
                                                        <label htmlFor="edit-payment-method" className="form-label">Payment method</label>
                                                        <select id="edit-payment-method" className="form-select" value={editPayment.method} onChange={(e) => setEditPayment(prev => preparedPaymentValues({ ...prev, method: e.target.value }))}>
                                                            <option>Cash</option>
                                                            <option>Bank Transfer</option>
                                                            <option>UPI</option>
                                                            <option>Cheque</option>
                                                        </select>
                                                    </div>
                                                    <div className="col-12">
                                                        <label htmlFor="edit-payment-reference" className="form-label">Reference (optional)</label>
                                                        <input id="edit-payment-reference" type="text" className="form-control" maxLength="100" placeholder="UPI ID, cheque no. or bank reference" value={editPayment.amountReference||""} onChange={(e) => setEditPayment(prev => preparedPaymentValues({ ...prev, amountReference: e.target.value }))} />
                                                    </div>
                                                </div>
                                                {renderPaymentCustomFields(editPayment,setEditPayment,paymentSubmitting).some(Boolean)&&(
                                                    <div className="row g-3 mt-1">
                                                        {renderPaymentCustomFields(editPayment,setEditPayment,paymentSubmitting)}
                                                    </div>
                                                )}
                                                <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mt-3">
                                                    <button type="button" className="btn btn-sm btn-light border" onClick={()=>setPaymentFormSettingsOpen(true)}>
                                                        <i className="bi bi-sliders me-1"></i>Customize payment form
                                                    </button>
                                                    <span className="small text-muted">Extra details do not change invoice balances.</span>
                                                </div>
                                                <div className="d-flex gap-2 mt-3">
                                                    <button type="button" className="btn btn-info" onClick={updatePayment} disabled={paymentSubmitting||!editPayment.amount||!editPayment.paymentDate}>
                                                        {paymentSubmitting?"Saving changes…":"Save changes"}
                                                    </button>
                                                </div>
                                            </section>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                )
            }

        </div >
    );
};


export default Order2
