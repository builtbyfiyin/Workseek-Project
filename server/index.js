import "dotenv/config";
import "express-async-errors";
import express from "express";
import { createServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import bcrypt from "bcryptjs";
import pg from "pg";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import nodemailer from "nodemailer";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs/promises";
import crypto from "crypto";
import multer from "multer";

const { Pool } = pg;
const app = express();
const port = Number(process.env.PORT || 3000);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");
const uploadDirectory = path.join(projectRoot, "uploads");
await fs.mkdir(uploadDirectory, { recursive: true });
const imageStorage = multer.diskStorage({
  destination: (_req, _file, callback) => callback(null, uploadDirectory),
  filename: (req, file, callback) => callback(null, `${req.session.userId}-${Date.now()}${path.extname(file.originalname).toLowerCase()}`)
});
const certificateUpload = multer({
  storage: imageStorage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.mimetype)) return callback(new Error("Choose a PDF, JPG, PNG or WEBP certificate."));
    callback(null, true);
  }
});
const receiptUpload = multer({
  storage: imageStorage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm", "video/quicktime"];
    if (!allowed.includes(file.mimetype)) return callback(new Error("Choose a PDF, JPG, PNG, WEBP, MP4, WEBM or MOV payment receipt (maximum 25 MB)."));
    callback(null, true);
  }
});

const messageAttachmentUpload = multer({
  storage: imageStorage,
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "application/pdf", "text/plain", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "audio/webm", "audio/ogg", "audio/wav", "audio/mpeg", "audio/mp4"];
    if (!allowed.includes(file.mimetype)) return callback(new Error("Choose an image, PDF, Word document, text file or supported audio recording."));
    callback(null, true);
  }
});
const profileImageUpload = multer({
  storage: imageStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.mimetype)) return callback(new Error("Choose a JPG, PNG or WEBP image."));
    callback(null, true);
  }
});

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is missing. Copy .env.example to .env and configure PostgreSQL.");
  process.exit(1);
}
if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  console.error("SESSION_SECRET must be set to a private value of at least 32 characters.");
  process.exit(1);
}
if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
  console.error("ADMIN_EMAIL and ADMIN_PASSWORD must be configured in .env.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined
});


// Availability follows the employee's saved weekly working hours (Africa/Lagos), not hire count.
async function refreshEmployeeAvailability(employeeId, db = pool) {
  const result = await db.query("SELECT weekly_availability FROM users WHERE id=$1", [employeeId]);
  const schedule = result.rows[0]?.weekly_availability || {};
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const day = values.weekday;
  const minutes = Number(values.hour) * 60 + Number(values.minute);
  const today = schedule[day];
  const previousDayName = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", weekday: "long" }).format(new Date(now.getTime() - 86400000));
  const previous = schedule[previousDayName];
  const toMinutes = value => { const [h,m] = String(value || "").split(":").map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h*60+m : null; };
  const from = toMinutes(today?.from), to = toMinutes(today?.to);
  const previousTo = toMinutes(previous?.to);
  let available = Boolean(today && from !== null && to !== null && (from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to));
  // For an overnight shift, carry the previous day's availability into the morning.
  if (!available && previous && previousTo !== null && toMinutes(previous?.from) > previousTo && minutes < previousTo) available = true;
  const status = available ? "available" : "unavailable";
  await db.query("UPDATE users SET availability_status=$1, updated_at=NOW() WHERE id=$2", [status, employeeId]);
  return status;
}

async function initializeDatabase() {
  const schema = await fs.readFile(path.join(__dirname, "db", "schema.sql"), "utf8");
  await pool.query(schema);
  const initialAdminHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 12);
  await pool.query(
    "INSERT INTO admin_accounts (id,email,password_hash) VALUES (1,$1,$2) ON CONFLICT (id) DO NOTHING",
    [String(process.env.ADMIN_EMAIL).trim().toLowerCase(), initialAdminHash]
  );
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE");
  await pool.query("ALTER TABLE users ALTER COLUMN email_verified SET DEFAULT FALSE");
  await pool.query(`
  CREATE TABLE IF NOT EXISTS email_verification_tokens (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`);
  await pool.query("ALTER TABLE services ADD COLUMN IF NOT EXISTS employment_type VARCHAR(20) NOT NULL DEFAULT 'full-time'");
  await pool.query("ALTER TABLE services ADD COLUMN IF NOT EXISTS work_type TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE services ADD COLUMN IF NOT EXISTS experience VARCHAR(80)");
  await pool.query("ALTER TABLE services ADD COLUMN IF NOT EXISTS portfolio_urls JSONB NOT NULL DEFAULT '[]'::jsonb");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS state VARCHAR(80) NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS availability VARCHAR(180)");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS availability_date DATE");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS weekly_availability JSONB NOT NULL DEFAULT '{}'::jsonb");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS certificate_url TEXT");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS portfolio_urls JSONB NOT NULL DEFAULT '[]'::jsonb");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS company_name VARCHAR(180)");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS company_industry VARCHAR(140)");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS company_description TEXT");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS company_website VARCHAR(255)");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS company_logo TEXT");
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS qualification_text TEXT");
  await pool.query("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS payment_frequency VARCHAR(30) NOT NULL DEFAULT 'monthly'");
  await pool.query("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS employment_type VARCHAR(30) NOT NULL DEFAULT 'full-time'");
  await pool.query("ALTER TABLE jobs ADD COLUMN IF NOT EXISTS whatsapp_phone VARCHAR(40)");
  await pool.query("ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS rejection_reason VARCHAR(100)");
  await pool.query("ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS rejection_explanation TEXT");
  await pool.query("ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS transfer_at TIMESTAMPTZ");
  await pool.query("ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS receipt_mime_type TEXT");
  await pool.query("ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS possible_duplicate BOOLEAN NOT NULL DEFAULT FALSE");
  await pool.query("ALTER TABLE premium_payments ADD COLUMN IF NOT EXISTS duplicate_of UUID REFERENCES premium_payments(id) ON DELETE SET NULL");
  await pool.query(`CREATE TABLE IF NOT EXISTS paystack_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reference VARCHAR(120) NOT NULL UNIQUE, amount_kobo INTEGER NOT NULL, currency VARCHAR(3) NOT NULL DEFAULT 'NGN',
    status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed')),
    authorization_url TEXT, paystack_id BIGINT, paid_at TIMESTAMPTZ, raw_response JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_paystack_transactions_employee ON paystack_transactions(employee_id, created_at DESC)");
  await pool.query(`CREATE TABLE IF NOT EXISTS network_connections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (requester_id <> recipient_id), UNIQUE(requester_id, recipient_id)
  )`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_network_recipient_status ON network_connections(recipient_id,status,created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS idx_network_requester_status ON network_connections(requester_id,status,created_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS idx_premium_payment_reference_bank ON premium_payments (LOWER(TRIM(transaction_reference)), LOWER(TRIM(transfer_bank)))");
  await pool.query("ALTER TABLE premium_payments DROP CONSTRAINT IF EXISTS premium_payments_status_check");
  await pool.query("ALTER TABLE premium_payments ADD CONSTRAINT premium_payments_status_check CHECK (status IN ('pending','under_review','approved','rejected'))");
  await pool.query("ALTER TABLE complaints ADD COLUMN IF NOT EXISTS evidence_url TEXT");
  await pool.query("ALTER TABLE complaints ADD COLUMN IF NOT EXISTS related_context TEXT");
  await pool.query("ALTER TABLE complaints ADD COLUMN IF NOT EXISTS reported_user_id UUID REFERENCES users(id) ON DELETE SET NULL");
  await pool.query(`CREATE TABLE IF NOT EXISTS complaint_messages (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), complaint_id UUID NOT NULL REFERENCES complaints(id) ON DELETE CASCADE, sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL, sender_role VARCHAR(20) NOT NULL CHECK (sender_role IN ('user','admin')), sender_name VARCHAR(180) NOT NULL, message TEXT NOT NULL CHECK (char_length(message) BETWEEN 1 AND 5000), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_complaint_messages_ticket ON complaint_messages(complaint_id, created_at)");
  await pool.query("ALTER TABLE service_hires DROP CONSTRAINT IF EXISTS service_hires_service_id_employer_id_status_key");
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_service_hires_one_active_per_employer ON service_hires(service_id, employer_id) WHERE status = 'active'");
  await pool.query(`CREATE TABLE IF NOT EXISTS worker_hires (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, employer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','not_completed')), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), completed_at TIMESTAMPTZ)`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_worker_hires_employer_created ON worker_hires(employer_id, created_at DESC)");
  await pool.query(`CREATE TABLE IF NOT EXISTS ai_support_conversations (
    id UUID PRIMARY KEY, owner_key TEXT NOT NULL, user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ai_support_messages (
    id BIGSERIAL PRIMARY KEY, conversation_id UUID NOT NULL REFERENCES ai_support_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user','assistant')), content TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_support_messages_conversation ON ai_support_messages(conversation_id, created_at)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ai_support_memories (
    owner_key TEXT PRIMARY KEY, user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    memory_summary TEXT NOT NULL DEFAULT '', updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_ai_support_memories_user ON ai_support_memories(user_id)");
  await pool.query(`CREATE TABLE IF NOT EXISTS message_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    employer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(employee_id, employer_id)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS direct_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES message_conversations(id) ON DELETE CASCADE,
    sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 5000),
    read_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS attachment_url TEXT");
  await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS attachment_name TEXT");
  await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS attachment_type TEXT");
  await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ");
  await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ");
  await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ");
  await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS reactions JSONB NOT NULL DEFAULT '{}'::jsonb");
  await pool.query(`CREATE TABLE IF NOT EXISTS message_presence (user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(), typing_conversation UUID REFERENCES message_conversations(id) ON DELETE SET NULL, typing_at TIMESTAMPTZ)`);
  await pool.query("CREATE INDEX IF NOT EXISTS idx_direct_messages_conversation ON direct_messages(conversation_id, created_at)");
  await pool.query("CREATE INDEX IF NOT EXISTS idx_message_conversations_employee ON message_conversations(employee_id, updated_at DESC)");
  await pool.query("CREATE INDEX IF NOT EXISTS idx_message_conversations_employer ON message_conversations(employer_id, updated_at DESC)");
  await pool.query(`CREATE TABLE IF NOT EXISTS ai_support_tickets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), conversation_id UUID REFERENCES ai_support_conversations(id) ON DELETE SET NULL,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL, visitor_email TEXT, visitor_name TEXT, subject TEXT NOT NULL,
    details TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
    admin_note TEXT NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_worker_hires_one_active ON worker_hires(employee_id, employer_id) WHERE status='active'");
  if (process.env.BACKUP_ADMIN_EMAIL && process.env.BACKUP_ADMIN_PASSWORD) {
    const backupHash = await bcrypt.hash(process.env.BACKUP_ADMIN_PASSWORD, 12);
    await pool.query("INSERT INTO backup_admin_accounts(email,password_hash) VALUES($1,$2) ON CONFLICT(email) DO NOTHING", [String(process.env.BACKUP_ADMIN_EMAIL).trim().toLowerCase(), backupHash]);
  }
  const configuredBank = {
    bankName: process.env.BANK_NAME || "",
    accountName: process.env.BANK_ACCOUNT_NAME || "",
    accountNumber: process.env.BANK_ACCOUNT_NUMBER || ""
  };
  if (configuredBank.bankName && configuredBank.accountName && /^\d{10}$/.test(configuredBank.accountNumber)) {
    await pool.query(
      `UPDATE app_settings SET setting_value = $1::jsonb, updated_at = NOW()
       WHERE setting_key = 'premium_bank_details'
         AND COALESCE(setting_value->>'bankName', '') = ''`,
      [JSON.stringify(configuredBank)]
    );
  }
  console.log("PostgreSQL schema is ready.");
}

const PgSession = connectPgSimple(session);
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.APP_BASE_URL || "http://localhost:5173", credentials: true }));
// Paystack webhook must receive the untouched request bytes for signature validation.
app.post("/api/webhooks/paystack", express.raw({ type: "application/json" }), async (req, res) => {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  const signature = req.headers["x-paystack-signature"];
  if (!secret || !signature || !Buffer.isBuffer(req.body)) return res.sendStatus(401);
  const expected = crypto.createHmac("sha512", secret).update(req.body).digest("hex");
  const a = Buffer.from(String(signature)); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(401);
  let event; try { event = JSON.parse(req.body.toString("utf8")); } catch { return res.sendStatus(400); }
  if (event.event !== "charge.success") return res.sendStatus(200);
  const d = event.data || {};
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query("SELECT * FROM paystack_transactions WHERE reference=$1 FOR UPDATE", [d.reference]);
      const tx = result.rows[0];
      if (tx && tx.status !== "success" && Number(d.amount) === tx.amount_kobo && d.currency === tx.currency && d.status === "success") {
        await client.query("UPDATE paystack_transactions SET status='success',paystack_id=$1,paid_at=COALESCE($2,NOW()),raw_response=$3::jsonb,updated_at=NOW() WHERE id=$4", [d.id || null,d.paid_at || null,JSON.stringify(d),tx.id]);
        await client.query("UPDATE users SET premium=TRUE,updated_at=NOW() WHERE id=$1", [tx.employee_id]);
        await client.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,$2,$3,$4)", [tx.employee_id,"Premium activated","Your ₦7,000 Workseek Premium payment has been verified. Your Premium benefits are now active.","/dashboard"]);
      }
      await client.query("COMMIT");
    } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
    return res.sendStatus(200);
  } catch (e) { console.error("Paystack webhook processing failed:", e.message); return res.sendStatus(500); }
});
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false }));
app.use("/uploads", express.static(uploadDirectory, { maxAge: "1d", setHeaders: (res) => res.setHeader("X-Content-Type-Options", "nosniff") }));
const sessionMiddleware = session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  name: "workseek.sid",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production"
  }
});
app.use(sessionMiddleware);
// Account and dashboard responses must never be restored from a browser cache.
app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.set("Pragma", "no-cache");
  next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many sign-in attempts. Please wait 15 minutes before trying again." },
  handler: (_req, res) => res.status(429).json({
    message: "Too many sign-in attempts. Please wait a few minutes before trying again."
  })
});
const paymentAmount = 7000;
let realtime = null;
function emitToUser(userId, event, payload) { if (realtime && userId) realtime.to(`user:${userId}`).emit(event, payload); }


function normalizeNigerianPhone(input) {
  const digits = String(input || "").replace(/\D/g, "");
  let nationalNumber = digits;
  if (nationalNumber.startsWith("234")) nationalNumber = nationalNumber.slice(3);
  if (nationalNumber.startsWith("0")) nationalNumber = nationalNumber.slice(1);
  if (!/^[789]\d{9}$/.test(nationalNumber)) {
    throw new Error("Enter a valid Nigerian mobile number, for example 8012345678.");
  }
  return `+234${nationalNumber}`;
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    location: row.location,
    state: row.state || "",
    availability: row.availability || "",
    availabilityDate: row.availability_date ? new Date(row.availability_date).toISOString().slice(0,10) : "",
    availabilityStatus: row.availability_status || "available",
    completedHires: Number(row.completed_hires || 0),
    weeklyAvailability: row.weekly_availability || {},
    certificateUrl: row.certificate_url || null,
    profession: row.profession,
    experience: row.experience,
    description: row.description,
    qualificationText: row.qualification_text || "",
    price: Number(row.starting_price || 0),
    approved: row.approved,
    premium: row.premium,
    suspended: row.suspended,
    profilePicture: row.profile_picture || null,
    portfolioPicture: row.portfolio_picture || null,
    portfolioUrls: row.portfolio_urls || [],
    companyName: row.company_name || '',
    companyIndustry: row.company_industry || '',
    companyDescription: row.company_description || '',
    companyWebsite: row.company_website || '',
    companyLogo: row.company_logo || null,
    createdAt: row.created_at,
    termsVersion: row.terms_version || null
  };
}

function requireLogin(req, res, next) {
  if (!req.session.userId && !req.session.isAdmin && !req.session.isBackupAdmin) {
    return res.status(401).json({ message: "Please log in first." });
  }
  next();
}

function requireRole(...roles) {
  return async (req, res, next) => {
    if (!roles.includes(req.session.role)) return res.status(403).json({ message: "This account does not have permission to do that." });
    try {
      if (req.session.userId) {
        const account = await pool.query("SELECT suspended,suspended_until,approved FROM users WHERE id=$1", [req.session.userId]);
        const row = account.rows[0];
        if (row && !row.approved) return res.status(403).json({ message: "Your account is awaiting administrator approval. You will be able to use marketplace features once it is approved." });
        if (row?.suspended) {
          return res.status(403).json({ message: "Your account is suspended. Please contact Workseek support; access returns only after an administrator lifts the suspension." });
        }
      }
      next();
    } catch (error) { next(error); }
  };
}

function requireAdmin(req, res, next) {
  if (!req.session.isAdmin) return res.status(403).json({ message: "Main Administrator access only." });
  next();
}
function requireBackupAdmin(req, res, next) {
  if (!req.session.isBackupAdmin || !req.session.backupAdminId) return res.status(403).json({ message: "Backup Administrator access only." });
  pool.query("SELECT id FROM backup_admin_accounts WHERE id=$1", [req.session.backupAdminId]).then(result => {
    if (!result.rowCount) { req.session.destroy(() => {}); return res.status(401).json({ message: "This Backup Admin account is no longer authorized." }); }
    next();
  }).catch(next);
}

function getMailer() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 465),
    secure: process.env.SMTP_SECURE !== "false",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

async function sendEmail({ to, subject, text }) {
  const mailer = getMailer();
  if (!mailer || !to) {
    console.warn("Email notification skipped: SMTP or recipient is not configured.");
    return;
  }
  await mailer.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
}
function createEmailVerificationToken() {
  return crypto.randomBytes(32).toString("hex");
}

function hashEmailVerificationToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}
app.get("/api/health", async (_req, res) => {
  app.get("/api/verify-email", async (req, res) => {
  try {
    const token = String(req.query.token || "");

    if (!token) {
      return res.status(400).send("Verification link is invalid.");
    }

    const tokenHash = hashEmailVerificationToken(token);

    const result = await pool.query(
      `SELECT id, user_id
       FROM email_verification_tokens
       WHERE token_hash = $1
       AND expires_at > NOW()
       AND used_at IS NULL`,
      [tokenHash]
    );

    if (!result.rows.length) {
      return res.status(400).send("This verification link is invalid or has expired.");
    }

    const verification = result.rows[0];

    await pool.query(
      "UPDATE users SET email_verified = TRUE WHERE id = $1",
      [verification.user_id]
    );

    await pool.query(
      "UPDATE email_verification_tokens SET used_at = NOW() WHERE id = $1",
      [verification.id]
    );

    return res.send("Your Workseek email has been verified. You can now sign in.");
  } catch (error) {
    console.error("Email verification error:", error);
    return res.status(500).send("Could not verify your email. Please try again.");
  }
});
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch {
    res.status(503).json({ status: "error", database: "unavailable" });
  }
});

app.get("/api/me", async (req, res) => {
  if (req.session.isAdmin) return res.json({ user: { id: "admin", role: "admin", fullName: "Workseek Main Admin", email: req.session.adminEmail || process.env.ADMIN_EMAIL } });
  if (req.session.isBackupAdmin) return res.json({ user: { id: req.session.backupAdminId, role: "backup-admin", fullName: "Workseek Backup Admin", email: req.session.adminEmail } });
  if (!req.session.userId) return res.json({ user: null });
  if (req.session.role === "employee") await refreshEmployeeAvailability(req.session.userId);
  const result = await pool.query("SELECT * FROM users WHERE id = $1", [req.session.userId]);
  if (!result.rows[0]) {
    req.session.destroy(() => {});
    return res.json({ user: null });
  }
  res.json({ user: publicUser(result.rows[0]) });
});

app.post("/api/register", authLimiter, async (req, res) => {
  try {
    const { role, fullName, email, phone, state, location, weeklyAvailability, password, profession, experience, description, price, termsAccepted } = req.body;
    if (!['employee', 'employer'].includes(role)) return res.status(400).json({ message: "Choose Employee or Employer." });
    if (!fullName?.trim() || !email?.trim() || !phone?.trim() || !state?.trim() || !location?.trim() || !password) return res.status(400).json({ message: "Complete all required account details." });
    if (termsAccepted !== true) return res.status(400).json({ message: "Please accept the Terms and Conditions and Privacy Policy before creating your account." });
    let normalizedPhone;
    try { normalizedPhone = normalizeNigerianPhone(phone); }
    catch (error) { return res.status(400).json({ message: error.message }); }
    if (String(password).length < 8) return res.status(400).json({ message: "Your password must contain at least 8 characters." });
    if (role === "employee" && (!weeklyAvailability || typeof weeklyAvailability !== "object" || Array.isArray(weeklyAvailability) || Object.keys(weeklyAvailability).length === 0)) return res.status(400).json({ message: "Select at least one day and set your available hours." });
    const validDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    const validTime = (value) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    if (role === "employee" && Object.entries(weeklyAvailability).some(([day, hours]) => !validDays.includes(day) || !hours || !validTime(hours.from) || !validTime(hours.to) || hours.from === hours.to)) return res.status(400).json({ message: "Check the start and end times for each available day." });
    if (role === "employee" && (!profession?.trim() || !description?.trim() || !Number.isFinite(Number(price)) || Number(price) < 0)) return res.status(400).json({ message: "Add your profession, service description and starting price." });

    const passwordHash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      `INSERT INTO users (role, full_name, email, phone, state, location, weekly_availability, password_hash, profession, experience, description, starting_price, approved)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [role, fullName.trim(), email.trim().toLowerCase(), normalizedPhone, state.trim(), location.trim(), JSON.stringify(role === "employee" ? weeklyAvailability : {}), passwordHash,
        role === "employee" ? profession.trim() : null, role === "employee" ? (experience || "").trim() : null,
        role === "employee" ? description.trim() : null, role === "employee" ? Number(price) : 0, false]
    );
    const user = result.rows[0];
    await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [user.id, "New account registered", `${user.role}: ${user.full_name}`]);
    await createAdminNotification("New account registration", `${user.full_name} registered as an ${user.role}.`, "/admin/accounts");
    req.session.regenerate((sessionError) => {
      if (sessionError) {
        console.error("Registration session error:", sessionError);
        return res.status(500).json({ message: "Your account was created, but we could not start your session. Please sign in." });
      }
      req.session.userId = user.id;
      req.session.role = user.role;
      req.session.save((saveError) => {
        if (saveError) return res.status(500).json({ message: "Your account was created, but we could not save your session. Please sign in." });
        res.status(201).json({ message: "Account created.", user: publicUser(user) });
      });
    });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ message: "An account with this email already exists." });
    console.error("Registration error:", error);
    res.status(500).json({ message: "Could not create your account." });
  }
});

