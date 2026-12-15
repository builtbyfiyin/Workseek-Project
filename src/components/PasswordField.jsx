import React, { useState } from "react";
export default function PasswordField({ value, onChange, name, placeholder, autoComplete, minLength, required = true, label }) {
  const [visible, setVisible] = useState(false);
  return <span className="password-field"><input aria-label={label || "Password"} name={name} type={visible ? "text" : "password"} value={value} onChange={onChange} placeholder={placeholder} autoComplete={autoComplete} minLength={minLength} required={required} /><button type="button" className="password-eye" aria-label={visible ? "Hide password" : "Show password"} title={visible ? "Hide password" : "Show password"} onClick={() => setVisible((current) => !current)}>{visible ? "◉" : "◎"}</button></span>;
}
