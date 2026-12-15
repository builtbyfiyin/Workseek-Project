CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    role VARCHAR(20) NOT NULL CHECK (role IN ('employee', 'employer')),
    full_name VARCHAR(140) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    phone VARCHAR(40) NOT NULL,
    location VARCHAR(140) NOT NULL,
    state VARCHAR(80) NOT NULL DEFAULT '',
    availability VARCHAR(180),
    weekly_availability JSONB NOT NULL DEFAULT '{}'::jsonb,
    certificate_url TEXT,
    password_hash TEXT NOT NULL,
    profession VARCHAR(100),
    experience VARCHAR(100),
    description TEXT,
    profile_picture TEXT,
    starting_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
    approved BOOLEAN NOT NULL DEFAULT FALSE,
    premium BOOLEAN NOT NULL DEFAULT FALSE,
    suspended BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS premium_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount = 7000),
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_by VARCHAR(255),
    reviewed_at TIMESTAMPTZ,
    admin_note TEXT,
    transfer_at TIMESTAMPTZ,
    possible_duplicate BOOLEAN NOT NULL DEFAULT FALSE,
    duplicate_of UUID REFERENCES premium_payments(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_users_employee_search ON users(role, approved, profession, location);
CREATE INDEX IF NOT EXISTS idx_premium_payments_status ON premium_payments(status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
    setting_key VARCHAR(100) PRIMARY KEY,
    setting_value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO app_settings (setting_key, setting_value)
VALUES ('premium_bank_details', '{"bankName":"","accountName":"","accountNumber":""}'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;


-- Workseek marketplace and presentation workflows
ALTER TABLE users ADD COLUMN IF NOT EXISTS availability_status VARCHAR(20) NOT NULL DEFAULT 'available';
ALTER TABLE users ADD COLUMN IF NOT EXISTS completed_hires INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS portfolio_picture TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS portfolio_urls JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_name VARCHAR(180);
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_industry VARCHAR(140);
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_description TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_website VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_logo TEXT;

CREATE TABLE IF NOT EXISTS services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    service_name VARCHAR(140) NOT NULL,
    profession VARCHAR(100) NOT NULL,
    category VARCHAR(20) NOT NULL DEFAULT 'white-collar' CHECK (category IN ('white-collar','blue-collar')),
    description TEXT NOT NULL,
    starting_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (starting_price >= 0),
    image_url TEXT,
    employment_type VARCHAR(20) NOT NULL DEFAULT 'full-time' CHECK (employment_type IN ('full-time','part-time')),
    work_type TEXT NOT NULL DEFAULT '',
    experience VARCHAR(80),
    portfolio_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(160) NOT NULL,
    profession VARCHAR(100) NOT NULL,
    category VARCHAR(20) NOT NULL DEFAULT 'white-collar' CHECK (category IN ('white-collar','blue-collar')),
    location VARCHAR(160) NOT NULL,
    state VARCHAR(80) NOT NULL,
    budget NUMERIC(12,2) NOT NULL CHECK (budget >= 0),
    deadline DATE NOT NULL,
    description TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS payment_frequency VARCHAR(30) NOT NULL DEFAULT 'monthly';
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS employment_type VARCHAR(30) NOT NULL DEFAULT 'full-time';

CREATE TABLE IF NOT EXISTS applications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','withdrawn','closed','completed')) ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(job_id, employee_id)
);

CREATE TABLE IF NOT EXISTS reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL UNIQUE REFERENCES applications(id) ON DELETE CASCADE,
    employer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating INTEGER CHECK (rating BETWEEN 1 AND 5),
    comment TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (rating IS NOT NULL OR NULLIF(TRIM(comment), '') IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(180) NOT NULL,
    message TEXT NOT NULL,
    link VARCHAR(300),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS complaints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reported_role VARCHAR(20) NOT NULL CHECK (reported_role IN ('employee','employer')) ,
    reported_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    reason TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','under_review','resolved')) ,
    admin_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS completion_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    explanation TEXT NOT NULL,
    picture_url TEXT,
    document_url TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')) ,
    admin_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS activity_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor VARCHAR(255) NOT NULL,
    action VARCHAR(180) NOT NULL,
    details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);



CREATE INDEX IF NOT EXISTS idx_jobs_status_deadline ON jobs(status, deadline);
CREATE INDEX IF NOT EXISTS idx_jobs_employer ON jobs(employer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_employee ON applications(employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_applications_job ON applications(job_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_services_employee ON services(employee_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status, created_at DESC);

ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS transfer_bank VARCHAR(120);
ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS transfer_account_name VARCHAR(160);
ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS transaction_reference VARCHAR(180);
ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS receipt_url TEXT;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


CREATE TABLE IF NOT EXISTS admin_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(180) NOT NULL,
    message TEXT NOT NULL,
    link VARCHAR(300),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_notifications_read_created ON admin_notifications(is_read, created_at DESC);


CREATE TABLE IF NOT EXISTS admin_accounts (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- Separate restricted Backup Admin accounts.
CREATE TABLE IF NOT EXISTS backup_admin_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS rejection_reason VARCHAR(100);
ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS rejection_explanation TEXT;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS evidence_url TEXT;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS related_context TEXT;
ALTER TABLE complaints ADD COLUMN IF NOT EXISTS reported_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE premium_payments DROP CONSTRAINT IF EXISTS premium_payments_status_check;
ALTER TABLE premium_payments ADD CONSTRAINT premium_payments_status_check CHECK (status IN ('pending','under_review','approved','rejected'));

ALTER TABLE users ADD COLUMN IF NOT EXISTS qualification_text TEXT;

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS whatsapp_phone VARCHAR(40);


-- Work category and complete complaint handling workflow migrations.
ALTER TABLE services ADD COLUMN IF NOT EXISTS category VARCHAR(20) NOT NULL DEFAULT 'white-collar';
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS category VARCHAR(20) NOT NULL DEFAULT 'white-collar';
ALTER TABLE services DROP CONSTRAINT IF EXISTS services_category_check;
ALTER TABLE services ADD CONSTRAINT services_category_check CHECK (category IN ('white-collar','blue-collar'));
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_category_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_category_check CHECK (category IN ('white-collar','blue-collar'));
ALTER TABLE complaints DROP CONSTRAINT IF EXISTS complaints_status_check;
ALTER TABLE complaints ADD CONSTRAINT complaints_status_check CHECK (status IN ('pending','under_review','info_requested','resolved','rejected'));


CREATE TABLE IF NOT EXISTS account_assistance_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  full_name VARCHAR(140) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(40),
  account_role VARCHAR(20) NOT NULL CHECK (account_role IN ('employee','employer')),
  issue_type VARCHAR(100) NOT NULL DEFAULT 'Forgotten password',
  description TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','under_review','link_generated','link_sent','resolved','rejected')),
  admin_note TEXT,
  reset_link_generated_at TIMESTAMPTZ,
  reset_link_sent_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_account_assistance_status_created ON account_assistance_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_account_assistance_user ON account_assistance_requests(user_id);


CREATE TABLE IF NOT EXISTS account_assistance_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES account_assistance_requests(id) ON DELETE CASCADE,
  event_type VARCHAR(80) NOT NULL,
  details TEXT,
  actor VARCHAR(255) NOT NULL DEFAULT 'System',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_account_assistance_events_request ON account_assistance_events(request_id, created_at ASC);


CREATE TABLE IF NOT EXISTS service_hires (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
    employee_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    employer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','not_completed','cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_service_hires_one_active_per_employer ON service_hires(service_id, employer_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_service_hires_employer ON service_hires(employer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_hires_employee ON service_hires(employee_id, created_at DESC);

CREATE TABLE IF NOT EXISTS worker_hires (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','not_completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_worker_hires_employer_created ON worker_hires(employer_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_worker_hires_one_active ON worker_hires(employee_id, employer_id) WHERE status='active';

-- Account-scoped Workseek AI memory. Visitor memory is session-scoped (user_id remains NULL).
CREATE TABLE IF NOT EXISTS ai_support_memories (
  owner_key TEXT PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  memory_summary TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_support_memories_user ON ai_support_memories(user_id);

ALTER TABLE users ADD COLUMN IF NOT EXISTS availability_date DATE;

ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS receipt_mime_type TEXT;
