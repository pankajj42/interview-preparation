'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import CloseRounded from '@mui/icons-material/CloseRounded';
import CloudDoneRounded from '@mui/icons-material/CloudDoneRounded';
import CloudOffRounded from '@mui/icons-material/CloudOffRounded';
import CloudSyncRounded from '@mui/icons-material/CloudSyncRounded';
import ErrorOutlineRounded from '@mui/icons-material/ErrorOutlineRounded';
import LoginRounded from '@mui/icons-material/LoginRounded';
import SaveRounded from '@mui/icons-material/SaveRounded';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SyncEngine } from '@/lib/sync';
import { cloudConfigured, getSupabase } from '@/lib/supabase';
import { getMeta, hasData, initStore, logEvent, markAllDirty, setMeta, useSyncStatus } from '@/lib/store';
import { initPrefs, usePref } from '@/lib/prefs';

export interface AuthUser { id: string; email: string; name: string; avatar?: string }
export type AuthStatus = 'unconfigured' | 'loading' | 'signed-out' | 'signed-in';
interface Ctx { status: AuthStatus; user: AuthUser | null; error: string | null; signIn: () => Promise<void>; signOut: () => Promise<void>; promptSignIn: () => void; syncNow: () => Promise<void>; retryNow: () => Promise<void> }
const AuthCtx = createContext<Ctx>({ status: 'loading', user: null, error: null, signIn: async () => {}, signOut: async () => {}, promptSignIn: () => {}, syncNow: async () => {}, retryNow: async () => {} });
export const useAuth = () => useContext(AuthCtx);

const toUser = (u: User): AuthUser => {
  const m = (u.user_metadata ?? {}) as Record<string, unknown>;
  const email = u.email ?? '';
  return { id: u.id, email, name: String(m.full_name ?? m.name ?? email.split('@')[0] ?? 'You'), avatar: (m.avatar_url ?? m.picture) as string | undefined };
};