app.post("/api/login", authLimiter, async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const adminResult = await pool.query("SELECT email,password_hash FROM admin_accounts WHERE email=$1", [email]);
    const adminAccount = adminResult.rows[0];
    if (adminAccount && await bcrypt.compare(password, adminAccount.password_hash)) {
      req.session.regenerate((error) => {
        if (error) return res.status(500).json({ message: "Could not start administrator session." });
        req.session.isAdmin = true;
        req.session.role = "admin";
        req.session.adminEmail = adminAccount.email;
        res.json({ message: "Administrator signed in.", user: { id: "admin", role: "admin", fullName: "Workseek Admin", email: adminAccount.email } });
      });
      return;
    }
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ message: "Email or password is incorrect." });
      if (user.suspended) return res.status(403).json({ message: "Account unavailable: your Workseek account is currently suspended. An administrator must review your account and lift the suspension before you can sign in. Use Account Assistance to request a review." });
    if (!user.approved) return res.status(403).json({ message: "Your account is still pending administrator approval. You will be able to sign in once it is approved." });
    req.session.regenerate((error) => {
      if (error) return res.status(500).json({ message: "Could not start your session." });
      req.session.userId = user.id;
      req.session.role = user.role;
      res.json({ message: "Signed in successfully.", user: publicUser(user) });
    });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ message: "Could not sign in." });
  }
});

app.post("/api/profile-picture", requireLogin, requireRole("employee", "employer"), (req, res, next) => {
  profileImageUpload.single("profilePicture")(req, res, async (error) => {
    if (error) return res.status(400).json({ message: error.message || "Could not upload that image." });
    if (!req.file) return res.status(400).json({ message: "Choose an image first." });
    try {
      const imageUrl = `/uploads/${req.file.filename}`;
      const result = await pool.query("UPDATE users SET profile_picture = $1, updated_at = NOW() WHERE id = $2 RETURNING *", [imageUrl, req.session.userId]);
      res.json({ message: "Profile picture updated.", user: publicUser(result.rows[0]) });
    } catch (dbError) {
      await fs.unlink(req.file.path).catch(() => {});
      next(dbError);
    }
  });
});

app.delete("/api/profile-picture", requireLogin, requireRole("employee", "employer"), async (req, res, next) => {
  try {
    const current = await pool.query("SELECT profile_picture FROM users WHERE id = $1", [req.session.userId]);
    const oldUrl = current.rows[0]?.profile_picture;
    await pool.query("UPDATE users SET profile_picture = NULL, updated_at = NOW() WHERE id = $1", [req.session.userId]);
    if (oldUrl && oldUrl.startsWith("/uploads/")) {
      const filename = path.basename(oldUrl);
      await fs.unlink(path.join(uploadDirectory, filename)).catch(() => {});
    }
    const updated = await pool.query("SELECT * FROM users WHERE id = $1", [req.session.userId]);
    res.json({ message: "Profile picture removed.", user: publicUser(updated.rows[0]) });
  } catch (error) { next(error); }
});

app.post("/api/portfolio-picture", requireLogin, requireRole("employee"), (req, res, next) => {
  profileImageUpload.single("portfolioPicture")(req, res, async (error) => {
    if (error) return res.status(400).json({ message: error.message || "Could not upload that picture." });
    if (!req.file) return res.status(400).json({ message: "Choose a portfolio picture first." });
    try {
      const portfolioUrl = `/uploads/${req.file.filename}`;
      const result = await pool.query("UPDATE users SET portfolio_picture=$1,updated_at=NOW() WHERE id=$2 RETURNING *", [portfolioUrl, req.session.userId]);
      res.json({ message: "Portfolio picture updated.", user: publicUser(result.rows[0]) });
    } catch (dbError) { await fs.unlink(req.file.path).catch(() => {}); next(dbError); }
  });
});

app.delete("/api/portfolio-uploads", requireLogin, requireRole("employee"), async (req,res) => {
  const url=String(req.body.url||"");
  const found=await pool.query("SELECT portfolio_urls FROM users WHERE id=$1",[req.session.userId]);
  const current=Array.isArray(found.rows[0]?.portfolio_urls)?found.rows[0].portfolio_urls:[];
  if(!current.includes(url))return res.status(404).json({message:"Portfolio image not found."});
  const next=current.filter(item=>item!==url);
  await pool.query("UPDATE users SET portfolio_urls=$1::jsonb,updated_at=NOW() WHERE id=$2",[JSON.stringify(next),req.session.userId]);
  res.json({message:"Portfolio image removed.",portfolioUrls:next});
});

app.post("/api/company-logo", requireLogin, requireRole("employer"), (req, res, next) => {
  profileImageUpload.single("companyLogo")(req, res, async (error) => {
    if (error) return res.status(400).json({ message: error.message || "Could not upload the company logo." });
    if (!req.file) return res.status(400).json({ message: "Choose a JPG, PNG or WEBP logo." });
    try {
      const result = await pool.query("UPDATE users SET company_logo=$1,updated_at=NOW() WHERE id=$2 RETURNING *", [`/uploads/${req.file.filename}`, req.session.userId]);
      res.json({ message: "Company logo updated.", user: publicUser(result.rows[0]) });
    } catch (dbError) { await fs.unlink(req.file.path).catch(() => {}); next(dbError); }
  });
});

app.post("/api/portfolio-uploads", requireLogin, requireRole("employee"), (req, res, next) => {
  profileImageUpload.array("portfolioImages", 4)(req, res, async (error) => {
    if (error) return res.status(400).json({ message: error.message || "Could not upload portfolio images." });
    if (!req.files?.length) return res.status(400).json({ message: "Choose at least one portfolio image." });
    try {
      const existing = await pool.query("SELECT portfolio_urls FROM users WHERE id=$1", [req.session.userId]);
      const current = Array.isArray(existing.rows[0]?.portfolio_urls) ? existing.rows[0].portfolio_urls : [];
      if (current.length + req.files.length > 4) {
        await Promise.all(req.files.map((file) => fs.unlink(file.path).catch(() => {})));
        return res.status(400).json({ message: "You can upload up to four optional portfolio images in total." });
      }
      const added = req.files.map((file) => `/uploads/${file.filename}`);
      const result = await pool.query("UPDATE users SET portfolio_urls=$1::jsonb,updated_at=NOW() WHERE id=$2 RETURNING *", [JSON.stringify([...current, ...added]), req.session.userId]);
      res.json({ message: "Portfolio images uploaded.", user: publicUser(result.rows[0]) });
    } catch (dbError) {
      await Promise.all((req.files || []).map((file) => fs.unlink(file.path).catch(() => {})));
      next(dbError);
    }
  });
});

app.post("/api/certificate", requireLogin, requireRole("employee"), (req, res, next) => {
  certificateUpload.single("certificate")(req, res, async (error) => {
    if (error) return res.status(400).json({ message: error.message || "Could not upload certificate." });
    if (!req.file) return res.status(400).json({ message: "Choose a certificate file first." });
    try {
      const certificateUrl = `/uploads/${req.file.filename}`;
      const result = await pool.query("UPDATE users SET certificate_url = $1, updated_at = NOW() WHERE id = $2 RETURNING *", [certificateUrl, req.session.userId]);
      res.json({ message: "Certificate uploaded.", user: publicUser(result.rows[0]) });
    } catch (dbError) {
      await fs.unlink(req.file.path).catch(() => {});
      next(dbError);
    }
  });
});

app.post("/api/admin/account-assistance", authLimiter, async (req, res) => {
  const fullName = String(req.body.fullName || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const phone = String(req.body.phone || "").trim();
  const role = String(req.body.role || "").trim().toLowerCase();
  const allowedIssueTypes = ["Forgotten password", "Cannot sign in", "Account unavailable", "Account suspended", "Account recovery", "Cannot access registered email", "Account details correction", "Other account issue"];
  const issueType = String(req.body.issueType || "Forgotten password").trim();
  if (!allowedIssueTypes.includes(issueType)) return res.status(400).json({ message: "Choose a valid account assistance category." });
  const description = String(req.body.description || "").trim();
  if (!fullName || !email || !["employee", "employer"].includes(role) || !description) {
    return res.status(400).json({ message: "Enter your name, registered email, account type and a short description." });
  }
  if (fullName.length > 140 || email.length > 255 || phone.length > 40 || description.length > 3000) {
    return res.status(400).json({ message: "Some information is too long. Please review your entries." });
  }
  const account = await pool.query("SELECT id FROM users WHERE email=$1 AND role=$2", [email, role]);
  const accountId = account.rows[0]?.id || null;
  const created = await pool.query(
  `INSERT INTO account_assistance_requests
   (user_id, full_name, email, phone, account_role, issue_type, description, status)
   VALUES (
     $1::uuid,
     $2::varchar,
     $3::varchar,
     $4::varchar,
     $5::varchar,
     $6::varchar,
     $7::text,
     'pending'
   )
   RETURNING id`,
  [accountId, fullName, email, phone || null, role, issueType, description]
);
  await pool.query("INSERT INTO account_assistance_events(request_id,event_type,details,actor) VALUES($1,'submitted','User submitted an account assistance request.','User')", [created.rows[0].id]);
  await createAdminNotification("New account assistance request", `${fullName} submitted an account assistance request.`, "/admin/account-assistance");
  res.status(201).json({ message: "Your request has been submitted. The Workseek admin team will review it." });
});
app.get(
  "/api/admin/account-assistance/unread-count",
  requireLogin,
  requireAdmin,
  async (_req, res) => {
  try {

    const result = await pool.query(`
      SELECT COUNT(*)::int AS count
      FROM account_assistance_requests
      WHERE status = 'pending'
    `);

    res.json({
      count: result.rows[0].count
    });

  } catch (error) {
    console.error("Account assistance count error:", error);
    res.status(500).json({
      message: "Unable to load notification count."
    });
  }
});
app.get(
  "/api/admin/account-assistance",
  requireLogin,
  requireAdmin,
  async (req, res) => {
    try {
      const result = await pool.query(`
        SELECT *
        FROM account_assistance_requests
        ORDER BY created_at DESC
      `);

      res.json({ requests: result.rows });
    } catch (error) {
      console.error("Load account assistance error:", error);
      res.status(500).json({
        message: "Unable to load account assistance requests."
      });
    }
  }
);
      res.json({ count: result.rows[0].count });
    } catch (error) {
      console.error("Account assistance count error:", error);
      res.status(500).json({
        message: "Unable to load notification count."
      });
    }
  }
);

app.post("/api/admin/account-assistance/:id/generate-reset-link", requireLogin, requireAdmin, async (req, res) => {
  const requestResult = await pool.query(
    `SELECT r.*, u.id AS matched_user_id, u.email AS account_email, u.full_name AS account_name
     FROM account_assistance_requests r
     LEFT JOIN users u ON u.id = r.user_id
     WHERE r.id=$1`, [req.params.id]
  );
  const request = requestResult.rows[0];
  if (!request || !request.matched_user_id) return res.status(404).json({ message: "No matching Workseek account was found. Verify the user's registered email and account type before generating a link." });
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  await pool.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL", [request.matched_user_id]);
  await pool.query("INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,NOW()+INTERVAL '30 minutes')", [request.matched_user_id, tokenHash]);
 const baseUrl = String(process.env.APP_BASE_URL || "https://workseek-project.onrender.com").replace(/\/$/, "");
  const resetUrl = `${baseUrl}/reset-password/${token}`;
  let emailSent = false;
  try {
    const mailer = getMailer();
    if (mailer) {
      await sendEmail({
        to: request.account_email,
        subject: "Your Workseek password reset link",
        text: `Hello ${request.account_name},\n\nWe received a request for assistance with accessing your Workseek account. To reset your password, use the secure link below:\n\n${resetUrl}\n\nFor your security, this link is valid for 30 minutes and can only be used once. Do not share it with anyone. If you did not request a password reset, you can ignore this email; your current password will remain unchanged.\n\nThank you for using Workseek.\n\nWorkseek Support Team\nHelping you connect with opportunities.`
      });
      emailSent = true;
    }
  } catch (error) { console.error("Account assistance reset email failed:", error.message); }
  await pool.query(
    `UPDATE account_assistance_requests SET status=$1, reset_link_generated_at=NOW(), reset_link_sent_at=$2, updated_at=NOW() WHERE id=$3`,
    [emailSent ? "link_sent" : "link_generated", emailSent ? new Date() : null, request.id]
  );
  await pool.query("INSERT INTO account_assistance_events(request_id,event_type,details,actor) VALUES($1,$2,$3,$4)", [request.id, emailSent ? "reset_link_sent" : "reset_link_generated", emailSent ? "A unique reset link was generated and emailed to the registered address." : "A unique reset link was generated; email delivery is not configured.", req.session.adminEmail || "Main Admin"]);
  await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)", [req.session.adminEmail || "Main Admin", "Password reset link generated", `Account assistance request ${request.id}; email sent: ${emailSent}`]);
  res.json({ message: emailSent ? "A unique reset link was generated and sent to the user's registered email." : "A unique reset link was generated, but email delivery is not configured. Configure SMTP before sending it to users.", resetUrl, emailSent });
});

app.patch("/api/admin/account-assistance/:id", requireLogin, requireAdmin, async (req, res) => {
  const status = String(req.body.status || "");
  const adminNote = String(req.body.adminNote || "").trim();
  if (!["pending", "under_review", "resolved", "rejected"].includes(status)) return res.status(400).json({ message: "Choose a valid request status." });
  const result = await pool.query(
    `UPDATE account_assistance_requests SET status=$1, admin_note=$2,
       resolved_at=CASE WHEN $1='resolved' THEN NOW() ELSE resolved_at END, updated_at=NOW()
     WHERE id=$3 RETURNING id`, [status, adminNote, req.params.id]
  );
  if (!result.rowCount) return res.status(404).json({ message: "Account assistance request not found." });
  await pool.query("INSERT INTO account_assistance_events(request_id,event_type,details,actor) VALUES($1,$2,$3,$4)", [req.params.id, `status_${status}`, adminNote || `Administrator changed the request status to ${status.replaceAll("_", " ")}.`, req.session.adminEmail || "Main Admin"]);
  const assistanceOwner = await pool.query("SELECT user_id FROM account_assistance_requests WHERE id=$1", [req.params.id]);
  if (status === "resolved" && assistanceOwner.rows[0]?.user_id) {
    await createNotification(assistanceOwner.rows[0].user_id, "Account assistance resolved", "Workseek Support has marked your account assistance request as resolved. If you still need help, submit a new request.", "/account-assistance");
  }
  res.json({ message: status === "resolved" ? "Request closed as resolved. The user can submit a new request if another issue occurs." : "Account assistance request updated." });
});

app.post("/api/reset-password/:token", authLimiter, async (req, res) => {
  const password = String(req.body.password || "");
  if (password.length < 8) return res.status(400).json({ message: "Your new password must contain at least 8 characters." });
  const tokenHash = crypto.createHash("sha256").update(String(req.params.token || "")).digest("hex");
  const found = await pool.query("SELECT * FROM password_reset_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW()", [tokenHash]);
  if (!found.rows[0]) return res.status(400).json({ message: "This password reset link is invalid or has expired. Request a new one." });
  const passwordHash = await bcrypt.hash(password, 12);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("UPDATE users SET password_hash=$1,updated_at=NOW() WHERE id=$2", [passwordHash, found.rows[0].user_id]);
    await client.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL", [found.rows[0].user_id]);
    const resolvedRequests = await client.query("UPDATE account_assistance_requests SET status='resolved', resolved_at=NOW(), updated_at=NOW() WHERE user_id=$1 AND status IN ('link_sent','link_generated','under_review') RETURNING id", [found.rows[0].user_id]);
    for (const request of resolvedRequests.rows) await client.query("INSERT INTO account_assistance_events(request_id,event_type,details,actor) VALUES($1,'password_changed','User successfully changed their password.','System')", [request.id]);
    await client.query("DELETE FROM user_sessions WHERE sess::text LIKE $1", [`%${found.rows[0].user_id}%`]).catch(() => {});
    await client.query("COMMIT");
    res.json({ message: "Your password has been reset. You can now sign in with your new password." });
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
});

app.post("/api/backup-admin/login", authLimiter, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const found = await pool.query("SELECT id,email,password_hash FROM backup_admin_accounts WHERE email=$1", [email]);
  const account = found.rows[0];
  if (!account || !(await bcrypt.compare(password, account.password_hash))) return res.status(401).json({ message: "Email or password is incorrect." });
  req.session.regenerate((error) => {
    if (error) return res.status(500).json({ message: "Could not start Backup Admin session." });
    req.session.isBackupAdmin = true; req.session.backupAdminId = account.id; req.session.adminEmail = account.email; req.session.role = "backup-admin";
    res.json({ message: "Backup Admin signed in.", user: { id: account.id, role: "backup-admin", fullName: "Workseek Backup Admin", email: account.email } });
  });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy((error) => {
    // Expire the browser cookie as well as removing the server-side session.
    res.clearCookie("workseek.sid", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/"
    });
    if (error) {
      console.error("Logout session error:", error);
      return res.status(500).json({ message: "We could not complete logout. Please try again." });
    }
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
    return res.json({ message: "You have been signed out." });
  });
});

app.get("/api/employer/workers/:id/whatsapp", requireLogin, requireRole("employer"), async (req, res, next) => {
  try {
    const result = await pool.query(
      "SELECT full_name, phone FROM users WHERE id=$1 AND role='employee' AND approved=TRUE AND suspended=FALSE",
      [req.params.id]
    );
    const worker = result.rows[0];
    if (!worker || !worker.phone) return res.status(404).send("This worker has not provided a contact number.");
    let digits = String(worker.phone).replace(/\\D/g, "");
    if (digits.startsWith("0")) digits = `234${digits.slice(1)}`;
    const message = String(req.query.message || `Hello ${worker.full_name}, I found your profile on Workseek and would like to discuss hiring you.`).slice(0, 1000);
    return res.redirect(302, `https://wa.me/${digits}?text=${encodeURIComponent(message)}`);
  } catch (error) { next(error); }
});

