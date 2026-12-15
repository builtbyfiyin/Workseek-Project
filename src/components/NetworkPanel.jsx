import { workseekConfirm, workseekPrompt } from "../utils-workseek-dialogs.js";
import React, { useEffect, useMemo, useState } from "react";

async function request(url, options = {}) {
  const response = await fetch(url, { credentials: "include", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Unable to complete this action.");
  return data;
}

export default function NetworkPanel({ onMessage, onOpenMessage }) {
  const [people, setPeople] = useState([]);
  const [connections, setConnections] = useState([]);
  const [requests, setRequests] = useState([]);
  const [sent, setSent] = useState([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("discover");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [networkError, setNetworkError] = useState("");
  const refresh = async () => {
    setLoading(true); setNetworkError("");
    try {
      const [p, c, r, s] = await Promise.all([request("/api/network/discover"), request("/api/network/connections"), request("/api/network/requests"), request("/api/network/sent")]);
      setPeople(p.people || []); setConnections(c.connections || []); setRequests(r.requests || []); setSent(s.requests || []);
    } catch (error) { setNetworkError(error.message || "Your network could not be loaded. Check your connection and try again."); }
    finally { setLoading(false); }
  };
  useEffect(() => { refresh(); }, []);
  const connectedIds = useMemo(() => new Set(connections.map(x => x.id)), [connections]);
  const pendingIds = useMemo(() => new Set([...requests, ...sent].map(x => x.id)), [requests, sent]);
  const visible = people.filter(p => !query || [p.full_name,p.profession,p.company_name,p.company_industry,p.location,p.state].filter(Boolean).join(" ").toLowerCase().includes(query.toLowerCase()));
  async function act(path, method = "POST") { setBusy(true); try { const d = await request(path, { method, headers: { "Content-Type": "application/json" } }); onMessage?.(d.message || "Updated."); await refresh(); } catch(e) { onMessage?.(e.message); } finally { setBusy(false); } }
  async function removeConnection(person) { if (!await workseekConfirm(`Remove ${person.company_name || person.full_name} from your network? You can send a new request later.`)) return; await act(`/api/network/connections/${person.id}`, "DELETE"); }
  return <section className="panel network-panel">
    <div className="panel-heading"><div><p className="eyebrow">YOUR PROFESSIONAL COMMUNITY</p><h2>My Network</h2><p>Build trusted professional connections with employees and businesses on Workseek.</p></div><span className="status-pill success">{connections.length} connections</span><button className="button button-outline" type="button" onClick={refresh} disabled={loading}>{loading ? "Checking…" : "Refresh network"}</button></div>
    {networkError && <div className="notice-inline" role="alert">{networkError} <button type="button" onClick={refresh}>Try again</button></div>}
    <div className="network-tabs">{[["discover","Discover people & businesses"],["connections","My connections"],["received","Requests received"],["sent","Requests sent"]].map(([v,l])=><button key={v} className={filter===v?"active":""} onClick={()=>setFilter(v)}>{l}{v==="received"&&requests.length?` (${requests.length})`:""}</button>)}</div>
    {loading && <p className="subtle-note" role="status">Loading your network…</p>}
    {filter === "discover" && <><label className="network-search">Search by name, profession, industry or location<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="e.g. Tailor, HR manager, Lagos" /></label><div className="network-people">{visible.map(p=><article className="network-person" key={p.id}><div className="network-person-head">{p.profile_picture?<img className="avatar large" src={p.profile_picture} alt=""/>:<span className="avatar large">{p.full_name?.[0]||p.company_name?.[0]||"W"}</span>}<div><h3>{p.company_name || p.full_name}</h3><p>{p.role === "employer" ? (p.company_industry || "Business") : (p.profession || "Professional")}</p><small>{p.location || ""}{p.state ? `, ${p.state}` : ""}</small></div></div>{p.description || p.company_description ? <p>{p.description || p.company_description}</p> : null}<div className="network-actions">{connectedIds.has(p.id)?<span className="status-pill success">Connected</span>:pendingIds.has(p.id)?<span className="status-pill pending">Request pending</span>:<button className="button button-orange" disabled={busy} onClick={()=>act(`/api/network/requests/${p.id}`)}>Connect</button>}</div></article>)}{!visible.length&&<p className="empty-state">No matching profiles found.</p>}</div></>}
    {filter === "connections" && <div className="network-people">{connections.map(p=><article className="network-person" key={p.id}><h3>{p.company_name || p.full_name}</h3><p>{p.profession || p.company_industry || p.role} · {p.location || ""} {p.state || ""}</p><div className="network-actions"><button className="button button-orange" onClick={()=>onOpenMessage?.({id:p.id,role:p.role,full_name:p.full_name,company_name:p.company_name,profession:p.profession,profile_picture:p.profile_picture})} disabled={busy}>Message</button><button className="button button-outline" onClick={()=>removeConnection(p)} disabled={busy}>Remove connection</button></div></article>)}{!connections.length&&<p className="empty-state">Your accepted connections will appear here.</p>}</div>}
    {filter === "received" && <div className="network-people">{requests.map(p=><article className="network-person" key={p.id}><h3>{p.company_name || p.full_name}</h3><p>{p.profession || p.company_industry || p.role} · {p.location || ""} {p.state || ""}</p><div className="network-actions"><button className="button button-orange" disabled={busy} onClick={()=>act(`/api/network/requests/${p.id}/accept`)}>Accept</button><button className="button button-outline" disabled={busy} onClick={()=>act(`/api/network/requests/${p.id}/decline`)}>Decline</button></div></article>)}{!requests.length&&<p className="empty-state">No connection requests received.</p>}</div>}
    {filter === "sent" && <div className="network-people">{sent.map(p=><article className="network-person" key={p.id}><h3>{p.company_name || p.full_name}</h3><p>{p.profession || p.company_industry || p.role} · {p.location || ""} {p.state || ""}</p><div className="network-actions"><span className="status-pill pending">Awaiting response</span><button className="button button-outline" disabled={busy} onClick={()=>act(`/api/network/requests/${p.id}`,"DELETE")}>Cancel request</button></div></article>)}{!sent.length&&<p className="empty-state">You have no pending sent requests.</p>}</div>}
  </section>;
}
