import React from "react";
import Brand from "../components/Brand.jsx";

const privacySections = [
  ["1. Introduction", "Workseek is a Nigerian job and service marketplace connecting employers with individuals offering professional skills. This policy explains the information the platform collects, why it is used, who can access it and the choices users have."],
  ["2. Information we collect", "Employee information may include name, email, phone number, username, password, profile picture, profession, experience, state, city, work description, up to four optional portfolio images, certificates, qualifications and training details, weekly availability, services and starting prices. Employer information may include contact name, company name, industry, company description, company logo, business email, phone number, website and company location."],
  ["3. Platform activity", "Workseek may store job posts, applications, hiring records, completion records, reviews, ratings, notifications, complaints, uploaded completion evidence and administrative records."],
  ["4. Premium payment information", "Employees purchasing Premium are redirected to Paystack-hosted checkout. Workseek records the transaction reference, amount, currency and payment status needed to verify the purchase. Workseek does not collect or store full card numbers, card PINs or one-time passwords."],
  ["5. How information is used", "Information supports account creation, profile display, job posting, applications, hiring, availability, reviews, Premium verification, notifications, complaint investigation, fraud prevention and platform improvement."],
  ["6. Who can see information", "Employers can view relevant employee professional profiles. Employees can view relevant employer and vacancy information. Authorized administrators can access records needed to manage the platform. Passwords are stored using secure hashing and are not available to administrators in readable form."],
  ["7. Uploaded files", "Certificates, portfolio pictures, payment receipts, complaint attachments and job-completion evidence are uploaded for their stated platform purpose. Access should be limited to people who need the files for that purpose."],
  ["8. Data security", "Workseek is designed to use measures such as password hashing, restricted administrator access, protected sessions and controlled file access. No online system can guarantee absolute security."],
  ["9. Data retention", "Information is retained for as long as reasonably needed to provide the service, manage accounts, maintain records and address legitimate security or accountability requirements. Some payment, complaint, review and completed-job records may remain after account deletion."],
  ["10. Account deletion", "Users may delete their accounts. Login access and public marketplace visibility are removed. Necessary records may be retained securely for legitimate accountability or record-keeping purposes."],
  ["11. User privacy rights", "Subject to applicable requirements, users may request access to or correction of their information, request deletion of eligible information and ask questions about how their information is used."],
  ["12. Cookies and sessions", "Workseek may use essential cookies or similar technologies to maintain login sessions, support authentication, protect accounts and keep core website functions working."],
  ["13. Third-party services", "Workseek may use service providers for hosting, databases, email delivery and file storage. External service providers may have their own terms and privacy policies."],
  ["14. Contact", "For privacy questions or requests, contact Workseek at teniolaaderibigbe2010@gmail.com or 09079742669."]
];

