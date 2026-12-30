import { formatDate, formatDayNumber, formatWeekday, shortMonthName } from '../format.js';

export function DepartmentBars({ data }) {
  if (!data.length) return null;
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <ul className="dept-bars">
      {data.map((dept) => (
        <li key={dept.code} className="dept-bar-row">
          <span className="dept-bar-label">{dept.name}</span>
          <div className="dept-bar-track">
            <div
              className={`dept-bar-fill dept-${dept.code}`}
              style={{ width: `${dept.count === 0 ? 0 : Math.max(4, (dept.count / max) * 100)}%` }}
            />
          </div>
          <span className="dept-bar-count">{dept.count}</span>
        </li>
      ))}
    </ul>
  );
}

const SEGMENTS = [
  { key: 'Present', label: 'Present', cls: 'seg-present' },
  { key: 'WFH', label: 'WFH', cls: 'seg-wfh' },
  { key: 'Half Day', label: 'Half day', cls: 'seg-half' },
  { key: 'Leave', label: 'Leave', cls: 'seg-leave' },
  { key: 'Absent', label: 'Absent', cls: 'seg-absent' }
];

export function AttendanceLegend() {
  return (
    <ul className="legend" aria-label="Chart legend">
      {SEGMENTS.map((seg) => (
        <li key={seg.key}>
          <span className={`legend-swatch ${seg.cls}`} aria-hidden="true" />
          {seg.label}
        </li>
      ))}
    </ul>
  );
}

export function AttendanceTrend({ days }) {
  if (!days || !days.length) return null;
  const max = Math.max(1, ...days.map((d) => d.marked));
  return (
    <div className="trend">
      <div className="trend-bars" role="img" aria-label="Daily attendance counts for the last seven working days">
        {days.map((day) => {
          const summary = `Present ${day.Present}, WFH ${day.WFH}, Half day ${day['Half Day']}, Leave ${day.Leave}, Absent ${day.Absent}`;
          return (
            <div key={day.date} className="trend-col" title={`${formatDate(day.date)}: ${summary}`}>
              <span className="trend-count">{day.marked || '0'}</span>
              <div className="trend-track">
                <div
                  className="trend-stack"
                  style={{ height: `${day.marked === 0 ? 2 : Math.max(6, (day.marked / max) * 100)}%` }}
                >
                  {SEGMENTS.map((seg) =>
                    day[seg.key] > 0 ? (
                      <span
                        key={seg.key}
                        className={`trend-seg ${seg.cls}`}
                        style={{ flexGrow: day[seg.key] }}
                        title={`${seg.label}: ${day[seg.key]}`}
                      />
                    ) : null
                  )}
                </div>
              </div>
              <span className="trend-label">
                {formatWeekday(day.date)}
                <span>{formatDayNumber(day.date)}</span>
              </span>
            </div>
          );
        })}
      </div>
      <AttendanceLegend />
    </div>
  );
}

/**
 * Twelve-month bar chart. Each item provides { month: 'YYYY-MM', [valueKey]: number }.
 */
export function MonthlyBars({ data, valueKey, formatValue = (v) => String(v), ariaLabel, tone = 'accent' }) {
  if (!data || data.length === 0) return null;
  const max = Math.max(1, ...data.map((item) => Number(item[valueKey]) || 0));
  const hasAny = data.some((item) => Number(item[valueKey]) > 0);
  if (!hasAny) {
    return <p className="chart-empty">No data recorded in the last 12 months yet.</p>;
  }
  return (
    <div className="month-bars" role="img" aria-label={ariaLabel}>
      {data.map((item, index) => {
        const value = Number(item[valueKey]) || 0;
        const showYear = index === 0 || item.month.endsWith('-01');
        const label = `${shortMonthName(item.month)}${showYear ? ` ’${item.month.slice(2, 4)}` : ''}`;
        return (
          <div key={item.month} className="month-bar-col" title={`${item.month}: ${formatValue(value)}`}>
            <div className="month-bar-track">
              <div
                className={`month-bar-fill month-bar-${tone}`}
                style={{ height: `${value === 0 ? 0 : Math.max(5, (value / max) * 100)}%` }}
              />
            </div>
            <span className="month-bar-label">{label}</span>
          </div>
        );
      })}
    </div>
  );
}
