import http from 'node:http';
import { createBrowser, requireAgentBrowser, scratchDbPath, startTestServer } from './helpers.mjs';

// "Forgot your password?" from the sign-in page to a new password, and the owner's email panel.
// The email goes to a small fake Resend server started here.

requireAgentBrowser('tests/ui/password-reset.test.mjs');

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

const mails = [];
const resend = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    mails.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"id":"x"}');
  });
});
await new Promise((resolve) => resend.listen(0, '127.0.0.1', resolve));

const port = 4982;
const browser = createBrowser('ce-ui-test-password-reset');
const server = await startTestServer({
  port,
  dbPath: scratchDbPath('ui-password-reset'),
  env: {
    RESEND_API_KEY: 'test', RESEND_API_URL: `http://127.0.0.1:${resend.address().port}`,
    MAIL_FROM: 'portal@example.test', APP_URL: `http://localhost:${port}`
  }
});
const shows = (text) => browser.waitFor(`document.body.textContent.includes(${JSON.stringify(text)})`, { timeoutMs: 8000 }).then((r) => r.ok);

try {
  browser.run(['open', `${server.baseUrl}/login`]);
  await browser.waitFor(`Boolean(document.querySelector('a[href="/forgot-password"]'))`, { timeoutMs: 8000 });
  browser.run(['click', 'a[href="/forgot-password"]']);
  await browser.waitFor(`Boolean(document.querySelector('#forgot-email'))`, { timeoutMs: 8000 });
  browser.run(['fill', '#forgot-email', 'admin@chakraborty.in']);
  browser.run(['click', 'button[type=submit]']);
  check('asking for a link confirms without saying who has an account', await shows('If that email has a portal account'));
  for (let i = 0; i < 40 && mails.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
  const link = mails[0]?.text.match(/http:\S+#\S+/)?.[0];

  browser.run(['open', link]);
  await browser.waitFor(`Boolean(document.querySelector('#reset-password'))`, { timeoutMs: 8000 });
  check('the one-time link leaves the address bar', browser.evalJson('location.hash') === '');
  browser.run(['fill', '#reset-password', 'Fresh@123456']);
  browser.run(['fill', '#reset-again', 'Other@123456']);
  browser.run(['click', 'button[type=submit]']);
  check('two different passwords are refused', await shows('The two passwords are not the same.'));
  browser.run(['fill', '#reset-again', 'Fresh@123456']);
  browser.run(['click', 'button[type=submit]']);
  check('the new password is saved', await shows('Password saved'));

  browser.run(['click', 'a[href="/login"]']);
  await browser.waitFor(`Boolean(document.querySelector('#login-email'))`, { timeoutMs: 8000 });
  browser.run(['fill', '#login-email', 'admin@chakraborty.in']);
  browser.run(['fill', '#login-password', 'Fresh@123456']);
  browser.run(['click', 'button[type=submit]']);
  check('it signs in', (await browser.waitFor(`location.pathname === '/dashboard'`, { timeoutMs: 10000 })).ok);

  browser.run(['open', `${server.baseUrl}/users`]);
  await shows('Send test email');
  browser.evalJson(`(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Send test email').click(); return true; })()`);
  check('an owner can send a test email', await shows('Test email sent to admin@chakraborty.in'));
  if (process.env.SHOT) browser.run(['screenshot', process.env.SHOT]);
} catch (err) {
  failures += 1;
  console.error('UI TEST ERROR:', err.message);
} finally {
  browser.close();
  await server.stop();
  resend.close();
  console.log(`\n${checks} checks, ${failures} failure(s)`);
  process.exit(failures === 0 ? 0 : 1);
}
