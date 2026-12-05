'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import DownloadRounded from '@mui/icons-material/DownloadRounded';
import UploadFileRounded from '@mui/icons-material/UploadFileRounded';
import SyncRounded from '@mui/icons-material/SyncRounded';
import ContentCopyRounded from '@mui/icons-material/ContentCopyRounded';
import UndoRounded from '@mui/icons-material/UndoRounded';
import { bulkApply, dismissConflict, getMeta, restoreConflict, setMeta, snapshotItems, useAll, useSyncStatus, type BackupEntry } from '@/lib/store';
import { MAX_BYTES, exportBackup, parseBackup, previewPlan, type Plan } from '@/lib/backup';
import { loadIndex } from '@/lib/search';
import { GoogleMark, SyncIcon, SyncLabel, useAuth } from './Auth';
import { PageHeader } from './Page';
import ResetDialog, { type ResetScope } from './ResetDialog';

const OLD_KEY = 'interview-preparation:v1'; // where the very first, browser-only version kept its data
const RESETS: { label: string; scope: ResetScope }[] = [
  { label: 'Striver', scope: { title: 'Striver', prefixes: ['p:striver:', 't:striver:'] } },
  { label: 'Ultimate DP', scope: { title: 'Ultimate DP', prefixes: ['p:dp:', 't:dp:'] } },
  { label: 'System Design', scope: { title: 'System Design', prefixes: ['t:sd:'] } },
  { label: 'Crack the Coding Interview', scope: { title: 'Crack the Coding Interview', prefixes: ['p:ctci:', 't:ctci:'] } },
  { label: 'Everything', scope: { title: 'everything', prefixes: ['p:', 't:'] } },
];
const ago = (t: number | null) => { if (!t) return '—'; const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 5 ? 'just now' : s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : new Date(t).toLocaleString(); };
const FIELD = { done: 'Done', starred: 'Revision star', remark: 'Remark' } as const;

