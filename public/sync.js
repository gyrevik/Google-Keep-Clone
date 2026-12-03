// Keeps this device in step with the server: pull everything new, merge, push, repeat until settled.
import * as store from './store.js';

const KEY = 'focus-notes-sync-key';
const POLL_MS = 60_000;

export const getKey = () => localStorage.getItem(KEY) ?? '';
export const cleanKey = text => text.toLowerCase().replace(/[^a-z0-9]/g, '');

class SyncError extends Error {
  constructor(state, message) { super(message); this.state = state; }
}

async function post(body, key) {
  let r;
  try {
    r = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new SyncError('offline', 'Offline. Will sync later');
  }
  if (r.ok) {
    try { return await r.json(); } catch { throw new SyncError('offline', 'Connection dropped. Will retry'); }
  }
  if (r.status === 404 || r.status === 405) throw new SyncError('error', 'No sync server at this address');
  const { error } = await r.json().catch(() => ({}));
  throw new SyncError('error', error ?? `Sync failed (${r.status})`);
}

/** hooks: before() saves pending edits, after(result) shows merged data, status(state, message) */
export function createSync({ before, after, status }) {
  let running = null, again = false, timer, failures = 0;

  async function once(key) {
    let push = [];
    for (let round = 0; round < 500; round++) {
      const known = await store.syncState();
      let cursor = known.cursor, page, changes = [], met = true;
      do {
        page = await post({ since: cursor, push }, key);
        push = [];
        if (page.epoch !== known.epoch) { met = false; break; }
        cursor = page.cursor;
        changes = changes.concat(page.changes);
      } while (page.more);
      if (!met) { await store.resetSync(page.epoch); continue; }
      if (getKey() !== key) return; // disconnected meanwhile
      if (changes.length) {
        await before();
        await after(await store.applyChanges(changes, cursor));
      }
      push = await store.takeDirty();
      if (!push.length) return;
    }
    throw new SyncError('error', 'Sync did not settle. Will retry');
  }

  async function run() {
    const key = getKey();
    if (!key) return status('off', 'Off');
    clearTimeout(timer);
    status('busy', 'Syncing…');
    try {
      await navigator.locks.request('focus-notes-sync', () => once(key)); // one tab at a time
      failures = 0;
      if (getKey() === key) status('ok', `Synced ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
    } catch (e) {
      failures++;
      if (!(e instanceof SyncError)) console.error(e);
      if (getKey() === key) status(e.state ?? 'error', e.message);
    }
    // Poll only while someone is looking, so the database can sleep.
    if (getKey() && document.visibilityState === 'visible') timer = setTimeout(now, failures ? Math.min(POLL_MS * 5, 5000 * 2 ** failures) : POLL_MS);
  }

  function now() {
    if (running) { again = true; return running; }
    running = run().finally(() => {
      running = null;
      if (again) { again = false; soon(); }
    });
    return running;
  }
  function soon() {
    if (!getKey()) return;
    clearTimeout(timer);
    timer = setTimeout(now, 1200);
  }

  document.addEventListener('visibilitychange', () => { if (getKey()) now(); });
  addEventListener('online', now);

  return {
    now, soon,
    connect(text) { localStorage.setItem(KEY, cleanKey(text)); failures = 0; return now(); },
    disconnect() { localStorage.removeItem(KEY); clearTimeout(timer); status('off', 'Off'); },
  };
}
