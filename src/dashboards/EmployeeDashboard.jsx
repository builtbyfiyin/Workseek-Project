import { workseekConfirm, workseekPrompt } from "../utils-workseek-dialogs.js";
import React, { useEffect, useState } from "react";
import DashboardShell from "../components/DashboardShell.jsx";
import PasswordField from "../components/PasswordField.jsx";
import LocationFields from "../components/LocationFields.jsx";
import WorkseekMessages from "../components/WorkseekMessages.jsx";
import NetworkPanel from "../components/NetworkPanel.jsx";
import SupportConversation from "../components/SupportConversation.jsx";

const formatAmountInput = (value) => String(value ?? "").replace(/\D/g, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const money = (amount) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(Number(amount || 0));
const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const tabs = ["Overview", "Messages", "My Network", "My Profile", "My Services", "Find Jobs", "My Applications", "My Hires", "Reviews", "Premium Membership", "Account Settings", "Notifications", "Report / Complaint"];

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: "include", ...options });
  const raw = await response.text();
  let data;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { message: response.status === 429
      ? "Too many requests. Please wait a few minutes and try again."
      : "We could not process that request. Please try again in a moment." };
  }
  if (!response.ok) throw new Error(data.message || "Something went wrong. Please try again.");
  return data;
}

export default function EmployeeDashboard({ user, onLogout }) {
  const [tab, setTab] = useState("Overview");
  const [supportFocusTicketId, setSupportFocusTicketId] = useState("");
  const [profile, setProfile] = useState(user);
  const [jobs, setJobs] = useState([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [jobsError, setJobsError] = useState("");
  const [jobFilters, setJobFilters] = useState({ occupation: "", location: "", state: "" });
  const [applications, setApplications] = useState([]);
  const [directHires, setDirectHires] = useState([]);
  const [messageTarget, setMessageTarget] = useState(null);
  const [services, setServices] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [networkRequestsCount, setNetworkRequestsCount] = useState(0);
  const [complaints, setComplaints] = useState([]);
  const [payments, setPayments] = useState([]);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [serviceForm, setServiceForm] = useState({ category: "white-collar", profession: "", description: "", startingPrice: "", employmentType: "full-time", workType: "", experience: "", portfolioUrls: [] });
  const [complaintForm, setComplaintForm] = useState({ reportedRole: "employer", reason: "", reportedEmail: "", relatedContext: "" });
  const [complaintEvidence, setComplaintEvidence] = useState(null);
  const [profileForm, setProfileForm] = useState({});
  const [completionForms, setCompletionForms] = useState({});
  const [notCompletedReasons, setNotCompletedReasons] = useState({});
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [accountForm, setAccountForm] = useState({ email: user.email || "", phone: user.phone || "", currentPassword: "" });

  async function loadAll() {
    const me = await api("/api/me");
    if (me.user) {
      setProfile(me.user);
      setProfileForm({ ...me.user, weeklyAvailability: me.user.weeklyAvailability || {} });
    }
    const results = await Promise.allSettled([
      api("/api/jobs"), api("/api/applications/mine"), api("/api/services"), api("/api/employee/direct-hires"),
      api("/api/reviews/mine"), api("/api/notifications"), api("/api/complaints/mine"),
      api("/api/premium/paystack/history")
    ]);
    const [jobData, appData, serviceData, directHireData, reviewData, notificationData, complaintData, paymentData] = results;
    if (jobData.status === "fulfilled") { setJobs(jobData.value.jobs || []); setJobsError(""); }
    else setJobsError(jobData.reason?.message || "Available jobs could not be loaded. Please try again.");
    setJobsLoading(false);
    if (appData.status === "fulfilled") setApplications(appData.value.applications || []);
    if (serviceData.status === "fulfilled") setServices(serviceData.value.services || []);
    if (directHireData.status === "fulfilled") setDirectHires(directHireData.value.hires || []);
    if (reviewData.status === "fulfilled") setReviews(reviewData.value.reviews || []);
    if (notificationData.status === "fulfilled") setNotifications(notificationData.value.notifications || []);
    if (complaintData.status === "fulfilled") setComplaints(complaintData.value.complaints || []);
    if (paymentData.status === "fulfilled") setPayments(paymentData.value.payments || []);
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("section") === "report-complaint") {
      setTab("Report / Complaint");
      setSupportFocusTicketId(params.get("ticketId") || "");
    }
  }, []);
  useEffect(() => {
    if (tab !== "Report / Complaint" || !supportFocusTicketId) return;
    const target = document.getElementById(`complaint-${supportFocusTicketId}`);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [tab, complaints, supportFocusTicketId]);

  useEffect(() => { loadAll().catch((error) => setMessage(error.message)); }, []);
  useEffect(() => { let live = true; const refresh = () => { Promise.all([fetch("/api/messages/unread-count", { credentials: "include", cache: "no-store" }), fetch("/api/network/requests", { credentials: "include", cache: "no-store" })]).then(async ([m,n]) => [m.ok ? m.json() : null, n.ok ? n.json() : null]).then(([m,n]) => { if (live) { if (m) setUnreadMessages(Number(m.unreadCount || 0)); if (n) setNetworkRequestsCount((n.requests || []).length); } }).catch(() => {}); }; refresh(); const timer = window.setInterval(refresh, 12000); return () => { live = false; window.clearInterval(timer); }; }, []);
  const unreadCount = notifications.filter((item) => !item.is_read).length;
  const experienceMatch = String(profileForm.experience || "").match(/^(\d+)\s*(months?|years?)$/i);
  const experienceNumber = experienceMatch ? experienceMatch[1] : "";
  const experienceUnit = experienceMatch ? experienceMatch[2].toLowerCase().startsWith("month") ? "months" : "years" : "years";

  async function runAction(action) {
    setBusy(true); setMessage("");
    try { await action(); await loadAll(); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  async function uploadEmployeeFile(event, endpoint, fieldName) {
    const file = event.target.files?.[0];
    if (!file) return;
    const form = new FormData(); form.append(fieldName, file);
    await runAction(async () => { const data = await api(endpoint, { method: "POST", body: form }); setProfile(data.user); setProfileForm({ ...profileForm, ...data.user }); setMessage(data.message); });
    event.target.value = "";
  }

  async function saveProfile(event) {
    event.preventDefault();
    await runAction(async () => {
      const data = await api("/api/profile", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profileForm) });
      setProfile(data.user); setMessage(data.message);
    });
  }

  async function addService(event) {
    event.preventDefault();
    await runAction(async () => {
      const data = await api("/api/services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(serviceForm) });
      setMessage(data.message); setServiceForm({ category: "white-collar", profession: "", description: "", startingPrice: "", employmentType: "full-time", workType: "", experience: "", portfolioUrls: [] });
    });
  }

  async function searchJobs(event, showAll = false) {
    event?.preventDefault();
    setJobsLoading(true); setJobsError(""); setMessage("");
    try {
      const filters = showAll ? { occupation: "", location: "", state: "" } : jobFilters;
      const query = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => { if (String(value || "").trim()) query.set(key, String(value).trim()); });
      const suffix = query.toString();
      const data = await api(`/api/jobs${suffix ? `?${suffix}` : ""}`);
      setJobs(data.jobs || []);
      setJobsError("");
      if (showAll) setJobFilters({ occupation: "", location: "", state: "" });
    } catch (error) {
      setJobsError(error.message || "Available jobs could not be loaded. Please try again.");
    } finally { setJobsLoading(false); }
  }

  async function apply(jobId) {
    await runAction(async () => { const data = await api(`/api/jobs/${jobId}/apply`, { method: "POST" }); setMessage(data.message); });
  }

  async function withdraw(id) {
    await runAction(async () => { const data = await api(`/api/applications/${id}/withdraw`, { method: "PATCH" }); setMessage(data.message); });
  }

  async function submitPremium() {
    if (profile.premium || paymentBusy) return;
    setPaymentBusy(true); setMessage("");
    try {
      const data = await api("/api/premium/paystack/initialize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
      if (!data.authorizationUrl || !/^https:\/\/checkout\.paystack\.com\//.test(data.authorizationUrl)) throw new Error("Paystack did not return a valid secure checkout link.");
      window.location.assign(data.authorizationUrl);
    } catch (error) { setMessage(error.message || "Could not start Paystack checkout."); setPaymentBusy(false); }
  }

  async function submitComplaint(event) {
    event.preventDefault();
    await runAction(async () => {
      const form = new FormData(); Object.entries(complaintForm).forEach(([key,value])=>form.append(key,value)); if(complaintEvidence) form.append("evidence",complaintEvidence); const data = await api("/api/complaints", { method: "POST", body: form });
      setMessage(data.message); setComplaintForm({ reportedRole: "employer", reason: "", reportedEmail: "", relatedContext: "" }); setComplaintEvidence(null);
    });
  }

  const heading = profile.suspended ? "Your account is suspended until an administrator lifts it" : `Welcome, ${(profile.fullName || "Employee").split(" ")[0]}.`;
  return (
    <DashboardShell user={profile} title={heading} subtitle="Manage your professional profile, services, job applications and work activity." onLogout={onLogout}>
      <nav className="workspace-nav" aria-label="Employee dashboard sections">
        {tabs.map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => { setTab(item); if (item === "Find Jobs") searchJobs(undefined, true); }}>{item}{item === "Messages" && unreadMessages > 0 ? ` (${unreadMessages})` : ""}{item === "My Network" && networkRequestsCount > 0 ? ` (${networkRequestsCount})` : ""}{item === "Notifications" && unreadCount > 0 ? ` (${unreadCount})` : ""}</button>)}
      </nav>
      {message && <div className="notice-inline">{message}<button onClick={() => setMessage("")}>×</button></div>}
      {tab === "Messages" && <WorkseekMessages user={profile} role="employee" startWithContact={messageTarget} onInitialContactHandled={() => setMessageTarget(null)} />}
      {tab === "My Network" && <NetworkPanel onMessage={setMessage} onOpenMessage={(contact) => { setMessageTarget(contact); setTab("Messages"); }} />}
      {profile.suspended && <section className="panel warning-panel"><h2>Account Suspended</h2><p>Your profile and services are hidden from employer searches while the suspension is active. Your account information and paid Premium status are retained.</p></section>}

      {tab === "Overview" && <>
        <div className="stats-grid">
          <button type="button" className="stat-card stat-card-button" onClick={() => setTab("My Hires")}><small>Active Jobs</small><strong>{applications.filter(item => item.status === "accepted").length}</strong><span>View active hires →</span></button>
          <button type="button" className="stat-card stat-card-button" onClick={() => setTab("My Hires")}><small>Completed Jobs</small><strong>{profile.completedHires || 0}</strong><span>View hire history →</span></button>
          <button type="button" className="stat-card stat-card-button" onClick={() => setTab("Reviews")}><small>Average Rating</small><strong>{reviews.length ? (reviews.reduce((sum,item)=>sum+Number(item.rating||0),0)/Math.max(1,reviews.filter(item=>item.rating).length)).toFixed(1) : "—"}</strong><span>View employer reviews →</span></button>
          <div className="stat-card"><small>Applications</small><strong>{applications.length}</strong></div>
        </div>
        <section className="panel"><p className="eyebrow">PROFILE STATUS</p><h2>{profile.profession || "Your professional profile"}</h2><p>{profile.description || "Complete your work description so employers can understand the services you offer."}</p><p><b>Availability:</b> {profile.availabilityStatus || "available"} · <b>Approval:</b> {profile.approved ? "Approved" : "Awaiting approval"} · <b>Membership:</b> {profile.premium ? "Premium" : "Free"}</p></section>
      </>}

      {tab === "My Profile" && <section className="panel"><div className="panel-heading"><div><p className="eyebrow">PROFESSIONAL INFORMATION</p><h2>Edit my profile</h2></div><span className={`status-pill ${profile.approved ? "success" : "pending"}`}>{profile.approved ? "Approved" : "Awaiting approval"}</span></div>
        <form className="form-grid" onSubmit={saveProfile}>
          <label>Full name<input value={profileForm.fullName || ""} onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })} required /></label>
          <label>Phone number<input value={profileForm.phone || "+234"} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} required /></label>
          <label>Email address<input value={profile.email || ""} disabled /></label>
          <label>Profession<input value={profileForm.profession || ""} onChange={(e) => setProfileForm({ ...profileForm, profession: e.target.value })} required /></label>
          <div className="experience-fields"><label>Experience<input type="number" min="0" value={experienceNumber} onChange={(e) => setProfileForm({ ...profileForm, experience: e.target.value ? `${e.target.value} ${experienceUnit}` : "" })} placeholder="Number" /></label><label>Unit<select value={experienceUnit} onChange={(e) => setProfileForm({ ...profileForm, experience: experienceNumber ? `${experienceNumber} ${e.target.value}` : "" })}><option value="months">Months</option><option value="years">Years</option></select></label></div>
          <LocationFields state={profileForm.state} city={profileForm.location} onStateChange={(value) => setProfileForm((current) => ({ ...current, state: value }))} onCityChange={(value) => setProfileForm((current) => ({ ...current, location: value }))} />
          <label>Starting price (₦)<input inputMode="numeric" value={formatAmountInput(profileForm.price ?? "")} onChange={(e) => setProfileForm({ ...profileForm, price: e.target.value.replace(/\D/g, "") })} required /></label>
          <p className="full-span subtle-note">Your availability is calculated from the weekly days and hours you select below. It does not change when you accept a hire or complete a job.</p>
          <label className="full-span">Qualifications, education and training (optional)<textarea rows="4" value={profileForm.qualificationText || ""} onChange={e=>setProfileForm({...profileForm,qualificationText:e.target.value})} placeholder="List your education, institution, degrees, certificates, professional training or relevant courses." /></label>
          <label className="full-span">Description of Your Work<textarea rows="4" value={profileForm.description || ""} onChange={(e) => setProfileForm({ ...profileForm, description: e.target.value })} placeholder="Describe your professional work, skills and services." required /></label>
          <div className="profile-picture-control"><label className="profile-picture-trigger" title="Change profile picture">{profile.profilePicture ? <><img src={profile.profilePicture} alt="Your profile" /><span className="picture-edit-badge">＋</span></> : <span>＋<br/>Add picture</span>}<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Change profile picture" onChange={(e) => uploadEmployeeFile(e, "/api/profile-picture", "profilePicture")} /></label><div><b>Profile picture</b><p className="subtle-note">Select the picture to change it. You can also remove it completely.</p>{profile.profilePicture && <button type="button" className="button button-outline picture-remove-button" disabled={busy} onClick={() => runAction(async () => { const data = await api("/api/profile-picture", { method: "DELETE" }); setProfile(data.user); setProfileForm({ ...profileForm, ...data.user }); setMessage(data.message); })}>Remove picture</button>}</div></div>
          <label className="full-span">Portfolio images (optional)<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={async (event) => { const selected = Array.from(event.target.files || []); if (!selected.length) return; if ((profile.portfolioUrls || []).length + selected.length > 4) { setMessage("You can upload up to four portfolio images in total."); event.target.value = ""; return; } const form = new FormData(); selected.forEach((file) => form.append("portfolioImages", file)); await runAction(async () => { const data = await api("/api/portfolio-uploads", { method: "POST", body: form }); setProfile(data.user); setProfileForm({ ...profileForm, ...data.user }); setMessage(data.message); }); event.target.value = ""; }} /><small>{(profile.portfolioUrls || []).length} of 4 uploaded. Optional: add up to four examples of your previous work.</small></label>
          {(profile.portfolioUrls || []).length > 0 && <div className="portfolio-preview-grid full-span">{profile.portfolioUrls.map((url, index) => <img key={url} src={url} alt={`Portfolio example ${index + 1}`} />)}</div>}
          <label className="full-span">Professional certificate<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(e) => uploadEmployeeFile(e, "/api/certificate", "certificate")} /><small>{profile.certificateUrl ? "A certificate is uploaded." : "Optional. Upload a relevant certificate."}</small></label>
          <div className="full-span availability-editor"><h3>Weekly availability</h3><p className="subtle-note">Set your own hours for each day. If the end time is earlier than the start time, Workseek treats it as an overnight schedule (for example, 8:00 PM to 8:00 AM the next day).</p>{days.map((day) => {
            const hours = profileForm.weeklyAvailability?.[day] || { from: "09:00", to: "17:00" };
            const enabled = Boolean(profileForm.weeklyAvailability?.[day]);
            return <div className="availability-day" key={day}><label className="availability-day-toggle"><input type="checkbox" checked={enabled} onChange={(e) => { const next = { ...(profileForm.weeklyAvailability || {}) }; if (e.target.checked) next[day] = hours; else delete next[day]; setProfileForm({ ...profileForm, weeklyAvailability: next }); }} /><span>{day}</span></label>{enabled && <div className="availability-hours"><label>From<input type="time" value={hours.from} onChange={(e) => setProfileForm({ ...profileForm, weeklyAvailability: { ...profileForm.weeklyAvailability, [day]: { ...hours, from: e.target.value } } })} /></label><label>Until<input type="time" value={hours.to} onChange={(e) => setProfileForm({ ...profileForm, weeklyAvailability: { ...profileForm.weeklyAvailability, [day]: { ...hours, to: e.target.value } } })} /></label></div>}</div>;
          })}</div>
          <button className="button button-orange" disabled={busy}>Save profile</button>
        </form>
      </section>}

      {tab === "My Services" && <>
        <section className="panel"><div className="panel-heading"><div><p className="eyebrow">SERVICE LISTINGS</p><h2>Your services</h2></div><span className="status-pill">{services.length} / {profile.premium ? 5 : 2}</span></div><p className="subtle-note">Free accounts can list up to 2 services. Premium accounts can list up to 5.</p>
          <div className="service-list">{services.map((service) => <article className="service-card" key={service.id}><h3>{service.service_name}</h3><p>{service.category === "blue-collar" ? "Blue-collar" : "White-collar"} · {service.profession}</p><p>{service.description}</p><strong>{money(service.starting_price)} starting</strong><button className="button button-outline" onClick={async () => { const serviceName = await workseekPrompt("Service name", service.service_name); if (serviceName === null) return; const description = await workseekPrompt("Service description", service.description); if (description === null) return; const startingPrice = await workseekPrompt("Starting price in Naira", String(service.starting_price)); if (startingPrice === null) return; runAction(async () => { await api(`/api/services/${service.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ serviceName, category: service.category || "white-collar", profession: service.profession, description, startingPrice, employmentType: service.employment_type || "full-time", workType: service.work_type || "", experience: service.experience || "", portfolioUrls: service.portfolio_urls || [] }) }); setMessage("Service updated."); }); }}>Edit</button><button className="button button-outline" onClick={() => runAction(async () => { await api(`/api/services/${service.id}`, { method: "DELETE" }); setMessage("Service deleted."); })}>Delete</button></article>)}</div>
        </section>
        <section className="panel"><p className="eyebrow">ADD A SERVICE</p><h2>Create a service listing</h2>{services.length >= (profile.premium ? 5 : 2) ? <p>You've reached your {profile.premium ? 5 : 2}-service limit. Upgrade to Premium to add more services.</p> : <form className="form-grid" onSubmit={addService}>
          <label>Work category<select value={serviceForm.category} onChange={(e) => setServiceForm({ ...serviceForm, category: e.target.value, profession: "", workType: "", portfolioUrls: [] })}><option value="white-collar">White-collar</option><option value="blue-collar">Blue-collar</option></select></label>
          <label>Profession<input value={serviceForm.profession} onChange={(e) => setServiceForm({ ...serviceForm, profession: e.target.value })} placeholder={serviceForm.category === "white-collar" ? "e.g. Accountant, Graphic Designer" : "e.g. Mechanic, Electrician, Tailor"} required /></label>
          {serviceForm.category === "blue-collar" && <label className="full-span">Type of work offered<input value={serviceForm.workType} onChange={(e) => setServiceForm({ ...serviceForm, workType: e.target.value })} placeholder="e.g. Wiring, electrical repairs and installations" required /></label>}
          <label>Employment type<select value={serviceForm.employmentType} onChange={(e) => setServiceForm({ ...serviceForm, employmentType: e.target.value })}><option value="full-time">Full-time</option><option value="part-time">Part-time</option></select></label>
          <label>Starting price (₦)<input inputMode="numeric" value={formatAmountInput(serviceForm.startingPrice)} onChange={(e) => setServiceForm({ ...serviceForm, startingPrice: e.target.value.replace(/\D/g, "") })} required /></label>
          {serviceForm.category === "blue-collar" && <label>Years of experience<input value={serviceForm.experience} onChange={(e) => setServiceForm({ ...serviceForm, experience: e.target.value })} placeholder="e.g. 3 years" /></label>}
          <label className="full-span">Description of services<textarea value={serviceForm.description} onChange={(e) => setServiceForm({ ...serviceForm, description: e.target.value })} rows="4" placeholder="Explain the services you provide." required /></label>
          {serviceForm.category === "white-collar" && <div className="full-span"><label className="upload-dropzone"><strong>＋ Add portfolio examples</strong><span>Upload images of previous work (optional).</span><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={async (event) => { const files = Array.from(event.target.files || []); if (!files.length) return; const form = new FormData(); files.forEach((file) => form.append("portfolioImages", file)); await runAction(async () => { const result = await api("/api/portfolio-uploads", { method: "POST", body: form }); setProfile(result.user); setServiceForm((current) => ({ ...current, portfolioUrls: result.user.portfolioUrls || [] })); setMessage("Portfolio examples uploaded."); }); event.target.value = ""; }} /></label><small>{serviceForm.portfolioUrls.length ? `${serviceForm.portfolioUrls.length} portfolio file(s) selected. Portfolio images are uploaded to your professional portfolio.` : "White-collar employees may include portfolio examples."}</small></div>}
          <button className="button button-orange" disabled={busy}>Add service</button></form>}</section>
      </>}

      {tab === "Find Jobs" && <><section className="panel"><p className="eyebrow">DISCOVER OPPORTUNITIES</p><h2>Find jobs</h2><form className="search-panel dashboard-search dashboard-search-two" onSubmit={searchJobs}><label>Occupation<input value={jobFilters.occupation} onChange={(e) => setJobFilters({ ...jobFilters, occupation: e.target.value })} placeholder="e.g. Accountant, Mechanic" /></label><LocationFields state={jobFilters.state} city={jobFilters.location} onStateChange={(value) => setJobFilters((current) => ({ ...current, state: value, location: "" }))} onCityChange={(value) => setJobFilters((current) => ({ ...current, location: value }))} required={false} /><div className="job-search-actions"><button className="button button-orange search-submit-button" disabled={busy || jobsLoading}>Search Jobs</button><button type="button" className="button button-outline" disabled={jobsLoading} onClick={() => searchJobs(undefined, true)}>Show All Jobs</button></div></form></section><section className="panel"><div className="panel-heading"><div><p className="eyebrow">MATCHING VACANCIES</p><h2>Available jobs</h2></div><span className="status-pill">{jobs.length} results</span></div>{jobsError && <div className="notice-inline" role="alert">{jobsError}<button type="button" onClick={() => searchJobs(undefined, true)}>Retry</button></div>}{jobsLoading ? <div className="empty-state">Loading available jobs…</div> : <div className="job-list">{jobs.length ? jobs.map((job) => <article className="job-card" key={job.id}><div className="panel-heading"><div><h3>{job.title}</h3><p>{job.category === "blue-collar" ? "Blue-collar" : "White-collar"} · {job.profession} · {job.company_name || job.employer_name}</p></div><span className="status-pill success">Open</span></div><p>{job.description}</p><div className="employee-meta"><span>{job.location}, {job.state}</span><span>{money(job.budget)} · {job.payment_frequency || "monthly"}</span><span>{job.employment_type || "full-time"}</span><span>Deadline: {new Date(job.deadline).toLocaleDateString()}</span></div><button className="button button-orange" disabled={busy || profile.suspended || false} onClick={() => apply(job.id)}>Apply</button></article>) : <div className="empty-state">No open vacancies are available right now. Try again later or adjust your filters.</div>}</div>}</section></>}

      {tab === "My Applications" && <section className="panel"><p className="eyebrow">APPLICATION HISTORY</p><h2>My applications</h2><div className="table-wrap"><table><thead><tr><th>Job</th><th>Employer</th><th>Location</th><th>Status</th><th>Action</th></tr></thead><tbody>{applications.map((item) => <tr key={item.id}><td>{item.title}</td><td>{item.employer_name}</td><td>{item.location}</td><td><span className={`status-pill ${item.status}`}>{item.status}</span></td><td>{item.status === "pending" && <button onClick={() => withdraw(item.id)}>Withdraw</button>}</td></tr>)}</tbody></table></div>{!applications.length && <p className="empty-state">You haven't applied for a job yet.</p>}</section>}

      {tab === "My Hires" && <section className="panel"><p className="eyebrow">ACTIVE AND COMPLETED WORK</p><h2>My hires</h2><div className="job-list">{applications.filter((item) => ["accepted", "completed"].includes(item.status)).map((item) => <article className="job-card" key={item.id}><h3>{item.title}</h3><p>{item.employer_name} · {item.location}</p><span className={`status-pill ${item.status}`}>{item.status}</span>{["accepted","completed"].includes(item.status) && <button type="button" className="button button-orange" onClick={() => { setMessageTarget({id:item.employer_id,role:"employer",full_name:item.employer_name}); setTab("Messages"); }}>Message employer on Workseek</button>}{item.status === "accepted" && <><p>This job is currently in progress. Your availability is always controlled separately by your Weekly Availability schedule.</p><form className="completion-report-form" onSubmit={(event) => { event.preventDefault(); runAction(async () => { const values = completionForms[item.id] || {}; const form = new FormData(); form.append("explanation", values.explanation || ""); if (values.picture) form.append("picture", values.picture); if (values.document) form.append("document", values.document); const data = await api(`/api/hires/${item.id}/completion-report`, { method: "POST", body: form }); setMessage(data.message); setCompletionForms({ ...completionForms, [item.id]: { explanation: "" } }); }); }}><h4>Submit job completion report</h4><label>Upload work pictures<input type="file" accept="image/*" required onChange={(e) => setCompletionForms({ ...completionForms, [item.id]: { ...completionForms[item.id], picture: e.target.files?.[0] } })} /></label><label>Upload supporting document<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" required onChange={(e) => setCompletionForms({ ...completionForms, [item.id]: { ...completionForms[item.id], document: e.target.files?.[0] } })} /></label><label>Explain the work<textarea rows="3" value={completionForms[item.id]?.explanation || ""} onChange={(e) => setCompletionForms({ ...completionForms, [item.id]: { ...completionForms[item.id], explanation: e.target.value } })} required /></label><button className="button button-orange">Submit report</button></form><div className="not-completed-report"><label>Job not completed? Explain the issue<textarea rows="2" value={notCompletedReasons[item.id] || ""} onChange={(e) => setNotCompletedReasons({ ...notCompletedReasons, [item.id]: e.target.value })} /></label><button className="button button-outline" onClick={() => runAction(async () => { const data = await api(`/api/hires/${item.id}/not-completed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: notCompletedReasons[item.id] || "" }) }); setMessage(data.message); })}>Job Not Completed</button></div></>}{item.employer_phone && <a className="button button-outline" href={`https://wa.me/${String(item.employer_phone).replace(/\D/g, "")}?text=${encodeURIComponent(`Good day, sir/ma. I applied for the ${item.title} position you advertised on Workseek. I would like to discuss the opportunity with you. Thank you.`)}`} target="_blank" rel="noreferrer">Contact employer on WhatsApp</a>}</article>)}{directHires.map((hire) => <article className="job-card direct-hire-card" key={`direct-${hire.hire_type}-${hire.id}`}><h3>{hire.hire_type === "service" ? (hire.service_name || "Service hire") : "Direct worker hire"}</h3><p>{hire.employer_name}{hire.company_name ? ` · ${hire.company_name}` : ""} · {new Date(hire.created_at).toLocaleDateString()}</p><span className={`status-pill ${hire.status}`}>{hire.status.replaceAll("_", " ")}</span><p>{hire.status === "active" ? "The employer has hired you directly through your Workseek profile. Contact them to agree on the work details." : `This direct hire is marked ${hire.status.replaceAll("_", " ")}.`}</p><button className="button button-orange" type="button" onClick={() => { setMessageTarget({id:hire.employer_id,role:"employer",full_name:hire.employer_name,company_name:hire.company_name}); setTab("Messages"); }}>Message employer on Workseek</button></article>)}{!applications.some((item) => ["accepted","completed"].includes(item.status)) && !directHires.length && <div className="empty-state"><h3>No hires yet</h3><p>This section shows accepted job applications and direct hires from employers. Your availability is always calculated from your saved Weekly Availability schedule; hiring or completing a job does not change that schedule.</p><button className="button button-outline" type="button" onClick={() => setTab("Find Jobs")}>Browse available jobs</button></div>}</div></section>}

      {tab === "Reviews" && <section className="panel"><p className="eyebrow">EMPLOYER FEEDBACK</p><h2>Reviews received</h2>{reviews.length ? reviews.map((review) => <article className="review-card" key={review.id}><b>{review.employer_name}</b><p>{review.rating ? `${review.rating} / 5 stars` : "Comment only"}</p><p>{review.comment || "No written comment."}</p></article>) : <div className="empty-state">You haven't received a review yet.</div>}</section>}

      {tab === "Premium Membership" && <>
        <section className="panel premium-panel"><div className="premium-panel-top"><div><p className="eyebrow">WORKSEEK · MEMBERSHIP</p><span className="premium-kicker">WORKSEEK PREMIUM</span><h2>{profile.premium ? "Your Premium membership is active" : "Get more room to showcase your services."}</h2><p className="premium-intro">Premium gives eligible employee accounts access to up to five service listings instead of the two available on the Free plan.</p></div><div className="premium-seal" aria-hidden="true"><span>WORKSEEK</span><strong>✦</strong><small>PREMIUM</small></div></div><div className="premium-offer-row"><div><span className="premium-price-caption">ONE-TIME PAYMENT</span><div className="premium-amount">₦7,000</div><span className="premium-no-subscription">Secure payment with Paystack. No recurring charge.</span></div><div className="premium-benefit-grid"><div><b>01</b><span>Publish up to five service listings</span></div><div><b>02</b><span>Showcase more of your skills and services</span></div><div><b>03</b><span>Keep your services together on one profile</span></div><div><b>04</b><span>Manage your listings from your dashboard</span></div></div></div><p className="premium-disclaimer">Pay securely through Paystack checkout. Workseek activates Premium only after the payment is verified by the server.</p>
          {!profile.premium && <button className="button button-orange" type="button" onClick={submitPremium} disabled={paymentBusy}>{paymentBusy ? "Connecting to Paystack…" : "Pay ₦7,000 with Paystack"}</button>}
        </section>
        <section className="panel premium-payment-panel"><p className="eyebrow">PAYMENT HISTORY</p><h2>Your Paystack transactions</h2>{payments.length ? payments.map((payment) => <article className="job-card" key={payment.reference}><b>{money(payment.amount)} · {payment.status}</b><p>Reference: {payment.reference}</p><p>{payment.createdAt ? new Date(payment.createdAt).toLocaleString() : "Date unavailable"}</p>{payment.paidAt && <p>Paid: {new Date(payment.paidAt).toLocaleString()}</p>}</article>) : <p className="empty-state">No Paystack transactions yet.</p>}<p className="subtle-note">If you have completed checkout but Premium has not appeared, refresh your dashboard after a short while. Never share your card details, PIN or OTP with anyone.</p></section>
      </>}

      {tab === "Account Settings" && <section className="panel"><p className="eyebrow">ACCOUNT SECURITY</p><h2>Change your password</h2><p className="subtle-note">Use your current password to set a new one. Every password field has a visibility control.</p><form className="form-stack settings-form" onSubmit={async (event) => { event.preventDefault(); await runAction(async () => { const result = await api("/api/account/change-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(passwordForm) }); setMessage(result.message); setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" }); }); }}><label>Current password<PasswordField value={passwordForm.currentPassword} onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })} autoComplete="current-password" /></label><label>New password<PasswordField value={passwordForm.newPassword} onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })} minLength="8" autoComplete="new-password" /></label><label>Confirm new password<PasswordField value={passwordForm.confirmPassword} onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })} minLength="8" autoComplete="new-password" /></label><button className="button button-orange" disabled={busy}>Update password</button></form><div className="account-details"><h3>Login and contact details</h3><form className="form-stack settings-form" onSubmit={async (event) => { event.preventDefault(); await runAction(async () => { const result = await api("/api/account/details", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(accountForm) }); setProfile(result.user); setAccountForm({ email: result.user.email, phone: result.user.phone, currentPassword: "" }); setMessage(result.message); }); }}><label>Email address<input type="email" value={accountForm.email} onChange={(e) => setAccountForm({ ...accountForm, email: e.target.value })} required /></label><label>Phone number<input type="tel" value={accountForm.phone} onChange={(e) => setAccountForm({ ...accountForm, phone: e.target.value })} required /></label><label>Current password<PasswordField value={accountForm.currentPassword} onChange={(e) => setAccountForm({ ...accountForm, currentPassword: e.target.value })} autoComplete="current-password" /></label><button className="button button-outline">Save account details</button></form></div></section>}

      {tab === "Notifications" && <section className="panel"><p className="eyebrow">ACTIVITY UPDATES</p><h2>Notifications ({unreadCount} unread)</h2>{notifications.length ? notifications.map((item) => <article className={`notification-item ${item.is_read ? "read" : "unread"}`} key={item.id}><div><b>{item.title}</b><p>{item.message}</p><small>{new Date(item.created_at).toLocaleString()}</small></div><div className="notification-actions">{item.link && <a href={item.link}>Open</a>}<button type="button" onClick={() => runAction(() => api(`/api/notifications/${item.id}/${item.is_read ? "unread" : "read"}`, { method: "PATCH" }))}>{item.is_read ? "Mark as unread" : "Mark as read"}</button><button onClick={() => runAction(() => api(`/api/notifications/${item.id}`, { method: "DELETE" }))}>Delete</button></div></article>) : <div className="empty-state">No notifications yet.</div>}</section>}

      {tab === "Report / Complaint" && <section className="panel"><p className="eyebrow">REPORT A CONCERN</p><h2>Make a complaint</h2><form className="form-stack" onSubmit={submitComplaint}><label>Who are you reporting?<select value={complaintForm.reportedRole} onChange={(e) => setComplaintForm({ ...complaintForm, reportedRole: e.target.value })}><option value="employer">Employer</option><option value="employee">Employee</option></select></label><label>Reported account email (optional)<input type="email" value={complaintForm.reportedEmail} onChange={e=>setComplaintForm({...complaintForm,reportedEmail:e.target.value})} placeholder="Enter the account email if known"/></label><label>Related job or service (optional)<input value={complaintForm.relatedContext} onChange={e=>setComplaintForm({...complaintForm,relatedContext:e.target.value})} placeholder="Job title or service name"/></label><label>Reason for reporting<textarea rows="5" value={complaintForm.reason} onChange={(e) => setComplaintForm({ ...complaintForm, reason: e.target.value })} required placeholder="Explain what happened." /></label><label>Evidence (optional)<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={e=>setComplaintEvidence(e.target.files?.[0]||null)}/><small>Optional photo or document, maximum 8 MB.</small></label><button className="button button-orange" disabled={busy}>Submit complaint</button></form><h3>Your complaints</h3>{complaints.map((item) => <article className={`job-card support-complaint-card ${String(supportFocusTicketId) === String(item.id) ? "support-complaint-focused" : ""}`} id={`complaint-${item.id}`} key={item.id}><b>{item.reported_role} · {item.status.replaceAll("_", " ")}</b><p>{item.reason}</p><small>{new Date(item.created_at).toLocaleString()}</small><SupportConversation ticket={item} /></article>)}</section>}

      <div className="dashboard-footer-actions"><button className="button button-outline" onClick={() => runAction(async () => { if (await workseekConfirm("Delete your Workseek account? Your public profile and login access will be removed.")) { await api("/api/account", { method: "DELETE" }); onLogout(); } })}>Delete my account</button></div>
    </DashboardShell>
  );
}
