// Pure rules: what is visible, what a click does, how imports are read. No DOM, no storage.

export const UNLABELED = '__unlabeled__';
export const COLORS = ['default', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'cerulean', 'purple', 'pink', 'brown', 'gray'];
export const DEFAULTS = {
  focus: true, sticky: true, conceal: true, // the three switches; `conceal` is shown reversed, as "Show hidden notes"
  match: 'all', // 'all' | 'any'
  selected: [],
  auto: true, // nothing picked by hand: `selected` and `match` follow defaultView()
  view: 'notes', // 'notes' | 'folder' | 'archive' | 'trash'
  folder: null, // the open one, in the folder view
  closed: [], // folders whose subfolders are folded away in the sidebar
};
export const LINKS = 'Links'; // the label given to links shared from other apps

/** Until someone picks labels, focus mode shows links and unlabeled notes. Call again when labels change. */
export function defaultView(s, labels) {
  if (!s.auto) return s;
  const links = labels.filter(l => l.name.trim().toLowerCase() === LINKS.toLowerCase()).map(l => l.id);
  return { ...s, match: 'any', selected: s.focus ? [...links, UNLABELED] : [] };
}

export function cleanSettings(raw, labels, folders = []) {
  const s = { ...DEFAULTS };
  for (const k of ['focus', 'sticky', 'conceal']) if (typeof raw?.[k] === 'boolean') s[k] = raw[k];
  if (raw?.match === 'any') s.match = 'any';
  if (['archive', 'trash'].includes(raw?.view)) s.view = raw.view;
  const real = id => folders.some(f => f.id === id);
  if (raw?.view === 'folder' && real(raw.folder)) Object.assign(s, { view: 'folder', folder: raw.folder });
  s.closed = Array.isArray(raw?.closed) ? raw.closed.filter(real) : [];
  const known = new Set([UNLABELED, ...labels.map(l => l.id)]);
  s.selected = Array.isArray(raw?.selected) ? raw.selected.filter(id => known.has(id)) : [];
  // Saved before there was a default view: keep it only where the default would hide notes that show now.
  s.auto = typeof raw?.auto === 'boolean' ? raw.auto : !(raw?.focus === false && s.selected.length);
  return defaultView(s, labels);
}

export function matchesLabels(note, s) {
  if (!s.selected.length) return !s.focus;
  const has = id => (id === UNLABELED ? !note.labels.length : note.labels.includes(id));
  return s.match === 'any' ? s.selected.some(has) : s.selected.every(has);
}

export function matchesSearch(note, labels, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const names = labels.filter(l => note.labels.includes(l.id)).map(l => l.name);
  return [note.title, note.text, ...note.items.map(i => i.text), ...names].join('\n').toLowerCase().includes(q);
}

const filed = note => !!note.folder;
/** The default view is for what hasn't been put away yet. Labels picked by hand find notes in folders too. */
export const isInbox = s => s.auto && s.focus;

const concealed = (note, s) => s.conceal && note.hidden;

export function inView(note, s) {
  // Trash shows everything, so "Empty trash" never deletes something you can't see.
  if (s.view === 'trash') return !!note.trashed;
  if (note.trashed || concealed(note, s)) return false;
  if (s.view === 'archive') return note.archived;
  if (note.archived) return false;
  if (s.view === 'folder') return note.folder === s.folder;
  return !(filed(note) && isInbox(s)) && matchesLabels(note, s);
}

// Highest first. `pos` is only there once a note has been moved; it's on the same scale as `created`, so new notes go on top.
const place = n => n.pos ?? n.created;
const byPlace = (a, b) => place(b) - place(a) || (a.id < b.id ? -1 : 1);

/**
 * `list` is a group of notes in its new order, and `id` the one that moved. Returns the notes to save:
 * just that one, unless its new neighbours are too close together to fit it between them.
 */
export function placeNote(list, id) {
  const i = list.findIndex(n => n.id === id);
  if (i < 0 || list.length < 2) return [];
  for (let lo = i, hi = i; ; lo = Math.max(0, lo - 1), hi = Math.min(list.length - 1, hi + 1)) {
    const all = lo === 0 && hi === list.length - 1;
    const count = hi - lo + 1;
    const above = lo > 0 ? place(list[lo - 1]) : null;
    const below = hi < list.length - 1 ? place(list[hi + 1]) : null;
    const top = above ?? (below ?? Math.max(...list.map(place))) + (below === null ? 1 : count + 1);
    const step = above !== null && below !== null ? (above - below) / (count + 1) : 1;
    if (!all && step < 0.01) continue;
    return list.slice(lo, hi + 1).map((n, k) => ({ ...n, pos: top - step * (k + 1) }));
  }
}

