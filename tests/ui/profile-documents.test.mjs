import {
  createBrowser,
  requireAgentBrowser,
  scratchDbPath,
  startTestServer
} from './helpers.mjs';

// Review item N9:
//  - My documents shows the real upload date (API returns uploaded_at, not created_at).
//  - After a forced password change, the stale 403 message disappears and documents reload.

requireAgentBrowser('tests/ui/profile-documents.test.mjs');

const port = 4986;
const dbPath = scratchDbPath('ui-profile-documents');
const browser = createBrowser('ce-ui-test-profile-docs');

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
  // 1) Normal employee login: My documents must show a real upload date (not "Uploaded —").
  browser.run(['open', `${server.baseUrl}/login`]);
  browser.run(['fill', '#login-email', 'priya.sen@chakraborty.in']);
  browser.run(['fill', '#login-password', 'Welcome@123']);
  browser.run(['click', 'button[type=submit]']);
  const loggedIn = await browser.waitFor(`location.pathname === '/dashboard'`, { timeoutMs: 10000 });
  if (!loggedIn.ok) throw new Error('Employee login failed');
  browser.run(['open', `${server.baseUrl}/profile`]);
  const docsLoaded = await browser.waitFor(`Boolean(document.querySelector('.doc-item'))`, { timeoutMs: 8000 });
  if (!docsLoaded.ok) throw new Error('Profile documents did not load');
  const docState = browser.evalJson(`({
    meta: Array.from(document.querySelectorAll('.doc-item .doc-info .entity-meta')).map((el) => el.textContent).join(' | '),
    titles: Array.from(document.querySelectorAll('.doc-item .doc-name')).map((el) => el.textContent)
  })`);
  check('My documents lists the employee document', docState.titles.some((t) => /Offer letter/i.test(t)), JSON.stringify(docState));
  check(
    'My documents shows the real upload date (not blank)',
    /Uploaded\s+\d{1,2}\s+\w{3}\s+\d{4}/.test(docState.meta) && !/Uploaded\s+—/.test(docState.meta),
    docState.meta
  );

  // 2) Admin resets Priya's password -> forced password change. The Profile page first gets a
  //    403 for documents; after changing the password the documents must reload and the stale
  //    error must disappear without a page reload.
  const adminLogin = await (
    await fetch(`${server.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@chakraborty.in', password: 'Admin@123' })
    })
  ).json();
  const adminHeaders = { Authorization: `Bearer ${adminLogin.token}`, 'Content-Type': 'application/json' };
  const users = await (await fetch(`${server.baseUrl}/api/users`, { headers: adminHeaders })).json();
  const priyaUser = users.users.find((u) => u.email === 'priya.sen@chakraborty.in');
  const resetRes = await fetch(`${server.baseUrl}/api/users/${priyaUser.id}`, {
    method: 'PATCH',
    headers: adminHeaders,
    body: JSON.stringify({ password: 'PriyaTemp@12345' })
  });
  if (!resetRes.ok) throw new Error(`Could not reset Priya password (${resetRes.status})`);

  browser.run(['open', `${server.baseUrl}/login`]);
  browser.run(['fill', '#login-email', 'priya.sen@chakraborty.in']);
  browser.run(['fill', '#login-password', 'PriyaTemp@12345']);
  browser.run(['click', 'button[type=submit]']);
  const forced = await browser.waitFor(`location.pathname === '/profile'`, { timeoutMs: 10000 });
  if (!forced.ok) throw new Error('Forced password change did not land on Profile');

  const staleBefore = await browser.waitFor(
    `document.body.textContent.includes('You must change your temporary password before using the portal.')`,
    { timeoutMs: 6000 }
  );
  check('stale 403 document error appears before the password change', staleBefore.ok, JSON.stringify(staleBefore.value));

  browser.run(['fill', '#pw-current', 'PriyaTemp@12345']);
  browser.run(['fill', '#pw-next', 'PriyaNew@12345']);
  browser.run(['fill', '#pw-confirm', 'PriyaNew@12345']);
  browser.run(['click', 'button[type=submit]']);
  const refreshedDocs = await browser.waitFor(
    `(() => {
      const hasDoc = Boolean(document.querySelector('.doc-item'));
      const text = document.body.textContent;
      return hasDoc && !text.includes('You must change your temporary password before using the portal.') && !text.includes('Set a new password to continue');
    })()`,
    { timeoutMs: 10000 }
  );
  check(
    'forced password change clears the stale error and reloads My documents without reload',
    refreshedDocs.ok,
    JSON.stringify(browser.evalJson(`({
      hasDoc: Boolean(document.querySelector('.doc-item')),
      body: document.body.textContent.slice(0, 300)
    })`))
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
