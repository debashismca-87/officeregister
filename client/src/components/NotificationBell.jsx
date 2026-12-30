import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import { api } from '../api.js';
import { Badge, EmptyState, Modal } from '../ui.jsx';
import { formatRelativeStamp, formatStamp, toneFor } from '../format.js';
import { useToast } from '../toast.jsx';

const TYPE_LABELS = { leave: 'Leave', payroll: 'Payroll', onboarding: 'Onboarding', system: 'System' };
const TYPE_TONES = { leave: 'amber', payroll: 'green', onboarding: 'blue', system: 'neutral' };

export default function NotificationBell() {
  const navigate = useNavigate();
  const toast = useToast();
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api('/notifications');
      setItems(res.notifications);
      setUnread(res.unreadCount);
    } catch {
      // ignore background refresh failures
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  async function openPanel() {
    setOpen(true);
    setLoading(true);
    await load();
    setLoading(false);
  }

  async function markAllRead() {
    try {
      await api('/notifications/read-all', { method: 'POST' });
      setItems((prev) => prev.map((n) => ({ ...n, read: 1 })));
      setUnread(0);
    } catch (err) {
      toast.error(err.message);
    }
  }

  async function openItem(item) {
    if (!item.read) {
      try {
        const res = await api(`/notifications/${item.id}/read`, { method: 'PATCH' });
        setUnread(res.unreadCount);
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read: 1 } : n)));
      } catch {
        // ignore, still navigate
      }
    }
    setOpen(false);
    if (item.link) navigate(item.link);
  }

  return (
    <>
      <button
        type="button"
        className="bell-btn"
        onClick={openPanel}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        title="Notifications"
      >
        <Bell size={18} strokeWidth={1.8} aria-hidden="true" />
        {unread > 0 ? <span className="bell-count">{unread > 9 ? '9+' : unread}</span> : null}
      </button>

      <Modal
        open={open}
        title="Notifications"
        onClose={() => setOpen(false)}
        size="md"
        footer={
          items.some((n) => !n.read) ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={markAllRead}>
              <CheckCheck size={14} aria-hidden="true" /> Mark all as read
            </button>
          ) : null
        }
      >
        {loading && items.length === 0 ? (
          <div className="state-block state-block-inline" role="status">
            <span className="spinner" aria-hidden="true" />
            <p>Loading notifications</p>
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title="No notifications yet"
            text="Leave decisions, payroll updates and onboarding alerts will appear here."
          />
        ) : (
          <ul className="notif-list">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`notif-item${item.read ? '' : ' unread'}`}
                  onClick={() => openItem(item)}
                >
                  <span className="notif-dot" aria-hidden="true" />
                  <span className="notif-main">
                    <span className="notif-title-row">
                      <span className="notif-title">{item.title}</span>
                      <Badge tone={TYPE_TONES[item.type] || TYPE_TONES.system}>
                        {TYPE_LABELS[item.type] || 'Update'}
                      </Badge>
                    </span>
                    {item.body ? <span className="notif-body">{item.body}</span> : null}
                    <span className="notif-time" title={formatStamp(item.created_at)}>
                      {formatRelativeStamp(item.created_at)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}

export { toneFor };
