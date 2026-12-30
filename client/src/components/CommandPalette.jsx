import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Modal } from '../ui.jsx';

export default function CommandPalette({ navItems }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [employees, setEmployees] = useState([]);
  const [employeesLoaded, setEmployeesLoaded] = useState(false);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelected(0);
    if (user.role !== 'employee' && !employeesLoaded) {
      api('/employees')
        .then((res) => {
          setEmployees(
            res.items.map((emp) => ({
              id: `employee-${emp.id}`,
              label: `${emp.first_name} ${emp.last_name}`,
              sub: `${emp.employee_code} · ${emp.designation}${emp.department_name ? ` · ${emp.department_name}` : ''}`,
              to: `/employees/${emp.id}`
            }))
          );
          setEmployeesLoaded(true);
        })
        .catch(() => {});
    }
  }, [open, user.role, employeesLoaded]);

  const items = useMemo(() => {
    const pages = navItems.map((item) => ({
      id: item.to,
      label: item.label,
      sub: 'Page',
      to: item.to
    }));
    const quick = [];
    if (user.role !== 'employee') {
      quick.push({ id: 'add-employee', label: 'Add employee', sub: 'Action', to: '/employees/new' });
      quick.push({ id: 'open-onboarding', label: 'Onboarding checklist', sub: 'Action', to: '/onboarding' });
    }
    const all = [...pages, ...quick, ...(user.role !== 'employee' ? employees : [])];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 8);
    return all
      .filter((item) => item.label.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q))
      .slice(0, 8);
  }, [navItems, employees, query, user.role]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  function go(item) {
    if (!item) return;
    setOpen(false);
    navigate(item.to);
  }

  function onKeyDown(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((value) => Math.min(items.length - 1, value + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((value) => Math.max(0, value - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(items[selected]);
    }
  }

  return (
    <Modal open={open} title="Quick jump" onClose={() => setOpen(false)} size="md">
      <div className="palette-search">
        <Search size={16} aria-hidden="true" />
        <input
          className="input palette-input"
          placeholder="Search pages and employees"
          aria-label="Search pages and employees"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
          autoFocus
        />
      </div>
      {items.length === 0 ? (
        <p className="field-hint">No matches. Try a page name, an action or an employee.</p>
      ) : (
        <ul className="palette-list" role="listbox" aria-label="Quick jump results">
          {items.map((item, index) => (
            <li key={item.id} role="option" aria-selected={index === selected}>
              <button
                type="button"
                className={`palette-item${index === selected ? ' active' : ''}`}
                onClick={() => go(item)}
                onMouseEnter={() => setSelected(index)}
              >
                <span className="palette-label">{item.label}</span>
                <span className="palette-sub">{item.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="field-hint">Press Ctrl + K anywhere to open quick jump.</p>
    </Modal>
  );
}
