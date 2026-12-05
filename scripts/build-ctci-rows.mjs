// One small JSON file per Crack-the-Coding-Interview list (public/ctci-data/<slug>.json), loaded on demand so the page itself
// only has to carry the first rows. Rows are [n, topics, slug, difficulty] exactly as in data/ctci.json.
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/ctci.json'), 'utf8'));
const out = path.join(root, 'public/ctci-data');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
let n = 0;
for (const t of data.tabs) { fs.writeFileSync(path.join(out, `${t.slug}.json`), JSON.stringify(t.rows)); n += t.rows.length; }
console.log(`ctci rows: ${data.tabs.length} files, ${n} rows`);
