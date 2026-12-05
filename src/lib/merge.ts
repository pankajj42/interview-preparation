import { FIELDS, newRec, type Conflict, type Field, type ItemRec, type RemoteRow } from './model';
import { observe } from './hlc';

const same = (a: unknown, b: unknown) => (typeof a === 'string' && typeof b === 'string' ? a.trim() === b.trim() : a === b);

/** Merge a server row into the local record, field by field: the newer timestamp wins (last-writer-wins per field).
 *  Returns a new record (the input is not mutated), whether anything visible changed, and any local edit that lost. */
export function mergeRemote(local: ItemRec | undefined, row: RemoteRow, now = Date.now()): { rec: ItemRec; changed: boolean; conflicts: Conflict[]; healed: boolean } {
  const rec: ItemRec = local ? { ...local, ts: { ...local.ts }, dirty: { ...local.dirty } } : newRec(row.item_id);
  const conflicts: Conflict[] = [];
  let changed = false, healed = false;
  for (const f of FIELDS) {
    const rts = Number(row[`${f}_ts` as const] ?? 0);
    const rv = row[f];
    observe(rts);
    if (rts <= 0) continue;                                   // never set on the server
    if (rts > rec.ts[f]) {                                    // remote is newer: take it
      if (rec.dirty[f] && !same(rec[f], rv)) conflicts.push({ id: rec.id, field: f, lost: rec[f], kept: rv, at: now });
      if (!same(rec[f], rv)) changed = true;
      (rec[f] as boolean | string) = rv;
      rec.ts[f] = rts;
      delete rec.dirty[f];
    } else if (rts < rec.ts[f] && !rec.dirty[f]) {            // local is newer but looks synced: the server missed it, send it again
      rec.dirty[f] = 1; healed = true;
    }
  }
  return { rec, changed, conflicts, healed };
}

/** Fold records that were created while signed out (src) into the account's records (target). Newer fields win and are marked to be sent. */
export function claimInto(target: ItemRec | undefined, src: ItemRec): ItemRec {
  const rec: ItemRec = target ? { ...target, ts: { ...target.ts }, dirty: { ...target.dirty } } : newRec(src.id);
  for (const f of FIELDS) {
    if (src.ts[f] > rec.ts[f]) { (rec[f] as boolean | string) = src[f]; rec.ts[f] = src.ts[f]; rec.dirty[f] = 1; }
  }
  return rec;
}

export type { Field };
