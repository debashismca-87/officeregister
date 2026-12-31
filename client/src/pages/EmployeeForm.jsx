import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import { useEmailEnabled } from '../email.js';
import { Alert, Badge, ErrorBlock, Field, LoadingBlock, PageHeader } from '../ui.jsx';
import { roleLabel } from '../format.js';

const EMPTY_FORM = {
  first_name: '',
  last_name: '',
  email: '',
  phone: '',
  dob: '',
  gender: '',
  address: '',
  department_id: '',
  designation: '',
  joining_date: '',
  employment_type: 'Full-time',
  status: 'Active',
  monthly_salary: '',
  reporting_manager_id: '',
  probation_end_date: '',
  confirmation_date: '',
  exit_date: '',
  exit_reason: '',
  bank_name: '',
  bank_account: '',
  bank_ifsc: '',
  pan: '',
  uan: '',
  esi_number: '',
  pf_enabled: true,
  // null: work it out from the salary until someone chooses.
  eps_enabled: null,
  esi_enabled: false,
  pt_enabled: true
};

const PAY_DETAILS = [
  ['bank_name', 'Bank name', 'State Bank of India'],
  ['bank_account', 'Account number', '12345678901', 'Check it twice: salary goes to this account.'],
  ['bank_ifsc', 'IFSC', 'SBIN0001234'],
  ['pan', 'PAN', 'ABCDE1234F'],
  ['uan', 'UAN (provident fund)', '100200300400', '12 digits, from the EPFO site.'],
  ['esi_number', 'ESI number', '4100000001', '10 digits.']
];

/** Same rule as pensionEligible in server/statutory.mjs: basic within the PF limit. */
const pensionByDefault = (salary) => Number(salary) <= 25000;

