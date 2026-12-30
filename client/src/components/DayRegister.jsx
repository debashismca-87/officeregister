import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Avatar, StatusBadge } from '../ui.jsx';
import { addDaysStr, formatLongDate, isEmployedOn, todayStr } from '../format.js';

/** Phones only: everyone's attendance for one day, instead of the month grid. */
export default function DayRegister({ date, onDate, employees, recordMap, loading, onPick }) {
  const today = todayStr();
  const people = employees.filter((emp) => date >= emp.joining_date && isEmployedOn(emp, date));
  return (
    <div className="day-register">
      <div className="day-nav" role="group" aria-label="Day navigation">
        <button
          type="button"
          className="btn btn-secondary btn-icon"
          onClick={() => onDate(addDaysStr(date, -1))}
          aria-label="Previous day"
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <strong aria-live="polite">{date === today ? 'Today, ' : ''}{formatLongDate(date)}</strong>
        <button
          type="button"
          className="btn btn-secondary btn-icon"
          onClick={() => onDate(addDaysStr(date, 1))}
          disabled={date >= today}
          aria-label="Next day"
        >
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      {people.length === 0 ? <p className="day-empty">Nobody was employed on this day.</p> : null}
      <ul className="panel day-list">
        {people.map((emp) => {
          const record = recordMap.get(`${emp.id}|${date}`) || null;
          const times = [record?.check_in && `In ${record.check_in}`, record?.check_out && `Out ${record.check_out}`, record?.late && 'Late']
            .filter(Boolean)
            .join(' · ');
          return (
            <li key={emp.id}>
              <button
                type="button"
                className="day-row"
                disabled={loading || date > today}
                onClick={() => onPick({ employee: emp, date, record })}
              >
                <Avatar
                  first={emp.first_name}
                  last={emp.last_name}
                  deptCode={emp.department_code}
                  photoOf={emp.has_photo ? emp.id : null}
                />
                <span className="day-row-text">
                  <span className="day-row-name">
                    {emp.first_name} {emp.last_name}
                  </span>
                  <span className="entity-meta">{times || emp.employee_code}</span>
                </span>
                {record ? <StatusBadge status={record.status} /> : <span className="day-unmarked">Not marked</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
