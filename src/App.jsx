import React, { useEffect, useState } from "react";
import LandingPage from "./pages/LandingPage.jsx";
import AuthPage from "./pages/AuthPage.jsx";
import EmployeeDashboard from "./dashboards/EmployeeDashboard.jsx";
import EmployerDashboard from "./dashboards/EmployerDashboard.jsx";
import AdminDashboard from "./dashboards/AdminDashboard.jsx";
import BackupAdminDashboard from "./dashboards/BackupAdminDashboard.jsx";
import LegalPage from "./pages/LegalPage.jsx";
import PasswordResetPage from "./pages/PasswordResetPage.jsx";
import AccountAssistancePage from "./pages/AccountAssistancePage.jsx";
import AccountSelectionPage from "./pages/AccountSelectionPage.jsx";

function PaymentCallback({ onDone }) {
  const [state,setState]=useState("verifying"); const [message,setMessage]=useState("Confirming your payment securely with Paystack…");
  useEffect(()=>{ let active=true; const params=new URLSearchParams(window.location.search); const reference=params.get("reference") || params.get("trxref");
    if(!reference){setState("failed");setMessage("We could not find a payment reference. You can return to your Workseek dashboard.");return;}
    fetch(`/api/premium/paystack/verify/${encodeURIComponent(reference)}`,{credentials:"include",cache:"no-store"}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.message||"Payment has not been confirmed yet.");return d;}).then(d=>{if(active){setState(d.verified?"success":"pending");setMessage(d.verified?"Your Premium membership is now active.":"Your payment is still being confirmed. Please check your dashboard shortly.");}}).catch(e=>{if(active){setState("pending");setMessage(e.message||"We are still waiting for payment confirmation.");}});
    return()=>{active=false;};
  },[]);
  return <main className="payment-return-page"><section className="panel payment-return-card"><div className={`payment-return-icon ${state}`}>{state==="success"?"✓":state==="verifying"?"…":"!"}</div><p className="eyebrow">WORKSEEK · SECURE CHECKOUT</p><h1>{state==="success"?"Payment confirmed":state==="verifying"?"Verifying your payment":"Payment confirmation pending"}</h1><p>{message}</p><button className="button button-orange" onClick={onDone}>Return to Workseek</button></section></main>;
}

