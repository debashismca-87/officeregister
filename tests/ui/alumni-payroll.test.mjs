import {
  createBrowser,
  requireAgentBrowser,
  scratchDbPath,
  startTestServer
} from './helpers.mjs';

// Review item N6: former HR/admin staff (resigned after exit date) must get My Payslips and the
// two-item alumni menu, not the payroll register.

requireAgentBrowser('tests/ui/alumni-payroll.test.mjs');

const port = 4985;
const dbPath = scratchDbPath('ui-alumni-payroll');
const browser = createBrowser('ce-ui-test-alumni');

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

function isoOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const server = await startTestServer({ port, dbPath });

try {
  // Mark the seeded HR employee (id 5, linked to hr@chakraborty.in) as resigned yesterday -> alumni.
  const adminLogin = await (
    await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@chakraborty.in', password: 'Admin@123' })
    })
  ).json();
  const adminHeaders = { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' };
  const empRes = await (await fetch(`${server.baseUrl}/api/employees/5`, { headers: adminHeaders })).json();
  const employee = empRes.employee;
  const putRes = await fetch(`${server.baseUrl}/api/employees/5`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({ ...employee, status: 'Resigned', exit_date: isoOffset(-1), exit_reason: 'Resignation' })
  });
  if (!putRes.ok) throw new Error(`Could not mark HR employee resigned (${putRes.status})`);

  browser.run(['open', `${server.baseUrl}/login`]);
  browser.run(['fill', '#login-email', 'hr@chakraborty.in']);
  browser.run(['fill', '#login-password', 'Hr@1234']);
  browser.run(['click', 'button[type=submit]']);
  const onPayroll = await browser.waitFor(`location.pathname === '/payroll'`, { timeoutMs: 10000 });
  check('alumni HR sign-in lands on Payslips', onPayroll.ok, JSON.stringify(browser.evalJson(`location.pathname`)));

  const view = await browser.waitFor(
    `(() => {
      const h1 = document.querySelector('.page-head h1');
      if (!h1) return null;
      return {
        h1: h1.textContent,
        nav: Array.from(document.querySelectorAll('.nav .nav-item')).map((a) => a.textContent.trim()),
        body: document.body.textContent
      };
    })()`,
    { timeoutMs: 8000 }
  );
  if (!view.ok) throw new Error('Payroll page did not render');
  const info = view.value;
  check('former HR sees My Payslips, not the payroll register', info.h1 === 'Payslips', JSON.stringify(info.h1));
  check(
    'alumni menu has only Payslips and Profile',
    JSON.stringify(info.nav) === JSON.stringify(['Payslips', 'Profile']),
    JSON.stringify(info.nav)
  );
  check(
    'alumni page shows no permission error',
    !/employment has ended|not allowed|permission|Request failed/i.test(info.body),
    'error text found in page'
  );
  browser.evalJson(`(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'View payslip').click(); return true; })()`);
  const slip = await browser.waitFor(`document.querySelector('.slip-table')?.textContent`, { timeoutMs: 8000 });
  check(
    'the payslip names HRA and conveyance',
    slip.ok && slip.value.includes('House rent allowance (HRA)') && slip.value.includes('Conveyance allowance'),
    JSON.stringify(slip.value)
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
