import {
  agentBrowserAvailable,
  createBrowser,
  scratchDbPath,
  startTestServer
} from './helpers.mjs';

// Regression test for review item 1.5 (UI part): the delete-employee confirmation dialog must
// explain that employees with processed/paid or locked-month payroll cannot be deleted and
// should be marked Resigned instead.

if (!agentBrowserAvailable()) {
  console.log('SKIP  agent-browser is not installed; UI test tests/ui/delete-dialog.test.mjs was skipped.');
  process.exit(0);
}

const port = 4984;
const dbPath = scratchDbPath('ui-delete-dialog');
const browser = createBrowser('ce-ui-test-delete-dialog');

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

const server = await startTestServer({ port, dbPath });

try {
  browser.run(['open', `${server.baseUrl}/login`]);
  browser.run(['fill', '#login-email', 'admin@chakraborty.in']);
  browser.run(['fill', '#login-password', 'Admin@123']);
  browser.run(['click', 'button[type=submit]']);
  const loggedIn = await browser.waitFor(`location.pathname === '/dashboard'`, { timeoutMs: 10000 });
  if (!loggedIn.ok) throw new Error('Login failed in UI test');

  browser.run(['open', `${server.baseUrl}/employees`]);
  const listed = await browser.waitFor(`Boolean(document.querySelector('.pager'))`, { timeoutMs: 8000 });
  if (!listed.ok) throw new Error('Employee list did not load');

  browser.run(['click', 'tbody tr:first-child .row-actions .btn-ghost-danger']);
  const dialog = await browser.waitFor(`(() => { const el = document.querySelector('dialog[open] .confirm-text'); return el ? el.textContent : null; })()`, { timeoutMs: 4000 });
  check('delete confirmation dialog opens', dialog.ok, JSON.stringify(dialog.value));
  const text = String(dialog.value || '');
  check('dialog warns that processed/paid or locked payroll blocks deletion', /processed|paid/i.test(text) && /locked/i.test(text), text);
  check('dialog tells the admin to mark the employee as Resigned instead', /Resigned/i.test(text), text);

  browser.run(['click', '.modal-foot .btn-secondary']);
  const closed = await browser.waitFor(`!document.querySelector('dialog[open]')`, { timeoutMs: 3000 });
  check('cancel closes the confirmation dialog without deleting', closed.ok);
} catch (err) {
  failures += 1;
  console.error('UI TEST ERROR:', err.message);
} finally {
  browser.close();
  await server.stop();
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
}
