import React, { useState } from "react";
import Brand from "../components/Brand.jsx";
import PasswordField from "../components/PasswordField.jsx";

export default function PasswordResetPage({ token, onBack, onComplete }) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  async function submit(event) {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      if (password !== confirmPassword) throw new Error("Your passwords do not match.");
      const response = await fetch(`/api/reset-password/${encodeURIComponent(token || "")}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      const raw = await response.text(); let data;
      try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
      if (!response.ok) throw new Error(data.message || "This reset link is invalid or has expired. Request account assistance again.");
      setMessage(data.message || "Your password has been reset. You can now sign in with your new password.");
      setCompleted(true);
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }
  return <div className="auth-page"><header className="auth-header"><button className="back-link" onClick={onBack}>← Back to sign in</button><Brand /></header><main className="auth-card"><p className="eyebrow">WORKSEEK ACCOUNT SECURITY</p>{completed ? <><h1>Password updated successfully.</h1><p className="auth-subtitle" role="status">{message} Your account is ready to use again.</p><button type="button" className="button button-orange" onClick={onComplete}>Continue to sign in</button></> : <><h1>Choose a new password.</h1><p className="auth-subtitle">Enter and confirm your new password below. Your reset link can only be used once.</p><form className="form-stack" onSubmit={submit}><label>New password<PasswordField minLength="8" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" /></label><label>Confirm new password<PasswordField minLength="8" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" /></label>{message && <p className="form-message" role="alert">{message}</p>}<button className="button button-orange" disabled={busy}>{busy ? "Updating password…" : "Reset password"}</button></form></>}</main></div>;
}
