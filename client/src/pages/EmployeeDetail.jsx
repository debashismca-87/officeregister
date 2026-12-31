import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, Download, FileText, Pencil, Trash2, Upload } from 'lucide-react';
import { api, apiDownload, saveBlob } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import { forgetPhotos } from '../photos.js';
import CardTable from '../components/CardTable.jsx';
import {
  Alert,
  Avatar,
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBlock,
  Field,
  LoadingBlock,
  Modal,
  StatusBadge
} from '../ui.jsx';
import {
  currentMonth,
  formatCurrency,
  formatDate,
  formatDateRange,
  formatFileSize,
  formatMonth,
  roleLabel
} from '../format.js';
import LeaveBalances from '../components/LeaveBalances.jsx';
import PayDetails from '../components/PayDetails.jsx';
import LeaveAdjustModal from '../components/LeaveAdjustModal.jsx';

const DOC_CATEGORIES = [
  'Offer Letter',
  'Appointment Letter',
  'ID Proof',
  'Address Proof',
  'Educational Certificate',
  'Experience Letter',
  'Medical',
  'Other'
];
const MIME_BY_EXT = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  txt: 'text/plain',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
};

export default function EmployeeDetail() {
  const { id } = useParams();
  const { user, payRates } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [deletingDoc, setDeletingDoc] = useState(null);
  const [busyDoc, setBusyDoc] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [adjusting, setAdjusting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const month = currentMonth();
      const [empRes, summaryRes, leavesRes, balanceRes, docsRes] = await Promise.all([
        api(`/employees/${id}`),
        api(`/attendance/summary?month=${month}&employeeId=${id}`),
        api(`/leaves?employeeId=${id}`),
        api(`/leaves/balance?employeeId=${id}`),
        api(`/employees/${id}/documents`)
      ]);
      setData({
        employee: empRes.employee,
        login: empRes.login,
        onboarding: empRes.onboarding,
        month,
        summary: summaryRes.summary.find((row) => row.employee_id === Number(id)) || null,
        leaves: leavesRes.items.slice(0, 6),
        balances: balanceRes.balances,
        documents: docsRes.documents
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleDelete() {
    setBusy(true);
    try {
      await api(`/employees/${id}`, { method: 'DELETE' });
      toast.success('Employee deleted.');
      navigate('/employees');
    } finally {
      setBusy(false);
    }
  }

  async function handlePhotoFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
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
      const res = await api(`/employees/${id}/photo`, { method: 'PATCH', body: { photo: dataUrl } });
      setData((prev) => ({ ...prev, employee: { ...prev.employee, photo: res.photo } }));
      forgetPhotos();
      toast.success('Profile photo updated.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function removePhoto() {
    setPhotoBusy(true);
    try {
      await api(`/employees/${id}/photo`, { method: 'PATCH', body: { photo: null } });
      setData((prev) => ({ ...prev, employee: { ...prev.employee, photo: null } }));
      forgetPhotos();
      toast.success('Profile photo removed.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function downloadDocument(doc) {
    setDownloadingId(doc.id);
    try {
      const { blob, filename } = await apiDownload(`/documents/${doc.id}/download`);
      saveBlob(blob, filename || doc.file_name);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDownloadingId(null);
    }
  }

  async function confirmDeleteDoc() {
    if (!deletingDoc) return;
    setBusyDoc(true);
    try {
      await api(`/documents/${deletingDoc.id}`, { method: 'DELETE' });
      toast.success('Document deleted.');
      setData((prev) => ({
        ...prev,
        documents: prev.documents.filter((item) => item.id !== deletingDoc.id)
      }));
      setDeletingDoc(null);
    } finally {
      setBusyDoc(false);
    }
  }

  if (loading) {
    return (
      <>
        <Link to="/employees" className="back-link">
          <ChevronLeft size={16} aria-hidden="true" /> Employees
        </Link>
        <LoadingBlock label="Loading employee profile" />
      </>
    );
  }
  if (error) {
    return (
      <>
        <Link to="/employees" className="back-link">
          <ChevronLeft size={16} aria-hidden="true" /> Employees
        </Link>
        <ErrorBlock message={error} onRetry={load} />
      </>
    );
  }
  if (!data) return null;

  const { employee: emp, login, onboarding, summary, leaves, balances, documents, month } = data;
  const fullName = `${emp.first_name} ${emp.last_name}`;
  const attendanceCounts = [
    ['Present', summary?.present ?? 0],
    ['WFH', summary?.wfh ?? 0],
    ['Half Day', summary?.half_day ?? 0],
    ['Leave', summary?.leave ?? 0],
    ['Absent', summary?.absent ?? 0]
  ];
  const onboardingPct =
    onboarding && Number(onboarding.total) > 0
      ? Math.round((Number(onboarding.done) / Number(onboarding.total)) * 100)
      : 0;

  return (
    <>
      <Link to="/employees" className="back-link">
        <ChevronLeft size={16} aria-hidden="true" /> Employees
      </Link>

      <section className="panel profile-head">
        <div className="profile-photo-wrap">
          <Avatar first={emp.first_name} last={emp.last_name} deptCode={emp.department_code} photo={emp.photo} size="lg" />
          <div className="profile-photo-actions">
            <label className="btn btn-secondary btn-sm">
              <Upload size={13} aria-hidden="true" /> {photoBusy ? 'Saving…' : emp.photo ? 'Change' : 'Add photo'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handlePhotoFile}
                disabled={photoBusy}
                hidden
              />
            </label>
            {emp.photo ? (
              <button type="button" className="btn btn-ghost btn-sm btn-danger-text" onClick={removePhoto} disabled={photoBusy}>
                Remove
              </button>
            ) : null}
          </div>
        </div>
        <div className="profile-head-main">
          <h1>{fullName}</h1>
          <p className="page-sub">
            {emp.designation} · {emp.department_name || 'No department'}
          </p>
          <div className="profile-badges">
            <StatusBadge status={emp.status} />
            <Badge>{emp.employee_code}</Badge>
            {login ? (
              <Badge tone={login.active ? 'green' : 'neutral'}>
                {roleLabel(login.role)} portal access
              </Badge>
            ) : (
              <Badge>No portal login</Badge>
            )}
            {login?.must_change_password ? <Badge tone="amber">Temporary password</Badge> : null}
          </div>
        </div>
        <div className="profile-actions">
          <Link to={`/employees/${emp.id}/edit`} className="btn btn-secondary">
            <Pencil size={16} aria-hidden="true" /> Edit
          </Link>
          {user.role === 'admin' ? (
            <button type="button" className="btn btn-danger-outline" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={16} aria-hidden="true" /> Delete
            </button>
          ) : null}
        </div>
      </section>

      <div className="dash-grid profile-grid">
        <section className="panel col-7" aria-labelledby="contact-heading">
          <div className="panel-head">
            <h2 id="contact-heading">Personal & contact</h2>
          </div>
          <div className="panel-body">
            <dl className="dl">
              <div>
                <dt>Email</dt>
                <dd>{emp.email}</dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd>{emp.phone || '—'}</dd>
              </div>
              <div>
                <dt>Date of birth</dt>
                <dd>{formatDate(emp.dob)}</dd>
              </div>
              <div>
                <dt>Gender</dt>
                <dd>{emp.gender || 'Not specified'}</dd>
              </div>
              <div className="span-all">
                <dt>Address</dt>
                <dd>{emp.address || '—'}</dd>
              </div>
            </dl>
          </div>
        </section>

        <section className="panel col-5" aria-labelledby="employment-heading">
          <div className="panel-head">
            <h2 id="employment-heading">Employment</h2>
          </div>
          <div className="panel-body">
            <dl className="dl">
              <div>
                <dt>Department</dt>
                <dd>{emp.department_name || '—'}</dd>
              </div>
              <div>
                <dt>Designation</dt>
                <dd>{emp.designation}</dd>
              </div>
              <div>
                <dt>Joining date</dt>
                <dd>{formatDate(emp.joining_date)}</dd>
              </div>
              <div>
                <dt>Employment type</dt>
                <dd>{emp.employment_type}</dd>
              </div>
              <div>
                <dt>Reporting manager</dt>
                <dd>{emp.reporting_manager_name || '—'}</dd>
              </div>
              <div>
                <dt>Probation end</dt>
                <dd>{formatDate(emp.probation_end_date)}</dd>
              </div>
              <div>
                <dt>Confirmation date</dt>
                <dd>{formatDate(emp.confirmation_date)}</dd>
              </div>
              <div>
                <dt>Portal login</dt>
                <dd>
                  {login ? (
                    <span>
                      {login.email}{' '}
                      <Badge tone={login.active ? 'green' : 'neutral'}>{login.active ? 'Active' : 'Inactive'}</Badge>
                    </span>
                  ) : (
                    'Not created'
                  )}
                </dd>
              </div>
              {emp.status === 'Resigned' ? (
                <>
                  <div>
                    <dt>Exit date</dt>
                    <dd>{formatDate(emp.exit_date)}</dd>
                  </div>
                  <div>
                    <dt>Exit reason</dt>
                    <dd>{emp.exit_reason || '—'}</dd>
                  </div>
                </>
              ) : null}
            </dl>
          </div>
        </section>

        <section className="panel col-4" aria-labelledby="comp-heading">
          <div className="panel-head">
            <h2 id="comp-heading">Compensation</h2>
          </div>
          <div className="panel-body">
            <p className="comp-value">{formatCurrency(emp.monthly_salary)}</p>
            <p className="field-hint">Monthly basic salary.</p>
            <ul className="flag-list">
              <li>
                <Badge tone={emp.pf_enabled ? 'green' : 'neutral'}>PF {emp.pf_enabled ? 'enabled' : 'off'}</Badge>
              </li>
              {emp.pf_enabled ? (
                <li>
                  <Badge tone={emp.eps_enabled ? 'green' : 'neutral'}>Pension (EPS) {emp.eps_enabled ? 'member' : 'no'}</Badge>
                </li>
              ) : null}
              <li>
                <Badge tone={emp.esi_enabled ? 'green' : 'neutral'}>ESI {emp.esi_enabled ? 'enabled' : 'off'}</Badge>
              </li>
              <li>
                <Badge tone={emp.pt_enabled ? 'green' : 'neutral'}>Professional tax {emp.pt_enabled ? 'on' : 'off'}</Badge>
              </li>
            </ul>
            <p className="field-hint">
              Payroll generation applies HRA {payRates?.hra ?? 8}% and conveyance {payRates?.conveyance ?? 2}% plus these statutory defaults. See{' '}
              <Link to="/payroll" className="btn-link">
                payroll
              </Link>
              .
            </p>
          </div>
        </section>

        <section className="panel col-4" aria-labelledby="leave-balance-heading">
          <div className="panel-head">
            <h2 id="leave-balance-heading">Leave balance</h2>
            <span className="panel-caption">{month.slice(0, 4)}</span>
          </div>
          <div className="panel-body">
            <LeaveBalances balances={balances} />
          </div>
          <div className="panel-foot">
            <button type="button" className="btn-link" onClick={() => setAdjusting(true)}>
              Change balance
            </button>
          </div>
        </section>

        <section className="panel col-4" aria-labelledby="att-summary-heading">
          <div className="panel-head">
            <h2 id="att-summary-heading">Attendance</h2>
            <span className="panel-caption">{formatMonth(month)}</span>
          </div>
          <div className="panel-body">
            {!summary ? (
              <EmptyState
                title="No attendance marked"
                text="Attendance recorded for this employee this month will appear here."
              />
            ) : (
              <ul className="stat-list stat-list-vertical">
                {attendanceCounts.map(([label, count]) => (
                  <li key={label} className="stat-row">
                    <span className="stat-label">{label}</span>
                    <span className="stat-value-sm">{count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="panel-foot">
            <Link to="/attendance" className="btn-link">
              Open attendance register
            </Link>
          </div>
        </section>

        <section className="panel col-12" aria-labelledby="pay-details-heading">
          <div className="panel-head">
            <h2 id="pay-details-heading">Bank and statutory numbers</h2>
          </div>
          <div className="panel-body">
            <PayDetails employee={emp} />
          </div>
        </section>

        <section className="panel col-5" aria-labelledby="onboarding-summary-heading">
          <div className="panel-head">
            <h2 id="onboarding-summary-heading">Onboarding</h2>
            {onboarding ? <StatusBadge status={onboarding.status} /> : null}
          </div>
          <div className="panel-body">
            {onboarding ? (
              <>
                <div className="progress-cell progress-cell-wide">
                  <div className="progress-track">
                    <span
                      className={`progress-fill${onboardingPct === 100 ? ' complete' : ''}`}
                      style={{ width: `${onboardingPct}%` }}
                    />
                  </div>
                  <span className="progress-count">
                    {onboarding.done}/{onboarding.total} tasks
                  </span>
                </div>
                <p className="field-hint">
                  Target date: {onboarding.target_date ? formatDate(onboarding.target_date) : 'not set'}
                  {onboarding.completed_at ? ` · completed ${formatDate(String(onboarding.completed_at).slice(0, 10))}` : ''}
                </p>
              </>
            ) : (
              <p className="field-hint">No onboarding checklist exists for this employee yet.</p>
            )}
          </div>
          <div className="panel-foot">
            <Link to="/onboarding" className="btn-link">
              Open onboarding workspace
            </Link>
          </div>
        </section>

        <section className="panel col-7" aria-labelledby="documents-heading">
          <div className="panel-head">
            <h2 id="documents-heading">Documents</h2>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setUploadOpen(true)}>
              <Upload size={14} aria-hidden="true" /> Upload document
            </button>
          </div>
          <div className="panel-body">
            {documents.length === 0 ? (
              <EmptyState
                title="No documents stored"
                text="Upload offer letters, ID proofs and certificates so the employee file stays complete. Files up to 5 MB."
                action={
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setUploadOpen(true)}>
                    <Upload size={14} aria-hidden="true" /> Upload document
                  </button>
                }
              />
            ) : (
              <ul className="doc-list">
                {documents.map((doc) => (
                  <li key={doc.id} className="doc-item">
                    <span className="doc-icon" aria-hidden="true">
                      <FileText size={16} />
                    </span>
                    <div className="doc-main">
                      <span className="doc-title">{doc.title}</span>
                      <span className="doc-meta">
                        {doc.category} · {doc.file_name} · {formatFileSize(doc.size)} ·{' '}
                        {doc.uploaded_by_name || 'HR'} · {formatDate(String(doc.uploaded_at).slice(0, 10))}
                      </span>
                    </div>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => downloadDocument(doc)}
                        disabled={downloadingId === doc.id}
                        aria-label={`Download ${doc.title}`}
                        title="Download"
                      >
                        <Download size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-ghost-danger"
                        onClick={() => setDeletingDoc(doc)}
                        aria-label={`Delete ${doc.title}`}
                        title="Delete"
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="panel col-12" aria-labelledby="leave-history-heading">
          <div className="panel-head">
            <h2 id="leave-history-heading">Recent leave requests</h2>
            {leaves.length > 0 ? (
              <Link to="/leave" className="btn-link">
                Open all leave
              </Link>
            ) : null}
          </div>
          <div className="panel-body flush">
            {leaves.length === 0 ? (
              <EmptyState
                title="No leave requests yet"
                text="Leave requests submitted by this employee will appear here."
              />
            ) : (
              <div className="table-scroll">
                <CardTable>
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Dates</th>
                      <th className="num">Days</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Reviewed by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaves.map((leave) => (
                      <tr key={leave.id}>
                        <td>
                          {leave.leave_type}
                          {leave.half_day ? ' (half day)' : ''}
                        </td>
                        <td className="nowrap">{formatDateRange(leave.start_date, leave.end_date)}</td>
                        <td className="num">{leave.days}</td>
                        <td className="reason-cell" title={leave.reason}>
                          {leave.reason}
                        </td>
                        <td>
                          <StatusBadge status={leave.status} />
                        </td>
                        <td>
                          {leave.reviewed_by_name || '—'}
                          {leave.review_note ? (
                            <span className="entity-meta block">“{leave.review_note}”</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </CardTable>
              </div>
            )}
          </div>
        </section>
      </div>

      {uploadOpen ? (
        <DocumentUploadModal
          employeeId={id}
          onClose={() => setUploadOpen(false)}
          onUploaded={(document) => {
            setData((prev) => ({ ...prev, documents: [document, ...prev.documents] }));
            setUploadOpen(false);
            toast.success('Document uploaded.');
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        title="Delete employee"
        message={`Delete ${fullName} (${emp.employee_code})? Their attendance, leave requests, documents, onboarding checklist, draft payslips and portal login are removed permanently. Employees with processed or paid payslips, or payslips in a locked month, cannot be deleted — mark them as Resigned instead.`}
        confirmLabel="Delete employee"
        busy={busy}
        onConfirm={handleDelete}
        onClose={() => {
          if (!busy) setConfirmDelete(false);
        }}
      />

      <ConfirmDialog
        open={Boolean(deletingDoc)}
        title="Delete document"
        message={deletingDoc ? `Delete "${deletingDoc.title}"? This cannot be undone.` : ''}
        confirmLabel="Delete document"
        busy={busyDoc}
        onConfirm={confirmDeleteDoc}
        onClose={() => {
          if (!busyDoc) setDeletingDoc(null);
        }}
      />
      {adjusting ? (
        <LeaveAdjustModal employee={emp} onClose={() => setAdjusting(false)} onChanged={(next) => setData((prev) => ({ ...prev, balances: next }))} />
      ) : null}
    </>
  );
}

function DocumentUploadModal({ employeeId, onClose, onUploaded }) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Offer Letter');
  const [file, setFile] = useState(null);
  const [fileData, setFileData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onFileChange(event) {
    const picked = event.target.files?.[0];
    setError('');
    setFileData(null);
    setFile(null);
    if (!picked) return;

    const ext = picked.name.split('.').pop()?.toLowerCase() || '';
    const mime = MIME_BY_EXT[ext] || picked.type;
    if (!MIME_BY_EXT[ext]) {
      setError('Supported file types: PDF, PNG, JPG, WebP, DOC/DOCX, TXT and CSV.');
      return;
    }
    if (picked.size > 5 * 1024 * 1024) {
      setError('Documents must be 5 MB or smaller.');
      return;
    }

    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Could not read that file.'));
        reader.readAsDataURL(picked);
      });
      const base64 = String(dataUrl).split(',')[1];
      setFile({ name: picked.name, mime, size: picked.size });
      setFileData(base64);
    } catch (err) {
      setError(err.message);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!file || !fileData) {
      setError('Choose a file to upload.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api(`/employees/${employeeId}/documents`, {
        method: 'POST',
        body: {
          title: title.trim() || file.name,
          category,
          file_name: file.name,
          mime_type: file.mime,
          data: fileData
        }
      });
      onUploaded(res.document);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="Upload document"
      onClose={() => {
        if (!busy) onClose();
      }}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="document-upload-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Uploading…' : 'Upload document'}
          </button>
        </>
      }
    >
      <form id="document-upload-form" className="modal-form" onSubmit={submit}>
        {error ? <Alert>{error}</Alert> : null}
        <div className="form-grid">
          <Field label="Category" htmlFor="doc-category">
            <select
              id="doc-category"
              className="input"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {DOC_CATEGORIES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Title" htmlFor="doc-title" hint="Shown in the employee's document list.">
            <input
              id="doc-title"
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={150}
              placeholder="e.g. Signed offer letter"
            />
          </Field>
          <div className="span-2">
            <Field label="File" htmlFor="doc-file" hint="PDF, PNG, JPG, WebP, DOC/DOCX, TXT or CSV up to 5 MB.">
              <input
                id="doc-file"
                className="input input-file"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt,.csv"
                onChange={onFileChange}
                required
              />
            </Field>
          </div>
        </div>
        {file ? (
          <p className="field-hint">
            Selected: {file.name} ({formatFileSize(file.size)})
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
