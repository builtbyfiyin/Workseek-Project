import React, { useState } from "react";
import Brand from "../components/Brand.jsx";
import PasswordField from "../components/PasswordField.jsx";
import LocationFields from "../components/LocationFields.jsx";

async function readApiResponse(response) {
  const raw = await response.text();
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {
      message: response.status === 429
        ? "Too many attempts. Please wait a few minutes and try again."
        : "We could not process that request. Please try again in a moment."
    };
  }
}

export default function AuthPage({ mode, initialRole, onBack, onSuccess }) {
  const [role, setRole] = useState(initialRole || "employee");
  const [formMode, setFormMode] = useState(mode);
  const [values, setValues] = useState({ fullName: "", email: "", phone: "+234", state: "", location: "", availability: "", password: "", profession: "", experience: "", experienceUnit: "years", description: "", price: "" });
  const [certificate, setCertificate] = useState(null);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const weekDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const [weeklyAvailability, setWeeklyAvailability] = useState(Object.fromEntries(
    weekDays.map((day) => [day, { enabled: !["Saturday", "Sunday"].includes(day), from: "09:00", to: "17:00" }])
  ));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const isAdmin = role === "admin" || role === "backup-admin";
  const isBackupAdmin = role === "backup-admin";

  function update(event) {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: name === "price" ? value.replace(/\D/g, "") : value }));
  }
  const formatAmountInput = (value) => String(value ?? "").replace(/\D/g, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  function updatePhone(event) {
    const digits = event.target.value.replace(/\D/g, "");
    let national = digits.startsWith("234") ? digits.slice(3) : digits;
    if (national.startsWith("0")) national = national.slice(1);
    setValues((current) => ({ ...current, phone: `+234${national.slice(0, 10)}` }));
  }

  async function submit(event) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    try {
      const endpoint = formMode === "register" ? "/api/register" : isBackupAdmin ? "/api/backup-admin/login" : "/api/login";
      const schedule = Object.fromEntries(weekDays
        .filter((day) => weeklyAvailability[day].enabled)
        .map((day) => [day, { from: weeklyAvailability[day].from, to: weeklyAvailability[day].to }]));
      if (formMode === "register" && role === "employee" && Object.keys(schedule).length === 0) {
        throw new Error("Select at least one day you are available.");
      }
      const body = formMode === "register" ? { ...values, experience: values.experience ? `${values.experience} ${values.experienceUnit}` : "", role, weeklyAvailability: schedule, termsAccepted } : { email: values.email, password: values.password, role };
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify(body) });
      const data = await readApiResponse(response);
      if (!response.ok) throw new Error(data.message || "Something went wrong.");
      if (formMode === "register" && role === "employee" && certificate) {
        const certificateData = new FormData();
        certificateData.append("certificate", certificate);
        const uploadResponse = await fetch("/api/certificate", { method: "POST", credentials: "include", body: certificateData });
        const uploadResult = await readApiResponse(uploadResponse);
        if (!uploadResponse.ok) throw new Error(`Your account was created, but the certificate could not be uploaded: ${uploadResult.message || "Please upload it from your dashboard."}`);
        data.user = uploadResult.user;
      }
      onSuccess(data.user);
    } catch (error) {
      setMessage(error.message || "Could not connect to Workseek. Check that the backend is running.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <header className="auth-header"><button className="back-link" onClick={onBack}>← Back to Workseek</button><Brand /></header>
      <main className="auth-card">
        <p className="eyebrow">{isBackupAdmin ? "RESTRICTED BACKUP ADMIN AREA" : isAdmin ? "SECURE ADMIN AREA" : "WELCOME TO WORKSEEK"}</p>
        <h1>{formMode === "register" ? "Create your account." : isBackupAdmin ? "Backup Administrator sign in." : isAdmin ? "Administrator sign in." : "Welcome back."}</h1>
        <p className="auth-subtitle">{formMode === "register" ? `Create your ${role === "employee" ? "Employee" : "Employer"} account on Workseek.` : isBackupAdmin ? "This sign-in is reserved for authorized Backup Administrators." : isAdmin ? "This sign-in is reserved for the Main Workseek Administrator." : "Sign in to continue to your Workseek dashboard."}</p>

        <form className="form-stack" onSubmit={submit}>
          {formMode === "register" && <>
            <label>Full name<input name="fullName" value={values.fullName} onChange={update} placeholder="Enter your full name" required /></label>
            <label>Phone number<input name="phone" type="tel" inputMode="numeric" value={values.phone} onChange={updatePhone} placeholder="+234 801 234 5678" required /><small className="field-help">Nigeria (+234) is selected automatically. Enter the 10 digits after +234.</small></label>
            <LocationFields state={values.state} city={values.location} onStateChange={(value) => setValues((current) => ({ ...current, state: value, location: "" }))} onCityChange={(value) => setValues((current) => ({ ...current, location: value }))} />
            {role === "employee" && <>
              <div className="form-section-title">Your work profile</div>
              <label>Profession<input name="profession" value={values.profession} onChange={update} placeholder="e.g. Mechanic, Tailor, Baker" required /></label>
              <div className="experience-fields"><label>Experience<input name="experience" type="number" min="0" value={values.experience} onChange={update} placeholder="Number" /></label><label>Unit<select name="experienceUnit" value={values.experienceUnit} onChange={update}><option value="months">Months</option><option value="years">Years</option></select></label></div>
              <div className="availability-schedule">
                <div className="form-section-title">Weekly availability</div>
                <p className="field-help">Choose your working days and hours. If the end time is earlier than the start time, Workseek treats it as an overnight schedule.</p>
                {weekDays.map((day) => (
                  <div className="availability-day" key={day}>
                    <label className="availability-day-toggle">
                      <input type="checkbox" checked={weeklyAvailability[day].enabled}
                        onChange={(event) => setWeeklyAvailability((current) => ({ ...current, [day]: { ...current[day], enabled: event.target.checked } }))} />
                      <span>{day}</span>
                    </label>
                    {weeklyAvailability[day].enabled && (
                      <div className="availability-hours">
                        <label>From<input type="time" value={weeklyAvailability[day].from}
                          onChange={(event) => setWeeklyAvailability((current) => ({ ...current, [day]: { ...current[day], from: event.target.value } }))} required /></label>
                        <label>Until<input type="time" value={weeklyAvailability[day].to}
                          onChange={(event) => setWeeklyAvailability((current) => ({ ...current, [day]: { ...current[day], to: event.target.value } }))} required /></label>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <label>Certificate (optional)<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => setCertificate(event.target.files?.[0] || null)} /><small className="field-help">Adding a relevant certificate can help employers trust your skills. You can skip this and add it later.</small></label>
              <label>About your service<textarea name="description" value={values.description} onChange={update} placeholder="Describe the work you offer" rows="3" required /></label>
              <label>Starting price (₦)<input name="price" inputMode="numeric" value={formatAmountInput(values.price)} onChange={update} placeholder="e.g. 5,000" required /></label>
            </>}
          </>}
          <label>Email address<input name="email" type="email" value={values.email} onChange={update} placeholder="you@example.com" autoComplete="email" required /></label>
          <label>Password<PasswordField name="password" value={values.password} onChange={update} placeholder={formMode === "register" ? "At least 8 characters" : "Your password"} autoComplete={formMode === "register" ? "new-password" : "current-password"} minLength={formMode === "register" ? 8 : undefined} /></label>
          {formMode === "register" && <label className="terms-checkbox"><input type="checkbox" checked={termsAccepted} onChange={(event) => setTermsAccepted(event.target.checked)} required /> <span>I have read and agree to the <a href="/terms" target="_blank" rel="noreferrer">Terms and Conditions</a> and <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.</span></label>}
          {message && <div className="form-message" role="alert">{message}{formMode === "login" && !isAdmin && /(suspend|unavailable|pending administrator approval|pending approval)/i.test(message) && <p><a href="/account-assistance" onClick={(event) => { event.preventDefault(); window.history.pushState({}, "", "/account-assistance"); window.dispatchEvent(new PopStateEvent("popstate")); }}>Open Account Assistance →</a></p>}</div>}
          <button className="button button-orange submit-button" disabled={busy || (formMode === "register" && !termsAccepted)}>{busy ? "Please wait…" : formMode === "register" ? "Sign up" : "Sign in"} →</button>
        </form>
        {!isAdmin && formMode === "login" && <p className="auth-switch forgot-password-link"><a href="/account-assistance" onClick={(event) => { event.preventDefault(); window.history.pushState({}, "", "/account-assistance"); window.dispatchEvent(new PopStateEvent("popstate")); }}>Account Assistance</a></p>}
        {!isAdmin && <p className="auth-switch">{formMode === "register" ? "Already have an account?" : "New to Workseek?"} <button onClick={() => { setFormMode(formMode === "register" ? "login" : "register"); setMessage(""); }}>{formMode === "register" ? "Sign in" : "Sign up"}</button></p>}
      </main>
    </div>
  );
}
