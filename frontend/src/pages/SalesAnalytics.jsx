//using
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from 'axios';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
  ArcElement,
  PointElement,
  LineElement,
} from 'chart.js';
import { Bar, Pie, Line } from 'react-chartjs-2';
import DatePicker from 'react-date-picker';
import { saveAs } from 'file-saver';
import 'react-date-picker/dist/DatePicker.css';
import 'react-calendar/dist/Calendar.css';
import infoSVG from '../assets/info.svg';
import DynamicTable from "../components/DynamicTable";
import {getDateRangeBoundary} from "../utils/dateInput";
import FinancialMetrics from "../components/FinancialMetrics";
import {matchesSalesAnalyticsFilters,toggleVisibleSalesSelection} from "../utils/salesAnalyticsUtils";

// Register Chart.js components
ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  Title,
  Tooltip,
  Legend,
  ArcElement,
  PointElement,
  LineElement
);

import { ComposableMap, Geographies, Geography, ZoomableGroup } from 'react-simple-maps';



// Use a public GeoJSON URL instead of local file
const geoUrl = 'https://gist.githubusercontent.com/jbrobst/56c13bbbf9d97d187fea01ca62ea5112/raw/india_states.geojson';

const normalizeInvoiceRevenue = (order = {}) => {
  const roundedRevenue = Number(order.roundOffFinalRevenue);
  if (Number.isFinite(roundedRevenue) && roundedRevenue > 0) {
    return { ...order, roundOffFinalRevenue: roundedRevenue };
  }

  const totalAmount = Number(order.totalAmount);
  if (Number.isFinite(totalAmount) && totalAmount > 0) {
    return { ...order, roundOffFinalRevenue: totalAmount };
  }

  const finalRevenue = Number(order.finalRevenue);
  return {
    ...order,
    roundOffFinalRevenue: Number.isFinite(finalRevenue) && finalRevenue > 0
      ? Math.round(finalRevenue)
      : 0,
  };
};

const DEFAULT_REPORT_WIDGETS=[
  {key:"financialMetrics",title:"Financial metrics",visible:true,order:0},
  {key:"summary",title:"Sales snapshot",visible:true,order:1},
  {key:"salesByPeriod",title:"Sales by period",visible:true,order:2},
  {key:"orderCount",title:"Order count",visible:true,order:3},
  {key:"statusBreakdown",title:"Order status",visible:true,order:4},
  {key:"dailyTrend",title:"Daily sales trend",visible:true,order:5},
  {key:"indiaMap",title:"Sales by state",visible:true,order:6},
  {key:"ordersTable",title:"Order details",visible:true,order:7}
];

import "../index.css"

