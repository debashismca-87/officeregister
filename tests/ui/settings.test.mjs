import { createBrowser, requireAgentBrowser, scratchDbPath, startTestServer } from './helpers.mjs';

// In the browser: a company owner changes settings, HR enters bank details and corrects a leave
// balance, payroll files are downloaded, and staff see their details. Also checked on a phone.

requireAgentBrowser('tests/ui/settings.test.mjs');

const browser = createBrowser('ce-ui-test-settings');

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

const server = await startTestServer({ port: 4979, dbPath: scratchDbPath('ui-settings') });

async function call(method, uri, token, body) {
  const res = await fetch(`${server.baseUrl}/api${uri}`, {
    method,
    headers: { 'Content-Type': 'application/json', Connection: 'close', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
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
/** Sets a time, date or select box the way its picker does; `fill` types letters, which they ignore. */
function setValue(selector, value) {
  browser.evalJson(`(() => {
    const input = document.querySelector('${selector}');
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, '${value}');
    input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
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
const fits = `document.documentElement.scrollWidth <= window.innerWidth`;

try {
  const { token } = await call('POST', '/auth/login', null, { email: 'admin@chakraborty.in', password: 'Admin@123' });
  const priya = (await call('GET', '/employees', token)).items.find((e) => e.email === 'priya.sen@chakraborty.in');

  // The owner
  await signIn('admin@chakraborty.in', 'Admin@123');
  check('an owner has Settings in the menu', await wait(`Boolean(document.querySelector('a.nav-item[href="/settings"]'))`));
  browser.run(['open', `${server.baseUrl}/settings`]);
  await wait(`Boolean(document.querySelector('#company-name'))`);
  browser.run(['fill', '#company-address', '12 Test Road, Kolkata']);
  await press('Save', `document.querySelector('#company-form')`);
  check('company details can be saved', await wait(shows('Settings saved.')));
  setValue('#work-late', '10:05');
  setValue('#work-saturdays', '2,4');
  await press('Save', `document.querySelector('#work-form')`);
  check('office hours can be changed', await wait(`${shows('Late after 10:05')} && ${shows('2nd and 4th Saturday, Sunday')}`));
  setValue('#work-overtime', '08:00');
  await press('Save', `document.querySelector('#work-form')`);
  check('a mistake is explained in the form', await wait(`document.querySelector('#work-form [role=alert]')?.textContent.includes('overtime')`));
  browser.evalJson(`(() => { document.querySelector('a.nav-item[href="/attendance"]').click(); return true; })()`);
  check('the attendance page uses the new time at once', await wait(shows('Late after 10:05')));

  // HR
  await signIn('hr@chakraborty.in', 'Hr@1234');
  check('HR has no Settings', !browser.evalJson(`Boolean(document.querySelector('a.nav-item[href="/settings"]'))`));
  browser.run(['open', `${server.baseUrl}/employees/${priya.id}/edit`]);
  await wait(`document.querySelector('#first_name')?.value === 'Priya'`);
  browser.run(['fill', '#bank_account', '123456789012']);
  browser.run(['fill', '#bank_ifsc', 'sbin0001234']);
  browser.run(['fill', '#uan', '100200300400']);
  await press('Save changes');
  check('HR can enter bank details', await wait(`${shows('SBIN0001234')} && ${shows('123456789012')}`));
  await press('Change balance');
  await wait(`Boolean(document.querySelector('#adjust-days'))`);
  browser.run(['fill', '#adjust-days', '-3']);
  browser.run(['fill', '#adjust-reason', 'Taken before the portal']);
  await press('Save change');
  check('HR can correct a leave balance', await wait(`document.querySelector('dialog[open] .plain-list')?.textContent.includes('-3 Earned') && ${shows('-3 changed by HR')}`));

  // Payroll files, as the owner
  const month = new Date().toLocaleDateString('en-CA').slice(0, 7);
  await call('POST', '/payroll/generate', token, { month });
  const slip = (await call('GET', `/payroll?month=${month}`, token)).rows.find((r) => r.employee_id === priya.id);
  await call('PATCH', `/payroll/${slip.id}`, token, { status: 'Processed' });
  await signIn('admin@chakraborty.in', 'Admin@123');
  browser.run(['open', `${server.baseUrl}/payroll`]);
  await press('Bank and return files');
  const dialog = `document.querySelector('dialog[open]')`;
  check('the files dialog counts who can be paid', await wait(`${dialog}?.textContent.includes('1 person')`));
  check('and says why the PF return has to wait', await wait(`${dialog}?.textContent.includes('Mark the draft payslips processed first')`));
  // Catch the download in the page; the browser would write it to the disk.
  browser.evalJson(`(() => { window.saved = []; URL.createObjectURL = (blob) => { blob.text().then((t) => window.saved.push(t)); return '#'; }; return true; })()`);
  browser.evalJson(`(() => { document.querySelector('[aria-label="Download Bank payment file"]').click(); return true; })()`);
  check('the bank file downloads', await wait(`window.saved[0]?.includes('PRIYA SEN,123456789012,SBIN0001234')`));

  // Staff
  await call('POST', '/payroll/mark-paid', token, { month });
  await signIn('priya.sen@chakraborty.in', 'Welcome@123');
  browser.run(['open', `${server.baseUrl}/profile`]);
  check('staff see their own bank details', await wait(shows('123456789012')));
  browser.run(['open', `${server.baseUrl}/payroll`]);
  await press('View payslip');
  check('the payslip has the address, UAN and paid account', await wait(`['12 Test Road, Kolkata', '100200300400', 'account ending 9012'].every((t) => ${dialog}?.textContent.includes(t))`));

  // Phone
  browser.run(['set', 'viewport', '375', '812']);
  await signIn('admin@chakraborty.in', 'Admin@123');
  browser.run(['open', `${server.baseUrl}/settings`]);
  await wait(`Boolean(document.querySelector('#pay-hra'))`);
  check('settings fit a phone', browser.evalJson(fits));
  browser.run(['open', `${server.baseUrl}/payroll`]);
  await press('Bank and return files');
  await wait(`${dialog}?.textContent.includes('ESI contribution')`);
  check('the files dialog fits a phone', browser.evalJson(`${fits} && ${dialog}.scrollWidth <= window.innerWidth`));
} catch (err) {
  failures += 1;
  console.log(`FAIL  ${err.message}`);
} finally {
  browser.close();
  await server.stop();
}

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exit(failures > 0 ? 1 : 0);