// Shared employee/employer professional network. Connections require recipient acceptance.
app.get("/api/network/discover", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const result = await pool.query(`SELECT u.id,u.role,u.full_name,u.profession,u.location,u.state,u.profile_picture,u.description,u.company_name,u.company_industry,u.company_description FROM users u WHERE u.id<>$1 AND u.approved=TRUE AND u.suspended=FALSE AND NOT EXISTS (SELECT 1 FROM network_connections n WHERE n.status IN ('pending','accepted') AND ((n.requester_id=$1 AND n.recipient_id=u.id) OR (n.requester_id=u.id AND n.recipient_id=$1))) ORDER BY u.created_at DESC LIMIT 100`, [req.session.userId]);
  res.json({people:result.rows});
});
app.get("/api/network/connections", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const result = await pool.query(`SELECT u.id,u.role,u.full_name,u.profession,u.location,u.state,u.profile_picture,u.company_name,u.company_industry FROM network_connections n JOIN users u ON u.id=CASE WHEN n.requester_id=$1 THEN n.recipient_id ELSE n.requester_id END WHERE n.status='accepted' AND (n.requester_id=$1 OR n.recipient_id=$1) ORDER BY n.updated_at DESC`, [req.session.userId]); res.json({connections:result.rows});
});
app.get("/api/network/requests", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const result = await pool.query(`SELECT u.id,u.role,u.full_name,u.profession,u.location,u.state,u.profile_picture,u.company_name,u.company_industry FROM network_connections n JOIN users u ON u.id=n.requester_id WHERE n.recipient_id=$1 AND n.status='pending' ORDER BY n.created_at DESC`, [req.session.userId]); res.json({requests:result.rows});
});
app.get("/api/network/sent", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const result = await pool.query(`SELECT u.id,u.role,u.full_name,u.profession,u.location,u.state,u.profile_picture,u.company_name,u.company_industry FROM network_connections n JOIN users u ON u.id=n.recipient_id WHERE n.requester_id=$1 AND n.status='pending' ORDER BY n.created_at DESC`, [req.session.userId]); res.json({requests:result.rows});
});
app.post("/api/network/requests/:userId", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  if(req.params.userId===req.session.userId) return res.status(400).json({message:"You cannot connect with your own account."});
  const target=await pool.query("SELECT id FROM users WHERE id=$1 AND approved=TRUE AND suspended=FALSE",[req.params.userId]); if(!target.rowCount) return res.status(404).json({message:"This profile is unavailable."});
  const reverse=await pool.query("SELECT id,status FROM network_connections WHERE requester_id=$1 AND recipient_id=$2",[req.params.userId,req.session.userId]);
  if(reverse.rows[0]?.status==='pending') { await pool.query("UPDATE network_connections SET status='accepted',updated_at=NOW() WHERE id=$1",[reverse.rows[0].id]); const accepter=await pool.query("SELECT full_name FROM users WHERE id=$1",[req.session.userId]); await pool.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,$2,$3,$4)",[req.params.userId,"Connection request accepted",`${accepter.rows[0]?.full_name || "A Workseek member"} accepted your connection request.`,`/dashboard`]); return res.json({message:"Connection accepted. You are now connected."}); }
  const existing=await pool.query("SELECT id,status FROM network_connections WHERE requester_id=$1 AND recipient_id=$2",[req.session.userId,req.params.userId]);
  if(existing.rows[0]?.status==='accepted') return res.status(409).json({message:"You are already connected."});
  if(existing.rows[0]?.status==='pending') return res.status(409).json({message:"A connection request is already pending."});
  if(existing.rows[0]?.status==='declined') await pool.query("UPDATE network_connections SET status='pending',updated_at=NOW() WHERE id=$1",[existing.rows[0].id]);
  else await pool.query("INSERT INTO network_connections(requester_id,recipient_id) VALUES($1,$2)",[req.session.userId,req.params.userId]);
  const sender=await pool.query("SELECT full_name FROM users WHERE id=$1",[req.session.userId]);
  await pool.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,$2,$3,$4)",[req.params.userId,"New connection request",`${sender.rows[0]?.full_name || "A Workseek member"} wants to connect with you.`,"/dashboard"]);
  res.status(201).json({message:"Connection request sent."});
});
app.post("/api/network/requests/:userId/accept", requireLogin, requireRole("employee", "employer"), async (req,res) => { const r=await pool.query("UPDATE network_connections SET status='accepted',updated_at=NOW() WHERE requester_id=$1 AND recipient_id=$2 AND status='pending'",[req.params.userId,req.session.userId]); if(!r.rowCount)return res.status(404).json({message:"That request is no longer pending."}); const accepter=await pool.query("SELECT full_name FROM users WHERE id=$1",[req.session.userId]); await pool.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,$2,$3,$4)",[req.params.userId,"Connection request accepted",`${accepter.rows[0]?.full_name || "A Workseek member"} accepted your connection request.`,"/dashboard"]); res.json({message:"Connection accepted."}); });
app.post("/api/network/requests/:userId/decline", requireLogin, requireRole("employee", "employer"), async (req,res) => { const r=await pool.query("UPDATE network_connections SET status='declined',updated_at=NOW() WHERE requester_id=$1 AND recipient_id=$2 AND status='pending'",[req.params.userId,req.session.userId]); if(!r.rowCount)return res.status(404).json({message:"That request is no longer pending."}); res.json({message:"Connection request declined."}); });
app.delete("/api/network/requests/:userId", requireLogin, requireRole("employee", "employer"), async (req,res) => { const r=await pool.query("DELETE FROM network_connections WHERE requester_id=$1 AND recipient_id=$2 AND status='pending'",[req.session.userId,req.params.userId]); if(!r.rowCount)return res.status(404).json({message:"No pending request found."}); res.json({message:"Connection request cancelled."}); });
app.delete("/api/network/connections/:userId", requireLogin, requireRole("employee", "employer"), async (req,res) => { const r=await pool.query("DELETE FROM network_connections WHERE status='accepted' AND ((requester_id=$1 AND recipient_id=$2) OR (requester_id=$2 AND recipient_id=$1))",[req.session.userId,req.params.userId]); if(!r.rowCount)return res.status(404).json({message:"Connection not found."}); res.json({message:"Connection removed."}); });

app.get("/api/employees", requireLogin, requireRole("employer"), async (req, res) => {
  const occupation = `%${String(req.query.occupation || req.query.profession || "").trim()}%`;
  const location = `%${String(req.query.location || "").trim()}%`;
  const budget = req.query.budget ? Number(req.query.budget) : null;
  if (budget !== null && (!Number.isFinite(budget) || budget < 0)) return res.status(400).json({ message: "Enter a valid budget." });
  const result = await pool.query(
    `SELECT u.id, u.full_name, u.state, u.location, u.weekly_availability, u.certificate_url, u.profession, u.experience, u.description, u.qualification_text, u.starting_price, u.premium, u.profile_picture, u.portfolio_picture, u.portfolio_urls, u.availability_status, u.availability_date, u.completed_hires,
       (SELECT AVG(r.rating)::numeric(3,2) FROM reviews r WHERE r.employee_id=u.id) AS average_rating,
       (SELECT COALESCE(json_agg(json_build_object('id',s.id,'service_name',s.service_name,'profession',s.profession,'description',s.description,'starting_price',s.starting_price)), '[]'::json) FROM services s WHERE s.employee_id=u.id) AS services
     FROM users u WHERE u.role = 'employee' AND u.approved = TRUE AND u.suspended = FALSE
       AND COALESCE(profession, '') ILIKE $1 AND ($4::text = '' OR state ILIKE $4) AND ($2::text = '%%' OR location ILIKE $2 OR state ILIKE $2)
     ORDER BY
       CASE WHEN $3::numeric IS NULL THEN CASE WHEN premium THEN 0 ELSE 1 END
         WHEN starting_price = $3 AND premium THEN 0
         WHEN starting_price = $3 AND NOT premium THEN 1
         WHEN starting_price <> $3 AND premium THEN 2 ELSE 3 END,
       CASE WHEN $3::numeric IS NULL THEN 0 ELSE ABS(starting_price - $3) END ASC,
       premium DESC, full_name ASC LIMIT 100`, [occupation, location, budget, String(req.query.state || '').trim() ? `%${String(req.query.state).trim()}%` : '']
  );
  await Promise.all(result.rows.map(row => refreshEmployeeAvailability(row.id)));
  const resynced = await pool.query("SELECT id,availability_status FROM users WHERE id = ANY($1::uuid[])", [result.rows.map(row => row.id)]);
  const currentAvailability = new Map(resynced.rows.map(row => [row.id, row.availability_status]));
  res.json({ employees: result.rows.map((row) => ({
    id: row.id, full_name: row.full_name, state: row.state, location: row.location,
    weekly_availability: row.weekly_availability || {}, certificate_url: row.certificate_url,
    profession: row.profession, experience: row.experience, description: row.description, qualification_text: row.qualification_text || "",
    profile_picture: row.profile_picture, portfolio_picture: row.portfolio_picture, portfolio_urls: row.portfolio_urls || [], services: row.services || [], starting_price: Number(row.starting_price), premium: row.premium,
    availability_status: currentAvailability.get(row.id) || row.availability_status, availability_date: row.availability_date, completed_hires: Number(row.completed_hires || 0),
    average_rating: row.average_rating ? Number(row.average_rating) : null
  })) });
});

app.post("/api/premium/paystack/initialize", requireLogin, requireRole("employee"), async (req, res) => {
  if (!process.env.PAYSTACK_SECRET_KEY) return res.status(503).json({ message: "Online payments are not configured yet. Please try again later." });
  const userResult = await pool.query("SELECT id,email,premium FROM users WHERE id=$1", [req.session.userId]);
  const user = userResult.rows[0];
  if (!user) return res.status(404).json({ message: "Account not found." });
  if (user.premium) return res.status(409).json({ message: "Premium is already active on this account." });
  const reference = `WS_PREM_${user.id.replaceAll('-', '').slice(0,12)}_${crypto.randomBytes(12).toString('hex')}`;
  const amountKobo = paymentAmount * 100;
  const baseUrl = process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
  const init = await fetch("https://api.paystack.co/transaction/initialize", { method:"POST", headers:{ Authorization:`Bearer ${process.env.PAYSTACK_SECRET_KEY}`, "Content-Type":"application/json" }, body:JSON.stringify({ email:user.email, amount:amountKobo, currency:"NGN", reference, callback_url:`${baseUrl}/payment-callback` , metadata:{ purpose:"workseek_premium", employee_id:user.id } }) });
  const payload = await init.json();
  if (!init.ok || !payload.status || !payload.data?.authorization_url) return res.status(502).json({ message: payload.message || "Paystack could not start checkout. Please try again." });
  await pool.query("INSERT INTO paystack_transactions(employee_id,reference,amount_kobo,currency,authorization_url) VALUES($1,$2,$3,'NGN',$4)", [user.id,reference,amountKobo,payload.data.authorization_url]);
  res.json({ authorizationUrl:payload.data.authorization_url, reference });
});
app.get("/api/premium/paystack/verify/:reference", requireLogin, requireRole("employee"), async (req,res) => {
  const ref = String(req.params.reference || "");
  const txResult = await pool.query("SELECT * FROM paystack_transactions WHERE reference=$1 AND employee_id=$2", [ref,req.session.userId]);
  const tx = txResult.rows[0];
  if (!tx) return res.status(404).json({ verified:false, message:"Payment reference was not found." });
  if (tx.status === "success") return res.json({ verified:true, status:"success" });
  if (!process.env.PAYSTACK_SECRET_KEY) return res.status(503).json({ verified:false, message:"Payment verification is temporarily unavailable." });
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(ref)}`, { headers:{ Authorization:`Bearer ${process.env.PAYSTACK_SECRET_KEY}` } });
  const result = await response.json(); const d = result.data || {};
  if (result.status && d.status === "success" && Number(d.amount) === tx.amount_kobo && d.currency === tx.currency && d.reference === tx.reference) {
    await pool.query(`WITH changed AS (
      UPDATE paystack_transactions SET status='success',paystack_id=$1,paid_at=COALESCE($2,NOW()),raw_response=$3::jsonb,updated_at=NOW()
      WHERE reference=$4 AND employee_id=$5 AND status<>'success' RETURNING employee_id
    ), activated AS (
      UPDATE users SET premium=TRUE,updated_at=NOW() WHERE id IN (SELECT employee_id FROM changed) RETURNING id
    ) INSERT INTO notifications(user_id,title,message,link)
      SELECT id,'Premium activated','Your ₦7,000 Workseek Premium payment has been verified. Your Premium benefits are now active.','/dashboard' FROM activated`, [d.id || null,d.paid_at || null,JSON.stringify(d),ref,req.session.userId]);
    return res.json({ verified:true,status:"success" });
  }
  if (d.status === "failed" || d.status === "abandoned") await pool.query("UPDATE paystack_transactions SET status='failed',raw_response=$1::jsonb,updated_at=NOW() WHERE reference=$2 AND status='pending'", [JSON.stringify(d),ref]);
  res.status(400).json({ verified:false,status:d.status || "pending",message:"We could not confirm this payment yet. You can safely refresh and check again." });
});
app.get("/api/premium/paystack/history", requireLogin, requireRole("employee"), async (req,res) => {
  const result = await pool.query("SELECT reference,amount_kobo,currency,status,paid_at,created_at FROM paystack_transactions WHERE employee_id=$1 ORDER BY created_at DESC", [req.session.userId]);
  res.json({ payments:result.rows.map(x=>({reference:x.reference,amount:x.amount_kobo/100,currency:x.currency,status:x.status,paidAt:x.paid_at,createdAt:x.created_at})) });
});

app.get("/api/premium/bank-details", requireLogin, requireRole("employee"), async (_req, res) => {
  const result = await pool.query("SELECT setting_value FROM app_settings WHERE setting_key = 'premium_bank_details'");
  const bank = result.rows[0]?.setting_value || {};
  res.json({
    bankName: bank.bankName || process.env.BANK_NAME || "",
    accountName: bank.accountName || process.env.BANK_ACCOUNT_NAME || "",
    accountNumber: bank.accountNumber || process.env.BANK_ACCOUNT_NUMBER || ""
  });
});

app.post("/api/premium/submit", requireLogin, requireRole("employee"), (req, res, next) => {
  receiptUpload.single("receipt")(req, res, (error) => { if (error) return res.status(400).json({ message: error.message }); next(); });
}, async (req, res) => {
  const amount = Number(req.body.amount);
  if (amount !== paymentAmount) return res.status(400).json({ message: "The Premium amount is fixed at ₦7,000." });
  const { transferBank, transferAccountName, transactionReference, transferAt } = req.body;
  if (!transferBank?.trim() || !transferAccountName?.trim() || !transactionReference?.trim() || !transferAt || !req.file) return res.status(400).json({ message: "Enter the transfer bank, account name, transaction reference and transfer date/time, and upload your receipt." });
  const parsedTransferAt = new Date(transferAt);
  if (Number.isNaN(parsedTransferAt.getTime()) || parsedTransferAt.getTime() > Date.now() + 5 * 60 * 1000) return res.status(400).json({ message: "Enter a valid transfer date and time that is not in the future." });
  const userResult = await pool.query("SELECT * FROM users WHERE id = $1", [req.session.userId]);
  const user = userResult.rows[0];
  if (!user) return res.status(404).json({ message: "Employee account not found." });
  if (user.premium) return res.status(409).json({ message: "Premium is already active on this account." });
  const existing = await pool.query("SELECT id FROM premium_payments WHERE employee_id = $1 AND status IN ('pending','under_review')", [user.id]);
  if (existing.rowCount) return res.status(409).json({ message: "You already have a payment awaiting admin verification." });
  const possibleDuplicateResult = await pool.query(
    `SELECT id, employee_id, amount, transfer_at, submitted_at, status
       FROM premium_payments
      WHERE LOWER(TRIM(transaction_reference)) = LOWER(TRIM($1))
        AND LOWER(TRIM(transfer_bank)) = LOWER(TRIM($2))
      ORDER BY submitted_at ASC LIMIT 1`,
    [transactionReference.trim(), transferBank.trim()]
  );
  const possibleDuplicate = possibleDuplicateResult.rows[0] || null;
  const receiptUrl = `/uploads/${req.file.filename}`;
  const inserted = await pool.query(
    `INSERT INTO premium_payments (employee_id, amount, transfer_bank, transfer_account_name, transaction_reference, receipt_url, receipt_mime_type, transfer_at, possible_duplicate, duplicate_of)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, submitted_at`,
    [user.id, paymentAmount, transferBank.trim(), transferAccountName.trim(), transactionReference.trim(), receiptUrl, req.file.mimetype, parsedTransferAt, Boolean(possibleDuplicate), possibleDuplicate?.id || null]
  );
  await createAdminNotification(
    possibleDuplicate ? "Possible duplicate Premium payment" : "New Premium payment submission",
    possibleDuplicate
      ? `${user.full_name} submitted transaction reference ${transactionReference.trim()}, which matches an earlier submission. Compare both transfer dates/times before deciding.`
      : `${user.full_name} submitted a ₦7,000 Premium payment for verification.`,
    "/admin/premium-payments"
  );
  const payment = inserted.rows[0];
  try {
    await sendEmail({
      to: process.env.ADMIN_EMAIL,
      subject: "Workseek: New Premium payment submission",
      text: `An employee has clicked “I've sent the money” and submitted a ₦7,000 Premium payment for verification.\n\nEmployee: ${user.full_name}\nEmail: ${user.email}\nPhone: ${user.phone}\nLocation: ${user.location}\nSubmitted: ${payment.submitted_at.toISOString()}\nTransfer date/time entered: ${parsedTransferAt.toISOString()}\nPayment record: ${payment.id}\nPossible duplicate: ${possibleDuplicate ? `Yes — matches payment ${possibleDuplicate.id}, first submitted ${possibleDuplicate.submitted_at.toISOString()}` : "No matching reference found"}\n\nPlease check the actual bank account before approving this request.`
    });
  } catch (error) {
    console.error("Admin payment email failed:", error.message);
  }
  res.status(201).json({ message: possibleDuplicate ? "Payment submitted and flagged for Admin review because the bank and transaction reference match an earlier submission." : "Payment submission recorded for admin verification.", paymentId: payment.id, possibleDuplicate: Boolean(possibleDuplicate) });
});

app.get("/api/premium/my-payments", requireLogin, requireRole("employee"), async (req, res) => {
  const result = await pool.query("SELECT id, amount, status, submitted_at, reviewed_at, admin_note, rejection_reason, rejection_explanation FROM premium_payments WHERE employee_id = $1 ORDER BY submitted_at DESC", [req.session.userId]);
  res.json({ payments: result.rows.map((row) => ({ id: row.id, amount: Number(row.amount), status: row.status, createdAt: row.submitted_at, reviewedAt: row.reviewed_at, adminNote: row.admin_note, rejectionReason: row.rejection_reason, rejectionExplanation: row.rejection_explanation })) });
});

app.post("/api/account/change-password", requireLogin, async (req, res) => {
  if (req.session.isAdmin) return res.status(403).json({ message: "Use administrator account settings." });
  const currentPassword = String(req.body.currentPassword || "");
  const newPassword = String(req.body.newPassword || "");
  const confirmPassword = String(req.body.confirmPassword || "");
  if (newPassword.length < 8) return res.status(400).json({ message: "Your new password must contain at least 8 characters." });
  if (newPassword !== confirmPassword) return res.status(400).json({ message: "The new passwords do not match." });
  const account = await pool.query("SELECT password_hash FROM users WHERE id=$1", [req.session.userId]);
  if (!account.rows[0] || !(await bcrypt.compare(currentPassword, account.rows[0].password_hash))) return res.status(400).json({ message: "Your current password is incorrect." });
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await pool.query("UPDATE users SET password_hash=$1,updated_at=NOW() WHERE id=$2", [passwordHash, req.session.userId]);
  res.json({ message: "Your password has been updated." });
});

app.put("/api/account/details", requireLogin, async (req, res) => {
  if (req.session.isAdmin) return res.status(403).json({ message: "Administrator details are managed separately." });
  const email = String(req.body.email || "").trim().toLowerCase();
  const phone = String(req.body.phone || "");
  const currentPassword = String(req.body.currentPassword || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: "Enter a valid email address." });
  let normalizedPhone;
  try { normalizedPhone = normalizeNigerianPhone(phone); } catch (error) { return res.status(400).json({ message: error.message }); }
  const account = await pool.query("SELECT password_hash FROM users WHERE id=$1", [req.session.userId]);
  if (!account.rows[0] || !(await bcrypt.compare(currentPassword, account.rows[0].password_hash))) return res.status(400).json({ message: "Enter your current password to confirm these changes." });
  try {
    const updated = await pool.query("UPDATE users SET email=$1,phone=$2,updated_at=NOW() WHERE id=$3 RETURNING *", [email, normalizedPhone, req.session.userId]);
    res.json({ message: "Your account details have been updated.", user: publicUser(updated.rows[0]) });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ message: "That email address is already registered." });
    throw error;
  }
});

app.post("/api/admin/change-password", requireLogin, requireAdmin, async (req, res) => {
  const currentPassword = String(req.body.currentPassword || "");
  const newPassword = String(req.body.newPassword || "");
  const confirmation = String(req.body.confirmPassword || "");
  if (newPassword.length < 8) return res.status(400).json({ message: "Your new password must contain at least 8 characters." });
  if (newPassword !== confirmation) return res.status(400).json({ message: "The new passwords do not match." });
  const account = await pool.query("SELECT email,password_hash FROM admin_accounts WHERE id=1");
  if (!account.rows[0] || !(await bcrypt.compare(currentPassword, account.rows[0].password_hash))) {
    return res.status(400).json({ message: "Your current password is incorrect." });
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await pool.query("UPDATE admin_accounts SET password_hash=$1,updated_at=NOW() WHERE id=1", [passwordHash]);
  await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [account.rows[0].email, "Administrator password changed", "Admin account password updated"]);
  res.json({ message: "Administrator password updated successfully." });
});

app.get("/api/admin/platform-status", requireLogin, requireAdmin, async (_req, res) => {
  const paystackKey = String(process.env.PAYSTACK_SECRET_KEY || "");
  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  res.json({
    paystack: { configured: Boolean(paystackKey && !/your_paystack|placeholder|change_me/i.test(paystackKey)), mode: paystackKey.startsWith("sk_live_") ? "live" : paystackKey.startsWith("sk_test_") ? "test" : "not configured" },
    email: { configured: smtpConfigured },
    appUrl: { configured: Boolean(process.env.APP_BASE_URL) },
    database: { configured: Boolean(process.env.DATABASE_URL || (process.env.PGHOST && process.env.PGDATABASE)) }
  });
});

