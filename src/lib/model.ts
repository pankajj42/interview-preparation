export type Field = 'done' | 'starred' | 'remark';
export const FIELDS: readonly Field[] = ['done', 'starred', 'remark'];

/** One item (a problem or a topic) as stored on the device. `ts` is a per-field logical timestamp (ms, hybrid-logical clock);
 *  `dirty` marks fields whose local value has not been confirmed by the server yet. */
export interface ItemRec {
  id: string;
  done: boolean;
  starred: boolean;
  remark: string;
  ts: Record<Field, number>;
  dirty: Partial<Record<Field, 1>>;
}
export const newRec = (id: string): ItemRec => ({ id, done: false, starred: false, remark: '', ts: { done: 0, starred: 0, remark: 0 }, dirty: {} });
export const isEmptyRec = (r: ItemRec) => !r.done && !r.starred && !r.remark.trim() && !Object.keys(r.dirty).length;

/** A row of public.user_progress (schema v2). */
export interface RemoteRow { item_id: string; done: boolean; starred: boolean; remark: string; done_ts: number; starred_ts: number; remark_ts: number; updated_at: string }

/** A change that lost to a newer one made elsewhere. Kept so nothing typed is ever silently destroyed. */
export interface Conflict { id: string; field: Field; lost: boolean | string; kept: boolean | string; at: number }

export interface Persisted { v: 1; done: Record<string, 1>; star: Record<string, 1>; remark: Record<string, string> }
