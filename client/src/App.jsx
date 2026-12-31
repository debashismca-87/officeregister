import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import { ToastProvider } from './toast.jsx';
import Layout from './components/Layout.jsx';
import Login from './pages/Login.jsx';
import { ForgotPassword, ResetPassword } from './pages/PasswordReset.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Employees from './pages/Employees.jsx';
import EmployeeForm from './pages/EmployeeForm.jsx';
import EmployeeDetail from './pages/EmployeeDetail.jsx';
import Departments from './pages/Departments.jsx';
import Attendance from './pages/Attendance.jsx';
import Leave from './pages/Leave.jsx';
import Payroll from './pages/Payroll.jsx';
import Reports from './pages/Reports.jsx';
import Users from './pages/Users.jsx';
import Profile from './pages/Profile.jsx';
import Holidays from './pages/Holidays.jsx';
import Onboarding from './pages/Onboarding.jsx';
import Settings from './pages/Settings.jsx';

function FullPageLoading() {
  return (
    <div className="boot-screen">
      <span className="spinner" aria-hidden="true" />
      <span>Loading your workspace</span>
    </div>
  );
}

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullPageLoading />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (user.mustChangePassword && location.pathname !== '/profile') {
    return <Navigate to="/profile" replace state={{ mustChangePassword: true }} />;
  }
  // Resigned employees keep a one-month read-only window for payslips and documents only.
  if (user.employmentAccess === 'alumni' && location.pathname !== '/payroll' && location.pathname !== '/profile') {
    return <Navigate to="/payroll" replace />;
  }
  return children;
}

function RoleGate({ roles, children }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  return children;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route
              element={
                <RequireAuth>
                  <Layout />
                </RequireAuth>
              }
            >
              <Route path="/" element={<Navigate to="/dashboard" replace />} />
              <Route path="/dashboard" element={<Dashboard />} />
              <Route
                path="/employees"
                element={
                  <RoleGate roles={['admin', 'hr']}>
                    <Employees />
                  </RoleGate>
                }
              />
              <Route
                path="/employees/new"
                element={
                  <RoleGate roles={['admin', 'hr']}>
                    <EmployeeForm mode="create" />
                  </RoleGate>
                }
              />
              <Route
                path="/employees/:id"
                element={
                  <RoleGate roles={['admin', 'hr']}>
                    <EmployeeDetail />
                  </RoleGate>
                }
              />
              <Route
                path="/employees/:id/edit"
                element={
                  <RoleGate roles={['admin', 'hr']}>
                    <EmployeeForm mode="edit" />
                  </RoleGate>
                }
              />
              <Route
                path="/onboarding"
                element={
                  <RoleGate roles={['admin', 'hr']}>
                    <Onboarding />
                  </RoleGate>
                }
              />
              <Route
                path="/departments"
                element={
                  <RoleGate roles={['admin', 'hr']}>
                    <Departments />
                  </RoleGate>
                }
              />
              <Route path="/attendance" element={<Attendance />} />
              <Route path="/leave" element={<Leave />} />
              <Route
                path="/holidays"
                element={
                  <RoleGate roles={['admin', 'hr']}>
                    <Holidays />
                  </RoleGate>
                }
              />
              <Route path="/payroll" element={<Payroll />} />
              <Route
                path="/reports"
                element={
                  <RoleGate roles={['admin', 'hr']}>
                    <Reports />
                  </RoleGate>
                }
              />
              <Route
                path="/users"
                element={
                  <RoleGate roles={['admin']}>
                    <Users />
                  </RoleGate>
                }
              />
              <Route path="/settings" element={<Settings />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Route>
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
