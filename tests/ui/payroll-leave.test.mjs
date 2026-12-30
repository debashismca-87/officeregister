import { DatabaseSync } from 'node:sqlite';
import { createBrowser, requireAgentBrowser, scratchDbPath, startTestServer } from './helpers.mjs';

// Owner decisions in the browser: payroll warnings and recalculation (Q3, Q4), cancelling
// approved leave (Q7) and the protected owner account (Q10).

requireAgentBrowser('tests/ui/payroll-leave.test.mjs');

const browser = createBrowser('ce-ui-test-payroll-leave');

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
const now = new Date();
const thisMonth = iso(now).slice(0, 7);
const previousStart = iso(new Date(now.getFullYear(), now.getMonth() - 1, 1));

const server = await startTestServer({ port: 4989, dbPath: scratchDbPath('ui-payroll-leave') });

async function call(method, uri, token, body) {
  const res = await fetch(`${server.baseUrl}/api${uri}`, {
    method,
    // Browser steps block this process, so a kept-alive connection can be closed unnoticed.
    headers: { Connection: 'close', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${uri}: ${data.error}`);
  return data;
}
const shows = (text) => `document.body.textContent.includes(${JSON.stringify(text)})`;
const clickButton = (text, scope = 'document') =>
  browser.evalJson(
    `(() => { const b = [...${scope}.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)} && !x.disabled); if (b) b.click(); return Boolean(b); })()`
  );
const wait = (expression) => browser.waitFor(expression, { timeoutMs: 8000 }).then((r) => r.ok);

try {
  const { token } = await call('POST', '/auth/login', null, { email: 'admin@chakraborty.in', password: 'Admin@123' });
  const holidays = new Set((await call('GET', '/holidays', token)).holidays.map((h) => h.date));
  const working = (d) => ![0, 6].includes(d.getDay()) && !holidays.has(iso(d));
  const firstWorking = (from) => {
    const d = new Date(from);
    while (!working(d)) d.setDate(d.getDate() + 1);
    return iso(d);
  };
  const template = (await call('GET', '/employees', token)).items[1];
  const { employee } = await call('POST', '/employees', token, {
    ...template, first_name: 'Testperson', email: 'testperson@test.in', status: 'Active', exit_date: null,
    reporting_manager_id: null, joining_date: previousStart, monthly_salary: 62000
  });
  await call('POST', '/payroll/generate', token, { month: thisMonth });
  // Written directly: early in a month the first working day can still be ahead, which the API refuses.
  const database = new DatabaseSync(scratchDbPath('ui-payroll-leave'));
  database
    .prepare("INSERT INTO attendance (employee_id, date, status) VALUES (?, ?, 'Absent')")
    .run(employee.id, firstWorking(new Date(now.getFullYear(), now.getMonth(), 1)));
  database.close();
  const leaveDate = firstWorking(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
  const leave = await call('POST', '/leaves', token, {
    employee_id: employee.id, leave_type: 'Casual', start_date: leaveDate, end_date: leaveDate, reason: 'UI test'
  });
  await call('PATCH', `/leaves/${leave.item.id}/review`, token, { status: 'Approved' });
  await call('POST', '/users', token, {
    name: 'Owner Two', email: 'owner.two@test.in', password: 'Temp@123456', role: 'admin', is_owner: true
  });
  const temp = await call('POST', '/auth/login', null, { email: 'owner.two@test.in', password: 'Temp@123456' });
  await call('POST', '/auth/change-password', temp.token, { current_password: 'Temp@123456', new_password: 'Changed@123456' });

  browser.run(['open', `${server.baseUrl}/login`]);
  browser.run(['fill', '#login-email', 'admin@chakraborty.in']);
  browser.run(['fill', '#login-password', 'Admin@123']);
  browser.run(['click', 'button[type=submit]']);
  if (!(await wait(`location.pathname === '/dashboard'`))) throw new Error('Login failed');

  // Payroll
  browser.run(['open', `${server.baseUrl}/payroll`]);
  check('payroll flags the payslip whose attendance changed', await wait(shows('1 payslip is out of date.')));
  check('payroll shows what has to be deposited', browser.evalJson(shows('Company pays')) === true);
  browser.run(['click', '[aria-label="Open payslip for Testperson ' + template.last_name + '"]']);
  check('the payslip offers a recalculation', await wait(shows('Recalculating resets')));
  clickButton('Recalculate');
  check('recalculating clears the warning', await wait(`!${shows('out of date.')} && !document.querySelector('[role=dialog]')`));
  const row = browser.evalJson(
    `[...document.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('Testperson'))?.textContent || ''`
  );
  const total = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  check('the register shows the paid days', row.includes(`${total - 1} of ${total} days`), row);

  browser.run(['click', '[aria-label="Open payslip for Testperson ' + template.last_name + '"]']);
  await wait(`Boolean(document.querySelector('#slip-hra'))`);
  const hra = Number(browser.evalJson(`document.querySelector('#slip-hra').value`));
  browser.run(['fill', '#slip-hra', String(hra + 1000)]);
  clickButton('Save payslip');
  await wait(`!document.querySelector('[role=dialog]')`);
  const saved = (await call('GET', `/payroll?month=${thisMonth}`, token)).rows.find((r) => r.employee_id === employee.id);
  check('HRA can be edited apart from conveyance', saved.hra === hra + 1000 && saved.allowances === saved.hra + saved.conveyance && saved.conveyance > 0, JSON.stringify(saved));

  browser.run(['click', '[aria-label="Previous month"]']);
  await wait(`Boolean([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Generate payroll' && !b.disabled))`);
  clickButton('Generate payroll');
  check('generating warns about unmarked days', await wait(`${shows('Check attendance first.')} && ${shows('Testperson')}`));

  // Leave
  browser.run(['open', `${server.baseUrl}/leave?status=Approved`]);
  await wait(shows('Testperson'));
  const leaveRow = `[...document.querySelectorAll('tbody tr')].find((r) => r.textContent.includes('Testperson'))`;
  check('upcoming approved leave can be cancelled', clickButton('Cancel leave', leaveRow));
  check('cancelling asks first', await wait(shows('The days go back to their balance')));
  clickButton('Cancel leave', `document.querySelector('[role=dialog], [role=alertdialog], dialog')`);
  check('the cancelled leave leaves the approved list', await wait(`!${leaveRow}`));

  // Owners
  browser.run(['open', `${server.baseUrl}/users`]);
  await wait(shows('Owner Two'));
  browser.run(['click', '[aria-label="Edit portal user Owner Two"]']);
  await wait(`Boolean(document.querySelector('#user-email'))`);
  const locked = browser.evalJson(
    `['#user-email', '#user-password', '#user-role', '#user-owner', '#user-active'].every((id) => document.querySelector(id).disabled)`
  );
  check("another owner's sign-in fields are locked", locked === true);
  clickButton('Cancel');
  await wait(`!document.querySelector('#user-email')`);
  browser.run(['click', '[aria-label^="Edit portal user Sourav"]']);
  await wait(`Boolean(document.querySelector('#user-owner'))`);
  check(
    'an owner can give up their own status when another owner is active',
    browser.evalJson(`document.querySelector('#user-owner').disabled`) === false
  );
} catch (err) {
  failures += 1;
  console.error('UI TEST ERROR:', err.message);
} finally {
  browser.close();
  await server.stop();
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
}
