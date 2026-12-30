import { createBrowser, requireAgentBrowser, scratchDbPath, startTestServer } from './helpers.mjs';

// The portal on a phone screen (375 px wide): no page wider than the screen, and the buttons for
// everyday work can be reached with a thumb.

requireAgentBrowser('tests/ui/mobile.test.mjs');

const browser = createBrowser('ce-ui-test-mobile');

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

const server = await startTestServer({ port: 4980, dbPath: scratchDbPath('ui-mobile') });

const button = (text, scope = 'document') =>
  `[...(${scope}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${JSON.stringify(text)} && !b.disabled)`;
const wait = (expression) => browser.waitFor(expression, { timeoutMs: 8000 }).then((r) => r.ok);
async function press(text, scope) {
  const found = await wait(`Boolean(${button(text, scope)})`);
  if (found) browser.evalJson(`(() => { ${button(text, scope)}.click(); return true; })()`);
  return found;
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

// True when a finger could press the middle of the element: on the screen and not covered.
const reachable = (expression) => `(() => {
  const el = ${expression};
  if (!el) return false;
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const box = el.getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return box.left >= 0 && box.right <= innerWidth && Boolean(hit) && (el === hit || el.contains(hit));
})()`;
const settled = `!document.querySelector('.spinner, [class*=skeleton], .is-loading') && Boolean(document.querySelector('h1'))`;
async function open(path) {
  browser.run(['open', `${server.baseUrl}${path}`]);
  await wait(settled);
}
const tooWide = [];
function measure(path) {
    const width = browser.evalJson('document.documentElement.scrollWidth');
    if (width > 376) tooWide.push(`${path} ${width}`);
    const cut = browser.evalJson(`[...document.querySelectorAll('.table-wrap, .table-scroll')].filter((e) => e.scrollWidth > e.clientWidth + 1).length`);
    if (cut) tooWide.push(`${path} has a table that is cut off`);
}
async function fits(paths) {
  tooWide.length = 0;
  for (const path of paths) {
    await open(path);
    measure(path);
  }
  return tooWide;
}

try {
  browser.run(['open', `${server.baseUrl}/login`]);
  browser.run(['set', 'viewport', '375', '812']);

  // Staff
  await signIn('priya.sen@chakraborty.in', 'Welcome@123');
  let wide = await fits(['/dashboard', '/leave', '/payroll', '/profile', '/attendance']);
  check('staff pages fit a phone', wide.length === 0, wide.join(', '));
  check('staff can reach Check in', browser.evalJson(reachable(button('Check in'))));
  await press('Check in');
  check('and check in', await wait(`Boolean(${button('Check out')})`));
  await open('/leave?apply=1');
  await wait(`Boolean(document.querySelector('#leave-reason'))`);
  check('the leave form and its button fit the screen', browser.evalJson(reachable(`document.querySelector('button[form=apply-leave-form]')`)));
  await open('/payroll');
  const slip = `document.querySelector('tbody tr td:last-child button')`;
  check('payslips are cards with the column name on each value', browser.evalJson(`(() => { const td = document.querySelector('tbody td:nth-child(2)'); return td.dataset.label === 'Basic salary' && getComputedStyle(td, '::before').content.includes('Basic salary') && getComputedStyle(document.querySelector('thead')).display === 'none'; })()`));
  check('payslip buttons are in reach', browser.evalJson(reachable(slip)));
  browser.evalJson(`(() => { ${slip}.click(); return true; })()`);
  await wait(`Boolean(document.querySelector('dialog[open]'))`);
  check('a payslip fits the screen', browser.evalJson(`(() => { const d = document.querySelector('dialog[open]').getBoundingClientRect(); return d.left >= 0 && d.right <= innerWidth && d.bottom <= innerHeight; })()`));

  // Administrator
  await signIn('admin@chakraborty.in', 'Admin@123');
  wide = await fits(['/dashboard', '/employees', '/employees/1', '/employees/new', '/onboarding', '/departments', '/holidays', '/payroll', '/users']);
  await open('/payroll');
  browser.evalJson(`(() => { document.querySelector('[aria-label="Previous month"]').click(); return true; })()`);
  await wait(`Boolean(document.querySelector('.cards tbody tr'))`);
  measure('payroll of last month');
  if (process.env.SHOT) browser.run(['screenshot', `${process.env.SHOT}/w-pay.png`]);
  await open('/reports');
  for (const tab of browser.evalJson(`[...document.querySelectorAll('[role=tab]')].map((t) => t.textContent)`)) {
    browser.evalJson(`(() => { [...document.querySelectorAll('[role=tab]')].find((t) => t.textContent === ${JSON.stringify(tab)}).click(); return true; })()`);
    await wait(`Boolean(document.querySelector('.content table')) && ${settled}`);
    measure(`report ${tab}`);
    if (process.env.SHOT) browser.run(['screenshot', `${process.env.SHOT}/w-${tab}.png`]);
  }
  check('administrator pages fit a phone', wide.length === 0, wide.join(', '));
  check('the bottom menu is in reach', browser.evalJson(reachable(`document.querySelector('.bottom-nav a[href="/attendance"]')`)));
  await press('More', `document.querySelector('.bottom-nav')`);
  await wait(reachable(`document.querySelector('.sidebar a[href="/leave"]')`));
  browser.evalJson(`(() => { document.querySelector('.sidebar a[href="/leave"]').click(); return true; })()`);
  check('the menu opens a page and closes', await wait(`location.pathname === '/leave' && !document.querySelector('.sidebar.open')`));
  await wait(`Boolean(${button('Review')})`);
  check('leave can be reviewed', browser.evalJson(reachable(button('Review'))));
  await press('Review');
  check('Approve is in reach', await wait(reachable(button('Approve', `document.querySelector('dialog[open]')`))));
  await open('/attendance');
  await wait(`Boolean(document.querySelector('.day-row'))`);
  check('attendance opens with the list for today', browser.evalJson(`document.querySelector('.day-nav').textContent.startsWith('Today') && !document.querySelector('.att-table').checkVisibility()`));
  browser.evalJson(`(() => { document.querySelector('.day-row').click(); return true; })()`);
  await wait(`Boolean(document.querySelector('#att-status'))`);
  check('one tap opens the entry, with Save in reach', browser.evalJson(reachable(`document.querySelector('dialog[open] button[form=attendance-form]')`)));
  await open('/attendance');
  await press('Whole month');
  check('the month register opens at today', await wait(`(() => { const t = document.querySelector('thead .is-today').getBoundingClientRect(); return t.left >= 132 && t.right <= innerWidth; })()`));
  const manifest = await fetch(`${server.baseUrl}/manifest.webmanifest`).then((r) => r.json());
  const icons = await Promise.all(manifest.icons.map((icon) => fetch(server.baseUrl + icon.src).then((r) => r.headers.get('content-type'))));
  check('phones can install the portal', manifest.display === 'standalone' && icons.every((type) => type === 'image/png'), icons.join());
  if (process.env.SHOT) for (const p of ['attendance', 'leave', 'employees', 'dashboard']) { await open('/' + p); browser.run(['screenshot', `${process.env.SHOT}/n-${p}.png`]); }
} catch (err) {
  failures += 1;
  console.error('UI TEST ERROR:', err.message);
} finally {
  browser.close();
  await server.stop();
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
}