app.post("/api/admin/paystack-transactions/:reference/verify", requireLogin, requireAdmin, async (req, res) => {
  const reference = String(req.params.reference || "");
  const found = await pool.query("SELECT * FROM paystack_transactions WHERE reference=$1", [reference]);
  const transaction = found.rows[0];
  if (!transaction) return res.status(404).json({ message: "That Paystack transaction was not found." });
  if (transaction.status === "success") return res.json({ message: "This payment is already verified." });
  const secret = String(process.env.PAYSTACK_SECRET_KEY || "");
  if (!secret || /your_paystack|placeholder|change_me/i.test(secret)) return res.status(503).json({ message: "Paystack is not configured on the server yet. Add the correct server secret key before verifying payments." });
  const verifyResponse = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${secret}` } });
  const payload = await verifyResponse.json().catch(() => ({}));
  const payment = payload.data || {};
  if (!verifyResponse.ok || !payload.status) return res.status(502).json({ message: payload.message || "Paystack could not verify this transaction right now." });
  if (payment.status !== "success") return res.status(409).json({ message: `Paystack reports this transaction as ${payment.status || "pending"}. It will not be counted as verified yet.` });
  if (Number(payment.amount) !== Number(transaction.amount_kobo) || payment.currency !== transaction.currency || payment.reference !== transaction.reference) {
    return res.status(409).json({ message: "The amount, currency or reference returned by Paystack does not match this Workseek transaction. No Premium access was changed." });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(`UPDATE paystack_transactions SET status='success',paystack_id=$1,paid_at=COALESCE($2,NOW()),raw_response=$3::jsonb,updated_at=NOW() WHERE reference=$4 AND status<>'success' RETURNING employee_id`, [payment.id || null, payment.paid_at || null, JSON.stringify(payment), reference]);
    if (updated.rowCount) {
      await client.query("UPDATE users SET premium=TRUE,updated_at=NOW() WHERE id=$1", [updated.rows[0].employee_id]);
      await client.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,'Premium activated','Your ₦7,000 Workseek Premium payment has been verified. Your Premium benefits are now active.','/dashboard')", [updated.rows[0].employee_id]);
    }
    await client.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)", [req.session.adminEmail || process.env.ADMIN_EMAIL, "Paystack payment verified", reference]);
    await client.query("COMMIT");
    res.json({ message: "Payment verified successfully with Paystack. The verified revenue total has been updated and Premium is active." });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

app.get("/api/admin/paystack-transactions", requireLogin, requireAdmin, async (_req,res) => {
  const result=await pool.query(`SELECT t.id,t.employee_id,t.reference,t.amount_kobo,t.currency,t.status,t.paystack_id,t.paid_at,t.created_at,u.full_name AS employee_name,u.email AS employee_email FROM paystack_transactions t JOIN users u ON u.id=t.employee_id ORDER BY t.created_at DESC LIMIT 500`);
  res.json({transactions:result.rows.map(x=>({...x,amount_naira:Number(x.amount_kobo)/100}))});
});

app.get("/api/admin/overview", requireLogin, requireAdmin, async (_req, res) => {
  const [stats, marketplace, payments, employees, bank] = await Promise.all([
    pool.query(`SELECT COUNT(*)::int AS users,
      COUNT(*) FILTER (WHERE role = 'employee' AND approved = FALSE)::int AS "pendingEmployees",
      COUNT(*) FILTER (WHERE role = 'employer' AND approved = FALSE)::int AS "pendingEmployers",
      COUNT(*) FILTER (WHERE premium = TRUE)::int AS "premiumMembers",
      COUNT(*) FILTER (WHERE role = 'employer')::int AS employers,
      COUNT(*) FILTER (WHERE role = 'employee')::int AS employees FROM users`),
    pool.query(`SELECT
      (SELECT COUNT(*)::int FROM jobs WHERE status='open') AS vacancies,
      (SELECT COUNT(*)::int FROM services) AS services,
      (SELECT COUNT(*)::int FROM jobs)+(SELECT COUNT(*)::int FROM services) AS totalListings,
      (SELECT COUNT(*)::int FROM applications WHERE status='accepted') AS activeHires,
      (SELECT COUNT(*)::int FROM applications WHERE status='completed') AS completedJobs,
      ((SELECT COALESCE(SUM(amount_kobo),0)::numeric / 100 FROM paystack_transactions WHERE status='success') + (SELECT COALESCE(SUM(amount),0)::numeric FROM premium_payments WHERE status='approved')) AS premiumRevenue,
      ((SELECT COUNT(*)::int FROM paystack_transactions WHERE status='success') + (SELECT COUNT(*)::int FROM premium_payments WHERE status='approved')) AS verifiedPremiumPayments,
      (SELECT COUNT(*)::int FROM complaints WHERE status NOT IN ('resolved','rejected')) AS openComplaints`),
    pool.query(`SELECT p.id, p.amount, p.status, p.submitted_at, p.admin_note, p.transfer_bank, p.transfer_account_name, p.transaction_reference, p.receipt_url, p.receipt_mime_type, p.transfer_at, p.possible_duplicate, p.duplicate_of, original.submitted_at AS original_submitted_at, original.transfer_at AS original_transfer_at, original.employee_id AS original_employee_id,
      u.full_name AS employee_name, u.email AS employee_email, u.phone AS employee_phone, u.location AS employee_location
      FROM premium_payments p JOIN users u ON u.id = p.employee_id LEFT JOIN premium_payments original ON original.id = p.duplicate_of ORDER BY (p.status = 'pending') DESC, p.submitted_at DESC`),
    pool.query("SELECT id, full_name, email, phone, location, profession, approved, suspended FROM users WHERE role = 'employee' ORDER BY created_at DESC"),
    pool.query("SELECT setting_value FROM app_settings WHERE setting_key = 'premium_bank_details'")
  ]);
  const pendingPayments = payments.rows.filter((row) => ["pending", "under_review"].includes(row.status)).length;
  res.json({
    stats: { ...stats.rows[0], ...marketplace.rows[0], pendingPayments, pendingEmployers: Number(stats.rows[0].pendingEmployers || 0) },
    payments: payments.rows.map((row) => ({ id: row.id, amount: Number(row.amount), status: row.status, createdAt: row.submitted_at, adminNote: row.admin_note, transferBank: row.transfer_bank, transferAccountName: row.transfer_account_name, transactionReference: row.transaction_reference, receiptUrl: row.receipt_url, receiptMimeType: row.receipt_mime_type, transferAt: row.transfer_at, possibleDuplicate: row.possible_duplicate, duplicateOf: row.duplicate_of, originalSubmittedAt: row.original_submitted_at, originalTransferAt: row.original_transfer_at, originalEmployeeId: row.original_employee_id, employeeName: row.employee_name, employeeEmail: row.employee_email, employeePhone: row.employee_phone, employeeLocation: row.employee_location })),
    employees: employees.rows.map((row) => ({ id: row.id, fullName: row.full_name, email: row.email, phone: row.phone, location: row.location, profession: row.profession, approved: row.approved, suspended: row.suspended })),
    bankDetails: {
      bankName: bank.rows[0]?.setting_value?.bankName || process.env.BANK_NAME || "",
      accountName: bank.rows[0]?.setting_value?.accountName || process.env.BANK_ACCOUNT_NAME || "",
      accountNumber: bank.rows[0]?.setting_value?.accountNumber || process.env.BANK_ACCOUNT_NUMBER || ""
    }
  });
});

app.patch("/api/admin/payments/:paymentId", requireLogin, requireAdmin, async (req, res) => {
  const { status, adminNote = "", rejectionReason = "", rejectionExplanation = "" } = req.body;
  const allowedReasons = ["Fake or altered payment receipt", "Transaction reference invalid", "Payment amount incorrect", "Duplicate payment submission", "Payment could not be confirmed in bank", "Other"];
  if (!['approved', 'rejected', 'under_review'].includes(status)) return res.status(400).json({ message: "Choose approve, reject or under review." });
  if (status === "rejected" && (!allowedReasons.includes(rejectionReason) || (rejectionReason === "Other" && !String(rejectionExplanation).trim()))) return res.status(400).json({ message: "Choose a rejection reason and explain if you select Other." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const paymentResult = await client.query("SELECT * FROM premium_payments WHERE id = $1 FOR UPDATE", [req.params.paymentId]);
    const payment = paymentResult.rows[0];
    if (!payment) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "Payment record not found." });
    }
    if (status === "approved" && !payment.receipt_url) {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "This bank-transfer submission has no receipt attached. Ask the employee to submit the receipt before approving it." });
    }
    if (status === "approved" && payment.possible_duplicate) {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "This submission is flagged as a possible duplicate. Check the original transaction before approving it." });
    }
    if (["pending", "under_review"].includes(payment.status) === false) {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "This payment has already been reviewed." });
    }
    await client.query("UPDATE premium_payments SET status = $1, reviewed_by = $2, reviewed_at = NOW(), admin_note = $3, rejection_reason=$4, rejection_explanation=$5 WHERE id = $6", [status, req.session.adminEmail || process.env.ADMIN_EMAIL, String(adminNote).slice(0, 1000), status === "rejected" ? rejectionReason : null, status === "rejected" ? String(rejectionExplanation).slice(0,1000) : null, payment.id]);
    if (status === "approved" || status === "rejected") await client.query("UPDATE users SET premium = $1, updated_at = NOW() WHERE id = $2", [status === "approved", payment.employee_id]);
    await client.query("COMMIT");
    await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [req.session.adminEmail || process.env.ADMIN_EMAIL, `Premium payment ${status}`, payment.id]);
    const employee = await pool.query("SELECT id,email,full_name FROM users WHERE id = $1", [payment.employee_id]);
    const noticeTitle = status === "approved" ? "Premium payment approved" : status === "under_review" ? "Premium payment under review" : "Premium payment rejected";
    const noticeMessage = status === "approved" ? "Your ₦7,000 payment has been verified and Premium is now active." : status === "under_review" ? "Your payment is being checked. Premium will remain inactive until verification is complete." : `Your Premium payment was not approved. Reason: ${rejectionReason}. ${rejectionExplanation || adminNote || "You may contact Workseek support."}`;
    await createNotification(payment.employee_id, noticeTitle, noticeMessage, "/employee/premium");
    if (employee.rows[0]?.email && status !== "under_review") sendEmail({ to: employee.rows[0].email, subject: `Workseek Premium payment ${status}`, text: `Hello ${employee.rows[0].full_name}, ${noticeMessage}` }).catch((error) => console.error("Employee email failed:", error.message));
    res.json({ message: status === "approved" ? "Payment approved and Premium activated." : status === "under_review" ? "Payment moved to Under Review. Premium remains inactive until verified." : "Payment rejected. Premium remains inactive." });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Payment review error:", error);
    res.status(500).json({ message: "Could not review this payment." });
  } finally { client.release(); }
});

app.put("/api/admin/bank-details", requireLogin, requireAdmin, async (req, res) => {
  const { bankName, accountName, accountNumber } = req.body;
  if (!bankName?.trim() || !accountName?.trim() || !/^\d{10}$/.test(String(accountNumber || ""))) return res.status(400).json({ message: "Enter the bank name, account name and a valid 10-digit account number." });
  const details = { bankName: bankName.trim(), accountName: accountName.trim(), accountNumber: String(accountNumber) };
  await pool.query("INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES ('premium_bank_details', $1::jsonb, NOW()) ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW()", [JSON.stringify(details)]);
  res.json({ message: "Bank details saved." });
});

app.patch("/api/admin/accounts/:id/approval", requireLogin, requireAdmin, async (req, res) => {
  const approved = Boolean(req.body.approved);
  const result = await pool.query("UPDATE users SET approved=$1,updated_at=NOW() WHERE id=$2 RETURNING id,role", [approved, req.params.id]);
  if (!result.rowCount) return res.status(404).json({ message: "Account not found." });
  const { id, role } = result.rows[0];
  await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [req.session.adminEmail || process.env.ADMIN_EMAIL, approved ? `${role} account approved` : `${role} approval removed`, id]);
  await createNotification(id, approved ? "Workseek account approved" : "Account approval changed", approved ? "Your account has been approved. You can now use Workseek marketplace features." : "Your account approval status has changed. Contact Workseek support if you need help.");
  res.json({ message: `${role} approval updated.` });
});

app.patch("/api/admin/users/:id/suspension", requireLogin, requireAdmin, async (req, res) => {
  const suspended = Boolean(req.body.suspended);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("UPDATE users SET suspended=$1, suspended_until=NULL, updated_at=NOW() WHERE id=$2 RETURNING id,role,email", [suspended, req.params.id]);
    if (!result.rowCount) { await client.query("ROLLBACK"); return res.status(404).json({ message: "Account not found." }); }
    const account = result.rows[0];
    await client.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [req.session.adminEmail || process.env.ADMIN_EMAIL, suspended ? "Account suspended" : "Account reactivated", account.id]);
    const title = suspended ? "Workseek account suspended" : "Workseek account suspension lifted";
    const body = suspended ? "Your account has been suspended by Workseek administration. You can no longer use marketplace features. Contact Workseek support if you believe this is an error." : "Your account suspension has been lifted. Your eligible account features are restored.";
    await client.query("INSERT INTO notifications (user_id,title,message,link) VALUES ($1,$2,$3,$4)", [account.id, title, body, "/dashboard"]);
    await client.query("COMMIT");
    res.json({ message: suspended ? `Account suspended. A notification has been saved for ${account.email}.` : `Account reactivated. A notification has been saved for ${account.email}.` });
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
});

// -----------------------------------------------------------------------------
// Marketplace APIs: services, jobs, applications, reviews, notifications,
// complaints, completion reports and account/profile management.
// -----------------------------------------------------------------------------
async function createNotification(userId, title, message, link = null) {
  if (!userId) return;
  await pool.query(
    "INSERT INTO notifications (user_id, title, message, link) VALUES ($1, $2, $3, $4)",
    [userId, title, message, link]
  );
}

async function createAdminNotification(title, message, link = null) {
  await pool.query(
    "INSERT INTO admin_notifications (title, message, link) VALUES ($1, $2, $3)",
    [title, message, link]
  );
}

app.put("/api/profile", requireLogin, async (req, res) => {
  if (req.session.isAdmin) return res.status(403).json({ message: "This profile cannot be edited here." });
  const { fullName, phone, state, location, profession, experience, description, price, weeklyAvailability, availabilityDate, companyName, companyIndustry, companyDescription, companyWebsite, qualificationText } = req.body;
  let normalizedPhone;
  try { normalizedPhone = normalizeNigerianPhone(phone); }
  catch (error) { return res.status(400).json({ message: error.message }); }
  const userResult = await pool.query("SELECT role FROM users WHERE id = $1", [req.session.userId]);
  if (!userResult.rows[0]) return res.status(404).json({ message: "Account not found." });
  const isEmployee = userResult.rows[0].role === "employee";
  if (!fullName?.trim() || !state?.trim() || !location?.trim()) return res.status(400).json({ message: "Complete your name, state and location." });
  if (isEmployee && (!profession?.trim() || !description?.trim() || !Number.isFinite(Number(price)) || Number(price) < 0)) return res.status(400).json({ message: "Complete your profession, work description and starting price." });
  if (isEmployee) { const schedule = weeklyAvailability || {}; const validDays = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"]; const validTime = value => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value); if (!schedule || typeof schedule !== "object" || Array.isArray(schedule) || !Object.keys(schedule).length || Object.entries(schedule).some(([day,hours]) => !validDays.includes(day) || !hours || !validTime(hours.from) || !validTime(hours.to) || hours.from === hours.to)) return res.status(400).json({message:"Choose at least one available day and enter valid start and end times. Overnight schedules are supported."}); }
  const result = await pool.query(
    `UPDATE users SET full_name=$1, phone=$2, state=$3, location=$4,
      profession=$5, experience=$6, description=$7, starting_price=$8,
      weekly_availability=$9::jsonb, availability_date=$10::date, company_name=$11, company_industry=$12,
      company_description=$13, company_website=$14, qualification_text=$15, updated_at=NOW()
     WHERE id=$16 RETURNING *`,
    [fullName.trim(), normalizedPhone, state.trim(), location.trim(), isEmployee ? profession.trim() : null,
      isEmployee ? String(experience || "").trim() : null, isEmployee ? description.trim() : null,
      isEmployee ? Number(price) : 0, JSON.stringify(isEmployee ? (weeklyAvailability || {}) : {}),
      isEmployee && availabilityDate ? availabilityDate : null,
      isEmployee ? null : String(companyName || '').trim(), isEmployee ? null : String(companyIndustry || '').trim(),
      isEmployee ? null : String(companyDescription || '').trim(), isEmployee ? null : String(companyWebsite || '').trim(), isEmployee ? String(qualificationText || '').slice(0,5000) : null, req.session.userId]
  );
  res.json({ message: "Your profile has been updated.", user: publicUser(result.rows[0]) });
});

app.get("/api/services", requireLogin, requireRole("employee"), async (req, res) => {
  const result = await pool.query("SELECT * FROM services WHERE employee_id=$1 ORDER BY created_at DESC", [req.session.userId]);
  const user = await pool.query("SELECT premium FROM users WHERE id=$1", [req.session.userId]);
  res.json({ services: result.rows, limit: user.rows[0]?.premium ? 5 : 2, premium: Boolean(user.rows[0]?.premium) });
});

app.post("/api/services", requireLogin, requireRole("employee"), async (req, res) => {
  const { serviceName, category = "white-collar", profession, description, startingPrice, employmentType = "full-time", workType = "", experience = "", portfolioUrls = [] } = req.body;
  if (!["white-collar", "blue-collar"].includes(category) || !profession?.trim() || !description?.trim() || !Number.isFinite(Number(startingPrice)) || Number(startingPrice) < 0 || !["full-time", "part-time"].includes(employmentType)) {
    return res.status(400).json({ message: "Complete the profession, description, starting price and employment type." });
  }
  if (category === "blue-collar" && !String(workType).trim()) return res.status(400).json({ message: "Describe the type of trade work you offer." });
  if (category === "white-collar" && !Array.isArray(portfolioUrls)) return res.status(400).json({ message: "Check your portfolio uploads and try again." });
  const user = await pool.query("SELECT premium, approved, suspended FROM users WHERE id=$1", [req.session.userId]);
  if (!user.rows[0] || user.rows[0].suspended) return res.status(403).json({ message: "Your account cannot add services right now." });
  const limit = user.rows[0].premium ? 5 : 2;
  const count = await pool.query("SELECT COUNT(*)::int AS total FROM services WHERE employee_id=$1", [req.session.userId]);
  if (count.rows[0].total >= limit) return res.status(403).json({ message: `You've reached your ${limit}-service limit. Upgrade to Premium to add more services.` });
  const result = await pool.query(
    `INSERT INTO services (employee_id, service_name, category, profession, description, starting_price, employment_type, work_type, experience, portfolio_urls)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) RETURNING *`,
    [req.session.userId, String(serviceName || profession).trim(), category, profession.trim(), description.trim(), Number(startingPrice), employmentType, String(workType || "").trim(), String(experience || "").trim(), JSON.stringify(category === "white-collar" ? portfolioUrls : [])]
  );
  res.status(201).json({ service: result.rows[0], message: "Service added successfully." });
});

app.put("/api/services/:id", requireLogin, requireRole("employee"), async (req, res) => {
  const { serviceName, category = "white-collar", profession, description, startingPrice, employmentType = "full-time", workType = "", experience = "", portfolioUrls = [] } = req.body;
  if (!["white-collar", "blue-collar"].includes(category) || !["full-time", "part-time"].includes(employmentType)) return res.status(400).json({ message: "Choose a valid work category and employment type." });
  const result = await pool.query(
    `UPDATE services SET service_name=$1, category=$2, profession=$3, description=$4, starting_price=$5, employment_type=$6, work_type=$7, experience=$8, portfolio_urls=$9::jsonb, updated_at=NOW()
     WHERE id=$10 AND employee_id=$11 RETURNING *`,
    [String(serviceName || profession || "").trim(), category, String(profession || "").trim(), String(description || "").trim(), Number(startingPrice), employmentType, String(workType || "").trim(), String(experience || "").trim(), JSON.stringify(category === "white-collar" && Array.isArray(portfolioUrls) ? portfolioUrls : []), req.params.id, req.session.userId]
  );
  if (!result.rowCount) return res.status(404).json({ message: "Service not found." });
  res.json({ service: result.rows[0], message: "Service updated." });
});

app.delete("/api/services/:id", requireLogin, requireRole("employee"), async (req, res) => {
  const result = await pool.query("DELETE FROM services WHERE id=$1 AND employee_id=$2 RETURNING id", [req.params.id, req.session.userId]);
  if (!result.rowCount) return res.status(404).json({ message: "Service not found." });
  res.json({ message: "Service deleted." });
});

app.get("/api/jobs", requireLogin, requireRole("employee"), async (req, res) => {
  await pool.query("UPDATE jobs SET status='expired', updated_at=NOW() WHERE status='open' AND deadline < CURRENT_DATE");
  const occupation = `%${String(req.query.occupation || "").trim()}%`;
  const location = `%${String(req.query.location || "").trim()}%`;
  const result = await pool.query(
    `SELECT j.*, u.full_name AS employer_name, u.company_name, u.company_industry, u.company_description, u.company_logo
     FROM jobs j JOIN users u ON u.id=j.employer_id
     WHERE j.status='open' AND j.deadline >= CURRENT_DATE AND u.approved=TRUE AND u.suspended=FALSE
       AND ($1::text = '%%' OR COALESCE(j.profession, '') ILIKE $1)
       AND ($2::text = '%%' OR COALESCE(j.location, '') ILIKE $2 OR COALESCE(j.state, '') ILIKE $2)
       AND ($3::text = '' OR COALESCE(j.state, '') ILIKE $3)
     ORDER BY j.created_at DESC`, [occupation, location, String(req.query.state || '').trim() ? `%${String(req.query.state).trim()}%` : '']
  );
  res.json({ jobs: result.rows });
});

