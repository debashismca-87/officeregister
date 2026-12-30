import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../toast.jsx';
import MonthPicker from '../components/MonthPicker.jsx';
import CardTable from '../components/CardTable.jsx';
import { Badge, EmptyState, ErrorBlock, LoadingBlock, PageHeader, StatusBadge } from '../ui.jsx';
import {
  currentMonth,
  currentYear,
  downloadCsv,
  formatCurrency,
  formatDate,
  formatMinutes,
  formatMonth,
  formatStamp,
  isEmployedOn
} from '../format.js';

const TABS = ['Headcount', 'Attendance', 'Leave', 'Payroll', 'Activity'];
const LEAVE_TYPES = ['Casual', 'Sick', 'Earned', 'Comp Off', 'Unpaid'];
const ENTITY_OPTIONS = [
  'All',
  'Employee',
  'Onboarding',
  'Leave',
  'Attendance',
  'Payroll',
  'Document',
  'Holiday',
  'Department',
  'User'
];

function useAsyncData(loader, deps) {
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    loader()
      .then((data) => {
        if (active) setState({ data, loading: false, error: '' });
      })
      .catch((err) => {
        if (active) setState({ data: null, loading: false, error: err.message });
      });
    return () => {
      active = false;
    };
  }, [...deps, reloadKey]);

  return {
    ...state,
    retry: () => setReloadKey((k) => k + 1)
  };
}

export default function Reports() {
  const [tab, setTab] = useState('Headcount');

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Company-wide summaries with CSV export and an audit trail of key actions."
      />

      <div className="tabs" role="tablist" aria-label="Report type">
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
          </button>
        ))}
      </div>

      {tab === 'Headcount' ? <HeadcountReport /> : null}
      {tab === 'Attendance' ? <AttendanceReport /> : null}
      {tab === 'Leave' ? <LeaveReport /> : null}
      {tab === 'Payroll' ? <PayrollReport /> : null}
      {tab === 'Activity' ? <ActivityReport /> : null}
    </>
  );
}

