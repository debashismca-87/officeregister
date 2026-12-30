import path from 'node:path';
import {
  agentBrowserAvailable,
  createBrowser,
  scratchDbPath,
  sleep,
  startTestServer
} from './helpers.mjs';

// Regression test for review item 1.1: employee list paging must not snap back to page 1.

if (!agentBrowserAvailable()) {
  console.log('SKIP  agent-browser is not installed; UI test tests/ui/employees-paging.test.mjs was skipped.');
  process.exit(0);
}

const port = 4981;
const dbPath = scratchDbPath('ui-employees-paging');
const browser = createBrowser('ce-ui-test-paging');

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

const pagerState = `({
  search: location.search,
  pager: (document.querySelector('.pager-page') || {}).textContent || null,
  firstRow: (document.querySelector('tbody tr .entity-name') || {}).textContent || null
})`;

async function login(baseUrl) {
  browser.run(['open', `${baseUrl}/login`]);
  browser.run(['fill', '#login-email', 'admin@chakraborty.in']);
  browser.run(['fill', '#login-password', 'Admin@123']);
  browser.run(['click', 'button[type=submit]']);
  const ok = await browser.waitFor(`location.pathname === '/dashboard'`, { timeoutMs: 10000 });
  if (!ok.ok) throw new Error('Login failed in UI test');
}

const server = await startTestServer({ port, dbPath });

try {
  await login(server.baseUrl);

  // --- Next button moves to page 2 and stays there ---
  browser.run(['open', `${server.baseUrl}/employees`]);
  const initial = await browser.waitFor(`(${pagerState}).pager === 'Page 1 of 2'`, { timeoutMs: 8000 });
  check('employees list starts on page 1 of 2', initial.ok, JSON.stringify(initial.value));

  browser.run(['click', '.pager-actions button:last-child']);
  const moved = await browser.waitFor(`(${pagerState}).pager === 'Page 2 of 2'`, { timeoutMs: 5000 });
  check('Next button moves to page 2', moved.ok, JSON.stringify(moved.value));
  await sleep(700);
  const settled = browser.evalJson(pagerState);
  check(
    'page 2 stays selected in URL and UI (not snapped back)',
    settled.pager === 'Page 2 of 2' && /[?&]page=2(?:&|$)/.test(settled.search),
    JSON.stringify(settled)
  );

  // --- Refreshing on ?page=2 stays on page 2 ---
  browser.run(['open', `${server.baseUrl}/employees?page=2`]);
  const refreshed = await browser.waitFor(`(${pagerState}).pager === 'Page 2 of 2'`, { timeoutMs: 8000 });
  check('reloading ?page=2 stays on page 2', refreshed.ok, JSON.stringify(refreshed.value));
  await sleep(500);
  const refreshedAfter = browser.evalJson(pagerState);
  check(
    'reload ?page=2 keeps page=2 in URL',
    refreshedAfter.pager === 'Page 2 of 2' && /[?&]page=2(?:&|$)/.test(refreshedAfter.search),
    JSON.stringify(refreshedAfter)
  );

  // --- Previous returns to page 1 ---
  browser.run(['click', '.pager-actions button:first-child']);
  const back = await browser.waitFor(`(${pagerState}).pager === 'Page 1 of 2'`, { timeoutMs: 5000 });
  check('Previous button returns to page 1', back.ok, JSON.stringify(back.value));
  await sleep(500);
  const backAfter = browser.evalJson(pagerState);
  check(
    'page 1 stays selected after Previous',
    backAfter.pager === 'Page 1 of 2' && !/[?&]page=2(?:&|$)/.test(backAfter.search),
    JSON.stringify(backAfter)
  );

  // --- Out-of-range page moves to the last page ---
  browser.run(['open', `${server.baseUrl}/employees?page=99`]);
  const clamped = await browser.waitFor(`(${pagerState}).pager === 'Page 2 of 2'`, { timeoutMs: 8000 });
  check('?page=99 shows the last page (page 2)', clamped.ok, JSON.stringify(clamped.value));
  const clampedUrl = await browser.waitFor(
    `/[?&]page=2(?:&|$)/.test((${pagerState}).search) && (${pagerState}).pager === 'Page 2 of 2'`,
    { timeoutMs: 5000 }
  );
  check('?page=99 URL is corrected to page=2', clampedUrl.ok, JSON.stringify(clampedUrl.value));

  // --- Changing a filter returns to page 1 ---
  browser.run(['open', `${server.baseUrl}/employees?page=2`]);
  const onPage2 = await browser.waitFor(`(${pagerState}).pager === 'Page 2 of 2'`, { timeoutMs: 8000 });
  check('filter test starts from page 2', onPage2.ok, JSON.stringify(onPage2.value));
  browser.run(['fill', '.filter-bar input[type=search]', 'Priya']);
  const filtered = await browser.waitFor(
    `(() => { const s = ${pagerState}; return /[?&]q=Priya/.test(s.search) && s.pager === 'Page 1 of 1' && s.firstRow === 'Priya Sen'; })()`,
    { timeoutMs: 6000 }
  );
  check('changing a filter resets to page 1', filtered.ok, JSON.stringify(filtered.value));
  const filteredState = browser.evalJson(pagerState);
  check(
    'filter URL drops the old page parameter',
    /[?&]q=Priya/.test(filteredState.search) && !/[?&]page=2(?:&|$)/.test(filteredState.search),
    JSON.stringify(filteredState)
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
