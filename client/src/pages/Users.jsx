import { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import CardTable from '../components/CardTable.jsx';
import {
  Alert,
  Badge,
  EmptyState,
  ErrorBlock,
  Field,
  LoadingBlock,
  Modal,
  PageHeader
} from '../ui.jsx';
import { roleLabel } from '../format.js';
import { useEmailEnabled } from '../email.js';
import EmailPanel from '../components/EmailPanel.jsx';

export default function Users() {
  const { user: currentUser, refresh } = useAuth();
  const toast = useToast();

  const [users, setUsers] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState(null); // user object or null
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([api('/users'), api('/employees')])
      .then(([usersRes, empRes]) => {
        if (!active) return;
        setUsers(usersRes.users);
        setEmployees(empRes.items);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  function openCreate() {
    setEditing(null);
    setModalOpen(true);
  }

  function openEdit(user) {
    setEditing(user);
    setModalOpen(true);
  }

  return (
    <>
      <PageHeader
        title="Portal users"
        subtitle="Manage who can sign in to the employee portal and what role they hold."
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} aria-hidden="true" /> Add user
          </button>
        }
      />

      {error && !users ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : loading && !users ? (
        <LoadingBlock label="Loading portal users" />
      ) : !users || users.length === 0 ? (
        <div className="panel">
          <EmptyState
            title="No portal users yet"
            text="Create portal accounts so administrators and HR can sign in, or link an employee to a self-service login."
          />
        </div>
      ) : (
        <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
          <CardTable>
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                <th>Linked employee</th>
                <th>Status</th>
                <th className="actions-col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <span className="entity-name-plain">{user.name}</span>
                    {user.id === currentUser.id ? <span className="you-tag">you</span> : null}
                    <span className="entity-meta block">{user.email}</span>
                  </td>
                  <td>
                    <Badge tone={user.role === 'admin' ? 'violet' : user.role === 'hr' ? 'blue' : 'neutral'}>
                      {roleLabel(user.role)}
                    </Badge>
                    {user.is_owner ? <Badge tone="amber">Owner</Badge> : null}
                  </td>
                  <td>
                    {user.employee_id ? (
                      <span>
                        {user.first_name} {user.last_name}
                        <span className="entity-meta block">{user.employee_code}</span>
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>
                    <Badge tone={user.active ? 'green' : 'neutral'}>
                      {user.active ? 'Active' : 'Inactive'}
                    </Badge>
                    {user.active && user.must_change_password ? (
                      <Badge tone="amber">Temp password</Badge>
                    ) : null}
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => openEdit(user)}
                        aria-label={`Edit portal user ${user.name}`}
                        title="Edit"
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </CardTable>
        </div>
      )}

      {currentUser.isOwner ? <EmailPanel /> : null}

      {modalOpen ? (
        <UserFormModal
          key={editing ? `user-${editing.id}` : 'new-user'}
          user={editing}
          users={users || []}
          employees={employees}
          currentUserId={currentUser.id}
          currentUser={currentUser}
          onClose={() => setModalOpen(false)}
          onSaved={(message) => {
            setModalOpen(false);
            toast.success(message);
            setReloadKey((n) => n + 1);
            // Editing your own account can change your employee link, so reload the session.
            if (editing?.id === currentUser.id) refresh();
          }}
        />
      ) : null}
    </>
  );
}

function UserFormModal({ user, users, employees, currentUserId, currentUser, onClose, onSaved }) {
  const isEdit = Boolean(user);
  const emailEnabled = useEmailEnabled();
  const mustType = !isEdit && !emailEnabled;
  const isSelf = isEdit && user.id === currentUserId;
  // Q10: only another working owner can change their own sign-in, role and status.
  const isProtected = isEdit && Boolean(user.protected_owner);

  const [form, setForm] = useState({
    name: user?.name || '',
    email: user?.email || '',
    password: '',
    role: user?.role || 'employee',
    employee_id: user?.employee_id ? String(user.employee_id) : '',
    active: user ? Boolean(user.active) : true,
    is_owner: user ? Boolean(user.is_owner) : false
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const employeeOptions = useMemo(() => {
    const linkedIds = new Set(
      users
        .filter((item) => item.employee_id && (!user || item.id !== user.id))
        .map((item) => item.employee_id)
    );
    return employees.filter((emp) => !linkedIds.has(emp.id));
  }, [users, employees, user]);

  function update(field) {
    return (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = {
        name: form.name,
        email: form.email,
        role: form.role,
        employee_id: form.employee_id ? Number(form.employee_id) : null
      };
      if (currentUser.isOwner) {
        payload.is_owner = form.role === 'admin' ? form.is_owner : false;
      }
      if (form.password) payload.password = form.password;
      if (isEdit) payload.active = form.active;

      if (isEdit) {
        await api(`/users/${user.id}`, { method: 'PATCH', body: payload });
        onSaved('Portal user updated.');
      } else {
        const res = await api('/users', { method: 'POST', body: payload });
        onSaved(res.invited ? `Portal user created. An invitation is on its way to ${res.user.email}.` : 'Portal user created.');
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={isEdit ? `Edit portal user · ${user.name}` : 'Add portal user'}
      onClose={() => {
        if (!busy) onClose();
      }}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="user-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create user'}
          </button>
        </>
      }
    >
      <form id="user-form" className="modal-form" onSubmit={submit}>
        {error ? <Alert>{error}</Alert> : null}
        {isProtected ? (
          <Alert tone="info">
            Another company owner's email, password, role and status can only be changed by that owner.
          </Alert>
        ) : null}

        <div className="form-grid">
          <Field label="Name" htmlFor="user-name">
            <input
              id="user-name"
              className="input"
              value={form.name}
              onChange={update('name')}
              required
              autoFocus
            />
          </Field>
          <Field label="Email" htmlFor="user-email">
            <input
              id="user-email"
              className="input"
              type="email"
              value={form.email}
              onChange={update('email')}
              disabled={isProtected}
              required
            />
          </Field>
          <Field
            label={isEdit ? 'New password (optional)' : emailEnabled ? 'Password (optional)' : 'Password'}
            htmlFor="user-password"
            hint={
              isEdit
                ? 'Leave blank to keep the current password. A reset password must be changed at next sign-in.'
                : emailEnabled
                  ? 'Leave blank: the user gets an email with a link to choose their own password.'
                  : 'At least 10 characters. The user must choose a new password at first sign-in.'
            }
          >
            <input
              id="user-password"
              className="input"
              type="text"
              autoComplete="new-password"
              value={form.password}
              onChange={update('password')}
              disabled={isProtected}
              required={mustType}
              minLength={form.password || mustType ? 10 : undefined}
            />
          </Field>
          <Field label="Role" htmlFor="user-role">
            <select
              id="user-role"
              className="input"
              value={form.role}
              onChange={update('role')}
              disabled={isSelf || isProtected}
            >
              <option value="employee">Employee</option>
              <option value="hr">HR</option>
              <option value="admin">Admin</option>
            </select>
          </Field>
          <div className="span-2">
            <Field
              label="Linked employee (optional)"
              htmlFor="user-employee"
              hint="Linking an employee enables self-service attendance, leave and payslips."
            >
              <select
                id="user-employee"
                className="input"
                value={form.employee_id}
                onChange={update('employee_id')}
              >
                <option value="">Not linked to an employee</option>
                {employeeOptions.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.first_name} {emp.last_name} ({emp.employee_code})
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </div>

        {form.role === 'admin' && currentUser.isOwner ? (
          <label className="check-row" htmlFor="user-owner">
            <input
              id="user-owner"
              type="checkbox"
              checked={form.is_owner}
              disabled={isProtected || (isSelf && currentUser.soleOwner)}
              onChange={(event) => setForm((prev) => ({ ...prev, is_owner: event.target.checked }))}
            />
            <span>
              <strong>Company owner</strong>
              <span className="field-hint block">
                {isSelf
                  ? currentUser.soleOwner
                    ? 'You are the only active owner, so you cannot give up owner status.'
                    : 'Clear this to give up owner status. Only another owner can give it back.'
                  : 'Company owners approve leave and pay changes for HR and administrators and can manage other owners.'}
              </span>
            </span>
          </label>
        ) : null}

        {isEdit ? (
          <label className="check-row" htmlFor="user-active">
            <input
              id="user-active"
              type="checkbox"
              checked={form.active}
              disabled={isSelf || isProtected}
              onChange={(event) => setForm((prev) => ({ ...prev, active: event.target.checked }))}
            />
            <span>
              <strong>Account active</strong>
              <span className="field-hint block">
                {isSelf
                  ? 'You cannot deactivate your own account.'
                  : 'Inactive users cannot sign in, but their records are kept. Setting a new password signs the user out on their next request.'}
              </span>
            </span>
          </label>
        ) : null}
      </form>
    </Modal>
  );
}
