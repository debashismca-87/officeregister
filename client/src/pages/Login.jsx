import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { useEmailEnabled } from '../email.js';
import { Field } from '../ui.jsx';

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const emailEnabled = useEmailEnabled();

  if (user) return <Navigate to="/dashboard" replace />;

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const loggedIn = await login(email.trim(), password);
      const destination = loggedIn.mustChangePassword
        ? '/profile'
        : loggedIn.employmentAccess === 'alumni'
          ? '/payroll'
          : location.state?.from || '/dashboard';
      navigate(destination, { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <section className="login-brand" aria-label="About the portal">
        <div className="login-brand-top">
          <span className="brand-mark lg" aria-hidden="true">
            CE
          </span>
          <h1>Chakraborty Enterprise</h1>
          <p>Employee records, attendance, leave and payroll for every department, in one place.</p>
        </div>

        {/* Demo accounts are a development-only convenience; production builds exclude them. */}
        {import.meta.env.DEV ? (
          <div className="login-demo">
            <h2>Demo accounts</h2>
            {[
              { label: 'Administrator', email: 'admin@chakraborty.in', password: 'Admin@123' },
              { label: 'HR', email: 'hr@chakraborty.in', password: 'Hr@1234' },
              { label: 'Employee', email: 'priya.sen@chakraborty.in', password: 'Welcome@123' }
            ].map((account) => (
              <div key={account.email} className="demo-account">
                <div className="who">
                  <strong>{account.label}</strong>
                  <span>
                    {account.email} · {account.password}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setEmail(account.email);
                    setPassword(account.password);
                    setError('');
                  }}
                >
                  Use
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="login-form-side">
        <div className="login-form">
          <h2>Sign in</h2>
          <p className="page-sub">Use your Chakraborty Enterprise portal credentials.</p>

          <form onSubmit={submit} className="login-fields">
            <Field label="Work email" htmlFor="login-email">
              <input
                id="login-email"
                className="input"
                type="email"
                autoComplete="username"
                placeholder="name@chakraborty.in"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                autoFocus
              />
            </Field>

            <Field label="Password" htmlFor="login-password">
              <input
                id="login-password"
                className="input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </Field>

            {error ? (
              <div className="alert alert-error" role="alert">
                {error}
              </div>
            ) : null}

            <button type="submit" className="btn btn-primary btn-block btn-tall" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
              {!busy ? <ArrowRight size={16} aria-hidden="true" /> : null}
            </button>
          </form>

          <p className="login-foot">
            {emailEnabled ? (
              <Link to="/forgot-password" className="btn-link">
                Forgot your password?
              </Link>
            ) : (
              'Forgot your password? Contact your portal administrator to reset it.'
            )}
          </p>
        </div>
      </section>
    </div>
  );
}