function HeadcountReport() {
  const toast = useToast();
  const { data, loading, error, retry } = useAsyncData(async () => {
    const [empRes, deptRes] = await Promise.all([api('/employees'), api('/departments')]);
    return { employees: empRes.items, departments: deptRes.departments };
  }, []);

  if (error) return <ErrorBlock message={error} onRetry={retry} />;
  if (loading && !data) return <LoadingBlock label="Loading headcount report" />;
  if (!data) return null;

  const { employees, departments } = data;
  const activeEmployees = employees.filter((emp) => isEmployedOn(emp));
  const statusCounts = ['Active', 'On Leave', 'Resigned'].map((status) => ({
    status,
    count: employees.filter((emp) => emp.status === status).length
  }));
  const typeCounts = [...new Set(employees.map((emp) => emp.employment_type))].map((type) => ({
    type,
    count: employees.filter((emp) => emp.employment_type === type).length
  }));
  const deptRows = departments
    .map((dept) => ({
      ...dept,
      active: activeEmployees.filter((emp) => emp.department_id === dept.id).length
    }))
    .sort((a, b) => b.employee_count - a.employee_count || a.name.localeCompare(b.name));

  function exportCsv() {
    downloadCsv(
      'headcount-report.csv',
      ['Department', 'Code', 'Employees', 'Active employees'],
      deptRows.map((dept) => [dept.name, dept.code, dept.employee_count, dept.active])
    );
    toast.success('Headcount report exported.');
  }

  const metrics = [
    { label: 'Total employees', value: employees.length, sub: `${departments.length} departments` },
    { label: 'Active', value: activeEmployees.length, sub: 'Currently on the rolls' },
    {
      label: 'On leave',
      value: employees.filter((emp) => emp.status === 'On Leave').length,
      sub: 'Marked as on leave'
    },
    {
      label: 'Left',
      value: employees.length - activeEmployees.length,
      sub: 'Past their exit date'
    }
  ];

  return (
    <>
      <div className="report-toolbar">
        <span className="panel-caption">Summary of the employee directory by department, status and employment type.</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv}>
          <Download size={14} aria-hidden="true" /> Export CSV
        </button>
      </div>

      <section className="overview-strip" aria-label="Headcount overview">
        {metrics.map((metric) => (
          <div key={metric.label} className="metric">
            <div className="metric-label">{metric.label}</div>
            <div className="metric-value">{metric.value}</div>
            <div className="metric-sub">{metric.sub}</div>
          </div>
        ))}
      </section>

      <div className={`dash-grid${loading ? ' is-loading' : ''}`}>
        <section className="panel col-6" aria-labelledby="report-dept-heading">
          <div className="panel-head">
            <h2 id="report-dept-heading">By department</h2>
          </div>
          <div className="panel-body flush">
            <div className="table-scroll">
              <CardTable dense>
                <thead>
                  <tr>
                    <th>Department</th>
                    <th>Code</th>
                    <th className="num">Employees</th>
                    <th className="num">Active</th>
                  </tr>
                </thead>
                <tbody>
                  {deptRows.map((dept) => (
                    <tr key={dept.id}>
                      <td>{dept.name}</td>
                      <td>{dept.code}</td>
                      <td className="num">{dept.employee_count}</td>
                      <td className="num">{dept.active}</td>
                    </tr>
                  ))}
                </tbody>
              </CardTable>
            </div>
          </div>
        </section>

        <section className="panel col-3" aria-labelledby="report-status-heading">
          <div className="panel-head">
            <h2 id="report-status-heading">By status</h2>
          </div>
          <div className="panel-body flush">
            <table className="table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th className="num">Employees</th>
                </tr>
              </thead>
              <tbody>
                {statusCounts.map((row) => (
                  <tr key={row.status}>
                    <td>
                      <Badge tone={row.status === 'Active' ? 'green' : row.status === 'On Leave' ? 'amber' : 'neutral'}>
                        {row.status}
                      </Badge>
                    </td>
                    <td className="num">{row.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel col-3" aria-labelledby="report-type-heading">
          <div className="panel-head">
            <h2 id="report-type-heading">By employment type</h2>
          </div>
          <div className="panel-body flush">
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th className="num">Employees</th>
                </tr>
              </thead>
              <tbody>
                {typeCounts.map((row) => (
                  <tr key={row.type}>
                    <td>{row.type}</td>
                    <td className="num">{row.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}

function AttendanceReport() {
  const toast = useToast();
  const [month, setMonth] = useState(currentMonth());

  const { data, loading, error, retry } = useAsyncData(async () => {
    const [summaryRes, empRes] = await Promise.all([
      api(`/attendance/summary?month=${month}`),
      api('/employees')
    ]);
    return {
      summary: summaryRes.summary,
      employees: empRes.items.filter((emp) => isEmployedOn(emp, `${month}-01`))
    };
  }, [month]);

  if (error) return <ErrorBlock message={error} onRetry={retry} />;
  if (loading && !data) return <LoadingBlock label="Loading attendance summary" />;
  if (!data) return null;

  const summaryMap = new Map(data.summary.map((row) => [row.employee_id, row]));
  const rows = data.employees
    .map((emp) => {
      const summary = summaryMap.get(emp.id);
      const present = summary?.present || 0;
      const wfh = summary?.wfh || 0;
      const half = summary?.half_day || 0;
      const leave = summary?.leave || 0;
      const absent = summary?.absent || 0;
      const base = present + wfh + half + absent;
      const attendancePercent = base > 0 ? Math.round(((present + wfh + half * 0.5) / base) * 100) : null;
      return {
        emp,
        present,
        wfh,
        half_day: half,
        leave,
        absent,
        late_count: summary?.late_count || 0,
        overtime_minutes: summary?.overtime_minutes || 0,
        marked: summary?.marked || 0,
        attendancePercent
      };
    })
    .sort((a, b) => a.emp.first_name.localeCompare(b.emp.first_name));

  function exportCsv() {
    downloadCsv(
      `attendance-report-${month}.csv`,
      [
        'Employee',
        'Employee code',
        'Department',
        'Present',
        'WFH',
        'Half day',
        'Leave',
        'Absent',
        'Late days',
        'Overtime (minutes)',
        'Attendance %',
        'Marked days'
      ],
      rows.map((row) => [
        `${row.emp.first_name} ${row.emp.last_name}`,
        row.emp.employee_code,
        row.emp.department_name || '',
        row.present,
        row.wfh,
        row.half_day,
        row.leave,
        row.absent,
        row.late_count,
        row.overtime_minutes,
        row.attendancePercent ?? '',
        row.marked
      ])
    );
    toast.success('Attendance report exported.');
  }

  return (
    <>
      <div className="report-toolbar">
        <MonthPicker month={month} onChange={setMonth} label="Report month" />
        <span className="panel-caption">
          Attendance % = Present + WFH + half of Half Days, over working days marked as Present, WFH, Half Day or Absent.
        </span>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={exportCsv}
          disabled={data.summary.length === 0}
        >
          <Download size={14} aria-hidden="true" /> Export CSV
        </button>
      </div>

      {data.summary.length === 0 ? (
        <div className="panel">
          <EmptyState
            title={`No attendance marked for ${formatMonth(month)}`}
            text="Mark attendance or ask employees to check in, then run this report again."
          />
        </div>
      ) : (
        <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
          <CardTable dense>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Department</th>
                <th className="num">Present</th>
                <th className="num">WFH</th>
                <th className="num">Half day</th>
                <th className="num">Leave</th>
                <th className="num">Absent</th>
                <th className="num">Late days</th>
                <th className="num">Overtime</th>
                <th className="num">Attendance %</th>
                <th className="num">Marked days</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.emp.id}>
                  <td>
                    {row.emp.first_name} {row.emp.last_name}
                    <span className="entity-meta block">{row.emp.employee_code}</span>
                  </td>
                  <td>{row.emp.department_name || '—'}</td>
                  <td className="num">{row.present}</td>
                  <td className="num">{row.wfh}</td>
                  <td className="num">{row.half_day}</td>
                  <td className="num">{row.leave}</td>
                  <td className="num">{row.absent}</td>
                  <td className="num">{row.late_count}</td>
                  <td className="num">{row.overtime_minutes ? formatMinutes(row.overtime_minutes) : '—'}</td>
                  <td className="num">
                    {row.attendancePercent === null ? '—' : <strong>{row.attendancePercent}%</strong>}
                  </td>
                  <td className="num">{row.marked}</td>
                </tr>
              ))}
            </tbody>
          </CardTable>
        </div>
      )}
    </>
  );
}

function LeaveReport() {
  const toast = useToast();
  const [year, setYear] = useState(Number(currentYear()));

  const { data, loading, error, retry } = useAsyncData(async () => {
    const [leavesRes, empRes] = await Promise.all([api('/leaves'), api('/employees')]);
    return {
      leaves: leavesRes.items,
      employees: empRes.items.filter((emp) => isEmployedOn(emp, `${year}-01-01`))
    };
  }, [year]);

  if (error) return <ErrorBlock message={error} onRetry={retry} />;
  if (loading && !data) return <LoadingBlock label="Loading leave report" />;
  if (!data) return null;

  const rows = data.employees
    .map((emp) => {
      const totals = Object.fromEntries(LEAVE_TYPES.map((type) => [type, 0]));
      let pending = 0;
      for (const leave of data.leaves) {
        if (leave.employee_id !== emp.id) continue;
        // Leave across New Year counts in each year for its own days.
        const days = leave.days_by_year[year];
        if (days === undefined) continue;
        if (leave.status === 'Approved') totals[leave.leave_type] = (totals[leave.leave_type] || 0) + days;
        if (leave.status === 'Pending') pending += 1;
      }
      return { emp, totals, pending };
    })
    .sort((a, b) => a.emp.first_name.localeCompare(b.emp.first_name));

  const totals = LEAVE_TYPES.reduce((acc, type) => {
    acc[type] = rows.reduce((sum, row) => sum + (row.totals[type] || 0), 0);
    return acc;
  }, {});

  function exportCsv() {
    downloadCsv(
      `leave-report-${year}.csv`,
      ['Employee', 'Employee code', 'Department', ...LEAVE_TYPES, 'Pending requests'],
      rows.map((row) => [
        `${row.emp.first_name} ${row.emp.last_name}`,
        row.emp.employee_code,
        row.emp.department_name || '',
        ...LEAVE_TYPES.map((type) => row.totals[type] || 0),
        row.pending
      ])
    );
    toast.success('Leave report exported.');
  }

  return (
    <>
      <div className="report-toolbar">
        <select
          className="input filter-select"
          aria-label="Leave year"
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
        >
          {[year - 1, year, year + 1].map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        <span className="panel-caption">
          Approved leave days per type. Annual entitlement: Casual 12, Sick 10, Earned 15; Comp Off and Unpaid are
          uncapped.
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv}>
          <Download size={14} aria-hidden="true" /> Export CSV
        </button>
      </div>

      <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
        <CardTable dense>
          <thead>
            <tr>
              <th>Employee</th>
              <th>Department</th>
              {LEAVE_TYPES.map((type) => (
                <th key={type} className="num">
                  {type}
                </th>
              ))}
              <th className="num">Pending requests</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.emp.id}>
                <td>
                  {row.emp.first_name} {row.emp.last_name}
                  <span className="entity-meta block">{row.emp.employee_code}</span>
                </td>
                <td>{row.emp.department_name || '—'}</td>
                {LEAVE_TYPES.map((type) => (
                  <td key={type} className="num">
                    {row.totals[type] || 0}
                  </td>
                ))}
                <td className="num">{row.pending}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Totals</td>
              {LEAVE_TYPES.map((type) => (
                <td key={type} className="num">
                  {totals[type] || 0}
                </td>
              ))}
              <td className="num">{rows.reduce((sum, row) => sum + row.pending, 0)}</td>
            </tr>
          </tfoot>
        </CardTable>
      </div>
    </>
  );
}

function PayrollReport() {
  const toast = useToast();
  const [month, setMonth] = useState(currentMonth());

  const { data, loading, error, retry } = useAsyncData(
    async () => api(`/payroll?month=${month}`),
    [month]
  );

  if (error) return <ErrorBlock message={error} onRetry={retry} />;
  if (loading && !data) return <LoadingBlock label="Loading payroll report" />;
  if (!data) return null;

  const deptCosts = Object.values(
    data.rows.reduce((acc, row) => {
      const key = row.department_name || 'No department';
      if (!acc[key]) acc[key] = { name: key, employees: 0, net: 0 };
      acc[key].employees += 1;
      acc[key].net += Number(row.net_pay);
      return acc;
    }, {})
  ).sort((a, b) => b.net - a.net);

  function exportCsv() {
    if (data.rows.length === 0) return;
    downloadCsv(
      `payroll-report-${month}.csv`,
      [
        'Employee',
        'Employee code',
        'Department',
        'Basic',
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
        'Status',
        'Payment date'
      ],
      data.rows.map((row) => [
        `${row.first_name} ${row.last_name}`,
        row.employee_code,
        row.department_name || '',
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
        row.status,
        row.payment_date || ''
      ])
    );
    toast.success('Payroll report exported.');
  }

  return (
    <>
      <div className="report-toolbar">
        <MonthPicker month={month} onChange={setMonth} label="Report month" />
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={exportCsv}
          disabled={data.rows.length === 0}
        >
          <Download size={14} aria-hidden="true" /> Export CSV
        </button>
      </div>

      {data.rows.length === 0 ? (
        <div className="panel">
          <EmptyState
            title={`Payroll for ${formatMonth(month)} has not been generated`}
            text="Generate payroll from the Payroll page, then return here for the register and export."
          />
        </div>
      ) : (
        <div className={`dash-grid${loading ? ' is-loading' : ''}`}>
          <section className="panel col-4" aria-labelledby="dept-cost-heading">
            <div className="panel-head">
              <h2 id="dept-cost-heading">Cost by department</h2>
              <span className="panel-caption">{formatMonth(month)}</span>
            </div>
            <div className="panel-body flush">
              <table className="table">
                <thead>
                  <tr>
                    <th>Department</th>
                    <th className="num">Employees</th>
                    <th className="num">Net pay</th>
                  </tr>
                </thead>
                <tbody>
                  {deptCosts.map((dept) => (
                    <tr key={dept.name}>
                      <td>{dept.name}</td>
                      <td className="num">{dept.employees}</td>
                      <td className="num">
                        <strong>{formatCurrency(dept.net)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel col-8" aria-labelledby="payroll-register-heading">
            <div className="panel-head">
              <h2 id="payroll-register-heading">Payroll register</h2>
              <span className="panel-caption">
                {data.totals.draft} draft · {data.totals.processed} processed · {data.totals.paid} paid
              </span>
            </div>
            <div className="panel-body flush">
              <div className="table-scroll">
                <CardTable dense>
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
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          {row.first_name} {row.last_name}
                          <span className="entity-meta block">{row.employee_code}</span>
                        </td>
                        <td>{row.department_name || '—'}</td>
                        <td className="num">{formatCurrency(row.basic_salary)}</td>
                        <td className="num">{formatCurrency(row.allowances)}</td>
                        <td className="num">{formatCurrency(row.bonus)}</td>
                        <td className="num">{formatCurrency(row.deductions)}</td>
                        <td className="num">
                          <strong>{formatCurrency(row.net_pay)}</strong>
                        </td>
                        <td>
                          <StatusBadge status={row.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={2}>Totals · {formatDate(`${month}-01`)}</td>
                      <td className="num">{formatCurrency(data.totals.basic)}</td>
                      <td className="num">{formatCurrency(data.totals.allowances)}</td>
                      <td className="num">{formatCurrency(data.totals.bonus)}</td>
                      <td className="num">{formatCurrency(data.totals.deductions)}</td>
                      <td className="num">
                        <strong>{formatCurrency(data.totals.net)}</strong>
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </CardTable>
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function ActivityReport() {
  const toast = useToast();
  const [entity, setEntity] = useState('All');
  const { data, loading, error, retry } = useAsyncData(
    async () => api(`/audit?limit=250${entity === 'All' ? '' : `&entityType=${encodeURIComponent(entity)}`}`),
    [entity]
  );

  if (error) return <ErrorBlock message={error} onRetry={retry} />;
  if (loading && !data) return <LoadingBlock label="Loading activity log" />;
  if (!data) return null;

  const rows = data.items;

  function exportCsv() {
    downloadCsv(
      'activity-log.csv',
      ['Time', 'User', 'Action', 'Entity type', 'Entity id', 'Details'],
      rows.map((item) => [
        item.created_at,
        item.user_name,
        item.action,
        item.entity_type,
        item.entity_id,
        item.details
      ])
    );
    toast.success('Activity log exported.');
  }

  return (
    <>
      <div className="report-toolbar">
        <select
          className="input filter-select"
          aria-label="Filter activity by entity"
          value={entity}
          onChange={(event) => setEntity(event.target.value)}
        >
          {ENTITY_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option === 'All' ? 'All entities' : option}
            </option>
          ))}
        </select>
        <span className="panel-caption">
          Latest {data.items.length} {entity === 'All' ? '' : `${entity} `}actions
          {data.total > data.items.length ? ` of ${data.total}` : ''}.
        </span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv} disabled={rows.length === 0}>
          <Download size={14} aria-hidden="true" /> Export CSV
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="panel">
          <EmptyState
            title="No activity recorded yet"
            text="Employee changes, attendance edits, leave decisions, payroll runs and onboarding updates are logged here."
          />
        </div>
      ) : (
        <div className={`table-wrap${loading ? ' is-loading' : ''}`}>
          <CardTable>
            <thead>
              <tr>
                <th>Time</th>
                <th>User</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td className="nowrap">{formatStamp(item.created_at)}</td>
                  <td>{item.user_name}</td>
                  <td>
                    <Badge tone="neutral">{item.action}</Badge>
                  </td>
                  <td className="nowrap">
                    {item.entity_type || '—'}
                    {item.entity_id ? <span className="entity-meta block">#{item.entity_id}</span> : null}
                  </td>
                  <td className="reason-cell" title={item.details}>
                    {item.details || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </CardTable>
        </div>
      )}
    </>
  );
}
