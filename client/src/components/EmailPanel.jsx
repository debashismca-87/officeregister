import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useToast } from '../toast.jsx';
import { Badge } from '../ui.jsx';

/** Company owners only: whether the portal can send email, and a way to try it. */
export default function EmailPanel() {
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api('/email')
      .then(setStatus)
      .catch(() => setStatus(null));
  useEffect(() => {
    load();
  }, []);

  if (!status) return null;

  async function sendTest() {
    setBusy(true);
    try {
      toast.success((await api('/email/test', { method: 'POST' })).message);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
      load();
    }
  }

  return (
    <section className="panel email-panel" aria-label="Email">
      <div>
        <strong>Email</strong> <Badge tone={status.enabled ? 'green' : 'neutral'}>{status.enabled ? 'On' : 'Off'}</Badge>
        <p className="field-hint">
          {status.enabled
            ? `Notifications and password links are sent from ${status.from} through ${status.provider === 'resend' ? 'Resend' : 'SMTP'}.`
            : status.problem || 'Set up Resend or SMTP on the server to send notifications and password links.'}
        </p>
        {status.lastError ? <p className="field-error">Last failure: {status.lastError}</p> : null}
      </div>
      {status.enabled ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={sendTest} disabled={busy}>
          {busy ? 'Sending…' : 'Send test email'}
        </button>
      ) : null}
    </section>
  );
}
