import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import { AttendanceTrend, DepartmentBars, MonthlyBars } from '../components/Charts.jsx';
import CheckInCard from '../components/CheckInCard.jsx';
import LeaveBalances from '../components/LeaveBalances.jsx';
import {
  Avatar,
  Badge,
  EmptyState,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  StatusBadge
} from '../ui.jsx';
import {
  formatCurrency,
  formatDate,
  formatDateRange,
  formatLongDate,
  formatMonth
} from '../format.js';

export default function Dashboard() {
  const { user } = useAuth();
  if (user.role === 'employee') return <EmployeeDashboard />;
  return <ManagerDashboard />;
}

function ManagerDashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api('/dashboard'));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <LoadingBlock label="Loading dashboard" />
      </>
    );
  }
  if (error && !data) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <ErrorBlock message={error} onRetry={load} />
      </>
    );
  }
  if (!data) return null;

  const {
    overview,
    attendanceTrend,
    headcountTrend,
    payrollTrend,
    departmentDistribution,
    pendingLeaves,
    recentJoiners,
    exceptions,
    exceptionCounts,
    payroll,
    today,
    month
  } = data;
  const att = overview.attendanceToday;
  const nothingMarked = data.workingDay && att.notMarked === overview.activeEmployees;

  const metrics = [
    {
      label: 'Active employees',
      value: overview.activeEmployees,
      small: false,
      sub: `${overview.departments} departments`
    },
    {
      label: 'Working today',
      value: overview.workingToday,
      small: false,
      sub: nothingMarked
        ? 'Attendance not marked yet'
        : `Present ${att.Present} · WFH ${att.WFH} · Leave ${att.Leave}`
    },
    {
      label: 'Pending leave requests',
      value: overview.pendingLeaves,
      small: false,
      sub:
        overview.pendingLeaves > 0 ? (
          <Link to="/leave?status=Pending">Review requests</Link>
        ) : (
          'Nothing waiting for review'
        )
    },
    {
      label: `Payroll · ${formatMonth(month)}`,
      value: payroll.generated ? formatCurrency(payroll.netTotal) : 'Not generated',
      small: payroll.generated > 0,
      sub: payroll.generated ? (
        <span>
          {payroll.generated} payslips · {payroll.paid} paid · {payroll.draft} draft
        </span>
      ) : (
        <Link to="/payroll">Generate payroll</Link>
      )
    }
  ];

  return (
    <>
      <PageHeader title="Dashboard" subtitle={formatLongDate(today)} />

      <section className="overview-strip" aria-label="Company overview">
        {metrics.map((metric) => (
          <div key={metric.label} className="metric">
            <div className="metric-label">{metric.label}</div>
            <div className={`metric-value${metric.small ? ' small' : ''}`}>{metric.value}</div>
            <div className="metric-sub">{metric.sub}</div>
          </div>
        ))}
      </section>

      <div className="dash-grid">
        <section className="panel col-6" aria-labelledby="dept-heading">
          <div className="panel-head">
            <h2 id="dept-heading">Headcount by department</h2>
            <span className="panel-caption">Active employees</span>
          </div>
          <div className="panel-body">
            <DepartmentBars data={departmentDistribution} />
          </div>
        </section>

        <section className="panel col-6" aria-labelledby="trend-heading">
          <div className="panel-head">
            <h2 id="trend-heading">Attendance, last 7 working days</h2>
            <Link to="/attendance" className="btn-link">
              Open register
            </Link>
          </div>
          <div className="panel-body">
            <AttendanceTrend days={attendanceTrend} />
          </div>
        </section>

        <section className="panel col-6" aria-labelledby="headcount-trend-heading">
          <div className="panel-head">
            <h2 id="headcount-trend-heading">Headcount, last 12 months</h2>
            {overview.attendanceRate !== null ? (
              <span className="panel-caption">Attendance this month: {overview.attendanceRate}%</span>
            ) : (
              <span className="panel-caption">Month-end active employees</span>
            )}
          </div>
          <div className="panel-body">
            <MonthlyBars
              data={headcountTrend}
              valueKey="count"
              formatValue={(value) => `${value} employees`}
              ariaLabel="Headcount at the end of each of the last twelve months"
            />
          </div>
        </section>

        <section className="panel col-6" aria-labelledby="payroll-trend-heading">
          <div className="panel-head">
            <h2 id="payroll-trend-heading">Payroll cost, last 12 months</h2>
            <Link to="/payroll" className="btn-link">
              Open payroll
            </Link>
          </div>
          <div className="panel-body">
            <MonthlyBars
              data={payrollTrend}
              valueKey="net"
              formatValue={(value) => formatCurrency(value)}
              ariaLabel="Net payroll cost for each of the last twelve months"
            />
          </div>
        </section>

        <section className="panel col-7" aria-labelledby="pending-leave-heading">
          <div className="panel-head">
            <h2 id="pending-leave-heading">Pending leave requests</h2>
            <Link to="/leave?status=Pending" className="btn-link">
              All requests
            </Link>
          </div>
          <div className="panel-body">
            {pendingLeaves.length === 0 ? (
              <EmptyState
                title="No pending requests"
                text="New leave requests from employees will appear here for review."
              />
            ) : (
              <ul className="list">
                {pendingLeaves.map((leave) => (
                  <li key={leave.id} className="list-item">
                    <Avatar
                      first={leave.first_name}
                      last={leave.last_name}
                      deptCode={leave.department_code}
                    />
                    <div className="list-item-main">
                      <div className="list-item-title">
                        {leave.first_name} {leave.last_name}
                      </div>
                      <div className="list-item-meta">
                        {leave.leave_type}
                        {leave.half_day ? ' (half day)' : ''} leave ·{' '}
                        {formatDateRange(leave.start_date, leave.end_date)} · {leave.days} day
                        {leave.days === 1 ? '' : 's'}
                      </div>
                    </div>
                    <Link to="/leave?status=Pending" className="btn btn-secondary btn-sm">
                      Review
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="panel col-5" aria-labelledby="exceptions-heading">
          <div className="panel-head">
            <h2 id="exceptions-heading">Today's exceptions</h2>
            <span className="panel-caption">
              {exceptionCounts.notMarked} not marked · {exceptionCounts.absent} absent · {exceptionCounts.late} late
            </span>
          </div>
          <div className="panel-body">
            {exceptions.length === 0 ? (
              <EmptyState
                title={data.workingDay ? 'Everyone is accounted for' : 'Not a working day'}
                text={
                  data.workingDay
                    ? 'All active employees are marked and on time today.'
                    : 'Today is a weekend or a holiday, so nobody needs to be marked.'
                }
              />
            ) : (
              <ul className="list">
                {exceptions.map((item) => (
                  <li key={`${item.employee_id}-${item.type}`} className="list-item">
                    <Avatar
                      first={item.first_name}
                      last={item.last_name}
                      deptCode={item.department_code}
                      size="sm"
                    />
                    <div className="list-item-main">
                      <div className="list-item-title">
                        {item.first_name} {item.last_name}
                      </div>
                      <div className="list-item-meta">
                        {item.type}
                        {item.check_in ? ` · checked in ${item.check_in}` : ''}
                      </div>
                    </div>
                    <Badge tone={item.type === 'Absent' ? 'red' : item.type === 'On leave' ? 'violet' : 'amber'}>
                      {item.type}
                    </Badge>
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

        <section className="panel col-5" aria-labelledby="joiners-heading">
          <div className="panel-head">
            <h2 id="joiners-heading">Recent joiners</h2>
            <Link to="/employees" className="btn-link">
              All employees
            </Link>
          </div>
          <div className="panel-body">
            {recentJoiners.length === 0 ? (
              <EmptyState title="No employees yet" text="Add your first employee to see them here." />
            ) : (
              <ul className="list">
                {recentJoiners.map((person) => (
                  <li key={person.id} className="list-item">
                    <Avatar
                      first={person.first_name}
                      last={person.last_name}
                      deptCode={person.department_code}
                    />
                    <div className="list-item-main">
                      <div className="list-item-title">
                        {person.first_name} {person.last_name}
                      </div>
                      <div className="list-item-meta">
                        {person.designation} · {person.department_name || 'No department'}
                      </div>
                    </div>
                    <span className="list-item-side">{formatDate(person.joining_date)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function EmployeeDashboard() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyTaskId, setBusyTaskId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api('/dashboard'));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <LoadingBlock label="Loading your overview" />
      </>
    );
  }
  if (error && !data) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <ErrorBlock message={error} onRetry={load} />
      </>
    );
  }
  if (!data) return null;

  const personal = data.personal;
  if (!personal) {
    return (
      <>
        <PageHeader title="Dashboard" subtitle={formatLongDate(data.today)} />
        <div className="panel">
          <EmptyState
            title="Your account is not linked to an employee profile"
            text="Ask your HR team to link your portal account to your employee record. Until then, self-service attendance and leave are unavailable."
          />
        </div>
      </>
    );
  }

  const {
    employee,
    todayRecord,
    monthAttendance,
    balances,
    pendingLeaves,
    recentLeaves,
    latestPayroll,
    onboarding,
    onboardingTasks
  } = personal;
  const today = data.today;
  const attendanceCounts = [
    ['Present', monthAttendance.Present],
    ['WFH', monthAttendance.WFH],
    ['Half Day', monthAttendance['Half Day']],
    ['Leave', monthAttendance.Leave],
    ['Absent', monthAttendance.Absent]
  ];
  const showOnboarding = onboarding && onboarding.status !== 'Completed';
  const onboardingPct = onboarding && onboarding.total > 0 ? Math.round((onboarding.done / onboarding.total) * 100) : 0;

  function handleTodayUpdated(record) {
    setData((prev) => ({
      ...prev,
      personal: { ...prev.personal, todayRecord: record }
    }));
  }

  async function toggleOnboardingTask(task) {
    setBusyTaskId(task.id);
    try {
      const res = await api(`/onboarding/tasks/${task.id}`, { method: 'PATCH', body: { done: !task.done } });
      setData((prev) => ({
        ...prev,
        personal: {
          ...prev.personal,
          onboarding: { ...prev.personal.onboarding, ...res.onboarding },
          onboardingTasks: prev.personal.onboardingTasks.map((item) =>
            item.id === task.id ? res.task : item
          )
        }
      }));
      if (!task.done && res.onboarding.status === 'Completed') {
        toast.success('Onboarding checklist complete. Welcome aboard.');
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyTaskId(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={`${formatLongDate(today)} · ${employee.designation}, ${employee.department_name || 'Chakraborty Enterprise'}`}
      />

      <div className="dash-grid">
        <div className="col-5">
          <CheckInCard date={today} record={todayRecord} onUpdated={handleTodayUpdated} />
        </div>

        <section className="panel col-7" aria-labelledby="balances-heading">
          <div className="panel-head">
            <h2 id="balances-heading">Leave balance</h2>
            <span className="panel-caption">
              {today.slice(0, 4)}
              {pendingLeaves > 0 ? ` · ${pendingLeaves} pending` : ''}
            </span>
          </div>
          <div className="panel-body">
            <LeaveBalances balances={balances} />
          </div>
          <div className="panel-foot">
            <Link to="/leave?apply=1" className="btn-link">
              Apply for leave
            </Link>
          </div>
        </section>

        {showOnboarding ? (
          <section className="panel col-12 onboarding-panel" aria-labelledby="onboarding-heading">
            <div className="panel-head">
              <h2 id="onboarding-heading">
                <span className="title-with-icon">
                  Your onboarding checklist
                </span>
              </h2>
              <span className="panel-caption">
                {onboarding.done} of {onboarding.total} tasks complete
                {onboarding.target_date ? ` · target ${formatDate(onboarding.target_date)}` : ''}
              </span>
            </div>
            <div className="panel-body">
              <div className="progress-cell progress-cell-wide">
                <div className="progress-track">
                  <span className="progress-fill" style={{ width: `${onboardingPct}%` }} />
                </div>
                <span className="progress-count">{onboardingPct}%</span>
              </div>
              <p className="field-hint">
                Tasks marked for you can be ticked here. HR, Finance, IT and your manager will complete the rest.
              </p>
              <ul className="onboarding-list onboarding-list-2col">
                {onboardingTasks.map((task) => {
                  const canToggle = task.assignee === 'Employee';
                  const inputId = `self-onb-${task.id}`;
                  return (
                    <li key={task.id} className={`onboarding-task${task.done ? ' is-done' : ''}`}>
                      <input
                        id={inputId}
                        type="checkbox"
                        checked={Boolean(task.done)}
                        disabled={!canToggle || busyTaskId === task.id}
                        onChange={() => toggleOnboardingTask(task)}
                        aria-label={`${task.title}${canToggle ? '' : ' (completed by ' + task.assignee + ')'}`}
                      />
                      <label htmlFor={inputId} className="onboarding-task-main">
                        <span className="onboarding-task-title">{task.title}</span>
                        <span className="onboarding-task-meta">
                          <Badge tone={canToggle ? 'blue' : 'neutral'}>{task.assignee}</Badge>
                          {task.due_date ? <span>Due {formatDate(task.due_date)}</span> : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          </section>
        ) : null}

        <section className="panel col-5" aria-labelledby="month-attendance-heading">
          <div className="panel-head">
            <h2 id="month-attendance-heading">Attendance this month</h2>
            <span className="panel-caption">{formatMonth(data.month)}</span>
          </div>
          <div className="panel-body">
            {attendanceCounts.every(([, count]) => count === 0) ? (
              <EmptyState
                title="No attendance recorded yet"
                text="Your check-ins and HR-marked attendance for this month will appear here."
              />
            ) : (
              <ul className="stat-list">
                {attendanceCounts.map(([label, count]) => (
                  <li key={label} className="stat-item">
                    <span className="stat-value">{count}</span>
                    <span className="stat-label">{label}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="panel-foot">
            <Link to="/attendance" className="btn-link">
              Open my attendance
            </Link>
          </div>
        </section>

        <section className="panel col-3" aria-labelledby="payslip-heading">
          <div className="panel-head">
            <h2 id="payslip-heading">Latest payslip</h2>
          </div>
          <div className="panel-body">
            {latestPayroll ? (
              <>
                <p className="slip-month">{formatMonth(latestPayroll.month)}</p>
                <p className="slip-net">{formatCurrency(latestPayroll.net_pay)}</p>
                <p className="slip-meta">
                  <StatusBadge status={latestPayroll.status} />
                  <span>Net pay</span>
                </p>
              </>
            ) : (
              <EmptyState
                title="No payslips yet"
                text="Your salary slips will appear here once payroll is processed."
              />
            )}
          </div>
          <div className="panel-foot">
            <Link to="/payroll" className="btn-link">
              View payslips
            </Link>
          </div>
        </section>

        <section className="panel col-4" aria-labelledby="recent-leave-heading">
          <div className="panel-head">
            <h2 id="recent-leave-heading">Recent leave requests</h2>
          </div>
          <div className="panel-body">
            {recentLeaves.length === 0 ? (
              <EmptyState
                title="No leave requests yet"
                text="Apply for leave and track the approval status here."
              />
            ) : (
              <ul className="list">
                {recentLeaves.map((leave) => (
                  <li key={leave.id} className="list-item">
                    <div className="list-item-main">
                      <div className="list-item-title">
                        {leave.leave_type}
                        {leave.half_day ? ' (half day)' : ''} leave
                      </div>
                      <div className="list-item-meta">
                        {formatDateRange(leave.start_date, leave.end_date)} · {leave.days} day
                        {leave.days === 1 ? '' : 's'}
                      </div>
                    </div>
                    <StatusBadge status={leave.status} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="panel-foot">
            <Link to="/leave" className="btn-link">
              Open leave
            </Link>
          </div>
        </section>
      </div>
    </>
  );
}
