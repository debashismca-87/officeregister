import { useEffect, useState } from 'react';
import { CheckCheck, Download, FileText, Lock, LockOpen, Pencil, Plus, Printer, Trash2, Wallet } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import MonthPicker from '../components/MonthPicker.jsx';
import CardTable from '../components/CardTable.jsx';
import PayrollFilesModal from '../components/PayrollFilesModal.jsx';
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
  PageHeader,
  SkeletonTable,
  StatusBadge
} from '../ui.jsx';
import { currentMonth, downloadCsv, formatCurrency, formatDate, formatMonth } from '../format.js';

/** What the company pays on top of someone's net pay. */
const EMPLOYER_SHARES = [
  ['employer_eps', 'Pension (EPS)'],
  ['employer_epf', 'Provident fund (EPF)'],
  ['employer_edli', 'Insurance (EDLI)'],
  ['employer_admin', 'PF administration'],
  ['employer_esi', 'ESI']
];

export default function Payroll() {
  const { user } = useAuth();
  // N6: exited staff (any prior role, incl. former HR/admins) always see their own payslips.
  if (user.employmentAccess === 'alumni' || user.role === 'employee') return <MyPayslips />;
  return <PayrollRegister />;
}

function PayrollRegister() {
  const { user, payRates } = useAuth();
  const toast = useToast();
  const [month, setMonth] = useState(currentMonth());
  const [loaded, setLoaded] = useState(null);
  // Only ever show figures for the selected month; another month's data is treated as not loaded.
  const data = loaded?.month === month ? loaded : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [filesOpen, setFilesOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [preview, setPreview] = useState(null);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api(`/payroll?month=${month}`)
      .then((res) => {
        if (active) setLoaded(res);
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
  }, [month, reloadKey]);

  useEffect(() => {
    if (!generateOpen) return undefined;
    let active = true;
    setPreview(null);
    api(`/payroll/preview?month=${month}`)
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch((err) => {
        if (active) setPreview({ error: err.message });
      });
    return () => {
      active = false;
    };
  }, [generateOpen, month]);

  async function generate() {
    setGenerating(true);
    try {
      const res = await api('/payroll/generate', { method: 'POST', body: { month } });
      toast.success(res.message);
      setGenerateOpen(false);
      setReloadKey((n) => n + 1);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGenerating(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusyDelete(true);
    try {
      await api(`/payroll/${deleting.id}`, { method: 'DELETE' });
      toast.success('Draft payslip deleted.');
      setDeleting(null);
      setReloadKey((n) => n + 1);
    } finally {
      setBusyDelete(false);
    }
  }

  async function runConfirmAction() {
    if (!confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction === 'lock') {
        await api('/payroll/lock', { method: 'POST', body: { month } });
        toast.success(`Payroll for ${formatMonth(month)} is now locked.`);
      } else if (confirmAction === 'unlock') {
        await api('/payroll/unlock', { method: 'POST', body: { month } });
        toast.success(`Payroll for ${formatMonth(month)} is unlocked.`);
      } else if (confirmAction === 'mark-paid') {
        const res = await api('/payroll/mark-paid', { method: 'POST', body: { month } });
        toast.success(res.message);
      }
      setConfirmAction(null);
      setReloadKey((n) => n + 1);
    } finally {
      setActionBusy(false);
    }
  }

  function exportCsv() {
    if (!data || data.rows.length === 0) return;
    downloadCsv(
      `payroll-${month}.csv`,
      [
        'Employee',
        'Employee code',
        'Department',
        'Monthly salary',
        'Days in month',
        'Days employed',
        'Unpaid days',
        'Basic salary',
        'HRA',
        'Conveyance',
        'Total allowances',
        'Bonus',
        'Arrears',
        'PF',
        'ESI',
        'Professional tax',
        'TDS',
        'Other deductions',
        'Total deductions',
        'Net pay',
        ...EMPLOYER_SHARES.map(([, label]) => `Company: ${label}`),
        'Status',
        'Payment date'
      ],
      data.rows.map((row) => [
        `${row.first_name} ${row.last_name}`,
        row.employee_code,
        row.department_name || '',
        row.monthly_salary ?? '',
        row.month_days ?? '',
        row.employed_days ?? '',
        row.unpaid_days ?? '',
        row.basic_salary,
        row.hra ?? '',
        row.conveyance ?? '',
        row.allowances,
        row.bonus,
        row.arrears,
        row.pf,
        row.esi,
        row.professional_tax,
        row.tds,
        row.other_deductions,
        row.deductions,
        row.net_pay,
        ...EMPLOYER_SHARES.map(([field]) => row[field] ?? ''),
        row.status,
        row.payment_date || ''
      ])
    );
    toast.success('Payroll register exported.');
  }

  const isFirstLoad = !data && !error;
  const hasRows = Boolean(data && data.rows.length > 0);
  const locked = Boolean(data?.locked);
  const missing = data ? data.missing : 0;
  const staleCount = data ? data.rows.filter((row) => row.stale).length : 0;

  // Owner decision Q1: no self-approval; HR/administrator payslips need a company owner.
  const canManageRow = (row) => {
    const ownRow = user.employeeId != null && row.employee_id === user.employeeId;
    // Q9: a sole active company owner may edit/process their own payslip.
    if (ownRow && !(user.isOwner && user.soleOwner)) return false;
    if ((row.portal_role === 'admin' || row.portal_role === 'hr') && !user.isOwner) return false;
    return true;
  };
  const rowManageHint = (row) =>
    user.employeeId != null && row.employee_id === user.employeeId
      ? user.isOwner
        ? 'Another company owner must change your payslip'
        : 'You cannot change your own payslip'
      : 'Company owner approval required for HR/administrator payslips';
  const processedRows = data ? data.rows.filter((row) => row.status === 'Processed') : [];
  // N8: Mark paid processes the permitted payslips and skips protected ones (own payslip, or
  // HR/administrator payslips unless a company owner); a sole owner may pay their own (Q9).
  const protectedProcessed = processedRows.filter(
    (row) =>
      (user.employeeId != null &&
        row.employee_id === user.employeeId &&
        !(user.isOwner && user.soleOwner)) ||
      (!user.isOwner && (row.portal_role === 'admin' || row.portal_role === 'hr'))
  );
  const markPaidWillSkip = protectedProcessed.length > 0;
  const markPaidSkipHint = `Mark permitted processed payslips paid; ${protectedProcessed.length} payslip${protectedProcessed.length === 1 ? '' : 's'} you are not allowed to pay will be skipped`;

  let metrics = [];
  if (data) {
    const gross =
      (data.totals.basic || 0) + (data.totals.allowances || 0) + (data.totals.bonus || 0) + (data.totals.arrears || 0);
    metrics = [
      {
        label: `Payslips · ${formatMonth(month)}`,
        value: hasRows ? data.rows.length : 'Not generated',
        small: hasRows,
        sub: hasRows
          ? `${data.totals.draft} draft · ${data.totals.processed} processed · ${data.totals.paid} paid${
              locked ? ' · locked' : ''
            }`
          : `${data.activeEmployees} employed this month`
      },
      {
        label: 'Gross earnings',
        value: hasRows ? formatCurrency(gross) : '—',
        small: false,
        sub: hasRows
          ? `Basic ${formatCurrency(data.totals.basic)} · allowances ${formatCurrency(data.totals.allowances)} · bonus ${formatCurrency(data.totals.bonus)}`
          : 'Generate payroll to see totals'
      },
      {
        label: 'Deductions',
        value: hasRows ? formatCurrency(data.totals.deductions) : '—',
        small: false,
        sub: hasRows
          ? `PF ${formatCurrency(data.totals.pf)} · PT ${formatCurrency(data.totals.professional_tax)} · TDS ${formatCurrency(data.totals.tds)}`
          : 'Generate payroll to see totals'
      },
      {
        label: 'Net payable',
        value: hasRows ? formatCurrency(data.totals.net) : '—',
        small: false,
        sub: hasRows
          ? `${data.totals.paid} of ${data.rows.length} payslips marked paid`
          : 'Generate payroll to see totals'
      }
    ];
  }

  const confirmConfig = {
    lock: {
      title: `Lock payroll · ${formatMonth(month)}`,
      message: `Locking prevents new payslips, amount edits, status changes and deletions for ${formatMonth(month)}. Only an administrator can unlock it later.`,
      confirmLabel: 'Lock payroll',
      tone: 'primary'
    },
    unlock: {
      title: `Unlock payroll · ${formatMonth(month)}`,
      message: `Unlock ${formatMonth(month)} so payslips can be edited, generated or deleted again. The change is recorded in the audit log.`,
      confirmLabel: 'Unlock payroll',
      tone: 'primary'
    },
    'mark-paid': {
      title: `Mark payslips paid · ${formatMonth(month)}`,
      message: data
        ? `Mark the permitted processed payslip${data.totals.processed === 1 ? '' : 's'} for ${formatMonth(month)} as Paid with today's payment date? ${markPaidWillSkip ? `${protectedProcessed.length} payslip${protectedProcessed.length === 1 ? '' : 's'} you are not allowed to pay (your own payslip, or HR/administrator payslips without a company owner) will be skipped. ` : ''}${
            staleCount > 0 ? `${staleCount} payslip${staleCount === 1 ? ' is' : 's are'} out of date; recalculate first, because paid payslips cannot be changed. ` : ''
          }Draft payslips are left unchanged.`
        : '',
      confirmLabel: 'Mark paid',
      tone: 'primary'
    }
  };

  return (
    <>
      <PageHeader
        title="Payroll"
        subtitle="Generate monthly payslips with statutory deductions, lock the month, and mark payments."
        actions={
          <>
            <MonthPicker month={month} onChange={setMonth} label="Payroll month" />
            <button type="button" className="btn btn-secondary" onClick={exportCsv} disabled={!hasRows}>
              <Download size={16} aria-hidden="true" /> Export CSV
            </button>
            {hasRows ? (
              <button type="button" className="btn btn-secondary" onClick={() => setFilesOpen(true)}>
                <FileText size={16} aria-hidden="true" /> Bank and return files
              </button>
            ) : null}
            {data && hasRows && !locked ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmAction('lock')}
                title="Freeze this month's payroll"
              >
                <Lock size={16} aria-hidden="true" /> Lock payroll
              </button>
            ) : null}
            {data && hasRows && locked && user.role === 'admin' ? (
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmAction('unlock')}>
                <LockOpen size={16} aria-hidden="true" /> Unlock payroll
              </button>
            ) : null}
            {data && data.totals.processed > 0 && !locked ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmAction('mark-paid')}
                title={markPaidWillSkip ? markPaidSkipHint : 'Mark processed payslips paid'}
              >
                <CheckCheck size={16} aria-hidden="true" /> Mark paid ({data.totals.processed})
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setGenerateOpen(true)}
              disabled={!data || locked}
              title={locked ? 'Unlock the month before generating payslips' : undefined}
            >
              <Plus size={16} aria-hidden="true" /> Generate payroll
            </button>
          </>
        }
      />

      {error && !data ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : isFirstLoad ? (
        <SkeletonTable rows={7} cols={7} label="Loading payroll" />
      ) : data ? (
        <>
          {error ? <Alert>{error}</Alert> : null}
          <section className="overview-strip" aria-label="Payroll totals">
            {metrics.map((metric) => (
              <div key={metric.label} className="metric">
                <div className="metric-label">{metric.label}</div>
                <div className={`metric-value${metric.small ? ' small' : ''}`}>{metric.value}</div>
                <div className="metric-sub">{metric.sub}</div>
              </div>
            ))}
          </section>

          {locked ? (
            <Alert tone="info">
              <span>
                <strong>Payroll locked.</strong> {formatMonth(month)} is locked
                {data.lock?.by ? ` by ${data.lock.by}` : ''}. Edits, new payslips and deletions are blocked until an
                administrator unlocks it.
              </span>
            </Alert>
          ) : null}

          {staleCount > 0 ? (
            <Alert tone="warning">
              <span>
                <strong>
                  {staleCount} payslip{staleCount === 1 ? ' is' : 's are'} out of date.
                </strong>{' '}
                Salary, dates, leave or attendance changed after generation. Open each one and recalculate it.
              </span>
            </Alert>
          ) : null}

          {!hasRows ? (
            <div className="panel" style={{ marginTop: locked ? 12 : 0 }}>
              <EmptyState
                icon={<Wallet size={20} aria-hidden="true" />}
                title={`Payroll for ${formatMonth(month)} has not been generated`}
                text="Generate draft payslips for active employees with PF, ESI and professional tax defaults, then adjust amounts and mark them processed and paid."
                action={
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setGenerateOpen(true)}
                    disabled={locked}
                  >
                    <Plus size={14} aria-hidden="true" /> Generate payroll
                  </button>
                }
              />
            </div>
          ) : (
            <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
              <CardTable>
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th className="num">Basic</th>
                    <th className="num">Allowances</th>
                    <th className="num">Bonus</th>
                    <th className="num">Deductions</th>
                    <th className="num">Net pay</th>
                    <th>Status</th>
                    <th className="actions-col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <div className="entity">
                          <Avatar
                            first={row.first_name}
                            last={row.last_name}
                            deptCode={row.department_code}
                            photoOf={row.has_photo ? row.employee_id : null}
                          />
                          <div className="entity-text">
                            <span className="entity-name-plain">
                              {row.first_name} {row.last_name}
                            </span>
                            <span className="entity-meta">{row.employee_code}</span>
                          </div>
                        </div>
                      </td>
                      <td>{row.department_name || '—'}</td>
                      <td className="num">
                        {formatCurrency(row.basic_salary)}
                        {isReducedPay(row) ? (
                          <span className="entity-meta block">
                            {row.employed_days - row.unpaid_days} of {row.month_days} days
                          </span>
                        ) : null}
                      </td>
                      <td className="num">{formatCurrency(row.allowances)}</td>
                      <td className="num">{formatCurrency(row.bonus)}</td>
                      <td className="num">{formatCurrency(row.deductions)}</td>
                      <td className="num">
                        <strong>{formatCurrency(row.net_pay)}</strong>
                      </td>
                      <td>
                        <StatusBadge status={row.status} />
                        {row.stale ? <Badge tone="amber">Out of date</Badge> : null}
                      </td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            onClick={() => {
                              if (row.status === 'Paid' || canManageRow(row)) setEditing(row);
                            }}
                            disabled={row.status !== 'Paid' && !canManageRow(row)}
                            aria-label={`Open payslip for ${row.first_name} ${row.last_name}`}
                            title={
                              row.status === 'Paid'
                                ? 'View payslip'
                                : canManageRow(row)
                                  ? 'Edit payslip'
                                  : rowManageHint(row)
                            }
                          >
                            <Pencil size={16} aria-hidden="true" />
                          </button>
                          {row.status === 'Draft' && !locked && canManageRow(row) ? (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon btn-ghost-danger"
                              onClick={() => setDeleting(row)}
                              aria-label={`Delete draft payslip for ${row.first_name} ${row.last_name}`}
                              title="Delete draft"
                            >
                              <Trash2 size={16} aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </CardTable>
            </div>
          )}
          {hasRows ? <Deposits month={month} deposits={data.deposits} /> : null}
        </>
      ) : null}

      {filesOpen ? <PayrollFilesModal month={month} onClose={() => setFilesOpen(false)} /> : null}

      <Modal
        open={generateOpen}
        title={`Generate payroll · ${formatMonth(month)}`}
        onClose={() => {
          if (!generating) setGenerateOpen(false);
        }}
        size="md"
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setGenerateOpen(false)}
              disabled={generating}
            >
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={generate} disabled={generating}>
              {generating ? 'Generating…' : 'Generate payslips'}
            </button>
          </>
        }
      >
        <p className="confirm-text">
          Draft payslips are created for everyone employed in {formatMonth(month)} who does not already have one. Existing payslips are left untouched.
        </p>
        <ul className="modal-list">
          <li>Basic salary is the monthly salary, by calendar days for anyone who joins or leaves during the month.</li>
          <li>Approved unpaid leave and days marked Absent are deducted. Unmarked days are not.</li>
          <li>Allowances default to HRA {payRates?.hra ?? 8}% and conveyance {payRates?.conveyance ?? 2}% of basic salary, unless Settings has another rate for this month; bonus and arrears start at zero.</li>
          <li>PF defaults to 12% of basic, up to ₹25,000 (₹15,000 before October 2026). ESI is 0.75% of basic, rounded up, when enabled and the full monthly basic is up to ₹21,000; after a raise it continues until the contribution period ends. Allowances are HRA or conveyance, so PF and ESI leave them out. Professional tax counts them and follows the West Bengal slab.</li>
          <li>The company's own PF and ESI shares are worked out too. They are not taken from anyone's pay.</li>
          <li>Everything can be adjusted per payslip before marking it processed or paid.</li>
        </ul>
        {data ? (
          <p className="field-hint">
            {missing > 0
              ? `${missing} employee${missing === 1 ? '' : 's'} currently without a payslip for this month.`
              : 'Everyone employed this month already has a payslip.'}
          </p>
        ) : null}
        {preview?.error ? <Alert>Attendance could not be checked: {preview.error}</Alert> : null}
        {preview?.toGenerate > 0 && !preview.monthComplete ? (
          <Alert tone="info">
            This month is not over. Payslips are flagged as out of date if leave or attendance changes later.
          </Alert>
        ) : null}
        {preview?.unmarked?.length > 0 ? (
          <Alert tone="warning">
            <div>
              <strong>Check attendance first.</strong> These working days have no attendance or leave and will be paid
              in full:
              <ul className="modal-list">
                {preview.unmarked.slice(0, 8).map((item) => (
                  <li key={item.employee_id}>
                    {item.name} ({item.employee_code}): {item.days} day{item.days === 1 ? '' : 's'}
                  </li>
                ))}
                {preview.unmarked.length > 8 ? <li>and {preview.unmarked.length - 8} more</li> : null}
              </ul>
            </div>
          </Alert>
        ) : null}
      </Modal>

      {editing ? (
        <PayrollEditModal
          key={editing.id}
          row={editing}
          company={data?.company}
          monthLocked={locked}
          canManage={canManageRow(editing)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setReloadKey((n) => n + 1);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmConfig[confirmAction]?.title || ''}
        message={confirmConfig[confirmAction]?.message || ''}
        confirmLabel={confirmConfig[confirmAction]?.confirmLabel || 'Confirm'}
        tone={confirmConfig[confirmAction]?.tone || 'primary'}
        busy={actionBusy}
        onConfirm={runConfirmAction}
        onClose={() => {
          if (!actionBusy) setConfirmAction(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete draft payslip"
        message={
          deleting
            ? `Delete the draft payslip for ${deleting.first_name} ${deleting.last_name} for ${formatMonth(month)}? It can be generated again later.`
            : ''
        }
        confirmLabel="Delete payslip"
        busy={busyDelete}
        onConfirm={confirmDelete}
        onClose={() => {
          if (!busyDelete) setDeleting(null);
        }}
      />
    </>
  );
}

/** The month's totals to deposit: staff deductions and the company's own shares. */
function Deposits({ month, deposits }) {
  const { pf, esi } = deposits;
  const [year, number] = month.split('-').map(Number);
  const due = number === 12 ? `${year + 1}-01-15` : `${year}-${String(number + 1).padStart(2, '0')}-15`;
  const rows = [
    {
      name: 'Provident fund',
      staff: pf.employee,
      company: pf.total - pf.employee,
      total: pf.total,
      note: `Company: pension ${formatCurrency(pf.eps)}, EPF ${formatCurrency(pf.epf)}, insurance ${formatCurrency(pf.edli)}, administration ${formatCurrency(pf.admin)}`
    },
    { name: 'ESI', staff: esi.employee, company: esi.employer, total: esi.total },
    { name: 'Professional tax', staff: deposits.professional_tax, company: 0, total: deposits.professional_tax }
  ];
  return (
    <section className="panel deposits" aria-labelledby="deposits-heading">
      <div className="panel-head">
        <h2 id="deposits-heading">To deposit for {formatMonth(month)}</h2>
        <span className="panel-caption">PF and ESI are due by {formatDate(due)}</span>
      </div>
      <div className="panel-body flush">
        <CardTable dense>
          <thead>
            <tr>
              <th>Account</th>
              <th className="num">From staff pay</th>
              <th className="num">Company pays</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name}>
                <td>
                  {row.name}
                  {row.note ? <span className="entity-meta block">{row.note}</span> : null}
                </td>
                <td className="num">{formatCurrency(row.staff)}</td>
                <td className="num">{formatCurrency(row.company)}</td>
                <td className="num">
                  <strong>{formatCurrency(row.total)}</strong>
                </td>
              </tr>
            ))}
          </tbody>
        </CardTable>
      </div>
      <div className="panel-foot">
        <p className="field-hint">
          {deposits.incomplete > 0
            ? `${deposits.incomplete} older payslip${deposits.incomplete === 1 ? ' has' : 's have'} no company share recorded, so the company amounts are too low. `
            : ''}
          All payslips are counted, drafts included. Check the amounts with your accountant before filing.
        </p>
      </div>
    </section>
  );
}

