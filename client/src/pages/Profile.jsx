import { useEffect, useState } from 'react';
import { Download, FileText, Upload } from 'lucide-react';
import { api, apiDownload, saveBlob, setToken } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import { forgetPhotos } from '../photos.js';
import PayDetails from '../components/PayDetails.jsx';
import { Alert, Avatar, Badge, Field, PageHeader, StatusBadge } from '../ui.jsx';
import { formatDate, roleLabel } from '../format.js';

export default function Profile() {
  const { user, employee, refresh } = useAuth();
  const toast = useToast();

  const [passwords, setPasswords] = useState({ current: '', next: '', confirm: '' });
  const [pwError, setPwError] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [documents, setDocuments] = useState(null);
  const [docError, setDocError] = useState('');
  const [downloadingId, setDownloadingId] = useState(null);
  const [payDetails, setPayDetails] = useState(null);

  useEffect(() => {
    if (!employee) return undefined;
    let active = true;
    setDocuments(null);
    setDocError('');
    api(`/employees/${employee.id}/documents`)
      .then((res) => {
        if (active) {
          setDocuments(res.documents);
          setDocError('');
        }
      })
      .catch((err) => {
        if (active) {
          setDocuments([]);
          setDocError(err.message);
        }
      });
    return () => {
      active = false;
    };
    // N9: re-fetch when the forced-password-change gate clears, so the earlier 403 message is
    // not left behind; also refetch when the linked employee changes.
  }, [employee?.id, user.mustChangePassword]);

  useEffect(() => {
    if (!employee || user.mustChangePassword) return undefined;
    let active = true;
    // The panel is left out if this fails; the rest of the page still works.
    api(`/employees/${employee.id}`)
      .then((res) => active && setPayDetails(res.employee))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [employee?.id, user.mustChangePassword]);

  async function downloadDocument(doc) {
    setDownloadingId(doc.id);
    try {
      const { blob, filename } = await apiDownload(`/documents/${doc.id}/download`);
      saveBlob(blob, filename || doc.file_name || doc.title);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDownloadingId(null);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    setPwError('');
    if (passwords.next.length < 10) {
      setPwError('New password must be at least 10 characters.');
      return;
    }
    if (passwords.next !== passwords.confirm) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    setPwBusy(true);
    try {
      const updated = await api('/auth/change-password', {
        method: 'POST',
        body: { current_password: passwords.current, new_password: passwords.next }
      });
      // A password change invalidates every older session; keep this one going with the fresh token.
      if (updated?.token) setToken(updated.token);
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
      forgetPhotos();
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
      forgetPhotos();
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

      {user.employmentAccess === 'alumni' ? (
        <Alert tone="warning">
          <span>
            <strong>Your employment has ended.</strong> Portal access is limited to your payslips and formal documents
            {user.accessEndsAt ? ` until ${formatDate(user.accessEndsAt)}` : ' for one month after your exit'}.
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
                {employee && user.employmentAccess !== 'alumni' ? (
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
                  {user.isOwner ? <Badge tone="amber">Company owner</Badge> : null}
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
                <Field label="New password" htmlFor="pw-next" hint="At least 10 characters.">
                  <input
                    id="pw-next"
                    className="input"
                    type="password"
                    autoComplete="new-password"
                    minLength={10}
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

        {payDetails ? (
          <section className="panel col-12" aria-labelledby="pay-details-heading">
            <div className="panel-head">
              <h2 id="pay-details-heading">Bank and statutory numbers</h2>
            </div>
            <div className="panel-body">
              <PayDetails employee={payDetails} />
              <p className="field-hint">Your salary goes to this account. If anything is wrong, tell HR.</p>
            </div>
          </section>
        ) : null}

        <section className="panel col-12" aria-labelledby="documents-heading">
          <div className="panel-head">
            <h2 id="documents-heading">My documents</h2>
          </div>
          <div className="panel-body">
            {!employee ? (
              <p className="confirm-text">
                Documents shared with your employee record will appear here once HR links your account.
              </p>
            ) : documents === null ? (
              <p className="entity-meta">Loading documents…</p>
            ) : documents.length === 0 ? (
              <p className="confirm-text">
                {docError ||
                  'No documents have been shared with you yet. Contact HR if you need copies of formal documents such as experience or relieving letters.'}
              </p>
            ) : (
              <>
                {docError ? <Alert>{docError}</Alert> : null}
                <ul className="doc-list">
                  {documents.map((doc) => (
                    <li key={doc.id} className="doc-item">
                      <span className="doc-icon" aria-hidden="true">
                        <FileText size={16} />
                      </span>
                      <div className="doc-info">
                        <div className="doc-name">{doc.title}</div>
                        <div className="entity-meta">
                          {doc.category}
                          {doc.file_name ? ` · ${doc.file_name}` : ''} · Uploaded{' '}
                          {formatDate((doc.uploaded_at || doc.created_at || '').slice(0, 10))}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => downloadDocument(doc)}
                        disabled={downloadingId === doc.id}
                        title={`Download ${doc.title}`}
                        aria-label={`Download ${doc.title}`}
                      >
                        <Download size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
