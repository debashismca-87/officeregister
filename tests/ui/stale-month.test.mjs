import { createBrowser, requireAgentBrowser, scratchDbPath, startTestServer } from './helpers.mjs';

// Review item 4.6: when a month fails to load, the previous month's figures must not stay on
// screen under the new month's name, and month actions must be unavailable.

requireAgentBrowser('tests/ui/stale-month.test.mjs');

const dbPath = scratchDbPath('ui-stale-month');
const browser = createBrowser('ce-ui-test-stale-month');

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

const failMonthRequests = `(() => {
  const original = window.fetch;
  window.fetch = (url, options) =>
    String(url).includes('month=') ? Promise.reject(new Error('offline')) : original(url, options);
  return true;
})()`;

const server = await startTestServer({ port: 4987, dbPath });

try {
  browser.run(['open', `${server.baseUrl}/login`]);
  browser.run(['fill', '#login-email', 'admin@chakraborty.in']);
  browser.run(['fill', '#login-password', 'Admin@123']);
  browser.run(['click', 'button[type=submit]']);
  if (!(await browser.waitFor(`location.pathname === '/dashboard'`, { timeoutMs: 10000 })).ok) throw new Error('Login failed');

  for (const [page, content] of [['/payroll', '.overview-strip'], ['/attendance', '.att-table']]) {
    browser.run(['open', `${server.baseUrl}${page}`]);
    const loaded = await browser.waitFor(`Boolean(document.querySelector('${content}'))`, { timeoutMs: 8000 });
    check(`${page} loads the current month`, loaded.ok);
    browser.evalJson(failMonthRequests);
    browser.run(['click', '[aria-label="Previous month"]']);
    const failed = await browser.waitFor(
      `document.body.textContent.includes('Cannot reach the server') && !document.querySelector('${content}')`,
      { timeoutMs: 4000 }
    );
    check(`${page} shows the error instead of the old month`, failed.ok);
    if (page === '/payroll') {
      const enabled = browser.evalJson(
        `[...document.querySelectorAll('button')].filter((b) => /Generate payroll|Mark paid|Lock payroll|Export CSV/.test(b.textContent) && !b.disabled).map((b) => b.textContent.trim())`
      );
      check('/payroll month actions are unavailable after a failed load', enabled.length === 0, JSON.stringify(enabled));
    }
  }
} catch (err) {
  failures += 1;
  console.error('UI TEST ERROR:', err.message);
} finally {
  browser.close();
  await server.stop();
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
}
