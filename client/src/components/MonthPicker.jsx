import { ChevronLeft, ChevronRight } from 'lucide-react';

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function MonthPicker({ month, onChange, label = 'Month' }) {
  return (
    <div className="month-picker" role="group" aria-label="Month navigation">
      <button
        type="button"
        className="btn btn-secondary btn-icon"
        onClick={() => onChange(shiftMonth(month, -1))}
        aria-label="Previous month"
      >
        <ChevronLeft size={16} aria-hidden="true" />
      </button>
      <input
        type="month"
        className="input month-input"
        value={month}
        onChange={(event) => {
          if (event.target.value) onChange(event.target.value);
        }}
        aria-label={label}
      />
      <button
        type="button"
        className="btn btn-secondary btn-icon"
        onClick={() => onChange(shiftMonth(month, 1))}
        aria-label="Next month"
      >
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
