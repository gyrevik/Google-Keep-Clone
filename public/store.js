// IndexedDB: one record per note, so two open tabs don't overwrite each other's notes.
let dbp;
const open = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('focus-notes', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('notes', { keyPath: 'id' });
    r.result.createObjectStore('labels', { keyPath: 'id' });
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
}));

const all = (tx, name) => new Promise((ok, no) => {
  const r = tx.objectStore(name).getAll();
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});

export async function load() {
  const tx = (await open()).transaction(['notes', 'labels']);
  const [notes, labels] = await Promise.all([all(tx, 'notes'), all(tx, 'labels')]);
  return { notes, labels };
}

/** One atomic write. */
export async function write({ notes = [], labels = [], delNotes = [], delLabels = [] }) {
  const tx = (await open()).transaction(['notes', 'labels'], 'readwrite');
  const N = tx.objectStore('notes'), L = tx.objectStore('labels');
  notes.forEach(n => N.put(n));
  labels.forEach(l => L.put(l));
  delNotes.forEach(id => N.delete(id));
  delLabels.forEach(id => L.delete(id));
  await new Promise((ok, no) => {
    tx.oncomplete = ok;
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}