/** Whether part of the month is unpaid. Older payslips have no day counts. */
function isReducedPay(slip) {
  return slip.monthly_salary != null && slip.employed_days - slip.unpaid_days < slip.month_days;
}

/** Explains how basic pay was worked out when it is less than the full monthly salary. */
function PayBasis({ slip }) {
  if (!isReducedPay(slip)) return null;
  return (
    <p className="field-hint">
      Monthly salary {formatCurrency(slip.monthly_salary)}. Employed {slip.employed_days} of {slip.month_days} days
      {slip.unpaid_days > 0
        ? `, less ${slip.unpaid_days} unpaid day${slip.unpaid_days === 1 ? '' : 's'} (${formatCurrency(slip.unpaid_amount)})`
        : ''}
      .
    </p>
  );
}

function PayrollEditModal({ row, company, monthLocked, canManage, onClose, onSaved }) {
  const toast = useToast();
  const lockedRow = row.status === 'Paid';
  const readOnly = lockedRow || monthLocked;
  const [values, setValues] = useState({
    hra: String(row.hra ?? ''),
    conveyance: String(row.conveyance ?? ''),
    bonus: String(row.bonus),
    arrears: String(row.arrears),
    pf: String(row.pf),
    esi: String(row.esi),
    professional_tax: String(row.professional_tax),
    tds: String(row.tds),
    other_deductions: String(row.other_deductions),
    ...Object.fromEntries(EMPLOYER_SHARES.map(([field]) => [field, String(row[field] ?? '')]))
  });
  const [status, setStatus] = useState(row.status);
  const [notes, setNotes] = useState(row.notes || '');
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const statusOptions = lockedRow
    ? [row.status]
    : row.status === 'Processed'
      ? ['Processed', 'Paid']
      : ['Draft', 'Processed', 'Paid'];

  const num = (key) => Number(values[key] || 0) || 0;
  const totalDeductions = num('pf') + num('esi') + num('professional_tax') + num('tds') + num('other_deductions');
  // Payslips paid before HRA and conveyance were recorded have only the total, and are read-only.
  const hasParts = row.hra !== null;
  const allowances = hasParts ? num('hra') + num('conveyance') : Number(row.allowances);
  const net = Math.round((Number(row.basic_salary) + allowances + num('bonus') + num('arrears') - totalDeductions) * 100) / 100;

  function update(field) {
    return (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  }

  async function recalculate() {
    setBusy(true);
    setError('');
    try {
      await api(`/payroll/${row.id}/recalculate`, { method: 'POST' });
      toast.success('Payslip recalculated.');
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/payroll/${row.id}`, {
        method: 'PATCH',
        body: {
          hra: num('hra'),
          conveyance: num('conveyance'),
          bonus: num('bonus'),
          arrears: num('arrears'),
          pf: num('pf'),
          esi: num('esi'),
          professional_tax: num('professional_tax'),
          tds: num('tds'),
          other_deductions: num('other_deductions'),
          // Left blank on older payslips that have no company share recorded.
          ...Object.fromEntries(
            EMPLOYER_SHARES.filter(([field]) => values[field] !== '').map(([field]) => [field, num(field)])
          ),
          status,
          notes
        }
      });
      toast.success('Payslip updated.');
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  // The same payslip the employee sees, not the editing form.
  if (printing) return <PayslipModal slip={row} employee={row} company={company} onClose={() => setPrinting(false)} />;

  return (
    <Modal
      open
      title={`${lockedRow ? 'Payslip' : 'Edit payslip'} · ${row.first_name} ${row.last_name}`}
      onClose={() => {
        if (!busy) onClose();
      }}
      size="lg"
      footer={
        <>
          {lockedRow ? (
            <button type="button" className="btn btn-secondary" onClick={() => setPrinting(true)}>
              <Printer size={16} aria-hidden="true" /> Print payslip
            </button>
          ) : null}
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
          {!readOnly ? (
            <button type="submit" form="payroll-edit-form" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save payslip'}
            </button>
          ) : null}
        </>
      }
    >
      <form id="payroll-edit-form" className="modal-form payslip-print" onSubmit={save}>
        {error ? <Alert>{error}</Alert> : null}
        <div className="review-person">
          <Avatar first={row.first_name} last={row.last_name} deptCode={row.department_code} photoOf={row.has_photo ? row.employee_id : null} />
          <div>
            <p className="list-item-title">
              {row.first_name} {row.last_name}
            </p>
            <p className="list-item-meta">
              {row.employee_code} · {row.department_name || '—'} · {formatMonth(row.month)}
            </p>
          </div>
        </div>

        {readOnly ? (
          <Alert tone="info">
            {lockedRow
              ? 'Paid payslips are locked and cannot be edited.'
              : `Payroll for ${formatMonth(row.month)} is locked. Unlock the month to change this payslip.`}
          </Alert>
        ) : null}

        {row.stale && !readOnly && canManage ? (
          <Alert tone="warning">
            <div>
              <p>
                Salary, dates, leave or attendance changed after this payslip was generated. Recalculating resets
                HRA, conveyance, PF, ESI and professional tax to their defaults and keeps the other saved amounts.
              </p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={recalculate} disabled={busy}>
                Recalculate
              </button>
            </div>
          </Alert>
        ) : null}
        <PayBasis slip={row} />

        <div className="form-grid">
          <Field label="Basic salary (₹)" htmlFor="slip-basic">
            <input id="slip-basic" className="input" type="number" value={row.basic_salary} disabled />
          </Field>
          {hasParts ? (
            <>
              <Field
                label="HRA (₹)"
                htmlFor="slip-hra"
                hint="Professional tax is not updated when you change HRA or conveyance."
              >
                <input
                  id="slip-hra"
                  className="input"
                  type="number"
                  min="0"
                  step="1"
                  value={values.hra}
                  onChange={update('hra')}
                  disabled={readOnly}
                />
              </Field>
              <Field label="Conveyance (₹)" htmlFor="slip-conveyance">
                <input
                  id="slip-conveyance"
                  className="input"
                  type="number"
                  min="0"
                  step="1"
                  value={values.conveyance}
                  onChange={update('conveyance')}
                  disabled={readOnly}
                />
              </Field>
            </>
          ) : (
            <Field label="Allowances (₹)" htmlFor="slip-allowances">
              <input id="slip-allowances" className="input" type="number" value={row.allowances} disabled />
            </Field>
          )}
          <Field label="Bonus (₹)" htmlFor="slip-bonus">
            <input
              id="slip-bonus"
              className="input"
              type="number"
              min="0"
              step="1"
              value={values.bonus}
              onChange={update('bonus')}
              disabled={readOnly}
            />
          </Field>
          <Field label="Arrears (₹)" htmlFor="slip-arrears" hint="Carried-forward salary from earlier months.">
            <input
              id="slip-arrears"
              className="input"
              type="number"
              min="0"
              step="1"
              value={values.arrears}
              onChange={update('arrears')}
              disabled={readOnly}
            />
          </Field>
          <Field label="Provident fund (₹)" htmlFor="slip-pf">
            <input
              id="slip-pf"
              className="input"
              type="number"
              min="0"
              step="1"
              value={values.pf}
              onChange={update('pf')}
              disabled={readOnly}
            />
          </Field>
          <Field label="ESI (₹)" htmlFor="slip-esi">
            <input
              id="slip-esi"
              className="input"
              type="number"
              min="0"
              step="1"
              value={values.esi}
              onChange={update('esi')}
              disabled={readOnly}
            />
          </Field>
          <Field
            label="Professional tax (₹)"
            htmlFor="slip-pt"
            hint="Check the slab if you add a bonus: it is not updated automatically."
          >
            <input
              id="slip-pt"
              className="input"
              type="number"
              min="0"
              step="1"
              value={values.professional_tax}
              onChange={update('professional_tax')}
              disabled={readOnly}
            />
          </Field>
          <Field label="TDS (₹)" htmlFor="slip-tds">
            <input
              id="slip-tds"
              className="input"
              type="number"
              min="0"
              step="1"
              value={values.tds}
              onChange={update('tds')}
              disabled={readOnly}
            />
          </Field>
          <Field label="Other deductions (₹)" htmlFor="slip-other">
            <input
              id="slip-other"
              className="input"
              type="number"
              min="0"
              step="1"
              value={values.other_deductions}
              onChange={update('other_deductions')}
              disabled={readOnly}
            />
          </Field>
          <Field label="Status" htmlFor="slip-status">
            <select
              id="slip-status"
              className="input"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              disabled={readOnly}
            >
              {statusOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </Field>
          <div className="span-2">
            <Field label="Notes" htmlFor="slip-notes">
              <input
                id="slip-notes"
                className="input"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                disabled={readOnly}
                placeholder="Optional note shown on the payslip"
              />
            </Field>
          </div>
        </div>

        <fieldset className="company-share">
          <legend>Company's share (not taken from pay)</legend>
          <div className="form-grid">
            {EMPLOYER_SHARES.map(([field, label]) => (
              <Field key={field} label={`${label} (₹)`} htmlFor={`slip-${field}`}>
                <input
                  id={`slip-${field}`}
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  value={values[field]}
                  onChange={update(field)}
                  disabled={readOnly}
                />
              </Field>
            ))}
          </div>
        </fieldset>

        <div className="net-preview">
          <span>
            Net pay
            <span className="field-hint block">
              Gross {formatCurrency(Number(row.basic_salary) + allowances + num('bonus') + num('arrears'))} −
              deductions {formatCurrency(totalDeductions)}
            </span>
          </span>
          <strong>{formatCurrency(net)}</strong>
        </div>
        {!readOnly ? (
          <p className="field-hint">Net pay is recalculated from basic, HRA, conveyance, bonus, arrears and the deduction breakdown.</p>
        ) : null}
      </form>
    </Modal>
  );
}

function MyPayslips() {
  const { employee } = useAuth();
  const [items, setItems] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [viewing, setViewing] = useState(null);
  const [papers, setPapers] = useState({});

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api('/payroll/mine')
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setPapers({ company: res.company, person: res.person });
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

  return (
    <>
      <PageHeader title="Payslips" subtitle="Your monthly salary slips, with statutory breakdown and payment status." />

      {error && !items ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : loading && !items ? (
        <LoadingBlock label="Loading your payslips" />
      ) : !items || items.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<Wallet size={20} aria-hidden="true" />}
            title="No payslips yet"
            text="Your payslips will appear here once HR has processed payroll for the month."
          />
        </div>
      ) : (
        <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
          <CardTable>
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Basic salary</th>
                <th className="num">Allowances</th>
                <th className="num">Bonus</th>
                <th className="num">Deductions</th>
                <th className="num">Net pay</th>
                <th>Status</th>
                <th className="actions-col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((slip) => (
                <tr key={slip.id}>
                  <td>{formatMonth(slip.month)}</td>
                  <td className="num">{formatCurrency(slip.basic_salary)}</td>
                  <td className="num">{formatCurrency(slip.allowances)}</td>
                  <td className="num">{formatCurrency(slip.bonus)}</td>
                  <td className="num">{formatCurrency(slip.deductions)}</td>
                  <td className="num">
                    <strong>{formatCurrency(slip.net_pay)}</strong>
                  </td>
                  <td>
                    <StatusBadge status={slip.status} />
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setViewing(slip)}
                      >
                        View payslip
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </CardTable>
        </div>
      )}

      {viewing ? (
        <PayslipModal slip={viewing} employee={{ ...employee, ...papers.person }} company={papers.company} onClose={() => setViewing(null)} />
      ) : null}
    </>
  );
}

function PayslipModal({ slip, employee, company, onClose }) {
  const totalEarnings = Number(slip.basic_salary) + Number(slip.allowances) + Number(slip.bonus) + Number(slip.arrears);
  return (
    <Modal
      open
      title={`Payslip · ${formatMonth(slip.month)}`}
      onClose={onClose}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
            <Printer size={16} aria-hidden="true" /> Print payslip
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="slip payslip-print">
        <div className="slip-head">
          <div className="slip-brand">
            {company?.logo ? <img src={company.logo} alt="" className="slip-logo" /> : null}
            <div>
              <p className="slip-company">{company?.name}</p>
              <p className="field-hint">{company?.address}</p>
              {company?.pf_code || company?.esi_code ? (
                <p className="field-hint">
                  {[company.pf_code && `PF code ${company.pf_code}`, company.esi_code && `ESI code ${company.esi_code}`].filter(Boolean).join(' · ')}
                </p>
              ) : null}
            </div>
          </div>
          <StatusBadge status={slip.status} />
        </div>

        <dl className="dl">
          <div>
            <dt>Employee</dt>
            <dd>
              {employee?.first_name} {employee?.last_name}
            </dd>
          </div>
          <div>
            <dt>Employee code</dt>
            <dd>{employee?.employee_code}</dd>
          </div>
          <div>
            <dt>Designation</dt>
            <dd>{employee?.designation}</dd>
          </div>
          <div>
            <dt>Department</dt>
            <dd>{employee?.department_name || '—'}</dd>
          </div>
          {[['PAN', employee?.pan], ['UAN', employee?.uan], ['ESI number', employee?.esi_number]].map(([label, value]) =>
            value ? (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ) : null
          )}
        </dl>

        <div className="slip-table">
          <div className="slip-row slip-row-head">
            <span>Earnings</span>
            <span>Amount</span>
          </div>
          <div className="slip-row">
            <span>Basic salary</span>
            <span>{formatCurrency(slip.basic_salary)}</span>
          </div>
          {slip.hra === null ? (
            <div className="slip-row">
              <span>Allowances</span>
              <span>{formatCurrency(slip.allowances)}</span>
            </div>
          ) : (
            <>
              <div className="slip-row">
                <span>House rent allowance (HRA)</span>
                <span>{formatCurrency(slip.hra)}</span>
              </div>
              <div className="slip-row">
                <span>Conveyance allowance</span>
                <span>{formatCurrency(slip.conveyance)}</span>
              </div>
            </>
          )}
          <div className="slip-row">
            <span>Bonus</span>
            <span>{formatCurrency(slip.bonus)}</span>
          </div>
          {Number(slip.arrears) > 0 ? (
            <div className="slip-row">
              <span>Arrears</span>
              <span>{formatCurrency(slip.arrears)}</span>
            </div>
          ) : null}
          <div className="slip-row slip-row-sub">
            <span>Gross earnings</span>
            <span>{formatCurrency(totalEarnings)}</span>
          </div>
          <div className="slip-row slip-row-head">
            <span>Deductions</span>
            <span>Amount</span>
          </div>
          <div className="slip-row">
            <span>Provident fund (PF)</span>
            <span>{formatCurrency(slip.pf)}</span>
          </div>
          <div className="slip-row">
            <span>ESI</span>
            <span>{formatCurrency(slip.esi)}</span>
          </div>
          <div className="slip-row">
            <span>Professional tax</span>
            <span>{formatCurrency(slip.professional_tax)}</span>
          </div>
          <div className="slip-row">
            <span>TDS</span>
            <span>{formatCurrency(slip.tds)}</span>
          </div>
          <div className="slip-row">
            <span>Other deductions</span>
            <span>{formatCurrency(slip.other_deductions)}</span>
          </div>
          <div className="slip-row slip-row-sub">
            <span>Total deductions</span>
            <span>{formatCurrency(slip.deductions)}</span>
          </div>
          <div className="slip-row slip-row-total">
            <span>Net pay</span>
            <span>{formatCurrency(slip.net_pay)}</span>
          </div>
        </div>

        <PayBasis slip={slip} />
        {slip.payment_date ? <p className="field-hint">Paid on {formatDate(slip.payment_date)}{slip.paid_to ? ` to the account ending ${slip.paid_to}` : ''}.</p> : null}
        {slip.processed_at ? (
          <p className="field-hint">Processed on {formatDate(String(slip.processed_at).slice(0, 10))}.</p>
        ) : null}
        {slip.notes ? <p className="field-hint">Note: {slip.notes}</p> : null}
      </div>
    </Modal>
  );
}
