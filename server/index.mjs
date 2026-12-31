import './require-env.mjs';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, hasData } from './db.mjs';
import { seedAll } from './seed.mjs';
import { startAutomaticBackups } from './backup.mjs';
import authRoutes from './routes/auth.mjs';
import departmentRoutes from './routes/departments.mjs';
import employeeRoutes from './routes/employees.mjs';
import attendanceRoutes from './routes/attendance.mjs';
import leaveRoutes from './routes/leaves.mjs';
import payrollRoutes from './routes/payroll.mjs';
import dashboardRoutes from './routes/dashboard.mjs';
import userRoutes from './routes/users.mjs';
import holidayRoutes from './routes/holidays.mjs';
import notificationRoutes from './routes/notifications.mjs';
import auditRoutes from './routes/audit.mjs';
import onboardingRoutes from './routes/onboarding.mjs';
import documentRoutes from './routes/documents.mjs';
import emailRoutes from './routes/email.mjs';
import settingsRoutes from './routes/settings.mjs';
import { finishMail } from './mail.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Demo data is seeded only when explicitly enabled (development and tests set this flag).
// A production start on an empty database creates no accounts; bootstrap the first
// administrator with `npm run create-admin`.
function demoSeedingEnabled() {
  return ['1', 'true', 'yes'].includes(String(process.env.SEED_DEMO_DATA || '').trim().toLowerCase());
}

if (!hasData()) {
  if (demoSeedingEnabled()) {
    console.log('No data found and SEED_DEMO_DATA is enabled. Seeding Chakraborty Enterprise demo data...');
    seedAll(db);
  } else {
    console.log(
      'No users found. Demo data was not seeded (SEED_DEMO_DATA is not enabled).\n' +
        'Create the first administrator with: npm run create-admin -- --email you@example.com --name "Your Name"'
    );
  }
}

const app = express();
app.disable('x-powered-by');

// Reverse proxy configuration: trust forwarded client addresses only for an explicitly
// configured proxy hop count (TRUST_PROXY=1) or proxy address/CIDR list (TRUST_PROXY=10.0.0.0/8).
// Leaving it unset keeps req.ip as the direct socket address (spoofed X-Forwarded-For is ignored).
const trustProxySetting = String(process.env.TRUST_PROXY || '').trim();
if (trustProxySetting) {
  let value = trustProxySetting;
  if (/^\d+$/.test(trustProxySetting)) value = Number(trustProxySetting);
  else if (trustProxySetting.toLowerCase() === 'true') value = true;
  app.set('trust proxy', value);
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});

// General API bodies are capped at 100 KB. Upload/import routes that legitimately carry
// larger payloads skip this parser and use their own 10 MB parser after authRequired / requireRole.
const smallJson = express.json({ limit: '100kb' });
const LARGE_BODY_ROUTES = [
  { method: 'POST', pattern: /^\/api\/employees\/import\/?$/ },
  { method: 'POST', pattern: /^\/api\/holidays\/import\/?$/ },
  { method: 'POST', pattern: /^\/api\/employees\/\d+\/documents\/?$/ },
  { method: 'PUT', pattern: /^\/api\/settings\/company\/?$/ },
  { method: 'PATCH', pattern: /^\/api\/employees\/\d+\/photo\/?$/ }
];
app.use((req, res, next) => {
  const pathName = String(req.path || '');
  const isLargeRoute = LARGE_BODY_ROUTES.some(
    (route) => route.method === req.method && route.pattern.test(pathName)
  );
  if (isLargeRoute) return next();
  return smallJson(req, res, next);
});

app.get('/api/health', (req, res) => {
  let dbOk = true;
  try {
    db.prepare('SELECT 1 AS ok').get();
  } catch {
    dbOk = false;
  }
  res.status(dbOk ? 200 : 503).json({ ok: dbOk, service: 'chakraborty-enterprise-portal' });
});

app.use('/api/auth', authRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/holidays', holidayRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/leaves', leaveRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/users', userRoutes);
app.use('/api/onboarding', onboardingRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/email', emailRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api', documentRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

const clientDist = path.resolve(__dirname, '../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.sendFile(path.join(clientDist, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res
      .type('text/plain')
      .send('Chakraborty Enterprise API is running. Start the React client with `npm run dev` or build it with `npm run build`.');
  });
}

app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
});

const PORT = Number(process.env.PORT) || 4000;
const HOST = String(process.env.HOST || '').trim() || undefined;
const server = app.listen(PORT, HOST, (err) => {
  if (err) {
    console.error(`The portal could not start on port ${PORT}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Chakraborty Enterprise API listening on http://localhost:${PORT}`);
  startAutomaticBackups();
});

// Finish the requests in progress, then close the database, so a restart never cuts one off.
let stopping = false;
function shutDown() {
  if (stopping) return;
  stopping = true;
  server.close(async () => {
    await finishMail(5_000);
    db.close();
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutDown);
process.on('SIGINT', shutDown);
