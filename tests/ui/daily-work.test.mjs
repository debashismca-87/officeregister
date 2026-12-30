import { createBrowser, requireAgentBrowser, scratchDbPath, startTestServer } from './helpers.mjs';

// Everyday work in the browser: staff check in and apply for leave, HR approves it. Also errors
// inside confirmation dialogs, photos in lists, the activity filter and a short server failure.

requireAgentBrowser('tests/ui/daily-work.test.mjs');

const browser = createBrowser('ce-ui-test-daily-work');

let failures = 0;
let checks = 0;
function check(name, condition, extra = '') {
  checks += 1;
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const server = await startTestServer({ port: 4988, dbPath: scratchDbPath('ui-daily-work') });

async function call(method, uri, token, body) {
  const res = await fetch(`${server.baseUrl}/api${uri}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${uri}: ${data.error}`);
  return data;
}
const shows = (text) => `document.body.textContent.includes(${JSON.stringify(text)})`;
const button = (text, scope = 'document') =>
  `[...(${scope}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled)`;
const wait = (expression) => browser.waitFor(expression, { timeoutMs: 8000 }).then((r) => r.ok);
async function press(text, scope) {
  const found = await wait(`Boolean(${button(text, scope)})`);
  if (found) browser.evalJson(`(() => { ${button(text, scope)}.click(); return true; })()`);
  return found;
}
// `fill` types characters, which a date box ignores, so set the value the way a date picker does.
function setDate(selector, value) {
  browser.evalJson(`(() => {
    const input = document.querySelector('${selector}');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '${value}');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
}
async function signIn(email, password) {
  browser.run(['open', `${server.baseUrl}/login`]);
  browser.evalJson(`(() => { localStorage.clear(); return true; })()`);
  browser.run(['open', `${server.baseUrl}/login`]);
  browser.run(['fill', '#login-email', email]);
  browser.run(['fill', '#login-password', password]);
  browser.run(['click', 'button[type=submit]']);
  if (!(await wait(`location.pathname === '/dashboard'`))) throw new Error(`Sign-in failed for ${email}`);
}

try {
  const { token } = await call('POST', '/auth/login', null, { email: 'admin@chakraborty.in', password: 'Admin@123' });
  const template = (await call('GET', '/employees', token)).items[1];
  const { employee } = await call('POST', '/employees', token, {
    ...template, first_name: 'Dailyperson', email: 'daily@test.in', status: 'Active', exit_date: null,
    reporting_manager_id: null, joining_date: '2020-01-01',
    create_login: true, login_role: 'employee', login_password: 'Temp@123456'
  });
  const temp = await call('POST', '/auth/login', null, { email: 'daily@test.in', password: 'Temp@123456' });
  await call('POST', '/auth/change-password', temp.token, { current_password: 'Temp@123456', new_password: 'Changed@123456' });
  await call('PATCH', `/employees/${employee.id}/photo`, token, {
    photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  });
  const holidays = new Set((await call('GET', '/holidays', token)).holidays.map((h) => h.date));
  const day = new Date();
  do day.setDate(day.getDate() + 1); while ([0, 6].includes(day.getDay()) || holidays.has(iso(day)));

  // Staff
  await signIn('daily@test.in', 'Changed@123456');
  await press('Check in');
  check('staff can check in', await wait(`Boolean(${button('Check out')})`));
  await press('Check out');
  check('and check out', await wait(shows('Attendance is complete for today.')));
  browser.run(['open', `${server.baseUrl}/leave?apply=1`]);
  await wait(`Boolean(document.querySelector('#leave-reason'))`);
  setDate('#leave-start', iso(day));
  setDate('#leave-end', iso(day));
  browser.run(['fill', '#leave-reason', 'Family function']);
  browser.run(['click', 'button[form=apply-leave-form]']);
  check('staff can apply for leave', await wait(`!document.querySelector('#leave-reason') && ${shows('Family function')}`));

  // HR
  await signIn('hr@chakraborty.in', 'Hr@1234');
  browser.run(['open', `${server.baseUrl}/leave?status=Pending`]);
  const row = `[...document.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('Dailyperson'))`;
  await wait(`Boolean(${row})`);
  check('lists load the photo separately', await wait(`Boolean(${row}.querySelector('img.avatar-photo'))`));
  await press('Review', row);
  await press('Approve', `document.querySelector('dialog[open]')`);
  check('HR can approve it', await wait(`!document.querySelector('dialog[open]') && !${row}`));
  const leave = (await call('GET', `/leaves?employeeId=${employee.id}`, token)).items[0];
  check('the approval is saved', leave?.status === 'Approved', leave?.status);

  // Errors and filters
  await signIn('admin@chakraborty.in', 'Admin@123');
  browser.run(['open', `${server.baseUrl}/employees`]);
  const active = (await call('GET', '/employees?page=1&pageSize=10', token)).items.findIndex((e) => e.status === 'Active');
  await wait(`document.querySelectorAll('tbody tr .btn-ghost-danger').length > 0`);
  browser.run(['click', `tbody tr:nth-child(${active + 1}) .row-actions .btn-ghost-danger`]);
  await press('Delete employee', `document.querySelector('dialog[open]')`);
  check('a refused deletion is explained inside the dialog', await wait(`Boolean(document.querySelector('dialog[open] [role=alert]')?.textContent.trim())`));

  browser.run(['open', `${server.baseUrl}/reports`]);
  await press('Activity');
  await wait(`Boolean(document.querySelector('[aria-label="Filter activity by entity"]'))`);
  browser.run(['select', '[aria-label="Filter activity by entity"]', 'Leave']);
  check('activity can be filtered by type', await wait(`${shows('approved leave')} && !${shows('created employee')}`));

  browser.run(['network', 'route', '**/api/auth/me', '--abort']);
  browser.run(['open', `${server.baseUrl}/employees`]);
  check('a short server failure offers a retry', await wait(`Boolean(${button('Try again')}) && location.pathname === '/employees'`));
  browser.run(['network', 'unroute']);
  await press('Try again');
  check('and nobody is signed out', await wait(`document.querySelectorAll('tbody tr').length > 0 && location.pathname === '/employees'`));
} catch (err) {
  failures += 1;
  console.error('UI TEST ERROR:', err.message, '\nServer exit code:', server.child.exitCode, '\n' + server.getLogs().slice(-1500));
} finally {
  browser.close();
  await server.stop();
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
}
