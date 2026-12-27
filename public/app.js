import * as L from './logic.js';
import * as store from './store.js';
import { createSync, locked } from './sync.js';
import { makeDraggable } from './drag.js';
import { conflictCopy, mergeDuplicateLabels } from './merge.js';

const $ = id => document.getElementById(id);
const [main, side, search, editor, labelsDlg, syncDlg, toastEl, file] = ['main', 'side', 'search', 'editor', 'labelsDlg', 'syncDlg', 'toast', 'file'].map($);
const channel = new BroadcastChannel('focus-notes');
let notes = [], labels = [], s = { ...L.DEFAULTS };
let everywhere = false; // search results from outside the current view
let syncStatus = { state: 'off', message: '' };
let closed = false; // this tab's notes are no longer the ones on this device
let ed = null; // the open editor: { note (draft), isNew, dirty, timer }

/* ---------- DOM helpers (text is always set as text, never as HTML) ---------- */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || (k in el && typeof v !== 'string')) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  return el;
}
const PATHS = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  note: 'M5 4h14v11l-5 5H5zM14 20v-5h5',
  tag: 'M3 6h11l6 6-6 6H3z',
  untag: 'M3 6h11l6 6-6 6H3zM6 21 18 3',
  archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  pin: 'M9 3h6l-1 7 4 4H6l4-4zM12 14v7',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  hide: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM4 21 20 3',
  color: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z',
  list: 'M4 5h4v4H4zM4 15h4v4H4zM12 7h8M12 17h8',
  x: 'M6 6l12 12M18 6 6 18',
  sync: 'M4 11a8 8 0 0 1 14-4l2 2M20 4v5h-5M20 13a8 8 0 0 1-14 4l-2-2M4 20v-5h5',
  restore: 'M4 10h11a5 5 0 0 1 0 10h-4M8 6l-4 4 4 4',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const p = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', PATHS[name]);
  svg.append(p);
  return svg;
}
const iconBtn = (name, label, onclick, extra = {}) =>
  h('button', { class: 'icon', type: 'button', 'aria-label': label, title: label, onclick, ...extra }, icon(name));

let toastTimer;
function toast(msg, action, fn) {
  toastEl.replaceChildren(h('span', {}, msg), action ? h('button', { onclick: () => { toastEl.hidden = true; fn(); } }, action) : '');
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 7000);
}

/* ---------- welcome page ---------- */
/** Switches from the welcome page to the app, now and for later visits. */
function enter() {
  document.documentElement.classList.add('app');
  document.title = 'Notelamp';
  localStorage.setItem('notelamp-open', '1');
}
for (const b of document.querySelectorAll('[data-try]')) b.onclick = () => { enter(); scrollTo(0, 0); render(); document.querySelector('[data-k=new]').focus(); };

/* ---------- state ---------- */
const getNote = id => notes.find(n => n.id === id);
const sorted = () => [...labels].sort((a, b) => a.name.localeCompare(b.name));
const visible = () => L.selectNotes(notes, labels, s, search.value, everywhere);
const upsert = (arr, items = []) => {
  const m = new Map(arr.map(x => [x.id, x]));
  items.forEach(i => m.set(i.id, i));
  return [...m.values()];
};

async function commit(change) {
  if (closed) return false;
  notes = upsert(notes, change.notes).filter(n => !change.delNotes?.includes(n.id));
  labels = upsert(labels, change.labels).filter(l => !change.delLabels?.includes(l.id));
  s.selected = s.selected.filter(id => id === L.UNLABELED || labels.some(l => l.id === id));
  s = L.defaultView(s, labels);
  enter();
  render();
  try {
    await store.write(change);
    channel.postMessage('changed');
    sync.soon();
    return true;
  } catch (e) {
    console.error(e);
    toast(`Not saved: ${e?.message ?? e}. Keep this tab open and export a backup.`);
    return false;
  }
}
function patch(id, p) {
  const n = getNote(id);
  if (n) commit({ notes: [{ ...n, ...p, updated: Date.now() }] });
}
function setSettings(next) {
  s = L.defaultView(next, labels);
  everywhere = false;
  localStorage.setItem('focus-notes-settings', JSON.stringify(s));
  render();
}
async function reload() {
  const data = await store.load();
  labels = data.labels;
  const known = new Set(labels.map(l => l.id));
  notes = data.notes.map(n => ({ ...n, labels: n.labels.filter(id => known.has(id)) }));
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem('focus-notes-settings')); } catch { /* use defaults */ }
  s = L.cleanSettings(raw, labels);
  if (notes.length || await store.owner()) enter();
  render();
}
async function addLabel(name) {
  name = name.trim();
  if (!name) return null;
  const old = labels.find(l => l.name.toLowerCase() === name.toLowerCase());
  if (old) return old.id;
  const l = { id: crypto.randomUUID(), name };
  await commit({ labels: [l] });
  return l.id;
}

