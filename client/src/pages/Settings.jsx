import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import { Alert, Badge, ErrorBlock, Field, LoadingBlock, PageHeader } from '../ui.jsx';
import { currentMonth, currentYear, formatDate, formatMonth, todayStr } from '../format.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const SATURDAYS = [
  ['', 'Every Saturday'],
  ['2,4', '2nd and 4th Saturday'],
  ['1,3', '1st and 3rd Saturday'],
  ['1,3,5', '1st, 3rd and 5th Saturday']
];

const daysOff = ({ weekly_off: days, saturdays }) =>
  WEEK.filter((day) => days.includes(day))
    .map((day) =>
      day === 6 && saturdays ? (SATURDAYS.find(([key]) => key === saturdays.join(','))?.[1] ?? `Saturday ${saturdays.join(', ')}`) : DAYS[day]
    )
    .join(', ') || 'none';

export default function Settings() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    api('/settings').then(setData).catch((err) => setError(err.message));
  };
  useEffect(() => {
    if (user.isOwner) load();
  }, [user.isOwner]);

  if (!user.isOwner) return <Navigate to="/dashboard" replace />;

  /** Sends a change. Throws on failure, so the form can show why. */
  async function save(path, method, body) {
    const res = await api(`/settings/${path}`, { method, body });
    setData(res);
    refresh();
    toast.success(
      `Settings saved.${res.leave_updated ? ` ${res.leave_updated} leave request${res.leave_updated === 1 ? ' was' : 's were'} counted again.` : ''}`
    );
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Company details and rules. Only company owners can see this page." />
      {error ? (
        <ErrorBlock message={error} onRetry={load} />
      ) : !data ? (
        <LoadingBlock label="Loading settings" />
      ) : (
        <div className="form-page">
          <CompanyForm company={data.company} save={save} />
          <WorkForm versions={data.rules.work} save={save} />
          <LeaveForm versions={data.rules.leave} start={data.leave_start} save={save} />
          <PayForm versions={data.rules.pay} save={save} />
        </div>
      )}
    </>
  );
}

function Section({ id, title, onSave, children, after }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSave();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel" aria-labelledby={`${id}-heading`}>
      <div className="panel-head">
        <h2 id={`${id}-heading`}>{title}</h2>
      </div>
      <form className="panel-body modal-form" id={`${id}-form`} onSubmit={submit}>
        {error ? <Alert>{error}</Alert> : null}
        <div className="form-grid">{children}</div>
        <div className="form-actions-inline">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
      {after}
    </section>
  );
}