export default function App() {
  const [user, setUser] = useState(null);
  const initialPath = window.location.pathname;
  const initialAuthRole = initialPath.endsWith("/employer") ? "employer" : initialPath.endsWith("/employee") ? "employee" : "employee";
  const initialAuthMode = initialPath.startsWith("/sign-up") ? "register" : "login";
  const [screen, setScreen] = useState(initialPath === "/admin-login" ? "admin-login" : initialPath === "/backup-admin-login" ? "backup-admin-login" : initialPath === "/terms" ? "terms" : initialPath === "/privacy" ? "privacy" : initialPath.startsWith("/reset-password/") ? "reset-password" : initialPath === "/account-assistance" ? "account-assistance" : initialPath === "/payment-callback" ? "payment-callback" : initialPath.startsWith("/sign-up/") ? "auth" : initialPath === "/sign-up" ? "account-selection" : initialPath.startsWith("/sign-in") ? "account-selection" : "home");
  const [authMode, setAuthMode] = useState(initialAuthMode);
  const [authRole, setAuthRole] = useState(initialAuthRole);
  const [selectionMode, setSelectionMode] = useState(initialAuthMode);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    fetch("/api/me", { credentials: "include", cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not verify your session.");
        return response.json();
      })
      .then((data) => {
        if (data.user) {
          setUser(data.user);
          if (!["/terms", "/privacy"].includes(window.location.pathname) && !window.location.pathname.startsWith("/reset-password/") && window.location.pathname !== "/account-assistance" && window.location.pathname !== "/payment-callback" && window.location.pathname !== "/sign-in") setScreen("dashboard");
        } else {
          setUser(null);
          if (! ["/terms", "/privacy", "/sign-up"].includes(window.location.pathname) && !window.location.pathname.startsWith("/sign-up/") && !window.location.pathname.startsWith("/reset-password/") && window.location.pathname !== "/account-assistance" && window.location.pathname !== "/payment-callback" && !window.location.pathname.startsWith("/sign-in") && !["/admin-login", "/backup-admin-login"].includes(window.location.pathname)) setScreen("home");
        }
      })
      .catch(() => setNotice("We could not verify your sign-in. Please refresh the page and sign in again."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const handlePageShow = async (event) => {
      if (!event.persisted) return;
      try {
        const response = await fetch("/api/me", { credentials: "include", cache: "no-store" });
        const data = await response.json();
        if (!data.user) {
          setUser(null);
          setScreen("home");
          window.history.replaceState({}, "", "/");
        } else {
          setUser(data.user);
        }
      } catch {
        setUser(null);
        setScreen("home");
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setScreen(window.location.pathname === "/admin-login" ? "admin-login" : window.location.pathname === "/backup-admin-login" ? "backup-admin-login" : window.location.pathname === "/terms" ? "terms" : window.location.pathname === "/privacy" ? "privacy" : window.location.pathname.startsWith("/reset-password/") ? "reset-password" : window.location.pathname === "/account-assistance" ? "account-assistance" : window.location.pathname === "/payment-callback" ? "payment-callback" : window.location.pathname === "/sign-up" ? "account-selection" : window.location.pathname.startsWith("/sign-up/") ? "auth" : window.location.pathname.startsWith("/sign-in") ? "account-selection" : user ? "dashboard" : "home");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [user]);

  function openAuth(mode, role = "employee") {
    setAuthMode(mode);
    setAuthRole(role);
    setScreen("auth");
    window.scrollTo(0, 0);
  }

  function enterDashboard(nextUser) {
    setUser(nextUser);
    setScreen("dashboard");
    window.history.pushState({}, "", "/");
  }

  async function logout() {
    try {
      await fetch("/api/logout", { method: "POST", credentials: "include", cache: "no-store" });
    } catch (error) {
      console.error("Logout request could not be completed:", error);
    }
    setUser(null);
    setAuthMode("login");
    setScreen("home");
    // Always return to the public landing page after invalidating the server session.
    window.history.replaceState({}, "", "/");
    window.location.replace("/");
  }

  if (loading) return <div className="loading-screen">WORK<span>SEEK</span></div>;

  return (
    <>
      {notice && <div className="notice-bar">{notice}<button onClick={() => setNotice("")}>×</button></div>}
      {screen === "home" && <LandingPage onLogin={() => { setSelectionMode("login"); window.history.pushState({}, "", "/sign-in"); setScreen("account-selection"); window.scrollTo(0,0); }} onRegister={() => { setSelectionMode("register"); window.history.pushState({}, "", "/sign-up"); setScreen("account-selection"); window.scrollTo(0,0); }} />}
      {screen === "account-selection" && <AccountSelectionPage mode={selectionMode} onBack={() => { window.history.pushState({}, "", "/"); setScreen("home"); }} onChoose={(role) => { window.history.pushState({}, "", selectionMode === "register" ? `/sign-up/${role}` : `/sign-in/${role}`); openAuth(selectionMode, role); }} /> }
      {screen === "payment-callback" && <PaymentCallback onDone={() => { window.history.replaceState({}, "", "/"); window.location.replace("/"); }} />}
      {screen === "account-assistance" && <AccountAssistancePage onBack={() => { window.history.pushState({}, "", "/"); setScreen("auth"); setAuthMode("login"); }} />}
      {screen === "reset-password" && <PasswordResetPage token={window.location.pathname.split("/").pop()} onBack={() => { window.history.pushState({}, "", "/"); setScreen("auth"); setAuthMode("login"); }} onComplete={() => { window.history.pushState({}, "", "/"); setScreen("auth"); setAuthMode("login"); }} />}
      {(screen === "terms" || screen === "privacy") && <LegalPage type={screen} onBack={() => { window.history.pushState({}, "", "/"); setScreen("home"); }} />}
      {screen === "auth" && <AuthPage mode={authMode} initialRole={authRole} onBack={() => setScreen(authMode === "login" ? "account-selection" : "home")} onSuccess={enterDashboard} />}
      {screen === "admin-login" && <AuthPage mode="login" initialRole="admin" onBack={() => { window.history.pushState({}, "", "/"); setScreen("home"); }} onSuccess={enterDashboard} />}
      {screen === "backup-admin-login" && <AuthPage mode="login" initialRole="backup-admin" onBack={() => { window.history.pushState({}, "", "/"); setScreen("home"); }} onSuccess={enterDashboard} />}
      {screen === "dashboard" && ["employee","employer"].includes(user?.role) && user?.approved === false && <main className="pending-approval-screen"><div className="pending-approval-card"><p className="eyebrow">WORKSEEK ACCOUNT REVIEW</p><h1>Your account is awaiting approval.</h1><p>Your registration has been received. A Workseek Administrator must approve your account before you can access marketplace features.</p><p>You will be able to sign in after your account is approved.</p><button className="button button-orange" onClick={logout}>Log out</button></div></main>}
      {screen === "dashboard" && user?.role === "employee" && user?.approved !== false && <EmployeeDashboard user={user} onLogout={logout} />}
      {screen === "dashboard" && user?.role === "employer" && user?.approved !== false && <EmployerDashboard user={user} onLogout={logout} />}
      {screen === "dashboard" && user?.role === "admin" && <AdminDashboard user={user} onLogout={logout} />}
      {screen === "dashboard" && user?.role === "backup-admin" && <BackupAdminDashboard user={user} onLogout={logout} />}
    </>
  );
}