/* ---------- note actions ---------- */
// A note open in the editor is a draft; everywhere else it is the saved record.
const getLive = n => (ed?.note.id === n.id ? ed.note : getNote(n.id) ?? n);
function change(n, p) {
  if (ed?.note.id !== n.id) return patch(n.id, p);
  Object.assign(ed.note, p);
  ed.dirty = true;
  saveDraft();
  paintEditorChrome();
}
function flag(id, p, msg, undo) {
  patch(id, p);
  toast(msg, 'Undo', () => patch(id, undo));
}
function toggleHidden(n) {
  if (n.hidden) return patch(n.id, { hidden: false });
  flag(n.id, { hidden: true }, s.conceal ? 'Note hidden' : 'Marked hidden. It shows dimmed while "Conceal hidden notes" is off', { hidden: false });
}
function actions(n, inEditor) {
  // These move the note out of view, so the editor saves and closes first.
  const leave = fn => () => {
    if (inEditor) closeEditor();
    const cur = getNote(n.id);
    if (cur) fn(cur);
  };
  if (n.trashed) {
    return [
      iconBtn('restore', 'Restore', leave(() => patch(n.id, { trashed: null }))),
      iconBtn('trash', 'Delete forever', leave(() => { if (confirm('Delete this note forever? This cannot be undone.')) commit({ delNotes: [n.id] }); })),
    ];
  }
  return [
    iconBtn('pin', n.pinned ? 'Unpin' : 'Pin', () => change(n, { pinned: !getLive(n).pinned }), { 'aria-pressed': String(n.pinned), 'data-k': `pin${n.id}` }),
    iconBtn('tag', 'Labels', e => labelMenu(e.currentTarget, n)),
    iconBtn('color', 'Color', e => colorMenu(e.currentTarget, n)),
    iconBtn(n.hidden ? 'eye' : 'hide', n.hidden ? 'Unhide' : 'Hide', leave(toggleHidden)),
    iconBtn('archive', n.archived ? 'Unarchive' : 'Archive', leave(c => flag(c.id, { archived: !c.archived }, c.archived ? 'Note unarchived' : 'Note archived', { archived: c.archived }))),
    iconBtn('trash', 'Move to trash', leave(c => flag(c.id, { trashed: Date.now() }, 'Note moved to trash', { trashed: null }))),
  ];
}

