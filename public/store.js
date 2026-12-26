// IndexedDB: one record per note, so two open tabs don't overwrite each other's notes.
// The "sync" store tracks what the server doesn't have yet. A note without an entry was never synced.
import { decide, conflictCopy } from './merge.js';

let dbp;
const open = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('focus-notes', 2);
  r.onupgradeneeded = e => {
    const db = r.result;
    if (e.oldVersion < 1) {
      db.createObjectStore('notes', { keyPath: 'id' });
      db.createObjectStore('labels', { keyPath: 'id' });
    }
    if (e.oldVersion < 2) {
      db.createObjectStore('sync', { keyPath: 'key' });
      db.createObjectStore('meta');
    }
  };
  r.onblocked = () => no(new Error('Close other Focus Notes tabs, then reload'));
  r.onsuccess = () => {
    // Let a newer version of the app in another tab upgrade the database.
    r.result.onversionchange = () => { r.result.close(); location.reload(); };
    ok(r.result);
  };
  r.onerror = () => no(r.error);
}));

const req = r => new Promise((ok, no) => {
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});

/** Runs fn inside one transaction; fn may only await requests on that transaction. */
async function inTx(names, mode, fn) {
  const tx = (await open()).transaction(names, mode);
  const done = new Promise((ok, no) => {
    tx.oncomplete = ok;
    tx.onerror = tx.onabort = () => no(tx.error ?? new Error('Storage was interrupted'));
  });
  done.catch(() => {});
  try {
    const result = await fn(name => tx.objectStore(name));
    await done;
    return result;
  } catch (e) {
    try { tx.abort(); } catch { /* already finished */ }
    throw e;
  }
}
const ALL = ['notes', 'labels', 'sync', 'meta'];
const storeOf = key => (key.startsWith('n:') ? 'notes' : 'labels');
const uuid = () => crypto.randomUUID();

export const load = () => inTx(['notes', 'labels'], 'readonly', async st => {
  const [notes, labels] = await Promise.all([req(st('notes').getAll()), req(st('labels').getAll())]);
  return { notes, labels };
});

/** One atomic write, marking each record as changed. */
export const write = ({ notes = [], labels = [], delNotes = [], delLabels = [] }) => inTx(ALL, 'readwrite', async st => {
  const touch = async (key, deleted) => {
    const old = await req(st('sync').get(key));
    if (deleted && !old?.rev && !old?.sent) return req(st('sync').delete(key)); // the server never saw it
    return req(st('sync').put({ key, rev: 0, sent: null, ...old, v: uuid(), dirty: true, deleted }));
  };
  const jobs = [];
  for (const n of notes) jobs.push(req(st('notes').put(n)), touch(`n:${n.id}`, false));
  for (const l of labels) jobs.push(req(st('labels').put(l)), touch(`l:${l.id}`, false));
  for (const id of delNotes) jobs.push(req(st('notes').delete(id)), touch(`n:${id}`, true));
  for (const id of delLabels) jobs.push(req(st('labels').delete(id)), touch(`l:${id}`, true));
  await Promise.all(jobs);
});

export const syncState = () => inTx(['meta'], 'readonly', async st => (await req(st('meta').get('sync'))) ?? { epoch: null, cursor: 0 });

/** Whose notes these are: { id, email }, or null for notes made without signing in. */
export const owner = () => inTx(['meta'], 'readonly', async st => (await req(st('meta').get('owner'))) ?? null);
export const setOwner = user => inTx(['meta'], 'readwrite', st => req(st('meta').put(user, 'owner')));
export const clear = () => inTx(ALL, 'readwrite', st => Promise.all(ALL.map(name => req(st(name).clear()))));

/** True if something here hasn't reached the server. */
export const hasUnsynced = () => inTx(ALL, 'readonly', async st => {
  const entries = new Map((await req(st('sync').getAll())).map(e => [e.key, e]));
  const keys = [...(await req(st('notes').getAllKeys())).map(id => `n:${id}`), ...(await req(st('labels').getAllKeys())).map(id => `l:${id}`)];
  return keys.some(k => !entries.has(k)) || [...entries.values()].some(e => e.dirty);
});

/** A server database we haven't met: forget old positions and offer it everything. */
export const resetSync = epoch => inTx(ALL, 'readwrite', async st => {
  for (const e of await req(st('sync').getAll())) st('sync').put({ ...e, rev: 0, sent: null, dirty: true });
  st('meta').put({ epoch, cursor: 0 }, 'sync');
});

/** Next batch to push; remembers which versions were sent, in case the reply gets lost. */
export const takeDirty = (maxCount = 100, maxBytes = 1_000_000) => inTx(ALL, 'readwrite', async st => {
  const entries = new Map((await req(st('sync').getAll())).map(e => [e.key, e]));
  const data = new Map();
  for (const l of await req(st('labels').getAll())) data.set(`l:${l.id}`, l);
  for (const n of await req(st('notes').getAll())) data.set(`n:${n.id}`, n);
  for (const key of data.keys()) if (!entries.has(key)) entries.set(key, { key, rev: 0, sent: null, v: uuid(), dirty: true, deleted: false });
  const out = [];
  let bytes = 0;
  // Deletions first: they make room in a full account.
  for (const e of [...entries.values()].sort((a, b) => !!b.deleted - !!a.deleted)) {
    if (!e.dirty) continue;
    const d = data.get(e.key) ?? null;
    bytes += JSON.stringify(d).length * 2;
    if (out.length && (out.length >= maxCount || bytes > maxBytes)) break;
    out.push({ key: e.key, base: e.rev, v: e.v, deleted: !d, data: d });
    st('sync').put({ ...e, sent: e.v });
  }
  return out;
});

/**
 * Merges server changes in one transaction.
 * @returns {{touched: Set<string>, copies: Map<string, object>}} keys replaced here; note id -> its conflict copy
 */
export const applyChanges = (changes, cursor) => inTx(ALL, 'readwrite', async st => {
  const touched = new Set(), copies = new Map();
  for (const r of changes) {
    const id = r.key.slice(2), target = st(storeOf(r.key));
    const entry = await req(st('sync').get(r.key));
    const data = await req(target.get(id));
    const action = decide(entry, data, r);
    if (action === 'rebase') {
      st('sync').put({ key: r.key, v: uuid(), sent: null, deleted: !data, ...entry, dirty: true, rev: r.rev });
      continue;
    }
    if (action === 'copy') {
      const copy = conflictCopy(data, uuid());
      st('notes').put(copy);
      st('sync').put({ key: `n:${copy.id}`, rev: 0, v: uuid(), sent: null, dirty: true, deleted: false });
      copies.set(id, copy);
    }
    if (action !== 'clean') {
      if (r.deleted) target.delete(id); else target.put(r.data);
      touched.add(r.key);
    }
    // Keep only what is needed to recognise the next change; a deleted record needs nothing.
    if (r.deleted) st('sync').delete(r.key);
    else st('sync').put({ key: r.key, rev: r.rev, v: r.v, sent: null, dirty: false, deleted: false });
  }
  const meta = await req(st('meta').get('sync'));
  st('meta').put({ ...meta, cursor }, 'sync');
  return { touched, copies };
});
