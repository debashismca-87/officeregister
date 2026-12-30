import { useState } from 'react';
import { Upload } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import { Alert, Avatar, Badge, Field, PageHeader, StatusBadge } from '../ui.jsx';
import { roleLabel } from '../format.js';

export default function Profile() {
  const { user, employee, refresh } = useAuth();
  const toast = useToast();

  const [passwords, setPasswords] = useState({ current: '', next: '', confirm: '' });
  const [pwError, setPwError] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);

  async function changePassword(event) {
    event.preventDefault();
    setPwError('');
    if (passwords.next.length < 6) {
      setPwError('New password must be at least 6 characters.');
      return;
    }
    if (passwords.next !== passwords.confirm) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    setPwBusy(true);
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: { current_password: passwords.current, new_password: passwords.next }
      });
      toast.success('Password updated.');
      setPasswords({ current: '', next: '', confirm: '' });
      await refresh();
    } catch (err) {
      setPwError(err.message);
    } finally {
      setPwBusy(false);
    }
  }

  async function handlePhotoFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !employee) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      toast.error('Choose a PNG, JPG or WebP image.');
      return;
    }
    if (file.size > 1024 * 1024) {
      toast.error('Profile photo must be 1 MB or smaller.');
      return;
    }
    setPhotoBusy(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Could not read that image.'));
        reader.readAsDataURL(file);
      });
      await api(`/employees/${employee.id}/photo`, { method: 'PATCH', body: { photo: dataUrl } });
      await refresh();
      toast.success('Profile photo updated.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function removePhoto() {
    if (!employee) return;
    setPhotoBusy(true);
    try {
      await api(`/employees/${employee.id}/photo`, { method: 'PATCH', body: { photo: null } });
      await refresh();
      toast.success('Profile photo removed.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPhotoBusy(false);
    }
  }

  const firstName = employee?.first_name || user.name.split(' ')[0];
  const lastName = employee?.last_name || user.name.split(' ').slice(1).join(' ');

  return (
    <>
      <PageHeader title="Profile" subtitle="Your portal account, password and linked employee record." />

      {user.mustChangePassword ? (
        <Alert tone="warning">
          <span>
            <strong>Set a new password to continue.</strong> You are signed in with a temporary password created by an
            administrator. Choose a new password below; other pages unlock once it is changed.
          </span>
        </Alert>
      ) : null}

      <div className="dash-grid">
        <section className="panel col-5" aria-labelledby="account-heading">
          <div className="panel-head">
            <h2 id="account-heading">Account</h2>
          </div>
          <div className="panel-body">
            <div className="review-person" style={{ marginBottom: 16 }}>
              <div className="profile-photo-wrap">
                <Avatar
                  first={firstName}
                  last={lastName}
                  deptCode={employee?.department_code}
                  photo={employee?.photo}
                  size="lg"
                />
                {employee ? (
                  <div className="profile-photo-actions">
                    <label className="btn btn-secondary btn-sm">
                      <Upload size={13} aria-hidden="true" /> {photoBusy ? 'Saving…' : employee.photo ? 'Change' : 'Add photo'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handlePhotoFile}
                        disabled={photoBusy}
                        hidden
                      />
                    </label>
                    {employee.photo ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm btn-danger-text"
                        onClick={removePhoto}
                        disabled={photoBusy}
                      >
                        Remove
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div>
                <p className="profile-name">{employee ? `${employee.first_name} ${employee.last_name}` : user.name}</p>
                <p className="list-item-meta">{user.email}</p>
              </div>
            </div>
            <dl className="dl">
              <div>
                <dt>Portal role</dt>
                <dd>
                  <Badge tone={user.role === 'admin' ? 'violet' : user.role === 'hr' ? 'blue' : 'neutral'}>
                    {roleLabel(user.role)}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt>Account status</dt>
                <dd>
                  <Badge tone="green">Active</Badge>
                </dd>
              </div>
              <div>
                <dt>Employee code</dt>
                <dd>{employee?.employee_code || 'Not linked'}</dd>
              </div>
              <div>
                <dt>Department</dt>
                <dd>{employee?.department_name || '—'}</dd>
              </div>
            </dl>
          </div>
        </section>

        <section className="panel col-7" aria-labelledby="password-heading">
          <div className="panel-head">
            <h2 id="password-heading">Change password</h2>
          </div>
          <div className="panel-body">
            <form className="modal-form" onSubmit={changePassword}>
              {pwError ? <Alert>{pwError}</Alert> : null}
              <div className="form-grid">
                <div className="span-2">
                  <Field label="Current password" htmlFor="pw-current">
                    <input
                      id="pw-current"
                      className="input"
                      type="password"
                      autoComplete="current-password"
                      value={passwords.current}
                      onChange={(event) =>
                        setPasswords((prev) => ({ ...prev, current: event.target.value }))
                      }
                      required
                    />
                  </Field>
                </div>
                <Field label="New password" htmlFor="pw-next" hint="At least 6 characters.">
                  <input
                    id="pw-next"
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    value={passwords.next}
                    onChange={(event) =>
                      setPasswords((prev) => ({ ...prev, next: event.target.value }))
                    }
                    required
                  />
                </Field>
                <Field label="Confirm new password" htmlFor="pw-confirm">
                  <input
                    id="pw-confirm"
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    value={passwords.confirm}
                    onChange={(event) =>
                      setPasswords((prev) => ({ ...prev, confirm: event.target.value }))
                    }
                    required
                  />
                </Field>
              </div>
              <div className="form-actions form-actions-inline">
                <button type="submit" className="btn btn-primary" disabled={pwBusy}>
                  {pwBusy ? 'Updating…' : 'Update password'}
                </button>
              </div>
            </form>
          </div>
        </section>

        <section className="panel col-12" aria-labelledby="record-heading">
          <div className="panel-head">
            <h2 id="record-heading">Employee record</h2>
          </div>
          <div className="panel-body">
            {employee ? (
              <>
                <dl className="dl">
                  <div>
                    <dt>Employee code</dt>
                    <dd>{employee.employee_code}</dd>
                  </div>
                  <div>
                    <dt>Designation</dt>
                    <dd>{employee.designation}</dd>
                  </div>
                  <div>
                    <dt>Department</dt>
                    <dd>{employee.department_name || '—'}</dd>
                  </div>
                  <div>
                    <dt>Employment status</dt>
                    <dd>
                      <StatusBadge status={employee.status} />
                    </dd>
                  </div>
                  <div>
                    <dt>Work email</dt>
                    <dd>{employee.employee_email}</dd>
                  </div>
                  <div>
                    <dt>Phone</dt>
                    <dd>{employee.phone || '—'}</dd>
                  </div>
                </dl>
                <p className="field-hint" style={{ marginTop: 14 }}>
                  To correct your employee details, contact the HR team. Only administrators can change your portal
                  role or email address.
                </p>
              </>
            ) : (
              <p className="confirm-text">
                Your portal account is not linked to an employee record. HR can link it so self-service attendance,
                leave and payslips become available.
              </p>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
