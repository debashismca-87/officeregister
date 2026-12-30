// Email through Resend and SMTP: notifications, invitations, password links and failures.
// Nothing leaves this computer: both providers are small fake servers started here.
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ce-email-'));
const PORT = 4993;
const base = `http://localhost:${PORT}/api`;
const APP_URL = 'https://portal.example.test';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let checks = 0;
let failures = 0;
function check(name, condition, extra) {
  checks += 1;
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${extra === undefined ? '' : ` — ${JSON.stringify(extra)}`}`);
  }
}

// ---------- Fake providers ----------
const mails = [];
const calls = [];
let answers = [];
const resend = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const mail = JSON.parse(body);
    calls.push({ key: req.headers['idempotency-key'], auth: req.headers.authorization, url: req.url });
    const status = answers.shift() || 200;
    if (status === 200) mails.push({ ...mail, to: mail.to[0] });
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(status === 200 ? { id: 'x' } : { message: 'The domain is not verified.' }));
  });
});
const smtpLines = [];
const smtp = net.createServer((socket) => {
  let inData = false;
  let buffer = '';
  socket.on('error', () => {});
  socket.write('220 test\r\n');
  socket.on('data', (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      smtpLines.push(line);
      if (inData) {
        if (line === '.') {
          inData = false;
          socket.write('250 ok\r\n');
        }
      } else if (/^DATA/i.test(line)) {
        inData = true;
        socket.write('354 go\r\n');
      } else if (/^QUIT/i.test(line)) {
        socket.end('221 bye\r\n');
      } else {
        socket.write('250 ok\r\n');
      }
    }
  });
});
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const resendPort = await listen(resend);
const smtpPort = await listen(smtp);

// ---------- Portal ----------
let dbPath;
async function startPortal(name, env) {
  dbPath = path.join(workDir, `${name}.db`);
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: {
      ...process.env, PORT: String(PORT), DB_PATH: dbPath, JWT_SECRET: 'email-test-secret-0123456789abcdef0123',
      SEED_DEMO_DATA: '1', AUTO_BACKUP: 'off', RESEND_API_KEY: '', SMTP_HOST: '', SMTP_USER: '', MAIL_FROM: '', APP_URL: '', ...env
    },
    stdio: 'ignore'
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  for (let i = 0; i < 80; i += 1) {
    if (await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)) {
      return { stop: () => { child.kill(); return exited; } };
    }
    await sleep(150);
  }
  child.kill();
  throw new Error('Test server did not start');
}
async function call(method, uri, token, body, headers = {}) {
  const res = await fetch(`${base}${uri}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const signIn = (email, password) => call('POST', '/auth/login', null, { email, password });
const login = async (email, password) => (await signIn(email, password)).data.token;
async function mailTo(to, subject, from = 0) {
  for (let i = 0; i < 80; i += 1) {
    const found = mails.slice(from).find((m) => m.to === to && m.subject === subject);
    if (found) return found;
    await sleep(100);
  }
  return null;
}
const tokenIn = (mail) => mail?.text.match(/\/reset-password#(\S+)/)?.[1];
const dbRun = (sql, ...params) => {
  const conn = new DatabaseSync(dbPath);
  try {
    return conn.prepare(sql).all(...params);
  } finally {
    conn.close();
  }
};

let portal;
try {
  // ---------- Without email ----------
  portal = await startPortal('off', {});
  let owner = await login('admin@chakraborty.in', 'Admin@123');
  let res = await call('GET', '/auth/options');
  check('without settings the portal says email is off', res.data.email === false, res.data);
  res = await call('POST', '/auth/forgot-password', null, { email: 'priya.sen@chakraborty.in' });
  check('and refuses to promise a reset link', res.status === 503, res);
  res = await call('POST', '/users', owner, { name: 'No Mail', email: 'nomail@test.in', role: 'employee' });
  check('and still needs a typed password for a new login', res.status === 400, res);
  await portal.stop();

  portal = await startPortal('half', { RESEND_API_KEY: 'k', APP_URL });
  owner = await login('admin@chakraborty.in', 'Admin@123');
  res = await call('GET', '/email', owner);
  check('a missing sender address is explained', res.data.enabled === false && res.data.problem.includes('MAIL_FROM'), res.data);
  await portal.stop();

  // ---------- Resend ----------
  portal = await startPortal('resend', {
    RESEND_API_KEY: 'test-key', RESEND_API_URL: `http://127.0.0.1:${resendPort}`,
    MAIL_FROM: 'Portal <portal@example.test>', APP_URL: `${APP_URL}/`
  });
  owner = await login('admin@chakraborty.in', 'Admin@123');
  const hr = await login('hr@chakraborty.in', 'Hr@1234');
  const priya = await login('priya.sen@chakraborty.in', 'Welcome@123');

  res = await call('GET', '/email', hr);
  check('only an owner sees the email settings', res.status === 403, res);
  res = await call('GET', '/email', owner);
  check('the status shows the sender and never the key', res.data.enabled && res.data.provider === 'resend' && !JSON.stringify(res.data).includes('test-key'), res.data);
  res = await call('POST', '/email/test', owner);
  check('a test email arrives', res.status === 200 && mails.at(-1)?.to === 'admin@chakraborty.in' && calls[0].auth === 'Bearer test-key' && calls[0].url === '/emails', res);
  answers = [403];
  res = await call('POST', '/email/test', owner);
  check('a refused test shows the reason', res.status === 502 && res.data.error.includes('not verified'), res);
  check('and the status keeps it', (await call('GET', '/email', owner)).data.lastError.includes('not verified'));

  // Notifications
  const start = new Date();
  start.setDate(start.getDate() + 40);
  while ([0, 6].includes(start.getDay())) start.setDate(start.getDate() + 1);
  const day = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
  answers = [500];
  const before = calls.length;
  res = await call('POST', '/leaves', priya, { leave_type: 'Unpaid', start_date: day, end_date: day, reason: 'Private reason' });
  check('leave can be requested', res.status === 201, res);
  const leaveId = res.data.item.id;
  const [toOwner, toHr] = await Promise.all([mailTo('admin@chakraborty.in', 'New leave request'), mailTo('hr@chakraborty.in', 'New leave request')]);
  check('managers get the notification by email', Boolean(toOwner && toHr));
  check('a failed attempt is repeated with the same key, so it cannot arrive twice', calls[before].key === calls[before + 1].key && calls[before + 1].key !== calls[before + 2].key);
  check('the email links to the portal and leaves out the reason', toHr?.text.includes(`${APP_URL}/`) && !toHr.text.includes('Private reason'), toHr?.text);
  await call('PATCH', `/leaves/${leaveId}/review`, owner, { status: 'Rejected', review_note: '<b>No</b> & sorry' });
  const rejected = await mailTo('priya.sen@chakraborty.in', 'Leave rejected');
  check('text from people is escaped in the email', rejected?.html.includes('&lt;b&gt;No&lt;/b&gt; &amp; sorry') && !rejected.html.includes('<b>No'), rejected?.html);

  // Forgotten password
  const known = await call('POST', '/auth/forgot-password', null, { email: 'Priya.Sen@chakraborty.in' }, { Host: 'evil.test', 'X-Forwarded-Host': 'evil.test' });
  const unknown = await call('POST', '/auth/forgot-password', null, { email: 'nobody@chakraborty.in' });
  check('the answer does not reveal who has an account', known.status === 200 && JSON.stringify(known) === JSON.stringify(unknown), [known, unknown]);
  const reset = await mailTo('priya.sen@chakraborty.in', 'Reset your portal password');
  const token = tokenIn(reset);
  check('the link uses the configured address', reset?.text.includes(`${APP_URL}/reset-password#`) && !reset.text.includes('evil'), reset?.text);
  check('the database does not hold the link itself', !JSON.stringify(dbRun('SELECT * FROM password_links')).includes(token));
  res = await call('POST', '/auth/reset-password', null, { token, password: 'short' });
  check('a short password is refused and the link survives', res.status === 400 && res.data.error.includes('10'), res);
  res = await call('POST', '/auth/reset-password', null, { token, password: 'Fresh@123456' });
  check('the link sets a new password', res.status === 200 && (await signIn('priya.sen@chakraborty.in', 'Fresh@123456')).status === 200, res);
  check('old sessions and the old password stop working', (await call('GET', '/auth/me', priya)).status === 401 && (await signIn('priya.sen@chakraborty.in', 'Welcome@123')).status === 401);
  res = await call('POST', '/auth/reset-password', null, { token, password: 'Again@123456' });
  check('the link works only once', res.status === 400, res);
  check('the person is told their password changed', Boolean(await mailTo('priya.sen@chakraborty.in', 'Your portal password was changed')));

  let from = mails.length;
  await call('POST', '/auth/forgot-password', null, { email: 'priya.sen@chakraborty.in' });
  const second = tokenIn(await mailTo('priya.sen@chakraborty.in', 'Reset your portal password', from));
  from = mails.length;
  await call('POST', '/auth/forgot-password', null, { email: 'priya.sen@chakraborty.in' });
  const third = tokenIn(await mailTo('priya.sen@chakraborty.in', 'Reset your portal password', from));
  res = await call('POST', '/auth/reset-password', null, { token: second, password: 'Again@123456' });
  check('a newer link replaces the older one', Boolean(third) && res.status === 400, res);
  from = mails.length;
  res = await call('POST', '/auth/forgot-password', null, { email: 'priya.sen@chakraborty.in' });
  await sleep(600);
  check('one address cannot be flooded', res.status === 200 && mails.length === from, mails.slice(from));
  dbRun('UPDATE password_links SET expires_at = 1');
  res = await call('POST', '/auth/reset-password', null, { token: third, password: 'Again@123456' });
  check('an expired link is refused', res.status === 400, res);

  // Invitations
  res = await call('POST', '/users', owner, { name: 'New Person', email: 'new.person@test.in', role: 'employee' });
  check('a login can be created without typing a password', res.status === 201 && res.data.invited === true, res);
  const invitedId = res.data.user.id;
  const invitation = tokenIn(await mailTo('new.person@test.in', 'Your employee portal account'));
  res = await call('POST', '/auth/reset-password', null, { token: invitation, password: 'Mine@1234567' });
  const session = await signIn('new.person@test.in', 'Mine@1234567');
  check('the invitation sets the first password', res.status === 200 && session.data.user?.mustChangePassword === false, session.data);
  const template = (await call('GET', '/employees', owner)).data.items[1];
  res = await call('POST', '/employees', hr, {
    ...template, first_name: 'Mail', last_name: 'Person', email: 'mail.person@test.in', status: 'Active', exit_date: null,
    reporting_manager_id: null, create_login: true, login_role: 'employee'
  });
  const employee = res.data.employee;
  check('a new employee is invited too', res.status === 201 && res.data.invited === true && Boolean(await mailTo('mail.person@test.in', 'Your employee portal account')), res);
  const pending = tokenIn(await mailTo('mail.person@test.in', 'Your employee portal account'));
  res = await call('PUT', `/employees/${employee.id}`, hr, { ...employee, email: 'moved.person@test.in' });
  check('the old address is told about a changed sign-in email', res.status === 200 && Boolean(await mailTo('mail.person@test.in', 'Your portal sign-in email was changed')), res);
  res = await call('POST', '/auth/reset-password', null, { token: pending, password: 'Again@123456' });
  check('and its link stops working', res.status === 400, res);

  await call('POST', '/users', owner, { name: 'Second HR', email: 'hr.two@test.in', role: 'hr', employee_id: employee.id });
  const linked = (await call('GET', '/users', owner)).data.users.find((u) => u.employee_id === employee.id);
  await call('PATCH', `/users/${linked.id}`, owner, { role: 'hr' });
  res = await call('PUT', `/employees/${employee.id}`, hr, { ...employee, email: 'taken.over@test.in' });
  check("HR cannot redirect another HR account's sign-in email", res.status === 403, res);

  from = mails.length;
  await call('PATCH', `/users/${invitedId}`, owner, { active: false });
  await call('POST', '/auth/forgot-password', null, { email: 'new.person@test.in' });
  await sleep(600);
  check('a deactivated account gets no link', !mails.slice(from).some((m) => m.to === 'new.person@test.in'), mails.slice(from));
  let last;
  for (let i = 0; i < 25; i += 1) last = await call('POST', '/auth/forgot-password', null, { email: `x${i}@test.in` });
  check('one network cannot try endless addresses', last.status === 429, last);
  await portal.stop();

  // ---------- SMTP ----------
  portal = await startPortal('smtp', { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), MAIL_FROM: 'portal@example.test', APP_URL });
  owner = await login('admin@chakraborty.in', 'Admin@123');
  res = await call('POST', '/email/test', owner);
  check('SMTP delivers the test email', res.status === 200 && smtpLines.some((l) => /^RCPT TO:<admin@chakraborty\.in>/i.test(l)) && smtpLines.some((l) => l.startsWith('Subject: Test email')), [res, smtpLines]);
  await portal.stop();
  smtpLines.length = 0;
  portal = await startPortal('smtp-plain', {
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_USER: 'someone', SMTP_PASS: 'secret-pass', MAIL_FROM: 'portal@example.test', APP_URL
  });
  owner = await login('admin@chakraborty.in', 'Admin@123');
  res = await call('POST', '/email/test', owner);
  check('an SMTP password is never sent without encryption', res.status === 502 && !smtpLines.some((l) => /^AUTH/i.test(l)), [res, smtpLines]);
} catch (err) {
  failures += 1;
  console.error('TEST RUN ERROR:', err);
} finally {
  await portal?.stop();
  resend.close();
  smtp.close();
  fs.rmSync(workDir, { recursive: true, force: true });
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
}
