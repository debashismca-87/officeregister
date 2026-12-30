import { useEffect, useState } from 'react';
import { CalendarOff, Clock, LogIn, LogOut } from 'lucide-react';
import { api } from '../api.js';
import { useToast } from '../toast.jsx';
import { Badge, StatusBadge } from '../ui.jsx';
import { formatElapsed, formatLongDate, isLateTime, minutesSinceTime } from '../format.js';

export default function CheckInCard({ date, record, onUpdated }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());

  const onLeave = record?.status === 'Leave';
  const hasIn = Boolean(record?.check_in);
  const hasOut = Boolean(record?.check_out);
  const late = hasIn && (record?.late ?? isLateTime(record?.check_in));

  useEffect(() => {
    if (!hasIn || hasOut) return undefined;
    const timer = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [hasIn, hasOut, record?.check_in]);

  const elapsed = hasIn && !hasOut ? minutesSinceTime(record.check_in, new Date(nowTick)) : null;

  async function act(kind) {
    setBusy(true);
    try {
      const res = await api(`/attendance/${kind}`, { method: 'POST' });
      onUpdated(res.record);
      toast.success(kind === 'check-in' ? 'Checked in for today.' : 'Checked out for today.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="today-panel-heading">
      <div className="panel-head">
        <h2 id="today-panel-heading">Today</h2>
        <span className="panel-caption">{formatLongDate(date)}</span>
      </div>
      <div className="panel-body">
        {onLeave ? (
          <div className="checkin-leave">
            <CalendarOff size={20} aria-hidden="true" />
            <div>
              <p className="checkin-line">
                <StatusBadge status="Leave" /> <span>Approved leave today</span>
              </p>
              <p className="field-hint">Your leave is approved for today. Attendance is marked automatically.</p>
            </div>
          </div>
        ) : (
          <>
            <div className="checkin-status">
              <span className="checkin-badges">
                <StatusBadge status={record?.status || 'Not marked'} />
                {late ? <Badge tone="amber">Late arrival</Badge> : null}
              </span>
              <div className="checkin-times">
                <span>
                  <LogIn size={14} aria-hidden="true" /> In <strong>{record?.check_in || '—'}</strong>
                </span>
                <span>
                  <LogOut size={14} aria-hidden="true" /> Out <strong>{record?.check_out || '—'}</strong>
                </span>
              </div>
            </div>
            {elapsed !== null ? (
              <p className="checkin-elapsed">
                <Clock size={14} aria-hidden="true" /> Working today · {formatElapsed(elapsed)}
              </p>
            ) : null}
            <div className="checkin-action">
              {!hasIn ? (
                <button type="button" className="btn btn-primary" onClick={() => act('check-in')} disabled={busy}>
                  <Clock size={16} aria-hidden="true" /> {busy ? 'Checking in…' : 'Check in'}
                </button>
              ) : !hasOut ? (
                <button type="button" className="btn btn-primary" onClick={() => act('check-out')} disabled={busy}>
                  <Clock size={16} aria-hidden="true" /> {busy ? 'Checking out…' : 'Check out'}
                </button>
              ) : (
                <p className="field-hint">Attendance is complete for today.</p>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
