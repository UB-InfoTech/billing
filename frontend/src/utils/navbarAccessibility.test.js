import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const navbar=readFileSync(new URL("../components/Navbar.jsx",import.meta.url),"utf8");

test("mobile navigation is exposed as a labelled modal dialog only while open",()=>{
  assert.ok(navbar.includes('role={mobileOpen?"dialog":undefined}'));
  assert.ok(navbar.includes('aria-modal={mobileOpen?"true":undefined}'));
  assert.ok(navbar.includes('aria-label={mobileOpen?"Main navigation":undefined}'));
  assert.ok(navbar.includes('aria-haspopup="dialog" aria-controls="main-sidebar"'));
});

test("opening the mobile drawer moves focus inside and traps forward and reverse tab navigation",()=>{
  assert.ok(navbar.includes('const focusableSelector='));
  assert.ok(navbar.includes('const initialFocus=getFocusableElements().find(element=>element.classList.contains("sidebar-mobile-close"))'));
  assert.ok(navbar.includes('event.shiftKey&&(active===first||!sidebar.contains(active))'));
  assert.ok(navbar.includes('!event.shiftKey&&(active===last||!sidebar.contains(active))'));
});

test("Escape closes the mobile drawer and the close lifecycle restores scrolling and opener focus",()=>{
  assert.ok(navbar.includes('if(event.key==="Escape")'));
  assert.ok(navbar.includes("setMobileOpen(false)"));
  assert.ok(navbar.includes('document.body.style.overflow="hidden"'));
  assert.ok(navbar.includes("document.body.style.overflow=previousOverflow"));
  assert.ok(navbar.includes("const mobileToggle=mobileToggleRef.current;"));
  assert.ok(navbar.includes(":mobileToggle;"));
  assert.ok(navbar.includes("if(focusTarget&&focusTarget.getClientRects().length>0)focusTarget.focus();"));
});

test("opening the mobile drawer makes the entire background interface inert",()=>{
  const layout=readFileSync(new URL("../Layout.jsx",import.meta.url),"utf8");
  assert.ok(layout.includes('<main id="app-main-content" className="app-main" tabIndex={-1} aria-label="Main content" inert={mobileOpen} aria-hidden={mobileOpen}>'));
  assert.ok(navbar.includes('<header className="mobile-appbar" inert={mobileOpen} aria-hidden={mobileOpen}>'));
  assert.ok(navbar.includes('<nav className="mobile-bottom-nav" aria-label="Quick navigation" inert={mobileOpen} aria-hidden={mobileOpen}>'));
  assert.ok(navbar.includes('role={mobileOpen?"dialog":undefined}'));
});

test("short mobile landscape screens compact fixed navigation without removing safe-area space",()=>{
  const styles=readFileSync(new URL("../responsive.css",import.meta.url),"utf8");
  const compact=styles.slice(styles.lastIndexOf("/* Give short landscape screens"));
  assert.ok(compact.includes("@media (max-width: 991.98px) and (max-height: 540px)"));
  assert.ok(compact.includes("height: calc(50px + env(safe-area-inset-top));"));
  assert.ok(compact.includes("padding-top: calc(58px + env(safe-area-inset-top)) !important;"));
  assert.ok(compact.includes("padding-bottom: calc(58px + env(safe-area-inset-bottom)) !important;"));
  assert.ok(compact.includes("min-height: calc(50px + env(safe-area-inset-bottom));"));
  assert.ok(compact.includes("min-height: 38px;"));
});

test("closing the mobile drawer restores focus to a visible control after a desktop resize",()=>{
  assert.ok(navbar.includes('const desktopNow=window.matchMedia?.("(min-width: 992px)").matches||false;'));
  assert.ok(navbar.includes('sidebar?.querySelector(".sidebar-nav-link.active")||sidebar?.querySelector(".sidebar-nav-link")'));
  assert.ok(navbar.includes(":mobileToggle;"));
  assert.ok(navbar.includes("focusTarget.getClientRects().length>0"));
  assert.ok(navbar.includes("focusTarget.focus();"));
});

test("the mobile navigation drawer closes when the viewport changes to desktop width",()=>{
  assert.ok(navbar.includes('window.matchMedia("(min-width: 992px)")'));
  assert.ok(navbar.includes("if(event.matches)setMobileOpen(false);"));
  assert.ok(navbar.includes('desktopMedia.addEventListener("change",handleBreakpointChange)'));
  assert.ok(navbar.includes('desktopMedia.removeEventListener("change",handleBreakpointChange)'));
  assert.ok(navbar.includes("desktopMedia.addListener?.(handleBreakpointChange)"));
  assert.ok(navbar.includes("desktopMedia.removeListener?.(handleBreakpointChange)"));
});


test("choosing a new page moves focus to the main content landmark on mobile",()=>{
  const layout=readFileSync(new URL("../Layout.jsx",import.meta.url),"utf8");
  assert.ok(navbar.includes("const focusMainAfterNavigationRef=useRef(false);"));
  assert.ok(navbar.includes("const closeMobileForNavigation=event=>{"));
  assert.ok(navbar.includes("if(!samePage)focusMainAfterNavigationRef.current=true;"));
  assert.ok(navbar.includes('document.getElementById("app-main-content")'));
  assert.ok(navbar.includes("mainContent.focus({preventScroll:true})"));
  assert.ok(navbar.includes("},[location.key]);"));
  assert.ok(layout.includes('<main id="app-main-content" className="app-main" tabIndex={-1} aria-label="Main content"'));
});

test("drawer links and persistent mobile quick links use the page-change focus handoff",()=>{
  assert.ok((navbar.match(/onClick=\{closeMobileForNavigation\}/g)||[]).length>=8);
  assert.ok(navbar.includes('className="sidebar-backdrop" onClick={closeMobile} aria-label="Close navigation"'));
  assert.ok(navbar.includes('className="sidebar-mobile-close btn btn-sm" onClick={closeMobile} aria-label="Close navigation"'));
  assert.ok(navbar.includes('focusMainAfterNavigationRef.current=true;\n    navigate("/orders?action=new");'));
});

test("the first keyboard stop can skip navigation and reach the focusable main landmark",()=>{
  const layout=readFileSync(new URL("../Layout.jsx",import.meta.url),"utf8");
  const styles=readFileSync(new URL("../responsive.css",import.meta.url),"utf8");
  const link=layout.indexOf('className="app-skip-link"');
  const navbarStart=layout.indexOf("<Navbar");
  assert.ok(link>=0&&link<navbarStart);
  assert.ok(layout.includes('href="#app-main-content"'));
  assert.ok(layout.includes("inert={mobileOpen}"));
  assert.ok(layout.includes('id="app-main-content"'));
  assert.ok(layout.includes("tabIndex={-1}"));
  assert.ok(styles.includes(".app-skip-link:focus-visible{"));
  assert.ok(styles.includes("top:calc(8px + var(--mobile-safe-top));"));
});


test("the page finder has an explicit accessible name and announces an empty result",()=>{
  assert.ok(navbar.includes('id="ux-sidebar-page-search"'));
  assert.ok(navbar.includes('aria-label="Find a page"'));
  assert.ok(navbar.includes('className="ux-sidebar-no-results" role="status" aria-live="polite" aria-atomic="true"'));
});