function openMenu(anchor, menu) {
  document.querySelector('.menu')?.remove();
  // Anything outside an open modal dialog is inert, so the menu must live inside it.
  (anchor.closest('dialog') ?? document.body).append(menu);
  menu.popover = 'auto';
  menu.addEventListener('toggle', e => { if (e.newState === 'closed') menu.remove(); });
  const r = anchor.getBoundingClientRect();
  menu.showPopover();
  menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - menu.offsetHeight - 8))}px`;
}
function labelMenu(anchor, n) {
  const list = h('div');
  const fill = () => list.replaceChildren(...sorted().map(l => h('label', {},
    h('input', {
      type: 'checkbox', checked: getLive(n).labels.includes(l.id),
      onchange: e => {
        const cur = getLive(n).labels;
        change(n, { labels: e.target.checked ? [...cur, l.id] : cur.filter(x => x !== l.id) });
      },
    }), l.name)));
  fill();
  const input = h('input', {
    placeholder: 'New label, then Enter', 'aria-label': 'New label',
    onkeydown: async e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const id = await addLabel(input.value);
      if (id && !getLive(n).labels.includes(id)) change(n, { labels: [...getLive(n).labels, id] });
      input.value = '';
      fill();
    },
  });
  openMenu(anchor, h('div', { class: 'menu' }, input, list));
  input.focus();
}
function colorMenu(anchor, n) {
  const menu = h('div', { class: 'menu sw' }, L.COLORS.map(c => h('button', {
    type: 'button', 'data-color': c, title: c, 'aria-label': c, 'aria-pressed': String(getLive(n).color === c),
    onclick: () => { change(n, { color: c }); menu.hidePopover(); },
  })));
  openMenu(anchor, menu);
}

/* ---------- editor ---------- */
function newNote(type) {
  openEditor(L.makeNote({ type, labels: L.labelsForNewNote(s), items: type === 'list' ? [{ text: '', done: false }] : [] }), true);
}
function openEditor(note, isNew = false) {
  ed = { note: structuredClone(note), isNew, dirty: false, timer: 0 };
  const n = ed.note;
  const ro = !!n.trashed;
  const touched = () => {
    ed.dirty = true;
    clearTimeout(ed.timer);
    ed.timer = setTimeout(saveDraft, 300);
  };
  const body = h('div', { class: 'scroll' });
  const paintList = focusAt => {
    const row = (it, i) => h('div', { class: 'item' },
      h('input', { type: 'checkbox', checked: it.done, disabled: ro, 'aria-label': 'Done', onchange: e => { it.done = e.target.checked; touched(); paintList(); } }),
      h('input', {
        class: it.done ? 'done' : '', value: it.text, readOnly: ro, placeholder: 'List item', 'aria-label': `Item ${i + 1}`,
        oninput: e => { it.text = e.target.value; touched(); },
        onkeydown: e => {
          if (ro || e.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            n.items.splice(i + 1, 0, { text: '', done: false });
            touched();
            paintList(i + 1);
          } else if (e.key === 'Backspace' && !it.text && n.items.length > 1) {
            e.preventDefault();
            n.items.splice(i, 1);
            touched();
            paintList(Math.max(0, i - 1));
          }
        },
      }),
      !ro && iconBtn('x', 'Remove item', () => { n.items.splice(i, 1); touched(); paintList(); }));
    body.replaceChildren(...n.items.map(row),
      ro ? '' : h('button', { type: 'button', class: 'dim', onclick: () => { n.items.push({ text: '', done: false }); paintList(n.items.length - 1); } }, '+ List item'));
    if (focusAt != null) body.querySelectorAll('.item input:not([type=checkbox])')[focusAt]?.focus();
  };
  if (n.type === 'list') paintList();
  else body.append(h('textarea', { placeholder: 'Take a note…', 'aria-label': 'Note', value: n.text, readOnly: ro, oninput: e => { n.text = e.target.value; touched(); } }));

  editor.replaceChildren(
    h('input', { class: 'title', placeholder: 'Title', 'aria-label': 'Title', value: n.title, readOnly: ro, oninput: e => { n.title = e.target.value; touched(); } }),
    body, h('div', { id: 'edChips' }),
    h('div', { class: 'foot' }, h('div', { class: 'acts' }), h('button', { type: 'button', onclick: closeEditor }, 'Close')));
  paintEditorChrome();
  editor.showModal();
  if (!ro) body.querySelector('textarea, .item input:not([type=checkbox])')?.focus();
}
function paintEditorChrome() {
  editor.dataset.color = ed.note.color;
  $('edChips').replaceChildren(chips(ed.note));
  editor.querySelector('.acts').replaceChildren(...actions(ed.note, true));
}
function saveDraft() {
  if (!ed) return;
  clearTimeout(ed.timer);
  if (!ed.dirty || (ed.isNew && !getNote(ed.note.id) && L.isEmpty(ed.note))) return;
  ed.dirty = false;
  ed.note.updated = Date.now();
  return commit({ notes: [structuredClone(ed.note)] });
}
// Runs synchronously: the dialog's own "close" event fires later, after any follow-up action.
function closeEditor() {
  if (editor.open) editor.close();
  if (!ed) return;
  saveDraft();
  const { note, isNew } = ed;
  ed = null;
  const saved = getNote(note.id);
  if (isNew && saved && L.isEmpty(saved)) return void commit({ delNotes: [note.id] });
  // A saved note that lands outside the current filter would look lost, so say so.
  if (saved && !saved.trashed && !visible().shown.some(n => n.id === note.id)) {
    toast(saved.labels.length ? 'Saved, but outside the current view' : "Saved without a label, so it isn't in this view", 'Open', () => {
      const n = getNote(note.id);
      if (n) openEditor(n);
    });
  }
}
editor.addEventListener('close', () => { if (!editor.open) closeEditor(); }); // Escape key
for (const [d, close] of [[editor, closeEditor], [labelsDlg, () => labelsDlg.close()], [syncDlg, () => syncDlg.close()]]) {
  const outside = e => {
    const r = d.getBoundingClientRect();
    return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
  let down = false; // so dragging a text selection out of the dialog doesn't close it
  d.addEventListener('mousedown', e => { down = outside(e); });
  d.addEventListener('click', e => { if (down && outside(e)) close(); });
}
addEventListener('pagehide', saveDraft);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraft(); });

/* ---------- label editor ---------- */
function openLabels() {
  const paint = () => {
    const add = h('input', { placeholder: 'New label', 'aria-label': 'New label' });
    const submit = async e => {
      e.preventDefault();
      if (!await addLabel(add.value)) return;
      paint();
      labelsDlg.querySelector('input').focus();
    };
    const rename = l => e => {
      const name = e.target.value.trim();
      const clash = labels.some(x => x.id !== l.id && x.name.toLowerCase() === name.toLowerCase());
      if (!name || clash) e.target.value = getLabelName(l.id);
      else commit({ labels: [{ id: l.id, name }] });
    };
    const remove = l => () => {
      if (!confirm(`Delete the label "${getLabelName(l.id)}"? Its notes are kept.`)) return;
      const updated = Date.now();
      commit({
        delLabels: [l.id],
        notes: notes.filter(n => n.labels.includes(l.id)).map(n => ({ ...n, labels: n.labels.filter(x => x !== l.id), updated })),
      });
      paint();
    };
    labelsDlg.replaceChildren(h('h2', {}, 'Edit labels'),
      h('form', { class: 'row', onsubmit: submit }, add, h('button', {}, 'Add')),
      ...sorted().map(l => h('div', { class: 'row' },
        h('input', { value: l.name, 'aria-label': `Rename ${l.name}`, onchange: rename(l) }),
        iconBtn('trash', `Delete label ${l.name}`, remove(l)))),
      h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => labelsDlg.close() }, 'Done')));
  };
  paint();
  labelsDlg.showModal();
}
const getLabelName = id => labels.find(l => l.id === id)?.name ?? '';

/* ---------- sync ---------- */
async function showMerged({ touched, copies }) {
  if (ed) {
    const id = ed.note.id;
    let copy = copies.get(id);
    // Typed during the merge itself, so not saved yet: keep it as a separate note too.
    if (!copy && ed.dirty && touched.has(`n:${id}`)) copy = conflictCopy(ed.note, crypto.randomUUID());
    if (copy) {
      // Keep typing in your own version; the other device's version is the original note.
      ed.note.id = copy.id;
      ed.note.title = copy.title;
      editor.querySelector('.title').value = copy.title;
      touched.delete(`n:${id}`);
    }
  }
  await reload();
  const dup = mergeDuplicateLabels(notes, labels);
  if (dup) await commit(dup);
  if (ed && touched.has(`n:${ed.note.id}`)) {
    const fresh = getNote(ed.note.id);
    ed = null;
    editor.close();
    if (fresh) openEditor(fresh);
  }
  channel.postMessage('changed');
  if (copies.size) toast(`Edited on two devices at once. Both versions kept (conflict copies: ${copies.size})`);
}
const sync = createSync({
  before: async () => { await saveDraft(); },
  after: showMerged,
  status: setStatus,
  switched: () => leave(),
});
function setStatus(state, message) {
  syncStatus = { state, message };
  for (const el of document.querySelectorAll('[data-sync]')) {
    el.textContent = message;
    el.classList.toggle('bad', ['error', 'signin'].includes(state));
  }
}

/* ---------- account ---------- */
const OLD_KEY = 'focus-notes-sync-key'; // from before accounts
let me = null; // whose notes are on this device
let canSignIn = true;

async function call(name, body) {
  const r = await fetch(`/api/${name}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error ?? `The server answered ${r.status}`), { status: r.status });
  return data;
}
/** Starts the page over, without saving this tab's draft into someone else's notes. */
function leave(tellOthers) {
  ed = null;
  closed = true;
  if (tellOthers) channel.postMessage('leave');
  location.reload();
}

