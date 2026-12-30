import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Field } from '../ui.jsx';

function Page({ title, text, children }) {
  return (
    <main className="login-form-side login-single">
      <div className="login-form">
        <h2>{title}</h2>
        {text ? <p className="page-sub">{text}</p> : null}
        {children}
        <p className="login-foot">
          <Link to="/login" className="btn-link">
            Go to sign in
          </Link>
        </p>
      </div>
    </main>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await api('/auth/forgot-password', { method: 'POST', body: { email: email.trim() } });
      setSent(data.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <Page title="Check your email" text={sent}>
        <p className="login-foot">Nothing after a few minutes? Look in the spam folder, or ask your administrator.</p>
      </Page>
    );
  }
  return (
    <Page title="Forgot your password?" text="Enter your work email. We will send a link to choose a new password.">
      <form onSubmit={submit} className="login-fields">
        <Field label="Work email" htmlFor="forgot-email">
          <input
            id="forgot-email"
            className="input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoFocus
          />
        </Field>
        {error ? <Alert>{error}</Alert> : null}
        <button type="submit" className="btn btn-primary btn-block btn-tall" disabled={busy}>
          {busy ? 'Sending…' : 'Send link'}
        </button>
      </form>
    </Page>
  );
}

export function ResetPassword() {
  const { logout } = useAuth();
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Keep the one-time link out of the browser history.
  useEffect(() => {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (password !== again) {
      setError('The two passwords are not the same.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await api('/auth/reset-password', { method: 'POST', body: { token, password } });
      // Whoever was signed in on this browser may be someone else.
      logout();
      setDone(data.message);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (done) return <Page title="Password saved" text={done} />;
  if (!token) {
    return <Page title="This link is not complete" text="Open the link from the email again, or ask for a new one." />;
  }
  return (
    <Page title="Choose your password">
      <form onSubmit={submit} className="login-fields">
        <Field label="New password" htmlFor="reset-password" hint="At least 10 characters.">
          <input
            id="reset-password"
            className="input"
            type="password"
            autoComplete="new-password"
            minLength={10}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            autoFocus
          />
        </Field>
        <Field label="New password again" htmlFor="reset-again">
          <input
            id="reset-again"
            className="input"
            type="password"
            autoComplete="new-password"
            minLength={10}
            value={again}
            onChange={(event) => setAgain(event.target.value)}
            required
          />
        </Field>
        {error ? (
          <Alert>
            {error}{' '}
            <Link to="/forgot-password" className="btn-link">
              Get a new link
            </Link>
          </Alert>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block btn-tall" disabled={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
      </form>
    </Page>
  );
}
