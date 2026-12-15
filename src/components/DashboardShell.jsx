import React from "react";
import Brand from "./Brand.jsx";

export default function DashboardShell({ user, title, subtitle, onLogout, children, admin = false }) {
  return (
    <div className="dashboard-page">
      <header className="dashboard-header"><Brand /><div className="dashboard-user">{user.profilePicture ? <img className="avatar" src={user.profilePicture} alt="Profile" /> : <span className="avatar avatar-initials">{(user.fullName || user.name || "W").charAt(0).toUpperCase()}</span>}<span><b>{user.fullName || user.name}</b><small>{user.role === "backup-admin" ? "Backup Administrator" : admin ? "Main Administrator" : user.role}</small></span><button className="button button-quiet" onClick={onLogout}>Log out</button></div></header>
      <main className="dashboard-main"><div className="dashboard-heading"><div><p className="eyebrow">{admin ? "WORKSEEK CONTROL CENTER" : `${user.role.toUpperCase()} WORKSPACE`}</p><h1>{title}</h1><p>{subtitle}</p></div></div>{children}</main>
    </div>
  );
}