app.post("/api/jobs", requireLogin, requireRole("employer"), async (req, res) => {
  const { title, category = "white-collar", profession, location, state, budget, deadline, description, paymentFrequency = "monthly", employmentType = "full-time", whatsappPhone = "" } = req.body;
  const employerProfile = await pool.query("SELECT company_name,company_industry,company_description,phone FROM users WHERE id=$1", [req.session.userId]);
  if (!employerProfile.rows[0]?.company_name || !employerProfile.rows[0]?.company_industry || !employerProfile.rows[0]?.company_description) return res.status(400).json({ message: "Complete your Company Profile before posting a vacancy." });
  const allowedFrequency = ["hourly", "daily", "weekly", "monthly", "yearly", "one-time", "negotiable"];
  const allowedEmployment = ["full-time", "part-time", "contract", "temporary", "internship"];
  if (!title?.trim() || !["white-collar", "blue-collar"].includes(category) || !profession?.trim() || !location?.trim() || !state?.trim() || !description?.trim() || !Number.isFinite(Number(budget)) || Number(budget) < 0 || !deadline || !allowedFrequency.includes(paymentFrequency) || !allowedEmployment.includes(employmentType)) return res.status(400).json({ message: "Complete all job details." });
  const date = new Date(`${deadline}T00:00:00`);
  if (Number.isNaN(date.getTime()) || date <= new Date(new Date().toDateString())) return res.status(400).json({ message: "Choose an application deadline in the future." });
  let recruitmentPhone = employerProfile.rows[0].phone;
  if (String(whatsappPhone).trim()) { try { recruitmentPhone = normalizeNigerianPhone(whatsappPhone); } catch(error) { return res.status(400).json({message:error.message}); } }
  const result = await pool.query(
    `INSERT INTO jobs (employer_id,title,category,profession,location,state,budget,deadline,description,payment_frequency,employment_type,whatsapp_phone)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [req.session.userId, title.trim(), category, profession.trim(), location.trim(), state.trim(), Number(budget), deadline, description.trim(), paymentFrequency, employmentType, recruitmentPhone]
  );
  await pool.query("INSERT INTO activity_logs (actor, action, details) VALUES ($1,$2,$3)", [req.session.userId, "Job posted", result.rows[0].title]);
  const employeesToNotify = await pool.query("SELECT id FROM users WHERE role='employee' AND approved=TRUE AND suspended=FALSE");
  for (const employee of employeesToNotify.rows) await createNotification(employee.id, "New job opportunity", `${result.rows[0].title} is now available on Workseek.`, "/employee/jobs");
  res.status(201).json({ job: result.rows[0], message: "Your job vacancy has been posted." });
});


app.post("/api/service-hires", requireLogin, requireRole("employer"), async (req, res, next) => {
  try {
    const { serviceId } = req.body || {};
    if (!serviceId) return res.status(400).json({ message: "Choose a service to hire." });
    const service = await pool.query(
      `SELECT s.id, s.service_name, s.employee_id, u.full_name, u.phone, u.availability_status
       FROM services s JOIN users u ON u.id=s.employee_id
       WHERE s.id=$1 AND u.role='employee' AND u.approved=TRUE AND u.suspended=FALSE`,
      [serviceId]
    );
    if (!service.rowCount) return res.status(404).json({ message: "This service is no longer available." });
    const item = service.rows[0];
    const currentAvailability = await refreshEmployeeAvailability(item.employee_id);
    if (currentAvailability === "unavailable") return res.status(409).json({ message: "This employee is currently unavailable. Check their expected availability date or choose another employee." });
    const employer = await pool.query("SELECT full_name FROM users WHERE id=$1 AND role='employer'", [req.session.userId]);
    if (!employer.rowCount) return res.status(404).json({ message: "Employer account not found." });
    const created = await pool.query(
      `INSERT INTO service_hires (service_id, employee_id, employer_id)
       VALUES ($1,$2,$3) RETURNING id,status,created_at`,
      [item.id, item.employee_id, req.session.userId]
    );
    await pool.query(
      `INSERT INTO notifications (user_id,title,message,link) VALUES ($1,$2,$3,$4)`,
      [item.employee_id, "New service hire", `${employer.rows[0].full_name} hired you for ${item.service_name}. You can find the hire in My Hires and message the employer on Workseek.`, "/employee"]
    );
    res.status(201).json({ message: `Service hire confirmed. You can now message ${item.full_name} on Workseek or contact them on WhatsApp, then update the service status.`, hire: created.rows[0], employeeName: item.full_name, phone: item.phone, serviceName: item.service_name });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ message: "You have already hired this service." });
    next(error);
  }
});

app.get("/api/employer/service-hires", requireLogin, requireRole("employer"), async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT h.id,h.service_id,h.status,h.created_at,h.completed_at,u.full_name,u.phone,u.profession,u.profile_picture,u.id AS employee_id,
              s.service_name,s.starting_price
       FROM service_hires h JOIN users u ON u.id=h.employee_id
       JOIN services s ON s.id=h.service_id
       WHERE h.employer_id=$1 ORDER BY h.created_at DESC`, [req.session.userId]
    );
    res.json({ hires: result.rows });
  } catch (error) { next(error); }
});

app.patch("/api/service-hires/:id/status", requireLogin, requireRole("employer"), async (req, res, next) => {
  try {
    const status = String(req.body?.status || "");
    if (!['completed','not_completed'].includes(status)) return res.status(400).json({message:"Choose Service Completed or Service Not Completed."});
    const result = await pool.query(`UPDATE service_hires SET status=$1,completed_at=CASE WHEN $1='completed' THEN NOW() ELSE NULL END WHERE id=$2 AND employer_id=$3 AND status='active' RETURNING employee_id`, [status, req.params.id, req.session.userId]);
    if (!result.rowCount) return res.status(404).json({message:"Active service hire not found."});
    if (status === 'completed') await pool.query("UPDATE users SET completed_hires=COALESCE(completed_hires,0)+1 WHERE id=$1", [result.rows[0].employee_id]);
    await pool.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,$2,$3,$4)", [result.rows[0].employee_id, status === 'completed' ? 'Service marked completed' : 'Service marked not completed', status === 'completed' ? 'The employer marked your Workseek service hire as completed. Your weekly availability schedule is unchanged.' : 'The employer marked your Workseek service hire as not completed.', '/employee']);
    res.json({message: status === 'completed' ? 'Service marked completed. Your weekly availability schedule remains unchanged.' : 'Service marked as not completed.'});
  } catch (error) { next(error); }
});

app.post("/api/worker-hires", requireLogin, requireRole("employer"), async (req, res, next) => {
  try {
    const { employeeId } = req.body || {};
    if (!employeeId) return res.status(400).json({ message: "Choose an employee to hire." });
    const employee = await pool.query("SELECT id, full_name, profession FROM users WHERE id=$1 AND role='employee' AND approved=TRUE AND suspended=FALSE", [employeeId]);
    if (!employee.rowCount) return res.status(404).json({ message: "This employee is not available." });
    const currentAvailability = await refreshEmployeeAvailability(employeeId);
    if (currentAvailability === "unavailable") return res.status(409).json({message:"This employee is outside their configured weekly availability hours. You can contact them later or choose another employee."});
    
    const employer = await pool.query("SELECT full_name FROM users WHERE id=$1 AND role='employer'", [req.session.userId]);
    const created = await pool.query("INSERT INTO worker_hires(employee_id,employer_id) VALUES($1,$2) RETURNING id,status,created_at", [employeeId, req.session.userId]);
    await pool.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,$2,$3,$4)", [employeeId, "You have been hired", `${employer.rows[0].full_name} has hired you through your Workseek profile. You can find the hire in My Hires and message the employer on Workseek.`, "/employee"]);
    res.status(201).json({ message: `${employee.rows[0].full_name} has been hired. You can now message them on Workseek or contact them on WhatsApp, then update the job status.`, hire: created.rows[0] });
  } catch (error) { if (error.code === '23505') return res.status(409).json({ message: "You already have an active hire for this employee." }); next(error); }
});

app.get("/api/employer/worker-hires", requireLogin, requireRole("employer"), async (req,res,next) => {
  try { const result = await pool.query(`SELECT h.id,h.employee_id,h.status,h.created_at,h.completed_at,u.full_name,u.profession,u.profile_picture FROM worker_hires h JOIN users u ON u.id=h.employee_id WHERE h.employer_id=$1 ORDER BY h.created_at DESC`, [req.session.userId]); res.json({hires:result.rows}); } catch(error) { next(error); }
});

app.get("/api/employee/direct-hires", requireLogin, requireRole("employee"), async (req,res,next) => {
  try {
    const [workers, services] = await Promise.all([
      pool.query(`SELECT h.id,h.status,h.created_at,h.completed_at,e.id AS employer_id,e.full_name AS employer_name,e.company_name,'worker' AS hire_type,NULL::text AS service_name,u.profession FROM worker_hires h JOIN users e ON e.id=h.employer_id JOIN users u ON u.id=h.employee_id WHERE h.employee_id=$1 ORDER BY h.created_at DESC`, [req.session.userId]),
      pool.query(`SELECT h.id,h.status,h.created_at,h.completed_at,e.id AS employer_id,e.full_name AS employer_name,e.company_name,'service' AS hire_type,s.service_name,u.profession FROM service_hires h JOIN users e ON e.id=h.employer_id JOIN users u ON u.id=h.employee_id JOIN services s ON s.id=h.service_id WHERE h.employee_id=$1 ORDER BY h.created_at DESC`, [req.session.userId])
    ]);
    res.json({hires:[...workers.rows,...services.rows].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))});
  } catch(error) { next(error); }
});

app.get("/api/employer/service-hires/:id/whatsapp", requireLogin, requireRole("employer"), async (req,res,next) => {
  try { const result=await pool.query(`SELECT u.full_name,u.phone,s.service_name FROM service_hires h JOIN users u ON u.id=h.employee_id JOIN services s ON s.id=h.service_id WHERE h.id=$1 AND h.employer_id=$2`,[req.params.id,req.session.userId]); const worker=result.rows[0]; if(!worker?.phone) return res.status(404).send("This employee has not provided a contact number."); let digits=String(worker.phone).replace(/\D/g,""); if(digits.startsWith("0")) digits=`234${digits.slice(1)}`; const message=String(req.query.message || `Hello ${worker.full_name}, I hired you for ${worker.service_name} through Workseek and would like to discuss the details.`).slice(0,1000); res.redirect(302,`https://wa.me/${digits}?text=${encodeURIComponent(message)}`); } catch(error) { next(error); }
});

app.get("/api/employer/worker-hires/:id/whatsapp", requireLogin, requireRole("employer"), async (req,res,next) => {
  try { const result=await pool.query(`SELECT u.full_name,u.phone FROM worker_hires h JOIN users u ON u.id=h.employee_id WHERE h.id=$1 AND h.employer_id=$2 AND h.status='active'`,[req.params.id,req.session.userId]); const worker=result.rows[0]; if(!worker || !worker.phone) return res.status(404).send("This employee has not provided a contact number."); let digits=String(worker.phone).replace(/\D/g,""); if(digits.startsWith("0")) digits=`234${digits.slice(1)}`; const message=String(req.query.message || `Hello ${worker.full_name}, I hired you through Workseek and would like to discuss the job details.`).slice(0,1000); res.redirect(302,`https://wa.me/${digits}?text=${encodeURIComponent(message)}`); } catch(error) { next(error); }
});

app.patch("/api/worker-hires/:id/status", requireLogin, requireRole("employer"), async (req,res,next) => {
  try {
    const {status}=req.body || {};
    if(!['completed','not_completed'].includes(status)) return res.status(400).json({message:"Choose Job Completed or Job Not Completed."});
    const result=await pool.query(`UPDATE worker_hires SET status=$1,completed_at=CASE WHEN $1='completed' THEN NOW() ELSE NULL END WHERE id=$2 AND employer_id=$3 AND status='active' RETURNING employee_id`,[status,req.params.id,req.session.userId]);
    if(!result.rowCount) return res.status(404).json({message:"This active hire was not found."});
    const employeeId=result.rows[0].employee_id;
    if(status==='completed') await pool.query("UPDATE users SET completed_hires=COALESCE(completed_hires,0)+1 WHERE id=$1",[employeeId]);
    await pool.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,$2,$3,$4)",[employeeId,status==='completed'?'Job marked completed':'Job marked not completed',status==='completed'?'Your Workseek hire was marked completed. Your weekly availability schedule is unchanged.':'The employer marked your Workseek hire as not completed. Please contact them if you need to discuss the status.','/employee']);
    res.json({message:status==='completed'?'Job marked completed. Your weekly availability schedule remains unchanged.':'Job marked as not completed.'});
  } catch(error) { next(error); }
});

app.get("/api/employer/jobs", requireLogin, requireRole("employer"), async (req, res) => {
  await pool.query("UPDATE jobs SET status='expired', updated_at=NOW() WHERE employer_id=$1 AND status='open' AND deadline < CURRENT_DATE", [req.session.userId]);
  const result = await pool.query("SELECT * FROM jobs WHERE employer_id=$1 ORDER BY created_at DESC", [req.session.userId]);
  res.json({ jobs: result.rows });
});

app.patch("/api/jobs/:id", requireLogin, requireRole("employer"), async (req, res) => {
  const { action, title, profession, location, state, budget, deadline, description, paymentFrequency, employmentType } = req.body;
  if (action === "close" || action === "reopen") {
    const status = action === "close" ? "closed" : "open";
    const updated = await pool.query("UPDATE jobs SET status=$1, updated_at=NOW() WHERE id=$2 AND employer_id=$3 RETURNING *", [status, req.params.id, req.session.userId]);
    if (!updated.rowCount) return res.status(404).json({ message: "Job vacancy not found." });
    if (status === "closed") {
      await pool.query("UPDATE applications SET status='closed', updated_at=NOW() WHERE job_id=$1 AND status='pending'", [req.params.id]);
    }
    return res.json({ job: updated.rows[0], message: status === "closed" ? "Vacancy closed. Existing application records have been updated." : "Vacancy reopened." });
  }
  const updated = await pool.query(
    `UPDATE jobs SET title=$1, profession=$2, location=$3, state=$4, budget=$5, deadline=$6, description=$7, payment_frequency=COALESCE($8,payment_frequency), employment_type=COALESCE($9,employment_type), updated_at=NOW()
     WHERE id=$10 AND employer_id=$11 RETURNING *`,
    [title, profession, location, state, Number(budget), deadline, description, paymentFrequency || null, employmentType || null, req.params.id, req.session.userId]
  );
  if (!updated.rowCount) return res.status(404).json({ message: "Job vacancy not found." });
  res.json({ job: updated.rows[0], message: "Job post updated." });
});

app.delete("/api/jobs/:id", requireLogin, requireRole("employer"), async (req, res) => {
  const result = await pool.query("DELETE FROM jobs WHERE id=$1 AND employer_id=$2 RETURNING id", [req.params.id, req.session.userId]);
  if (!result.rowCount) return res.status(404).json({ message: "Job vacancy not found." });
  res.json({ message: "Job post deleted." });
});

app.post("/api/jobs/:id/apply", requireLogin, requireRole("employee"), async (req, res) => {
  const employee = await pool.query("SELECT availability_status, approved, suspended FROM users WHERE id=$1", [req.session.userId]);
  if (!employee.rows[0]?.approved) return res.status(403).json({ message: "Your profile must be approved before you can apply for jobs." });
  if (employee.rows[0].suspended) return res.status(403).json({ message: "Your account is currently suspended." });
  const job = await pool.query("SELECT * FROM jobs WHERE id=$1 AND status='open' AND deadline >= CURRENT_DATE", [req.params.id]);
  if (!job.rowCount) return res.status(404).json({ message: "This vacancy is no longer accepting applications." });
  try {
    const result = await pool.query("INSERT INTO applications (job_id,employee_id) VALUES ($1,$2) RETURNING *", [req.params.id, req.session.userId]);
    await createNotification(job.rows[0].employer_id, "New job application", "An employee has applied for your vacancy. Open Applications Received to review the profile.", "/employer/applications");
    res.status(201).json({ application: result.rows[0], message: "Your application has been submitted successfully." });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ message: "You have already applied for this job." });
    throw error;
  }
});

app.get("/api/applications/mine", requireLogin, requireRole("employee"), async (req, res) => {
  const result = await pool.query(
    `SELECT a.*, j.title, j.profession, j.location, j.budget, j.deadline, j.status AS job_status,
      u.id AS employer_id, u.full_name AS employer_name, CASE WHEN a.status IN ('accepted','completed') THEN COALESCE(j.whatsapp_phone,u.phone) ELSE NULL END AS employer_phone
     FROM applications a JOIN jobs j ON j.id=a.job_id JOIN users u ON u.id=j.employer_id
     WHERE a.employee_id=$1 ORDER BY a.created_at DESC`, [req.session.userId]
  );
  res.json({ applications: result.rows });
});

app.get("/api/employer/applications", requireLogin, requireRole("employer"), async (req, res) => {
  const result = await pool.query(
    `SELECT a.*, j.title AS job_title, u.id AS employee_id, u.full_name, CASE WHEN a.status IN ('accepted','completed') THEN u.phone ELSE NULL END AS phone, CASE WHEN a.status IN ('accepted','completed') THEN u.email ELSE NULL END AS email, u.profession,
      u.experience, u.location, u.state, u.description, u.weekly_availability, u.certificate_url,
      u.profile_picture, u.availability_status, u.completed_hires, u.premium
     FROM applications a JOIN jobs j ON j.id=a.job_id JOIN users u ON u.id=a.employee_id
     WHERE j.employer_id=$1 ORDER BY a.created_at DESC`, [req.session.userId]
  );
  res.json({ applications: result.rows });
});

