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
const Quotations=lazy(()=>import("./pages/Quotations.jsx"));
const PublicQuotation=lazy(()=>import("./pages/PublicQuotation.jsx"));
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

class RouteErrorBoundary extends React.Component {
  constructor(props){
    super(props);
    this.state={hasError:false};
  }

  static getDerivedStateFromError(){
    return {hasError:true};
  }

  componentDidCatch(error){
    console.error("Unable to load billing route:",error);
  }

  render(){
    if(this.state.hasError){
      return(
        <div className="d-flex flex-column align-items-center justify-content-center text-center py-5 px-3" role="alert">
          <div className="rounded-circle bg-light text-secondary d-flex align-items-center justify-content-center mb-3" style={{width:52,height:52}}>
            <i className="bi bi-cloud-slash fs-4" aria-hidden="true"/>
          </div>
          <h2 className="h5 mb-2">This page could not be opened</h2>
          <p className="text-secondary mb-3" style={{maxWidth:380}}>
            This page did not finish loading. Check your connection or reload to try again. Any unsaved changes on this page may be lost.
          </p>
          <button type="button" className="btn btn-primary" onClick={()=>window.location.reload()}>
            <i className="bi bi-arrow-clockwise me-2" aria-hidden="true"/>Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function ProtectedRoute({children}){
  return localStorage.getItem("token")?children:<Navigate to="/login" replace/>;
}

const protectedPage=Component=>(
  <ProtectedRoute>
    <RouteErrorBoundary>
      <Suspense fallback={<RouteLoading/>}>
        {React.createElement(Component)}
      </Suspense>
    </RouteErrorBoundary>
  </ProtectedRoute>
);

export default function App(){
  return(
    <Routes>
      <Route path="/login" element={<RouteErrorBoundary><Suspense fallback={<RouteLoading/>}><Login/></Suspense></RouteErrorBoundary>}/>
      <Route path="/register" element={<RouteErrorBoundary><Suspense fallback={<RouteLoading/>}><Register/></Suspense></RouteErrorBoundary>}/>
      <Route path="/quotation/:token" element={<RouteErrorBoundary><Suspense fallback={<RouteLoading/>}><PublicQuotation/></Suspense></RouteErrorBoundary>}/>
      <Route path="/" element={<Layout/>}>
        <Route index element={protectedPage(Home)}/>
        <Route path="dashboard" element={protectedPage(Home)}/>
        <Route path="analytics" element={protectedPage(SalesAnalytics)}/>
        <Route path="orders" element={protectedPage(Orders2)}/>
        <Route path="quotations" element={protectedPage(Quotations)}/>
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