/** Decides what happens to the notes on this device when `user` signs in. Returns false to stay signed out. */
async function takeOver(user) {
  const old = await store.owner();
  if (old?.id === user.id) return true;
  if (old) {
    // Someone else's notes never go into this account.
    if (await store.hasUnsynced() && !confirm(`This browser still has notes of ${old.email} with changes that aren't synced.\n\nRemove them and continue as ${user.email}? To keep them, cancel and sign in as ${old.email}.`)) return false;
    await store.clear();
    localStorage.removeItem('focus-notes-settings');
  } else {
    const { notes: mine } = await store.load();
    if (mine.length && !confirm(`Add the notes in this browser (${mine.length}) to ${user.email}?\n\nCancel signs you out and leaves them as they are.`)) return false;
    const key = localStorage.getItem(OLD_KEY);
    if (key) {
      try { await call('claim', { key }); } catch (e) {
        if (!e.status || e.status >= 500) throw e; // try again next time
        toast(`Notes synced before weren't moved: ${e.message}. The notes in this browser were added.`);
      }
      localStorage.removeItem(OLD_KEY);
    }
  }
  await store.setOwner(user);
  return true;
}
async function startAccount() {
  me = await store.owner();
  setStatus('off', me ? 'Checking…' : 'Not signed in');
  const failed = new URLSearchParams(location.search).get('signin');
  if (failed) {
    history.replaceState(null, '', '/');
    if (failed !== 'ok') toast({ cancelled: 'Sign-in was cancelled', full: 'This site is full and takes no new accounts right now' }[failed] ?? "Sign-in didn't work. Please try again");
  }
  try {
    const user = await call('me');
    if (!await locked(() => takeOver(user))) {
      await call('logout', {});
      return setStatus(me ? 'signin' : 'off', me ? 'Sign in again to sync' : 'Not signed in');
    }
    me = user;
    await reload();
    channel.postMessage('changed');
  } catch (e) {
    if (e.status === 401) return setStatus(me ? 'signin' : 'off', me ? 'Sign in again to sync' : 'Not signed in');
    if (e.status === 404) { canSignIn = false; for (const a of document.querySelectorAll('#welcome [href="/api/login"]')) a.hidden = true; return setStatus('off', 'Off'); }
    if (e.status) console.error(e);
    if (!me) return setStatus('off', e.status ? e.message : 'Offline');
  }
  sync.start(me); // offline too: it retries by itself
}
async function signOut() {
  await saveDraft();
  await sync.now();
  if (await store.hasUnsynced() && !confirm("Some changes haven't been synced and will be lost. Sign out anyway?")) return;
  await end('logout', {});
}
async function deleteAccount() {
  if (!confirm(`Delete the account ${me.email} and all its notes, here and on the server? This cannot be undone.`)) return;
  await end('delete-account', { user: me.id });
}
async function end(name, body) {
  try {
    sync.stop();
    await locked(async () => { await call(name, body); await store.clear(); });
    localStorage.removeItem('focus-notes-settings');
    localStorage.removeItem('notelamp-open');
    leave(true);
  } catch (e) {
    toast(`That didn't work: ${e.status ? e.message : "you're offline"}`);
    sync.start(me);
  }
}
function openAccount() {
  const status = h('p', { class: 'dim', 'data-sync': '', role: 'status' });
  const done = h('button', { type: 'button', onclick: () => syncDlg.close() }, 'Done');
  const signIn = h('a', { class: 'primary', href: '/api/login' }, 'Sign in with Google');
  const on = me && syncStatus.state !== 'signin';
  syncDlg.replaceChildren(h('h2', {}, 'Account'), ...(me ? [h('p', {}, me.email), status] : []),
    ...(on ? [
      h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => sync.now() }, 'Sync now'), h('button', { type: 'button', onclick: signOut }, 'Sign out'), done),
      h('p', { class: 'dim' }, 'Signing out removes your notes from this browser. They stay in your account.'),
      h('button', { type: 'button', class: 'bad', onclick: deleteAccount }, 'Delete account')]
      : canSignIn ? [
        h('p', {}, me ? 'Your notes are still here. Sign in to sync them.' : 'Sign in to have your notes on all your devices. Until then they are only in this browser.'),
        h('div', { class: 'foot' }, done, signIn)]
        : [h('p', {}, 'Accounts are not available at this address. Your notes are kept in this browser.'), h('div', { class: 'foot' }, done)]),
    h('p', { class: 'dim' }, h('a', { href: '/privacy.html', target: '_blank' }, 'Privacy')));
  setStatus(syncStatus.state, syncStatus.message);
  if (!syncDlg.open) syncDlg.showModal();
}