app.patch("/api/applications/:id/decision", requireLogin, requireRole("employer"), async (req, res) => {
  const { decision } = req.body;
  if (!['accepted','rejected'].includes(decision)) return res.status(400).json({ message: "Choose accept or reject." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT a.*, j.employer_id, j.title FROM applications a JOIN jobs j ON j.id=a.job_id
       WHERE a.id=$1 FOR UPDATE OF a`, [req.params.id]
    );
    const application = found.rows[0];
    if (!application || application.employer_id !== req.session.userId) {
      await client.query("ROLLBACK");
      return res.status(404).json({ message: "Application not found." });
    }
    if (application.status !== "pending") {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "This application has already been processed." });
    }
    if (decision === "accepted") {
      const employee = await client.query("SELECT suspended FROM users WHERE id=$1 FOR UPDATE", [application.employee_id]);
      if (!employee.rows[0] || employee.rows[0].suspended) {
        await client.query("ROLLBACK");
        return res.status(409).json({ message: "This employee account is currently unavailable." });
      }
      await client.query("UPDATE applications SET status='accepted', updated_at=NOW() WHERE id=$1", [application.id]);
    } else {
      await client.query("UPDATE applications SET status='rejected', updated_at=NOW() WHERE id=$1", [application.id]);
    }
    await client.query("COMMIT");
    await createNotification(application.employee_id, decision === "accepted" ? "Your application was accepted" : "Application update", decision === "accepted" ? `You have been selected for ${application.title}. Your weekly availability schedule remains unchanged.` : `Your application for ${application.title} was not selected.`, "/employee/applications");
    res.json({ message: decision === "accepted" ? "Employee hired. Their weekly availability schedule remains unchanged." : "Application rejected." });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

app.patch("/api/applications/:id/withdraw", requireLogin, requireRole("employee"), async (req, res) => {
  const result = await pool.query("UPDATE applications SET status='withdrawn', updated_at=NOW() WHERE id=$1 AND employee_id=$2 AND status='pending' RETURNING id", [req.params.id, req.session.userId]);
  if (!result.rowCount) return res.status(409).json({ message: "This application can no longer be withdrawn." });
  res.json({ message: "Your application has been withdrawn." });
});

app.get("/api/notifications", requireLogin, async (req, res) => {
  if (req.session.isAdmin || req.session.isBackupAdmin) return res.json({ notifications: [] });
  const result = await pool.query("SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100", [req.session.userId]);
  res.json({ notifications: result.rows });
});

app.patch("/api/notifications/:id/read", requireLogin, async (req, res) => {
  if (req.session.isAdmin || req.session.isBackupAdmin) return res.status(403).json({ message: "No user notification inbox is available for this session." });
  const result = await pool.query("UPDATE notifications SET is_read=TRUE WHERE id=$1 AND user_id=$2 RETURNING id", [req.params.id, req.session.userId]);
  if (!result.rowCount) return res.status(404).json({ message: "Notification not found." });
  res.json({ message: "Notification marked as read." });
});

app.patch("/api/notifications/:id/unread", requireLogin, async (req, res) => {
  if (req.session.isAdmin || req.session.isBackupAdmin) return res.status(403).json({ message: "No user notification inbox is available for this session." });
  const result = await pool.query("UPDATE notifications SET is_read=FALSE WHERE id=$1 AND user_id=$2 RETURNING id", [req.params.id, req.session.userId]);
  if (!result.rowCount) return res.status(404).json({ message: "Notification not found." });
  res.json({ message: "Notification marked as unread." });
});

app.delete("/api/notifications/:id", requireLogin, async (req, res) => {
  if (req.session.isAdmin || req.session.isBackupAdmin) return res.status(403).json({ message: "No user notification inbox is available for this session." });
  await pool.query("DELETE FROM notifications WHERE id=$1 AND user_id=$2", [req.params.id, req.session.userId]);
  res.json({ message: "Notification deleted." });
});

app.post("/api/complaints", requireLogin, (req, res, next) => {
  if (req.session.isAdmin || req.session.isBackupAdmin) return res.status(403).json({ message: "Administrator accounts cannot submit user complaints." });
  certificateUpload.single("evidence")(req, res, async (uploadError) => {
    if (uploadError) return res.status(400).json({ message: uploadError.message });
    try {
      const { reportedRole, reportedEmail = "", reason, relatedContext = "" } = req.body;
      if (!['employee','employer'].includes(reportedRole) || !reason?.trim()) return res.status(400).json({ message: "Choose who you are reporting and explain the reason." });
      let reportedUserId = null;
      if (String(reportedEmail).trim()) {
        const target = await pool.query("SELECT id,role FROM users WHERE LOWER(email)=LOWER($1)", [String(reportedEmail).trim()]);
        if (!target.rows[0] || target.rows[0].role !== reportedRole) return res.status(400).json({ message: "The reported account email could not be matched to the selected account type." });
        reportedUserId = target.rows[0].id;
      }
      const reporter = await pool.query("SELECT full_name, role FROM users WHERE id=$1", [req.session.userId]);
      const evidenceUrl = req.file ? `/uploads/${req.file.filename}` : null;
      const result = await pool.query("INSERT INTO complaints (reporter_id,reported_role,reported_user_id,reason,evidence_url,related_context) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [req.session.userId, reportedRole, reportedUserId, reason.trim(), evidenceUrl, String(relatedContext).slice(0,500)]);
      await createAdminNotification("New report or complaint", `${reporter.rows[0]?.full_name || "A user"} (${reporter.rows[0]?.role || "user"}) submitted a complaint about an ${reportedRole}.`, "/admin/complaints");
      await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [req.session.userId, "Complaint submitted", result.rows[0].id]);
      res.status(201).json({ complaint: result.rows[0], message: "Your complaint has been sent to Workseek administration." });
    } catch (error) { next(error); }
  });
});

app.get("/api/complaints/mine", requireLogin, async (req, res) => {
  if (req.session.isAdmin) return res.status(403).json({ message: "Use the admin complaints endpoint." });
  const result = await pool.query("SELECT id,reported_role,reason,status,created_at,updated_at FROM complaints WHERE reporter_id=$1 ORDER BY created_at DESC", [req.session.userId]);
  res.json({ complaints: result.rows });
});

app.get("/api/complaints/:id/messages", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const ticket = await pool.query("SELECT id FROM complaints WHERE id=$1 AND reporter_id=$2", [req.params.id, req.session.userId]);
  if (!ticket.rowCount) return res.status(404).json({message:"Support ticket not found."});
  const [result, statusResult] = await Promise.all([
    pool.query("SELECT id,sender_role,sender_name,message,created_at FROM complaint_messages WHERE complaint_id=$1 ORDER BY created_at ASC", [req.params.id]),
    pool.query("SELECT status FROM complaints WHERE id=$1", [req.params.id])
  ]);
  res.json({messages:result.rows, status:statusResult.rows[0]?.status || "submitted"});
});
app.post("/api/complaints/:id/messages", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const message = String(req.body.message || "").trim();
  if (!message || message.length > 5000) return res.status(400).json({message:"Write a message of up to 5,000 characters."});
  const ticket = await pool.query("SELECT id FROM complaints WHERE id=$1 AND reporter_id=$2", [req.params.id, req.session.userId]);
  if (!ticket.rowCount) return res.status(404).json({message:"Support ticket not found."});
  const user = await pool.query("SELECT full_name FROM users WHERE id=$1", [req.session.userId]);
  const result = await pool.query("INSERT INTO complaint_messages(complaint_id,sender_user_id,sender_role,sender_name,message) VALUES($1,$2,'user',$3,$4) RETURNING id,sender_role,sender_name,message,created_at", [req.params.id,req.session.userId,user.rows[0]?.full_name || "Workseek member",message]);
  await createAdminNotification("New support message", `${user.rows[0]?.full_name || "A user"} replied to complaint ${req.params.id}.`, `/admin/support-messages/${req.params.id}`);
  res.status(201).json({message:result.rows[0]});
});

app.post("/api/reviews", requireLogin, requireRole("employer"), async (req, res) => {
  const { applicationId, rating, comment } = req.body;
  const validRating = rating === null || rating === undefined || rating === "" ? null : Number(rating);
  if ((validRating !== null && (!Number.isInteger(validRating) || validRating < 1 || validRating > 5)) || (!validRating && !String(comment || "").trim())) return res.status(400).json({ message: "Add a star rating, a comment, or both." });
  const application = await pool.query(
    `SELECT a.id,a.employee_id,a.status FROM applications a JOIN jobs j ON j.id=a.job_id
     WHERE a.id=$1 AND j.employer_id=$2`, [applicationId, req.session.userId]
  );
  if (!application.rows[0] || application.rows[0].status !== "completed") return res.status(403).json({ message: "You can review an employee after the job is completed." });
  try {
    await pool.query("INSERT INTO reviews (application_id,employer_id,employee_id,rating,comment) VALUES ($1,$2,$3,$4,$5)", [applicationId, req.session.userId, application.rows[0].employee_id, validRating, String(comment || "").trim() || null]);
    await createNotification(application.rows[0].employee_id, "New review received", "An employer has left feedback on your completed work.", "/employee/reviews");
    res.status(201).json({ message: "Your review has been submitted." });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ message: "You have already reviewed this completed hire." });
    throw error;
  }
});

app.get("/api/reviews/mine", requireLogin, async (req, res) => {
  if (req.session.isAdmin) return res.status(403).json({ message: "Not available for administrator accounts." });
  if (req.session.role === "employee") {
    const result = await pool.query("SELECT r.*,u.full_name AS employer_name FROM reviews r JOIN users u ON u.id=r.employer_id WHERE r.employee_id=$1 ORDER BY r.created_at DESC", [req.session.userId]);
    return res.json({ reviews: result.rows });
  }
  const result = await pool.query("SELECT r.*,u.full_name AS employee_name FROM reviews r JOIN users u ON u.id=r.employee_id WHERE r.employer_id=$1 ORDER BY r.created_at DESC", [req.session.userId]);
  res.json({ reviews: result.rows });
});

app.delete("/api/reviews/:id", requireLogin, requireRole("employer"), async (req, res) => {
  const result = await pool.query("DELETE FROM reviews WHERE id=$1 AND employer_id=$2 RETURNING id", [req.params.id, req.session.userId]);
  if (!result.rowCount) return res.status(404).json({ message: "Review not found." });
  res.json({ message: "Review deleted." });
});

app.patch("/api/hires/:applicationId/complete", requireLogin, requireRole("employer"), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT a.*,j.employer_id,j.title FROM applications a JOIN jobs j ON j.id=a.job_id
       WHERE a.id=$1 FOR UPDATE OF a`, [req.params.applicationId]
    );
    const hire = found.rows[0];
    if (!hire || hire.employer_id !== req.session.userId || hire.status !== "accepted") {
      await client.query("ROLLBACK");
      return res.status(409).json({ message: "This active hire cannot be marked completed." });
    }
    await client.query("UPDATE applications SET status='completed',updated_at=NOW() WHERE id=$1", [hire.id]);
    await client.query("UPDATE users SET completed_hires=completed_hires+1,updated_at=NOW() WHERE id=$1", [hire.employee_id]);
    await client.query("COMMIT");
    await createNotification(hire.employee_id, "Job marked completed", `The employer confirmed that ${hire.title} is completed. Your weekly availability schedule is unchanged.`, "/employee/hires");
    await createNotification(hire.employer_id, "Hire marked completed", `The hire for ${hire.title} has been marked completed.`, "/employer/hires");
    await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [req.session.userId, "Hire marked completed", hire.title]);
    res.json({ message: "Job completed. Employee completed-hire count updated; weekly availability remains schedule-based." });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
});

const completionUpload = multer({
  storage: imageStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.mimetype)) return callback(new Error("Choose a PDF, JPG, PNG or WEBP file."));
    callback(null, true);
  }
});

app.post("/api/hires/:applicationId/completion-report", requireLogin, requireRole("employee"), (req, res, next) => {
  completionUpload.fields([{ name: "picture", maxCount: 1 }, { name: "document", maxCount: 1 }])(req, res, (error) => {
    if (error) return res.status(400).json({ message: error.message });
    next();
  });
}, async (req, res) => {
  const explanation = String(req.body.explanation || "").trim();
  if (!explanation) return res.status(400).json({ message: "Explain the work you completed before submitting the report." });
  const hire = await pool.query("SELECT id,employee_id,status FROM applications WHERE id=$1 AND employee_id=$2", [req.params.applicationId, req.session.userId]);
  if (!hire.rows[0] || hire.rows[0].status !== "accepted") return res.status(404).json({ message: "Active hire not found." });
  const picture = req.files?.picture?.[0] ? `/uploads/${req.files.picture[0].filename}` : null;
  const document = req.files?.document?.[0] ? `/uploads/${req.files.document[0].filename}` : null;
  if (!picture || !document) return res.status(400).json({ message: "Upload both a work picture and a supporting document as evidence." });
  const result = await pool.query(
    "INSERT INTO completion_reports (application_id,employee_id,explanation,picture_url,document_url) VALUES ($1,$2,$3,$4,$5) RETURNING *",
    [req.params.applicationId, req.session.userId, explanation, picture, document]
  );
  const employer = await pool.query("SELECT j.employer_id,j.title FROM jobs j JOIN applications a ON a.job_id=j.id WHERE a.id=$1", [req.params.applicationId]);
  await createNotification(employer.rows[0]?.employer_id, "Employee submitted completion evidence", `The employee submitted a completion report for ${employer.rows[0]?.title || "an active hire"}.`, "/employer/hires");
  await createAdminNotification("New job completion evidence", `An employee submitted pictures/documents for ${employer.rows[0]?.title || "an active hire"}.`, "/admin/completion-reports");
  res.status(201).json({ report: result.rows[0], message: "Your completion report has been submitted for review." });
});

app.post("/api/hires/:applicationId/not-completed", requireLogin, requireRole("employee"), async (req, res) => {
  const reason = String(req.body.reason || "").trim();
  if (!reason) return res.status(400).json({ message: "Explain why the job has not been completed." });
  const found = await pool.query(
    `SELECT a.id,j.employer_id,j.title FROM applications a JOIN jobs j ON j.id=a.job_id
     WHERE a.id=$1 AND a.employee_id=$2 AND a.status='accepted'`, [req.params.applicationId, req.session.userId]
  );
  if (!found.rows[0]) return res.status(404).json({ message: "Active hire not found." });
  await createNotification(found.rows[0].employer_id, "Employee reported job not completed", `The employee reported that ${found.rows[0].title} is not yet completed: ${reason}`, "/employer/hires");
  await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [req.session.userId, "Job not completed report", `${found.rows[0].title}: ${reason}`]);
  res.json({ message: "Your report has been sent to the employer. Your weekly availability schedule is unchanged while the employer reviews the report." });
});

app.patch("/api/hires/:applicationId/cancel", requireLogin, requireRole("employer"), async (req, res) => {
  const found = await pool.query(
    `SELECT a.id,a.employee_id,j.title FROM applications a JOIN jobs j ON j.id=a.job_id
     WHERE a.id=$1 AND j.employer_id=$2 AND a.status='accepted'`, [req.params.applicationId, req.session.userId]
  );
  if (!found.rows[0]) return res.status(404).json({ message: "Active hire not found." });
  await pool.query("UPDATE applications SET status='closed',updated_at=NOW() WHERE id=$1", [req.params.applicationId]);
  await createNotification(found.rows[0].employee_id, "Employer cancelled the hire", `The employer cancelled the hire for ${found.rows[0].title}. Your weekly availability schedule remains unchanged.`, "/employee/hires");
  res.json({ message: "Hire cancelled. The employee’s weekly availability schedule remains unchanged." });
});

app.get("/api/admin/completion-reports", requireLogin, requireAdmin, async (_req, res) => {
  const result = await pool.query(
    `SELECT cr.*,u.full_name AS employee_name,u.email AS employee_email,j.title AS job_title,
      e.full_name AS employer_name
     FROM completion_reports cr JOIN users u ON u.id=cr.employee_id
     JOIN applications a ON a.id=cr.application_id JOIN jobs j ON j.id=a.job_id
     JOIN users e ON e.id=j.employer_id ORDER BY cr.created_at DESC`
  );
  res.json({ reports: result.rows });
});

app.patch("/api/admin/completion-reports/:id", requireLogin, requireAdmin, async (req, res) => {
  const { status, adminNote = "" } = req.body;
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ message: "Choose approve or request better evidence." });
  const result = await pool.query(
    "UPDATE completion_reports SET status=$1,admin_note=$2,reviewed_at=NOW() WHERE id=$3 RETURNING employee_id,application_id",
    [status, String(adminNote).slice(0,1000), req.params.id]
  );
  if (!result.rowCount) return res.status(404).json({ message: "Completion report not found." });
  const hire = await pool.query("SELECT j.title,j.employer_id FROM applications a JOIN jobs j ON j.id=a.job_id WHERE a.id=$1", [result.rows[0].application_id]);
  await createNotification(result.rows[0].employee_id, status === "approved" ? "Completion evidence reviewed" : "More completion evidence needed", status === "approved" ? `Your completion evidence for ${hire.rows[0]?.title || "the hire"} has been reviewed. The employer must still confirm completion using Job Completed before your availability and completed-hire count are updated.` : `Your evidence needs attention. Please submit clearer or additional evidence. ${adminNote}`, "/employee/hires");
  if (hire.rows[0]?.employer_id) await createNotification(hire.rows[0].employer_id, "Completion evidence reviewed", `Workseek administration reviewed the employee's completion evidence for ${hire.rows[0].title}. Please confirm completion in your dashboard if the work is complete.`, "/employer/hires");
  await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [process.env.ADMIN_EMAIL, status === "approved" ? "Completion evidence approved" : "Completion evidence rejected", hire.rows[0]?.title || result.rows[0].application_id]);
  res.json({ message: status === "approved" ? "Evidence reviewed. The employer must still confirm completion." : "Evidence needs improvement. The employee has been notified." });
});

app.get("/api/admin/notifications", requireLogin, requireAdmin, async (_req, res) => {
  const result = await pool.query("SELECT * FROM admin_notifications ORDER BY created_at DESC LIMIT 100");
  res.json({ notifications: result.rows });
});

app.patch("/api/admin/notifications/:id/read", requireLogin, requireAdmin, async (req, res) => {
  const result = await pool.query("UPDATE admin_notifications SET is_read=TRUE WHERE id=$1 RETURNING id", [req.params.id]);
  if (!result.rowCount) return res.status(404).json({ message: "Notification not found." });
  res.json({ message: "Notification marked as read." });
});

app.get("/api/admin/complaints", requireLogin, requireAdmin, async (_req, res) => {
  const result = await pool.query(
    `SELECT c.*,r.full_name AS reporter_name,r.role AS reporter_role,r.email AS reporter_email,
      t.full_name AS reported_name,t.email AS reported_email,t.role AS target_role
     FROM complaints c JOIN users r ON r.id=c.reporter_id
     LEFT JOIN users t ON t.id=c.reported_user_id ORDER BY c.created_at DESC`
  );
  res.json({ complaints: result.rows });
});

app.get("/api/admin/support-messages", requireLogin, requireAdmin, async (_req,res) => {
  const result = await pool.query(`SELECT c.id AS complaint_id,c.reason,c.status,c.created_at,u.full_name AS reporter_name,u.email AS reporter_email,u.role AS reporter_role,
    (SELECT COUNT(*)::int FROM complaint_messages m WHERE m.complaint_id=c.id) AS message_count,
    (SELECT MAX(created_at) FROM complaint_messages m WHERE m.complaint_id=c.id) AS last_message_at
    FROM complaints c JOIN users u ON u.id=c.reporter_id ORDER BY COALESCE((SELECT MAX(created_at) FROM complaint_messages m WHERE m.complaint_id=c.id),c.created_at) DESC`);
  res.json({tickets:result.rows});
});
app.get("/api/admin/support-messages/:id", requireLogin, requireAdmin, async (req,res) => {
  const ticket = await pool.query("SELECT id FROM complaints WHERE id=$1",[req.params.id]);
  if (!ticket.rowCount) return res.status(404).json({message:"Support ticket not found."});
  const result = await pool.query("SELECT id,sender_role,sender_name,message,created_at FROM complaint_messages WHERE complaint_id=$1 ORDER BY created_at ASC",[req.params.id]);
  res.json({messages:result.rows});
});
app.post("/api/admin/support-messages/:id", requireLogin, requireAdmin, async (req,res) => {
  const message = String(req.body.message || "").trim();
  if (!message || message.length > 5000) return res.status(400).json({message:"Write a message of up to 5,000 characters."});
  const ticket = await pool.query("SELECT c.id,c.reporter_id,u.full_name FROM complaints c JOIN users u ON u.id=c.reporter_id WHERE c.id=$1",[req.params.id]);
  if (!ticket.rowCount) return res.status(404).json({message:"Support ticket not found."});
  const result = await pool.query("INSERT INTO complaint_messages(complaint_id,sender_user_id,sender_role,sender_name,message) VALUES($1,NULL,'admin','Workseek Support',$2) RETURNING id,sender_role,sender_name,message,created_at",[req.params.id,message]);
  const preview = message.length > 180 ? `${message.slice(0, 177)}…` : message;
  await createNotification(ticket.rows[0].reporter_id,"New reply from Workseek Support",`Hello ${ticket.rows[0].full_name || "there"}, Workseek Support replied to your complaint. Message: “${preview}” Open your Report / Complaint conversation to read and reply.`,`/dashboard?section=report-complaint&ticketId=${ticket.rows[0].id}`);
  res.status(201).json({message:result.rows[0]});
});

app.patch("/api/admin/complaints/:id", requireLogin, requireAdmin, async (req, res) => {
  const { status, adminNote = "" } = req.body;
  const publicMessage = String(req.body.publicMessage || "").trim();
  if (!["under_review", "info_requested", "resolved", "rejected"].includes(status)) return res.status(400).json({ message: "Choose a valid complaint status." });
  if (status === "info_requested" && !publicMessage) return res.status(400).json({ message: "Write the information you need from the reporter." });
  const result = await pool.query("UPDATE complaints SET status=$1,admin_note=$2,updated_at=NOW() WHERE id=$3 RETURNING reporter_id,reported_user_id,reason", [status, String(adminNote).slice(0,1000), req.params.id]);
  if (!result.rowCount) return res.status(404).json({ message: "Complaint not found." });
  const label = status.replaceAll("_", " ");
  const publicUpdates = {
    under_review: "Workseek Support has started reviewing your complaint. You can reply in this conversation if you have more information.",
    info_requested: "Workseek Support needs more information about your complaint. Please reply in this conversation with the details requested by the administrator.",
    resolved: "Workseek Support has marked this complaint as resolved. If you still need help with this issue, reply in this conversation.",
    rejected: "Workseek Support has reviewed this complaint and closed it. You can reply here if you believe important information was missed."
  };
  await pool.query("INSERT INTO complaint_messages(complaint_id,sender_user_id,sender_role,sender_name,message) VALUES($1,NULL,'admin','Workseek Support',$2)", [req.params.id, status === "info_requested" ? publicMessage : publicUpdates[status]]);
  const reporter = await pool.query("SELECT full_name FROM users WHERE id=$1", [result.rows[0].reporter_id]);
  const reporterName = reporter.rows[0]?.full_name || "there";
  await createNotification(result.rows[0].reporter_id, "Your complaint has been updated", `Hello ${reporterName}, Workseek Support has updated your complaint to “${label}”. Open your Report / Complaint conversation to read the full update and reply.`, `/dashboard?section=report-complaint&ticketId=${req.params.id}`);
  if (result.rows[0].reported_user_id && ["resolved", "rejected"].includes(status)) await createNotification(result.rows[0].reported_user_id, "A report involving your account was reviewed", `Workseek administration has ${label} a report involving your account. Contact support if you need clarification.`);
  await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [req.session.adminEmail || process.env.ADMIN_EMAIL, "Complaint status changed", `${req.params.id}: ${status}`]);
  res.json({ message: `Complaint marked ${label}.` });
});


app.post("/api/admin/complaints/:id/warn", requireLogin, requireAdmin, async (req,res) => {
  const result = await pool.query("SELECT reported_user_id FROM complaints WHERE id=$1", [req.params.id]);
  if (!result.rowCount || !result.rows[0].reported_user_id) return res.status(400).json({ message: "This complaint has no identified account to warn." });
  const warning = String(req.body.warning || "").trim();
  if (!warning) return res.status(400).json({ message: "Enter the warning message." });
  await createNotification(result.rows[0].reported_user_id, "Workseek account warning", warning.slice(0,1000));
  await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)", [req.session.adminEmail || process.env.ADMIN_EMAIL, "Complaint warning issued", req.params.id]);
  res.json({ message: "Warning sent to the reported account." });
});

app.get("/api/admin/accounts", requireLogin, requireAdmin, async (_req, res) => {
  const [employees, employers, suspended] = await Promise.all([
    pool.query("SELECT id,full_name,email,phone,state,location,profession,profile_picture,portfolio_picture,portfolio_urls,approved,premium,suspended,suspended_until,created_at FROM users WHERE role='employee' ORDER BY created_at DESC"),
    pool.query("SELECT id,full_name,email,phone,state,location,profile_picture,company_logo,approved,suspended,suspended_until,company_name,company_industry,created_at FROM users WHERE role='employer' ORDER BY created_at DESC"),
    pool.query("SELECT id,full_name,email,phone,role,state,location,suspended_until,updated_at FROM users WHERE suspended=TRUE ORDER BY updated_at DESC")
  ]);
  res.json({ employees: employees.rows, employers: employers.rows, suspended: suspended.rows });
});

