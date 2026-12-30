import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import MonthPicker from './MonthPicker.jsx';
import { EmptyState, ErrorBlock, LoadingBlock } from '../ui.jsx';
import {
  addDaysStr,
  currentMonth,
  formatLongDate,
  formatWeekday,
  shortMonthName,
  toLocalDate,
  todayStr
} from '../format.js';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function buildGrid(month) {
  const first = toLocalDate(`${month}-01`);
  const offset = (first.getDay() + 6) % 7;
  const start = addDaysStr(`${month}-01`, -offset);
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const date = addDaysStr(start, i);
    cells.push({
      date,
      inMonth: date.slice(0, 7) === month,
      weekend: [0, 6].includes(toLocalDate(date).getDay()),
      isToday: date === todayStr()
    });
  }
  return cells;
}

export default function LeaveCalendar() {
  const [month, setMonth] = useState(currentMonth());
  const [leaves, setLeaves] = useState(null);
  const [holidays, setHolidays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([api('/leaves'), api('/holidays')])
      .then(([leavesRes, holidaysRes]) => {
        if (!active) return;
        setLeaves(leavesRes.items.filter((l) => l.status === 'Approved' || l.status === 'Pending'));
        setHolidays(holidaysRes.holidays);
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

  const holidaysByDate = useMemo(() => new Map(holidays.map((h) => [h.date, h])), [holidays]);
  const cells = useMemo(() => buildGrid(month), [month]);

  const monthIsEmpty = !cells.some(
    (cell) =>
      cell.inMonth &&
      (holidaysByDate.has(cell.date) ||
        (leaves || []).some((leave) => leave.start_date <= cell.date && leave.end_date >= cell.date))
  );

  if (error && !leaves) return <ErrorBlock message={error} onRetry={() => setReloadKey((n) => n + 1)} />;
  if (loading && !leaves) return <LoadingBlock label="Loading leave calendar" />;

  return (
    <>
      <div className="report-toolbar">
        <MonthPicker month={month} onChange={setMonth} label="Calendar month" />
        <span className="panel-caption">
          Approved and pending leave for {shortMonthName(month)} {month.slice(0, 4)}, with company holidays.
        </span>
      </div>

      <div className="panel calendar-panel">
        <div className="calendar-grid" role="grid" aria-label={`Leave calendar for ${month}`}>
          {WEEKDAYS.map((day) => (
            <div key={day} className="cal-weekday" role="columnheader">
              {day}
            </div>
          ))}
          {cells.map((cell) => {
            const holiday = holidaysByDate.get(cell.date);
            const dayLeaves = (leaves || []).filter(
              (leave) => leave.start_date <= cell.date && leave.end_date >= cell.date
            );
            return (
              <div
                key={cell.date}
                role="gridcell"
                className={`cal-cell${cell.inMonth ? '' : ' is-out'}${cell.weekend ? ' is-weekend' : ''}${
                  cell.isToday ? ' is-today' : ''
                }${holiday ? ' is-holiday' : ''}${holiday || dayLeaves.length || cell.isToday ? '' : ' is-empty'}`}
                aria-label={`${formatLongDate(cell.date)}${holiday ? `, ${holiday.name}` : ''}`}
              >
                <div className="cal-cell-head">
                  <span className="cal-day-num">{Number(cell.date.slice(8))}</span>
                  <span className="cal-day-name phone-only">{formatWeekday(cell.date)}</span>
                  {cell.isToday ? <span className="cal-today-tag">Today</span> : null}
                </div>
                {holiday ? (
                  <span className="cal-holiday" title={`${holiday.name} (${holiday.type})`}>
                    {holiday.name}
                  </span>
                ) : null}
                <div className="cal-leaves">
                  {dayLeaves.map((leave, index) => (
                    <span
                      key={`${leave.id}-${cell.date}`}
                      className={`cal-chip cal-chip-${leave.status === 'Approved' ? 'approved' : 'pending'}${
                        leave.half_day ? ' cal-chip-half' : ''
                      }${index > 3 ? ' phone-only' : ''}`}
                      title={`${leave.first_name} ${leave.last_name} · ${leave.leave_type} leave${
                        leave.half_day ? ' (half day)' : ''
                      } · ${leave.status}`}
                    >
                      {leave.first_name} {leave.last_name.charAt(0)}.
                      {leave.half_day ? ' ½' : ''}
                    </span>
                  ))}
                  {dayLeaves.length > 4 ? (
                    <span className="cal-more not-phone" title={`${dayLeaves.length - 4} more`}>
                      +{dayLeaves.length - 4} more
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        {monthIsEmpty ? <p className="day-empty phone-only">No leave or holidays this month.</p> : null}

        <div className="calendar-legend">
          <span>
            <span className="legend-swatch cal-swatch-approved" aria-hidden="true" /> Approved leave
          </span>
          <span>
            <span className="legend-swatch cal-swatch-pending" aria-hidden="true" /> Pending leave
          </span>
          <span>
            <span className="legend-swatch cal-swatch-holiday" aria-hidden="true" /> Company holiday
          </span>
        </div>
      </div>

      {leaves && leaves.length === 0 ? (
        <div className="panel" style={{ marginTop: 16 }}>
          <EmptyState
            title="No leave recorded yet"
            text="Approved and pending leave requests will show up on the calendar once employees apply."
          />
        </div>
      ) : null}
    </>
  );
}
