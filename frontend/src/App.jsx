import React,{lazy,Suspense} from "react";
import {Routes,Route,Navigate} from "react-router-dom";
import Layout from "./Layout.jsx";

const Home=lazy(()=>import("./pages/Home.jsx"));
const Login=lazy(()=>import("./pages/Login.jsx"));
const Register=lazy(()=>import("./pages/Register.jsx"));
const Clients=lazy(()=>import("./pages/Clients.jsx"));
const ClientFollowUps=lazy(()=>import("./pages/ClientFollowUps.jsx"));
const Deals=lazy(()=>import("./pages/Deals.jsx"));
const SalesPerformance=lazy(()=>import("./pages/SalesPerformance.jsx"));
const Orders2=lazy(()=>import("./pages/Order2.jsx"));
const Calendar=lazy(()=>import("./pages/Calendar.jsx"));
const SalesAnalytics=lazy(()=>import("./pages/SalesAnalytics.jsx"));
const Expenses=lazy(()=>import("./pages/Expenses.jsx"));
const AddExpense=lazy(()=>import("./pages/AddExpense.jsx"));
const EditExpense=lazy(()=>import("./pages/EditExpense.jsx"));
const ProductPage=lazy(()=>import("./pages/ProductPage.jsx"));
const Suppliers=lazy(()=>import("./pages/Suppliers.jsx"));
const Purchases=lazy(()=>import("./pages/Purchases.jsx"));
const Profile=lazy(()=>import("./pages/Profile.jsx"));
const BulkPayment=lazy(()=>import("./pages/BulkPayment.jsx"));
const CreditNote=lazy(()=>import("./pages/CreditNote.jsx"));
const Settings=lazy(()=>import("./pages/Settings.jsx"));
const FinancialRecoveryIssues=lazy(()=>import("./pages/FinancialRecoveryIssues.jsx"));

function RouteLoading(){
  return(
    <div className="d-flex justify-content-center align-items-center gap-2 py-5" role="status" aria-live="polite">
      <span className="spinner-border spinner-border-sm text-primary" aria-hidden="true"/>
      <span className="small text-secondary">Loading page…</span>
    </div>
  );
}

function ProtectedRoute({children}){
  return localStorage.getItem("token")?children:<Navigate to="/login" replace/>;
}

const protectedPage=Component=>(
  <ProtectedRoute>
    <Suspense fallback={<RouteLoading/>}>
      <Component/>
    </Suspense>
  </ProtectedRoute>
);

export default function App(){
  return(
    <Routes>
      <Route path="/login" element={<Suspense fallback={<RouteLoading/>}><Login/></Suspense>}/>
      <Route path="/register" element={<Suspense fallback={<RouteLoading/>}><Register/></Suspense>}/>
      <Route path="/" element={<Layout/>}>
        <Route index element={protectedPage(Home)}/>
        <Route path="dashboard" element={protectedPage(Home)}/>
        <Route path="analytics" element={protectedPage(SalesAnalytics)}/>
        <Route path="orders" element={protectedPage(Orders2)}/>
        <Route path="clients" element={protectedPage(Clients)}/>
        <Route path="follow-ups" element={protectedPage(ClientFollowUps)}/>
        <Route path="deals" element={protectedPage(Deals)}/>
        <Route path="sales-performance" element={protectedPage(SalesPerformance)}/>
        <Route path="products" element={protectedPage(ProductPage)}/>
        <Route path="suppliers" element={protectedPage(Suppliers)}/>
        <Route path="purchases" element={protectedPage(Purchases)}/>
        <Route path="expense" element={protectedPage(Expenses)}/>
        <Route path="add-expense" element={protectedPage(AddExpense)}/>
        <Route path="edit-expense/:id" element={protectedPage(EditExpense)}/>
        <Route path="calendar" element={protectedPage(Calendar)}/>
        <Route path="bulk-payment" element={protectedPage(BulkPayment)}/>
        <Route path="credit-notes" element={protectedPage(CreditNote)}/>
        <Route path="financial-recovery" element={protectedPage(FinancialRecoveryIssues)}/>
        <Route path="profile" element={protectedPage(Profile)}/>
        <Route path="settings" element={protectedPage(Settings)}/>
        <Route path="*" element={<Navigate to="/dashboard" replace/>}/>
      </Route>
      <Route path="*" element={<Navigate to="/login" replace/>}/>
    </Routes>
  );
}
