import type { BackupEntry } from './store';

/* Backup files: strict validation, a preview of what an import would change, and enough information to undo it. */
export const MAX_BYTES = 5 * 1024 * 1024, MAX_ITEMS = 20_000, MAX_REMARK = 100_000;
const ID_RE = /^[pt]:(striver|dp|sd|ctci):[^\u0000-\u001f]{1,280}$/;
const APPS = ['preppath', 'interview-preparation'];

export interface Plan { entries: BackupEntry[]; dropped: { invalid: number; unknown: number }; source: 'v1' | 'v2' }
export type ParseResult = { ok: true; plan: Plan } | { ok: false; error: string };
export interface Counts { done: number; starred: number; remark: number }
export interface Preview { adds: Counts; removes: Counts; changes: number; entries: number }

export function exportBackup(entries: BackupEntry[]): string {
  return JSON.stringify({ app: 'preppath', formatVersion: 2, exportedAt: new Date().toISOString(), items: entries }, null, 1);
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function parseBackup(text: string, known?: ReadonlySet<string>): ParseResult {
  if (text.length > MAX_BYTES) return { ok: false, error: `That file is larger than ${MAX_BYTES / 1024 / 1024} MB, so it is not a PrepPath backup.` };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'That file is not valid JSON.' }; }
  if (!isObj(raw)) return { ok: false, error: 'That file does not look like a PrepPath backup.' };
  if (typeof raw.app !== 'string' || !APPS.includes(raw.app)) return { ok: false, error: 'That file was not exported from PrepPath.' };

  let source: 'v1' | 'v2'; const candidates: Record<string, unknown>[] = [];
  if (Array.isArray(raw.items)) {
    if (typeof raw.formatVersion === 'number' && raw.formatVersion > 2) return { ok: false, error: 'This backup was made by a newer version of PrepPath. Update the app and try again.' };
    if (raw.formatVersion !== 2) return { ok: false, error: 'Unsupported backup version.' };
    source = 'v2';
    for (const it of raw.items) if (isObj(it)) candidates.push(it); else candidates.push({ id: null });
  } else if (isObj(raw.data) && isObj(raw.data.done) && isObj(raw.data.star)) {       // the earlier browser-only format
    source = 'v1';
    const d = raw.data as { done: Record<string, unknown>; star: Record<string, unknown>; remark?: Record<string, unknown> };
    const ids = new Set([...Object.keys(d.done), ...Object.keys(d.star), ...Object.keys(d.remark ?? {})]);
    for (const id of ids) candidates.push({ id, done: d.done[id] === 1 || undefined, starred: d.star[id] === 1 || undefined, remark: d.remark?.[id] });
  } else return { ok: false, error: 'That backup has an unrecognised structure.' };
  if (candidates.length > MAX_ITEMS) return { ok: false, error: `That backup has more than ${MAX_ITEMS.toLocaleString()} items.` };

  const byId = new Map<string, BackupEntry>(); let invalid = 0, unknown = 0;
  for (const c of candidates) {
    const id = c.id;
    const okTypes = (c.done === undefined || typeof c.done === 'boolean') && (c.starred === undefined || typeof c.starred === 'boolean') && (c.remark === undefined || (typeof c.remark === 'string' && c.remark.length <= MAX_REMARK));
    if (typeof id !== 'string' || !ID_RE.test(id) || !okTypes) { invalid++; continue; }
    if (known && !known.has(id)) { unknown++; continue; }
    const e: BackupEntry = { id, ...(c.done ? { done: true } : {}), ...(c.starred ? { starred: true } : {}), ...(typeof c.remark === 'string' && c.remark.trim() ? { remark: c.remark } : {}) };
    if (e.done || e.starred || e.remark) byId.set(id, e);
  }
  if (!byId.size) return { ok: false, error: invalid || unknown ? `Nothing could be imported: ${invalid} invalid and ${unknown} unknown entries were skipped.` : 'That backup contains no progress.' };
  return { ok: true, plan: { entries: [...byId.values()], dropped: { invalid, unknown }, source } };
}

/** What importing would do to the current data, so the user can confirm before anything changes. */
export function previewPlan(plan: Plan, mode: 'merge' | 'replace', current: BackupEntry[]): Preview {
  const cur = new Map(current.map((e) => [e.id, e]));
  const adds: Counts = { done: 0, starred: 0, remark: 0 }, removes: Counts = { done: 0, starred: 0, remark: 0 };
  let changes = 0;
  const inBackup = new Set<string>();
  for (const e of plan.entries) {
    inBackup.add(e.id);
    const c = cur.get(e.id);
    if (e.done && !c?.done) adds.done++;
    if (e.starred && !c?.starred) adds.starred++;
    if (e.remark && !c?.remark) adds.remark++;
    if (e.remark && c?.remark && e.remark !== c.remark) changes++;
    if (mode === 'replace' && c) { if (c.done && !e.done) removes.done++; if (c.starred && !e.starred) removes.starred++; if (c.remark && !e.remark) removes.remark++; }
  }
  if (mode === 'replace') for (const c of current) if (!inBackup.has(c.id)) { if (c.done) removes.done++; if (c.starred) removes.starred++; if (c.remark) removes.remark++; }
  return { adds, removes, changes, entries: plan.entries.length };
}