export default function EmployeeForm({ mode }) {
  const isEdit = mode === 'edit';
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();

  const [form, setForm] = useState(EMPTY_FORM);
  const [departments, setDepartments] = useState([]);
  const [managers, setManagers] = useState([]);
  const [login, setLogin] = useState(null);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [createLogin, setCreateLogin] = useState(false);
  const [loginRole, setLoginRole] = useState('employee');
  const [loginPassword, setLoginPassword] = useState('');
  const emailEnabled = useEmailEnabled();

  useEffect(() => {
    let active = true;
    Promise.all([api('/departments'), api('/employees')])
      .then(([deptRes, empRes]) => {
        if (!active) return;
        setDepartments(deptRes.departments);
        setManagers(empRes.items.filter((emp) => emp.status !== 'Resigned'));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!isEdit) return;
    setLoading(true);
    setLoadError('');
    try {
      const res = await api(`/employees/${id}`);
      const emp = res.employee;
      setForm({
        first_name: emp.first_name || '',
        last_name: emp.last_name || '',
        email: emp.email || '',
        phone: emp.phone || '',
        dob: emp.dob || '',
        gender: emp.gender || '',
        address: emp.address || '',
        department_id: emp.department_id ? String(emp.department_id) : '',
        designation: emp.designation || '',
        joining_date: emp.joining_date || '',
        employment_type: emp.employment_type || 'Full-time',
        status: emp.status || 'Active',
        monthly_salary: emp.monthly_salary ?? '',
        reporting_manager_id: emp.reporting_manager_id ? String(emp.reporting_manager_id) : '',
        probation_end_date: emp.probation_end_date || '',
        confirmation_date: emp.confirmation_date || '',
        exit_date: emp.exit_date || '',
        exit_reason: emp.exit_reason || '',
        bank_name: emp.bank_name || '',
        bank_account: emp.bank_account || '',
        bank_ifsc: emp.bank_ifsc || '',
        pan: emp.pan || '',
        uan: emp.uan || '',
        esi_number: emp.esi_number || '',
        pf_enabled: Boolean(emp.pf_enabled),
        eps_enabled: Boolean(emp.eps_enabled),
        esi_enabled: Boolean(emp.esi_enabled),
        pt_enabled: Boolean(emp.pt_enabled)
      });
      setLogin(res.login ?? null);
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id, isEdit]);

  useEffect(() => {
    load();
  }, [load]);

  function update(field) {
    return (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  }

  function toggleFlag(field) {
    return (event) => setForm((prev) => ({ ...prev, [field]: event.target.checked }));
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const resigned = form.status === 'Resigned';
      const payload = {
        ...form,
        department_id: form.department_id ? Number(form.department_id) : null,
        reporting_manager_id: form.reporting_manager_id ? Number(form.reporting_manager_id) : null,
        probation_end_date: form.probation_end_date || null,
        confirmation_date: form.confirmation_date || null,
        exit_date: resigned ? form.exit_date || null : null,
        exit_reason: resigned ? form.exit_reason : '',
        monthly_salary: form.monthly_salary === '' ? '' : Number(form.monthly_salary)
      };
      if (!isEdit && createLogin) {
        payload.create_login = true;
        payload.login_role = loginRole;
        payload.login_password = loginPassword;
      }

      if (isEdit) {
        await api(`/employees/${id}`, { method: 'PUT', body: payload });
        toast.success('Employee details updated.');
        navigate(`/employees/${id}`);
      } else {
        const res = await api('/employees', { method: 'POST', body: payload });
        toast.success(
          `${res.employee.first_name} ${res.employee.last_name} was added. An onboarding checklist was created.${res.invited ? ' An invitation email is on its way.' : ''}`
        );
        navigate(`/employees/${res.employee.id}`);
      }
    } catch (err) {
      setError(err.message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  }

  const backTo = isEdit ? `/employees/${id}` : '/employees';

  if (loading) {
    return (
      <>
        <PageHeader title="Edit employee" />
        <LoadingBlock label="Loading employee record" />
      </>
    );
  }
  if (loadError) {
    return (
      <>
        <PageHeader title="Edit employee" />
        <ErrorBlock message={loadError} onRetry={load} />
      </>
    );
  }

  const managerOptions = managers.filter((emp) => String(emp.id) !== String(id));

  // Owner decision Q1: pay fields cannot be changed for yourself, and pay changes for
  // HR/administrator records require a company owner.
  const editingSelf = isEdit && user.employeeId != null && String(user.employeeId) === String(id);
  const staffTarget = Boolean(login && (login.role === 'admin' || login.role === 'hr'));
  // Q9: a sole active company owner may change their own salary/statutory settings.
  const selfPayBlocked = editingSelf && !(user.isOwner && user.soleOwner);
  const payLocked = isEdit && (selfPayBlocked || (staffTarget && !user.isOwner));
  const payLockReason = selfPayBlocked
    ? user.isOwner
      ? 'Another company owner must change your salary, bank or statutory details.'
      : 'You cannot change your own salary, bank or statutory details.'
    : staffTarget
      ? 'Only a company owner can change salary, bank and statutory details for HR and administrators.'
      : '';

  return (
    <>
      <PageHeader
        title={isEdit ? 'Edit employee' : 'Add employee'}
        subtitle={
          isEdit
            ? `${form.first_name} ${form.last_name} · ${form.designation || 'Employee'}`
            : 'Create an employee record. An onboarding checklist is generated automatically.'
        }
        actions={
          <Link to={backTo} className="btn btn-secondary">
            <ChevronLeft size={16} aria-hidden="true" /> Back
          </Link>
        }
      />

      <form className="form-page" onSubmit={submit}>
        {error ? <Alert>{error}</Alert> : null}

        <section className="panel">
          <div className="panel-head">
            <h2>Personal details</h2>
          </div>
          <div className="panel-body">
            <div className="form-grid">
              <Field label="First name" htmlFor="first_name">
                <input
                  id="first_name"
                  className="input"
                  value={form.first_name}
                  onChange={update('first_name')}
                  required
                />
              </Field>
              <Field label="Last name" htmlFor="last_name">
                <input
                  id="last_name"
                  className="input"
                  value={form.last_name}
                  onChange={update('last_name')}
                  required
                />
              </Field>
              <Field label="Email" htmlFor="email">
                <input
                  id="email"
                  className="input"
                  type="email"
                  value={form.email}
                  onChange={update('email')}
                  required
                />
              </Field>
              <Field label="Phone" htmlFor="phone">
                <input
                  id="phone"
                  className="input"
                  type="tel"
                  value={form.phone}
                  onChange={update('phone')}
                  placeholder="+91 98XXX XXXXX"
                />
              </Field>
              <Field label="Date of birth" htmlFor="dob">
                <input id="dob" className="input" type="date" value={form.dob} onChange={update('dob')} />
              </Field>
              <Field label="Gender" htmlFor="gender">
                <select id="gender" className="input" value={form.gender} onChange={update('gender')}>
                  <option value="">Not specified</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </Field>
              <div className="span-2">
                <Field label="Address" htmlFor="address">
                  <textarea
                    id="address"
                    className="input"
                    rows={2}
                    value={form.address}
                    onChange={update('address')}
                  />
                </Field>
              </div>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Employment</h2>
          </div>
          <div className="panel-body">
            <div className="form-grid">
              <Field label="Department" htmlFor="department_id">
                <select
                  id="department_id"
                  className="input"
                  value={form.department_id}
                  onChange={update('department_id')}
                  required
                >
                  <option value="">Select department</option>
                  {departments.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Designation" htmlFor="designation">
                <input
                  id="designation"
                  className="input"
                  value={form.designation}
                  onChange={update('designation')}
                  required
                />
              </Field>
              <Field label="Joining date" htmlFor="joining_date">
                <input
                  id="joining_date"
                  className="input"
                  type="date"
                  value={form.joining_date}
                  onChange={update('joining_date')}
                  required
                />
              </Field>
              <Field label="Employment type" htmlFor="employment_type">
                <select
                  id="employment_type"
                  className="input"
                  value={form.employment_type}
                  onChange={update('employment_type')}
                >
                  <option value="Full-time">Full-time</option>
                  <option value="Part-time">Part-time</option>
                  <option value="Contract">Contract</option>
                  <option value="Intern">Intern</option>
                </select>
              </Field>
              <Field label="Status" htmlFor="status">
                <select id="status" className="input" value={form.status} onChange={update('status')}>
                  <option value="Active">Active</option>
                  <option value="On Leave">On Leave</option>
                  <option value="Resigned">Resigned</option>
                </select>
              </Field>
              <Field label="Reporting manager" htmlFor="reporting_manager_id">
                <select
                  id="reporting_manager_id"
                  className="input"
                  value={form.reporting_manager_id}
                  onChange={update('reporting_manager_id')}
                >
                  <option value="">No reporting manager</option>
                  {managerOptions.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.first_name} {emp.last_name} ({emp.designation})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Probation end date" htmlFor="probation_end_date">
                <input
                  id="probation_end_date"
                  className="input"
                  type="date"
                  value={form.probation_end_date}
                  onChange={update('probation_end_date')}
                />
              </Field>
              <Field label="Confirmation date" htmlFor="confirmation_date">
                <input
                  id="confirmation_date"
                  className="input"
                  type="date"
                  value={form.confirmation_date}
                  onChange={update('confirmation_date')}
                />
              </Field>
            </div>
          </div>
        </section>

        {form.status === 'Resigned' ? (
          <section className="panel">
            <div className="panel-head">
              <h2>Exit details</h2>
            </div>
            <div className="panel-body">
              <div className="form-grid">
                <Field label="Exit date" htmlFor="exit_date">
                  <input
                    id="exit_date"
                    className="input"
                    type="date"
                    value={form.exit_date}
                    onChange={update('exit_date')}
                    min={form.joining_date || undefined}
                    required={form.status === 'Resigned'}
                  />
                </Field>
                <Field label="Exit reason" htmlFor="exit_reason">
                  <input
                    id="exit_reason"
                    className="input"
                    value={form.exit_reason}
                    onChange={update('exit_reason')}
                    placeholder="e.g. Better opportunity"
                    maxLength={500}
                  />
                </Field>
              </div>
            </div>
          </section>
        ) : null}

        <section className="panel">
          <div className="panel-head">
            <h2>Compensation & statutory</h2>
          </div>
          <div className="panel-body">
            <div className="form-grid">
              <Field
                label="Monthly salary (₹)"
                htmlFor="monthly_salary"
                hint={payLocked ? payLockReason : 'Used as the basic salary when payroll is generated.'}
              >
                <input
                  id="monthly_salary"
                  className="input"
                  type="number"
                  min="0"
                  step="1"
                  value={form.monthly_salary}
                  onChange={update('monthly_salary')}
                  disabled={payLocked}
                  required
                />
              </Field>
              <div className="field">
                <span className="field-label">Statutory deductions</span>
                <div className="check-inline">
                  <label className="check-inline-item" htmlFor="pf_enabled">
                    <input
                      id="pf_enabled"
                      type="checkbox"
                      checked={form.pf_enabled}
                      onChange={toggleFlag('pf_enabled')}
                      disabled={payLocked}
                    />
                    <span>Provident Fund (PF 12%, up to ₹3,000)</span>
                  </label>
                  {form.pf_enabled ? (
                    <label className="check-inline-item" htmlFor="eps_enabled">
                      <input
                        id="eps_enabled"
                        type="checkbox"
                        checked={form.eps_enabled ?? pensionByDefault(form.monthly_salary)}
                        onChange={toggleFlag('eps_enabled')}
                        disabled={payLocked}
                      />
                      <span>Pension member (EPS): not if basic was above ₹25,000 on joining, or from age 58</span>
                    </label>
                  ) : null}
                  <label className="check-inline-item" htmlFor="esi_enabled">
                    <input
                      id="esi_enabled"
                      type="checkbox"
                      checked={form.esi_enabled}
                      onChange={toggleFlag('esi_enabled')}
                      disabled={payLocked}
                    />
                    <span>ESI (0.75%, monthly basic up to ₹21,000)</span>
                  </label>
                  <label className="check-inline-item" htmlFor="pt_enabled">
                    <input
                      id="pt_enabled"
                      type="checkbox"
                      checked={form.pt_enabled}
                      onChange={toggleFlag('pt_enabled')}
                      disabled={payLocked}
                    />
                    <span>Professional tax (West Bengal slab, up to ₹208)</span>
                  </label>
                </div>
                <p className="field-hint">
                  {payLocked
                    ? payLockReason
                    : 'Defaults are applied when payroll is generated; amounts can be adjusted per payslip.'}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Bank and statutory numbers</h2>
          </div>
          <div className="panel-body">
            <div className="form-grid">
              {PAY_DETAILS.map(([field, label, placeholder, hint]) => (
                <Field key={field} label={label} htmlFor={field} hint={hint}>
                  <input
                    id={field}
                    className="input"
                    value={form[field]}
                    onChange={update(field)}
                    placeholder={placeholder}
                    autoComplete="off"
                    inputMode={/^\d+$/.test(placeholder) ? 'numeric' : undefined}
                    maxLength={80}
                    disabled={payLocked}
                  />
                </Field>
              ))}
            </div>
            <p className="field-hint">
              {payLocked ? payLockReason : 'Optional, but needed for the bank payment, PF and ESI files. Only HR, administrators and the employee can see these.'}
            </p>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Portal access</h2>
          </div>
          <div className="panel-body">
            {isEdit ? (
              login ? (
                <div className="portal-status">
                  <div className="portal-status-row">
                    <span>
                      <strong>{login.email}</strong>
                      <span className="field-hint block">Signs in with this email address.</span>
                    </span>
                    <span className="portal-badges">
                      <Badge tone={login.role === 'admin' ? 'violet' : login.role === 'hr' ? 'blue' : 'green'}>
                        {roleLabel(login.role)}
                      </Badge>
                      <Badge tone={login.active ? 'green' : 'neutral'}>
                        {login.active ? 'Active' : 'Inactive'}
                      </Badge>
                      {login.must_change_password ? <Badge tone="amber">Temporary password</Badge> : null}
                    </span>
                  </div>
                  <p className="field-hint">
                    Password and role changes are managed by an administrator under Portal users.
                  </p>
                </div>
              ) : (
                <p className="field-hint">
                  No portal login is linked to this employee. An administrator can create one from Portal users.
                </p>
              )
            ) : (
              <>
                <label className="check-row" htmlFor="create_login">
                  <input
                    id="create_login"
                    type="checkbox"
                    checked={createLogin}
                    onChange={(event) => setCreateLogin(event.target.checked)}
                  />
                  <span>
                    <strong>Create a portal login for this employee</strong>
                    <span className="field-hint block">
                      {emailEnabled
                        ? 'The employee gets an email with a link to choose a password, and signs in with the email address above.'
                        : 'The employee signs in with the email address above and the password you set here. They will be asked to choose a new password on first sign-in.'}
                    </span>
                  </span>
                </label>

                {createLogin ? (
                  <div className="form-grid portal-grid">
                    <Field label="Role" htmlFor="login_role">
                      <select
                        id="login_role"
                        className="input"
                        value={loginRole}
                        onChange={(event) => setLoginRole(event.target.value)}
                      >
                        <option value="employee">Employee</option>
                        <option value="hr">HR</option>
                        {user.role === 'admin' ? <option value="admin">Admin</option> : null}
                      </select>
                    </Field>
                    <Field
                      label={emailEnabled ? 'Temporary password (optional)' : 'Temporary password'}
                      htmlFor="login_password"
                      hint={
                        emailEnabled
                          ? 'Leave blank to let the employee choose one from the email.'
                          : 'At least 10 characters. Share it with the employee securely.'
                      }
                    >
                      <input
                        id="login_password"
                        className="input"
                        type="text"
                        autoComplete="new-password"
                        value={loginPassword}
                        onChange={(event) => setLoginPassword(event.target.value)}
                        required={!emailEnabled}
                        minLength={10}
                      />
                    </Field>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </section>

        <div className="form-actions">
          <Link to={backTo} className="btn btn-secondary">
            Cancel
          </Link>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Add employee'}
          </button>
        </div>
      </form>
    </>
  );
}