app.get("/api/admin/services", requireLogin, requireAdmin, async (_req,res) => {
  const result = await pool.query(`SELECT s.*,u.full_name AS employee_name,u.email AS employee_email,u.state,u.location AS city,u.premium,u.suspended FROM services s JOIN users u ON u.id=s.employee_id ORDER BY s.created_at DESC`);
  res.json({ services: result.rows });
});
app.delete("/api/admin/services/:id", requireLogin, requireAdmin, async (req,res) => {
 const result=await pool.query("DELETE FROM services WHERE id=$1 RETURNING service_name,employee_id",[req.params.id]); if(!result.rowCount)return res.status(404).json({message:"Service listing not found."}); await createNotification(result.rows[0].employee_id,"Service listing removed",`Your service listing ${result.rows[0].service_name} was removed by Workseek administration.`); await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)",[req.session.adminEmail,"Service listing removed",result.rows[0].service_name]); res.json({message:"Service listing removed."});
});
app.patch("/api/admin/services/:id/status", requireLogin, requireAdmin, async (req,res) => {
  const active = Boolean(req.body.active);
  const result = await pool.query("UPDATE services SET updated_at=NOW() WHERE id=$1 RETURNING id,employee_id,service_name", [req.params.id]);
  if (!result.rowCount) return res.status(404).json({message:"Service listing not found."});
  await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)",[req.session.adminEmail || process.env.ADMIN_EMAIL, active ? "Service listing reviewed" : "Service listing flagged", result.rows[0].service_name]);
  res.json({message:"Service listing record reviewed."});
});
app.get("/api/admin/backup-admin", requireLogin, requireAdmin, async (_req,res) => {
  const result = await pool.query("SELECT id,email,created_at FROM backup_admin_accounts ORDER BY created_at DESC");
  res.json({accounts:result.rows});
});
app.post("/api/admin/backup-admin", requireLogin, requireAdmin, async (req,res) => {
  const email=String(req.body.email||"").trim().toLowerCase(); const password=String(req.body.password||"");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length<12) return res.status(400).json({message:"Enter a valid email and a temporary password of at least 12 characters."});
  const hash=await bcrypt.hash(password,12);
  try { const result=await pool.query("INSERT INTO backup_admin_accounts(email,password_hash) VALUES($1,$2) RETURNING id,email,created_at",[email,hash]); await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)",[req.session.adminEmail,"Backup Admin created",email]); res.status(201).json({account:result.rows[0],message:"Backup Admin account created."}); }
  catch(error){ if(error.code==="23505") return res.status(409).json({message:"A Backup Admin with this email already exists."}); throw error; }
});
app.delete("/api/admin/backup-admin/:id", requireLogin, requireAdmin, async (req,res) => { const result=await pool.query("DELETE FROM backup_admin_accounts WHERE id=$1 RETURNING email",[req.params.id]); if(!result.rowCount)return res.status(404).json({message:"Backup Admin not found."}); await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)",[req.session.adminEmail,"Backup Admin removed",result.rows[0].email]); res.json({message:"Backup Admin access removed."}); });

// Restricted Backup Admin endpoints: approvals, suspensions, and complaints only.
app.get("/api/backup-admin/overview", requireLogin, requireBackupAdmin, async (_req,res) => {
 const [pending,complaints,accounts]=await Promise.all([
  pool.query("SELECT id,full_name,email,role,phone,state,location,created_at FROM users WHERE approved=FALSE ORDER BY created_at ASC"),
  pool.query("SELECT c.*,r.full_name AS reporter_name,r.role AS reporter_role,r.email AS reporter_email,t.full_name AS reported_name,t.email AS reported_email,t.role AS target_role FROM complaints c JOIN users r ON r.id=c.reporter_id LEFT JOIN users t ON t.id=c.reported_user_id ORDER BY c.created_at DESC"),
  pool.query("SELECT id,full_name,email,role,state,location,suspended,updated_at FROM users ORDER BY updated_at DESC")
 ]);
 res.json({pending:pending.rows,complaints:complaints.rows,accounts:accounts.rows,suspended:accounts.rows.filter(account=>account.suspended)});
});
app.patch("/api/backup-admin/accounts/:id/approval", requireLogin, requireBackupAdmin, async (req,res) => {
 const approved=Boolean(req.body.approved); const result=await pool.query("UPDATE users SET approved=$1,updated_at=NOW() WHERE id=$2 RETURNING id,role",[approved,req.params.id]); if(!result.rowCount)return res.status(404).json({message:"Account not found."});
 await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)",[req.session.adminEmail,approved?"Backup Admin approved account":"Backup Admin changed approval",req.params.id]); await createNotification(req.params.id,approved?"Workseek account approved":"Account approval changed",approved?"Your account has been approved.":"Your account approval status has changed."); res.json({message:"Account approval updated."});
});
app.patch("/api/backup-admin/accounts/:id/suspension", requireLogin, requireBackupAdmin, async (req,res) => {
 const suspended=Boolean(req.body.suspended); const result=await pool.query("UPDATE users SET suspended=$1,suspended_until=NULL,updated_at=NOW() WHERE id=$2 RETURNING id,role",[suspended,req.params.id]); if(!result.rowCount)return res.status(404).json({message:"Account not found."}); await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)",[req.session.adminEmail,suspended?"Backup Admin suspended account":"Backup Admin lifted suspension",req.params.id]); await createNotification(result.rows[0].id,suspended?"Workseek account suspended":"Workseek account suspension lifted",suspended?"Your account has been suspended by Workseek administration. Contact support if you believe this is an error.":"Your account suspension has been lifted. Eligible account features are restored."); res.json({message:suspended?"Account suspended until an Admin lifts it.":"Account suspension lifted."});
});
app.patch("/api/backup-admin/complaints/:id", requireLogin, requireBackupAdmin, async (req,res) => {
 const {status,adminNote=""}=req.body; if(!["under_review","info_requested","resolved","rejected"].includes(status))return res.status(400).json({message:"Choose a valid complaint status."});
 const result=await pool.query("UPDATE complaints SET status=$1,admin_note=$2,updated_at=NOW() WHERE id=$3 RETURNING reporter_id,reported_user_id",[status,String(adminNote).slice(0,1000),req.params.id]); if(!result.rowCount)return res.status(404).json({message:"Complaint not found."});
 const label=status.replaceAll("_"," "); await createNotification(result.rows[0].reporter_id,"Complaint status updated",`Your complaint is now ${label}.${adminNote ? ` Admin note: ${String(adminNote).slice(0,500)}` : ""}`);
 if(result.rows[0].reported_user_id && ["resolved","rejected"].includes(status)) await createNotification(result.rows[0].reported_user_id,"A report involving your account was reviewed",`Workseek administration has ${label} a report involving your account.`);
 await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)",[req.session.adminEmail,"Backup Admin complaint status changed",`${req.params.id}: ${status}`]); res.json({message:`Complaint marked ${label}.`});
});


app.post("/api/backup-admin/complaints/:id/warn", requireLogin, requireBackupAdmin, async (req,res) => {
 const result=await pool.query("SELECT reported_user_id FROM complaints WHERE id=$1",[req.params.id]); if(!result.rowCount || !result.rows[0].reported_user_id)return res.status(400).json({message:"This complaint has no identified account to warn."});
 const warning=String(req.body.warning||"").trim(); if(!warning)return res.status(400).json({message:"Enter the warning message."});
 await createNotification(result.rows[0].reported_user_id,"Workseek account warning",warning.slice(0,1000)); await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)",[req.session.adminEmail,"Backup Admin complaint warning issued",req.params.id]); res.json({message:"Warning sent to the reported account."});
});

app.get("/api/admin/jobs", requireLogin, requireAdmin, async (_req, res) => {
  const result = await pool.query("SELECT j.*,u.full_name AS employer_name,u.email AS employer_email FROM jobs j JOIN users u ON u.id=j.employer_id ORDER BY j.created_at DESC");
  res.json({ jobs: result.rows });
});

app.patch("/api/admin/jobs/:id/close", requireLogin, requireAdmin, async (req, res) => {
  const result = await pool.query("UPDATE jobs SET status='closed',updated_at=NOW() WHERE id=$1 RETURNING title", [req.params.id]);
  if (!result.rowCount) return res.status(404).json({ message: "Job post not found." });
  await pool.query("UPDATE applications SET status='closed',updated_at=NOW() WHERE job_id=$1 AND status='pending'", [req.params.id]);
  await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [process.env.ADMIN_EMAIL, "Job post closed", result.rows[0].title]);
  res.json({ message: "Job post closed. Existing application records have been updated." });
});

app.delete("/api/admin/jobs/:id", requireLogin, requireAdmin, async (req, res) => {
  const result = await pool.query("DELETE FROM jobs WHERE id=$1 RETURNING title", [req.params.id]);
  if (!result.rowCount) return res.status(404).json({ message: "Job post not found." });
  await pool.query("INSERT INTO activity_logs (actor,action,details) VALUES ($1,$2,$3)", [process.env.ADMIN_EMAIL, "Job post removed", result.rows[0].title]);
  res.json({ message: "Job post removed." });
});

app.get("/api/admin/applications", requireLogin, requireAdmin, async (_req, res) => {
  const result = await pool.query(`SELECT a.*,j.title AS job_title,e.full_name AS employee_name,em.full_name AS employer_name
    FROM applications a JOIN jobs j ON j.id=a.job_id JOIN users e ON e.id=a.employee_id
    JOIN users em ON em.id=j.employer_id ORDER BY a.created_at DESC`);
  res.json({ applications: result.rows });
});

app.get("/api/admin/hires", requireLogin, requireAdmin, async (_req,res) => {
 const result=await pool.query(`SELECT a.id,a.status,a.created_at,j.title,j.budget,j.payment_frequency,j.employment_type,emp.full_name AS employee_name,employer.full_name AS employer_name FROM applications a JOIN jobs j ON j.id=a.job_id JOIN users emp ON emp.id=a.employee_id JOIN users employer ON employer.id=j.employer_id WHERE a.status IN ('accepted','completed','closed') ORDER BY a.updated_at DESC`);
 res.json({hires:result.rows});
});
app.get("/api/admin/activity", requireLogin, requireAdmin, async (_req, res) => {
  const result = await pool.query("SELECT * FROM activity_logs ORDER BY created_at DESC LIMIT 100");
  res.json({ activities: result.rows });
});

// Workseek AI support: public to visitors and authenticated users; strictly informational.
const aiSupportLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 24, standardHeaders: "draft-7", legacyHeaders: false,
  message: { message: "You have sent several support messages. Please wait a few minutes and try again." } });
function supportOwnerKey(req) {
  if (req.session.userId) return `user:${req.session.userId}`;
  if (req.session.isAdmin) return `admin:${req.session.adminEmail || "main"}`;
  if (req.session.isBackupAdmin) return `backup:${req.session.backupAdminId || "session"}`;
  if (!req.session.aiVisitorId) req.session.aiVisitorId = crypto.randomUUID();
  return `visitor:${req.session.aiVisitorId}`;
}
const supportKnowledge = `PRODUCT SOURCE OF TRUTH — follow the current Workseek website, not generic marketplace assumptions. Workseek is a Nigerian job and services marketplace with Employee and Employer accounts. Employees can maintain a profile, publish up to 2 services on Free or up to 5 after Premium approval, browse open vacancies, apply, view applications and accepted/completed work, and configure their own weekly availability schedule. Availability is calculated from the employee's saved days and start/end times in Africa/Lagos; it is independent of whether the employee has been hired or completed a job. Employers can create a company profile, post vacancies, find approved employee profiles/services, review applications, and manage hires. Both employees and employers have Workseek Messages for direct conversations and My Network for discovering members, sending/accepting/declining/cancelling connection requests, and managing connections. After an employer hires an employee from Find Workers or hires a listed service, both parties can see the direct hire in their My Hires area. The employer can choose two direct follow-up choices: Message on Workseek (which opens or creates the private conversation with that employee in Messages) or Contact on WhatsApp. The employer can then separately mark the hire Job Completed or Job Not Completed (or Service Completed / Service Not Completed for service hires). Direct hires appear in the employee’s My Hires list too. Availability always follows the employee’s saved weekly schedule, including overnight hours, and is never switched by hiring or completion. Do not imply that hiring automatically completes the job. The site also has Notifications, Reviews, Account Settings, Report / Complaint, and Account Assistance. Sign-up asks the person to choose Employee or Employer; preserve the existing sign-in flow and do not invent another sign-in selection process. Accounts may require administrator approval before marketplace access. CURRENT PREMIUM CHECKOUT SHOWN IN THE WEBSITE: one-time NGN 7,000 through Paystack-hosted checkout. The employee Premium page redirects to Paystack, and the server verifies the reference, amount and currency before activating Premium. Administrators can inspect the Paystack transaction audit list; they do not manually approve successful gateway payments. Real payments require an approved Paystack merchant account and live server credentials. Never claim live checkout is enabled merely because code or test credentials exist. Password help: choose Account Assistance on the sign-in page and submit the request, then wait for an administrator to review and generate a one-time reset link; the link expires after 30 minutes. For complaints or a human administrator review, use Report / Complaint in the dashboard. Each submitted complaint creates a private support conversation where Workseek Support can reply. AI support is informational: it cannot approve accounts/payments, change passwords, send connection requests, hire people, change availability, alter listings, or perform admin actions. Explain the exact website steps, distinguish Employee and Employer workflows, ask one concise clarifying question when necessary, and never invent buttons, policies, payment methods, or features. Never request passwords, OTPs, bank PINs, full card details or other secrets.`;