const SalesAnalytics = () => {

  const linkone = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/$/, "");
  
  const [salesData, setSalesData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError,setLoadError]=useState("");
  const [dateFilterError,setDateFilterError]=useState("");
  const salesDataRequestRef=useRef(0);
  const [showModal, setShowModal] = useState(false);
  const [modalData, setModalData] = useState({ title: '', orders: [] });
  const [startDate, setStartDate] = useState(new Date(new Date().setMonth(new Date().getMonth() - 2)));
  const [endDate, setEndDate] = useState(new Date());
  const [filteredSales, setFilteredSales] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [allOrders, setAllOrders] = useState([]);
  // New state for order status filters
  const [statusFilter, setStatusFilter] = useState('');
  const [orderNameFilter, setOrderNameFilter] = useState('');
  const [orderNumberFilter, setOrderNumberFilter] = useState('');
  const [selectedState, setSelectedState] = useState(null);
  const [position, setPosition] = useState({ coordinates: [78.9629, 20.5937], zoom: 1 });

  // Additional State
  const [addressFilter, setAddressFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [sortField, setSortField] = useState('orderDate');
  const [sortDirection, setSortDirection] = useState('desc');
  const [currentPage, setCurrentPage] = useState(1);
  // const [currentPage, setCurrentPage] = useState('');
  const [ordersPerPage] = useState(10); // Adjust as needed
  const [selectedOrders, setSelectedOrders] = useState([]);
  const [searchParams] = useSearchParams();
  const [reportWidgets,setReportWidgets]=useState(DEFAULT_REPORT_WIDGETS);




  useEffect(()=>{
    let cancelled=false;
    const loadReportConfig=async()=>{
      try{
        const response=await axios.get(`${linkone}/api/report-config`,{
          headers:{'x-auth-token':localStorage.getItem('token')||''}
        });
        if(!cancelled&&Array.isArray(response.data?.widgets)&&response.data.widgets.length){
          setReportWidgets(response.data.widgets.slice().sort((a,b)=>a.order-b.order));
        }
      }catch{
        // Keep the built-in report layout when settings are unavailable.
      }
    };
    loadReportConfig();
    return()=>{cancelled=true;};
  },[linkone]);

  const reportWidget=(key)=>reportWidgets.find(widget=>widget.key===key)||DEFAULT_REPORT_WIDGETS.find(widget=>widget.key===key)||{};
  const reportVisible=(key)=>reportWidget(key).visible!==false;
  const reportOrder=(key)=>Number(reportWidget(key).order??99);
  const reportTitle=(key)=>reportWidget(key).title||DEFAULT_REPORT_WIDGETS.find(widget=>widget.key===key)?.title||key;
  const reportStyle=(key)=>({order:reportOrder(key),display:reportVisible(key)?"":"none"});

  const fetchSalesData = useCallback(async () => {
    const requestId=++salesDataRequestRef.current;
    setLoading(true);
    setLoadError("");
    try {
      const requestConfig={headers:{'x-auth-token':localStorage.getItem('token')||''}};
      const [salesResponse,ordersResponse]=await Promise.all([
        axios.get(`${linkone}/api/order/sales-analytics`,requestConfig),
        axios.get(`${linkone}/api/order/all-orders`,requestConfig)
      ]);
      if(requestId!==salesDataRequestRef.current)return;

      const nextSalesData=salesResponse.data||null;
      const nextOrders=(Array.isArray(ordersResponse.data)?ordersResponse.data:[]).map(normalizeInvoiceRevenue);
      setSalesData(nextSalesData);
      setFilteredSales(nextSalesData);
      setAllOrders(nextOrders);
    } catch (loadError) {
      if(requestId===salesDataRequestRef.current){
        setLoadError(loadError.response?.data?.message||"Sales reports could not be loaded. Check your connection and try again.");
      }
    } finally {
      if(requestId===salesDataRequestRef.current)setLoading(false);
    }
  },[linkone]);

  useEffect(()=>{
    fetchSalesData();
    return()=>{salesDataRequestRef.current+=1;};
  },[fetchSalesData]);

  const handleShowModal = (title, orders) => {
    setModalData({ title, orders });
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setSearchTerm('');
  };

  const filterByDateRange = () => {
    if (!salesData) return;

    // Support a start-only or end-only filter, matching the backend reports.
    // Clearing both dates and pressing Filter restores the unfiltered data.
    if (!startDate && !endDate) {
      setFilteredSales(salesData);
      return;
    }

    const startBoundary = getDateRangeBoundary(startDate, false);
    const endBoundary = getDateRangeBoundary(endDate, true);
    if (startBoundary && endBoundary && startBoundary > endBoundary) {
      setDateFilterError("The start date must be on or before the end date.");
      return;
    }
    setDateFilterError("");
    const filtered = { ...salesData };

    // The summary groups contain invoice records, while dailyTrend is already
    // aggregated. Filter each shape according to its own data structure.
    Object.keys(salesData).forEach(period => {
      const source = salesData[period];
      if (!Array.isArray(source?.orders)) return;

      const filteredOrders = source.orders.filter(order => {
        const orderDate = new Date(order.orderDate);
        return !Number.isNaN(orderDate.getTime()) &&
          (!startBoundary || orderDate >= startBoundary) &&
          (!endBoundary || orderDate <= endBoundary);
      });
      filtered[period] = {
        ...source,
        totalSales: filteredOrders.reduce(
          (sum, order) => sum + Number(order.roundOffFinalRevenue || order.finalRevenue || order.totalAmount || 0),
          0
        ),
        orderCount: filteredOrders.length,
        orders: filteredOrders,
      };
    });

    filtered.dailyTrend = (Array.isArray(salesData.dailyTrend) ? salesData.dailyTrend : [])
      .filter(item => {
        const day = new Date(String(item?._id || "") + "T00:00:00");
        return !Number.isNaN(day.getTime()) &&
          (!startBoundary || day >= startBoundary) &&
          (!endBoundary || day <= endBoundary);
      });

    setFilteredSales(filtered);
  };

  // Quote CSV cells and neutralize spreadsheet formulas in user-controlled text.
  const csvCell = (value) => {
    const text = value == null ? "" : String(value);
    const firstCharacter = text.trimStart().charAt(0);
    const beginsWithFormula = typeof value === "string" &&
      ["=", "+", "-", "@"].includes(firstCharacter);
    const safeText = beginsWithFormula ? "'" + text : text;
    const needsQuotes = safeText.includes(",") ||
      safeText.includes('"') ||
      safeText.includes("\r") ||
      safeText.includes("\n");
    return needsQuotes
      ? '"' + safeText.replace(/"/g, '""') + '"'
      : safeText;
  };

  const exportToCSV = () => {
    if (!filteredSales) return;
    const csvRows = [];
    const headers = ['Period', 'Total Sales', 'Order Count', 'Order Name', 'Revenue', 'Date'];
    csvRows.push(headers.map(csvCell).join(','));

    Object.keys(filteredSales)
      .filter(period => Array.isArray(filteredSales[period]?.orders))
      .forEach(period => {
      filteredSales[period].orders.forEach(order => {
        const row = [
          period,
          filteredSales[period].totalSales,
          filteredSales[period].orderCount,
          (Array.isArray(order.subOrders)
          ? order.subOrders.map(item => item.orderName || item.designNumber).filter(Boolean).join(", ")
          : order.orderName || ""),
          order.roundOffFinalRevenue,
          new Date(order.orderDate).toLocaleDateString(),
        ];
        csvRows.push(row.map(csvCell).join(','));
      });
    });

    const csvString = csvRows.join('\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    saveAs(blob, 'sales-analytics.csv');
  };

  // const exportToCSV = () => {
  //   const csvRows = [];
  //   const headers = ['Period', 'Total Sales', 'Order Count', 'Order Name', 'Revenue', 'Date', 'Address', 'State', 'City'];
  //   csvRows.push(headers.join(','));

  //   Object.keys(filteredSales).forEach(period => {
  //     filteredSales[period].orders.forEach(order => {
  //       const row = [
  //         period,
  //         filteredSales[period].totalSales,
  //         filteredSales[period].orderCount,
  //         order.orderName,
  //         order.finalRevenue,
  //         new Date(order.orderDate).toLocaleDateString(),
  //         order.Address || '',
  //         order.State || '',
  //         order.City || '',
  //       ];
  //       csvRows.push(row.join(','));
  //     });
  //   });

  //   const csvString = csvRows.join('\n');
  //   const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
  //   saveAs(blob, 'sales-analytics.csv');
  // };

  // Filter orders for the Order Status Overview table


  // -----------------
  // const filteredOrders = allOrders.filter(order => {
  //   return (
  //     (statusFilter === '' || order.status === statusFilter) &&
  //     (orderNameFilter === '' || order.orderName.includes(orderNameFilter).toLowerCase()) &&
  //     // (orderNumberFilter === '' || order.orderNumber.includes(orderNumberFilter))
  //     // (orderNameFilter === '' || order.orderName.toLowerCase().includes(orderNameFilter.toLowerCase())) &&
  //     (orderNumberFilter === '' || order.orderNumber.toLowerCase().includes(orderNumberFilter.toLowerCase()))
  //   );
  // });
  // ----------

  const normalizeStateName = (name) => {
    const value = String(name || "").trim();
    if (!value) return "";
    const normalized = value.toLowerCase().replace(/\s+/g, " ");
    const stateMap = {
      AP: "Andhra Pradesh",
      AR: "Arunachal Pradesh",
      AS: "Assam",
      BR: "Bihar",
      CG: "Chhattisgarh",
      CH: "Chandigarh",
      DD: "Dadra and Nagar Haveli and Daman and Diu",
      DN: "Dadra and Nagar Haveli and Daman and Diu",
      DL: "Delhi",
      GA: "Goa",
      GJ: "Gujarat",
      HR: "Haryana",
      HP: "Himachal Pradesh",
      JK: "Jammu and Kashmir",
      JH: "Jharkhand",
      KA: "Karnataka",
      KL: "Kerala",
      LA: "Ladakh",
      LD: "Lakshadweep",
      MP: "Madhya Pradesh",
      MH: "Maharashtra",
      MN: "Manipur",
      ML: "Meghalaya",
      MZ: "Mizoram",
      NL: "Nagaland",
      OD: "Odisha",
      OR: "Odisha",
      PB: "Punjab",
      PY: "Puducherry",
      RJ: "Rajasthan",
      SK: "Sikkim",
      TN: "Tamil Nadu",
      TS: "Telangana",
      TR: "Tripura",
      UP: "Uttar Pradesh",
      UK: "Uttarakhand",
      UA: "Uttarakhand",
      WB: "West Bengal",
      AN: "Andaman and Nicobar Islands",
    };
    const upper = value.toUpperCase();
    if (stateMap[upper]) return stateMap[upper];
    return Object.values(stateMap).find(state => state.toLowerCase() === normalized) || value;
  };

  // Keep canceled invoices visible in the order list, but do not count them as
  // sales in the geographic report.
  const billableOrders = allOrders.filter(order => order.status !== "Cancelled");
  const stateData = billableOrders.reduce((acc, order) => {
    const normalizedState = normalizeStateName(order.State);
    if (!normalizedState) return acc;

    const city = String(order.City || "").trim() || "Unknown";
    const current = acc[normalizedState] || { orderCount: 0, totalSales: 0, cities: {} };
    current.orderCount += 1;
    current.totalSales += Number(order.roundOffFinalRevenue || 0);
    current.cities[city] = (current.cities[city] || 0) + 1;
    acc[normalizedState] = current;
    return acc;
  }, {});

  useEffect(()=>{
    if(searchParams.get("customize")!=="state-table"||selectedState)return;
    const firstState=Object.keys(stateData)[0];
    if(firstState)setSelectedState(firstState);
  },[searchParams,stateData,selectedState]);

  // const stateData = allOrders.reduce((acc, order) => {
  //   if (order.State) {
  //     acc[order.State] = {
  //       orderCount: (acc[order.State]?.orderCount || 0) + 1,
  //       totalSales: (acc[order.State]?.totalSales || 0) + (order.finalRevenue || 0),
  //       cities: {
  //         ..State]?.cities || {}),
  //         [order.City]: (acc[order.State]?.cities?.[order.City] || 0) + 1,
  //       },
  //     };
  //   }
  //   return acc;
  // }, {});

  const handleStateDoubleClick = (geo) => {
    const stateName = geo.properties.ST_NM;
    setSelectedState(stateName);
    const centroid = geo.properties.centroid || [78.9629, 20.5937]; // Fallback centroid
    setPosition({
      coordinates: centroid,
      zoom: 4,
    });
  };

  const resetMap = () => {
    setSelectedState(null);
    setPosition({ coordinates: [78.9629, 20.5937], zoom: 1 });
  };

  if (loading&&!filteredSales) return <div className="text-center mt-5" role="status"><h3>Loading sales reports...</h3></div>;
  if (!filteredSales&&loadError) return <div className="container mt-4"><div className="alert alert-warning d-flex align-items-center justify-content-between flex-wrap gap-2" role="alert"><span>{loadError}</span><button type="button" className="btn btn-sm btn-outline-primary" onClick={fetchSalesData}>Try again</button></div></div>;
  if (!filteredSales) return <div className="text-center mt-5"><h3>No data available</h3><button type="button" className="btn btn-outline-primary mt-2" onClick={fetchSalesData}>Refresh reports</button></div>;

  // Bar Chart Data (Total Sales)
  const barChartData = {
    labels: ['Today', 'Yesterday', 'This Week', 'This Month', 'Last Week', 'Last Month'],
    datasets: [{
      label: 'Total Sales (₹)',
      data: [
        filteredSales.today.totalSales,
        filteredSales.yesterday.totalSales,
        filteredSales.thisWeek.totalSales,
        filteredSales.thisMonth.totalSales,
        filteredSales.lastWeek.totalSales,
        filteredSales.lastMonth.totalSales,
      ],
      backgroundColor: 'rgba(75, 192, 192, 0.6)',
      borderColor: 'rgba(75, 192, 192, 1)',
      borderWidth: 1,
    }],
  };

  const barChartOptions = {
    responsive: true,
    plugins: {
      legend: { position: 'top' },
      title: { display: true, text: reportTitle('salesByPeriod') },
    },
    onClick: (event, elements) => {
      if (elements.length > 0) {
        const index = elements[0].index;
        const period = barChartData.labels[index].toLowerCase().replace(' ', '');
        handleShowModal(barChartData.labels[index], filteredSales[period].orders);
      }
    },
  };

  // Pie Chart Data (Order Count)
  const pieChartData = {
    labels: ['Today', 'Yesterday', 'This Week', 'This Month', 'Last Week', 'Last Month'],
    datasets: [{
      label: 'Order Count',
      data: [
        filteredSales.today.orderCount,
        filteredSales.yesterday.orderCount,
        filteredSales.thisWeek.orderCount,
        filteredSales.thisMonth.orderCount,
        filteredSales.lastWeek.orderCount,
        filteredSales.lastMonth.orderCount,
      ],
      backgroundColor: [
        'rgba(255, 99, 132, 0.6)',
        'rgba(255, 159, 64, 0.6)', // New color for Yesterday
        'rgba(54, 162, 235, 0.6)',
        'rgba(255, 206, 86, 0.6)',
        'rgba(75, 192, 192, 0.6)',
        'rgba(153, 102, 255, 0.6)',
      ],
      borderColor: [
        'rgba(255, 99, 132, 1)',
        'rgba(255, 159, 64, 1)', // New border color for Yesterday
        'rgba(54, 162, 235, 1)',
        'rgba(255, 206, 86, 1)',
        'rgba(75, 192, 192, 1)',
        'rgba(153, 102, 255, 1)',
      ],
      borderWidth: 1,
    }],
  };

  const pieChartOptions = {
    responsive: true,
    plugins: {
      legend: { position: 'top' },
      title: { display: true, text: reportTitle('orderCount') },
    },
    onClick: (event, elements) => {
      if (elements.length > 0) {
        const index = elements[0].index;
        const period = pieChartData.labels[index].toLowerCase().replace(' ', '');
        handleShowModal(pieChartData.labels[index], filteredSales[period].orders);
      }
    },
  };

  // Line Chart Data (Daily Sales for This Month)
  const dailySales = filteredSales.thisMonth.orders.reduce((acc, order) => {
    const date = new Date(order.orderDate).toLocaleDateString();
    acc[date] = (acc[date] || 0) + order.roundOffFinalRevenue;
    return acc;
  }, {});


  // Line Chart Data (Daily Sales for Last Month)
  const PreviousdailySales = filteredSales.lastMonth.orders.reduce((acc, order) => {
    const date = new Date(order.orderDate).toLocaleDateString();
    acc[date] = (acc[date] || 0) + order.roundOffFinalRevenue;
    return acc;
  }, {});

  const lineChartData = {
    labels: Object.keys(dailySales),
    datasets: [{
      label: 'Daily Sales (₹)',
      data: Object.values(dailySales),
      fill: false,
      borderColor: 'rgba(54, 162, 235, 1)',
      backgroundColor: 'rgba(54, 162, 235, 1)',
      tension: 0.1,
    },
    {
      label: ' previous Daily Sales (₹)',
      data: Object.values(PreviousdailySales),
      fill: false,
      borderColor: 'rgb(149, 247, 37)',
      backgroundColor: 'rgb(102, 235, 54)',
      tension: 0.1,
    }
    ],
  };

  const lineChartOptions = {
    responsive: true,
    plugins: {
      legend: { position: 'top' },
      title: { display: true, text: reportTitle('dailyTrend') },
    },
  };

  // Status Breakdown Pie Chart
  const statusBreakdown = allOrders.reduce((acc, order) => {
    acc[order.status] = (acc[order.status] || 0) + 1;
    return acc;
  }, {});

  const statusChartData = {
    labels: Object.keys(statusBreakdown),
    datasets: [{
      label: 'Order Status',
      data: Object.values(statusBreakdown),
      backgroundColor: [
        'rgba(54, 162, 235, 0.6)',
        'rgba(255, 206, 86, 0.6)',
        'rgba(153, 102, 255, 0.6)',
        'rgba(255, 99, 132, 0.6)',
        'rgba(75, 192, 192, 0.6)',
      ],
      borderColor: [
        'rgba(54, 162, 235, 1)',
        'rgba(255, 206, 86, 1)',
        'rgba(153, 102, 255, 1)',
        'rgba(255, 99, 132, 1)',
        'rgba(75, 192, 192, 1)',
      ],
      borderWidth: 1,
    }],
  };

  const statusChartOptions = {
    responsive: true,
    plugins: {
      legend: { position: 'top' },
      title: { display: true, text: reportTitle('statusBreakdown') },
    },
  };

  // ----------


  // Enhanced Filtering Logic
  const activeSalesFilters={
    status:statusFilter,
    orderName:orderNameFilter,
    orderNumber:orderNumberFilter,
    address:addressFilter,
    state:stateFilter,
    city:cityFilter
  };
  const filteredOrders = allOrders
    .filter(order=>matchesSalesAnalyticsFilters(order,activeSalesFilters))
    .sort((a, b) => {
      const aValue = a[sortField] || '';
      const bValue = b[sortField] || '';
      if (sortField === 'roundOffFinalRevenue' || sortField === 'finalRevenue') {
        return sortDirection === 'asc' ? (aValue || 0) - (bValue || 0) : (bValue || 0) - (aValue || 0);
      }
      if (sortField === 'orderDate') {
        return sortDirection === 'asc'
          ? new Date(aValue) - new Date(bValue)
          : new Date(bValue) - new Date(aValue);
      }
      return sortDirection === 'asc'
        ? aValue.toString().localeCompare(bValue.toString())
        : bValue.toString().localeCompare(aValue.toString());
    });

  // Pagination Logic
  const indexOfLastOrder = currentPage * ordersPerPage;
  const indexOfFirstOrder = indexOfLastOrder - ordersPerPage;
  const currentOrders = filteredOrders.slice(indexOfFirstOrder, indexOfLastOrder);

  // Sorting Handler
  const handleSort = (field) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
    setCurrentPage(1); // Reset to first page on sort
  };

  // Row Selection Handlers
  const toggleSelectOrder = orderId => {
    if(orderId===null||orderId===undefined||orderId==="")return;
    const selectedId=String(orderId);
    setSelectedOrders(previous=>
      previous.some(id=>String(id)===selectedId)
        ?previous.filter(id=>String(id)!==selectedId)
        :[...previous,selectedId]
    );
  };

  const toggleSelectAll = () => {
    setSelectedOrders(previous=>toggleVisibleSalesSelection(previous,currentOrders));
  };

  // Export only the records selected in the order table, or all filtered records.
  const exportOrdersToCSV=(orders,fileName)=>{
    const csvRows=[];
    const headers=['Date','Order Number','Order Name','Status','Revenue','Address','State','City'];
    csvRows.push(headers.map(csvCell).join(','));

    orders.forEach(order=>{
      const row=[
        order.orderDate?new Date(order.orderDate).toLocaleDateString():"",
        order.orderNumber,
        (Array.isArray(order.subOrders)
          ?order.subOrders.map(item=>item.orderName||item.designNumber).filter(Boolean).join(", ")
          :order.orderName||""),
        order.status,
        order.roundOffFinalRevenue||0,
        order.Address||order.address||"N/A",
        order.State||order.state||"N/A",
        order.City||order.city||"N/A"
      ];
      csvRows.push(row.map(csvCell).join(","));
    });

    saveAs(new Blob([csvRows.join("\n")],{type:"text/csv;charset=utf-8;"}),fileName);
  };

  const exportFilteredToCSV=()=>exportOrdersToCSV(filteredOrders,"filtered-order-status.csv");

  const exportSelectedToCSV=()=>{
    const selectedIds=new Set(selectedOrders.map(String));
    const selectedRecords=allOrders.filter(order=>selectedIds.has(String(order._id)));
    if(!selectedRecords.length)return;
    exportOrdersToCSV(selectedRecords,"selected-orders.csv");
  };

  return (
    // <div className="w-100 mx-3 mt-3">
    <div className="container mt-3">
      <h2>Analytics Dashboard</h2>
      {loadError&&<div className="alert alert-warning d-flex align-items-center justify-content-between flex-wrap gap-2" role="alert"><span>{loadError} Your last loaded report is still shown.</span><button type="button" className="btn btn-sm btn-outline-primary" onClick={fetchSalesData}>Retry</button></div>}
      {dateFilterError&&<div className="alert alert-warning py-2" role="alert">{dateFilterError}</div>}
      {loading&&filteredSales&&<div className="small text-secondary mb-2" role="status"><span className="spinner-border spinner-border-sm me-2"/>Refreshing report data...</div>}
      {/* : space-; */}

      <div className="card w-100 p-3 d-flex align-items-center">
        {/* Filters and Controls */}
        {/* <div className="d-flex justify-content-between mb-4 w-100"> */}
        <div className="d-flex justify-content-between flex-wrap gap-2 mb-4 w-100">

          <div className="d-flex gap-2">
            <div className="col-md-4 d-flex flex-column w-auto">
              <label className="form-label">Start Date:</label>
              <DatePicker
                onChange={setStartDate}
                value={startDate}
                className="form-control"
              />
            </div>
            <div className="col-md-4 d-flex flex-column w-auto">
              <label className="form-label">End Date:</label>
              <DatePicker
                onChange={setEndDate}
                value={endDate}
                className="form-control"
              />
            </div>
          </div>

          <div className="col-md-4 d-flex align-items-end">
            <button className="btn btn-primary me-2" onClick={filterByDateRange}>Filter</button>
            <button className="btn btn-success me-2" onClick={exportToCSV}>CSV</button>
            <button className="btn btn-info text-light" onClick={fetchSalesData}>Refresh</button>
          </div>
        </div>

        <div className="w-100 mb-3" style={reportStyle("financialMetrics")}>
          <FinancialMetrics startDate={startDate} endDate={endDate} title={reportTitle("financialMetrics")}/>
        </div>

        <div className="w-100 d-flex flex-wrap mb-3">
          <div className="d-flex flex-wrap justify-content-center pe-md-3 w-50 tab-w-100 sm-w-100" style={reportStyle("summary")}>
            {/* Summary Cards */}
            <div className="row g-3 p-1">
              {[
                { title: 'Today', data: filteredSales.today },
                { title: 'This Week', data: filteredSales.thisWeek },
                { title: 'This Month', data: filteredSales.thisMonth },
                { title: 'Yesterday', data: filteredSales.yesterday },
                { title: 'Last Week', data: filteredSales.lastWeek },
                { title: 'Last Month', data: filteredSales.lastMonth },
              ].map(item => (
                <div className="col-md-4" key={item.title}>
                  <div className="card">
                    <div className="card-body">
                      <div className="d-flex justify-content-between align-items-center mb-2">
                        <h5 className="card-title">{item.title}</h5>
                        <div
                          className="btn-sm"
                          onClick={() => handleShowModal(item.title, item.data.orders)}
                        >
                          <img src={infoSVG} alt="info" fill="#fff" />
                          {/* <i className="bi bi-info-circle"></i> */}
                        </div>
                      </div>
                      {/* <p className="card-text">Total Sales: ${item.data.totalSales}</p>
                      <span className="card-text">Order Count: {item.data.orderCount}</span> */}
                      <span className="card-text">Sales: ₹{item.data.totalSales}</span>
                      <br />
                      <span className="card-text">Orders: {item.data.orderCount}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className='w-50 tab-w-100 sm-w-100' style={reportStyle("salesByPeriod")}>
            {/* Bar graph */}
            <div className="card h-100">
              <div className="card-body"><Bar data={barChartData} options={barChartOptions} /></div>
            </div>
          </div>
        </div>

        <div className="d-flex flex-wrap w-100 mb-3 align-items-start">
          <div className="col-md-4 tab-w-100 sm-w-100 mb-3 mb-md-0" style={reportStyle("orderCount")}>
            <div className="card h-100">
              <div className="card-body"><Pie data={pieChartData} options={pieChartOptions} /></div>
            </div>
          </div>

          <div className="col-md-4 tab-w-100 sm-w-100 mb-3 mb-md-0" style={reportStyle("statusBreakdown")}>
            <div className="card h-100">
              <div className="card-body"><Pie data={statusChartData} options={statusChartOptions} /></div>
            </div>
          </div>

          <div className="col-md-4 tab-w-100 sm-w-100 mb-3 mb-md-0" style={reportStyle("dailyTrend")}>
            {Object.keys(dailySales).length > 0 && (
              <div className="card h-100">
                <div className="card-body"><Line data={lineChartData} options={lineChartOptions} /></div>
              </div>
            )}
          </div>
        </div>

        {/*  */}
        <div className="d-flex tab-flex-wrap sm-flex-wrap w-100 gap-3 pe-md-3">
          <div className="col-md-5 tab-w-100 sm-w-100" style={reportStyle("indiaMap")}>
            <div className="card">
              <div className="card-header d-flex justify-content-between align-items-center">
                <h5 className="card-title mb-0">{reportTitle("indiaMap")}</h5>
                {selectedState && (
                  <button className="btn btn-outline-secondary btn-sm" onClick={resetMap}>
                    Reset Zoom
                  </button>
                )}
              </div>
              <div className="card-body" style={{ background: 'linear-gradient(135deg, #f5f7fa, #c3cfe2)' }}>
                <ComposableMap
                  projection="geoMercator"
                  projectionConfig={{ scale: 310 }}
                  width={200}
                  height={210}
                >
                  <ZoomableGroup
                    center={position.coordinates}
                    // zoom={position.zoom}
                    // onMoveEnd={({ coordinates, zoom }) => {
                    //   setPosition({ coordinates, zoom });
                    // }}
                    disablepanning="false"
                    disablezooming="false"

                  >
                    {/* <ZoomableGroup
                  key={`${position.coordinates[0]}-${position.coordinates[1]}-${position.zoom}`}
                  center={position.coordinates}
                  zoom={position.zoom}
                  onMoveEnd={({ coordinates, zoom }) => {
                    setPosition({ coordinates, zoom });
                  }}
                  disablepanning="false"
                  disablezooming="false"
                > */}
                    <Geographies geography={geoUrl}>
                      {({ geographies }) =>
                        geographies.map(geo => {
                          const stateName = geo.properties.ST_NM;
                          const stateInfo = stateData[stateName] || { orderCount: 0, totalSales: 0 };
                          const isSelected = selectedState === stateName;
                          const fillColor = isSelected
                            ? '#FF4500'
                            : stateInfo.orderCount > 0
                              ? `rgba(75, 192, 192, ${Math.min(0.2 + stateInfo.orderCount * 0.05, 1)})`
                              : '#D3D3D3';

                          return (
                            <Geography
                              key={geo.rsmKey}
                              geography={geo}
                              fill={fillColor}
                              stroke="#FFFFFF"
                              strokeWidth={0.5}
                              style={{
                                default: { outline: 'none' },
                                hover: { fill: '#FFD700', outline: 'none', cursor: 'pointer' },
                                pressed: { outline: 'none' },
                              }}
                              // onDoubleClick={(e) => {
                              onClick={(e) => {
                                e.preventDefault(); // Prevent default behavior
                                e.stopPropagation(); // Stop event bubbling
                                handleStateDoubleClick(geo);
                              }}
                            />
                          );
                        })
                      }
                    </Geographies>
                  </ZoomableGroup>
                </ComposableMap>
                {selectedState && (
                  <div className="mt-3 p-3 bg-light rounded shadow">
                    <h5 className="text-center mb-3">{selectedState} Details</h5>
                    {stateData[selectedState] ? (
                      <DynamicTable
                          tableKey="sales-analytics.state-cities"
                          mobileCardView
                          mobilePrimaryColumnKey="city"
                          allowCustomFields={false}
                          autoOpenSettings={searchParams.get("customize")==="state-table"}
                          rows={Object.entries(stateData[selectedState].cities || {}).map(([city,count])=>({
                            city:city||"Unknown",
                            orderCount:count,
                            totalSales:billableOrders.filter(order=>normalizeStateName(order.State)===selectedState&&(String(order.City||"").trim()||"Unknown")===city).reduce((sum,order)=>sum+Number(order.roundOffFinalRevenue||0),0)
                          }))}
                          getRowKey={row=>row.city}
                          columns={[
                            {key:"city",label:"City"},
                            {key:"orderCount",label:"Order Count"},
                            {key:"totalSales",label:"Total Sales",render:row=>`₹${Number(row.totalSales||0).toFixed(2)}`}
                          ]}
                        />
                    ) : (
                      <p className="text-center">No data available for {selectedState}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Order Status Overview */}
          <div className="col-md-7 tab-w-100 sm-w-100" style={reportStyle("ordersTable")}>
            <div className="card">
              <div className="card-header d-flex justify-content-between align-items-center">
                <h5 className="card-title mb-0">{reportTitle("ordersTable")}</h5>
                <div className="d-flex flex-wrap align-items-center gap-2">
                  {selectedOrders.length>0&&(
                    <button
                      type="button"
                      className="btn btn-outline-primary btn-sm"
                      onClick={exportSelectedToCSV}
                    >
                      Export selected ({selectedOrders.length})
                    </button>
                  )}
                  <button type="button" className="btn btn-success btn-sm" onClick={exportFilteredToCSV}>
                    Export filtered data
                  </button>
                </div>
              </div>
              <div className="card-body">
                {/* Filters */}
                <div className="row mb-3 g-3">
                  <div className="col-12 col-sm-6 col-xl-4">
                    <label className="visually-hidden" htmlFor="sales-analytics-status-filter">Filter by invoice status</label>
                    <select
                      id="sales-analytics-status-filter"
                      className="form-select"
                      aria-label="Filter by invoice status"
                      value={statusFilter}
                      onChange={e=>{setStatusFilter(e.target.value);setCurrentPage(1);}}
                    >
                      <option value="">Statuses</option>
                      <option value="Pending">Pending</option>
                      <option value="In Process">In Process</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                      <option value="Dispatched">Dispatched</option>
                    </select>
                  </div>
                  <div className="col-12 col-sm-6 col-xl-4">
                    <label className="visually-hidden" htmlFor="sales-analytics-item-filter">Filter by item or order name</label>
                    <input
                      id="sales-analytics-item-filter"
                      type="search"
                      className="form-control"
                      placeholder="Item / order name"
                      aria-label="Filter by item or order name"
                      value={orderNameFilter}
                      onChange={e=>{setOrderNameFilter(e.target.value);setCurrentPage(1);}}
                    />
                  </div>
                  <div className="col-12 col-sm-6 col-xl-4">
                    <label className="visually-hidden" htmlFor="sales-analytics-bill-filter">Filter by bill number</label>
                    <input
                      id="sales-analytics-bill-filter"
                      type="text"
                      className="form-control"
                      placeholder="Filter by Bill No."
                      aria-label="Filter by bill number"
                      value={orderNumberFilter}
                      onChange={e=>{setOrderNumberFilter(e.target.value);setCurrentPage(1);}}
                    />
                  </div>
                  <div className="col-12 col-sm-6 col-xl-4">
                    <label className="visually-hidden" htmlFor="sales-analytics-state-filter">Filter by state</label>
                    <input
                      id="sales-analytics-state-filter"
                      type="search"
                      className="form-control"
                      placeholder="State"
                      aria-label="Filter by state"
                      value={stateFilter}
                      onChange={e=>{setStateFilter(e.target.value);setCurrentPage(1);}}
                    />
                  </div>
                  <div className="col-12 col-sm-6 col-xl-4">
                    <label className="visually-hidden" htmlFor="sales-analytics-address-filter">Filter by address</label>
                    <input
                      id="sales-analytics-address-filter"
                      type="search"
                      className="form-control"
                      placeholder="Address"
                      aria-label="Filter by address"
                      value={addressFilter}
                      onChange={e=>{setAddressFilter(e.target.value);setCurrentPage(1);}}
                    />
                  </div>
                  <div className="col-12 col-sm-6 col-xl-4">
                    <label className="visually-hidden" htmlFor="sales-analytics-city-filter">Filter by city</label>
                    <input
                      id="sales-analytics-city-filter"
                      type="search"
                      className="form-control"
                      placeholder="City"
                      aria-label="Filter by city"
                      value={cityFilter}
                      onChange={e=>{setCityFilter(e.target.value);setCurrentPage(1);}}
                    />
                  </div>
                </div>

                {/* Table */}
                <div className="table-responsive">
                  <DynamicTable
                    tableKey="sales-analytics.orders"
                    mobileCardView
                    mobilePrimaryColumnKey="orderNumber"
                    rows={currentOrders}
                    getRowKey={order=>order._id}
                    selectable
                    selectedIds={selectedOrders}
                    onToggleRow={id=>toggleSelectOrder(id)}
                    onToggleAll={()=>toggleSelectAll()}
                    onSort={handleSort}
                    autoOpenSettings={searchParams.get("customize")==="table"}
                    columns={[
                      {key:"orderDate",label:"Date",render:order=>order.orderDate?new Date(order.orderDate).toLocaleDateString():""},
                      {key:"orderNumber",label:"Bill No."},
                      {key:"status",label:"Status",render:order=><span className={`badge ${order.status==="Pending"?"bg-warning":order.status==="In Process"?"bg-info":order.status==="Completed"?"bg-success":order.status==="Cancelled"?"bg-danger":"bg-primary"}`}>{order.status}</span>},
                      {key:"roundOffFinalRevenue",label:"Revenue",render:order=>`₹${Number(order.roundOffFinalRevenue||0).toFixed(2)}`},
                      {key:"State",label:"State",render:order=>order.State||"N/A"},
                    ]}
                  />
                </div>

                {/* Pagination */}
                <div className="d-flex justify-content-between align-items-center mt-3">
                  <div>
                    Showing {currentOrders.length} of {filteredOrders.length} orders
                  </div>
                  <nav>
                    <ul className="pagination">
                      <li className={`page-item ${currentPage === 1 ? 'disabled' : ''}`}>
                        <button className="page-link" onClick={() => setCurrentPage(prev => prev - 1)}>
                          Previous
                        </button>
                      </li>
                      {Array.from({ length: Math.ceil(filteredOrders.length / ordersPerPage) }, (_, i) => (
                        <li key={i} className={`page-item ${currentPage === i + 1 ? 'active' : ''}`}>
                          <button className="page-link" onClick={() => setCurrentPage(i + 1)}>
                            {i + 1}
                          </button>
                        </li>
                      ))}
                      <li className={`page-item ${currentPage === Math.ceil(filteredOrders.length / ordersPerPage) ? 'disabled' : ''}`}>
                        <button className="page-link" onClick={() => setCurrentPage(prev => prev + 1)}>
                          Next
                        </button>
                      </li>
                    </ul>
                  </nav>
                </div>
              </div>
            </div>
          </div>
        </div>
        {/*  */}

      </div>

      {/* Charts */}
      <div className="row">
        <div className="col-md-6 mb-4">
        </div>
      </div>

      {/* Modal */}
      <div className={`modal fade ${showModal ? 'show d-block' : ''}`} tabIndex="-1" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }}>
        <div className="modal-dialog modal-lg">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title">{modalData.title} Bill Details</h5>
              <button type="button" className="btn-close" onClick={handleCloseModal}></button>
            </div>
            <div className="modal-body overflow-auto">
              <div className="mb-3">
                <input
                  type="text"
                  className="form-control"
                  placeholder="Search by Bill Name or No"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                />
              </div>
              {modalData.orders.length > 0 ? (
                <DynamicTable
                      tableKey="sales-analytics.period-orders"
                      mobileCardView
                      mobilePrimaryColumnKey="orderNumber"
                      autoOpenSettings={searchParams.get("customize")==="period-orders"}
                      rows={(modalData.orders||[]).filter(order=>order.orderNumber.toLowerCase().includes(searchTerm.toLowerCase()))}
                      getRowKey={order=>order._id}
                      columns={[
                        {key:"orderDate",label:"Date",render:order=>order.orderDate?new Date(order.orderDate).toLocaleDateString():""},
                        {key:"orderNumber",label:"Bill No."},
                        {key:"companyName",label:"Client"},
                        {key:"roundOffFinalRevenue",label:"Revenue",render:order=>`₹${Number(order.roundOffFinalRevenue||0).toFixed(2)}`},
                      ]}
                      footer={({visibleColumns})=>{
                        const filteredModalOrders=(modalData.orders||[]).filter(order=>order.orderNumber.toLowerCase().includes(searchTerm.toLowerCase()));
                        const total=filteredModalOrders.reduce((sum,p)=>sum+Number(p.roundOffFinalRevenue||0),0).toFixed(2);
                        return (
                          <tr>
                            {visibleColumns.map((column,index)=>(
                              <td key={column.key} className={column.key==="roundOffFinalRevenue"?"fw-bold":index===0?"text-end fw-bold":""}>
                                {column.key==="roundOffFinalRevenue" ? "₹"+total : index===0 ? "Total:" : ""}
                              </td>
                            ))}
                          </tr>
                        );
                      }}
                    />
              ) : (
                <p>No orders available for this period.</p>
              )}
            </div>

          </div>
        </div>
      </div>

    </div>
  );
};

export default SalesAnalytics;
