import { expect, test, type Page } from '@playwright/test';

const UID = '11111111-2222-3333-4444-555555555555', UID2 = '99999999-2222-3333-4444-555555555555';
const jwt = (sub: string) => 'x.' + Buffer.from(JSON.stringify({ sub, role: 'authenticated', exp: 4102444800 })).toString('base64url') + '.y';
const sessionFor = (id: string, email: string) => ({ access_token: jwt(id), refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user: { id, aud: 'authenticated', role: 'authenticated', email, user_metadata: { full_name: 'Test User' }, app_metadata: {}, created_at: '2026-01-01T00:00:00Z' } });
const session = sessionFor(UID, 'test@example.com');
const api = (p: string, init?: RequestInit) => fetch('http://localhost:54321' + p, init).then((r) => r.json());
const signIn = async (page: Page, sess: unknown = session) => { await page.evaluate((s) => localStorage.setItem('sb-localhost-auth-token', JSON.stringify(s)), sess); await page.reload(); };
const signOutViaUi = async (page: Page) => { await page.getByRole('button', { name: 'Account', exact: true }).click(); await page.getByRole('menuitem', { name: 'Sign out' }).click(); };
const tick = (page: Page, id: string) => page.locator(`#${id} button[role=checkbox]`);
const status = (page: Page, name: string | RegExp) => page.getByRole('img', { name }).first();
const serverRow = async (id: string) => (await api('/__debug/rows')).find((r: { item_id: string }) => r.item_id === id);

test.beforeEach(async () => { await api('/__debug/reset'); });

test('local-first: ticks work without an account, survive a reload, and send nothing anywhere', async ({ page }) => {
  await page.goto('/striver/graph/');
  await tick(page, 'graph-1').click();
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');
  await page.reload();
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');
  await page.goto('/');
  await expect(page.getByRole('status').filter({ hasText: /saved in this browser/i })).toBeVisible();
  expect(await api('/__debug/log')).toEqual([]);
});