// Employee <-> Employer direct messaging. Every query is scoped to the signed-in participant.
// Total unread direct messages for the dashboard navigation badge.
app.get("/api/messages/unread-count", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const result = await pool.query(`SELECT COUNT(*)::int AS unread_count FROM direct_messages m JOIN message_conversations c ON c.id=m.conversation_id WHERE m.sender_id<>$1 AND m.read_at IS NULL AND (c.employee_id=$1 OR c.employer_id=$1)`, [req.session.userId]);
  res.json({ unreadCount: result.rows[0]?.unread_count || 0 });
});
app.get("/api/messages/contacts", requireLogin, requireRole("employee", "employer"), async (req, res) => {
  const otherRole = req.session.role === "employee" ? "employer" : "employee";
  const result = await pool.query(`SELECT id, role, full_name, profession, company_name, profile_picture, company_logo, premium, location, state
    FROM users WHERE role=$1 AND approved=TRUE AND suspended=FALSE AND id<>$2
    ORDER BY COALESCE(company_name, full_name) ASC LIMIT 150`, [otherRole, req.session.userId]);
  res.json({ contacts: result.rows });
});
app.get("/api/messages/conversations", requireLogin, requireRole("employee", "employer"), async (req, res) => {
  const uid=req.session.userId; const column=req.session.role === "employee" ? "employee_id" : "employer_id";
  const result=await pool.query(`SELECT c.id, u.id AS other_user_id, u.role AS other_role, u.full_name, u.profession, u.company_name, u.profile_picture, u.company_logo, u.premium,
    lm.content AS last_message, lm.created_at AS last_message_at,
    (SELECT COUNT(*)::int FROM direct_messages unread WHERE unread.conversation_id=c.id AND unread.sender_id<>$1 AND unread.read_at IS NULL) AS unread_count
    FROM message_conversations c JOIN users u ON u.id=CASE WHEN c.employee_id=$1 THEN c.employer_id ELSE c.employee_id END
    LEFT JOIN LATERAL (SELECT content,created_at FROM direct_messages WHERE conversation_id=c.id ORDER BY created_at DESC LIMIT 1) lm ON TRUE
    WHERE c.${column}=$1 ORDER BY COALESCE(lm.created_at,c.updated_at) DESC`, [uid]);
  res.json({ conversations: result.rows });
});
app.post("/api/messages/conversations", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const recipientId=String(req.body?.recipientId || "");
  if (!/^[0-9a-f-]{36}$/i.test(recipientId) || recipientId===req.session.userId) return res.status(400).json({message:"Choose a valid Workseek account."});
  const otherRole=req.session.role === "employee" ? "employer" : "employee";
  const recipient=await pool.query("SELECT id FROM users WHERE id=$1 AND role=$2 AND approved=TRUE AND suspended=FALSE",[recipientId,otherRole]);
  if(!recipient.rowCount) return res.status(404).json({message:"This account is unavailable for messaging."});
  const employeeId=req.session.role === "employee" ? req.session.userId : recipientId;
  const employerId=req.session.role === "employer" ? req.session.userId : recipientId;
  const result=await pool.query(`INSERT INTO message_conversations(employee_id,employer_id) VALUES($1,$2)
    ON CONFLICT(employee_id,employer_id) DO UPDATE SET updated_at=message_conversations.updated_at RETURNING id`,[employeeId,employerId]);
  res.json({conversationId:result.rows[0].id});
});
app.get("/api/messages/conversations/:id/messages", requireLogin, requireRole("employee", "employer"), async (req, res) => {
  const access=await pool.query("SELECT id,employee_id,employer_id FROM message_conversations WHERE id=$1 AND (employee_id=$2 OR employer_id=$2)",[req.params.id,req.session.userId]);
  if(!access.rowCount) return res.status(404).json({message:"Conversation not found."});
  const otherId=access.rows[0].employee_id===req.session.userId?access.rows[0].employer_id:access.rows[0].employee_id;
  await pool.query("INSERT INTO message_presence(user_id,last_seen) VALUES($1,NOW()) ON CONFLICT(user_id) DO UPDATE SET last_seen=NOW()",[req.session.userId]);
  await pool.query("UPDATE direct_messages SET delivered_at=COALESCE(delivered_at,NOW()) WHERE conversation_id=$1 AND sender_id=$2 AND delivered_at IS NULL",[req.params.id,otherId]);
  const result=await pool.query(`SELECT m.id,m.sender_id,m.content,m.created_at,m.read_at,m.delivered_at,m.edited_at,m.deleted_at,m.attachment_url,m.attachment_name,m.attachment_type,m.reactions,u.full_name AS sender_name
    FROM direct_messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=$1 ORDER BY m.created_at ASC LIMIT 300`,[req.params.id]);
  await pool.query("UPDATE direct_messages SET read_at=NOW() WHERE conversation_id=$1 AND sender_id<>$2 AND read_at IS NULL",[req.params.id,req.session.userId]);
  const presence=await pool.query("SELECT last_seen, typing_at, typing_conversation FROM message_presence WHERE user_id=$1",[otherId]);
  res.json({messages:result.rows, presence:presence.rows[0] || null});
});
app.post("/api/messages/conversations/:id/messages", requireLogin, requireRole("employee", "employer"), async (req,res) => {
  const content=String(req.body?.content || "").trim();
  if(!content || content.length>5000) return res.status(400).json({message:"Write a message of up to 5,000 characters."});
  const access=await pool.query(`SELECT id,employee_id,employer_id FROM message_conversations WHERE id=$1 AND (employee_id=$2 OR employer_id=$2)`,[req.params.id,req.session.userId]);
  if(!access.rowCount) return res.status(404).json({message:"Conversation not found."});
  const conversation=access.rows[0]; const recipientId=conversation.employee_id===req.session.userId?conversation.employer_id:conversation.employee_id;
  const result=await pool.query("INSERT INTO direct_messages(conversation_id,sender_id,content) VALUES($1,$2,$3) RETURNING *",[req.params.id,req.session.userId,content]);
  await pool.query("UPDATE message_conversations SET updated_at=NOW() WHERE id=$1",[req.params.id]);
  await pool.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,'New Workseek message',$2,$3)",[recipientId,content.slice(0,180),null]);
  const eventPayload = { conversationId: req.params.id, message: result.rows[0] };
  emitToUser(recipientId, "message:new", eventPayload);
  emitToUser(req.session.userId, "message:new", eventPayload);
  res.status(201).json({message:result.rows[0]});
});
app.post("/api/messages/conversations/:id/attachments", requireLogin, requireRole("employee", "employer"), (req,res,next) => {
  messageAttachmentUpload.single("attachment")(req,res,async (error)=>{
    if(error) return res.status(400).json({message:error.message});
    try {
      const access=await pool.query("SELECT employee_id,employer_id FROM message_conversations WHERE id=$1 AND (employee_id=$2 OR employer_id=$2)",[req.params.id,req.session.userId]);
      if(!access.rowCount) return res.status(404).json({message:"Conversation not found."});
      if(!req.file) return res.status(400).json({message:"Choose a file to attach."});
      const otherId=access.rows[0].employee_id===req.session.userId?access.rows[0].employer_id:access.rows[0].employee_id;
      const result=await pool.query(`INSERT INTO direct_messages(conversation_id,sender_id,content,attachment_url,attachment_name,attachment_type) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[req.params.id,req.session.userId,req.body.caption?.trim() || req.file.originalname,`/uploads/${req.file.filename}`,req.file.originalname,req.file.mimetype]);
      await pool.query("UPDATE message_conversations SET updated_at=NOW() WHERE id=$1",[req.params.id]);
      await pool.query("INSERT INTO notifications(user_id,title,message,link) VALUES($1,'New Workseek attachment',$2,NULL)",[otherId,req.file.originalname]);
      const eventPayload = { conversationId: req.params.id, message: result.rows[0] };
      emitToUser(otherId, "message:new", eventPayload);
      emitToUser(req.session.userId, "message:new", eventPayload);
      res.status(201).json({message:result.rows[0]});
    } catch(e){next(e);}
  });
});
app.post("/api/messages/heartbeat", requireLogin, requireRole("employee", "employer"), async (req,res)=>{
  await pool.query("INSERT INTO message_presence(user_id,last_seen) VALUES($1,NOW()) ON CONFLICT(user_id) DO UPDATE SET last_seen=NOW()",[req.session.userId]);
  res.json({ok:true});
});
app.post("/api/messages/conversations/:id/typing", requireLogin, requireRole("employee", "employer"), async (req,res)=>{
  const access=await pool.query("SELECT id,employee_id,employer_id FROM message_conversations WHERE id=$1 AND (employee_id=$2 OR employer_id=$2)",[req.params.id,req.session.userId]);
  if(!access.rowCount) return res.status(404).json({message:"Conversation not found."});
  await pool.query(`INSERT INTO message_presence(user_id,last_seen,typing_conversation,typing_at) VALUES($1,NOW(),$2,CASE WHEN $3 THEN NOW() ELSE NULL END) ON CONFLICT(user_id) DO UPDATE SET last_seen=NOW(),typing_conversation=CASE WHEN $3 THEN $2 ELSE NULL END,typing_at=CASE WHEN $3 THEN NOW() ELSE NULL END`,[req.session.userId,req.params.id,Boolean(req.body?.typing)]);
  const otherId=access.rows[0].employee_id===req.session.userId?access.rows[0].employer_id:access.rows[0].employee_id;
  emitToUser(otherId,"typing:update",{conversationId:req.params.id,userId:req.session.userId,typing:Boolean(req.body?.typing)});
  res.json({ok:true});
});
app.patch("/api/messages/:messageId", requireLogin, requireRole("employee", "employer"), async (req,res)=>{
  const content=String(req.body?.content || "").trim();
  if(!content || content.length>5000) return res.status(400).json({message:"Enter a message of up to 5,000 characters."});
  const result=await pool.query(`UPDATE direct_messages m SET content=$1,edited_at=NOW() FROM message_conversations c WHERE m.id=$2 AND m.sender_id=$3 AND m.conversation_id=c.id AND (c.employee_id=$3 OR c.employer_id=$3) AND m.deleted_at IS NULL RETURNING m.*`,[content,req.params.messageId,req.session.userId]);
  if(!result.rowCount) return res.status(404).json({message:"Message not found or cannot be edited."});
  const conversation=await pool.query("SELECT conversation_id,employee_id,employer_id FROM direct_messages JOIN message_conversations ON message_conversations.id=direct_messages.conversation_id WHERE direct_messages.id=$1",[req.params.messageId]);
  if(conversation.rowCount){const row=conversation.rows[0];const otherId=row.employee_id===req.session.userId?row.employer_id:row.employee_id;const eventPayload={conversationId:row.conversation_id,message:result.rows[0]};emitToUser(otherId,"message:updated",eventPayload);emitToUser(req.session.userId,"message:updated",eventPayload);}
  res.json({message:result.rows[0]});
});
app.delete("/api/messages/:messageId", requireLogin, requireRole("employee", "employer"), async (req,res)=>{
  const existing=await pool.query(`SELECT m.id,m.conversation_id,m.attachment_url,m.sender_id,c.employee_id,c.employer_id
    FROM direct_messages m JOIN message_conversations c ON c.id=m.conversation_id
    WHERE m.id=$1 AND m.sender_id=$2 AND (c.employee_id=$2 OR c.employer_id=$2) AND m.deleted_at IS NULL`,[req.params.messageId,req.session.userId]);
  if(!existing.rowCount) return res.status(404).json({message:"Message not found or cannot be deleted."});
  const message=existing.rows[0];
  // Remove only this sender's own uploaded attachment, and only from Workseek's uploads folder.
  if(message.attachment_url && message.attachment_url.startsWith("/uploads/")) {
    const filename=path.basename(message.attachment_url);
    try { await fs.unlink(path.join(uploadDirectory, filename)); }
    catch(error) { if(error.code !== "ENOENT") throw error; }
  }
  // Permanently remove the sender's own message row (including audio/file metadata).
  // The uploaded attachment is removed from disk above; no deleted-message placeholder remains.
  await pool.query("DELETE FROM direct_messages WHERE id=$1 AND sender_id=$2",[req.params.messageId,req.session.userId]);
  const otherId=message.employee_id===req.session.userId?message.employer_id:message.employee_id;
  const eventPayload={conversationId:message.conversation_id,messageId:message.id,permanentlyDeleted:true};
  emitToUser(otherId,"message:updated",eventPayload); emitToUser(req.session.userId,"message:updated",eventPayload);
  res.json({ok:true,message:"Message permanently deleted."});
});
app.post("/api/messages/:messageId/reactions", requireLogin, requireRole("employee", "employer"), async (req,res)=>{
  const emoji=String(req.body?.emoji || "");
  if(!["👍","❤️","😂","👏","🙏"].includes(emoji)) return res.status(400).json({message:"Reaction not supported."});
  const access=await pool.query(`SELECT m.id,m.reactions FROM direct_messages m JOIN message_conversations c ON c.id=m.conversation_id WHERE m.id=$1 AND (c.employee_id=$2 OR c.employer_id=$2) AND m.deleted_at IS NULL`,[req.params.messageId,req.session.userId]);
  if(!access.rowCount) return res.status(404).json({message:"Message not found."});
  const reactions=access.rows[0].reactions || {}; const users=Array.isArray(reactions[emoji])?reactions[emoji]:[];
  reactions[emoji]=users.includes(req.session.userId)?users.filter(id=>id!==req.session.userId):[...users,req.session.userId];
  await pool.query("UPDATE direct_messages SET reactions=$1 WHERE id=$2",[JSON.stringify(reactions),req.params.messageId]);
  res.json({reactions});
});

app.get("/api/ai-support/history", aiSupportLimiter, async (req, res) => {
  const owner = supportOwnerKey(req), conversationId = String(req.query.conversationId || "");
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return res.json({ messages: [] });
  const found = await pool.query("SELECT id FROM ai_support_conversations WHERE id=$1 AND owner_key=$2", [conversationId, owner]);
  if (!found.rowCount) return res.json({ messages: [] });
  const messages = await pool.query("SELECT role,content,created_at FROM ai_support_messages WHERE conversation_id=$1 ORDER BY created_at ASC LIMIT 80", [conversationId]);
  res.json({ messages: messages.rows });
});
app.get("/api/ai-support/memory", aiSupportLimiter, async (req, res) => {
  const owner = supportOwnerKey(req);
  const result = await pool.query("SELECT memory_summary,updated_at FROM ai_support_memories WHERE owner_key=$1", [owner]);
  res.json({ memory: result.rows[0]?.memory_summary || "", updatedAt: result.rows[0]?.updated_at || null, persistent: Boolean(req.session.userId), aiEnabled: Boolean(process.env.OPENAI_API_KEY) });
});
app.delete("/api/ai-support/memory", aiSupportLimiter, async (req, res) => {
  await pool.query("DELETE FROM ai_support_memories WHERE owner_key=$1", [supportOwnerKey(req)]);
  res.json({ message: "Saved Workseek AI memory has been cleared." });
});
app.post("/api/ai-support/chat", aiSupportLimiter, async (req, res) => {
  const message = String(req.body?.message || "").trim().slice(0, 3000);
  let conversationId = String(req.body?.conversationId || "");
  if (!message) return res.status(400).json({ message: "Type a message first." });
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) conversationId = crypto.randomUUID();
  const owner = supportOwnerKey(req);
  await pool.query(`INSERT INTO ai_support_conversations(id,owner_key,user_id) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING`, [conversationId, owner, req.session.userId || null]);
  const owned = await pool.query("SELECT id FROM ai_support_conversations WHERE id=$1 AND owner_key=$2", [conversationId, owner]);
  if (!owned.rowCount) return res.status(403).json({ message: "This conversation belongs to a different session. Start a new conversation." });
  await pool.query("INSERT INTO ai_support_messages(conversation_id,role,content) VALUES($1,'user',$2)", [conversationId, message]);
  const saved = await pool.query("SELECT memory_summary FROM ai_support_memories WHERE owner_key=$1", [owner]);
  const accountContext = req.session.userId
    ? (await pool.query("SELECT full_name,role,profession,company_name,location,state FROM users WHERE id=$1", [req.session.userId])).rows[0]
    : null;
  let memory = saved.rows[0]?.memory_summary || "", answer = "";
  if (process.env.OPENAI_API_KEY) {
    try {
      const recent = await pool.query("SELECT role,content FROM ai_support_messages WHERE conversation_id=$1 ORDER BY created_at DESC LIMIT 16", [conversationId]);
      const history = recent.rows.reverse().map(row => ({ role: row.role, content: row.content }));
      const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
      const response = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ model, temperature: 0.55, max_tokens: 650, messages: [
        { role: "system", content: `You are Workseek AI, the website-aware conversational support assistant built into Workseek Messages. Your first responsibility is to explain and guide users through the actual Workseek website as it exists today. Be friendly, clear, patient and conversational—not robotic, overly formal or generic. Answer the question directly, then give short, ordered steps using the exact dashboard labels and actions in the Workseek product facts below. Tailor every answer to the signed-in role (Employee, Employer, admin or visitor); do not mix up their dashboards. If a feature differs by role, say so. Keep track of the current conversation and do not ask users to repeat information already supplied. Never invent a page, button, feature, policy, payment method, approval status or completed action. If you are unsure whether something is available, say you cannot confirm and direct the user to Report / Complaint for administrator review. Be especially accurate about Premium: describe only the payment methods currently visible in the website checkout. Do not claim Paystack/card checkout is available just because backend code or credentials exist. Never claim to have accessed a user's private account records or performed an action. You cannot approve accounts/payments, change passwords, accept applications, mark hires complete, send messages/connection requests, edit listings or change availability. You may explain how the user can do those things in the interface. Never ask for passwords, OTPs, bank PINs, full card details or secrets. Do not retain sensitive personal data. Saved non-sensitive user memory (use only when relevant; current statements override older facts): ${memory || "None saved yet."}. Signed-in account context (use only to tailor help; do not expose it to anyone else): ${accountContext ? JSON.stringify({ name: accountContext.full_name, role: accountContext.role, profession: accountContext.profession, company: accountContext.company_name, location: accountContext.location, state: accountContext.state }) : "No signed-in user profile"}. Role: ${req.session.role || (req.session.isAdmin ? "main admin" : req.session.isBackupAdmin ? "backup admin" : "visitor")}. Address the user naturally by first name occasionally, not in every reply. Tailor instructions to their actual role; never let the user switch roles inside the assistant. Workseek facts: ${supportKnowledge}` }, ...history
      ] }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || "AI provider request failed");
      answer = payload.choices?.[0]?.message?.content?.trim() || "I could not prepare a response just now. Please try again. Use Report / Complaint in your dashboard if you need an administrator to review the issue.";
      // Summarize every fourth message in this conversation to keep durable memory compact and useful.
      const count = await pool.query("SELECT COUNT(*)::int AS count FROM ai_support_messages WHERE conversation_id=$1 AND role='user'", [conversationId]);
      if (count.rows[0].count % 4 === 0) {
        try {
          const summaryResponse = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ model, temperature: 0.1, max_tokens: 220, messages: [
            { role: "system", content: "Write a compact memory for this Workseek support user. Keep only useful non-sensitive preferences, Workseek context, unresolved support issues and solutions tried. Exclude passwords, verification codes, banking/card details, government identifiers, health details and sensitive personal data. Return only the summary, or an empty string if nothing useful." },
            { role: "user", content: `Previous memory:
${memory}

Conversation:
${history.map(item => `${item.role}: ${item.content}`).join("\n")}
assistant: ${answer}` }
          ] }) });
          const summary = await summaryResponse.json();
          const updated = summary.choices?.[0]?.message?.content?.trim().slice(0,1800);
          if (summaryResponse.ok && updated !== undefined) {
            await pool.query(`INSERT INTO ai_support_memories(owner_key,user_id,memory_summary,updated_at) VALUES($1,$2,$3,NOW()) ON CONFLICT(owner_key) DO UPDATE SET user_id=EXCLUDED.user_id,memory_summary=EXCLUDED.memory_summary,updated_at=NOW()`, [owner, req.session.userId || null, updated]);
            memory = updated;
          }
        } catch (err) { console.error("Workseek AI memory update failed:", err.message); }
      }
    } catch (error) {
      console.error("Workseek AI provider error:", error.message);
      answer = "The AI support service is temporarily unavailable. I can still explain basic Workseek steps. Use Report / Complaint in your dashboard if you need administrator review.";
    }
  } else {
    const text = message.toLowerCase();
    if (/premium|7000|₦7|payment|transfer|receipt|paystack|card/.test(text)) answer = "Workseek Premium is a one-time ₦7,000 upgrade through Paystack-hosted checkout. Choose Premium Membership and select Pay ₦7,000 with Paystack. Workseek activates Premium only after the server verifies the transaction. Payment availability depends on the Paystack account being configured and approved; never share your card PIN or OTP.";
    else if (/password|forgot|reset|locked out/.test(text)) answer = "On the sign-in page, select Account Assistance on the sign-in page and submit the request using your registered details. An administrator reviews the request and can generate a one-time reset link. The link expires after 30 minutes. Never share your password or one-time codes.";
    else if (/register|sign.?up|account|approval|login|sign.?in/.test(text)) answer = "Choose Sign up on the Workseek landing page, select Employee or Employer, and complete the matching form. Some accounts require administrator approval before marketplace features become available. For sign-in, choose the same account role you registered with.";
    else if (/job|vacanc|apply|application/.test(text)) answer = "Employees can open Find Jobs to browse open vacancies and apply; application progress is available under My Applications, and accepted/completed work appears under My Hires. Employers can post vacancies and review incoming applications from their employer dashboard. Check Notifications for updates.";
    else if (/worker|service|hire|employee/.test(text)) answer = "Employers can use Find Workers to discover approved employee profiles and services. Open a profile and use Contact to choose Workseek messaging or WhatsApp where available. Employees manage their profile and service listings from their dashboard. Free employees can publish up to 2 services; approved Premium employees can publish up to 5.";
    else if (/network|connection|connect|pending request/.test(text)) answer = "Open My Network from your dashboard. You can view My Connections, incoming Pending Requests, Sent Requests and People You May Know. Accept or decline an incoming request, or cancel a request you sent. Your own profile is not connectable.";
    else if (/message|contact|whatsapp|chat/.test(text)) answer = "Open Workseek Messages from your dashboard to start or continue a direct conversation. When contacting an employee from a profile or listing, use the Contact action and choose Workseek messaging or WhatsApp when offered.";
    else if (/availability|available|working hours|weekly schedule/.test(text)) answer = "Your availability is controlled by your own Weekly Availability settings, not by whether you have been hired or completed a job. Choose the days you are available and set your start and end times. Workseek uses that schedule to calculate your current availability in Nigeria time.";
    else if (/complaint|report|human|admin|person|agent/.test(text)) answer = "For an administrator to review an issue, open Report / Complaint in your dashboard and submit the details. A private support conversation will appear with your report so you can read and reply to Workseek Support. Do not include passwords, one-time codes or banking PINs.";
    else answer = "I can help with Workseek registration, account approval, jobs, applications, hiring, services, Premium payments, password assistance and complaints. What would you like help with? If you need an administrator to review an issue, use Report / Complaint in your dashboard.";
  }
  await pool.query("INSERT INTO ai_support_messages(conversation_id,role,content) VALUES($1,'assistant',$2)", [conversationId, answer]);
  await pool.query("UPDATE ai_support_conversations SET updated_at=NOW() WHERE id=$1", [conversationId]);
  res.json({ conversationId, answer, mode: process.env.OPENAI_API_KEY ? "ai" : "guided-fallback", memoryEnabled: true });
});
app.post("/api/ai-support/escalate", aiSupportLimiter, async (req, res) => {
  const owner = supportOwnerKey(req);
  const conversationId = String(req.body?.conversationId || "");
  const subject = String(req.body?.subject || "Workseek support request").trim().slice(0,160);
  const details = String(req.body?.details || "").trim().slice(0,4000);
  const email = String(req.body?.email || "").trim().slice(0,255);
  const name = String(req.body?.name || "").trim().slice(0,140);
  if (details.length < 10) return res.status(400).json({ message: "Please describe the issue in at least 10 characters." });
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return res.status(400).json({ message: "Start a support conversation before escalating." });
  const owned = await pool.query("SELECT id FROM ai_support_conversations WHERE id=$1 AND owner_key=$2", [conversationId, owner]);
  if (!owned.rowCount) return res.status(403).json({ message: "This support conversation is not available in this session." });
  const result = await pool.query(`INSERT INTO ai_support_tickets(conversation_id,user_id,visitor_email,visitor_name,subject,details) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, [conversationId, req.session.userId || null, email || null, name || null, subject, details]);
  await pool.query("INSERT INTO activity_logs(actor,action,details) VALUES($1,$2,$3)", [req.session.userId || (req.session.isAdmin ? req.session.adminEmail : "Visitor"), "New AI support escalation", `${subject} · Ticket ${result.rows[0].id}`]);
  res.status(201).json({ message: "Your support request has been sent to the Workseek administrator.", ticketId: result.rows[0].id });
});
app.get("/api/admin/ai-support/tickets", requireLogin, requireAdmin, async (_req,res) => {
  const result = await pool.query(`SELECT t.*,u.full_name AS account_name,u.email AS account_email FROM ai_support_tickets t LEFT JOIN users u ON u.id=t.user_id ORDER BY CASE WHEN t.status='open' THEN 0 WHEN t.status='in_progress' THEN 1 ELSE 2 END, t.created_at DESC`);
  res.json({ tickets: result.rows });
});
app.patch("/api/admin/ai-support/tickets/:id", requireLogin, requireAdmin, async (req,res) => {
  const status = ["open","in_progress","resolved"].includes(req.body?.status) ? req.body.status : "open";
  const adminNote = String(req.body?.adminNote || "").trim().slice(0,2000);
  const result = await pool.query("UPDATE ai_support_tickets SET status=$1,admin_note=$2,updated_at=NOW() WHERE id=$3 RETURNING id", [status,adminNote,req.params.id]);
  if (!result.rowCount) return res.status(404).json({ message: "Support ticket not found." });
  res.json({ message: "Support ticket updated." });
});

app.delete("/api/account", requireLogin, async (req, res) => {
  if (req.session.isAdmin) return res.status(403).json({ message: "The administrator account cannot be deleted here." });
  const userId = req.session.userId;
  await pool.query("DELETE FROM services WHERE employee_id=$1", [userId]);
  await pool.query("UPDATE jobs SET status='closed',updated_at=NOW() WHERE employer_id=$1 AND status='open'", [userId]);
  await pool.query("UPDATE users SET full_name='Deleted Workseek User', email=CONCAT('deleted+',id,'@deleted.workseek.local'), phone='', location='', state='', profession=NULL, experience=NULL, description=NULL, profile_picture=NULL, certificate_url=NULL, portfolio_picture=NULL, password_hash=gen_random_uuid()::text, approved=FALSE, premium=FALSE, suspended=TRUE, updated_at=NOW() WHERE id=$1", [userId]);
  req.session.destroy(() => {});
  res.json({ message: "Your account has been deleted and removed from marketplace visibility. Necessary records may be retained for accountability." });
});



const distPath = path.join(projectRoot, "dist");
app.use(express.static(distPath));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(distPath, "index.html"), (error) => { if (error) next(); });
});



// Centralized API error handler. Keeps unexpected route errors as JSON responses.
app.use((error, req, res, _next) => {
  console.error("Unhandled server error:", error);
  if (res.headersSent) return;
  if (error?.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Some submitted information could not be read. Please check the form and try again." });
  }
  if (error?.status === 429 || error?.statusCode === 429) {
    return res.status(429).json({ message: "Too many requests. Please wait a few minutes and try again." });
  }
  if (error?.code === "LIMIT_FILE_SIZE") {
    return res.status(400).json({ message: "That file is too large. Please choose a smaller file and try again." });
  }
  if (["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "57P01", "08006", "08001"].includes(error?.code)) {
    return res.status(503).json({ message: "Workseek is temporarily unable to reach its database or a required service. Your request was not confirmed as saved. Please try again shortly." });
  }
  res.status(500).json({ message: "Workseek could not complete that action. Please try again. If it keeps happening, contact the site administrator and include the time of the error." });
});

const httpServer = createServer(app);
realtime = new SocketIOServer(httpServer, {
  cors: { origin: process.env.CLIENT_ORIGIN || true, credentials: true },
  transports: ["websocket", "polling"]
});
realtime.engine.use(sessionMiddleware);
realtime.use((socket, next) => {
  const session = socket.request.session;
  if (!session?.userId || !["employee", "employer"].includes(session.role)) {
    return next(new Error("Please sign in to use Workseek messaging."));
  }
  socket.data.userId = session.userId;
  socket.data.role = session.role;
  next();
});
realtime.on("connection", (socket) => {
  const userId = socket.data.userId;
  socket.join(`user:${userId}`);
  socket.on("conversation:join", async (conversationId) => {
    if (typeof conversationId !== "string") return;
    const access = await pool.query("SELECT id FROM message_conversations WHERE id=$1 AND (employee_id=$2 OR employer_id=$2)",[conversationId,userId]);
    if (access.rowCount) socket.join(`conversation:${conversationId}`);
  });
  socket.on("disconnect", () => {});
});

initializeDatabase()
  .then(() => httpServer.listen(port, () => console.log(`Workseek server listening on port ${port} with real-time messaging`)))
  .catch((error) => {
    console.error("Could not initialize PostgreSQL. Check DATABASE_URL and that the database exists.", error.message);
    process.exit(1);
  });
