import React, { useCallback, useEffect, useState } from "react";

export default function SupportConversation({ ticket }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [currentStatus, setCurrentStatus] = useState(ticket.status || "submitted");
  const load = useCallback(async () => {
    const response = await fetch(`/api/complaints/${ticket.id}/messages`, { credentials: "include" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "Could not load this support conversation.");
    setMessages(data.messages || []);
    setCurrentStatus(data.status || ticket.status || "submitted");
  }, [ticket.id, ticket.status]);
  useEffect(() => {
    load().catch(e => setError(e.message));
    const refreshTimer = window.setInterval(() => load().catch(e => setError(e.message)), 10000);
    return () => window.clearInterval(refreshTimer);
  }, [load]);
  async function send(event) {
    event.preventDefault();
    if (!draft.trim()) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/complaints/${ticket.id}/messages`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: draft }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || "Could not send your message.");
      setDraft(""); await load();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <div className="support-conversation">
    <div className="support-conversation-heading"><div><p className="eyebrow">DIRECT REPLIES FROM WORKSEEK</p><h4>Conversation about your report</h4><small>Submitted by {ticket.reporter_name || "you"} · Reference: {ticket.id}</small></div><span className={`status-pill ${currentStatus}`}>{String(currentStatus || "submitted").replaceAll("_", " ")}</span></div>
    <p className="subtle-note">Hello {ticket.reporter_name || "there"}. This is your private conversation with Workseek Support about this report. Every administrator reply and your replies appear here, with the sender and time. Notifications only alert you to new messages.</p>
    {messages.length ? <div className="support-message-list">{messages.map(item => <article className={`support-message ${item.sender_role === "admin" ? "from-support" : "from-user"}`} key={item.id}><b>{item.sender_name}</b><p>{item.message}</p><small>{new Date(item.created_at).toLocaleString()}</small></article>)}</div> : <p className="subtle-note">No reply has been sent yet. When Workseek Support responds, the full message will appear here.</p>}
    {error && <p className="form-message">{error}</p>}
    <form className="support-reply-form" onSubmit={send}><textarea rows="2" value={draft} onChange={e => setDraft(e.target.value)} placeholder="Write a message to Workseek Support…" maxLength={5000} /><button className="button button-orange" disabled={busy || !draft.trim()}>{busy ? "Sending…" : "Send message"}</button></form>
  </div>;
}
