import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import LeaveBalances from '../components/LeaveBalances.jsx';
import ApplyLeaveModal from '../components/ApplyLeaveModal.jsx';
import LeaveCalendar from '../components/LeaveCalendar.jsx';
import CardTable from '../components/CardTable.jsx';
import {
  Alert,
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorBlock,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  SkeletonTable,
  StatusBadge
} from '../ui.jsx';
import { formatDate, formatDateRange, isEmployedOn, todayStr } from '../format.js';

const STATUS_TABS = ['All', 'Pending', 'Approved', 'Rejected', 'Cancelled'];

export default function Leave() {
  const { user } = useAuth();
  if (user.role === 'employee') return <MyLeave />;
  return <LeaveApprovals />;
}

function LeaveApprovals() {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = searchParams.get('status');
  const activeTab = STATUS_TABS.includes(statusParam) ? statusParam : 'All';
  const [view, setView] = useState('requests');

  const [items, setItems] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [holidays, setHolidays] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [review, setReview] = useState(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelWarning, setCancelWarning] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([api('/leaves'), api('/employees'), api('/holidays')])
      .then(([leavesRes, empRes, holRes]) => {
        if (!active) return;
        setItems(leavesRes.items);
        setEmployees(empRes.items.filter((emp) => isEmployedOn(emp)));
        setHolidays(new Set(holRes.holidays.map((h) => h.date)));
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
    const result = { All: 0, Pending: 0, Approved: 0, Rejected: 0, Cancelled: 0 };
    for (const item of items || []) {
      result.All += 1;
      result[item.status] = (result[item.status] || 0) + 1;
    }
    return result;
  }, [items]);

  const visible = useMemo(() => {
    if (!items) return [];
    return activeTab === 'All' ? items : items.filter((item) => item.status === activeTab);
  }, [items, activeTab]);

  function changeTab(tab) {
    setSearchParams(tab === 'All' ? {} : { status: tab }, { replace: true });
  }

  async function confirmCancel() {
    setCancelBusy(true);
    try {
      const res = await api(`/leaves/${cancelling.id}/cancel`, { method: 'PATCH' });
      setCancelWarning(res.warning || '');
      toast.success('Leave cancelled and the balance restored.');
      setCancelling(null);
      setReloadKey((n) => n + 1);
    } finally {
      setCancelBusy(false);
    }
  }

  // Owner decision Q1: nobody reviews their own leave; HR/admin leave needs a company owner.
  function isOwnLeave(leave) {
    return user.employeeId != null && leave.employee_id === user.employeeId;
  }
  function canReview(leave) {
    // Q9: a sole active company owner may approve their own leave; other owners wait for another.
    if (isOwnLeave(leave)) return Boolean(user.isOwner && user.soleOwner);
    const staffTarget = leave.employee_portal_role === 'admin' || leave.employee_portal_role === 'hr';
    if (staffTarget && !user.isOwner) return false;
    return true;
  }
  function reviewBlockedHint(leave) {
    if (isOwnLeave(leave)) return user.isOwner ? 'Awaiting another owner' : 'Awaiting owner approval';
    return 'Company owner approval required';
  }

  return (
    <>
      <PageHeader
        title="Leave"
        subtitle="Review requests, apply on behalf of employees and see the team leave calendar."
        actions={
          <>
            <div className="segmented" role="group" aria-label="Leave view">
              <button
                type="button"
                className={`segmented-btn${view === 'requests' ? ' active' : ''}`}
                aria-pressed={view === 'requests'}
                onClick={() => setView('requests')}
              >
                Requests
              </button>
              <button
                type="button"
                className={`segmented-btn${view === 'calendar' ? ' active' : ''}`}
                aria-pressed={view === 'calendar'}
                onClick={() => setView('calendar')}
              >
                Team calendar
              </button>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setApplyOpen(true)}
              disabled={!items}
            >
              <Plus size={16} aria-hidden="true" /> Apply for employee
            </button>
          </>
        }
      />

      {view === 'calendar' ? (
        <LeaveCalendar />
      ) : (
        <>
          <div className="tabs" role="tablist" aria-label="Filter leave requests by status">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                className={`tab${activeTab === tab ? ' active' : ''}`}
                onClick={() => changeTab(tab)}
              >
                {tab}
                {items ? <span className="tab-count">{counts[tab] || 0}</span> : null}
              </button>
            ))}
          </div>

          {cancelWarning ? <Alert tone="warning">{cancelWarning}</Alert> : null}

          {error && !items ? (
            <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
          ) : loading && !items ? (
            <SkeletonTable rows={6} cols={6} label="Loading leave requests" />
          ) : visible.length === 0 ? (
            <div className="panel">
              <EmptyState
                title={activeTab === 'Pending' ? 'No pending requests' : 'No leave requests in this view'}
                text={
                  activeTab === 'Pending'
                    ? 'New leave requests from employees will appear here for review.'
                    : 'Switch to another status tab to see more requests.'
                }
              />
            </div>
          ) : (
            <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
              <CardTable>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Type</th>
                    <th>Dates</th>
                    <th className="num">Days</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Reviewed by</th>
                    <th className="actions-col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((leave) => (
                    <tr key={leave.id}>
                      <td>
                        <div className="entity">
                          <Avatar
                            first={leave.first_name}
                            last={leave.last_name}
                            deptCode={leave.department_code}
                            photoOf={leave.has_photo ? leave.employee_id : null}
                          />
                          <div className="entity-text">
                            <span className="entity-name-plain">
                              {leave.first_name} {leave.last_name}
                            </span>
                            <span className="entity-meta">
                              {leave.employee_code} · {leave.department_name || '—'}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        {leave.leave_type}
                        {leave.half_day ? <span className="entity-meta block">Half day</span> : null}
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
                        {leave.reviewed_by_name ? (
                          <span>
                            {leave.reviewed_by_name}
                            <span className="entity-meta block">
                              {leave.review_note || formatDate(String(leave.reviewed_at || '').slice(0, 10))}
                            </span>
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        {leave.status === 'Pending' ? (
                          canReview(leave) ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setReview(leave)}
                            >
                              Review
                            </button>
                          ) : (
                            <span className="entity-meta">{reviewBlockedHint(leave)}</span>
                          )
                        ) : leave.status === 'Approved' && leave.start_date > todayStr() && canReview(leave) ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setCancelling(leave)}
                          >
                            Cancel leave
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </CardTable>
            </div>
          )}
        </>
      )}

      {review ? (
        <ReviewModal
          key={review.id}
          leave={review}
          onClose={() => setReview(null)}
          onReviewed={() => {
            setReview(null);
            setReloadKey((n) => n + 1);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(cancelling)}
        title="Cancel approved leave"
        message={
          cancelling
            ? `Cancel ${cancelling.first_name} ${cancelling.last_name}'s ${cancelling.leave_type.toLowerCase()} leave for ${formatDateRange(cancelling.start_date, cancelling.end_date)}? The days go back to their balance and they are notified.`
            : ''
        }
        confirmLabel="Cancel leave"
        cancelLabel="Keep leave"
        busy={cancelBusy}
        onConfirm={confirmCancel}
        onClose={() => {
          if (!cancelBusy) setCancelling(null);
        }}
      />

      {applyOpen && employees.length > 0 ? (
        <ApplyLeaveModal
          employees={employees}
          holidays={holidays}
          onClose={() => setApplyOpen(false)}
          onApplied={() => {
            setApplyOpen(false);
            setReloadKey((n) => n + 1);
          }}
        />
      ) : null}
    </>
  );
}

function ReviewModal({ leave, onClose, onReviewed }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  async function decide(status) {
    setBusy(status);
    setError('');
    try {
      await api(`/leaves/${leave.id}/review`, {
        method: 'PATCH',
        body: { status, review_note: note }
      });
      toast.success(status === 'Approved' ? 'Leave request approved.' : 'Leave request rejected.');
      onReviewed();
    } catch (err) {
      setError(err.message);
      setBusy(null);
    }
  }

  return (
    <Modal
      open
      title="Review leave request"
      onClose={() => {
        if (!busy) onClose();
      }}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={Boolean(busy)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger-outline"
            onClick={() => decide('Rejected')}
            disabled={Boolean(busy)}
          >
            {busy === 'Rejected' ? 'Rejecting…' : 'Reject'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => decide('Approved')}
            disabled={Boolean(busy)}
          >
            {busy === 'Approved' ? 'Approving…' : 'Approve'}
          </button>
        </>
      }
    >
      {error ? <Alert>{error}</Alert> : null}
      <div className="review-person">
        <Avatar
          first={leave.first_name}
          last={leave.last_name}
          deptCode={leave.department_code}
          photoOf={leave.has_photo ? leave.employee_id : null}
        />
        <div>
          <p className="list-item-title">
            {leave.first_name} {leave.last_name}
          </p>
          <p className="list-item-meta">
            {leave.designation} · {leave.department_name || '—'} · {leave.employee_code}
          </p>
        </div>
      </div>
      <dl className="dl">
        <div>
          <dt>Leave type</dt>
          <dd>
            {leave.leave_type}
            {leave.half_day ? ' (half day)' : ''}
          </dd>
        </div>
        <div>
          <dt>Dates</dt>
          <dd>{formatDateRange(leave.start_date, leave.end_date)}</dd>
        </div>
        <div>
          <dt>Working days</dt>
          <dd>{leave.days}</dd>
        </div>
        <div>
          <dt>Requested on</dt>
          <dd>{formatDate(String(leave.created_at).slice(0, 10))}</dd>
        </div>
        <div className="span-all">
          <dt>Reason</dt>
          <dd>{leave.reason}</dd>
        </div>
      </dl>
      <Field label="Review note (optional)" htmlFor="review-note" hint="Shared with the employee along with your decision.">
        <textarea
          id="review-note"
          className="input"
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={500}
        />
      </Field>
      <p className="field-hint">
        Approving marks the working days in this range on the attendance register ({leave.half_day ? 'Half Day' : 'Leave'}
        ); weekends and company holidays are skipped.
      </p>
    </Modal>
  );
}

function MyLeave() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState(null);
  const [balances, setBalances] = useState(null);
  const [holidays, setHolidays] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [applyOpen, setApplyOpen] = useState(false);
  const [cancellingId, setCancellingId] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([api('/leaves'), api('/leaves/balance'), api('/holidays')])
      .then(([leavesRes, balanceRes, holRes]) => {
        if (!active) return;
        setItems(leavesRes.items);
        setBalances(balanceRes.balances);
        setHolidays(new Set(holRes.holidays.map((h) => h.date)));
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

  useEffect(() => {
    if (searchParams.get('apply') === '1' && !loading && !error) setApplyOpen(true);
  }, [searchParams, loading, error]);

  function closeApply() {
    setApplyOpen(false);
    if (searchParams.has('apply')) setSearchParams({}, { replace: true });
  }

  async function cancelRequest(leave) {
    setCancellingId(leave.id);
    try {
      await api(`/leaves/${leave.id}/cancel`, { method: 'PATCH' });
      toast.success('Leave request cancelled.');
      setReloadKey((n) => n + 1);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCancellingId(null);
    }
  }

  const isFirstLoad = loading && (!items || !balances);

  return (
    <>
      <PageHeader
        title="Leave"
        subtitle="Apply for leave, track approvals and see your remaining balance."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setApplyOpen(true)}
            disabled={!balances}
          >
            <Plus size={16} aria-hidden="true" /> Apply for leave
          </button>
        }
      />

      {error && (!items || !balances) ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : isFirstLoad ? (
        <LoadingBlock label="Loading your leave" />
      ) : (
        <>
          <section className="panel" aria-labelledby="my-balance-heading" style={{ marginBottom: 16 }}>
            <div className="panel-head">
              <h2 id="my-balance-heading">Leave balance</h2>
              <span className="panel-caption">{new Date().getFullYear()}</span>
            </div>
            <div className="panel-body">
              <LeaveBalances balances={balances} />
            </div>
          </section>

          <section className="panel" aria-labelledby="my-leave-heading">
            <div className="panel-head">
              <h2 id="my-leave-heading">My leave requests</h2>
              <span className="panel-caption">
                {loading ? 'Updating…' : `${items?.length || 0} request${items?.length === 1 ? '' : 's'}`}
              </span>
            </div>
            <div className="panel-body flush">
              {!items || items.length === 0 ? (
                <EmptyState
                  title="No leave requests yet"
                  text="Use Apply for leave to submit your first request. Approved leave is marked on your attendance automatically."
                  action={
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setApplyOpen(true)}>
                      <Plus size={14} aria-hidden="true" /> Apply for leave
                    </button>
                  }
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
                        <th className="actions-col">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((leave) => (
                        <tr key={leave.id}>
                          <td>
                            {leave.leave_type}
                            {leave.half_day ? <span className="entity-meta block">Half day</span> : null}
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
                            {leave.reviewed_by_name || leave.review_note ? (
                              <span>
                                {leave.reviewed_by_name || '—'}
                                {leave.review_note ? (
                                  <span className="entity-meta block">“{leave.review_note}”</span>
                                ) : null}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>
                            {leave.status === 'Pending' ? (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm btn-danger-text"
                                onClick={() => cancelRequest(leave)}
                                disabled={cancellingId === leave.id}
                              >
                                {cancellingId === leave.id ? 'Cancelling…' : 'Cancel request'}
                              </button>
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
        </>
      )}

      {applyOpen && balances ? (
        <ApplyLeaveModal
          balances={balances}
          holidays={holidays}
          onClose={closeApply}
          onApplied={() => {
            closeApply();
            setReloadKey((n) => n + 1);
          }}
        />
      ) : null}
    </>
  );
}
