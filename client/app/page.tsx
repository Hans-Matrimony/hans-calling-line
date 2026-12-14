'use client';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { Me } from '../lib/useDialer';
import Login from '../components/Login';
import CrmWorkspace from '../components/CrmWorkspace';
import Console from '../components/Console';
import Admin from '../components/admin/Admin';

export default function Home() {
  const [me, setMe] = useState<Me | null | undefined>(undefined); // undefined = still checking
  const [executiveOnly, setExecutiveOnly] = useState(false);
  const load = () => api<Me>('/api/me').then(setMe).catch(() => setMe(null));
  useEffect(() => {
    // The Android IVR app temporarily omits admin screens. Browser/CRM access stays unchanged.
    setExecutiveOnly(/(?:^|\s)EazybeIVRExecutive\/1(?:\s|$)/.test(navigator.userAgent));
    load();
  }, []);

  if (me === undefined) return <main className="center"><p className="muted">Loading...</p></main>;
  if (!me) return <Login onDone={load} />;
  const onLogout = () => { api('/api/logout', { method: 'POST' }).finally(() => { if (me.storage === 'crm') window.location.reload(); else setMe(null); }); };
  // Remove this mobile-only branch to restore the admin dashboard in the app.
  // Admin accounts already cannot place executive calls; keep the existing backend permissions.
  if (executiveOnly && me.role === 'admin') return <main className="center"><section className="login" aria-label="Executive sign in">
    <div className="brand"><span className="brand-name">Hans</span><span className="brand-sub">dialer</span></div>
    <h1>Executive calling</h1>
    <p>Sign in with your executive account to open the dialer.</p>
    <button className="btn btn-blue btn-lg" onClick={onLogout}>Switch account</button>
  </section></main>;
  if (me.storage === 'crm') return <CrmWorkspace me={me} onLogout={onLogout} />;
  if (me.role === 'admin') return <Admin me={me} onLogout={onLogout} />; // marketing@: dashboard only, no handset
  return <Console me={me} onLogout={onLogout} />;
}