/** Saved versions of a rule. One that has not started yet can be removed. */
function Versions({ name, versions, describe, when, save }) {
  const toast = useToast();
  const today = todayStr();
  const inUse = versions.find((version) => version.from <= today);
  return (
    <div className="panel-foot">
      <ul className="plain-list" aria-label="Rules by date">
        {versions.map((version) => (
          <li key={version.from}>
            <div>
              <strong>{version.from ? `From ${when(version.from)}` : 'From the start'}</strong>{' '}
              {version === inUse ? <Badge tone="green">In use</Badge> : version.from > today ? <Badge tone="blue">Planned</Badge> : null}
              <p className="field-hint">{describe(version.value)}</p>
            </div>
            {version.from > today ? (
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-ghost-danger"
                aria-label={`Remove the change planned from ${when(version.from)}`}
                onClick={() => save(`rules/${name}/${version.from}`, 'DELETE').catch((err) => toast.error(err.message))}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function useForm(initial) {
  const [form, setForm] = useState(initial);
  const set = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));
  return { form, set, update: (field) => (event) => set(field, event.target.value) };
}

function CompanyForm({ company, save }) {
  const { form, set, update } = useForm(company);
  const [logoError, setLogoError] = useState('');

  function chooseLogo(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 300 * 1000) {
      setLogoError('Choose a PNG or JPG of 300 KB or smaller.');
      return;
    }
    setLogoError('');
    const reader = new FileReader();
    reader.onload = () => set('logo', reader.result);
    reader.onerror = () => setLogoError('Could not read that image.');
    reader.readAsDataURL(file);
  }

  return (
    <Section id="company" title="Company details on payslips" onSave={() => save('company', 'PUT', form)}>
      <Field label="Company name" htmlFor="company-name">
        <input id="company-name" className="input" value={form.name} onChange={update('name')} maxLength={120} required />
      </Field>
      <Field label="Logo" htmlFor="company-logo" error={logoError} hint="Save after choosing. PNG or JPG, up to 300 KB.">
        <div className="logo-row">
          {form.logo ? <img src={form.logo} alt="Company logo" className="logo-preview" /> : null}
          <input id="company-logo" type="file" accept="image/png,image/jpeg" onChange={chooseLogo} />
          {form.logo ? (
            <button type="button" className="btn btn-ghost btn-sm btn-danger-text" onClick={() => set('logo', null)}>
              Remove
            </button>
          ) : null}
        </div>
      </Field>
      <div className="span-2">
        <Field label="Address" htmlFor="company-address">
          <textarea id="company-address" className="input" rows={2} value={form.address} onChange={update('address')} maxLength={300} />
        </Field>
      </div>
      <Field label="PF establishment code" htmlFor="company-pf">
        <input id="company-pf" className="input" value={form.pf_code} onChange={update('pf_code')} maxLength={30} />
      </Field>
      <Field label="ESI employer code" htmlFor="company-esi">
        <input id="company-esi" className="input" value={form.esi_code} onChange={update('esi_code')} maxLength={30} />
      </Field>
    </Section>
  );
}

function WorkForm({ versions, save }) {
  const { form, set, update } = useForm({ ...versions[0].value, effective_from: todayStr() });
  const toggle = (day) => () =>
    set('weekly_off', form.weekly_off.includes(day) ? form.weekly_off.filter((d) => d !== day) : [...form.weekly_off, day]);
  return (
    <Section
      id="work"
      title="Office hours and days off"
      onSave={() => save('rules/work', 'POST', form)}
      after={
        <Versions
          name="work"
          versions={versions}
          when={formatDate}
          save={save}
          describe={(value) => `Late after ${value.late_after}, overtime after ${value.overtime_after}. Days off: ${daysOff(value)}.`}
        />
      }
    >
      <Field label="Late after" htmlFor="work-late">
        <input id="work-late" className="input" type="time" value={form.late_after} onChange={update('late_after')} required />
      </Field>
      <Field label="Overtime after" htmlFor="work-overtime">
        <input id="work-overtime" className="input" type="time" value={form.overtime_after} onChange={update('overtime_after')} required />
      </Field>
      <fieldset className="field span-2 plain-fieldset">
        <legend className="field-label">Weekly days off</legend>
        <div className="day-checks">
          {WEEK.map((day) => (
            <label key={day} className="check-inline-item">
              <input type="checkbox" checked={form.weekly_off.includes(day)} onChange={toggle(day)} />
              <span>{DAYS[day]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {form.weekly_off.includes(6) ? (
        <Field label="Which Saturdays" htmlFor="work-saturdays">
          <select
            id="work-saturdays"
            className="input"
            value={form.saturdays?.join(',') ?? ''}
            onChange={(event) => set('saturdays', event.target.value ? event.target.value.split(',').map(Number) : null)}
          >
            {SATURDAYS.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label="Starts on" htmlFor="work-from" hint="Earlier days keep the old rule. Leave across the change is counted again.">
        <input id="work-from" className="input" type="date" value={form.effective_from} min={`${currentMonth()}-01`} onChange={update('effective_from')} required />
      </Field>
    </Section>
  );
}

function LeaveForm({ versions, start, save }) {
  const thisYear = Number(currentYear());
  const { form, set, update } = useForm({ ...versions[0].value, effective_from: `${thisYear}-01-01` });
  const toast = useToast();
  const number = (field, label, hint) => (
    <Field label={label} htmlFor={`leave-${field}`} hint={hint}>
      <input id={`leave-${field}`} className="input" type="number" min="0" max="365" step="0.5" value={form[field]} onChange={update(field)} required />
    </Field>
  );
  return (
    <Section
      id="leave"
      title="Leave"
      onSave={() => save('rules/leave', 'POST', form)}
      after={
        <>
          <Versions
            name="leave"
            versions={versions}
            when={(from) => from.slice(0, 4)}
            save={save}
            describe={(value) =>
              `Casual ${value.Casual}, sick ${value.Sick}, earned ${value.Earned}. Up to ${value.carry_max} earned days carry forward. ${value.prorate ? 'New staff get a part of the year.' : 'New staff get the full year.'}`
            }
          />
          <div className="panel-foot">
            <Field
              label="Count unused earned leave from"
              htmlFor="leave-start-year"
              hint="Pick the first year in which all leave was entered in the portal. Unused days of earlier years are not carried forward."
            >
              <select
                id="leave-start-year"
                className="input"
                value={start}
                onChange={(event) =>
                  save('leave-start', 'PUT', { year: Number(event.target.value) }).catch((err) => toast.error(err.message))
                }
              >
                {[...new Set([start, thisYear - 1, thisYear, thisYear + 1])].sort().map((year) => (
                  <option key={year}>{year}</option>
                ))}
              </select>
            </Field>
          </div>
        </>
      }
    >
      {number('Casual', 'Casual days a year')}
      {number('Sick', 'Sick days a year')}
      {number('Earned', 'Earned days a year')}
      {number('carry_max', 'Most earned days carried forward', 'Unused days above this end with the year.')}
      <label className="check-row check-row-compact span-2" htmlFor="leave-prorate">
        <input id="leave-prorate" type="checkbox" checked={form.prorate} onChange={(event) => set('prorate', event.target.checked)} />
        <span>
          <strong>New staff get a part of the year</strong>
          <span className="field-hint block">By months left. The joining month counts when they join by the 15th.</span>
        </span>
      </label>
      <Field label="Starts in" htmlFor="leave-from">
        <select id="leave-from" className="input" value={form.effective_from} onChange={update('effective_from')}>
          {[thisYear, thisYear + 1].map((year) => (
            <option key={year} value={`${year}-01-01`}>
              {year}
            </option>
          ))}
        </select>
      </Field>
    </Section>
  );
}

function PayForm({ versions, save }) {
  const { form, set, update } = useForm({ ...versions[0].value, effective_from: `${currentMonth()}-01` });
  return (
    <Section
      id="pay"
      title="Allowances"
      onSave={() => save('rules/pay', 'POST', form)}
      after={
        <Versions
          name="pay"
          versions={versions}
          when={(from) => formatMonth(from.slice(0, 7))}
          save={save}
          describe={(value) => `HRA ${value.hra}% and conveyance ${value.conveyance}% of basic.`}
        />
      }
    >
      <Field label="HRA (% of basic)" htmlFor="pay-hra">
        <input id="pay-hra" className="input" type="number" min="0" max="100" step="0.01" value={form.hra} onChange={update('hra')} required />
      </Field>
      <Field label="Conveyance (% of basic)" htmlFor="pay-conveyance">
        <input id="pay-conveyance" className="input" type="number" min="0" max="100" step="0.01" value={form.conveyance} onChange={update('conveyance')} required />
      </Field>
      <Field
        label="Starts from payroll of"
        htmlFor="pay-from"
        hint="Everyone's pay changes from this month. Recalculate payslips already generated for it."
      >
        <input
          id="pay-from"
          className="input"
          type="month"
          min={currentMonth()}
          value={form.effective_from.slice(0, 7)}
          onChange={(event) => set('effective_from', event.target.value ? `${event.target.value}-01` : '')}
          required
        />
      </Field>
    </Section>
  );
}
