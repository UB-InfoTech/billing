import React,{useState} from "react";
import Navbar from "./components/Navbar";
import {Outlet,useLocation} from "react-router-dom";

export default function Layout(){
  const location=useLocation();
  const [collapsed,setCollapsed]=useState(()=>localStorage.getItem("sidebarCollapsed")==="true");
  const [mobileOpen,setMobileOpen]=useState(false);

  const handleCollapsedChange=updater=>{
    setCollapsed(prev=>{
      const next=typeof updater==="function"?updater(prev):updater;
      localStorage.setItem("sidebarCollapsed",String(next));
      return next;
    });
  };

  return(
    <div className={`app-layout ${collapsed?"sidebar-is-collapsed":""}`}>
      <a
        className="app-skip-link"
        href="#app-main-content"
        inert={mobileOpen}
        aria-hidden={mobileOpen}
      >Skip to main content</a>
      <Navbar
        collapsed={collapsed}
        setCollapsed={handleCollapsedChange}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />
      <main id="app-main-content" className="app-main" tabIndex={-1} aria-label="Main content" inert={mobileOpen} aria-hidden={mobileOpen}>
        <div key={location.pathname} className="page-transition">
          <Outlet/>
        </div>
      </main>
    </div>
  );
}
