import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../toast.jsx';
import { Alert, Field, Modal } from '../ui.jsx';
import { currentYear, formatDate } from '../format.js';

/** HR corrects a balance: leave taken before the portal was in use, or a comp off they grant. */
export default function LeaveAdjustModal({ employee, onClose, onChanged }) {
  const toast = useToast();
  const thisYear = Number(currentYear());
  const [form, setForm] = useState({ leave_type: 'Earned', year: String(thisYear), days: '', reason: '' });
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api(`/leaves/adjustments?employeeId=${employee.id}`).then((res) => setItems(res.items));
  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, []);

  const update = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));

  async function run(action, message) {
    setBusy(true);
    setError('');
    try {
      await action();
      const [{ balances }] = await Promise.all([api(`/leaves/balance?employeeId=${employee.id}`), load()]);
      onChanged(balances);
      toast.success(message);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    const body = { ...form, employee_id: employee.id, year: Number(form.year), days: Number(form.days) };
    if (await run(() => api('/leaves/adjustments', { method: 'POST', body }), 'Leave balance changed.')) {
      setForm((prev) => ({ ...prev, days: '', reason: '' }));
    }
  }

  return (
    <Modal
      open
      title={`Change leave balance · ${employee.first_name} ${employee.last_name}`}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
          <button type="submit" form="leave-adjust-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save change'}
          </button>
        </>
      }
    >
      <form id="leave-adjust-form" className="modal-form" onSubmit={save}>
        {error ? <Alert>{error}</Alert> : null}
        <div className="form-grid">
          <Field label="Leave type" htmlFor="adjust-type">
            <select id="adjust-type" className="input" value={form.leave_type} onChange={update('leave_type')}>
              {['Earned', 'Comp Off', 'Casual', 'Sick'].map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          </Field>
          <Field label="Year" htmlFor="adjust-year">
            <select id="adjust-year" className="input" value={form.year} onChange={update('year')}>
              {[thisYear - 1, thisYear, thisYear + 1].map((year) => (
                <option key={year}>{year}</option>
              ))}
            </select>
          </Field>
          <Field label="Days" htmlFor="adjust-days" hint="Use a minus number to take days away, such as -3.">
            <input id="adjust-days" className="input" type="number" step="0.5" value={form.days} onChange={update('days')} required />
          </Field>
          <Field label="Reason" htmlFor="adjust-reason" hint="The employee sees this.">
            <input id="adjust-reason" className="input" value={form.reason} onChange={update('reason')} maxLength={300} required />
          </Field>
        </div>
      </form>
      {items.length > 0 ? (
        <ul className="plain-list" aria-label="Earlier changes">
          {items.map((item) => (
            <li key={item.id}>
              <div>
                <strong>
                  {item.days > 0 ? '+' : ''}
                  {item.days} {item.leave_type}, {item.year}
                </strong>
                <p className="field-hint">
                  {item.reason} · {item.created_by_name}, {formatDate(item.created_at.slice(0, 10))}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-ghost-danger"
                onClick={() => run(() => api(`/leaves/adjustments/${item.id}`, { method: 'DELETE' }), 'Change removed.')}
                disabled={busy}
                aria-label={`Remove change of ${item.days} ${item.leave_type} for ${item.year}`}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </Modal>
  );
}
