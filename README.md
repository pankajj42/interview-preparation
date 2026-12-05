# PrepPath

**Think. Practice. Master.** One workspace for four preparation tracks. Everything you do is saved on your device first and follows you across devices when you sign in.

| Track | What is in it |
|---|---|
| **Striver** | 11 pages: the DSA playlist (18 collapsible topics) and the 10 topic playlists. Every row has its LeetCode / GeeksforGeeks links. |
| **Ultimate DP** | Your guide: 22 patterns with the original diagrams, 239 problems in 22 groups, the cross-reference / interview / CSES / AtCoder tables, quick reference and study loop. |
| **System Design** | Your blueprint with additions (nothing removed): a plain-English *deep dive* after every topic, 8 new concept sections, 12 new case studies, highlighted key lines and key-term tooltips. 7 parts, 101 trackable topics, 46 diagrams. |
| **Crack the Coding Interview** | All 74 tabs of the workbook (8,221 rows, 1,628 distinct problems). A problem that appears in several tabs is one problem. |

Per problem: done, revision star, remarks (Markdown). Per topic: done (automatic for question lists, a tick for reading topics), revision star and remarks. Press **Ctrl K** (**⌘ K** on a Mac, or **/**) to search every problem, topic and your own remarks. Progress per track and list, reset (per topic, page, track or everything; remarks are kept unless you tick them), light / dark / system themes, a Revision page, JSON export / import, and a **Continue where you left off** card on Home.

## Run it

Needs Node.js **22.22.2+** (or 24.15+) and npm 12 (`npm i -g npm@latest`).

```bash
npm install
npm run dev            # http://localhost:3000
# or a static build:
npm run build          # writes ./out (host it anywhere)
npm start              # serves ./out on http://localhost:3000
```

The site works straight away with no setup: progress is saved on the device. Cloud sync is optional (next section).

## How saving works (local-first)

**One local dataset per browser, always kept.** Your ticks, stars and remarks live in this browser (IndexedDB) whether or not you are signed in. Nothing about signing in or out ever deletes or hides them, and nothing ever asks you to sign in before you can tick.

* Every change is applied instantly, written to IndexedDB, and also noted in a tiny write-ahead journal so closing the tab a few milliseconds after a click loses nothing.
* **Signing in** merges the browser and your account both ways: whatever the account has that the browser does not is added here, whatever the browser has that the account does not is sent there, and where both changed the same thing **the newer timestamp wins** (per field: done, star and remark each have their own). The two then stay in sync: changes are sent in the background (batched, retried with backoff), other devices receive them live and whenever you return to the tab.
* **Signing out** only stops syncing. Everything stays in the browser, you can keep ticking, and the next sign-in sends what you did meanwhile.
* **Offline** changes wait on the device and are sent when the connection returns.
* **A different Google account on the same browser** is asked first: *merge this browser's progress into that account*, or sign out (nothing changes).
* If an edit of yours loses to a newer edit made on another device, it is kept under *Account & sync, Changes replaced by a newer edit* with a **Restore mine** button.
* If syncing cannot work (for example the database setup was not run) a red banner says so and why; your progress stays safe in the browser. *Account & sync* shows storage, pending changes, last sync, a sync log, and has **Sync now**, **Retry now** and **Copy diagnostics**.
* Progress saved by earlier versions of this project (separate signed-out and per-account databases) is merged in automatically, once, and the old databases are left untouched.
* Backups: export JSON anytime. Import is validated (app, version, size, id format, known items, remark length), shows what it would add or remove before you confirm, and can be undone.

## Cloud setup (Supabase + Google sign-in, no backend of your own)

Progress is stored in **your own Supabase project** and tied to your Google account. The site stays a static export: the browser talks to Supabase directly, protected by Row Level Security.

1. **Create a Supabase project** (supabase.com, free tier is fine).
2. **Create the table and the merge function**: Supabase dashboard, *SQL Editor, New query*, paste the whole of `supabase/migrations/20261201000000_preppath_schema.sql` and **Run**. One file does everything (table, Row Level Security, the per-field merge function, Realtime). It is safe to run again, and it upgrades the table from earlier versions of this project in place.
3. **Google sign-in**: in the Google Cloud Console create an OAuth client (type *Web application*) with the authorised redirect URI `https://<your-project-ref>.supabase.co/auth/v1/callback`. On the OAuth consent screen set the app name to **PrepPath** (it is what people see at sign-in). In Supabase, *Authentication, Sign In / Providers, Google*: enable it and paste the client ID and secret.
4. **Allowed URLs**: *Authentication, URL Configuration*: set the Site URL (for example `http://localhost:3000`) and add redirect URLs `http://localhost:3000/**` and, if you host it, `https://your-domain/**`.
5. **Keys**: copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Project Settings, API Keys; the publishable key is safe to ship, Row Level Security protects the data). The keys are baked into the static files, so rebuild after changing them.
6. Restart `npm run dev` (it reads `.env.local` only at start) and click **Sign in**. After signing in, open *Account & sync*: it should say **Synced**, and the *Sync log* shows what was sent and received. If it shows an error, the message says what to fix.

The SQL is tested on a real Postgres engine (`npm test`). Optionally, `supabase/tests/rls_and_merge.sql` runs the same checks on your own project once two accounts have signed in (everything is rolled back).

## Tests

```bash
npm test                 # 67 tests: merge rules, backup validation, search, sync (sign-in, sign-out, two devices, random convergence, crash safety) and the SQL on a real Postgres engine (PGlite)
npx playwright install chromium
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test npm run build
npm run e2e              # 15 browser tests against a stand-in Supabase server (e2e/fake-supabase.mjs), including tick signed out, sign in, sign out, refresh
npm run verify           # data fidelity: your original files vs the data the app uses
```

## Performance

* Mermaid diagrams are drawn only as they come near the screen (and redrawn when the theme changes).
* System Design sections the browser has not reached are skipped (`content-visibility`), with height estimates baked in so scrolling and links land correctly.
* Crack the Coding Interview lists carry only their first 100 rows in the page (a 868-row list was 3.9 MB of HTML); the rest is a small JSON file loaded when idle, on search or on a link, and rows are drawn as you scroll.
* The search index (`/search-index.json`) loads the first time search opens.
* Filters and searches live in the URL (`?q=…&filter=…`), so a view can be bookmarked or shared.

## Data notes

* `FIXES.md` and the in-app *Data notes* page list the 23 fixes made to the Striver lists (and what was deliberately left alone).
* **System Design additions** live in `scripts/sd-extra/` (`dives-*.txt`, `new-*.txt`, `glossary.txt`); `npm run data` merges them into the original text and proves the original is still there, in order. Toggle *Key-term tooltips*, *Highlights* and *Deep dives* at the top of each part.
* `VERIFICATION.md` is the output of `python3 scripts/verify.py`: it compares the original files you supplied (kept in `source-files/`) with the data the app uses and with the built site.
* `scripts/source/*.txt` are line-by-line transcriptions of your two Striver lists; diff them against your originals.
* Regenerate everything with `npm run data` (needs Python with `beautifulsoup4 lxml openpyxl`); the site itself does not need Python. `npm run brand` regenerates the icons and social card (needs Playwright's Chromium).
* Backups made by the earlier versions (app id `interview-preparation`) still import.

## Stack (latest at build time)

Next.js 16.4 (App Router, static export, Turbopack) · Supabase (Auth + Postgres + Realtime) · React 19.3 · TypeScript 7 · Tailwind CSS 4.3 · MUI 9.5 · Mermaid 12 · Vitest · Playwright · npm 12

## Layout

```
src/app          routes (home, striver, dp, system-design, ctci, revision, settings, notes) + icons, manifest, social card, search-index.json
src/components   UI (shell, command palette, auth, settings, topics, rows, remarks, views)
src/lib          store (local-first), local-db (IndexedDB), sync, merge, hlc, backup, search, prefs, url-state, catalog
supabase/        SQL migrations (table, then v2 merge function) and a manual RLS test
tests/ e2e/      unit + integration tests, browser tests and the stand-in Supabase server
data/ content/   generated JSON and exact-markup fragments of the two guides
public/          icons and the on-demand CTCI row files
scripts/         extraction, scoping, verification and brand-asset scripts (+ source transcriptions)
```
