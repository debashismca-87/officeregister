import {
  agentBrowserAvailable,
  createBrowser,
  scratchDbPath,
  startTestServer
} from './helpers.mjs';

// Regression test for review item 1.3: the production login page must not show demo accounts.

if (!agentBrowserAvailable()) {
  console.log('SKIP  agent-browser is not installed; UI test tests/ui/login-page.test.mjs was skipped.');
  process.exit(0);
}

const port = 4983;
const dbPath = scratchDbPath('ui-login-page');
const browser = createBrowser('ce-ui-test-login');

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
  const state = browser.evalJson(`({
    hasDemoPanel: Boolean(document.querySelector('.login-demo')),
    bodyText: document.body.textContent,
    hasForm: Boolean(document.querySelector('#login-email')) && Boolean(document.querySelector('#login-password'))
  })`);
  check('production login page renders the sign-in form', state.hasForm);
  check(
    'production login page hides the demo accounts panel',
    state.hasDemoPanel === false && !state.bodyText.includes('Demo accounts'),
    JSON.stringify({ hasDemoPanel: state.hasDemoPanel })
  );
  check(
    'production login page mentions no demo credentials',
    !/Admin@123|Hr@1234|Welcome@123/.test(state.bodyText) && !state.bodyText.includes('admin@chakraborty.in'),
    'credentials found in login page text'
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
