import { useState } from 'react';
import { api } from '../api.js';
import { useToast } from '../toast.jsx';
import { Alert, Field, Modal } from '../ui.jsx';
import { countWorkdays, isWorkingDayStr } from '../format.js';

const DEFAULT_TYPES = ['Casual', 'Sick', 'Earned', 'Comp Off', 'Unpaid'];

export default function ApplyLeaveModal({ balances = null, employees = null, holidays = null, onClose, onApplied }) {
  const toast = useToast();
  const types = balances ? balances.map((b) => b.type) : DEFAULT_TYPES;
  const [form, setForm] = useState({
    employee_id: employees && employees.length > 0 ? String(employees[0].id) : '',
    leave_type: types[0],
    start_date: '',
    end_date: '',
    half_day: false,
    reason: ''
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  let days = 0;
  if (form.start_date && form.end_date && form.start_date <= form.end_date) {
    if (form.half_day) {
      days = form.start_date === form.end_date && isWorkingDayStr(form.start_date, holidays) ? 0.5 : 0;
    } else {
      days = countWorkdays(form.start_date, form.end_date, holidays);
    }
  }

  function update(field) {
    return (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  }

  function toggleHalfDay(checked) {
    setForm((prev) => ({
      ...prev,
      half_day: checked,
      end_date: checked && prev.start_date ? prev.start_date : prev.end_date
    }));
  }

  function onStartChange(event) {
    const value = event.target.value;
    setForm((prev) => ({
      ...prev,
      start_date: value,
      end_date: prev.half_day ? value : prev.end_date
    }));
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = {
        leave_type: form.leave_type,
        start_date: form.start_date,
        end_date: form.half_day ? form.start_date : form.end_date,
        half_day: form.half_day,
        reason: form.reason
      };
      if (employees) payload.employee_id = Number(form.employee_id);
      await api('/leaves', { method: 'POST', body: payload });
      toast.success(employees ? 'Leave request created for the employee.' : 'Leave request submitted for review.');
      onApplied();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const daysNote =
    form.start_date && (form.end_date || form.half_day)
      ? form.half_day
        ? days === 0.5
          ? 'Half-day leave (0.5 day) for this working date.'
          : 'Half-day leave needs a single working date (not a weekend or holiday).'
        : days > 0
          ? `${days} working day${days === 1 ? '' : 's'} will be counted. Weekends and holidays are excluded.`
          : 'The selected dates contain no working days.'
      : 'Weekends and company holidays are not counted as leave days.';

  const crossesYear =
    !form.half_day && form.start_date && form.end_date && form.start_date.slice(0, 4) < form.end_date.slice(0, 4);

  const selectedBalance = balances?.find((b) => b.type === form.leave_type);
  const typeHint =
    balances && selectedBalance && selectedBalance.entitlement !== null
      ? `${selectedBalance.available} day${selectedBalance.available === 1 ? '' : 's'} available this year`
      : balances && selectedBalance && selectedBalance.entitlement === null
        ? 'No cap on this leave type'
        : undefined;

  return (
    <Modal
      open
      title={employees ? 'Apply leave for an employee' : 'Apply for leave'}
      onClose={() => {
        if (!busy) onClose();
      }}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="apply-leave-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Submitting…' : 'Submit request'}
          </button>
        </>
      }
    >
      <form id="apply-leave-form" className="modal-form" onSubmit={submit}>
        {error ? <Alert>{error}</Alert> : null}
        <div className="form-grid">
          {employees ? (
            <div className="span-2">
              <Field label="Employee" htmlFor="leave-employee">
                <select
                  id="leave-employee"
                  className="input"
                  value={form.employee_id}
                  onChange={update('employee_id')}
                  required
                >
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.first_name} {emp.last_name} ({emp.employee_code})
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : null}

          <Field label="Leave type" htmlFor="leave-type" hint={typeHint}>
            <select id="leave-type" className="input" value={form.leave_type} onChange={update('leave_type')}>
              {types.map((type) => (
                <option key={type} value={type}>
                  {type}
                  {balances
                    ? (() => {
                        const balance = balances.find((b) => b.type === type);
                        if (!balance) return '';
                        return balance.entitlement === null ? ' (no cap)' : ` (${balance.available} available)`;
                      })()
                    : ''}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Start date" htmlFor="leave-start">
            <input
              id="leave-start"
              className="input"
              type="date"
              value={form.start_date}
              onChange={onStartChange}
              required
            />
          </Field>

          <Field label="End date" htmlFor="leave-end">
            <input
              id="leave-end"
              className="input"
              type="date"
              value={form.end_date}
              min={form.start_date || undefined}
              onChange={update('end_date')}
              disabled={form.half_day}
              required
            />
          </Field>

          <div className="span-2">
            <label className="check-row check-row-compact" htmlFor="leave-half-day">
              <input
                id="leave-half-day"
                type="checkbox"
                checked={form.half_day}
                onChange={(event) => toggleHalfDay(event.target.checked)}
              />
              <span>
                <strong>Half day (0.5 day)</strong>
                <span className="field-hint block">For a single working date, counted as half a day.</span>
              </span>
            </label>
          </div>

          <div className="span-2">
            <p className="leave-days-note" role="status">
              {daysNote}
          {crossesYear ? ' Each year’s days are taken from that year’s balance.' : ''}
            </p>
          </div>
          <div className="span-2">
            <Field label="Reason" htmlFor="leave-reason">
              <textarea
                id="leave-reason"
                className="input"
                rows={3}
                value={form.reason}
                onChange={update('reason')}
                required
                maxLength={500}
                placeholder="Briefly explain the reason for leave"
              />
            </Field>
          </div>
        </div>
      </form>
    </Modal>
  );
}