/** @returns {{shown: object[], elsewhere: number}} elsewhere = search matches outside the current view */
export function selectNotes(notes, labels, s, query = '', everywhere = false) {
  const hits = notes.filter(n => matchesSearch(n, labels, query));
  const searching = !!query.trim();
  const reachable = n => !n.trashed && !concealed(n, s);
  const shown = hits.filter(n => inView(n, s) || (searching && everywhere && reachable(n)));
  const seen = new Set(shown);
  const elsewhere = searching ? hits.filter(n => reachable(n) && !seen.has(n)).length : 0;
  shown.sort(byPlace);
  return { shown, elsewhere };
}

export function clickLabel(s, id) {
  // The first label picked by hand replaces the default view rather than adding to it.
  if (s.auto) return { ...s, view: 'notes', auto: false, match: 'all', selected: [id] };
  if (s.view !== 'notes' && s.selected.includes(id) && s.sticky) return { ...s, view: 'notes' };
  if (!s.sticky) return { ...s, view: 'notes', auto: false, selected: [id] };
  let selected = s.selected.includes(id) ? s.selected.filter(x => x !== id) : [...s.selected, id];
  // "Unlabeled AND work" can never match, so in All mode the two replace each other.
  if (s.match === 'all' && selected.includes(id)) {
    selected = id === UNLABELED ? [id] : selected.filter(x => x !== UNLABELED);
  }
  return { ...s, view: 'notes', auto: !selected.length, selected }; // none left: back to the default view
}

export function setMatch(s, match) {
  const selected = match === 'all' && s.selected.length > 1 ? s.selected.filter(x => x !== UNLABELED) : s.selected;
  return { ...s, match, auto: false, selected };
}

/** Back to the notes; a second click goes back to the default view. */
export function clickNotes(s) {
  return { ...s, view: 'notes', auto: s.auto || s.view === 'notes' || !s.sticky };
}

/** With Unlabeled selected, a new note shows without any label, so it gets none. */
export const labelsForNewNote = s => (s.view === 'notes' && !s.selected.includes(UNLABELED) ? s.selected : []);

const str = v => (typeof v === 'string' ? v : '');
const time = (v, fallback) => (Number.isFinite(v) && v > 0 ? v : fallback);

export function makeNote(raw = {}) {
  const now = Date.now();
  return {
    id: str(raw.id) || crypto.randomUUID(),
    type: raw.type === 'list' ? 'list' : 'text',
    title: str(raw.title),
    text: str(raw.text),
    items: (Array.isArray(raw.items) ? raw.items : []).map(i => ({ text: str(i?.text), done: !!i?.done })),
    labels: [...new Set((Array.isArray(raw.labels) ? raw.labels : []).filter(l => typeof l === 'string'))],
    color: COLORS.includes(raw.color) ? raw.color : 'default',
    pinned: !!raw.pinned, hidden: !!raw.hidden, archived: !!raw.archived,
    trashed: raw.trashed ? time(raw.trashed, now) : null,
    created: time(raw.created, now),
    updated: time(raw.updated, now),
    ...(Number.isFinite(raw.pos) && { pos: raw.pos }),
    ...(str(raw.folder) && { folder: raw.folder }),
  };
}

/**
 * Folders in the order they are listed, each with its depth and the ids from the top down to itself (path).
 * A folder whose parent is gone moves to the top. So does one of a ring, which two devices can make by
 * each moving a folder into the other's.
 */
export function folderTree(folders) {
  const byId = new Map(folders.map(f => [f.id, f]));
  const parent = f => {
    const ring = [];
    for (let x = byId.get(f.parent); x; x = byId.get(x.parent)) {
      if (x.id === f.id) return f.id < ring.sort()[0] || !ring.length ? null : f.parent;
      if (ring.includes(x.id)) break; // above f there is a ring that f isn't part of
      ring.push(x.id);
    }
    return byId.has(f.parent) ? f.parent : null;
  };
  const kids = new Map();
  for (const f of folders) {
    const p = parent(f);
    kids.set(p, [...(kids.get(p) ?? []), { id: f.id, name: f.name, parent: p }]);
  }
  const out = [];
  const add = (id, path) => {
    const list = (kids.get(id) ?? []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.id < b.id ? -1 : 1));
    for (const f of list) {
      const here = [...path, f.id];
      out.push({ ...f, depth: path.length, path: here, kids: kids.get(f.id)?.length ?? 0 });
      add(f.id, here);
    }
  };
  add(null, []);
  return out;
}
/** A folder can't go into itself or anything inside it. */
export const canMoveFolder = (folders, id, to) => !to || !folderTree(folders).find(f => f.id === to)?.path.includes(id);

