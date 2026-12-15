import React, { useState } from "react";
import Brand from "../components/Brand.jsx";

export default function AccountAssistancePage({ onBack }) {
  const [values, setValues] = useState({ fullName: "", email: "", phone: "", role: "employee", issueType: "Forgotten password", description: "" });
  const [message, setMessage] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  function update(event) { setValues(current => ({ ...current, [event.target.name]: event.target.value })); }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/account-assistance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) });
      const raw = await response.text(); let result;
      try { result = raw ? JSON.parse(raw) : {}; } catch { result = {}; }
      if (!response.ok) throw new Error(result.message || (response.status >= 500 ? "Workseek's server could not save your request just now. Please try again shortly." : "We could not submit your request. Please check your details."));
      setSubmitted(true); setMessage("Your request has been submitted. An administrator will review it soon. Please wait for further notice.");
    } catch (error) {
      const isNetworkError = error instanceof TypeError;
      setMessage(isNetworkError
        ? "Workseek could not reach its server. Check your internet connection and try again. If the problem continues, the website administrator needs to check that the backend is running."
        : error.message || "Workseek could not submit your request. Please try again.");
    }
    finally { setBusy(false); }
  }
  return <div className="auth-page assistance-page">
    <header className="auth-header"><button className="back-link" onClick={onBack}>← Back to sign in</button><Brand /></header>
    <main className="auth-card assistance-card">
      <p className="eyebrow">WORKSEEK ACCOUNT SUPPORT</p>
      <h1>Account assistance.</h1>
      <p className="auth-subtitle">Tell us about the account you need help with. A Workseek administrator will review your request.</p>
      {submitted ? <div className="assistance-success"><h2>Request received.</h2><p>{message}</p><button className="button button-orange" onClick={onBack}>Return to sign in</button></div> : <form className="form-stack" onSubmit={submit}>
        <label>Full name<input name="fullName" value={values.fullName} onChange={update} autoComplete="name" required maxLength="140" /></label>
        <label>Registered email address<input name="email" type="email" value={values.email} onChange={update} autoComplete="email" required maxLength="255" placeholder="The email used for your Workseek account" /></label>
        <label>Phone number <span className="field-optional">(optional)</span><input name="phone" type="tel" value={values.phone} onChange={update} autoComplete="tel" placeholder="+234..." /></label>
        <label>Account type<select name="role" value={values.role} onChange={update}><option value="employee">Employee</option><option value="employer">Employer</option></select></label>
        <label>What do you need help with?<select name="issueType" value={values.issueType} onChange={update}><option>Forgotten password</option><option>Cannot sign in</option><option>Account unavailable</option><option>Account suspended</option><option>Account recovery</option><option>Cannot access registered email</option><option>Account details correction</option><option>Other account issue</option></select></label>
        <label>Describe the issue<textarea name="description" rows="4" maxLength="3000" value={values.description} onChange={update} placeholder="Briefly explain what happened so the admin can review your request." required /></label>
        {message && <p className="form-message" role="alert">{message}</p>}
        <button className="button button-orange submit-button" disabled={busy}>{busy ? "Submitting…" : "Submit assistance request →"}</button>
      </form>}
    </main>
  </div>;
}