/* ---------- sharing from other apps ---------- */
async function saveShared() {
  const shared = L.readShare(location.search);
  if (!shared) return;
  history.replaceState(null, '', '/'); // so reloading doesn't save it twice
  const note = L.makeNote({ ...shared, labels: [await addLabel(L.LINKS)] });
  if (!await commit({ notes: [note] })) return;
  if (await store.owner()) toast('Saved to Links', 'Open', () => { const n = getNote(note.id); if (n) openEditor(n); });
  else toast('Saved to Links, in this browser only', 'Sign in', openAccount);
}

/* ---------- import / export ---------- */
function exportBackup() {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'focus-notes', version: 1, labels, notes }, null, 1)], { type: 'application/json' }));
  h('a', { href: url, download: `notelamp-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
file.addEventListener('change', async () => {
  const files = await Promise.all([...file.files].map(async f => {
    try { return { name: f.name, json: JSON.parse(await f.text()) }; } catch { return { name: f.name, json: null }; }
  }));
  file.value = '';
  if (!files.length) return;
  const p = L.planImport(files, notes, labels);
  if (!await commit({ notes: p.notes, labels: p.labels })) return;
  toast([
    `Notes imported: ${p.notes.length}`,
    p.skipped && `already here: ${p.skipped}`,
    p.unreadable && `files that weren't notes: ${p.unreadable}`,
    p.attachments && `attachments left out: ${p.attachments}`,
  ].filter(Boolean).join(' · '));
});