const termsSections = [
  ["1. About Workseek", "Workseek connects employers with people offering professional skills and services. The platform provides profiles, job vacancies, applications, communication links and tools for recording hiring activity."],
  ["2. Accounts", "Users must provide accurate information, keep login credentials private and use the account type that matches their role. New employee and employer accounts remain pending until approved by a Main Admin or authorized Backup Admin. There is no automatic approval after a set number of days. Employees and employers are responsible for keeping their profile and contact information current. Users sign in with their registered email address and password."],
  ["3. Employee responsibilities", "Employees should provide truthful professional information, genuine certificates and portfolio materials, keep availability updated, communicate respectfully and make a reasonable effort to complete work they accept."],
  ["4. Employer responsibilities", "Employers should complete their Company Profile, post genuine vacancies with accurate descriptions, locations, budgets, payment frequency, employment type and deadlines, communicate respectfully and make hiring decisions fairly. The recruitment WhatsApp number defaults to the company phone unless the employer enters a different number for that vacancy."],
  ["5. Applications and hiring", "Employees may browse available vacancies and apply. Employers decide whom to hire. An accepted hire changes the employee's availability to Unavailable until the employer confirms completion or cancels the hire."],
  ["6. Job completion", "The employer should normally confirm completion using the Job Completed button. If the employer does not confirm, the employee may submit a completion report with a work picture, a supporting document and an explanation. An administrator reviews the evidence. The administrator reviews the evidence and records the decision. The employer must still confirm completion using the Job Completed button before the employee's availability is restored and the completed-hire count increases."],
  ["7. WhatsApp communication", "Workseek unlocks the relevant WhatsApp contact link only after an employer accepts an application. The contact number is taken from the employer company phone or the vacancy-specific recruitment WhatsApp number, and from the employee phone for the employer. The message can be edited by the sender. Selecting the link opens WhatsApp; Workseek does not send the message automatically. Conversations take place through WhatsApp and are subject to its own terms and privacy practices."],
  ["8. Payments between users", "Workseek does not collect, hold, process, transfer or distribute payment for ordinary jobs. Employers and employees must discuss and agree privately on the amount, method, timing and conditions of payment before work begins."],
  ["9. Payment disagreements", "Workseek does not directly recover or distribute disputed job payments. Where misconduct is reported, administrators may investigate both parties, request evidence or further information, issue warnings, suspend accounts or take other appropriate platform action. Workseek does not guarantee recovery of disputed money."],
  ["10. Premium Membership", "Employee Premium is a one-time ₦7,000 membership paid through Paystack-hosted checkout and activated after server-side transaction verification. Benefits include a Premium badge, featured profile placement, priority visibility and up to five service listings instead of the free limit of two. Premium does not guarantee employment."],
  ["11. Reviews", "Employers may optionally leave a star rating and/or written comment after a completed hire. One review is allowed per completed hire. Employers may delete their own submitted reviews."],
  ["12. Reports and complaints", "Employees and employers may report concerns through the platform. Administrators may review reports, request evidence or further information, resolve or reject reports, issue warnings and suspend accounts where justified. Reports may include an optional photo or document as evidence."],
  ["13. Suspension", "Accounts may be suspended for violations or misuse. A suspension remains in place until an authorized Main Admin or Backup Admin manually lifts it. During suspension, public profile and service visibility and restricted features may be disabled. Existing Premium payment status is retained, with public benefits hidden while suspended. Lifting the suspension restores applicable Premium benefits."],
  ["14. Account deletion", "Users may delete their own accounts without administrator approval. Public profiles and login access are removed. Some records may be retained securely where reasonably necessary for accountability, security or record-keeping."],
  ["15. Prohibited activity", "Users must not post fraudulent jobs, impersonate others, submit false certificates or payment evidence, harass other users, misuse personal information or attempt to interfere with platform security."],
  ["16. Privacy", "Use of Workseek is also subject to the Workseek Privacy Policy, which explains how personal information is intended to be collected and handled."],
  ["17. Platform availability", "Workseek is a project platform and may experience interruptions, errors or maintenance. The platform does not guarantee that every user will receive work or find a suitable employee."],
  ["18. Contact", "For support, contact teniolaaderibigbe2010@gmail.com or 09079742669."]
];

export default function LegalPage({ type, onBack }) {
  const isPrivacy = type === "privacy";
  const sections = isPrivacy ? privacySections : termsSections;
  return (
    <div className="legal-page">
      <header className="auth-header">
        <button className="back-link" onClick={onBack}>← Back to Workseek</button>
        <Brand />
      </header>
      <main className="legal-document">
        <p className="eyebrow">WORKSEEK · LAST UPDATED DECEMBER 2026</p>
        <h1>{isPrivacy ? "Privacy Policy" : "Terms and Conditions"}</h1>
        <p className="legal-intro">{isPrivacy ? "How Workseek intends to collect, use and protect personal information." : "The rules and responsibilities for using the Workseek job and service marketplace."}</p>
        {sections.map(([heading, body]) => <section className="legal-section" key={heading}><h2>{heading}</h2><p>{body}</p></section>)}
        <button className="button button-orange" onClick={onBack}>Back to Workseek</button>
      </main>
    </div>
  );
}
