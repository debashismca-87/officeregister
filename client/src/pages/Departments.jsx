import { useCallback, useEffect, useState } from 'react';
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import {
  Alert,
  ConfirmDialog,
  EmptyState,
  ErrorBlock,
  Field,
  LoadingBlock,
  Modal,
  PageHeader
} from '../ui.jsx';

export default function Departments() {
  const { user } = useAuth();
  const toast = useToast();

  const [departments, setDepartments] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [editing, setEditing] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ name: '', code: '', description: '' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [deleting, setDeleting] = useState(null);
  const [busyDelete, setBusyDelete] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api('/departments')
      .then((res) => {
        if (active) setDepartments(res.departments);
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
    setForm({ name: '', code: '', description: '' });
    setFormError('');
    setModalOpen(true);
  }

  function openEdit(dept) {
    setEditing(dept);
    setForm({ name: dept.name, code: dept.code, description: dept.description || '' });
    setFormError('');
    setModalOpen(true);
  }

  function closeModal() {
    if (!saving) setModalOpen(false);
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      if (editing) {
        await api(`/departments/${editing.id}`, { method: 'PUT', body: form });
        toast.success('Department updated.');
      } else {
        await api('/departments', { method: 'POST', body: form });
        toast.success('Department added.');
      }
      setModalOpen(false);
      setReloadKey((n) => n + 1);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusyDelete(true);
    try {
      await api(`/departments/${deleting.id}`, { method: 'DELETE' });
      toast.success(`${deleting.name} was deleted.`);
      setDeleting(null);
      setReloadKey((n) => n + 1);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyDelete(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Departments"
        subtitle="Teams across Chakraborty Enterprise and their headcount."
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} aria-hidden="true" /> Add department
          </button>
        }
      />

      {error && !departments ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : loading && !departments ? (
        <LoadingBlock label="Loading departments" />
      ) : departments && departments.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<Building2 size={20} aria-hidden="true" />}
            title="No departments yet"
            text="Create departments so employees can be assigned to teams."
            action={
              <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                <Plus size={14} aria-hidden="true" /> Add department
              </button>
            }
          />
        </div>
      ) : departments ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Department</th>
                <th>Code</th>
                <th>Description</th>
                <th className="num">Employees</th>
                <th className="actions-col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {departments.map((dept) => (
                <tr key={dept.id}>
                  <td>
                    <div className="entity">
                      <span className={`dept-dot dept-${dept.code}`} aria-hidden="true" />
                      <span className="entity-name-plain">{dept.name}</span>
                    </div>
                  </td>
                  <td className="nowrap">{dept.code}</td>
                  <td className="desc-cell">{dept.description || '—'}</td>
                  <td className="num">{dept.employee_count}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => openEdit(dept)}
                        aria-label={`Edit ${dept.name}`}
                        title="Edit"
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                      {user.role === 'admin' ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-ghost-danger"
                          onClick={() => setDeleting(dept)}
                          disabled={dept.employee_count > 0}
                          aria-label={`Delete ${dept.name}`}
                          title={
                            dept.employee_count > 0
                              ? 'Reassign employees before deleting this department'
                              : 'Delete'
                          }
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <Modal
        open={modalOpen}
        title={editing ? 'Edit department' : 'Add department'}
        onClose={closeModal}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={saving}>
              Cancel
            </button>
            <button type="submit" form="department-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add department'}
            </button>
          </>
        }
      >
        <form id="department-form" className="modal-form" onSubmit={save}>
          {formError ? <Alert>{formError}</Alert> : null}
          <Field label="Department name" htmlFor="dept-name">
            <input
              id="dept-name"
              className="input"
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              required
              autoFocus
            />
          </Field>
          <Field label="Code" htmlFor="dept-code" hint="Short identifier used for department colors and reports, e.g. ENG.">
            <input
              id="dept-code"
              className="input"
              value={form.code}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, code: event.target.value.toUpperCase() }))
              }
              maxLength={8}
              required
            />
          </Field>
          <Field label="Description" htmlFor="dept-description">
            <textarea
              id="dept-description"
              className="input"
              rows={3}
              value={form.description}
              onChange={(event) => setForm((prev) => ({ ...prev, description: event.target.value }))}
            />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete department"
        message={
          deleting
            ? `Delete ${deleting.name}? This only works when the department has no employees assigned.`
            : ''
        }
        confirmLabel="Delete department"
        busy={busyDelete}
        onConfirm={confirmDelete}
        onClose={() => {
          if (!busyDelete) setDeleting(null);
        }}
      />
    </>
  );
}