/* ---------- rendering ---------- */
function chips(n) {
  const mine = sorted().filter(l => n.labels.includes(l.id));
  return mine.length ? h('div', { class: 'chips' }, mine.map(l => h('span', { class: 'chip' }, l.name))) : '';
}
const linked = text => L.splitLinks(text).map(p => (p.url ? h('a', { href: p.url, target: '_blank', rel: 'noopener noreferrer' }, p.url) : p));
function card(n) {
  const open = () => { const cur = getNote(n.id); if (cur) openEditor(cur); };
  const tick = i => e => patch(n.id, { items: getNote(n.id).items.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)) });
  const items = n.items.map((it, i) => ({ ...it, i })).sort((a, b) => a.done - b.done);
  const body = n.type === 'text'
    ? h('div', { class: 'body' }, n.text ? linked(n.text) : (n.title ? '' : h('span', { class: 'dim' }, 'Empty note')))
    : [
      ...items.slice(0, 10).map(it => h('div', { class: 'item' },
        h('input', { type: 'checkbox', checked: it.done, disabled: !!n.trashed, 'aria-label': it.text || 'Item', 'data-k': `it${n.id}:${it.i}`, onchange: tick(it.i) }),
        h('span', { class: it.done ? 'done' : '' }, linked(it.text)))),
      items.length > 10 && h('div', { class: 'dim' }, `+ ${items.length - 10} more`),
    ];
  return h('article', {
    class: `note${n.hidden ? ' ghost' : ''}`, 'data-color': n.color, 'data-k': `note${n.id}`, 'data-id': n.id, tabindex: '0',
    'aria-label': n.title || n.text.slice(0, 60) || 'Note',
    onclick: e => { if (!e.target.closest('button, input, a') && !String(getSelection())) open(); },
    onkeydown: e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); open(); } },
  }, n.title && h('h3', {}, n.title), body, chips(n), h('div', { class: 'acts' }, actions(n)));
}
const drag = makeDraggable(main, {
  canDrag: () => s.view !== 'trash' && !(narrow.matches && !document.body.classList.contains('noside')),
  drop: (order, id) => {
    const moved = L.placeNote(order.map(getNote).filter(Boolean), id);
    if (moved.length) commit({ notes: moved });
  },
  ended: () => render(),
});
// Masonry: 1px grid rows, each card spanning its own height.
function layoutGrid() {
  const cards = [...main.querySelectorAll('.note')];
  const heights = cards.map(c => c.offsetHeight);
  cards.forEach((c, i) => { c.style.gridRowEnd = `span ${heights[i] + 12}`; });
}
new ResizeObserver(layoutGrid).observe(main);

