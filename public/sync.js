// Keeps this device in step with the server: pull everything new, merge, push, repeat until settled.
import * as store from './store.js';

const POLL_MS = 60_000;

class SyncError extends Error {
  constructor(state, message) { super(message); this.state = state; }
}

/** Every change of whose notes are on this device happens under the same lock as syncing. */
export const locked = fn => navigator.locks.request('focus-notes-sync', fn); // one tab at a time

async function post(body) {
  let r;
  try {
    r = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new SyncError('offline', 'Offline. Will sync later');
  }
  if (r.ok) {
    try { return await r.json(); } catch { throw new SyncError('offline', 'Connection dropped. Will retry'); }
  }
  if (r.status === 401) throw new SyncError('signin', 'Sign in again to sync');
  if (r.status === 409) throw new SyncError('switched', 'Signed in as someone else');
  const { error } = await r.json().catch(() => ({}));
  throw new SyncError('error', error ?? `Sync failed (${r.status})`);
}

/** hooks: before() saves pending edits, after(result) shows merged data, status(state, message), switched() */
export function createSync({ before, after, status, switched }) {
  let user = null; // whose notes to sync; null while signed out
  let running = null, again = false, timer, failures = 0;

  async function once(me) {
    if ((await store.owner())?.id !== me.id) throw new SyncError('switched', 'Signed in as someone else');
    let push = [];
    for (let round = 0; round < 500; round++) {
      const known = await store.syncState();
      let cursor = known.cursor, page, changes = [], met = true;
      do {
        page = await post({ user: me.id, since: cursor, push, folders: true });
        push = [];
        if (page.epoch !== known.epoch) { met = false; break; }
        cursor = page.cursor;
        changes = changes.concat(page.changes);
      } while (page.more);
      if (!met) { await store.resetSync(page.epoch); continue; }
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
    const me = user;
    if (!me) return;
    clearTimeout(timer);
    status('busy', 'Syncing…');
    try {
      await locked(() => once(me));
      failures = 0;
      if (user === me) status('ok', `Synced ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
    } catch (e) {
      failures++;
      if (!(e instanceof SyncError)) console.error(e);
      if (user === me) status(e.state ?? 'error', e.message);
      if (e.state === 'switched') return switched();
      if (e.state === 'signin') return;
    }
    // Poll only while someone is looking, so the database can sleep.
    if (user && document.visibilityState === 'visible') timer = setTimeout(now, failures ? Math.min(POLL_MS * 5, 5000 * 2 ** failures) : POLL_MS);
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
    if (!user) return;
    clearTimeout(timer);
    timer = setTimeout(now, 1200);
  }

  document.addEventListener('visibilitychange', () => { if (user) now(); });
  addEventListener('online', now);

  return {
    now, soon,
    start(me) { user = me; failures = 0; return now(); },
    stop() { user = null; clearTimeout(timer); },
  };
}