export default function SettingsView() {
  const { status, user, signIn, signOut, syncNow, retryNow, promptSignIn } = useAuth();
  const s = useSyncStatus();
  const all = useAll();
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [undoAt, setUndoAt] = useState<number | null>(null);
  const [scope, setScope] = useState<ResetScope | null>(null);
  const [legacy, setLegacy] = useState<number | null>(null);
  const [titles, setTitles] = useState<Map<string, string>>(new Map());
  const [copied, setCopied] = useState(false);
  const signedIn = status === 'signed-in';

  useEffect(() => { void getMeta<{ at: number }>('undoSnapshot').then((u) => setUndoAt(u?.at ?? null)); }, [s.ready]);
  useEffect(() => { if (s.conflicts.length) void loadIndex().then((i) => setTitles(new Map(i.map((x) => [x.id, x.t])))).catch(() => {}); }, [s.conflicts.length]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(OLD_KEY); if (!raw) return;
      const d = JSON.parse(raw);
      const n = Object.keys(d.done ?? {}).length + Object.keys(d.star ?? {}).length + Object.keys(d.remark ?? {}).length;
      if (n > 0) setLegacy(n);
    } catch { /* ignore */ }
  }, []);

  const current = useMemo(() => snapshotItems(), [all]); // eslint-disable-line react-hooks/exhaustive-deps
  const preview = useMemo(() => (plan ? previewPlan(plan, mode, current) : null), [plan, mode, current]);
  const known = () => loadIndex().then((i) => new Set(i.map((x) => x.id))).catch(() => undefined);

  const download = () => {
    const url = URL.createObjectURL(new Blob([exportBackup(snapshotItems())], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `preppath-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url);
  };
  const onFile = async (f?: File) => {
    if (!f) return;
    if (file.current) file.current.value = '';
    if (f.size > MAX_BYTES) { setMsg({ ok: false, text: `That file is larger than ${MAX_BYTES / 1024 / 1024} MB, so it is not a PrepPath backup.` }); return; }
    const r = parseBackup(await f.text(), await known());
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setMsg(null); setPlan(r.plan);
  };
  const apply = async (p: Plan, m: 'merge' | 'replace') => {
    const at = Date.now();
    await setMeta('undoSnapshot', { at, entries: snapshotItems() });   // so the import can be undone
    bulkApply(p.entries, m);
    setUndoAt(at); setPlan(null);
    setMsg({ ok: true, text: `Imported ${p.entries.length.toLocaleString()} items (${m === 'merge' ? 'merged into' : 'replaced'} your progress).` });
  };
  const undo = async () => {
    const u = await getMeta<{ at: number; entries: BackupEntry[] }>('undoSnapshot'); if (!u) return;
    bulkApply(u.entries, 'replace'); await setMeta('undoSnapshot', undefined); setUndoAt(null);
    setMsg({ ok: true, text: 'The last import was undone.' });
  };
  const uploadOld = async () => {
    try {
      const data = JSON.parse(localStorage.getItem(OLD_KEY) ?? '{}');
      const r = parseBackup(JSON.stringify({ app: 'interview-preparation', version: 1, data: { done: data.done ?? {}, star: data.star ?? {}, remark: data.remark ?? {} } }), await known());
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      await apply(r.plan, 'merge');
    } catch { setMsg({ ok: false, text: 'Could not read the old local data.' }); }
  };
  const copyDiag = async () => {
    const d = { ...s, conflicts: s.conflicts.length, items: { done: Object.keys(all.done).length, starred: Object.keys(all.star).length, remarks: Object.keys(all.remark).length }, ua: navigator.userAgent };
    try { await navigator.clipboard.writeText(JSON.stringify(d, null, 2)); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ }
  };
  const row = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-4 border-t border-line py-1.5 first:border-t-0"><dt className="text-muted">{k}</dt><dd className="m-0 text-right text-ink">{v}</dd></div>;

  return (
    <div>
      <PageHeader eyebrow="Account" title="Account & sync" subtitle="Everything you do is saved on this device first, then synced to your account in the background, so every device shows the same ticks, stars and remarks." />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-3 text-[18px] font-semibold">Account</h2>
          {signedIn && user && (
            <div className="flex items-center gap-3">
              {user.avatar
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={user.avatar} alt="" width={44} height={44} referrerPolicy="no-referrer" className="h-11 w-11 rounded-full object-cover" />
                : <span className="grid h-11 w-11 place-items-center rounded-full bg-accent text-[16px] font-semibold text-white">{user.name.slice(0, 1).toUpperCase()}</span>}
              <div className="min-w-0 flex-1"><div className="truncate font-semibold">{user.name}</div><div className="truncate text-[13px] text-muted">{user.email}</div></div>
              <Button variant="outlined" color="inherit" onClick={() => void signOut()}>Sign out</Button>
            </div>
          )}
          {status === 'signed-out' && (<><p className="mb-3 text-[14px] text-muted">You are not signed in. Your progress is saved on this device only. Sign in to sync it, and anything you have done so far is merged into your account.</p><Button variant="outlined" onClick={() => void signIn()} startIcon={<GoogleMark />} sx={{ color: 'var(--ink)', borderColor: 'var(--line-strong)' }}>Continue with Google</Button></>)}
          {status === 'loading' && <p className="text-[14px] text-muted">Checking your sign-in…</p>}
          {status === 'unconfigured' && (<><p className="mb-3 text-[14px] text-muted">Cloud sync is not set up, so progress is saved on this device only. To sync across devices, follow “Cloud setup” in the README.</p><Button variant="outlined" onClick={promptSignIn}>What do I need to do?</Button></>)}
        </section>

        <section className="card p-5">
          <h2 className="mb-3 flex items-center gap-2 text-[18px] font-semibold">Sync <SyncIcon /></h2>
          <dl className="m-0 text-[13.5px]">
            {row('Status', <SyncLabel />)}
            {row('Stored on', s.persistent ? 'This device (IndexedDB)' : <span className="text-danger">Memory only: storage unavailable</span>)}
            {row('Waiting to sync', <span className="tnum">{s.pending} change{s.pending === 1 ? '' : 's'}</span>)}
            {signedIn && row('Last synced', ago(s.lastSyncedAt))}
            {signedIn && row('Last checked server', ago(s.lastPullAt))}
            {signedIn && row('Live updates', s.realtime === 'on' ? 'Connected' : s.realtime === 'connecting' ? 'Connecting…' : 'Off (checked on focus and every 5 min)')}
            {signedIn && s.retryAt && s.sync !== 'idle' && row('Next retry', `in ${Math.max(0, Math.round((s.retryAt - Date.now()) / 1000))}s`)}
            {row('Items', <span className="tnum">{Object.keys(all.done).length} done · {Object.keys(all.star).length} starred · {Object.keys(all.remark).length} remarks</span>)}
          </dl>
          {s.error && <p className="mono mt-2 rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] text-danger" role="alert">{s.error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="small" variant="outlined" color="inherit" startIcon={<SyncRounded />} disabled={!signedIn} onClick={() => void syncNow()}>Sync now</Button>
            {signedIn && (s.sync === 'error' || s.sync === 'offline') && <Button size="small" variant="contained" onClick={() => void retryNow()}>Retry now</Button>}
            <Button size="small" variant="text" color="inherit" startIcon={<ContentCopyRounded />} onClick={() => void copyDiag()}>{copied ? 'Copied' : 'Copy diagnostics'}</Button>
          </div>
        </section>

        <section className="card p-5 lg:col-span-2">
          <details>
            <summary className="cursor-pointer text-[15px] font-semibold">Sync log <span className="font-normal text-muted">(what happened recently)</span></summary>
            {s.log.length === 0 ? <p className="mt-2 text-[13px] text-muted">Nothing yet.</p> : <ol className="mono m-0 mt-2 list-none space-y-0.5 p-0 text-[12.5px] text-muted">{[...s.log].reverse().map((l, i) => <li key={i}>{l}</li>)}</ol>}
          </details>
        </section>

        {s.conflicts.length > 0 && (
          <section className="card p-5 lg:col-span-2">
            <h2 className="mb-1 text-[18px] font-semibold">Changes replaced by a newer edit</h2>
            <p className="mb-3 text-[13.5px] text-muted">You edited these on one device while a newer edit was made on another. The newer edit won, and your version is kept here so you can bring it back.</p>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {s.conflicts.map((c, i) => (
                <li key={`${c.id}-${c.field}-${c.at}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-3 py-2">
                  <div className="min-w-0 flex-1 basis-[260px]">
                    <div className="truncate text-[14px] font-medium">{titles.get(c.id) ?? c.id}</div>
                    <div className="text-[12.5px] text-muted">{FIELD[c.field]} · {c.field === 'remark' ? <>your version: “{String(c.lost).slice(0, 140)}{String(c.lost).length > 140 ? '…' : ''}”</> : <>yours was {c.lost ? 'on' : 'off'}, now {c.kept ? 'on' : 'off'}</>}</div>
                  </div>
                  <Button size="small" onClick={() => restoreConflict(i)}>Restore mine</Button>
                  <Button size="small" color="inherit" onClick={() => dismissConflict(i)}>Dismiss</Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="card p-5">
          <h2 className="mb-3 text-[18px] font-semibold">Backup</h2>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="contained" startIcon={<DownloadRounded />} onClick={download}>Export JSON</Button>
            <Button variant="outlined" startIcon={<UploadFileRounded />} onClick={() => file.current?.click()}>Import…</Button>
            <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
            {undoAt && <Button variant="text" color="inherit" startIcon={<UndoRounded />} onClick={() => void undo()}>Undo last import</Button>}
          </div>
          <p className="mt-3 text-[12.5px] text-muted">Files are checked before anything changes, and you see what an import would do first. Unknown or malformed entries are skipped, never applied.</p>
          {msg && <p className={`mt-2 text-[13.5px] ${msg.ok ? 'text-ok' : 'text-danger'}`} role="status">{msg.text}</p>}
        </section>

        {legacy !== null && (
          <section className="card p-5">
            <h2 className="mb-1 text-[18px] font-semibold">Found data from the earliest version</h2>
            <p className="mb-3 text-[13.5px] text-muted">This browser still holds <span className="tnum">{legacy}</span> items saved by the first, browser-only version. Bring them into PrepPath, then remove the old copy.</p>
            <div className="flex flex-wrap gap-2"><Button variant="contained" onClick={() => void uploadOld()}>Bring them in</Button><Button variant="outlined" color="inherit" onClick={() => { localStorage.removeItem(OLD_KEY); setLegacy(null); }}>Remove old copy</Button></div>
          </section>
        )}

        <section className="card p-5 lg:col-span-2">
          <h2 className="mb-1 text-[18px] font-semibold">Reset</h2>
          <p className="mb-3 text-[13.5px] text-muted">Pick a track to clear. You choose what to clear next, and remarks are kept unless you tick them. This is synced to your other devices too.</p>
          <div className="flex flex-wrap gap-2">
            {RESETS.map((r) => <Button key={r.label} size="small" variant="outlined" color={r.label === 'Everything' ? 'error' : 'inherit'} onClick={() => setScope(r.scope)}>{r.label}</Button>)}
          </div>
        </section>
      </div>

      <Dialog open={!!plan} onClose={() => setPlan(null)} fullWidth maxWidth="xs" slotProps={{ paper: { sx: { backgroundImage: 'none', borderRadius: '16px' } } }}>
        <DialogTitle sx={{ fontWeight: 600 }}>Import this backup?</DialogTitle>
        <DialogContent>
          {plan && preview && (
            <div className="text-[14px]">
              <p className="mb-3 text-muted">The file contains <b className="tnum text-ink">{plan.entries.length.toLocaleString()}</b> items{plan.source === 'v1' ? ' (older format)' : ''}.{plan.dropped.invalid + plan.dropped.unknown > 0 && <> <span className="text-danger">{plan.dropped.invalid} invalid and {plan.dropped.unknown} unknown entries will be skipped.</span></>}</p>
              <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v) => v && setMode(v)} aria-label="Import mode" sx={{ mb: 2 }}>
                <ToggleButton value="merge" sx={{ textTransform: 'none', px: 1.6 }}>Merge</ToggleButton>
                <ToggleButton value="replace" sx={{ textTransform: 'none', px: 1.6 }}>Replace everything</ToggleButton>
              </ToggleButtonGroup>
              <ul className="m-0 list-none space-y-1 p-0 tnum">
                <li><b className="text-ok">+{preview.adds.done}</b> done · <b className="text-ok">+{preview.adds.starred}</b> starred · <b className="text-ok">+{preview.adds.remark}</b> new remarks</li>
                {preview.changes > 0 && <li><b>{preview.changes}</b> remarks differ and will be overwritten by the file</li>}
                {mode === 'replace' && <li className="text-danger"><b>−{preview.removes.done}</b> done · <b>−{preview.removes.starred}</b> starred · <b>−{preview.removes.remark}</b> remarks that are not in the file</li>}
              </ul>
              <p className="mt-3 text-[12.5px] text-muted">You can undo this right after from Settings.</p>
            </div>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}><Button color="inherit" onClick={() => setPlan(null)}>Cancel</Button><Button variant="contained" color={mode === 'replace' ? 'error' : 'primary'} onClick={() => plan && void apply(plan, mode)}>{mode === 'replace' ? 'Replace' : 'Merge'}</Button></DialogActions>
      </Dialog>
      {scope && <ResetDialog open onClose={() => setScope(null)} scope={scope} />}
    </div>
  );
}
