import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import {useNavigate,useSearchParams} from "react-router-dom";
import "bootstrap/dist/css/bootstrap.min.css";
import DynamicTable from "../components/DynamicTable";
import FormConfigurator from "../components/FormConfigurator";
import ConfiguredField from "../components/ConfiguredField";
import {CREDIT_NOTE_FIELDS} from "../config/noCodeCatalog";
import {
    applyAutoFill,
    applyFormulas,
    buildConfiguredDefaults,
    getFieldState,
    hydrateConfiguredValues,
    syncConfiguredCustomFields,
    useFormConfiguration
} from "../hooks/useFormConfiguration";
import {useNoCodeDataSources} from "../hooks/useNoCodeDataSources";
import {formatDateInput} from "../utils/dateInput";

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");

const REASONS = [
    "Sales Return",
    "Post Sale Discount",
    "Deficiency in Service",
    "Correction in Invoice",
    "Change in POS",
    "Finalization of Provisional Assessment",
    "Other",
];

const REFUND_METHODS = ["Cash", "Bank Transfer", "UPI", "Cheque"];
const PAGE_SIZE = 10;

const today = () => formatDateInput(new Date());
const money = (value) => `₹${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const n = (value) => {
    const valueAsNumber = Number(value);
    return Number.isFinite(valueAsNumber) ? valueAsNumber : 0;
};
const r2 = (value) => Math.round((n(value) + Number.EPSILON) * 100) / 100;
const invoiceTotal = (order) => {
    if (!order) return 0;
    const candidates = [
        order.invoiceTotal,
        order.roundOffFinalRevenue,
        order.totalAmount,
        n(order.finalRevenue) > 0 ? Math.round(n(order.finalRevenue)) : 0,
    ];
    const positive = candidates.map(n).find(value => value > 0);
    return positive ?? 0;
};

function getErrorMessage(error) {
    return (
        error?.response?.data?.message ||
        error?.response?.data?.msg ||
        error?.message ||
        "Something went wrong."
    );
}

function getAuthConfig() {
    const token = localStorage.getItem("token");
    return token
        ? { headers: { "x-auth-token": token } }
        : {};
}

function emptyForm() {
    return {
        creditNoteNumber: "",
        creditNoteDate: today(),
        reason: "Sales Return",
        originalOrderId: "",
        creditMode: "ITEM",
        adjustmentType: "Outstanding",
        adjustmentAmount: 0,
        refundAmount: 0,
        refundMethod: "Cash",
        customerCreditAmount: 0,
        autoSettlement: true,
        stockAffecting: false,
        manualTaxableAmount: 0,
        manualTaxRate: 5,
        note: "",
        customFields:{}
    };
}

function getCreditQty(item) {
    return item?.qtyUnit === "MTR" ? n(item.creditMTR) : n(item.creditQuantity);
}

function calculateCreditLine(item) {
    const creditQty = getCreditQty(item);
    const gross = r2(creditQty * n(item.unitPrice));
    const discount = r2((gross * n(item.discountRate)) / 100);
    const taxable = r2(gross - discount);
    const tax = r2((taxable * n(item.taxRate)) / 100);
    const total = r2(taxable + tax);
    return { ...item, gross, discount, taxable, tax, total };
}

function formatDate(date) {
    if (!date) return "-";
    const value = String(date);
    if (/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) {
        const [year, month, day] = value.split("-").map(Number);
        return new Date(year, month - 1, day).toLocaleDateString("en-IN");
    }
    const parsed = new Date(date);
    return Number.isNaN(parsed.getTime()) ? "-" : parsed.toLocaleDateString("en-IN");
}

export default function CreditNote() {
    const navigate=useNavigate();
    const [searchParams,setSearchParams]=useSearchParams();
    const [view, setView] = useState(()=>searchParams.get("customize")==="items"?"create":"list");
    const [orders, setOrders] = useState([]);
    const [creditNotes, setCreditNotes] = useState([]);
    const [selectedOrder, setSelectedOrder] = useState(null);
    const [items, setItems] = useState([]);
    const [form, setForm] = useState(emptyForm());
    const [previewNote, setPreviewNote] = useState(null);
    const [editingNote, setEditingNote] = useState(null);
    const [profile, setProfile] = useState(null);
    const [customFormSettingsOpen,setCustomFormSettingsOpen]=useState(false);
    const creditNoteFormConfig=useFormConfiguration("creditnotes.form",CREDIT_NOTE_FIELDS);
    const creditNoteLookupResources=useMemo(
        ()=>Array.from(new Set(creditNoteFormConfig.fields.map(field=>field.dataSource?.resource).filter(Boolean))),
        [creditNoteFormConfig.fields]
    );
    const {records:creditNoteLookupRecords,searchRecords:searchCreditNoteLookupRecords}=useNoCodeDataSources(creditNoteLookupResources);

    const [loading, setLoading] = useState(true);
    const [listError, setListError] = useState("");
    const creditNoteListRequestRef = useRef(0);
    const openInvoicePrefillRef=useRef("");
    const loadOrderRef=useRef(null);
    const [orderLoading, setOrderLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [cancellingId, setCancellingId] = useState(null);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");
    const [recoveryActionRequired, setRecoveryActionRequired] = useState(false);
    const [recoveryIssueId, setRecoveryIssueId] = useState("");

    const showCreditNoteActionError = (requestError) => {
        const responseData = requestError?.response?.data || {};
        setError(getErrorMessage(requestError));
        setRecoveryActionRequired(Boolean(responseData.recoveryActionRequired));
        setRecoveryIssueId(responseData.recoveryIssueId ? String(responseData.recoveryIssueId) : "");
    };

    const [invoiceSearch, setInvoiceSearch] = useState("");
    const [searchResultsOpen, setSearchResultsOpen] = useState(false);
    const searchTimer = useRef(null);
    const searchAbort = useRef(null);
    const invoiceSearchRequestRef=useRef(0);
    const loadOrderRequestRef=useRef(0);

    const [filters, setFilters] = useState({
        search: "",
        reason: "",
        status: "",
        from: "",
        to: "",
        page: 1,
    });
    const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0 });

    useEffect(()=>{
        setForm(previous=>{
            const hydrated=hydrateConfiguredValues(previous,creditNoteFormConfig.fields);
            const next=buildConfiguredDefaults(hydrated,creditNoteFormConfig.fields);
            return syncConfiguredCustomFields(
                applyFormulas(creditNoteFormConfig.fields,next),
                creditNoteFormConfig.fields
            );
        });
    },[creditNoteFormConfig.fields]);

    const updateCreditNoteCustomField=(field,value,record=null)=>{
        setForm(previous=>{
            let next={
                ...previous,
                [field.key]:value,
                customFields:{...(previous.customFields||{})}
            };
            if(field.custom)next.customFields[field.key]=value;
            if(field.dataSource?.autoFill?.length)next=applyAutoFill(field,record,next);
            next=applyFormulas(creditNoteFormConfig.fields,next);
            return syncConfiguredCustomFields(next,creditNoteFormConfig.fields);
        });
    };

    const preparedCreditNoteForm=useMemo(()=>{
        const hydrated=hydrateConfiguredValues(form,creditNoteFormConfig.fields);
        return syncConfiguredCustomFields(
            applyFormulas(creditNoteFormConfig.fields,hydrated),
            creditNoteFormConfig.fields
        );
    },[form,creditNoteFormConfig.fields]);

    const creditNoteCustomFieldNodes=creditNoteFormConfig.fields.filter(field=>field.custom).map(field=>{
        const state=getFieldState(field,{...preparedCreditNoteForm,...(preparedCreditNoteForm.customFields||{})});
        if(!state.visible)return null;
        return(
            <div className={`col-md-${Math.min(12,Math.max(1,Number(field.width)||6))}`} key={field.key}>
                <ConfiguredField
                    field={field}
                    value={preparedCreditNoteForm.customFields?.[field.key]??preparedCreditNoteForm[field.key]??field.defaultValue??""}
                    onChange={value=>updateCreditNoteCustomField(field,value)}
                    onRecordChange={record=>updateCreditNoteCustomField(
                        field,
                        record?.[field.dataSource?.valueField||"_id"]??"",
                        record
                    )}
                    lookupRecords={field.dataSource?.resource?creditNoteLookupRecords[field.dataSource.resource]||[]:[]}
                    onLookupSearch={searchCreditNoteLookupRecords}
                    options={field.options||[]}
                    required={state.required}
                    readOnly={state.readOnly}
                    disabled={state.disabled||saving}
                    help={field.helpText}
                />
            </div>
        );
    }).filter(Boolean);

    const creditNoteCustomFieldError=values=>{
        const formValues={...(values||{}),...((values||{}).customFields||{})};
        const missing=creditNoteFormConfig.fields.filter(field=>field.custom&&!field.formula).find(field=>{
            const state=getFieldState(field,formValues);
            if(!state.visible||!state.required||state.disabled)return false;
            const value=values?.customFields?.[field.key]??values?.[field.key];
            return value===undefined||value===null||String(value).trim()==="";
        });
        return missing?`Please complete “${missing.label}” before saving the Credit Note.`:"";
    };

    const totals = useMemo(() => {
        if (form.creditMode === "AMOUNT") {
            const taxable = r2(n(form.manualTaxableAmount));
            const tax = r2((taxable * n(form.manualTaxRate)) / 100);
            const beforeRound = r2(taxable + tax);
            const grandTotal = Math.round(beforeRound);
            const roundOff = r2(grandTotal - beforeRound);
            return { subtotal: taxable, discount: 0, taxable, tax, beforeRound, grandTotal, roundOff };
        }
        const subtotal = r2(items.reduce((sum, item) => sum + n(item.gross), 0));
        const discount = r2(items.reduce((sum, item) => sum + n(item.discount), 0));
        const taxable = r2(items.reduce((sum, item) => sum + n(item.taxable), 0));
        const tax = r2(items.reduce((sum, item) => sum + n(item.tax), 0));
        const beforeRound = r2(taxable + tax);
        const grandTotal = Math.round(beforeRound);
        const roundOff = r2(grandTotal - beforeRound);
        return { subtotal, discount, taxable, tax, beforeRound, grandTotal, roundOff };
    }, [items, form.creditMode, form.manualTaxableAmount, form.manualTaxRate]);
    const invoiceRemainingCredit = useMemo(() => {
        if (!selectedOrder) return 0;
        if (selectedOrder.remainingCreditTotal !== undefined) {
            return Math.max(0, r2(selectedOrder.remainingCreditTotal));
        }
        const orderTotal = invoiceTotal(selectedOrder);
        const alreadyCredited = n(selectedOrder.alreadyCreditedAmount);
        return Math.max(0, r2(orderTotal - alreadyCredited));
    }, [selectedOrder]);

    const invoiceDueAvailableForAdjustment = useMemo(() => {
        if (!selectedOrder) return 0;
        return Math.max(0, r2(n(selectedOrder.dueAmount)));
    }, [selectedOrder]);

    const loadCreditNotes = useCallback(async (nextFilters = filters) => {
        const requestId = ++creditNoteListRequestRef.current;
        try {
            setLoading(true);
            setListError("");
            const requestedPage = Math.max(1, Number(nextFilters.page) || 1);
            const params = {
                search: nextFilters.search || undefined,
                reason: nextFilters.reason || undefined,
                status: nextFilters.status || undefined,
                from: nextFilters.from || undefined,
                to: nextFilters.to || undefined,
                page: requestedPage,
                limit: PAGE_SIZE,
            };
            const response = await axios.get(`${API_BASE}/api/credit-notes`, {
                ...getAuthConfig(),
                params,
            });
            if (requestId !== creditNoteListRequestRef.current) return;

            const nextPagination = response.data?.pagination || { page: 1, pages: 1, total: 0 };
            const pageCount = Math.max(1, Number(nextPagination.pages) || 1);
            if (requestedPage > pageCount) {
                // A deletion can remove the last page. Request the last page
                // instead of replacing the list with an empty result.
                setFilters(current => current.page === requestedPage
                    ? { ...current, page: pageCount }
                    : current
                );
                return;
            }

            setCreditNotes(Array.isArray(response.data?.creditNotes) ? response.data.creditNotes : []);
            setPagination(nextPagination);
        } catch (error) {
            if (requestId !== creditNoteListRequestRef.current) return;
            if (error?.response?.status === 401) {
                localStorage.removeItem("token");
            }
            setListError(getErrorMessage(error));
        } finally {
            if (requestId === creditNoteListRequestRef.current) setLoading(false);
        }
    }, [filters]);

    useEffect(() => {
        loadCreditNotes(filters);
        return () => { creditNoteListRequestRef.current += 1; };
    }, [loadCreditNotes, filters]);

    useEffect(() => {
        let active = true;
        axios.get(`${API_BASE}/api/profile`, getAuthConfig())
            .then((response) => {
                if (active) setProfile(response.data || null);
            })
            .catch((error) => {
                console.error("Credit Note profile load failed:", error);
            });
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        const orderId = new URLSearchParams(window.location.search).get("orderId");
        if (!orderId) return;
        setView("create");
        loadOrder(orderId);
        // Keep the Credit Note page usable on refresh without repeatedly reloading the invoice.
        window.history.replaceState({}, document.title, window.location.pathname);
    }, []);

    useEffect(() => {
        return () => {
            invoiceSearchRequestRef.current+=1;
            loadOrderRequestRef.current+=1;
            if (searchTimer.current) clearTimeout(searchTimer.current);
            if (searchAbort.current) searchAbort.current.abort();
        };
    }, []);

    const searchInvoices = (value) => {
        const requestId=++invoiceSearchRequestRef.current;
        // Once the user starts a different search, a still-loading previous
        // invoice must not replace the text or close the new results menu.
        loadOrderRequestRef.current+=1;
        setLoading(false);
        setInvoiceSearch(value);
        setSearchResultsOpen(true);
        if (searchTimer.current) clearTimeout(searchTimer.current);
        if (searchAbort.current) searchAbort.current.abort();
        setOrderLoading(false);

        if (!value.trim()) {
            setOrders([]);
            return;
        }

        searchTimer.current = setTimeout(async () => {
            if(requestId!==invoiceSearchRequestRef.current)return;
            const controller = new AbortController();
            searchAbort.current = controller;
            try {
                setOrderLoading(true);
                const response = await axios.get(`${API_BASE}/api/credit-notes/invoices/search`, {
                    ...getAuthConfig(),
                    params: { q: value.trim(), limit: 15 },
                    signal: controller.signal,
                });
                if(requestId!==invoiceSearchRequestRef.current||controller.signal.aborted)return;
                setOrders(response.data?.orders || []);
            } catch (error) {
                if(requestId===invoiceSearchRequestRef.current&&error?.code!=="ERR_CANCELED"){
                    setError(getErrorMessage(error));
                }
            } finally {
                if(requestId===invoiceSearchRequestRef.current)setOrderLoading(false);
            }
        }, 300);
    };

    const loadOrder = async (orderId, excludeCreditNoteId = "", existingNote = null) => {
        const requestId=++loadOrderRequestRef.current;
        invoiceSearchRequestRef.current+=1;
        if(searchTimer.current)clearTimeout(searchTimer.current);
        if(searchAbort.current)searchAbort.current.abort();
        setOrderLoading(false);
        try {
            setLoading(true);
            setError("");
            const response = await axios.get(`${API_BASE}/api/credit-notes/available/${orderId}`, {
                ...getAuthConfig(),
                params: excludeCreditNoteId ? { excludeCreditNoteId } : undefined,
            });
            if(requestId!==loadOrderRequestRef.current)return;
            const availableResponse = response.data;
            const payload = availableResponse?.order;
            if (!payload) throw new Error("Invoice not found.");

            const availableItems = Array.isArray(availableResponse?.items) ? availableResponse.items : [];
            const normalizedOrder = {
                ...payload,
                roundOffFinalRevenue: n(payload.invoiceTotal ?? payload.roundOffFinalRevenue ?? payload.finalRevenue ?? 0),
                alreadyCreditedAmount: n(payload.previouslyCreditedTotal),
                remainingCreditTotal: n(payload.remainingCreditTotal),
            };

            setSelectedOrder(normalizedOrder);
            setInvoiceSearch(payload.orderNumber || "");
            setSearchResultsOpen(false);
            setOrders([]);
            const existingItems = Array.isArray(existingNote?.items) ? existingNote.items : [];
            setItems(availableItems.map((item) => {
                const existing = existingItems.find((x) => String(x.sourceSubOrderId) === String(item._id));
                return calculateCreditLine({

                _id: item._id,
                designNumber: item.designNumber || "",
                orderName: item.orderName || "",
                hsnCode: item.hsnCode ?? "",
                qtyUnit: item.qtyUnit || "PCS",
                originalQuantity: n(item.quantity),
                originalMTR: n(item.MTR),
                originalShortPcs: n(item.shortPcs),
                previouslyCreditedQuantity: n(item.previouslyCreditedQuantity),
                previouslyCreditedMTR: n(item.previouslyCreditedMTR),
                availableCreditQty: n(item.availableQuantity),
                unitPrice: n(item.unitPrice),
                discountRate: n(payload.discountRate),
                taxRate: n(payload.taxPercentage),
                billedQuantity: n(item.billedQuantity),
                creditMTR: existing?.MTR > 0 ? n(existing.MTR) : 0,
                creditQuantity: existing?.quantity > 0 ? n(existing.quantity) : 0,
            });
            }));

            if (!existingNote) {
                setForm((current) => ({
                    ...current,
                    originalOrderId: payload._id,
                    adjustmentAmount: 0,
                    refundAmount: 0,
                    manualTaxRate: n(payload.taxPercentage ?? 5),
                }));
            } else {
                setForm((current) => ({
                    ...current,
                    originalOrderId: payload._id,
                    manualTaxRate: current.manualTaxRate || n(payload.taxPercentage ?? 5),
                }));
            }
        } catch (error) {
            if(requestId===loadOrderRequestRef.current)setError(getErrorMessage(error));
        } finally {
            if(requestId===loadOrderRequestRef.current)setLoading(false);
        }
    };
    loadOrderRef.current=loadOrder;

    const startNew = () => {
        loadOrderRequestRef.current+=1;
        invoiceSearchRequestRef.current+=1;
        if(searchTimer.current)clearTimeout(searchTimer.current);
        if(searchAbort.current)searchAbort.current.abort();
        setLoading(false);
        setOrderLoading(false);
        setSearchParams(previous=>{const next=new URLSearchParams(previous);next.delete("customize");return next;});
        setView("create");
        setSelectedOrder(null);
        setItems([]);
        setInvoiceSearch("");
        setOrders([]);
        setSearchResultsOpen(false);
        setForm(syncConfiguredCustomFields(
            applyFormulas(creditNoteFormConfig.fields,buildConfiguredDefaults(emptyForm(),creditNoteFormConfig.fields)),
            creditNoteFormConfig.fields
        ));
        setPreviewNote(null);
        setError("");
        setSuccess("");
    };

    useEffect(()=>{
        const orderId=searchParams.get("originalOrderId");
        if(!orderId){openInvoicePrefillRef.current="";return;}
        if(openInvoicePrefillRef.current===orderId)return;
        openInvoicePrefillRef.current=orderId;
        const params=new URLSearchParams(searchParams);
        params.delete("originalOrderId");
        setSearchParams(params,{replace:true});
        setView("create");
        setSelectedOrder(null);
        setItems([]);
        setError("");
        setSuccess("");
        loadOrderRef.current?.(orderId);
    },[searchParams,setSearchParams]);

    const updateItem = (index, field, value) => {
        setItems((current) => current.map((item, itemIndex) => {
            if (itemIndex !== index) return item;
            const next = { ...item };
            const numeric = n(value);
            const max = n(item.availableCreditQty);
            if (field === "creditQuantity" || field === "creditMTR") {
                next[field] = Math.max(0, Math.min(max, numeric));
            } else {
                next[field] = value;
            }
            return calculateCreditLine(next);
        }));
    };

    const clearAllItemCredits = () => {
        setItems((current) => current.map((item) => calculateCreditLine({
            ...item,
            creditQuantity: 0,
            creditMTR: 0,
        })));
        setForm((current) => ({ ...current, adjustmentAmount: 0, refundAmount: 0 }));
    };

    const applyAllAvailable = () => {
        setItems((current) => current.map((item) => calculateCreditLine({
            ...item,
            creditQuantity: item.qtyUnit === "MTR" ? 0 : n(item.availableCreditQty),
            creditMTR: item.qtyUnit === "MTR" ? n(item.availableCreditQty) : 0,
        })));
    };

    useEffect(() => {
        if (!selectedOrder || !form.autoSettlement) return;
        const total = totals.grandTotal;
        const dueAvailable = invoiceDueAvailableForAdjustment;
        if (total <= 0) {
            setForm((current) => ({ ...current, adjustmentAmount: 0, refundAmount: 0, customerCreditAmount: 0 }));
            return;
        }
        const adjustment = Math.min(total, dueAvailable);
        const refund = r2(total - adjustment);
        setForm((current) => ({
            ...current,
            adjustmentAmount: adjustment,
            refundAmount: refund,
            customerCreditAmount: 0,
        }));
    }, [totals.grandTotal, selectedOrder, invoiceDueAvailableForAdjustment, form.autoSettlement]);

    const validateClient = () => {
        if (!form.creditNoteDate) return "Credit Note date is required.";
        if (!form.reason) return "Reason is required.";
        if (!selectedOrder?._id) return "Please select an original invoice.";

        const activeItems = items.filter((item) => getCreditQty(item) > 0);
        if (form.creditMode === "ITEM" && !activeItems.length) return "Enter credit quantity for at least one item.";
        if (form.creditMode === "AMOUNT" && n(form.manualTaxableAmount) <= 0) return "Enter a valid taxable credit amount.";

        for (const item of activeItems) {
            if (getCreditQty(item) > n(item.availableCreditQty) + 0.000001) {
                return `${item.orderName || "Item"}: credit quantity exceeds the remaining quantity.`;
            }
        }

        if (totals.grandTotal <= 0) return "Credit Note total must be greater than zero.";
        if (totals.grandTotal > invoiceRemainingCredit + 0.000001) {
            return "Credit Note total exceeds the remaining creditable value of the invoice.";
        }
        if (r2(n(form.adjustmentAmount) + n(form.refundAmount)) !== r2(totals.grandTotal)) {
            return "Adjustment and refund must exactly equal the Credit Note total.";
        }
        if (n(form.adjustmentAmount) > invoiceDueAvailableForAdjustment + 0.000001) {
            return "Adjustment cannot exceed the invoice's remaining due amount.";
        }
        if (n(form.customerCreditAmount) < 0) return "Customer credit cannot be negative.";
        if (n(form.refundAmount) > 0 && !form.refundMethod) return "Select a refund method.";
        if (r2(n(form.adjustmentAmount) + n(form.refundAmount) + n(form.customerCreditAmount)) !== r2(totals.grandTotal)) return "Adjustment, refund and customer credit must exactly equal the Credit Note total.";
        if (form.stockAffecting && (form.creditMode !== "ITEM" || form.reason !== "Sales Return")) return "Stock return is allowed only for item-based Sales Return credits.";
        if (view === "edit" && !String(form.creditNoteNumber || "").trim()) return "Credit Note number is required.";
        if (n(form.customerCreditAmount) > 0 && !selectedOrder?.clientId) return "Customer credit requires a client on the original invoice.";
        return "";
    };

    const save = async () => {
        const customMessage=creditNoteCustomFieldError(preparedCreditNoteForm);
        if(customMessage){
            setError(customMessage);
            return;
        }
        const message = validateClient();
        if (message) {
            setError(message);
            return;
        }

        try {
            setSaving(true);
            setError("");
            const response = await axios.post(
                `${API_BASE}/api/credit-notes`,
                {
                    creditNoteDate: form.creditNoteDate,
                    reason: form.reason,
                    creditMode: form.creditMode,
                    originalOrderId: form.originalOrderId,
                    stockAffecting: Boolean(form.stockAffecting),
                    settlement: {
                        adjustmentType: form.adjustmentType,
                        adjustmentAmount: r2(form.adjustmentAmount),
                        refundAmount: r2(form.refundAmount),
                        refundMethod: form.refundAmount > 0 ? form.refundMethod : null,
                        customerCreditAmount: r2(form.customerCreditAmount),
                    },
                    manualCredit: form.creditMode === "AMOUNT" ? {
                        taxableAmount: r2(form.manualTaxableAmount),
                        taxRate: r2(form.manualTaxRate),
                    } : undefined,
                    note: form.note.trim(),
                    customFields:preparedCreditNoteForm.customFields||{},
                    items: form.creditMode === "ITEM" ? items
                        .filter((item) => getCreditQty(item) > 0)
                        .map((item) => ({
                            sourceSubOrderId: item._id,
                            quantity: item.qtyUnit === "MTR" ? 0 : r2(item.creditQuantity),
                            MTR: item.qtyUnit === "MTR" ? r2(item.creditMTR) : 0,
                            discountRate: r2(item.discountRate),
                            taxRate: r2(item.taxRate),
                        })) : [],
                },
                getAuthConfig()
            );

            const note = response.data?.creditNote;
            setPreviewNote(note);
            setSuccess(`Credit Note ${note?.creditNoteNumber || ""} created successfully.`);
            setView("preview");
            await loadCreditNotes({ ...filters, page: 1 });
        } catch (error) {
            showCreditNoteActionError(error);
        } finally {
            setSaving(false);
        }
    };

    const openNote = async (id) => {
        try {
            setLoading(true);
            setError("");
            const response = await axios.get(`${API_BASE}/api/credit-notes/${id}`, getAuthConfig());
            setPreviewNote(response.data?.creditNote);
            setView("preview");
        } catch (error) {
            setError(getErrorMessage(error));
        } finally {
            setLoading(false);
        }
    };

    useEffect(()=>{
        const creditNoteId=searchParams.get("openCreditNote");
        if(!creditNoteId)return;
        const params=new URLSearchParams(searchParams);
        params.delete("openCreditNote");
        setSearchParams(params,{replace:true});
        axios.get(API_BASE+"/api/credit-notes/"+encodeURIComponent(creditNoteId),getAuthConfig())
            .then(response=>{
                const note=response.data?.creditNote;
                if(note){setPreviewNote(note);setView("preview");}
                else setError("The linked Credit Note could not be found.");
            })
            .catch(error=>setError(getErrorMessage(error)));
    },[searchParams,setSearchParams]);

    const startEditNote = async (note) => {
        if (!note || note.status === "Cancelled") {
            setError("Cancelled Credit Notes cannot be edited.");
            return;
        }

        try {
            setLoading(true);
            setError("");
            const response = await axios.get(
                `${API_BASE}/api/credit-notes/${note._id}`,
                getAuthConfig()
            );
            const fullNote = response.data?.creditNote;
            if (!fullNote) throw new Error("Credit Note not found.");

            const orderId = fullNote.originalOrderId?._id || fullNote.originalOrderId;
            const settlement = fullNote.settlement || {};

            setEditingNote({ _id: fullNote._id });
            setForm({
                ...emptyForm(),
                creditNoteNumber: fullNote.creditNoteNumber || "",
                creditNoteDate: fullNote.creditNoteDate
                    ? formatDateInput(fullNote.creditNoteDate)
                    : today(),
                reason: fullNote.reason || "Other",
                originalOrderId: orderId || "",
                creditMode: fullNote.creditMode || "ITEM",
                adjustmentType: settlement.adjustmentType || "Outstanding",
                adjustmentAmount: n(settlement.adjustmentAmount),
                refundAmount: n(settlement.refundAmount),
                refundMethod: settlement.refundMethod || "Cash",
                customerCreditAmount: n(settlement.customerCreditAmount),
                autoSettlement: false,
                stockAffecting: Boolean(fullNote.stockAffecting),
                manualTaxableAmount: n(fullNote.manualCredit?.taxableAmount),
                manualTaxRate: n(fullNote.manualCredit?.taxRate ?? fullNote.originalOrder?.taxPercentage ?? 5),
                note: fullNote.note || "",
                customFields:fullNote.customFields||{}
            });
            setForm(previous=>{
                const hydrated=hydrateConfiguredValues(previous,creditNoteFormConfig.fields);
                return syncConfiguredCustomFields(
                    applyFormulas(creditNoteFormConfig.fields,hydrated),
                    creditNoteFormConfig.fields
                );
            });

            setView("edit");
            await loadOrder(orderId, fullNote._id, fullNote);
            setPreviewNote(fullNote);
            setSuccess("");
        } catch (error) {
            setError(getErrorMessage(error));
        } finally {
            setLoading(false);
        }
    };

    const updateNote = async () => {
        if (!editingNote?._id) return;

        const customMessage=creditNoteCustomFieldError(preparedCreditNoteForm);
        if(customMessage){
            setError(customMessage);
            return;
        }
        const message = validateClient();
        if (message) {
            setError(message);
            return;
        }

        try {
            setSaving(true);
            setError("");

            const response = await axios.put(
                `${API_BASE}/api/credit-notes/${editingNote._id}`,
                {
                    creditNoteNumber: form.creditNoteNumber.trim(),
                    creditNoteDate: form.creditNoteDate,
                    reason: form.reason,
                    creditMode: form.creditMode,
                    originalOrderId: form.originalOrderId,
                    stockAffecting: Boolean(form.stockAffecting),
                    settlement: {
                        adjustmentType: "Outstanding",
                        adjustmentAmount: r2(form.adjustmentAmount),
                        refundAmount: r2(form.refundAmount),
                        refundMethod: form.refundAmount > 0 ? form.refundMethod : null,
                        customerCreditAmount: r2(form.customerCreditAmount),
                    },
                    manualCredit: form.creditMode === "AMOUNT"
                        ? {
                            taxableAmount: r2(form.manualTaxableAmount),
                            taxRate: r2(form.manualTaxRate),
                        }
                        : undefined,
                    note: form.note.trim(),
                    customFields:preparedCreditNoteForm.customFields||{},
                    items: form.creditMode === "ITEM"
                        ? items.filter((item) => getCreditQty(item) > 0).map((item) => ({
                            sourceSubOrderId: item._id,
                            quantity: item.qtyUnit === "MTR" ? 0 : r2(item.creditQuantity),
                            MTR: item.qtyUnit === "MTR" ? r2(item.creditMTR) : 0,
                            discountRate: r2(item.discountRate),
                            taxRate: r2(item.taxRate),
                        }))
                        : [],
                },
                getAuthConfig()
            );

            const updated = response.data?.creditNote;
            setPreviewNote(updated);
            setEditingNote(null);
            setSuccess(response.data?.message || "Credit Note updated successfully.");
            setView("preview");
            await loadCreditNotes({ ...filters, page: 1 });
        } catch (error) {
            showCreditNoteActionError(error);
        } finally {
            setSaving(false);
        }
    };

    const deleteNote = async (id) => {
        if (!id) return;
        if (!window.confirm("Cancel this Credit Note? The accounting effect will be reversed and the record will be marked as Cancelled. This action cannot be undone.")) return;

        const cancellationReason = window.prompt(
            "Enter a cancellation reason (required for audit):",
            ""
        );
        if (cancellationReason === null) return;
        if (!cancellationReason.trim()) {
            setError("Cancellation reason is required.");
            return;
        }

        try {
            setCancellingId(id);
            setError("");
            const response = await axios.delete(
                `${API_BASE}/api/credit-notes/${id}`,
                {
                    ...getAuthConfig(),
                    data: { reason: cancellationReason.trim() },
                }
            );
            setSuccess(response.data?.message || "Credit Note deleted successfully.");
            await loadCreditNotes(filters);
            if (previewNote?._id === id) {
                setPreviewNote(response.data?.creditNote || null);
                setView("preview");
            }
        } catch (error) {
            showCreditNoteActionError(error);
        } finally {
            setCancellingId(null);
        }
    };

    const print = async () => {
        if (!previewNote?._id) return;

        const printWindow = window.open("", "_blank");
        if (!printWindow) {
            setError("Please allow pop-ups to print the Credit Note.");
            return;
        }

        printWindow.document.open();
        printWindow.document.write(
            "<p style='font-family:Arial,sans-serif;padding:24px'>Preparing Credit Note...</p>"
        );
        printWindow.document.close();

        try {
            const response = await axios.get(
                `${API_BASE}/api/credit-notes/${previewNote._id}/print`,
                {
                    ...getAuthConfig(),
                    responseType: "text",
                }
            );

            printWindow.document.open();
            printWindow.document.write(response.data);
            printWindow.document.close();
            printWindow.focus();
        } catch (error) {
            console.error("Credit Note print error:", error);
            printWindow.close();
            setError(
                error?.response?.data?.message ||
                error?.message ||
                "Unable to print Credit Note."
            );
        }
    };

    const hasActiveCreditNoteFilters = Boolean(
        filters.search.trim() || filters.reason || filters.status || filters.from || filters.to
    );

    return (
        <div className="container-fluid py-3">
            <style>{`
                .credit-note-page .form-control:focus, .credit-note-page .form-select:focus { box-shadow: 0 0 0 .2rem rgba(13,110,253,.12); }
                .credit-note-page .table th { white-space: nowrap; }
                .credit-note-sheet { max-width: 1100px; margin: 0 auto; background: #fff; border: 1px solid #d9dee5; padding: 34px; box-shadow: 0 8px 30px rgba(0,0,0,.06); position: relative; }
                .cn-header { display: flex; justify-content: space-between; gap: 24px; padding-bottom: 18px; border-bottom: 2px solid #1f2937; }
                .cn-company { flex: 1; }
                .cn-company-name { font-size: 25px; font-weight: 800; color: #111827; }
                .cn-company-title { margin-top: 2px; color: #4b5563; font-weight: 600; }
                .cn-company-address, .cn-company-contact { margin-top: 4px; color: #4b5563; }
                .cn-document { min-width: 270px; text-align: right; }
                .cn-document-title { font-size: 28px; font-weight: 900; letter-spacing: .8px; margin-bottom: 8px; }
                .cn-meta-row { display: flex; justify-content: flex-end; gap: 9px; margin-top: 3px; color: #6b7280; }
                .cn-meta-row strong { color: #111827; }
                .cn-status { display: inline-block; margin-top: 9px; padding: 4px 10px; border: 1px solid #6b7280; font-size: 10px; font-weight: 800; letter-spacing: .6px; }
                .cn-status.cancelled { border-color: #b91c1c; color: #b91c1c; }
                .cn-info-grid { display: grid; grid-template-columns: 1.2fr .8fr; gap: 14px; margin: 16px 0; }
                .cn-info-box, .cn-total-box { border: 1px solid #d1d5db; border-radius: 6px; padding: 13px; }
                .cn-section-label { font-size: 10px; color: #6b7280; text-transform: uppercase; letter-spacing: .7px; font-weight: 800; margin-bottom: 6px; }
                .cn-bold { font-weight: 800; color: #111827; margin-bottom: 2px; }
                .cn-muted { color: #6b7280; }
                .cn-items-table { margin-bottom: 0; }
                .cn-items-table thead th { background: #1f2937 !important; color: #fff; font-size: 11px; }
                .cn-settlement-row { display: flex; justify-content: space-between; gap: 14px; border-bottom: 1px dashed #e5e7eb; padding: 6px 0; }
                .cn-note-box { margin-top: 12px; padding: 9px 11px; background: #f8fafc; border-left: 3px solid #1f2937; }
                .cn-amount-words { margin-top: 14px; padding-top: 11px; border-top: 1px dashed #d1d5db; }
                .cn-total-row { display: flex; justify-content: space-between; padding: 4px 0; gap: 12px; }
                .cn-grand-row { display: flex; justify-content: space-between; gap: 12px; margin-top: 7px; padding-top: 9px; border-top: 2px solid #111827; font-size: 18px; font-weight: 900; }
                .cn-footer { display: flex; justify-content: space-between; gap: 24px; margin-top: 22px; padding-top: 14px; border-top: 1px solid #d1d5db; }
                .cn-signature { min-width: 220px; text-align: center; padding-top: 26px; }
                .cn-print-footer { margin-top: 18px; padding-top: 9px; border-top: 1px solid #e5e7eb; text-align: center; font-size: 10px; color: #6b7280; }
                .credit-note-cancelled-stamp { position: absolute; top: 170px; right: 70px; transform: rotate(-14deg); border: 4px solid #b91c1c; color: #b91c1c; font-weight: 900; font-size: 28px; letter-spacing: 2px; padding: 10px 20px; opacity: .16; pointer-events: none; }
                .invoice-search-menu { max-height: 320px; overflow-y: auto; z-index: 1080; }
                @media print {
                    @page { size: A4; margin: 10mm; }
                    body { background: #fff !important; }
                    .no-print { display: none !important; }
                    .container-fluid { padding: 0 !important; margin: 0 !important; }
                    .credit-note-page { width: 100% !important; }
                    .credit-note-print { display: block !important; }
                    .credit-note-list, .credit-note-create { display: none !important; }
                    .credit-note-sheet { max-width: none; margin: 0; border: 0; box-shadow: none; padding: 0; }
                    .credit-note-cancelled-stamp { opacity: .18; }
                    .table-responsive { overflow: visible !important; }
                    .cn-items-table { font-size: 10px; }
                    .cn-items-table th, .cn-items-table td { padding: 5px 4px !important; }
                }
            `}</style>

            <div className="credit-note-page">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 no-print">
                    <div>
                        <h3 className="mb-1 fw-bold">Credit Note Management</h3>
                        <div className="text-muted small">Create, track, print and cancel invoice-linked Credit Notes.</div>
                    </div>
                    <div className="d-flex flex-wrap gap-2">
                        <button type="button" className="btn btn-light border" onClick={()=>setCustomFormSettingsOpen(true)}>
                            <i className="bi bi-sliders me-1"></i>Customize extra details
                        </button>
                        <div className="btn-group">
                            <button className={`btn ${view === "list" ? "btn-primary" : "btn-outline-primary"}`} onClick={() => setView("list")}>Credit Notes</button>
                            <button className={`btn ${view === "create" ? "btn-primary" : "btn-outline-primary"}`} onClick={startNew}>+ Create Credit Note</button>
                        </div>
                    </div>
                </div>

                {error && (
                    <div className="alert alert-danger alert-dismissible no-print" role="alert">
                        <strong>Error:</strong> {error}
                        {recoveryActionRequired && (
                            <div className="mt-2 d-flex flex-wrap align-items-center gap-2">
                                <span className="small">
                                    {recoveryIssueId ? `Recovery reference: ${recoveryIssueId}` : "This operation needs manual reconciliation."}
                                </span>
                                <button
                                    type="button"
                                    className="btn btn-outline-danger btn-sm"
                                    onClick={() => navigate(`/financial-recovery?issueId=${encodeURIComponent(recoveryIssueId)}`)}
                                >
                                    Open Financial Recovery
                                </button>
                            </div>
                        )}
                        <button
                            type="button"
                            className="btn-close"
                            aria-label="Dismiss error"
                            onClick={() => {
                                setError("");
                                setRecoveryActionRequired(false);
                                setRecoveryIssueId("");
                            }}
                        />
                    </div>
                )}
                {view === "list" && listError && (
                    <div className="alert alert-danger d-flex flex-wrap align-items-center gap-2 no-print" role="alert">
                        <div className="flex-grow-1">
                            <div className="fw-semibold">Credit Notes could not be refreshed.</div>
                            <div className="small">{creditNotes.length ? "Your last loaded Credit Notes are still shown below." : listError}</div>
                        </div>
                        <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => loadCreditNotes(filters)} disabled={loading}>
                            {loading ? "Refreshing…" : "Try again"}
                        </button>
                    </div>
                )}
                {success && <div className="alert alert-success no-print">{success}</div>}

                {view === "list" && (
                    <div className="card border-0 shadow-sm credit-note-list">
                        <div className="card-body">
                            <div className="row g-2 mb-3 no-print">
                                <div className="col-xl-3 col-lg-4">
                                    <input className="form-control" value={filters.search} placeholder="Search CN / invoice / client / GSTIN" onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value, page: 1 }))} />
                                </div>
                                <div className="col-xl-2 col-lg-3">
                                    <select className="form-select" value={filters.reason} onChange={(e) => setFilters((f) => ({ ...f, reason: e.target.value, page: 1 }))}>
                                        <option value="">All Reasons</option>
                                        {REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                                    </select>
                                </div>
                                <div className="col-xl-1 col-lg-2"><select className="form-select" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value, page: 1 }))}><option value="">Status</option><option>Posted</option><option>Cancelled</option></select></div>
                                <div className="col-xl-2 col-lg-3"><input type="date" className="form-control" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value, page: 1 }))} /></div>
                                <div className="col-xl-2 col-lg-3"><input type="date" className="form-control" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value, page: 1 }))} /></div>
                                <div className="col-xl-2 col-lg-2"><button className="btn btn-outline-secondary w-100" onClick={() => setFilters({ search: "", reason: "", status: "", from: "", to: "", page: 1 })}>Reset Filters</button></div>
                            </div>

                                                        <DynamicTable
                                tableKey="credit-notes.list"
                                mobileCardView
                                autoOpenSettings={searchParams.get("customize")==="list"}
                                rows={creditNotes}
                                getRowKey={note=>note._id}
                                loading={loading}
                                emptyText={listError && !creditNotes.length ? "Credit Notes could not be loaded. Try again above." : hasActiveCreditNoteFilters ? "No Credit Notes match these filters. Reset filters to see all records." : "No Credit Notes yet. Create a Credit Note when you need to record a return or adjustment."}
                                columns={[
                                    {key:"creditNoteNumber",label:"CN No."},
                                    {key:"creditNoteDate",label:"Date",render:note=>formatDate(note.creditNoteDate)},
                                    {key:"originalInvoiceNumber",label:"Invoice",render:note=>{
                                        const invoiceId=note.originalOrderId?._id||note.originalOrder?._id||note.originalOrderId;
                                        const label=note.originalInvoiceNumber||note.originalOrder?.orderNumber||"-";
                                        return invoiceId?<button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={()=>navigate("/orders?openInvoice="+encodeURIComponent(invoiceId))}>{label} <i className="bi bi-arrow-up-right ms-1"/></button>:label;
                                    }},
                                    {key:"companyName",label:"Client",render:note=>note.clientId?(
                                        <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={()=>navigate("/clients?openClient="+encodeURIComponent(note.clientId?._id||note.clientId))}>{note.companyName||"Open customer"} <i className="bi bi-arrow-up-right ms-1"/></button>
                                    ):(note.companyName||"-")},
                                    {key:"reason",label:"Reason"},
                                    {key:"status",label:"Status",render:note=><span className={`badge ${note.status==="Cancelled"?"text-bg-danger":"text-bg-success"}`}>{note.status}</span>},
                                    {key:"totals.grandTotal",label:"Total",render:note=>money(note?.totals?.grandTotal)},
                                    {key:"settlement.adjustmentAmount",label:"Adjustment",render:note=>money(note?.settlement?.adjustmentAmount)},
                                    {key:"settlement.refundAmount",label:"Refund",render:note=>money(note?.settlement?.refundAmount)},
                                ]}
                                actionColumn={{
                                    label:"Actions",
                                    locked:true,
                                    render:note=>(
                                        <div className="btn-group btn-group-sm">
                                            <button className="btn btn-outline-primary" onClick={()=>openNote(note._id)}>View</button>
                                            <button className="btn btn-outline-secondary" onClick={async()=>{setPreviewNote(note);setView("preview");}}>Print</button>
                                            {note.status==="Posted"&&<button className="btn btn-outline-warning" onClick={()=>startEditNote(note)}>Edit</button>}
                                            {note.status==="Posted"&&<button className="btn btn-outline-danger" disabled={cancellingId===note._id} onClick={()=>deleteNote(note._id)}>{cancellingId===note._id?"...":"Cancel"}</button>}
                                        </div>
                                    )
                                }}
                            />

                            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-3 no-print">
                                <small className="text-muted">{pagination.total || 0} Credit Note{pagination.total === 1 ? "" : "s"} found</small>
                                <div className="btn-group btn-group-sm" aria-label="Credit Note pages">
                                    <button type="button" className="btn btn-outline-secondary" disabled={loading || (pagination.page || 1) <= 1} onClick={() => setFilters((f) => ({ ...f, page: Math.max(1, (pagination.page || f.page || 1) - 1) }))}>Previous</button>
                                    <button type="button" className="btn btn-outline-secondary" disabled aria-live="polite">{pagination.page || 1} / {pagination.pages || 1}</button>
                                    <button type="button" className="btn btn-outline-secondary" disabled={loading || (pagination.page || 1) >= (pagination.pages || 1)} onClick={() => setFilters((f) => ({ ...f, page: (pagination.page || f.page || 1) + 1 }))}>Next</button>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {(view === "create" || view === "edit") && (
                    <div className="card border-0 shadow-sm credit-note-create">
                        <div className="card-body">
                            <div className="credit-note-form-header d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                                <div>
                                    <h5 className="fw-bold mb-1">{view === "edit" ? "Edit Credit Note" : "Create Credit Note"}</h5>
                                    <div className="text-muted small">
                                        {view === "edit"
                                            ? "Edit all financial details below. The original invoice link remains fixed for audit safety."
                                            : "Select an invoice, choose what to credit, review the automatic settlement, then post."}
                                    </div>
                                </div>
                                <div className="d-flex flex-wrap gap-2 align-items-center">
                                    {view === "edit" && (
                                        <input
                                            className="form-control form-control-sm"
                                            style={{ minWidth: 190 }}
                                            value={form.creditNoteNumber}
                                            maxLength={16}
                                            onChange={(e) => setForm((f) => ({ ...f, creditNoteNumber: e.target.value.toUpperCase() }))}
                                            placeholder="Credit Note Number"
                                        />
                                    )}
                                    <select className="form-select form-select-sm" value={form.creditMode} onChange={(e) => setForm((f) => ({ ...f, creditMode: e.target.value }))}>
                                        <option value="ITEM">Item Based</option>
                                        <option value="AMOUNT">Amount Based</option>
                                    </select>
                                    {form.reason === "Sales Return" && (
                                        <div className="form-check form-switch border rounded px-4 py-2 mb-0">
                                            <input className="form-check-input" type="checkbox" checked={!!form.stockAffecting} onChange={(e) => setForm((f) => ({ ...f, stockAffecting: e.target.checked }))} id="stockAffecting" />
                                            <label className="form-check-label" htmlFor="stockAffecting">Return Stock</label>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="row g-3 mb-3">
                                <div className="col-md-3">
                                    <label className="form-label fw-semibold">Credit Note Date</label>
                                    <input type="date" className="form-control" value={form.creditNoteDate} onChange={(e) => setForm((f) => ({ ...f, creditNoteDate: e.target.value }))} />
                                </div>
                                <div className="col-md-3">
                                    <label className="form-label fw-semibold">Reason</label>
                                    <select className="form-select" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}>
                                        {REASONS.map((reason) => <option key={reason}>{reason}</option>)}
                                    </select>
                                </div>
                                <div className="col-md-6 position-relative">
                                    <label className="form-label fw-semibold">Original Invoice / Bill</label>
                                    {view === "edit" ? (
                                        <div className="form-control bg-light">
                                            <strong>{selectedOrder?.orderNumber || invoiceSearch || "-"}</strong>
                                            <span className="text-muted ms-2">Original invoice cannot be changed after posting.</span>
                                        </div>
                                    ) : (
                                        <>
                                            <input className="form-control" value={invoiceSearch} placeholder="Search Invoice No., Client or GSTIN" onFocus={() => setSearchResultsOpen(Boolean(invoiceSearch))} onChange={(e) => searchInvoices(e.target.value)} />
                                            {searchResultsOpen && invoiceSearch.trim() && (
                                                <div className="position-absolute bg-white border rounded shadow-sm w-100 invoice-search-menu">
                                                    {orderLoading
                                                        ? <div className="p-3 text-muted">Searching invoices...</div>
                                                        : orders.length === 0
                                                            ? <div className="p-3 text-muted">No matching invoices.</div>
                                                            : orders.map((order) => (
                                                                <button type="button" key={order._id} className="dropdown-item p-3 border-bottom text-start" onClick={() => loadOrder(order._id)}>
                                                                    <div className="fw-semibold">{order.orderNumber}</div>
                                                                    <div className="small">{order.companyName || "-"} {order.gstNumber ? `• ${order.gstNumber}` : ""}</div>
                                                                    <div className="small text-muted">{formatDate(order.orderDate)} • {money(invoiceTotal(order))}</div>
                                                                </button>
                                                            ))}
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>
                            </div>

                            {!selectedOrder&&searchParams.get("customize")==="items"&&(
                                <div className="card border mb-3">
                                    <div className="card-body">
                                        <div className="fw-semibold mb-1">Credit Note item table</div>
                                        <div className="small text-muted mb-3">You can customize the item columns here. Choose an original invoice to load its creditable quantities.</div>
                                        <DynamicTable
                                            tableKey="credit-notes.items"
                                            autoOpenSettings
                                            rows={[]}
                                            emptyText="Choose an invoice above to load its items."
                                            columns={[
                                                {key:"designNumber",label:"Design"},
                                                {key:"orderName",label:"Item"},
                                                {key:"hsnCode",label:"HSN"},
                                                {key:"qtyUnit",label:"Unit"},
                                                {key:"billedQuantity",label:"Invoice Qty"},
                                                {key:"previouslyCreditedQuantity",label:"Previous Credit"},
                                                {key:"availableCreditQty",label:"Available"},
                                                {key:"creditQuantity",label:"Credit Qty",locked:true},
                                                {key:"unitPrice",label:"Rate"},
                                                {key:"discountRate",label:"Disc %"},
                                                {key:"taxRate",label:"Tax %"},
                                                {key:"taxable",label:"Taxable"},
                                                {key:"tax",label:"Tax"},
                                                {key:"total",label:"Total"}
                                            ]}
                                        />
                                    </div>
                                </div>
                            )}

                            {selectedOrder && (
                                <>
                                    <div className="card border mb-3">
                                        <div className="card-body">
                                            <div className="row g-3">
                                                <div className="col-lg-3"><div className="small text-muted">Invoice Number</div><div className="fw-semibold">{selectedOrder.orderNumber}</div></div>
                                                <div className="col-lg-3"><div className="small text-muted">Invoice Date</div><div>{formatDate(selectedOrder.orderDate)}</div></div>
                                                <div className="col-lg-3"><div className="small text-muted">Client</div><div className="fw-semibold">{selectedOrder.companyName || "-"}</div></div>
                                                <div className="col-lg-3"><div className="small text-muted">GSTIN</div><div>{selectedOrder.gstNumber || "-"}</div></div>
                                                <div className="col-lg-3"><div className="small text-muted">Invoice Total</div><div className="fw-semibold">{money(invoiceTotal(selectedOrder))}</div></div>
                                                <div className="col-lg-3"><div className="small text-muted">Paid</div><div>{money(selectedOrder.paidAmount)}</div></div>
                                                <div className="col-lg-3"><div className="small text-muted">Current Due</div><div className="text-danger fw-semibold">{money(selectedOrder.dueAmount)}</div></div>
                                                <div className="col-lg-3"><div className="small text-muted">Remaining Creditable</div><div className="text-success fw-semibold">{money(invoiceRemainingCredit)}</div></div>
                                            </div>
                                        </div>
                                    </div>

                                    {form.creditMode === "AMOUNT" && (
                                        <div className="card border mb-3">
                                            <div className="card-body">
                                                <h6 className="fw-bold">Manual Credit Amount</h6>
                                                <div className="row g-3">
                                                    <div className="col-md-6">
                                                        <label className="form-label">Taxable Credit Amount</label>
                                                        <input type="number" min="0" step="0.01" className="form-control" value={form.manualTaxableAmount} onChange={(e) => setForm((f) => ({ ...f, manualTaxableAmount: r2(e.target.value) }))} />
                                                    </div>
                                                    <div className="col-md-6">
                                                        <label className="form-label">Tax Rate %</label>
                                                        <input type="number" min="0" max="100" step="0.01" className="form-control" value={form.manualTaxRate} onChange={(e) => setForm((f) => ({ ...f, manualTaxRate: r2(e.target.value) }))} />
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {form.creditMode === "ITEM" && (
                                        <DynamicTable
                                            tableKey="credit-notes.items"
                                            mobileCardView
                                            mobilePrimaryColumnKey="orderName"
                                            wrapperClassName="table-responsive border rounded mb-3"
                                            rows={items}
                                            getRowKey={item=>item._id}
                                            emptyText="No creditable items found."
                                            columns={[
                                                    {key:"designNumber",label:"Design",render:item=>item.designNumber||"-"},
                                                    {key:"orderName",label:"Item",render:item=>item.orderName||"-"},
                                                    {key:"hsnCode",label:"HSN",render:item=>item.hsnCode||"-"},
                                                    {key:"qtyUnit",label:"Unit",render:item=>item.qtyUnit||"PCS"},
                                                    {key:"billedQuantity",label:"Invoice Qty",render:item=>n(item.billedQuantity)>0?n(item.billedQuantity).toFixed(2):(n(item.availableCreditQty)+(item.qtyUnit==="MTR"?n(item.previouslyCreditedMTR):n(item.previouslyCreditedQuantity))).toFixed(2)},
                                                    {key:"previouslyCreditedQuantity",label:"Previous Credit",render:item=>item.qtyUnit==="MTR"?n(item.previouslyCreditedMTR).toFixed(2):n(item.previouslyCreditedQuantity).toFixed(2)},
                                                    {key:"availableCreditQty",label:"Available",render:item=><span className="fw-semibold text-success">{n(item.availableCreditQty).toFixed(2)}</span>},
                                                    {key:"creditQuantity",label:"Credit Qty",locked:true,render:(item,index)=>(
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            max={n(item.availableCreditQty)}
                                                            step="0.01"
                                                            className="form-control form-control-sm"
                                                            value={item.qtyUnit==="MTR"?item.creditMTR:item.creditQuantity}
                                                            onChange={e=>updateItem(index,item.qtyUnit==="MTR"?"creditMTR":"creditQuantity",e.target.value)}
                                                        />
                                                    )},
                                                    {key:"unitPrice",label:"Rate",render:item=>money(item.unitPrice)},
                                                    {key:"discountRate",label:"Disc %",render:item=>n(item.discountRate).toFixed(2)},
                                                    {key:"taxRate",label:"Tax %",render:item=>n(item.taxRate).toFixed(2)},
                                                    {key:"taxable",label:"Taxable",render:item=>money(item.taxable)},
                                                    {key:"tax",label:"Tax",render:item=>money(item.tax)},
                                                    {key:"total",label:"Total",render:item=>money(item.total)},
                                                ]}
                                        />
                                    )}

                                    {form.creditMode === "ITEM" && (
                                        <div className="d-flex flex-wrap gap-2 mb-3 no-print">
                                            <button className="btn btn-outline-primary btn-sm" onClick={applyAllAvailable}>Credit All Available</button>
                                            <button className="btn btn-outline-secondary btn-sm" onClick={clearAllItemCredits}>Clear Quantities</button>
                                        </div>
                                    )}

                                    <div className="card border mb-3">
                                        <div className="card-body">
                                            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                                                <div>
                                                    <h6 className="fw-bold mb-1">Additional Credit Note details</h6>
                                                    <div className="small text-muted">Optional return, inspection and approval information. These details do not change credit totals or settlement.</div>
                                                </div>
                                                <button type="button" className="btn btn-sm btn-light border" onClick={()=>setCustomFormSettingsOpen(true)}>
                                                    <i className="bi bi-sliders me-1"></i>Customize fields
                                                </button>
                                            </div>
                                            {creditNoteFormConfig.loading?(
                                                <div className="small text-muted"><span className="spinner-border spinner-border-sm me-2"></span>Loading extra fields…</div>
                                            ):creditNoteCustomFieldNodes.length?(
                                                <div className="row g-3">{creditNoteCustomFieldNodes}</div>
                                            ):(
                                                <div className="border rounded-3 bg-light p-3 small text-muted">
                                                    Add fields such as return condition, inspected by, warehouse location or approval notes using “Customize fields”
                                                </div>
                                            )}
                                            {error&&error.includes("Additional Credit Note")&&<div className="small text-danger mt-2">{error}</div>}
                                        </div>
                                    </div>

                                    <div className="row g-3">
                                        <div className="col-lg-7">
                                            <div className="card border h-100">
                                                <div className="card-body">
                                                    <div className="d-flex justify-content-between align-items-center mb-2">
                                                        <div>
                                                            <h6 className="fw-bold mb-1">Settlement</h6>
                                                            <div className="small text-muted">{form.autoSettlement ? "Automatic: apply to invoice due first, then refund the remaining amount." : "Manual: enter the exact allocation of this Credit Note."}</div>
                                                        </div>
                                                        <div className="form-check form-switch">
                                                            <input className="form-check-input" type="checkbox" id="autoSettlement" checked={!!form.autoSettlement} onChange={(e) => setForm((f) => ({ ...f, autoSettlement: e.target.checked }))} />
                                                            <label className="form-check-label" htmlFor="autoSettlement">Automatic</label>
                                                        </div>
                                                    </div>

                                                    <div className="row g-3">
                                                        <div className="col-md-4">
                                                            <label className="form-label">Adjustment Type</label>
                                                            <select className="form-select" value={form.adjustmentType} disabled>
                                                                <option>Outstanding</option>
                                                            </select>
                                                        </div>
                                                        <div className="col-md-4">
                                                            <label className="form-label">Adjust Against Invoice Due</label>
                                                            <input type="number" className="form-control" min="0" max={invoiceDueAvailableForAdjustment} step="0.01" value={form.adjustmentAmount} readOnly={form.autoSettlement} onChange={(e) => setForm((f) => ({ ...f, adjustmentAmount: r2(e.target.value) }))} />
                                                            <div className="small text-muted mt-1">Maximum: {money(invoiceDueAvailableForAdjustment)}</div>
                                                        </div>
                                                        <div className="col-md-4">
                                                            <label className="form-label">Refund Amount</label>
                                                            <input type="number" className="form-control" min="0" max={totals.grandTotal} step="0.01" value={form.refundAmount} readOnly={form.autoSettlement} onChange={(e) => setForm((f) => ({ ...f, refundAmount: r2(e.target.value) }))} />
                                                        </div>
                                                        <div className="col-md-4">
                                                            <label className="form-label">Refund Method</label>
                                                            <select className="form-select" value={form.refundMethod} onChange={(e) => setForm((f) => ({ ...f, refundMethod: e.target.value }))}>
                                                                {REFUND_METHODS.map((method) => <option key={method}>{method}</option>)}
                                                            </select>
                                                        </div>
                                                        <div className="col-md-4">
                                                            <label className="form-label">Customer Credit</label>
                                                            <input type="number" className="form-control" min="0" max={totals.grandTotal} step="0.01" value={form.customerCreditAmount} readOnly={form.autoSettlement} onChange={(e) => setForm((f) => ({ ...f, customerCreditAmount: r2(e.target.value) }))} />
                                                        </div>
                                                        <div className="col-md-4">
                                                            <label className="form-label">Note</label>
                                                            <textarea className="form-control" rows="2" maxLength="1000" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                        <div className="col-lg-5">
                                            <div className="card border h-100">
                                                <div className="card-body">
                                                    <div className="d-flex justify-content-between"><span>Subtotal</span><span>{money(totals.subtotal)}</span></div>
                                                    <div className="d-flex justify-content-between"><span>Discount</span><span>{money(totals.discount)}</span></div>
                                                    <div className="d-flex justify-content-between"><span>Taxable</span><span>{money(totals.taxable)}</span></div>
                                                    <div className="d-flex justify-content-between"><span>Tax</span><span>{money(totals.tax)}</span></div>
                                                    <div className="d-flex justify-content-between"><span>Round Off</span><span>{money(totals.roundOff)}</span></div>
                                                    <hr />
                                                    <div className="d-flex justify-content-between fs-5 fw-bold"><span>Credit Note Total</span><span>{money(totals.grandTotal)}</span></div>
                                                    <div className="d-flex justify-content-between mt-2"><span>Invoice Adjustment</span><span>{money(form.adjustmentAmount)}</span></div>
                                                    <div className="d-flex justify-content-between"><span>Refund</span><span>{money(form.refundAmount)}</span></div>
                                                    <div className="d-flex justify-content-between"><span>Customer Credit</span><span>{money(form.customerCreditAmount)}</span></div>
                                                    <div className={`small mt-2 ${r2(n(form.adjustmentAmount) + n(form.refundAmount) + n(form.customerCreditAmount)) === r2(totals.grandTotal) ? "text-success" : "text-danger"}`}>
                                                        Allocated: {money(r2(n(form.adjustmentAmount) + n(form.refundAmount) + n(form.customerCreditAmount)))} / {money(totals.grandTotal)}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </>
                            )}

                            <div className="credit-note-save-actions d-flex justify-content-end gap-2 mt-3 no-print">
                                <button className="btn btn-outline-secondary" onClick={() => { setView("list"); setEditingNote(null); }}>Cancel</button>
                                <button className="btn btn-primary" disabled={saving || !selectedOrder} onClick={view === "edit" ? updateNote : save}>
                                    {saving ? <><span className="spinner-border spinner-border-sm me-2" />Saving...</> : (view === "edit" ? "Update Credit Note" : "Post Credit Note")}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {view === "preview" && previewNote && <div className="credit-note-print">
                    <div className="d-flex justify-content-end gap-2 flex-wrap mb-3 no-print"><button className="btn btn-outline-secondary" onClick={() => setView("list")}>Back</button>{(previewNote.originalOrderId?._id||previewNote.originalOrder?._id||previewNote.originalOrderId)&&<button className="btn btn-light border" onClick={()=>navigate("/orders?openInvoice="+encodeURIComponent(previewNote.originalOrderId?._id||previewNote.originalOrder?._id||previewNote.originalOrderId))}><i className="bi bi-receipt me-1"/>Original invoice</button>}{previewNote.clientId&&<button className="btn btn-light border" onClick={()=>navigate("/clients?openClient="+encodeURIComponent(previewNote.clientId?._id||previewNote.clientId))}><i className="bi bi-person me-1"/>Customer</button>}{previewNote.status === "Posted" && <><button className="btn btn-outline-warning" onClick={() => startEditNote(previewNote)}>Edit</button><button className="btn btn-outline-danger" onClick={() => deleteNote(previewNote._id)}>Cancel</button></>}<button className="btn btn-primary" onClick={print}>Print / Save PDF</button></div>
                    <CreditNotePrint note={previewNote} profile={profile} customFields={creditNoteFormConfig.fields} />
                </div>}
                <FormConfigurator
                    open={customFormSettingsOpen}
                    onClose={()=>setCustomFormSettingsOpen(false)}
                    title="Customize Credit Note extra details"
                    subtitle="Add optional return, inspection, warehouse and approval information. Credit amounts, settlements, invoice links and stock movements are not editable here."
                    fields={creditNoteFormConfig.fields}
                    onSave={creditNoteFormConfig.save}
                    onReset={async()=>{
                        const defaults=await creditNoteFormConfig.reset();
                        creditNoteFormConfig.setFields(defaults);
                        setCustomFormSettingsOpen(false);
                    }}
                    saving={creditNoteFormConfig.saving}
                />
            </div>
        </div>
    );
}

function CreditNotePrint({ note, profile, customFields=[] }) {
    const original = note?.originalOrder || {};
    const items = Array.isArray(note?.items) ? note.items : [];
    const totals = note?.totals || {};
    const settlement = note?.settlement || {};
    const customerName = note?.companyName || original?.companyName || "-";
    const customerAddress = [
        note?.Address || original?.Address,
        note?.City || original?.City,
        note?.State || original?.State,
        note?.pinCode || original?.pinCode,
    ].filter(Boolean).join(", ");
    const billedInvoiceTotal = invoiceTotal({
        invoiceTotal: note?.originalInvoiceTotal,
        roundOffFinalRevenue: original?.roundOffFinalRevenue,
        totalAmount: original?.totalAmount,
        finalRevenue: original?.finalRevenue,
    });
    const savedCustomFields=note?.customFields&&typeof note.customFields==="object"?note.customFields:{};
    const additionalDetails=(customFields||[]).filter(field=>field.custom).map(field=>{
        const value=savedCustomFields[field.key];
        const state=getFieldState(field,savedCustomFields);
        if(!state.visible||value===undefined||value===null||value==="")return null;
        const display=Array.isArray(value)?value.join(", "):typeof value==="boolean"?value?"Yes":"No":String(value);
        return {key:field.key,label:field.label||field.key,value:display};
    }).filter(Boolean);

    const amountInWords = (value) => {
        const ones = ["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
        const tens = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
        const below100 = (number) => {
            const numberValue = Math.floor(number);
            if (numberValue < 20) return ones[numberValue];
            return tens[Math.floor(numberValue / 10)] + (numberValue % 10 ? ` ${ones[numberValue % 10]}` : "");
        };
        const integer = Math.floor(n(value));
        const paise = Math.round((n(value) - integer) * 100);
        let remaining = integer;
        const parts = [];
        if (remaining >= 10000000) {
            parts.push(`${below100(Math.floor(remaining / 10000000))} Crore`);
            remaining %= 10000000;
        }
        if (remaining >= 100000) {
            parts.push(`${below100(Math.floor(remaining / 100000))} Lakh`);
            remaining %= 100000;
        }
        if (remaining >= 1000) {
            parts.push(`${below100(Math.floor(remaining / 1000))} Thousand`);
            remaining %= 1000;
        }
        if (remaining >= 100) {
            parts.push(`${ones[Math.floor(remaining / 100)]} Hundred`);
            remaining %= 100;
        }
        if (remaining > 0) parts.push(below100(remaining));
        let result = `Indian Rupees ${parts.length ? parts.join(" ") : "Zero"}`;
        if (paise > 0) result += ` and ${below100(paise)} Paise`;
        return result + " Only";
    };

    return (
        <div className="credit-note-sheet">
            {note?.status === "Cancelled" && <div className="credit-note-cancelled-stamp">CANCELLED</div>}

            <div className="cn-header">
                <div className="cn-company">
                    <div className="cn-company-name">{profile?.companyName || "Company"}</div>
                    {profile?.headerTitle && <div className="cn-company-title">{profile.headerTitle}</div>}
                    <div className="cn-company-address">{profile?.companyAddress || ""}</div>
                    {(profile?.phoneNumber1 || profile?.phoneNumber2) && (
                        <div className="cn-company-contact">
                            {profile?.phoneNumber1 && <span>Phone: {profile.phoneNumber1}</span>}
                            {profile?.phoneNumber2 && <span className="ms-2">{profile.phoneNumber2}</span>}
                        </div>
                    )}
                    {(profile?.gstin || profile?.pan) && (
                        <div className="cn-company-contact">
                            {profile?.gstin && <span>GSTIN: {profile.gstin}</span>}
                            {profile?.pan && <span className="ms-2">PAN: {profile.pan}</span>}
                        </div>
                    )}
                </div>

                <div className="cn-document">
                    <div className="cn-document-title">CREDIT NOTE</div>
                    <div className="cn-meta-row"><span>Credit Note No.</span><strong>{note?.creditNoteNumber || "-"}</strong></div>
                    <div className="cn-meta-row"><span>Date</span><strong>{formatDate(note?.creditNoteDate)}</strong></div>
                    <div className="cn-meta-row"><span>Reason</span><strong>{note?.reason || "-"}</strong></div>
                    <span className={`cn-status ${note?.status === "Cancelled" ? "cancelled" : "posted"}`}>
                        {(note?.status || "Posted").toUpperCase()}
                    </span>
                </div>
            </div>

            <div className="cn-info-grid">
                <div className="cn-info-box">
                    <div className="cn-section-label">Customer</div>
                    <div className="cn-bold">{customerName}</div>
                    <div>{customerAddress || "-"}</div>
                    <div className="cn-muted">GSTIN: {note?.gstNumber || original?.gstNumber || "-"}</div>
                </div>

                <div className="cn-info-box">
                    <div className="cn-section-label">Original Invoice</div>
                    <div><span className="cn-muted">Invoice No.:</span> <strong>{note?.originalInvoiceNumber || original?.orderNumber || "-"}</strong></div>
                    <div><span className="cn-muted">Invoice Date:</span> {formatDate(note?.originalInvoiceDate || original?.orderDate)}</div>
                    <div><span className="cn-muted">Invoice Total:</span> {money(billedInvoiceTotal)}</div>
                    {original?.paymentTerms && <div><span className="cn-muted">Payment Terms:</span> {original.paymentTerms}</div>}
                </div>
            </div>

            <div className="table-responsive">
                <table className="table table-bordered cn-items-table align-middle">
                    <thead>
                        <tr>
                            <th>#</th>
                            <th>Design</th>
                            <th>Description</th>
                            <th>HSN</th>
                            <th>Qty</th>
                            <th className="text-end">Rate</th>
                            <th className="text-end">Disc.</th>
                            <th className="text-end">Taxable</th>
                            <th className="text-end">Tax</th>
                            <th className="text-end">Amount</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.length ? items.map((item, index) => (
                            <tr key={item?._id || index}>
                                <td>{index + 1}</td>
                                <td>{item?.designNumber || "-"}</td>
                                <td>{item?.orderName || "-"}</td>
                                <td>{item?.hsnCode ?? "-"}</td>
                                <td>{item?.qtyUnit === "MTR" ? `${n(item?.MTR).toFixed(2)} MTR` : `${n(item?.quantity).toFixed(2)} ${item?.qtyUnit || "PCS"}`}</td>
                                <td className="text-end">{money(item?.unitPrice)}</td>
                                <td className="text-end">{n(item?.discountRate).toFixed(2)}%</td>
                                <td className="text-end">{money(item?.taxableAmount)}</td>
                                <td className="text-end">{money(item?.taxAmount)}</td>
                                <td className="text-end fw-semibold">{money(item?.lineTotal)}</td>
                            </tr>
                        )) : (
                            <tr><td colSpan="10" className="text-center py-4 text-muted">Manual amount-based Credit Note</td></tr>
                        )}
                    </tbody>
                </table>
            </div>

            <div className="row g-3 mt-1">
                <div className="col-md-7">
                    <div className="cn-info-box h-100">
                        <div className="cn-section-label">Settlement</div>
                        <div className="cn-settlement-row"><span>Adjustment against invoice</span><strong>{money(settlement?.adjustmentAmount)}</strong></div>
                        <div className="cn-settlement-row"><span>Refund</span><strong>{money(settlement?.refundAmount)}</strong></div>
                        {n(settlement?.refundAmount) > 0 && (
                            <div className="cn-settlement-row"><span>Refund Method</span><strong>{settlement?.refundMethod || "-"}</strong></div>
                        )}
                        {n(settlement?.customerCreditAmount) > 0 && (
                            <div className="cn-settlement-row"><span>Customer Credit</span><strong>{money(settlement?.customerCreditAmount)}</strong></div>
                        )}
                        {note?.note && (
                            <div className="cn-note-box"><strong>Note:</strong> {note.note}</div>
                        )}
                        <div className="cn-amount-words">
                            <div className="cn-section-label">Amount in Words</div>
                            <div className="fw-semibold">{amountInWords(totals?.grandTotal)}</div>
                        </div>
                    </div>
                </div>

                <div className="col-md-5">
                    <div className="cn-total-box">
                        <div className="cn-total-row"><span>Subtotal</span><span>{money(totals?.subtotal)}</span></div>
                        <div className="cn-total-row"><span>Discount</span><span>{money(totals?.discountAmount)}</span></div>
                        <div className="cn-total-row"><span>Taxable Amount</span><span>{money(totals?.taxableAmount)}</span></div>
                        <div className="cn-total-row"><span>Tax</span><span>{money(totals?.taxAmount)}</span></div>
                        <div className="cn-total-row"><span>Round Off</span><span>{money(totals?.roundOff)}</span></div>
                        <div className="cn-grand-row"><span>Total Credit</span><span>{money(totals?.grandTotal)}</span></div>
                    </div>
                </div>
            </div>

            {additionalDetails.length>0&&(
                <div className="cn-info-box mt-3">
                    <div className="cn-section-label">Additional details</div>
                    <div className="row g-2">
                        {additionalDetails.map(item=>(
                            <div className="col-md-6" key={item.key}>
                                <div className="small text-muted">{item.label}</div>
                                <div className="fw-semibold">{item.value}</div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className="cn-footer">
                <div>
                    {profile?.bankName && <div className="fw-semibold">{profile.bankName}</div>}
                    {profile?.accountNo && <div className="small">A/C No.: {profile.accountNo}</div>}
                    {profile?.branchName && <div className="small">Branch: {profile.branchName}</div>}
                    {profile?.ifsc && <div className="small">IFSC: {profile.ifsc}</div>}
                </div>
                <div className="cn-signature">
                    <div>Authorized Signatory</div>
                    <div className="small text-muted">{profile?.companyName || ""}</div>
                </div>
            </div>

            <div className="cn-print-footer">
                This Credit Note is linked to the original invoice shown above.
            </div>
        </div>
    );
}
