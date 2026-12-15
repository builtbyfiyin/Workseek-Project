import { io } from "socket.io-client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import WorkseekAISupport from "./WorkseekAISupport.jsx";

async function request(url, options = {}) {
  const response = await fetch(url, { credentials: "include", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Unable to load messages.");
  return data;
}
const initials = (name = "W") => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();

export default function WorkseekMessages({ user, role, startWithContact = null, onInitialContactHandled }) {
  const [threads, setThreads] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [showContacts, setShowContacts] = useState(false);
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const listRef = useRef(null);
  const fileRef = useRef(null);
  const recorderRef = useRef(null);
  const socketRef = useRef(null);
  const selectedIdRef = useRef(null);
  selectedIdRef.current = selected?.id || null;
  const chunksRef = useRef([]);
  const [typing, setTyping] = useState(false);
  const [recording, setRecording] = useState(false);
  const [presence, setPresence] = useState(null);
  const loadThreads = useCallback(async () => {
    try { const data = await request("/api/messages/conversations"); setThreads(data.conversations || []); }
    catch (error) { setNotice(error.message); }
  }, []);
  const loadContacts = useCallback(async () => {
    try { const data = await request("/api/messages/contacts"); setContacts(data.contacts || []); }
    catch (error) { setNotice(error.message); }
  }, []);
  const loadMessages = useCallback(async (id) => {
    if (!id || id === "ai") return;
    try { const data = await request(`/api/messages/conversations/${id}/messages`); setMessages(data.messages || []); setPresence(data.presence || null); loadThreads(); }
    catch (error) { setNotice(error.message); }
  }, [loadThreads]);
  useEffect(() => {
    loadThreads(); loadContacts();
    request("/api/messages/heartbeat", { method: "POST" }).catch(() => {});
    const heartbeat = window.setInterval(() => request("/api/messages/heartbeat", { method: "POST" }).catch(() => {}), 30000);
    const socket = io({ withCredentials: true, transports: ["websocket", "polling"] });
    socketRef.current = socket;
    socket.on("message:new", ({ conversationId }) => {
      loadThreads();
      if (selectedIdRef.current === conversationId) loadMessages(conversationId);
    });
    socket.on("message:updated", ({ conversationId }) => {
      if (selectedIdRef.current === conversationId) loadMessages(conversationId);
      loadThreads();
    });
    socket.on("typing:update", ({ conversationId, typing: isTyping }) => {
      if (selectedIdRef.current === conversationId) setTyping(Boolean(isTyping));
    });
    socket.on("connect_error", () => setNotice("Live connection interrupted. Workseek will reconnect automatically."));
    socket.on("connect", () => setNotice(""));
    return () => { window.clearInterval(heartbeat); socket.disconnect(); socketRef.current = null; };
  }, [loadThreads, loadContacts, loadMessages]);
  const initialContactHandledRef = useRef(null);
  useEffect(() => {
    if (!startWithContact?.id || initialContactHandledRef.current === startWithContact.id) return;
    initialContactHandledRef.current = startWithContact.id;
    startConversation(startWithContact).finally(() => onInitialContactHandled?.());
  }, [startWithContact, onInitialContactHandled]);
  useEffect(() => {
    if (!selected || selected.id === "ai") return;
    loadMessages(selected.id);
    socketRef.current?.emit("conversation:join", selected.id);
  }, [selected, loadMessages]);
  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }, [messages]);
  async function startConversation(contact) {
    setBusy(true); setNotice("");
    try {
      const data = await request("/api/messages/conversations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipientId: contact.id }) });
      const thread = { id: data.conversationId, other_user_id: contact.id, other_role: contact.role, full_name: contact.full_name, profession: contact.profession, company_name: contact.company_name, profile_picture: contact.profile_picture, company_logo: contact.company_logo, premium: contact.premium };
      setSelected(thread); setShowContacts(false); setMessages([]); await loadThreads();
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }
  async function uploadAttachment(file, caption = "") {
    if (!selected || selected.id === "ai" || !file) return;
    setBusy(true); setNotice("");
    try { const form = new FormData(); form.append("attachment", file); form.append("caption", caption); await request(`/api/messages/conversations/${selected.id}/attachments`, { method: "POST", body: form }); await loadMessages(selected.id); }
    catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }
  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { setNotice("Voice recording is not supported by this browser."); return; }
    try { const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); const recorder = new MediaRecorder(stream); recorderRef.current = recorder; chunksRef.current = [];
      recorder.ondataavailable = event => { if (event.data.size) chunksRef.current.push(event.data); };
      recorder.onstop = async () => { stream.getTracks().forEach(track => track.stop()); const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }); await uploadAttachment(new File([blob], `workseek-voice-${Date.now()}.webm`, { type: blob.type }), "Voice message"); };
      recorder.start(); setRecording(true);
    } catch { setNotice("Microphone access was blocked. Allow microphone access and try again."); }
  }
  function stopRecording() { if (recorderRef.current?.state === "recording") { recorderRef.current.stop(); setRecording(false); } }
  async function setTypingStatus(value) { if (!selected || selected.id === "ai") return; setTyping(value); request(`/api/messages/conversations/${selected.id}/typing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ typing: value }) }).catch(() => {}); }
  async function reactToMessage(id, emoji) { try { await request(`/api/messages/${id}/reactions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ emoji }) }); await loadMessages(selected.id); } catch (error) { setNotice(error.message); } }
  function editMessage(item) { setEditingId(item.id); setEditDraft(item.content || ""); }
  async function saveEditedMessage(item) {
    const next = editDraft.trim(); if (!next) return;
    try { await request(`/api/messages/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: next }) }); setEditingId(null); setEditDraft(""); await loadMessages(selected.id); }
    catch (error) { setNotice(error.message); }
  }
  async function deleteMessage(item) {
    setNotice("");
    try {
      await request(`/api/messages/${item.id}`, { method: "DELETE" });
      setNotice(item.attachment_type?.startsWith("audio/") ? "Audio message deleted." : "Message deleted.");
      await loadMessages(selected.id);
    } catch (error) { setNotice(error.message); }
  }
  async function sendMessage(event) {
    event.preventDefault(); const content = draft.trim(); if (!content || !selected || selected.id === "ai" || busy) return;
    setBusy(true); setDraft("");
    try { await request(`/api/messages/conversations/${selected.id}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content }) }); await loadMessages(selected.id); }
    catch (error) { setDraft(content); setNotice(error.message); }
    finally { setBusy(false); setTypingStatus(false); }
  }
  const activeThreads = threads.filter(thread => `${thread.full_name} ${thread.company_name || ""} ${thread.profession || ""}`.toLowerCase().includes(search.toLowerCase()));
  const visibleContacts = contacts.filter(contact => `${contact.full_name} ${contact.company_name || ""} ${contact.profession || ""}`.toLowerCase().includes(search.toLowerCase()));
  return <section className={`wm-shell ${selected ? "wm-chat-open" : "wm-list-open"}`} aria-label="Workseek messages">
    <aside className="wm-sidebar">
      <div className="wm-side-top"><div><span className="wm-kicker">YOUR WORKSPACE</span><h2>Messages</h2><p>Connect with people on Workseek.</p></div><button className="wm-compose" onClick={() => { setShowContacts(v => !v); setSelected(null); setSearch(""); }} aria-label="Start a new message">＋</button></div>
      <label className="wm-search"><span>⌕</span><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search conversations" /></label>
      <div className="wm-list-label">CONVERSATIONS</div>
      <button className={`wm-thread wm-ai-thread ${selected?.id === "ai" ? "active" : ""}`} onClick={() => { setSelected({ id: "ai", full_name: "Workseek AI Assistant", other_role: "assistant" }); setShowContacts(false); }}>
        <img src="/images/workseek-ai-avatar.svg" alt=""/><span className="wm-thread-info"><b>Workseek AI Assistant</b><small>Personal support · Private</small><em>Ask questions and get help</em></span><i className="wm-online"/>
      </button>
      {showContacts ? <><div className="wm-list-label wm-list-label-row">START A CONVERSATION <button onClick={() => setShowContacts(false)}>Cancel</button></div>{visibleContacts.map(contact => <button className="wm-thread" key={contact.id} onClick={() => startConversation(contact)}><Avatar person={contact}/><span className="wm-thread-info"><b>{contact.company_name || contact.full_name}</b><small>{contact.role === "employee" ? (contact.profession || "Employee") : "Employer"}</small><em>{contact.full_name}</em></span></button>)}{!visibleContacts.length && <p className="wm-empty">No approved {role === "employee" ? "employers" : "employees"} found.</p>}</> : <>{activeThreads.map(thread => <button className={`wm-thread ${selected?.id === thread.id ? "active" : ""}`} key={thread.id} onClick={() => { setSelected(thread); setShowContacts(false); }}><Avatar person={thread}/><span className="wm-thread-info"><b>{thread.company_name || thread.full_name}</b><small>{thread.other_role === "employee" ? (thread.profession || "Employee") : "Employer"}</small><em>{thread.last_message || "Start the conversation"}</em></span>{Number(thread.unread_count) > 0 && <span className="wm-unread">{thread.unread_count}</span>}</button>)}{!activeThreads.length && <p className="wm-empty">Your conversations with employees and employers will appear here.</p>}</>}
      <div className="wm-sidebar-foot"><Avatar person={user}/><span><b>{user.fullName || user.full_name}</b><small>{role === "employee" ? "Employee account" : "Employer account"}</small></span></div>
    </aside>
    <main className="wm-main">
      {selected?.id === "ai" ? <div className="wm-ai-pane"><div className="wm-pane-heading"><button type="button" className="wm-mobile-back" onClick={() => { setSelected(null); setMessages([]); }} aria-label="Back to conversations">← <span>Back</span></button><img src="/images/workseek-ai-avatar.svg" alt=""/><div><b>Workseek AI Assistant</b><small>Online · Support for your {role} account</small></div><span className="wm-private">PRIVATE</span></div><WorkseekAISupport user={user} role={role}/></div>
      : selected ? <><header className="wm-chat-head"><button type="button" className="wm-mobile-back" onClick={() => { setSelected(null); setMessages([]); }} aria-label="Back to conversations">← <span>Back</span></button><Avatar person={selected} large/><div><h3>{selected.company_name || selected.full_name}</h3><p>{selected.other_role === "employee" ? (selected.profession || "Employee") : "Employer"} · {presence?.last_seen && Date.now() - new Date(presence.last_seen).getTime() < 90000 ? "Recently active" : "Workseek member"}</p></div>{selected.premium && <span className="wm-premium">✓ Premium</span>}</header><div className="wm-chat-body" ref={listRef}>{messages.map(item => <div key={item.id} className={`wm-bubble-row ${item.sender_id === user.id ? "mine" : "theirs"}`}><div className="wm-bubble">{item.deleted_at ? <p className="wm-deleted">This message was deleted.</p> : <>{editingId === item.id ? <div className="wm-inline-edit"><textarea autoFocus value={editDraft} onChange={event => setEditDraft(event.target.value)} rows={3} aria-label="Edit message"/><div><button type="button" className="wm-edit-save" onClick={() => saveEditedMessage(item)}>Save</button><button type="button" className="wm-edit-cancel" onClick={() => { setEditingId(null); setEditDraft(""); }}>Cancel</button></div></div> : <p>{item.content}</p>}{item.attachment_url && (item.attachment_type?.startsWith("audio/") ? <div className="wm-audio-attachment"><audio controls preload="metadata" src={item.attachment_url}/><a className="wm-audio-download" href={item.attachment_url} download={item.attachment_name || "workseek-audio-message.webm"} aria-label="Download audio">Download</a></div> : item.attachment_type?.startsWith("image/") ? <a href={item.attachment_url} target="_blank" rel="noreferrer"><img className="wm-attachment-image" src={item.attachment_url} alt={item.attachment_name}/></a> : <a className="wm-file-attachment" href={item.attachment_url} target="_blank" rel="noreferrer">📎 {item.attachment_name || "Download attachment"}</a>)}</> }<small>{new Date(item.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}{item.edited_at ? " · Edited" : ""}{item.sender_id === user.id ? item.read_at ? " · Read" : item.delivered_at ? " · Delivered" : " · Sent" : ""}</small>{!item.deleted_at && <div className="wm-message-actions">{["👍","❤️","😂","👏","🙏"].map(emoji=><button key={emoji} type="button" onClick={()=>reactToMessage(item.id,emoji)}>{emoji}</button>)}{item.sender_id === user.id && editingId !== item.id && <><button type="button" onClick={()=>editMessage(item)}>Edit</button><button type="button" onClick={()=>deleteMessage(item)} aria-label={item.attachment_type?.startsWith("audio/") ? "Delete audio message" : "Delete message"}>Delete</button></>}</div>}{Object.entries(item.reactions || {}).filter(([,ids])=>ids?.length).map(([emoji,ids])=><button type="button" className={`wm-reaction ${ids.some(id => String(id) === String(user.id)) ? "mine" : ""}`} key={emoji} onClick={()=>reactToMessage(item.id,emoji)} title={ids.some(id => String(id) === String(user.id)) ? "Remove your reaction" : "React with this emoji"}>{emoji} <span>{ids.length}</span></button>)}</div></div>)}{!messages.length && <div className="wm-welcome"><span>✦</span><h3>Start a conversation</h3><p>Send a message to {selected.company_name || selected.full_name}. Keep communication respectful and never share your password or verification codes.</p></div>}</div>{presence?.typing_conversation === selected.id && presence?.typing_at && Date.now() - new Date(presence.typing_at).getTime() < 8000 && <div className="wm-typing">{selected.full_name} is typing…</div>}<form className="wm-composer" onSubmit={sendMessage}><div className="wm-composer-tools"><button type="button" title="Attach a file" onClick={()=>fileRef.current?.click()}>＋</button><input ref={fileRef} type="file" hidden accept="image/*,.pdf,.doc,.docx,.txt" onChange={e=>{const f=e.target.files?.[0]; if(f) uploadAttachment(f); e.target.value="";}}/><button type="button" title="Record voice message" className={recording?"recording":""} onClick={recording?stopRecording:startRecording}>{recording?"■":"🎙"}</button><span>{recording?"Recording… Select stop when finished":"Attach image, document or record audio"}</span></div><textarea value={draft} onChange={e => {setDraft(e.target.value); setTypingStatus(Boolean(e.target.value.trim()));}} rows={2} placeholder={`Message ${selected.company_name || selected.full_name}…`} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(e); } }}/><button disabled={!draft.trim() || busy} type="submit">Send <span>➤</span></button><small>Enter to send · Shift + Enter for a new line</small></form></>
      : <div className="wm-welcome wm-empty-welcome"><div className="wm-welcome-icon">✉</div><span className="wm-kicker">WORKSEEK CONNECTIONS</span><h2>Your conversations, all in one place.</h2><p>Message employers about opportunities and employees about their skills and services. Your conversations stay private between the two accounts.</p><button className="button button-orange" onClick={() => { setShowContacts(true); setSearch(""); loadContacts(); }}>＋ Start a conversation</button></div>}
      {notice && <div className="wm-notice" role="status">{notice}<button onClick={() => setNotice("")}>×</button></div>}
    </main>
  </section>;
}
function Avatar({ person, large = false }) { const src = person.profile_picture || person.profilePicture || person.company_logo || person.companyLogo; return <span className={`wm-avatar ${large ? "large" : ""}`}>{src ? <img src={src} alt=""/> : initials(person.company_name || person.companyName || person.full_name || person.fullName)}</span>; }