test('YOUR SEQUENCE: tick signed out, sign in, tick, sign out, refresh, tick again: nothing is lost and ticking never asks you to sign in', async ({ page }) => {
  await page.goto('/striver/graph/');
  await tick(page, 'graph-1').click();
  await page.locator('#graph-1 button[aria-pressed]').click();                       // star it too
  await signIn(page);                                                                  // sign in (page reloads with a session)
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');        // still there, not deleted
  await expect.poll(async () => (await serverRow('p:striver:graph-1'))?.done, { timeout: 15_000 }).toBe(true);   // and synced to the account
  expect((await serverRow('p:striver:graph-1'))?.starred).toBe(true);
  await tick(page, 'graph-2').click();                                                 // tick while signed in
  await expect.poll(async () => (await serverRow('p:striver:graph-2'))?.done, { timeout: 15_000 }).toBe(true);
  await signOutViaUi(page);                                                            // sign out
  await expect(page.getByRole('button', { name: 'Sign in' }).first()).toBeVisible();
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');        // nothing removed by signing out
  await expect(tick(page, 'graph-2')).toHaveAttribute('aria-checked', 'true');
  await tick(page, 'graph-3').click();                                                 // ticking still works, signed out
  await expect(page.getByRole('dialog')).toHaveCount(0);                               // and nothing asks you to sign in
  await expect(tick(page, 'graph-3')).toHaveAttribute('aria-checked', 'true');
  await page.reload();                                                                 // refresh
  for (const id of ['graph-1', 'graph-2', 'graph-3']) await expect(tick(page, id)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#graph-1 button[aria-pressed]')).toHaveAttribute('aria-pressed', 'true');
  expect(await serverRow('p:striver:graph-3')).toBeUndefined();                        // not sent yet: you are signed out
  await signIn(page);                                                                  // sign in again
  await expect.poll(async () => (await serverRow('p:striver:graph-3'))?.done, { timeout: 15_000 }).toBe(true);   // the signed-out change reaches the account
});

test('progress saved by the previous build (separate signed-out database) is recovered automatically', async ({ page }) => {
  await page.goto('/manifest.webmanifest');                                            // same origin, no app running yet
  await page.evaluate(() => new Promise<void>((res, rej) => {
    const r = indexedDB.open('preppath-anon', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    r.onsuccess = () => {
      const t = r.result.transaction('items', 'readwrite');
      t.objectStore('items').put({ id: 'p:striver:graph-1', done: true, starred: true, remark: 'kept from before', ts: { done: 1700000000000, starred: 1700000000000, remark: 1700000000000 }, dirty: {} });
      t.oncomplete = () => { r.result.close(); res(); };
    };
    r.onerror = () => rej(r.error);
  }));
  await page.goto('/striver/graph/');
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#graph-1 button[aria-pressed]')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');         // now in the single local database, not re-read from the old one
});

test('a different account on the same browser is asked before anything is merged; saying no keeps everything here', async ({ page }) => {
  await page.goto('/striver/graph/'); await signIn(page);
  await tick(page, 'graph-1').click();
  await expect.poll(async () => (await serverRow('p:striver:graph-1'))?.done, { timeout: 15_000 }).toBe(true);
  await signOutViaUi(page);
  await expect(page.getByRole('button', { name: 'Sign in' }).first()).toBeVisible();
  await signIn(page, sessionFor(UID2, 'second@example.com'));
  await expect(page.getByText(/Merge this browser/)).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();                        // decline
  await expect(page.getByRole('button', { name: 'Sign in' }).first()).toBeVisible({ timeout: 15_000 });
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');         // everything is still here
  expect((await api('/__debug/rows')).filter((r: { user_id: string }) => r.user_id === UID2)).toEqual([]);
  await signIn(page, sessionFor(UID2, 'second@example.com'));                          // and saying yes merges it into the second account
  await page.getByRole('button', { name: 'Merge into this account' }).click();
  await expect.poll(async () => (await api('/__debug/rows')).find((r: { user_id: string; item_id: string }) => r.user_id === UID2 && r.item_id === 'p:striver:graph-1')?.done, { timeout: 15_000 }).toBe(true);
});

test('when syncing cannot work (database not set up) you are told clearly, your progress stays, and Retry recovers', async ({ page }) => {
  await page.goto('/striver/graph/'); await signIn(page);
  await expect(status(page, 'Synced')).toBeVisible({ timeout: 15_000 });
  await api('/__debug/fail?n=50');
  await tick(page, 'graph-5').click();
  await expect(page.getByRole('alert').filter({ hasText: /not syncing/i })).toBeVisible({ timeout: 15_000 });
  await expect(tick(page, 'graph-5')).toHaveAttribute('aria-checked', 'true');
  await api('/__debug/fail?n=0');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(async () => (await serverRow('p:striver:graph-5'))?.done, { timeout: 20_000 }).toBe(true);
});

test('signing in merges what was done signed out into the account and syncs it', async ({ page }) => {
  await page.goto('/striver/graph/');
  await tick(page, 'graph-1').click();
  await page.locator('#graph-1 button[aria-pressed]').click();
  await signIn(page);
  await expect.poll(async () => (await serverRow('p:striver:graph-1'))?.done, { timeout: 15_000 }).toBe(true);
  expect((await serverRow('p:striver:graph-1'))?.starred).toBe(true);
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');
});

test('a second device picks up changes; an older offline edit does not override a newer one', async ({ page, browser }) => {
  await page.goto('/striver/graph/'); await signIn(page);
  await tick(page, 'graph-2').click();
  await expect.poll(async () => (await serverRow('p:striver:graph-2'))?.done, { timeout: 15_000 }).toBe(true);
  const other = await (await browser.newContext()).newPage();
  await other.goto('/striver/graph/'); await signIn(other);
  await expect(tick(other, 'graph-2')).toHaveAttribute('aria-checked', 'true');
  await tick(other, 'graph-2').click();                                   // untick on the second device
  await expect.poll(async () => (await serverRow('p:striver:graph-2'))?.done, { timeout: 15_000 }).toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));    // the first device returns to the tab
  await expect(tick(page, 'graph-2')).toHaveAttribute('aria-checked', 'false', { timeout: 15_000 });
});

test('offline changes are kept and sent when the connection returns', async ({ page, context }) => {
  await page.goto('/striver/graph/'); await signIn(page);
  await expect(status(page, 'Synced')).toBeVisible({ timeout: 15_000 });
  await context.setOffline(true);
  await tick(page, 'graph-3').click();
  await expect(tick(page, 'graph-3')).toHaveAttribute('aria-checked', 'true');
  expect(await serverRow('p:striver:graph-3')).toBeUndefined();
  await context.setOffline(false);
  await expect.poll(async () => (await serverRow('p:striver:graph-3'))?.done, { timeout: 30_000 }).toBe(true);
});