/** What another app shared, from the page's address (see share_target in app.webmanifest). Null if nothing was. */
export function readShare(query) {
  const q = new URLSearchParams(query);
  let [title, text, url] = ['title', 'text', 'url'].map(k => (q.get(`share-${k}`) ?? '').trim());
  if (url && !text.includes(url)) text = text ? `${text}\n${url}` : url; // many apps put the address in the text
  if (!text) [title, text] = ['', title];
  if (title === text) title = '';
  return text ? { title, text } : null;
}

/** Splits text into plain strings and { url } parts. Only http(s) addresses become links. */
export function splitLinks(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"]+/gi)) {
    let url = m[0];
    // Punctuation after an address belongs to the sentence, unless the address is the whole text.
    while (url !== text.trim()) {
      const end = url.at(-1);
      const open = { ')': '(', ']': '[' }[end];
      if (open ? url.split(end).length <= url.split(open).length : !/[.,;:!?'*]/.test(end)) break;
      url = url.slice(0, -1);
    }
    if (!URL.canParse(url)) continue;
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push({ url });
    last = m.index + url.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export const isEmpty = n => !n.title.trim() && !n.text.trim() && !n.items.some(i => i.text.trim());

/** Reads one Google Takeout Keep note. Labels come back as names. Null if it isn't a note. */
export function fromTakeout(json, fileName) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  if (!('userEditedTimestampUsec' in json) || !('isTrashed' in json)) return null;
  const list = Array.isArray(json.listContent);
  const ms = v => Math.floor(Number(v) / 1000);
  const edited = ms(json.userEditedTimestampUsec);
  const created = ms(json.createdTimestampUsec) || edited;
  return {
    // Same export twice gives the same id, so importing again doesn't duplicate.
    note: makeNote({
      id: `keep:${created}:${fileName}`,
      type: list ? 'list' : 'text',
      title: json.title, text: json.textContent,
      items: list ? json.listContent.map(i => ({ text: i?.text, done: i?.isChecked })) : [],
      color: str(json.color).toLowerCase(),
      pinned: json.isPinned, archived: json.isArchived, trashed: json.isTrashed ? edited : null,
      created, updated: edited,
    }),
    labelNames: (Array.isArray(json.labels) ? json.labels : []).map(l => str(l?.name).trim()).filter(Boolean),
    attachments: Array.isArray(json.attachments) ? json.attachments.length : 0,
  };
}

/** Merges parsed files into existing data. Pure: returns only what must be written. */
export function planImport(files, notes, labels, folders = []) {
  const byName = new Map(labels.map(l => [l.name.toLowerCase(), l.id]));
  const byId = new Map(notes.map(n => [n.id, n]));
  const out = { notes: new Map(), labels: [], folders: [], skipped: 0, unreadable: 0, attachments: 0 };
  const labelId = name => {
    const key = name.toLowerCase();
    if (!byName.has(key)) {
      const l = { id: crypto.randomUUID(), name };
      byName.set(key, l.id);
      out.labels.push(l);
    }
    return byName.get(key);
  };
  const add = note => {
    const old = out.notes.get(note.id) ?? byId.get(note.id);
    if (old && old.updated >= note.updated) out.skipped++;
    else out.notes.set(note.id, note);
  };
  for (const { name, json } of files) {
    if (json?.app === 'focus-notes' && Array.isArray(json.notes)) {
      const map = new Map();
      for (const l of Array.isArray(json.labels) ? json.labels : []) {
        if (str(l?.name).trim()) map.set(l.id, labelId(l.name.trim()));
      }
      for (const f of Array.isArray(json.folders) ? json.folders : []) {
        if (str(f?.id) && str(f.name).trim() && ![...folders, ...out.folders].some(x => x.id === f.id)) out.folders.push({ id: f.id, name: f.name.trim(), parent: str(f.parent) || null });
      }
      for (const raw of json.notes) {
        const n = makeNote(raw);
        n.labels = [...new Set(n.labels.map(id => map.get(id)).filter(Boolean))];
        add(n);
      }
      continue;
    }
    const t = fromTakeout(json, name);
    if (!t) { out.unreadable++; continue; }
    t.note.labels = [...new Set(t.labelNames.map(labelId))];
    out.attachments += t.attachments;
    add(t.note);
  }
  out.notes = [...out.notes.values()];
  return out;
}
