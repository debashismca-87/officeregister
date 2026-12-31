import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useToast } from '../toast.jsx';
import DayRegister from '../components/DayRegister.jsx';
import CheckInCard from '../components/CheckInCard.jsx';
import MonthPicker from '../components/MonthPicker.jsx';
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
import {
  currentMonth,
  daysInMonth,
  formatDate,
  formatLongWeekday,
  formatMinutes,
  formatMonth,
  formatWeekday,
  isEmployedOn,
  todayStr,
  isWeeklyOff,
  workRuleOn
} from '../format.js';

const SHORT = { Present: 'P', WFH: 'W', 'Half Day': 'H', Leave: 'L', Absent: 'A' };
const STATUSES = ['Present', 'WFH', 'Half Day', 'Leave', 'Absent'];
const STATUS_CLASS = {
  Present: 'att-present',
  WFH: 'att-wfh',
  'Half Day': 'att-half',
  Leave: 'att-leave',
  Absent: 'att-absent'
};

export default function Attendance() {
  const { user } = useAuth();
  if (user.role === 'employee') return <MyAttendance />;
  return <AttendanceRegister />;
}

function AttendanceLegend() {
  return (
    <ul className="att-legend" aria-label="Attendance key">
      {STATUSES.map((status) => (
        <li key={status}>
          <span className={`att-key ${STATUS_CLASS[status]}`} aria-hidden="true">
            {SHORT[status]}
          </span>
          {status}
        </li>
      ))}
      <li>
        <span className="att-key att-key-empty" aria-hidden="true">
          ·
        </span>
        Not marked
      </li>
    </ul>
  );
}

