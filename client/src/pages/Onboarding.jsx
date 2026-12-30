import { useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../toast.jsx';
import CardTable from '../components/CardTable.jsx';
import {
  Alert,
  Avatar,
  Badge,
  EmptyState,
  ErrorBlock,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  StatusBadge
} from '../ui.jsx';
import { formatDate, formatStamp } from '../format.js';

const TABS = ['All', 'In progress', 'Not started', 'Completed'];
const ASSIGNEE_TONES = { HR: 'violet', Finance: 'green', IT: 'neutral', Admin: 'amber', Manager: 'blue', Employee: 'blue' };

export default function Onboarding() {
  const [tab, setTab] = useState('All');
  const [items, setItems] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [openEmployeeId, setOpenEmployeeId] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api('/onboarding')
      .then((res) => {
        if (active) setItems(res.items);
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

  const counts = useMemo(() => {
    const result = { All: 0, 'In progress': 0, 'Not started': 0, Completed: 0 };
    for (const item of items || []) {
      result.All += 1;
      result[item.status] = (result[item.status] || 0) + 1;
    }
    return result;
  }, [items]);

  const visible = useMemo(() => {
    if (!items) return [];
    return tab === 'All' ? items : items.filter((item) => item.status === tab);
  }, [items, tab]);

  function refreshAfterModal() {
    setReloadKey((n) => n + 1);
  }

  return (
    <>
      <PageHeader
        title="Onboarding"
        subtitle="Track new joiners through documents, IT setup, induction and their first-week check-in."
      />

      <div className="tabs" role="tablist" aria-label="Filter onboarding by status">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={`tab${tab === item ? ' active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item}
            {items ? <span className="tab-count">{counts[item] || 0}</span> : null}
          </button>
        ))}
      </div>

      {error && !items ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : loading && !items ? (
        <LoadingBlock label="Loading onboarding checklists" />
      ) : visible.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<ClipboardList size={20} aria-hidden="true" />}
            title={tab === 'All' ? 'No onboarding records yet' : `No onboarding records in ${tab.toLowerCase()}`}
            text="An onboarding checklist is created automatically whenever a new employee is added or imported."
          />
        </div>
      ) : (
        <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
          <CardTable>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Joining date</th>
                <th>Progress</th>
                <th>Target date</th>
                <th>Status</th>
                <th className="actions-col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((item) => {
                const total = Number(item.total) || 0;
                const done = Number(item.done) || 0;
                const pct = total > 0 ? Math.round((done / total) * 100) : 0;
                return (
                  <tr key={item.id}>
                    <td>
                      <div className="entity">
                        <Avatar
                          first={item.first_name}
                          last={item.last_name}
                          deptCode={item.department_code}
                          photoOf={item.has_photo ? item.employee_id : null}
                        />
                        <div className="entity-text">
                          <span className="entity-name-plain">
                            {item.first_name} {item.last_name}
                          </span>
                          <span className="entity-meta">
                            {item.employee_code} · {item.designation} · {item.department_name || '—'}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="nowrap">{formatDate(item.joining_date)}</td>
                    <td>
                      <div className="progress-cell" title={`${done} of ${total} tasks complete`}>
                        <div className="progress-track">
                          <span
                            className={`progress-fill${pct === 100 ? ' complete' : ''}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="progress-count">
                          {done}/{total}
                        </span>
                      </div>
                    </td>
                    <td className="nowrap">{item.target_date ? formatDate(item.target_date) : '—'}</td>
                    <td>
                      <StatusBadge status={item.status} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setOpenEmployeeId(item.employee_id)}
                        >
                          Open checklist
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </CardTable>
        </div>
      )}

      {openEmployeeId ? (
        <OnboardingDetailModal
          employeeId={openEmployeeId}
          onClose={() => setOpenEmployeeId(null)}
          onChanged={refreshAfterModal}
        />
      ) : null}
    </>
  );
}

function OnboardingDetailModal({ employeeId, onClose, onChanged }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [busyTaskId, setBusyTaskId] = useState(null);
  const [busySave, setBusySave] = useState(false);
  const [metaError, setMetaError] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api(`/onboarding/${employeeId}`);
      setData(res);
      setTargetDate(res.onboarding.target_date || '');
      setNotes(res.onboarding.notes || '');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  async function toggleTask(task) {
    setBusyTaskId(task.id);
    try {
      const res = await api(`/onboarding/tasks/${task.id}`, {
        method: 'PATCH',
        body: { done: !task.done }
      });
      setData((prev) => ({
        ...prev,
        onboarding: { ...prev.onboarding, ...res.onboarding },
        tasks: prev.tasks.map((item) => (item.id === task.id ? res.task : item))
      }));
      if (!task.done && res.onboarding.status === 'Completed') {
        toast.success(`${data.onboarding.first_name} ${data.onboarding.last_name} completed onboarding.`);
      }
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyTaskId(null);
    }
  }

  async function saveMeta(event) {
    event.preventDefault();
    setBusySave(true);
    setMetaError('');
    try {
      const res = await api(`/onboarding/${employeeId}`, {
        method: 'PATCH',
        body: { target_date: targetDate || null, notes }
      });
      setData(res);
      setTargetDate(res.onboarding.target_date || '');
      setNotes(res.onboarding.notes || '');
      toast.success('Onboarding details updated.');
      onChanged();
    } catch (err) {
      setMetaError(err.message);
    } finally {
      setBusySave(false);
    }
  }

  const onboarding = data?.onboarding;
  const tasks = data?.tasks || [];
  const pct = onboarding && onboarding.total > 0 ? Math.round((onboarding.done / onboarding.total) * 100) : 0;

  return (
    <Modal
      open
      title={onboarding ? `Onboarding · ${onboarding.first_name} ${onboarding.last_name}` : 'Onboarding checklist'}
      onClose={onClose}
      size="lg"
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      }
    >
      {error ? <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} /> : null}
      {loading && !data ? <LoadingBlock label="Loading checklist" /> : null}

      {data && onboarding ? (
        <>
          <div className="review-person">
            <Avatar
              first={onboarding.first_name}
              last={onboarding.last_name}
              deptCode={onboarding.department_code}
              photoOf={onboarding.has_photo ? onboarding.employee_id : null}
              size="lg"
            />
            <div>
              <p className="profile-name">
                {onboarding.first_name} {onboarding.last_name}
              </p>
              <p className="list-item-meta">
                {onboarding.employee_code} · {onboarding.designation} · {onboarding.department_name || '—'} · Joined{' '}
                {formatDate(onboarding.joining_date)}
              </p>
            </div>
            <div style={{ marginLeft: 'auto' }}>
              <StatusBadge status={onboarding.status} />
            </div>
          </div>

          <div className="progress-cell progress-cell-wide">
            <div className="progress-track">
              <span
                className={`progress-fill${pct === 100 ? ' complete' : ''}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <span className="progress-count">
              {onboarding.done}/{onboarding.total} tasks
            </span>
          </div>

          {onboarding.completed_at ? (
            <p className="field-hint">Completed on {formatStamp(onboarding.completed_at)}.</p>
          ) : null}

          <ul className="onboarding-list">
            {tasks.map((task) => (
              <li key={task.id} className={`onboarding-task${task.done ? ' is-done' : ''}`}>
                <input
                  id={`onb-task-${task.id}`}
                  type="checkbox"
                  checked={Boolean(task.done)}
                  onChange={() => toggleTask(task)}
                  disabled={busyTaskId === task.id}
                  aria-label={`${task.title} — ${task.assignee}${task.due_date ? `, due ${formatDate(task.due_date)}` : ''}`}
                />
                <label htmlFor={`onb-task-${task.id}`} className="onboarding-task-main">
                  <span className="onboarding-task-title">{task.title}</span>
                  <span className="onboarding-task-meta">
                    <Badge tone={ASSIGNEE_TONES[task.assignee] || 'neutral'}>{task.assignee}</Badge>
                    {task.due_date ? <span>Due {formatDate(task.due_date)}</span> : null}
                    {task.done && task.done_at ? <span>Done {formatStamp(task.done_at)}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>

          <form className="modal-form onboarding-meta" onSubmit={saveMeta}>
            {metaError ? <Alert>{metaError}</Alert> : null}
            <div className="form-grid">
              <Field label="Target completion date" htmlFor="onb-target">
                <input
                  id="onb-target"
                  className="input"
                  type="date"
                  value={targetDate}
                  onChange={(event) => setTargetDate(event.target.value)}
                />
              </Field>
              <Field label="Notes" htmlFor="onb-notes">
                <input
                  id="onb-notes"
                  className="input"
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="e.g. Laptop delivery expected next week"
                  maxLength={500}
                />
              </Field>
            </div>
            <div className="form-actions form-actions-inline">
              <button type="submit" className="btn btn-secondary btn-sm" disabled={busySave}>
                {busySave ? 'Saving…' : 'Save onboarding details'}
              </button>
            </div>
          </form>
        </>
      ) : null}
    </Modal>
  );
}