export function GoogleMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
      <path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-2.9-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatusState] = useState<AuthStatus>(cloudConfigured ? 'loading' : 'unconfigured');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);
  const [ownerPrompt, setOwnerPrompt] = useState<null | { email: string; resolve: (merge: boolean) => void }>(null);
  const engine = useRef<SyncEngine | null>(null);
  const gen = useRef(0);

  useEffect(() => {
    void initPrefs();
    const ready = initStore();                                  // the one local dataset opens first: it is what you see, signed in or not
    const sb = getSupabase();
    if (!sb) return;
    let alive = true;
    const attach = async (session: Session | null) => {
      const my = ++gen.current;
      const u = session?.user;
      if (!u) {                                                 // signed out: just stop syncing. Nothing is removed from this browser.
        if (engine.current) logEvent('Signed out: your progress stays on this device');
        engine.current?.stop(); engine.current = null;
        setUser(null); setStatusState('signed-out');
        return;
      }
      if (engine.current?.userId === u.id) { setUser(toUser(u)); return; }
      engine.current?.stop(); engine.current = null;
      setUser(toUser(u)); setStatusState('signed-in');
      await ready;
      if (!alive || my !== gen.current) return;
      const owner = await getMeta<string>('owner');            // which account this browser's data was last synced with
      if (owner && owner !== u.id && hasData()) {              // a different account on a browser that holds someone else's synced progress: ask first
        const merge = await new Promise<boolean>((resolve) => setOwnerPrompt({ email: u.email ?? 'this account', resolve }));
        setOwnerPrompt(null);
        if (!alive || my !== gen.current) return;
        if (!merge) { await sb.auth.signOut(); return; }
      }
      if (owner !== u.id) {                                     // first sync with this account: queue everything here; the newer side wins field by field
        await setMeta('owner', u.id);
        const n = markAllDirty();
        logEvent(`Signed in: ${n} item${n === 1 ? '' : 's'} on this device will be merged with your account`);
      } else logEvent('Signed in');
      const e = new SyncEngine(sb, u.id); engine.current = e;
      void e.start();
    };
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
      setTimeout(() => void attach(session), 0);                // never call Supabase from inside this callback
    });
    return () => { alive = false; data.subscription.unsubscribe(); engine.current?.stop(); engine.current = null; };
  }, []);

  const signIn = useCallback(async () => {
    const sb = getSupabase();
    if (!sb) { setDialog(true); return; }
    setError(null);
    const { error: e } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.href.split('#')[0] } });
    if (e) setError(e.message);
  }, []);
  const signOut = useCallback(async () => { await engine.current?.flushNow(); await getSupabase()?.auth.signOut(); }, []);
  const syncNow = useCallback(async () => { await engine.current?.syncNow(); }, []);
  const retryNow = useCallback(async () => { await engine.current?.retryNow(); }, []);
  const promptSignIn = useCallback(() => setDialog(true), []);
  const value = useMemo(() => ({ status, user, error, signIn, signOut, promptSignIn, syncNow, retryNow }), [status, user, error, signIn, signOut, promptSignIn, syncNow, retryNow]);

  return (
    <AuthCtx.Provider value={value}>
      {children}
      <Dialog open={dialog} onClose={() => setDialog(false)} fullWidth maxWidth="xs" slotProps={{ paper: { sx: { backgroundImage: 'none', borderRadius: '16px' } } }}>
        {status === 'unconfigured' ? <>
          <DialogTitle sx={{ fontWeight: 600 }}>Cloud sync is not set up yet</DialogTitle>
          <DialogContent><p className="text-[14px] text-muted">Everything you do is already saved on this device. To sync across devices, add your Supabase URL and publishable key to <code className="mono">.env.local</code>, run <code className="mono">supabase/migrations/20261201000000_preppath_schema.sql</code> in the Supabase SQL editor, and restart. The README has the walkthrough.</p></DialogContent>
        </> : <>
          <DialogTitle sx={{ fontWeight: 600 }}>Sync your progress</DialogTitle>
          <DialogContent>
            <p className="mb-4 text-[14px] text-muted">Your ticks, stars and remarks are already saved in this browser. Sign in and they are merged with your account (the newer change wins) and kept in sync on every device. Signing out never removes anything from this browser.</p>
            <Button fullWidth variant="outlined" onClick={signIn} startIcon={<GoogleMark />} sx={{ py: 1.1, color: 'var(--ink)', borderColor: 'var(--line-strong)' }}>Continue with Google</Button>
            {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}
          </DialogContent>
        </>}
        <DialogActions sx={{ px: 3, pb: 2 }}><Button onClick={() => setDialog(false)} sx={{ color: 'var(--muted)' }}>Close</Button></DialogActions>
      </Dialog>
      <Dialog open={!!ownerPrompt} fullWidth maxWidth="xs" slotProps={{ paper: { sx: { backgroundImage: 'none', borderRadius: '16px' } } }}>
        <DialogTitle sx={{ fontWeight: 600 }}>Merge this browser&apos;s progress into {ownerPrompt?.email}?</DialogTitle>
        <DialogContent><p className="text-[14px] text-muted">This browser holds progress that was synced with a different account. If you merge, it is added to this account too (where both have the same item, the newer change wins). Or sign out and nothing changes.</p></DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button color="inherit" onClick={() => ownerPrompt?.resolve(false)}>Sign out</Button>
          <Button variant="contained" onClick={() => ownerPrompt?.resolve(true)}>Merge into this account</Button>
        </DialogActions>
      </Dialog>
    </AuthCtx.Provider>
  );
}

/* ---------- small UI pieces ---------- */
export function SyncIcon({ size = 18 }: { size?: number }) {
  const s = useSyncStatus();
  const { status } = useAuth();
  const sx = { fontSize: size };
  if (status !== 'signed-in') return <SaveRounded sx={{ ...sx, color: 'var(--muted)' }} titleAccess="Saved on this device" />;
  if (s.sync === 'error') return <ErrorOutlineRounded sx={{ ...sx, color: 'var(--danger)' }} titleAccess={`Could not sync: ${s.error ?? ''}`} />;
  if (s.sync === 'offline') return <CloudOffRounded sx={{ ...sx, color: 'var(--star)' }} titleAccess="Offline: changes are saved on this device and will sync later" />;
  if (s.sync === 'syncing' && !s.lastSyncedAt) return <CircularProgress size={size - 2} thickness={5} aria-label="Syncing" />;
  if (s.sync === 'syncing' || s.pending > 0) return <CloudSyncRounded sx={{ ...sx, color: 'var(--accent)' }} titleAccess="Syncing…" />;
  return <CloudDoneRounded sx={{ ...sx, color: 'var(--ok)' }} titleAccess="Synced" />;
}