function AttendanceRegister() {
  const [month, setMonth] = useState(currentMonth());
  const [loaded, setLoaded] = useState(null);
  // Another month's data is treated as not loaded, so it never appears under this month's name.
  const current = loaded?.month === month ? loaded : null;
  const employees = current?.employees ?? null;
  const records = current?.records ?? null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [cell, setCell] = useState(null);
  // Phones start with one day; the month grid is a tap away. CSS decides which one is visible.
  const [phoneView, setPhoneView] = useState('day');
  const [pickedDay, setPickedDay] = useState(todayStr());
  const day = pickedDay.startsWith(month) ? pickedDay : month === currentMonth() ? todayStr() : `${month}-01`;

  function pickDay(date) {
    setPickedDay(date);
    setMonth(date.slice(0, 7));
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([api('/employees'), api(`/attendance?month=${month}`)])
      .then(([empRes, attRes]) => {
        if (!active) return;
        setLoaded({
          month,
          // Staff who left during or after this month still belong in its register.
          employees: empRes.items.filter((e) => isEmployedOn(e, `${month}-01`)),
          records: attRes.records
        });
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

  const recordMap = useMemo(() => {
    const map = new Map();
    for (const r of records || []) map.set(`${r.employee_id}|${r.date}`, r);
    return map;
  }, [records]);

  const today = todayStr();
  const days = useMemo(() => {
    const total = daysInMonth(month);
    const list = [];
    for (let d = 1; d <= total; d += 1) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
            list.push({
        date,
        weekend: isWeeklyOff(`${month}-${String(d).padStart(2, '0')}`),
        future: date > today,
        isToday: date === today
      });
    }
    return list;
  }, [month, today]);

  // Open the current month at today instead of the 1st, once per month shown.
  const scrollRef = useRef(null);
  const isLoaded = Boolean(current);
  useEffect(() => {
    const box = scrollRef.current;
    const cellOfToday = box?.querySelector('thead .is-today');
    if (cellOfToday) box.scrollLeft += cellOfToday.getBoundingClientRect().right - box.getBoundingClientRect().right + 1;
  }, [month, isLoaded, phoneView]);

  const isFirstLoad = !current && !error;

  return (
    <>
      <PageHeader
        title="Attendance"
        subtitle={`Monthly attendance register. Select a cell to mark or correct an entry. Late after ${workRuleOn(todayStr()).late_after}, overtime after ${workRuleOn(todayStr()).overtime_after}.`}
        actions={<MonthPicker month={month} onChange={setMonth} label="Attendance month" />}
      />

      {error && (!employees || !records) ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : isFirstLoad ? (
        <LoadingBlock label="Loading attendance register" />
      ) : employees && employees.length === 0 ? (
        <div className="panel">
          <EmptyState title="No active employees" text="Add employees before marking attendance." />
        </div>
      ) : employees && records ? (
        <>
          {error ? <Alert>{error}</Alert> : null}
          <div className="segmented phone-only att-views" role="group" aria-label="Attendance view">
            {['day', 'month'].map((view) => (
              <button
                key={view}
                type="button"
                className={`segmented-btn${phoneView === view ? ' active' : ''}`}
                aria-pressed={phoneView === view}
                onClick={() => setPhoneView(view)}
              >
                {view === 'day' ? 'One day' : 'Whole month'}
              </button>
            ))}
          </div>
          {phoneView === 'day' ? (
            <div className="phone-only">
              <DayRegister
                date={day}
                onDate={pickDay}
                employees={employees}
                recordMap={recordMap}
                loading={loading}
                onPick={setCell}
              />
            </div>
          ) : null}
          <div className={`att-toolbar${phoneView === 'day' ? ' not-phone' : ''}`}>
            <AttendanceLegend />
            <span className="filter-count" role="status">
              {loading ? 'Updating…' : `${employees.length} employees · ${formatMonth(month)}`}
            </span>
          </div>
          <div
            className={`table-wrap attendance-panel${loading ? ' is-loading' : ''}${phoneView === 'day' ? ' not-phone' : ''}`}
          >
            <div className="attendance-scroll" ref={scrollRef}>
              <table className="att-table">
                <thead>
                  <tr>
                    <th className="att-emp-col" scope="col">
                      Employee
                    </th>
                    {days.map((day) => (
                      <th
                        key={day.date}
                        scope="col"
                        className={`att-day-col${day.weekend ? ' is-weekend' : ''}${day.isToday ? ' is-today' : ''}`}
                      >
                        <span className="att-day-name">{formatWeekday(day.date).slice(0, 1)}</span>
                        <span className="att-day-num">{Number(day.date.slice(8))}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {employees.map((emp) => (
                    <tr key={emp.id}>
                      <th scope="row" className="att-emp-col">
                        <span className="att-emp">
                          <Avatar
                            first={emp.first_name}
                            last={emp.last_name}
                            deptCode={emp.department_code}
                            photoOf={emp.has_photo ? emp.id : null}
                            size="sm"
                          />
                          <span className="att-emp-text">
                            <span className="att-emp-name">
                              {emp.first_name} {emp.last_name}
                            </span>
                            <span className="att-emp-code">{emp.employee_code}</span>
                          </span>
                        </span>
                      </th>
                      {days.map((day) => {
                        const record = recordMap.get(`${emp.id}|${day.date}`);
                        const lateNote = record?.late ? ' · late' : '';
                        const otNote = record?.overtime_minutes
                          ? ` · OT ${formatMinutes(record.overtime_minutes)}`
                          : '';
                        return (
                          <td
                            key={day.date}
                            className={`att-td${day.weekend ? ' is-weekend' : ''}${
                              day.isToday ? ' is-today' : ''
                            }`}
                          >
                            <button
                              type="button"
                              className={`att-cell${record ? ` ${STATUS_CLASS[record.status]}` : ''}${
                                record?.late ? ' att-late' : ''
                              }`}
                              disabled={day.future || day.date < emp.joining_date || !isEmployedOn(emp, day.date) || loading}
                              onClick={() => setCell({ employee: emp, date: day.date, record: record || null })}
                              aria-label={`${emp.first_name} ${emp.last_name}, ${formatDate(day.date)}: ${
                                record ? record.status : 'not marked'
                              }${record?.late ? ', late' : ''}${
                                record?.overtime_minutes ? `, overtime ${record.overtime_minutes} minutes` : ''
                              }${day.future ? ', future date' : '. Edit attendance'}`}
                              title={`${formatDate(day.date)} · ${
                                record
                                  ? `${record.status}${record.check_in ? ` · in ${record.check_in}` : ''}${
                                      record.check_out ? ` · out ${record.check_out}` : ''
                                    }${lateNote}${otNote}`
                                  : 'Not marked'
                              }`}
                            >
                              {record ? SHORT[record.status] : day.future ? '' : '·'}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      {cell ? (
        <AttendanceModal
          key={`${cell.employee.id}-${cell.date}`}
          cell={cell}
          onClose={() => setCell(null)}
          onSaved={() => {
            setCell(null);
            setReloadKey((n) => n + 1);
          }}
        />
      ) : null}
    </>
  );
}

function AttendanceModal({ cell, onClose, onSaved }) {
  const toast = useToast();
  const { employee, date, record: existing } = cell;

  const [status, setStatus] = useState(existing?.status || 'Present');
  const [checkIn, setCheckIn] = useState(existing?.check_in || '');
  const [checkOut, setCheckOut] = useState(existing?.check_out || '');
  const [notes, setNotes] = useState(existing?.notes || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/attendance/mark', {
        method: 'POST',
        body: {
          employee_id: employee.id,
          date,
          status,
          check_in: checkIn || null,
          check_out: checkOut || null,
          notes
        }
      });
      toast.success(`Attendance saved for ${employee.first_name} ${employee.last_name}.`);
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  async function clear() {
    if (!existing) return;
    setBusy(true);
    setError('');
    try {
      await api(`/attendance/${existing.id}`, { method: 'DELETE' });
      toast.success('Attendance entry cleared.');
      onSaved();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title={`${employee.first_name} ${employee.last_name} · ${formatDate(date)}`}
      onClose={() => {
        if (!busy) onClose();
      }}
      size="md"
      footer={
        <>
          {existing ? (
            <button type="button" className="btn btn-ghost btn-danger-text" onClick={clear} disabled={busy}>
              Clear entry
            </button>
          ) : null}
          <span className="modal-foot-spacer" />
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="attendance-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save attendance'}
          </button>
        </>
      }
    >
      <form id="attendance-form" className="modal-form" onSubmit={save}>
        {error ? <Alert>{error}</Alert> : null}
        <p className="modal-sub">
          {formatLongWeekday(date)} · {employee.employee_code} · {employee.department_name || 'No department'}
        </p>
        <div className="form-grid">
          <Field label="Status" htmlFor="att-status">
            <select
              id="att-status"
              className="input"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Check in" htmlFor="att-in" hint={`Times after ${workRuleOn(date).late_after} count as late.`}>
            <input
              id="att-in"
              className="input"
              type="time"
              value={checkIn}
              onChange={(event) => setCheckIn(event.target.value)}
            />
          </Field>
          <Field label="Check out" htmlFor="att-out" hint={`Time after ${workRuleOn(date).overtime_after} counts as overtime.`}>
            <input
              id="att-out"
              className="input"
              type="time"
              value={checkOut}
              onChange={(event) => setCheckOut(event.target.value)}
            />
          </Field>
          <Field label="Notes" htmlFor="att-notes">
            <input
              id="att-notes"
              className="input"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Optional note"
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

function MyAttendance() {
  const [month, setMonth] = useState(currentMonth());
  const [loaded, setLoaded] = useState(null);
  const records = loaded?.month === month ? loaded.records : null;
  const [todayInfo, setTodayInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([api(`/attendance?month=${month}`), api('/attendance/today')])
      .then(([monthRes, todayRes]) => {
        if (!active) return;
        setLoaded({ month, records: monthRes.records });
        setTodayInfo(todayRes);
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

  const summary = useMemo(() => {
    const counts = { Present: 0, WFH: 0, 'Half Day': 0, Leave: 0, Absent: 0, lateCount: 0, overtime: 0 };
    for (const record of records || []) {
      counts[record.status] = (counts[record.status] || 0) + 1;
      if (record.late) counts.lateCount += 1;
      counts.overtime += Number(record.overtime_minutes) || 0;
    }
    return counts;
  }, [records]);

  const sorted = useMemo(
    () => [...(records || [])].sort((a, b) => (a.date < b.date ? 1 : -1)),
    [records]
  );

  function handleTodayUpdated(record) {
    setTodayInfo((prev) => ({ ...(prev || { date: todayStr() }), record }));
    setReloadKey((n) => n + 1);
  }

  const isFirstLoad = (!records || !todayInfo) && !error;
  const hasRecords = (records || []).length > 0;

  return (
    <>
      <PageHeader
        title="My attendance"
        subtitle="Check in, check out and review your monthly attendance."
        actions={<MonthPicker month={month} onChange={setMonth} label="Attendance month" />}
      />

      {error && (!records || !todayInfo) ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : isFirstLoad ? (
        <LoadingBlock label="Loading your attendance" />
      ) : (
        <>
          {error ? <Alert>{error}</Alert> : null}
          <div className="dash-grid" style={{ marginBottom: 16 }}>
            <div className="col-5">
              <CheckInCard
                date={todayInfo?.date || todayStr()}
                record={todayInfo?.record || null}
                onUpdated={handleTodayUpdated}
              />
            </div>
            <section className="panel col-7" aria-labelledby="my-att-summary">
              <div className="panel-head">
                <h2 id="my-att-summary">This month at a glance</h2>
                <span className="panel-caption">{formatMonth(month)}</span>
              </div>
              <div className="panel-body">
                <ul className="stat-list">
                  {STATUSES.map((status) => (
                    <li key={status} className="stat-item">
                      <span className="stat-value">{summary[status] || 0}</span>
                      <span className="stat-label">{status}</span>
                    </li>
                  ))}
                  <li className="stat-item">
                    <span className="stat-value">{summary.lateCount}</span>
                    <span className="stat-label">Late days</span>
                  </li>
                  <li className="stat-item">
                    <span className="stat-value">{formatMinutes(summary.overtime)}</span>
                    <span className="stat-label">Overtime</span>
                  </li>
                </ul>
                <p className="field-hint" style={{ marginTop: 12 }}>
                  Late after {workRuleOn(todayStr()).late_after} and overtime after {workRuleOn(todayStr()).overtime_after} are counted per marked day.
                </p>
              </div>
            </section>
          </div>

          <section className="panel" aria-labelledby="my-att-records">
            <div className="panel-head">
              <h2 id="my-att-records">Daily records</h2>
              <span className="panel-caption">
                {loading ? 'Updating…' : `${sorted.length} day${sorted.length === 1 ? '' : 's'} marked`}
              </span>
            </div>
            <div className="panel-body flush">
              {!hasRecords ? (
                <EmptyState
                  title={`No attendance recorded for ${formatMonth(month)}`}
                  text="Use the check-in panel above to record today, or pick another month."
                />
              ) : (
                <div className="table-scroll">
                  <CardTable>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Status</th>
                        <th>Check in</th>
                        <th>Check out</th>
                        <th>Flags</th>
                        <th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sorted.map((record) => (
                        <tr key={record.id}>
                          <td className="nowrap">
                            {formatDate(record.date)}
                            <span className="entity-meta block">{formatLongWeekday(record.date)}</span>
                          </td>
                          <td>
                            <StatusBadge status={record.status} />
                          </td>
                          <td className="nowrap">{record.check_in || '—'}</td>
                          <td className="nowrap">{record.check_out || '—'}</td>
                          <td className="nowrap">
                            {record.late ? <Badge tone="amber">Late</Badge> : null}
                            {record.overtime_minutes ? (
                              <span className="flag-ot">OT {formatMinutes(record.overtime_minutes)}</span>
                            ) : null}
                            {!record.late && !record.overtime_minutes ? '—' : null}
                          </td>
                          <td className="reason-cell">{record.notes || '—'}</td>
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
    </>
  );
}
