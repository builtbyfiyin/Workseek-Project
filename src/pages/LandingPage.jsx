import React from "react";
import Brand from "../components/Brand.jsx";

const professions = [
  ["Mechanic", "🔧", "Vehicle repair and maintenance"],
  ["Accountant", "▤", "Finance, records and bookkeeping"],
  ["Tailor", "✂", "Clothing and alterations"],
  ["Electrician", "ϟ", "Electrical installation and repairs"],
  ["Plumber", "🔩", "Pipes, fittings and maintenance"],
  ["Baker", "♨", "Baking and food preparation"]
];

export default function LandingPage({ onLogin, onRegister }) {
  return (
    <>
      <header className="site-header">
        <Brand />
        <nav className="main-nav">
          <a href="#how-it-works">How it works</a>
          <a href="#professions">Professions</a>
          <button className="button button-quiet" onClick={onLogin}>Sign in</button>
          <button className="button button-orange" onClick={onRegister}>Sign up</button>
        </nav>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow"><span className="eyebrow-line" /> OPPORTUNITIES START HERE</p>
            <h1>Find work.<br /><span className="orange-text">Get discovered.</span></h1>
            <p className="hero-description">Workseek connects job seekers with employers and helps businesses find skilled professionals across Nigeria. Whether you are looking for your next job opportunity or searching for the right person to get the work done, Workseek makes the connection easier.</p>
            <div className="hero-actions">
              <button className="button button-orange button-large" onClick={onRegister}>Get started <span>→</span></button>
              <a className="button button-outline button-large" href="#how-it-works">How it works</a>
            </div>
            <div className="hero-note"><span className="status-dot" /> A place for skills, services and opportunities.</div>
          </div>
          <div className="hero-art">
            <div className="art-ring ring-one" />
            <div className="art-ring ring-two" />
            <div className="art-card">
              <div className="art-card-top"><span className="art-mini-mark">W</span> WORKSEEK <span className="art-menu">•••</span></div>
              <div className="art-search">⌕ &nbsp; What work do you need?</div>
              <div className="art-tags"><span>Skilled work</span><span>Local services</span></div>
              <div className="art-bottom"><span className="art-check">✓</span><span><b>Opportunity begins here.</b><small>Find the right connection.</small></span></div>
            </div>
            <span className="floating-label label-top">Find opportunities</span>
            <span className="floating-label label-bottom">Show your skills</span>
            <span className="orange-orb" />
          </div>
        </section>

        <section className="section-wrap professions-section" id="professions">
          <div className="section-heading"><div><p className="eyebrow">BROWSE BY PROFESSION</p><h2>What work do you need?</h2></div><p>Explore different skills and services.</p></div>
          <div className="profession-grid">
            {professions.map(([name, symbol, description]) => (
              <button className="profession-tile profession-icon-tile" type="button" onClick={onRegister} key={name}>
                <span className="profession-symbol" aria-hidden="true">{symbol}</span>
                <b>{name}</b><small>{description}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="how-section section-wrap" id="how-it-works">
          <div className="section-heading"><div><p className="eyebrow">SIMPLE CONNECTIONS</p><h2>How Workseek works.</h2></div><p>Employees showcase their skills. Employers discover people and post genuine job opportunities.</p></div>
          <div className="steps-grid">
            <article className="step-card"><span className="step-number">01</span><div className="step-icon">＋</div><h3>Sign up</h3><p>Create an account as an Employer or an Employee offering a skill or service.</p></article>
            <article className="step-card"><span className="step-number">02</span><div className="step-icon">⌕</div><h3>Find a connection</h3><p>Employers discover skilled employees, while employees browse available job vacancies after signing in.</p></article>
            <article className="step-card"><span className="step-number">03</span><div className="step-icon">↗</div><h3>Connect and work</h3><p>Apply, communicate through WhatsApp and manage the hiring process on Workseek.</p></article>
          </div>
        </section>

        <section className="membership-section" id="premium">
          <div className="membership-inner section-wrap">
            <div><p className="eyebrow">WORKSEEK PREMIUM</p><h2>Let your skills stand out.</h2><p>Premium employees receive a Premium badge on their approved profile, helping employers recognize their membership status.</p></div>
            <div className="premium-price-card"><span>Employee Premium</span><strong>Priority visibility</strong><small>Premium badge · Up to five service listings · Details available after employee sign-in</small><button className="button button-orange" onClick={onRegister}>Sign up as an employee</button></div>
          </div>
        </section>
        <section className="cta-section section-wrap"><p className="eyebrow">YOUR NEXT STEP STARTS HERE</p><h2>Ready to find your next opportunity?</h2><p>Build your profile or find someone with the skills you need.</p><button className="button button-orange button-large" onClick={onRegister}>Sign up →</button></section>
      </main>
      <footer className="site-footer"><Brand /><p>© {new Date().getFullYear()} Workseek. Skills meet opportunity.</p><div className="footer-links"><a href="/terms" onClick={(event) => { event.preventDefault(); window.location.href="/terms"; }}>Terms and Conditions</a><a href="/privacy" onClick={(event) => { event.preventDefault(); window.location.href="/privacy"; }}>Privacy Policy</a></div></footer>
    </>
  );
}
