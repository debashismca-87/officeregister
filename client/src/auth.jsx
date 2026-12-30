import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import { forgetPhotos } from './photos.js';
import { ErrorBlock } from './ui.jsx';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [employee, setEmployee] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const loadMe = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setEmployee(null);
      setLoading(false);
      return;
    }
    try {
      const data = await api('/auth/me');
      setUser(data.user);
      setEmployee(data.employee ?? null);
      setLoadError('');
    } catch (err) {
      // A rejected session (401) is signed out by the listener below. Anything else is a passing
      // failure, so whoever is signed in stays signed in.
      if (err.status !== 401) setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setEmployee(null);
    };
    window.addEventListener('ce:unauthorized', onUnauthorized);
    return () => window.removeEventListener('ce:unauthorized', onUnauthorized);
  }, []);

  // Never show one person photos that were loaded for another.
  useEffect(() => forgetPhotos, [user?.id]);

  const login = useCallback(async (email, password) => {
    const data = await api('/auth/login', { method: 'POST', body: { email, password } });
    setToken(data.token);
    setUser(data.user);
    try {
      const me = await api('/auth/me');
      setEmployee(me.employee ?? null);
    } catch {
      setEmployee(null);
    }
    return data.user;
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setEmployee(null);
  }, []);

  const value = useMemo(
    () => ({ user, employee, loading, login, logout, refresh: loadMe }),
    [user, employee, loading, login, logout, loadMe]
  );

  if (loadError && !user && getToken()) {
    return (
      <div className="boot-screen">
        <ErrorBlock message={loadError} onRetry={loadMe} />
      </div>
    );
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