test('a failing server is retried and the status shows it', async ({ page }) => {
  await page.goto('/striver/graph/'); await signIn(page);
  await expect(status(page, 'Synced')).toBeVisible({ timeout: 15_000 });
  await api('/__debug/fail?n=2');
  await tick(page, 'graph-4').click();
  await expect(status(page, /Could not sync/)).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await serverRow('p:striver:graph-4'))?.done, { timeout: 40_000 }).toBe(true);
});

test('Ctrl+K search finds a problem deep inside a long list and opens it in place', async ({ page }) => {
  const rows: [number, string, string, string][] = await (await page.request.get('/ctci-data/array.json')).json();
  expect(rows.length).toBeGreaterThan(300);
  const slug = rows[Math.min(rows.length - 1, 400)][2];
  await page.goto('/');
  await page.keyboard.press('Control+K');
  await expect(page.getByRole('combobox', { name: 'Search' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Search' }).fill(slug.replace(/-/g, ' '));
  await page.getByRole('option').first().waitFor();
  await page.getByRole('button', { name: 'CTCI', exact: true }).click();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/ctci\//);
  await expect(page.locator(`[id="${slug}"]`).first()).toBeInViewport({ timeout: 15_000 });
});

test('the CTCI page only carries the first rows and loads the rest on demand', async ({ page }) => {
  const html = await (await page.request.get('/ctci/array/')).text();
  expect(html.length).toBeLessThan(900_000);                              // was about 3.5 MB
  await page.goto('/ctci/array/');
  await expect.poll(() => page.locator('.anchor-row').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(100);
  await page.getByPlaceholder(/search/i).first().fill('two sum');
  await expect.poll(() => page.locator('.anchor-row').count()).toBeGreaterThan(0);
  await expect(page).toHaveURL(/q=two(\+|%20)sum/);                        // filters live in the URL
});

test('import shows a preview, applies on confirm, and can be undone', async ({ page }) => {
  await page.goto('/settings/');
  const backup = { app: 'preppath', formatVersion: 2, items: [{ id: 'p:striver:graph-1', done: true }, { id: 'p:ctci:two-sum', done: true, remark: 'hello' }, { id: 'p:bogus', done: true }] };
  await page.locator('input[type=file]').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  await expect(page.getByText('Import this backup?')).toBeVisible();
  await expect(page.getByText(/invalid and \d+ unknown/)).toBeVisible();
  await page.getByRole('button', { name: 'Merge', exact: true }).last().click();
  await expect(page.getByText(/Imported 2 items/)).toBeVisible();
  await page.goto('/striver/graph/');
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'true');
  await page.goto('/settings/');
  await page.getByRole('button', { name: 'Undo last import' }).click();
  await expect(page.getByText('The last import was undone.')).toBeVisible();
  await page.goto('/striver/graph/');
  await expect(tick(page, 'graph-1')).toHaveAttribute('aria-checked', 'false');
});

test('a malformed backup is refused with a reason and changes nothing', async ({ page }) => {
  await page.goto('/settings/');
  await page.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"other"}') });
  await expect(page.getByText('That file was not exported from PrepPath.')).toBeVisible();
});

test('Home offers to continue where you left off, and a first-visit welcome that can be dismissed', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Welcome to PrepPath')).toBeVisible();
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByText('Welcome to PrepPath')).toBeHidden();
  await page.goto('/system-design/part-2/');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight * 0.4));
  await page.waitForTimeout(3500);
  await page.goto('/');
  await expect(page.getByText('Continue where you left off')).toBeVisible();
  await expect(page.locator('a[href*="/system-design/part-2"]').filter({ hasText: 'Continue' })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Welcome to PrepPath')).toBeHidden();      // remembered on this device
});

test('the brand, favicon and manifest are PrepPath', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/PrepPath/);
  expect((await page.request.get('/manifest.webmanifest')).ok()).toBe(true);
  expect((await page.request.get('/icon.svg')).ok()).toBe(true);
  await expect(page.locator('a[aria-label="PrepPath home"]:visible').first()).toBeVisible();
});
