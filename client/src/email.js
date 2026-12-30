import { useEffect, useState } from 'react';
import { api } from './api.js';

/** Whether the portal can send email: decides if password links and invitations are offered. */
export function useEmailEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    api('/auth/options')
      .then((data) => {
        if (active) setEnabled(Boolean(data.email));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  return enabled;
}
