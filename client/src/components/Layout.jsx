import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, Link } from 'react-router-dom';
import {
  BarChart3,
  Building2,
  CalendarCheck,
  CalendarDays,
  CalendarOff,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings as SettingsIcon,
  ShieldCheck,
  UserRound,
  Users as UsersIcon,
  Wallet,
  X
} from 'lucide-react';
import { useAuth } from '../auth.jsx';
import { Avatar } from '../ui.jsx';
import { roleLabel } from '../format.js';
import NotificationBell from './NotificationBell.jsx';
import CommandPalette from './CommandPalette.jsx';

function buildNav({ role, employmentAccess, isOwner }) {
  // N6: exited staff (any prior role) only see Payslips and Profile.
  if (employmentAccess === 'alumni') {
    return [
      { to: '/payroll', label: 'Payslips', icon: Wallet },
      { to: '/profile', label: 'Profile', icon: UserRound }
    ];
  }
  if (role === 'employee') {
    return [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/attendance', label: 'My attendance', icon: CalendarCheck },
      { to: '/leave', label: 'Leave', icon: CalendarOff },
      { to: '/payroll', label: 'Payslips', icon: Wallet },
      { to: '/profile', label: 'Profile', icon: UserRound }
    ];
  }
  const items = [
    { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/employees', label: 'Employees', icon: UsersIcon },
    { to: '/onboarding', label: 'Onboarding', icon: ClipboardList },
    { to: '/departments', label: 'Departments', icon: Building2 },
    { to: '/attendance', label: 'Attendance', icon: CalendarCheck },
    { to: '/leave', label: 'Leave', icon: CalendarOff },
    { to: '/holidays', label: 'Holidays', icon: CalendarDays },
    { to: '/payroll', label: 'Payroll', icon: Wallet },
    { to: '/reports', label: 'Reports', icon: BarChart3 }
  ];
  if (role === 'admin') {
    items.push({ to: '/users', label: 'Portal users', icon: ShieldCheck });
  }
  if (isOwner) items.push({ to: '/settings', label: 'Settings', icon: SettingsIcon });
  items.push({ to: '/profile', label: 'Profile', icon: UserRound });
  return items;
}

/** The bar at the bottom of a phone: the pages used every day, and the full menu when there are more. */
const BAR_PATHS = ['/dashboard', '/employees', '/attendance', '/leave'];
const BAR_LABELS = { '/dashboard': 'Home', '/attendance': 'Attendance' };

export default function Layout() {
  const { user, employee, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const isAlumni = user.employmentAccess === 'alumni';
  const navItems = buildNav(user);
  const barItems = navItems.length > 5 ? navItems.filter((item) => BAR_PATHS.includes(item.to)) : navItems;
  const firstName = employee?.first_name || user.name.split(' ')[0];
  const lastName = employee?.last_name || user.name.split(' ').slice(1).join(' ');
  const displayName = employee ? `${employee.first_name} ${employee.last_name}` : user.name;
  const deptCode = employee?.department_code || null;
  const photo = employee?.photo || null;

  function handleSignOut() {
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <div className="app-shell">
        <aside className={`sidebar${open ? ' open' : ''}`} aria-label="Sidebar">
          <div className="sidebar-head">
            <Link to="/dashboard" className="brand" aria-label="Chakraborty Enterprise, go to dashboard">
              <span className="brand-mark" aria-hidden="true">
                CE
              </span>
              <span className="brand-text">
                <span className="brand-name">Chakraborty Enterprise</span>
                <span className="brand-sub">Employee portal</span>
              </span>
            </Link>
            <div className="sidebar-head-actions">
              {!isAlumni ? <NotificationBell /> : null}
              <button
                type="button"
                className="btn btn-ghost btn-icon sidebar-close"
                onClick={() => setOpen(false)}
                aria-label="Close navigation"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </div>

          <nav className="nav" aria-label="Main navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/dashboard'}
                  className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                >
                  <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="sidebar-foot">
            <div className="sidebar-user">
              <Avatar first={firstName} last={lastName} deptCode={deptCode} photo={photo} />
              <div className="sidebar-user-text">
                <div className="sidebar-user-name">{displayName}</div>
                <div className="sidebar-user-role">{roleLabel(user.role)}</div>
              </div>
            </div>
            <button type="button" className="btn-signout" onClick={handleSignOut}>
              <LogOut size={15} aria-hidden="true" /> Sign out
            </button>
          </div>
        </aside>

        {open ? <div className="sidebar-overlay" onClick={() => setOpen(false)} aria-hidden="true" /> : null}

        <div className="app-main">
          <header className="mobile-bar">
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => setOpen(true)}
              aria-label="Open navigation"
              aria-expanded={open}
            >
              <Menu size={20} aria-hidden="true" />
            </button>
            <span className="mobile-brand">Chakraborty Enterprise</span>
            {!isAlumni ? <NotificationBell /> : null}
            <Link to="/profile" className="mobile-avatar" aria-label="My profile">
              <Avatar first={firstName} last={lastName} deptCode={deptCode} photo={photo} size="sm" />
            </Link>
          </header>
          <main id="main-content" className="content">
            <Outlet />
          </main>
        </div>
      </div>

      <nav className="bottom-nav" aria-label="Quick navigation">
        {barItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink key={item.to} to={item.to} className={({ isActive }) => `bottom-item${isActive ? ' active' : ''}`}>
              <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
              <span>{BAR_LABELS[item.to] || item.label}</span>
            </NavLink>
          );
        })}
        {barItems.length < navItems.length ? (
          <button type="button" className="bottom-item" onClick={() => setOpen(true)} aria-expanded={open}>
            <Menu size={20} strokeWidth={1.8} aria-hidden="true" />
            <span>More</span>
          </button>
        ) : null}
      </nav>

      <CommandPalette navItems={navItems} />
    </>
  );
}
