// A tiny stand-in for the parts of Supabase the app uses (REST select, the upsert_progress RPC, auth stubs), for end-to-end tests.
// Debug endpoints: /__debug/rows  /__debug/log  /__debug/reset  /__debug/fail?n=2 (next n RPC calls fail)  /__debug/seed (POST rows)
import http from 'node:http';
const rows = new Map(), log = []; let tick = 0, failN = 0;
const stamp = () => new Date(Date.UTC(2026, 0, 1) + ++tick * 1000).toISOString();
const uidOf = (req) => { try { return JSON.parse(Buffer.from((req.headers.authorization || '').split('.')[1], 'base64url').toString()).sub; } catch { return null; } };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': req.headers['access-control-request-headers'] || '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'access-control-expose-headers': 'content-range' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let body = ''; req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (code, obj) => { res.writeHead(code, { ...cors, 'content-type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
    if (url.pathname === '/__debug/rows') return send(200, [...rows.values()]);
    if (url.pathname === '/__debug/log') return send(200, log);
    if (url.pathname === '/__debug/reset') { rows.clear(); log.length = 0; failN = 0; return send(200, {}); }
    if (url.pathname === '/__debug/fail') { failN = Number(url.searchParams.get('n') || 1); return send(200, {}); }
    if (url.pathname === '/__debug/seed') { for (const r of JSON.parse(body)) rows.set(`${r.user_id}|${r.item_id}`, { done: false, starred: false, remark: '', done_ts: 0, starred_ts: 0, remark_ts: 0, updated_at: stamp(), ...r }); return send(200, {}); }
    if (url.pathname === '/auth/v1/logout') { log.push('logout'); return send(204); }
    if (url.pathname.startsWith('/auth/v1/')) return send(200, {});
    const uid = uidOf(req);
    if (url.pathname === '/rest/v1/rpc/upsert_progress' && req.method === 'POST') {
      if (!uid) return send(401, { message: 'JWT missing' });
      if (failN > 0) { failN--; log.push('RPC fail'); return send(500, { message: 'injected failure' }); }
      const items = JSON.parse(body).items;
      for (const it of items) {
        const k = `${uid}|${it.item_id}`;
        const cur = rows.get(k) ?? { user_id: uid, item_id: it.item_id, done: false, starred: false, remark: '', done_ts: 0, starred_ts: 0, remark_ts: 0 };
        for (const f of ['done', 'starred', 'remark']) if (f in it && it[`${f}_ts`] > cur[`${f}_ts`]) { cur[f] = it[f]; cur[`${f}_ts`] = it[`${f}_ts`]; }
        cur.updated_at = stamp(); rows.set(k, cur);
      }
      log.push(`RPC ${items.length}`); return send(200, items.length);
    }
    if (url.pathname === '/rest/v1/user_progress' && req.method === 'GET') {
      if (!uid) return send(401, { message: 'JWT missing' });
      const gte = (url.searchParams.get('updated_at') || '').replace('gte.', '');
      const out = [...rows.values()].filter((r) => r.user_id === uid && (!gte || r.updated_at >= gte)).sort((a, b) => (a.updated_at < b.updated_at ? -1 : 1));
      const off = Number(url.searchParams.get('offset') || 0), lim = Number(url.searchParams.get('limit') || 1000);
      log.push(`GET ${gte || '-'}`); return send(200, out.slice(off, off + lim));
    }
    send(404, {});
  });
}).listen(54321, () => console.log('fake supabase on :54321'));