export function SyncLabel() {
  const s = useSyncStatus();
  const { status } = useAuth();
  if (!s.ready) return <>Opening your progress…</>;
  if (status === 'unconfigured') return <>Saved on this device</>;
  if (status !== 'signed-in') return <>Saved on this device · sign in to sync</>;
  const n = s.pending;
  if (s.sync === 'error') return <>Could not sync, retrying{n ? ` · ${n} waiting` : ''}</>;
  if (s.sync === 'offline') return <>Offline · {n} change{n === 1 ? '' : 's'} saved here</>;
  if (s.sync === 'syncing' || n > 0) return <>{s.lastSyncedAt ? `Syncing ${n} change${n === 1 ? '' : 's'}…` : 'Syncing…'}</>;
  return <>Synced{s.lastSyncedAt ? ` · ${new Date(s.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</>;
}

export function AccountButton() {
  const { status, user, signOut, promptSignIn } = useAuth();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  if (status === 'loading') return <CircularProgress size={20} thickness={5} aria-label="Checking sign-in" />;
  if (status === 'unconfigured') return (<>
    <Button size="small" variant="outlined" onClick={promptSignIn} className="!hidden sm:!inline-flex" sx={{ color: 'var(--muted)', borderColor: 'var(--line-strong)' }}>Set up sync</Button>
    <IconButton className="sm:!hidden" aria-label="Set up sync" onClick={promptSignIn} sx={{ color: 'var(--muted)' }}><SaveRounded /></IconButton>
  </>);
  if (status === 'signed-out') return (<>
    <Button size="small" variant="contained" onClick={promptSignIn} startIcon={<LoginRounded />} className="!hidden sm:!inline-flex">Sign in</Button>
    <IconButton className="sm:!hidden" aria-label="Sign in" onClick={promptSignIn} sx={{ bgcolor: 'var(--accent)', color: '#fff', '&:hover': { bgcolor: 'var(--accent)' } }}><LoginRounded /></IconButton>
  </>);
  return (
    <>
      <span className="hidden items-center sm:inline-flex"><SyncIcon /></span>
      <IconButton onClick={(e) => setAnchor(e.currentTarget)} aria-label="Account" sx={{ p: 0.25 }}>
        {user?.avatar
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={user.avatar} alt="" width={30} height={30} referrerPolicy="no-referrer" className="h-[30px] w-[30px] rounded-full object-cover" />
          : <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-accent text-[13px] font-semibold text-white">{(user?.name ?? '?').slice(0, 1).toUpperCase()}</span>}
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { backgroundImage: 'none', minWidth: 250, mt: 1 } } }}>
        <div className="px-4 py-2"><div className="text-[14px] font-semibold">{user?.name}</div><div className="text-[12.5px] text-muted">{user?.email}</div><div className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-muted"><SyncIcon size={16} /><SyncLabel /></div></div>
        <MenuItem component={Link} href="/settings/" onClick={() => setAnchor(null)}>Account &amp; sync</MenuItem>
        <MenuItem onClick={() => { setAnchor(null); void signOut(); }}>Sign out</MenuItem>
      </Menu>
    </>
  );
}

export function AuthBanner() {
  const { status, promptSignIn, retryNow } = useAuth();
  const s = useSyncStatus();
  const pathname = usePathname();
  const [hidden, setHidden, loaded] = usePref('hideSyncBanner');
  if (!s.ready) return null;
  if (status === 'signed-in' && s.sync === 'error') {          // always say so when syncing is not working; the data is safe either way
    return (
      <div className="no-print mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-danger bg-danger-soft px-4 py-2.5 text-[13.5px]" role="alert">
        <ErrorOutlineRounded sx={{ fontSize: 18, color: 'var(--danger)' }} />
        <span className="min-w-0 flex-1 basis-[260px] text-ink"><b>Signed in, but not syncing.</b> Your progress is safe in this browser{s.pending ? ` (${s.pending} change${s.pending === 1 ? '' : 's'} waiting)` : ''}. {s.error}</span>
        <Button size="small" variant="outlined" color="inherit" onClick={() => void retryNow()}>Retry</Button>
        <Button size="small" component={Link} href="/settings/" color="inherit">Details</Button>
      </div>
    );
  }
  if (!loaded || hidden || (status !== 'signed-out' && status !== 'unconfigured') || (pathname !== '/' && !pathname.startsWith('/settings'))) return null;
  return (
    <div className="no-print mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-line bg-accent-soft px-4 py-2.5 text-[13.5px]" role="status">
      <SaveRounded sx={{ fontSize: 18, color: 'var(--accent)' }} />
      <span className="text-ink">{status === 'unconfigured' ? 'Your progress is saved in this browser. Cloud sync is not set up yet.' : 'Your progress is saved in this browser. Sign in any time to sync it across your devices.'}</span>
      <Button size="small" variant="text" onClick={promptSignIn} sx={{ ml: 'auto' }}>{status === 'unconfigured' ? 'How to set up sync' : 'Sign in'}</Button>
      <IconButton size="small" aria-label="Dismiss" onClick={() => setHidden(true)}><CloseRounded fontSize="small" /></IconButton>
    </div>
  );
}