function emptyState() {
  if (search.value.trim()) return ['No matches in this view', ''];
  if (s.view === 'trash') return ['Trash is empty', ''];
  if (s.view === 'archive') return ['No archived notes', ''];
  if (!notes.length) return ['Ready when you are', 'Write a note, or use Import to bring in notes from Google Keep.'];
  if (!s.selected.length && s.focus) return ['Nothing selected', 'Pick a label on the left to see its notes. Pick several to narrow down.'];
  if (s.selected.length > 1 && s.match === 'all') return ['No notes have all of these labels', 'Switch to Any to see notes with at least one.'];
  return ['No notes here', ''];
}
function emptyTrash() {
  const ids = notes.filter(n => n.trashed).map(n => n.id);
  if (confirm(`Delete everything in the trash (${ids.length}) forever? This cannot be undone.`)) commit({ delNotes: ids });
}
function renderMain() {
  if (drag.active()) return; // drawn again when the note is dropped
  const scroll = main.scrollTop;
  const { shown, elsewhere } = visible();
  const out = [];
  if (s.view === 'notes') {
    out.push(h('div', { class: 'composer' }, h('button', { 'data-k': 'new', onclick: () => newNote('text') }, 'Take a note…'), iconBtn('list', 'New list', () => newNote('list'))));
  }
  if (s.view === 'trash' && shown.length && !search.value.trim()) {
    out.push(h('div', { class: 'bar' }, h('button', { onclick: emptyTrash }, 'Empty trash')));
  }
  if (elsewhere) {
    out.push(h('div', { class: 'bar' }, `${elsewhere} more ${elsewhere === 1 ? 'match' : 'matches'} elsewhere`,
      h('button', { onclick: () => { everywhere = true; renderMain(); } }, 'Show')));
  }
  if (!shown.length) {
    const [title, hint] = emptyState();
    out.push(h('div', { class: 'empty' }, h('b', {}, title), hint));
  }
  const pinned = s.view === 'notes' ? shown.filter(n => n.pinned) : [];
  const rest = shown.filter(n => !pinned.includes(n));
  if (pinned.length) out.push(h('h2', {}, 'Pinned'), h('div', { class: 'grid' }, pinned.map(card)));
  if (pinned.length && rest.length) out.push(h('h2', {}, 'Others'));
  if (rest.length) out.push(h('div', { class: 'grid' }, rest.map(card)));
  main.replaceChildren(...out);
  layoutGrid();
  main.scrollTop = scroll;
}
function renderSide() {
  const scroll = side.scrollTop;
  const active = notes.filter(n => !n.trashed && !n.archived && !(s.conceal && n.hidden));
  const inNotes = s.view === 'notes';
  const nav = (ic, name, on, onclick, k, count) => h('button', { class: 'nav', 'aria-pressed': String(on), 'data-k': k, onclick },
    icon(ic), h('span', { class: 'name' }, name), count != null && h('span', { class: 'count' }, String(count)));
  const label = (ic, id, name, count) => nav(ic, name, inNotes && s.selected.includes(id), () => setSettings(L.clickLabel(s, id)), `l${id}`, count);
  const toggle = (key, name, hint) => h('label', { class: 'switch' }, h('span', {}, name, h('small', {}, hint)),
    h('input', { type: 'checkbox', role: 'switch', checked: s[key], 'data-k': key, onchange: e => setSettings({ ...s, [key]: e.target.checked }) }));
  const seg = (m, name, title) => h('button', { 'aria-pressed': String(s.match === m), 'data-k': `m${m}`, title, onclick: () => setSettings(L.setMatch(s, m)) }, name);

  side.replaceChildren(
    nav('note', 'Notes', inNotes && (s.auto || !s.selected.length), () => setSettings(L.clickNotes(s)), 'notes'),
    h('div', { class: 'sec' }, 'Labels', h('span', {},
      s.selected.length > 0 && h('button', { onclick: () => setSettings({ ...s, auto: false, selected: [] }) }, 'Clear'),
      h('button', { onclick: openLabels }, 'Edit'))),
    s.selected.length > 1 ? h('div', { class: 'sec tight' }, 'Match', h('span', { class: 'seg' },
      seg('all', 'All', 'Notes with every selected label'), seg('any', 'Any', 'Notes with at least one selected label'))) : '',
    ...sorted().map(l => label('tag', l.id, l.name, active.filter(n => n.labels.includes(l.id)).length)),
    label('untag', L.UNLABELED, 'Unlabeled', active.filter(n => !n.labels.length).length),
    h('div', { class: 'sec' }, 'View'),
    toggle('focus', 'Focus mode', s.focus ? 'Only selected labels show' : 'All notes show, like Keep'),
    toggle('sticky', 'Sticky labels', s.sticky ? 'Clicks add up' : 'One label at a time'),
    toggle('conceal', 'Conceal hidden notes', s.conceal ? 'Hidden notes are gone' : 'Hidden notes show dimmed'),
    h('div', { class: 'sec' }, 'More'),
    nav('archive', 'Archive', s.view === 'archive', () => setSettings({ ...s, view: 'archive' }), 'archive'),
    nav('trash', 'Trash', s.view === 'trash', () => setSettings({ ...s, view: 'trash' }), 'trash'),
    h('button', { class: 'nav', 'data-k': 'sync', onclick: openAccount }, icon('sync'), h('span', { class: 'name' }, 'Account'), h('span', { class: 'count', 'data-sync': '' }, '')),
    h('div', { class: 'sec start' },
      h('button', { onclick: () => file.click(), title: 'Google Takeout .json files, or a Notelamp backup' }, 'Import'),
      h('button', { onclick: exportBackup }, 'Export backup')),
  );
  setStatus(syncStatus.state, syncStatus.message);
  side.scrollTop = scroll;
}
function render() {
  const key = document.activeElement?.dataset?.k;
  renderSide();
  renderMain();
  if (key && !document.querySelector('dialog[open]')) document.querySelector(`[data-k="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

/* ---------- start ---------- */
$('menuBtn').append(icon('menu'));
$('menuBtn').onclick = () => document.body.classList.toggle('noside');
const narrow = matchMedia('(max-width: 700px)');
if (narrow.matches) document.body.classList.add('noside');
// On a phone the sidebar covers the notes; tapping them closes it.
main.addEventListener('click', e => {
  if (!narrow.matches || document.body.classList.contains('noside')) return;
  e.stopPropagation();
  e.preventDefault(); // don't also follow a link under the finger
  document.body.classList.add('noside');
}, true);
search.addEventListener('input', () => { if (!search.value.trim()) everywhere = false; renderMain(); });
channel.onmessage = e => (e.data === 'leave' ? leave() : reload().catch(console.error));
reload().then(saveShared).then(startAccount).catch(e => { console.error(e); toast(`Couldn't open your notes: ${e?.message ?? e}`); });
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch(console.warn);
