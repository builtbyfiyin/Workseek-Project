import { workseekConfirm, workseekPrompt } from "../utils-workseek-dialogs.js";
import React, { useEffect, useRef, useState } from "react";

export default function WorkseekAISupport({ user, role = "employee" }) {
  const [open, setOpen] = useState(true);
  const supportRole = role;
  const [conversationId, setConversationId] = useState(() => { try { return localStorage.getItem("workseek-ai-support-conversation") || ""; } catch { return ""; } });
  const [messages, setMessages] = useState([{ role: "assistant", content: role === "employer" ? "Hi! I’m Workseek AI. I can guide you through your employer dashboard, company profile, job posts, finding workers, applications, hires, Messages, My Network and Premium. What would you like help with?" : "Hi! I’m Workseek AI. I can guide you through your employee profile, services, finding jobs, applications, My Hires, weekly availability, Messages, My Network and Premium. What would you like help with?" }]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [savedMemory, setSavedMemory] = useState("");
  const [memoryPersistent, setMemoryPersistent] = useState(false);
  const [memoryAiEnabled, setMemoryAiEnabled] = useState(false);
  const listRef = useRef(null);

  useEffect(() => { if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }, [messages, open, busy]);
  useEffect(() => {
    if (!open) return;
    fetch("/api/ai-support/memory", { credentials: "include", cache: "no-store" })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (data) { setSavedMemory(data.memory || ""); setMemoryPersistent(Boolean(data.persistent)); setMemoryAiEnabled(Boolean(data.aiEnabled)); } })
      .catch(() => {});
  }, [open]);
  useEffect(() => {
    if (!open || !conversationId) return;
    let cancelled = false;
    fetch(`/api/ai-support/history?conversationId=${encodeURIComponent(conversationId)}`, { credentials: "include", cache: "no-store" })
      .then(response => response.ok ? response.json() : { messages: [] })
      .then(data => { if (!cancelled && data.messages?.length) setMessages(data.messages.map(item => ({ role: item.role, content: item.content }))); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, conversationId]);
  async function send(text = draft) {
    const content = String(text || "").trim(); if (!content || busy) return;
    setDraft(""); setMessages(current => [...current, { role: "user", content }]); setBusy(true); setNotice("");
    try {
      let response = await fetch("/api/ai-support/chat", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId, message: content }) });
      let data = await response.json();
      if (response.status === 403) {
        // A previous browser session may belong to another signed-in account.
        setConversationId("");
        try { localStorage.removeItem("workseek-ai-support-conversation"); } catch {}
        response = await fetch("/api/ai-support/chat", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: content }) });
        data = await response.json();
      }
      if (!response.ok) throw new Error(data.message || "The support assistant could not respond.");
      if (data.conversationId) {
        setConversationId(data.conversationId);
        try { localStorage.setItem("workseek-ai-support-conversation", data.conversationId); } catch {}
      }
      setMessages(current => [...current, { role: "assistant", content: data.answer || "I could not prepare a response." }]);
      fetch("/api/ai-support/memory", { credentials: "include", cache: "no-store" }).then(r => r.ok ? r.json() : null).then(value => { if (value) { setSavedMemory(value.memory || ""); setMemoryAiEnabled(Boolean(value.aiEnabled)); } }).catch(() => {});
    } catch (error) { setMessages(current => [...current, { role: "assistant", content: "I’m having trouble connecting right now. Please try again. If you need an administrator to review an issue, use Report / Complaint in your dashboard." }]); setNotice(error.message); }
    finally { setBusy(false); }
  }
  async function clearMemory() {
    if (!await workseekConfirm("Clear the saved Workseek AI memory for this account? Your chat messages will remain in conversation history.")) return;
    try {
      const response = await fetch("/api/ai-support/memory", { method: "DELETE", credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not clear memory.");
      setSavedMemory(""); setNotice(data.message);
    } catch (error) { setNotice(error.message); }
  }

  return <section className="ws-ai-workspace" aria-label="Workseek Messages">
    <aside className="ws-ai-inbox">
      <div className="ws-ai-inbox-heading"><div><p className="eyebrow">YOUR INBOX</p><h2>Messages</h2></div><span className="ws-ai-online-dot" /></div>
      <button type="button" className="ws-ai-thread active"><img src="/images/workseek-ai-avatar.svg" alt="Workseek AI"/><span className="ws-ai-thread-copy"><b>Workseek AI Assistant</b><small>Personal support · Always available</small><em>Ask a question or continue your last chat</em></span><i className="ws-ai-status"/></button>
      <div className="ws-ai-inbox-note"><b>Your support assistant</b><p>Your conversations and saved memory are private to your account.</p></div>
    </aside>
    <section className="ws-ai-chat-column">
      <header className="ws-ai-header"><img className="ws-ai-avatar-image" src="/images/workseek-ai-avatar.svg" alt="Workseek AI assistant avatar"/><div><b>Workseek AI Assistant</b><small><span className="ws-ai-status" /> Online · {supportRole === "employee" ? "Employee support" : "Employer support"}</small></div><button className="ws-ai-memory-trigger" type="button" onClick={() => setMemoryOpen(value => !value)}>{memoryOpen ? "Hide memory" : "Memory & privacy"}</button></header>
      <div className="ws-ai-chat-context"><div><b>{supportRole === "employee" ? "Employee support" : "Employer support"}</b><span>Personalised help for your Workseek account</span></div><small>{memoryPersistent ? "Account memory on" : "Memory settings"}</small></div>
      {memoryOpen && <section className="ws-ai-memory" aria-label="Saved AI memory"><b>What Workseek AI remembers</b><p>{savedMemory || "No saved memory yet. As you chat, the assistant may save useful Workseek context so you do not have to repeat yourself."}</p><small>{!memoryAiEnabled ? "Long-term memory requires OPENAI_API_KEY in the server .env file. Existing chat history remains saved." : (memoryPersistent ? "Saved to your Workseek account and kept separate from other accounts." : "Temporary visitor memory is not a permanent account profile.")}</small><button type="button" onClick={clearMemory} disabled={!savedMemory}>Clear saved memory</button></section>}
      <div className="ws-ai-messages" ref={listRef} aria-live="polite">{messages.map((item,index) => <div className={`ws-ai-message ${item.role}`} key={`${index}-${item.role}`}><small>{item.role === "assistant" ? "Workseek AI" : "You"}</small><p>{item.content}</p></div>)}{busy && <div className="ws-ai-typing"><span/><span/><span/> <small>Workseek AI is responding</small></div>}</div>
      <><div className="ws-ai-quick"><button onClick={()=>send(supportRole === "employee" ? "I'm an employee. How do I create or improve my profile?" : "I'm an employer. How do I create a company profile and post a vacancy?")}>{supportRole === "employee" ? "My employee profile" : "My employer account"}</button><button onClick={()=>send(supportRole === "employee" ? "How do I find and apply for jobs?" : "How do I find workers and review applications?")}>{supportRole === "employee" ? "Find and apply for jobs" : "Find workers"}</button><button onClick={()=>send("How does Premium payment work?")}>Premium payment</button></div><form className="ws-ai-composer" onSubmit={e=>{e.preventDefault();send();}}><textarea value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}}} rows={2} placeholder={`Message Workseek AI about your ${supportRole} account…`} aria-label="Message Workseek AI"/><button type="submit" disabled={busy || !draft.trim()} aria-label="Send message">➤</button></form><p className="ws-ai-human-link">Need an administrator to review an issue? Use <b>Report / Complaint</b> in your dashboard.</p></>
      {notice && <p className="ws-ai-notice">{notice}</p>}
      <footer className="ws-ai-footer">Workseek AI is an assistant, not a human agent. Never share passwords or verification codes.</footer>
    </section>
  </section>
}
