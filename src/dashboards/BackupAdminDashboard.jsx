import { workseekConfirm, workseekPrompt } from "../utils-workseek-dialogs.js";
import React, { useEffect, useState } from "react";
import DashboardShell from "../components/DashboardShell.jsx";

export default function BackupAdminDashboard({ user, onLogout }) {
  const [data, setData] = useState({ pending: [], complaints: [], suspended: [] });
  const [tab, setTab] = useState("Dashboard");
  const [message, setMessage] = useState("");
  const [notes, setNotes] = useState({});
  async function load() {
    const response = await fetch("/api/backup-admin/overview", { credentials: "include" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Could not load Backup Admin dashboard.");
    setData(result);
  }
  useEffect(() => { load().catch((error) => setMessage(error.message)); }, []);
  async function update(url, body, success) {
    const response = await fetch(url, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Action failed.");
    setMessage(success || result.message); await load();
  }
  return <DashboardShell user={user} title="Backup Admin dashboard" subtitle="Restricted access for account approvals, suspensions and reports only." onLogout={onLogout} admin>
    <nav className="workspace-nav"><button className={tab === "Dashboard" ? "active" : ""} onClick={() => setTab("Dashboard")}>Dashboard</button><button className={tab === "Account Approvals" ? "active" : ""} onClick={() => setTab("Account Approvals")}>Account Approvals ({data.pending.length})</button><button className={tab === "Suspensions" ? "active" : ""} onClick={() => setTab("Suspensions")}>Suspensions</button><button className={tab === "Reports & Complaints" ? "active" : ""} onClick={() => setTab("Reports & Complaints")}>Reports & Complaints ({data.complaints.filter(x => !["resolved", "rejected"].includes(x.status)).length})</button></nav>
    {message && <div className="notice-inline">{message}<button onClick={() => setMessage("")}>×</button></div>}
    {tab === "Dashboard" && <div className="stats-grid"><div className="stat-card"><small>Pending account approvals</small><strong>{data.pending.length}</strong></div><div className="stat-card"><small>Suspended accounts</small><strong>{data.suspended.filter(x => x.suspended).length}</strong></div><div className="stat-card"><small>Open complaints</small><strong>{data.complaints.filter(x => !["resolved", "rejected"].includes(x.status)).length}</strong></div></div>}
    {tab === "Account Approvals" && <section className="panel"><h2>Accounts awaiting approval</h2>{data.pending.length ? data.pending.map(item => <article className="job-card" key={item.id}><h3>{item.full_name} · {item.role}</h3><p>{item.email} · {item.phone}</p><p>{item.location}, {item.state}</p><button className="button button-orange" onClick={() => update(`/api/backup-admin/accounts/${item.id}/approval`, { approved: true })}>Approve account</button></article>) : <div className="empty-state">No accounts are waiting for approval.</div>}</section>}
    {tab === "Suspensions" && <section className="panel"><h2>Account suspensions</h2>{data.accounts?.length ? data.accounts.map(item => <article className="job-card" key={item.id}><h3>{item.full_name} · {item.role}</h3><p>{item.email} · {item.location}, {item.state}</p><span className={`status-pill ${item.suspended ? "pending" : "success"}`}>{item.suspended ? "Suspended" : "Active"}</span><div className="admin-actions">{item.suspended ? <button onClick={() => update(`/api/backup-admin/accounts/${item.id}/suspension`, { suspended: false })}>Lift suspension</button> : <button onClick={() => update(`/api/backup-admin/accounts/${item.id}/suspension`, { suspended: true })}>Suspend account</button>}</div></article>) : <div className="empty-state">No accounts are registered yet.</div>}</section>}
    {tab === "Reports & Complaints" && <section className="panel"><h2>Reports and complaints</h2>{data.complaints.length ? data.complaints.map(item => <article className="job-card" key={item.id}><h3>{item.reporter_name} ({item.reporter_role})</h3><p>Reported account: {item.reported_name || item.reported_role} · {item.reported_email || "—"}</p><p><b>Complaint reference:</b> {item.id}</p><p><b>Reason:</b> {item.reason}</p>{item.related_context && <p><b>Related job/service:</b> {item.related_context}</p>}{item.evidence_url && <a href={item.evidence_url} target="_blank" rel="noreferrer">View evidence</a>}<p>Status: {item.status} · Submitted {new Date(item.created_at).toLocaleString()}</p><label>Admin note<textarea rows="2" value={notes[item.id] || item.admin_note || ""} onChange={e => setNotes({ ...notes, [item.id]: e.target.value })}/></label><div className="admin-actions"><button onClick={() => update(`/api/backup-admin/complaints/${item.id}`, { status: "under_review", adminNote: notes[item.id] || "" })}>Start review</button><button onClick={() => update(`/api/backup-admin/complaints/${item.id}`, { status: "info_requested", adminNote: notes[item.id] || "Please provide more information." })}>Request more information</button><button onClick={() => update(`/api/backup-admin/complaints/${item.id}`, { status: "resolved", adminNote: notes[item.id] || "" })}>Resolve complaint</button><button onClick={() => update(`/api/backup-admin/complaints/${item.id}`, { status: "rejected", adminNote: notes[item.id] || "" })}>Reject complaint</button>{item.reported_user_id && <button onClick={async () => { const warning = await workseekPrompt("Enter the warning to send to this account:"); if (!warning?.trim()) return; const response = await fetch(`/api/backup-admin/complaints/${item.id}/warn`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ warning }) }); const result = await response.json(); setMessage(result.message || "Warning sent."); }}>Send account warning</button>}</div></article>) : <div className="empty-state">No complaints have been submitted.</div>}</section>}
    <p className="subtle-note">Backup Admin cannot access Premium payments, platform settings, Main Admin management, job listings or the Main Admin dashboard.</p>
  </DashboardShell>;
}
