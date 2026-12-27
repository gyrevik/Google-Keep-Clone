import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../public/logic.js';

const labels = [{ id: 'w', name: 'work' }, { id: 'u', name: 'urgent' }];
const n = (id, ls = [], x = {}) => L.makeNote({ id, title: id, labels: ls, ...x });
const notes = [n('both', ['w', 'u']), n('work', ['w']), n('urgent', ['u']), n('none'),
  n('hid', ['w'], { hidden: true }), n('arch', ['w'], { archived: true }), n('bin', ['w'], { trashed: 5, hidden: true })];
const ids = (s, q, e) => L.selectNotes(notes, labels, { ...L.DEFAULTS, ...s }, q, e).shown.map(x => x.id).sort();

test('focus mode shows nothing until a label is selected; off shows all', () => {
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids({ focus: false }), ['both', 'none', 'urgent', 'work']);
});
test('label combinations: all, any, unlabeled', () => {
  assert.deepEqual(ids({ selected: ['w'] }), ['both', 'work']);
  assert.deepEqual(ids({ selected: ['w', 'u'] }), ['both']);
  assert.deepEqual(ids({ selected: ['w', 'u'], match: 'any' }), ['both', 'urgent', 'work']);
  assert.deepEqual(ids({ selected: [L.UNLABELED] }), ['none']);
});
test('conceal switch controls hidden notes globally; trash always shows everything', () => {
  assert.deepEqual(ids({ selected: ['w'], conceal: false }), ['both', 'hid', 'work']);
  assert.deepEqual(ids({ view: 'archive' }), ['arch']);
  assert.deepEqual(ids({ view: 'trash' }), ['bin']);
});
test('sticky accumulates and toggles; non-sticky replaces', () => {
  let s = L.clickLabel(L.DEFAULTS, 'w');
  s = L.clickLabel(s, 'u');
  assert.deepEqual(s.selected, ['w', 'u']);
  assert.deepEqual(L.clickLabel(s, 'w').selected, ['u']);
  assert.deepEqual(L.clickLabel({ ...s, sticky: false }, 'w').selected, ['w']);
  assert.deepEqual(L.clickLabel(s, L.UNLABELED).selected, [L.UNLABELED]);
  const any = L.clickLabel({ ...s, match: 'any' }, L.UNLABELED);
  assert.equal(any.selected.length, 3);
  assert.deepEqual(L.setMatch(any, 'all').selected, ['w', 'u']);
  assert.deepEqual(L.clickLabel({ ...s, view: 'archive' }, 'w').selected, ['w', 'u']);
});
test('search stays in view, reports matches elsewhere, never reveals hidden ones', () => {
  const r = L.selectNotes(notes, labels, { ...L.DEFAULTS, selected: ['u'] }, 'work');
  assert.deepEqual(r.shown.map(x => x.id), ['both']);
  assert.equal(r.elsewhere, 2); // work, arch
  assert.deepEqual(ids({ selected: ['u'] }, 'work', true), ['arch', 'both', 'work']);
});
test('new notes inherit the selected labels, unless unlabeled notes show too', () => {
  assert.deepEqual(L.labelsForNewNote({ ...L.DEFAULTS, selected: ['w'] }), ['w']);
  assert.deepEqual(L.labelsForNewNote({ ...L.DEFAULTS, selected: ['w', L.UNLABELED] }), []);
});
test('settings drop deleted labels and bad values', () => {
  assert.deepEqual(L.cleanSettings({ selected: ['w', 'gone'], match: 'x', focus: 'no', auto: false }, labels), { ...L.DEFAULTS, auto: false, selected: ['w'] });
});
test('default view: links and unlabeled notes, until labels are picked', () => {
  const all = [...labels, { id: 'l', name: 'links ' }], U = L.UNLABELED;
  const first = L.cleanSettings(null, labels);
  assert.deepEqual([first.selected, first.match], [[U], 'any']);
  assert.deepEqual(L.defaultView(first, all).selected, ['l', U]); // the label arrived later
  const old = raw => L.cleanSettings(raw, all).selected;
  assert.deepEqual(old({ selected: ['w'] }), ['l', U]);
  assert.deepEqual(old({ selected: [], focus: false }), []);
  assert.deepEqual(old({ selected: ['w'], focus: false }), ['w']);
  const picked = L.clickLabel(L.cleanSettings(null, all), 'w');
  assert.deepEqual([picked.selected, picked.match], [['w'], 'all']); // starts fresh
  assert.deepEqual(L.cleanSettings(picked, all).selected, ['w']);
  assert.deepEqual(L.clickLabel(picked, 'u').selected, ['w', 'u']);
  assert.deepEqual(L.clickLabel(L.cleanSettings(null, all), 'l').selected, ['l']); // also one of the default ones
  assert.deepEqual(L.defaultView(L.clickLabel(picked, 'w'), all).selected, ['l', U]); // the last one off again
  assert.deepEqual(L.defaultView(L.clickNotes(picked), all).selected, ['l', U]);
  assert.deepEqual(L.defaultView(L.clickNotes({ ...picked, view: 'archive' }), all).selected, ['w']);
  assert.deepEqual(L.cleanSettings({ selected: [], auto: false }, all).selected, []); // cleared by hand
});
test('Takeout import maps fields, reuses labels, and is repeatable', () => {
  const json = { title: 'Buy', isTrashed: false, isPinned: true, isArchived: false, color: 'CERULEAN',
    userEditedTimestampUsec: 2000000000, createdTimestampUsec: 1000000000,
    listContent: [{ text: 'milk', isChecked: true }], labels: [{ name: 'Work' }, { name: 'shop' }], attachments: [{}] };
  const files = [{ name: 'Buy.json', json }, { name: 'Labels.json', json: { x: 1 } }];
  const p = L.planImport(files, [], labels);
  assert.equal(p.notes.length, 1);
  assert.deepEqual(p.labels.map(l => l.name), ['shop']);
  assert.deepEqual(p.notes[0].labels, ['w', p.labels[0].id]);
  assert.deepEqual(p.notes[0].items, [{ text: 'milk', done: true }]);
  assert.equal(p.notes[0].color, 'cerulean');
  assert.equal(p.notes[0].created, 1000000);
  assert.deepEqual([p.unreadable, p.attachments], [1, 1]);
  const again = L.planImport(files, p.notes, [...labels, ...p.labels]);
  assert.deepEqual([again.notes.length, again.skipped, again.labels.length], [0, 1, 0]);
});
test('backup restores into an empty app with labels remapped', () => {
  const json = JSON.parse(JSON.stringify({ app: 'focus-notes', notes, labels }));
  const p = L.planImport([{ name: 'b.json', json }], [], []);
  assert.equal(p.notes.length, notes.length);
  const both = p.notes.find(x => x.id === 'both');
  assert.deepEqual(both.labels, p.labels.map(l => l.id));
  assert.equal(p.notes.find(x => x.id === 'hid').hidden, true);
});
test('web addresses become links, the text around them does not', () => {
  const links = t => L.splitLinks(t).filter(p => p.url).map(p => p.url);
  const wiki = 'https://en.wikipedia.org/wiki/Alien_(film)';
  assert.deepEqual(L.splitLinks(`See (${wiki}), ok.`), ['See (', { url: wiki }, '), ok.']);
  assert.deepEqual(links('http://a.com/x?b=1#c\nHTTPS://B.com. and https://c.com/a.b!'), ['http://a.com/x?b=1#c', 'HTTPS://B.com', 'https://c.com/a.b']);
  assert.deepEqual(L.splitLinks('https://a.com/what?'), [{ url: 'https://a.com/what?' }]); // saved as is by the extension
  assert.deepEqual(L.splitLinks('javascript:alert(1) https:// a.com'), ['javascript:alert(1) https:// a.com']);
  assert.deepEqual(L.splitLinks(''), []);
});

test('shared links: address in any field, no duplicates, nothing shared', () => {
  const read = o => L.readShare('?' + new URLSearchParams(o));
  const u = 'https://a.com/x?b=1&c=2#d';
  assert.deepEqual(read({ 'share-title': 'A', 'share-url': u }), { title: 'A', text: u });
  assert.deepEqual(read({ 'share-title': 'A', 'share-text': `Look: ${u}`, 'share-url': u }), { title: 'A', text: `Look: ${u}` });
  assert.deepEqual(read({ 'share-text': 'Look', 'share-url': u }), { title: '', text: `Look\n${u}` });
  assert.deepEqual(read({ 'share-title': u, 'share-text': u }), { title: '', text: u });
  assert.deepEqual(read({ 'share-title': 'Only a title' }), { title: '', text: 'Only a title' });
  assert.equal(read({ 'share-title': ' ', 'share-text': '' }), null);
  assert.equal(read({ signin: 'failed' }), null);
});

test('moving a note changes only that note, and lasts', () => {
  const make = (id, created) => L.makeNote({ id, created });
  let all = [make('a', 4000), make('b', 3000), make('c', 2000), make('d', 1000)];
  const show = () => L.selectNotes(all, [], { ...L.DEFAULTS, focus: false }).shown.map(n => n.id).join('');
  const move = order => (id => {
    const out = L.placeNote([...order].map(x => all.find(n => n.id === x)), id);
    all = all.map(n => out.find(o => o.id === n.id) ?? n);
    return out.length;
  });
  assert.equal(show(), 'abcd');
  assert.equal(move('dabc')('d'), 1); // to the top
  assert.equal(show(), 'dabc');
  assert.equal(move('abcd')('d'), 1); // to the end
  assert.equal(show(), 'abcd');
  assert.equal(move('acbd')('c'), 1); // between two
  assert.equal(show(), 'acbd');
  all.push(make('e', 9000));
  assert.equal(show(), 'eacbd', 'new notes go on top');
  assert.equal(L.makeNote(JSON.parse(JSON.stringify(all.find(n => n.id === 'c')))).pos, all.find(n => n.id === 'c').pos, 'kept in backups');
  assert.ok(!('pos' in make('x', 1)));
});

test('moving works between notes of the same moment, and any number of times', () => {
  let all = 'abcdef'.split('').map(id => L.makeNote({ id, created: 1.8e12 }));
  const show = () => L.selectNotes(all, [], { ...L.DEFAULTS, focus: false }).shown.map(n => n.id);
  let seed = 7;
  const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 3000; i++) {
    const order = show(), [id] = order.splice(rnd(6), 1);
    order.splice(i % 2 ? 1 : rnd(6), 0, id);
    const out = L.placeNote(order.map(x => all.find(n => n.id === x)), id);
    all = all.map(n => out.find(o => o.id === n.id) ?? n);
    assert.deepEqual(show(), order);
  }
});

test('folders: tree order, rings and lost parents, what can go where', () => {
  const f = (id, parent = null, name = id) => ({ id, name, parent });
  const show = list => L.folderTree(list).map(x => '-'.repeat(x.depth) + x.name).join(' ');
  assert.equal(show([f('b'), f('a2', 'a', 'v10'), f('a'), f('a1', 'a', 'v9'), f('x', 'a1')]), 'a -v9 --x -v10 b');
  assert.equal(show([f('a', 'gone')]), 'a');
  assert.equal(show([f('a', 'a')]), 'a');
  assert.equal(show([f('a', 'b'), f('b', 'a'), f('c', 'b')]), 'a -b --c'); // each moved into the other
  assert.equal(show([f('c', 'b'), f('b', 'a'), f('a', 'c'), f('d', 'c')]), 'a -b --c ---d');
  const list = [f('a'), f('b', 'a'), f('c', 'b'), f('d')];
  assert.deepEqual([['a', 'c'], ['a', 'a'], ['c', 'a'], ['b', 'd'], ['c', null]].map(([id, to]) => L.canMoveFolder(list, id, to)), [false, false, true, true, true]);
});

test('folders: the default view leaves put-away notes out, labels and search find them', () => {
  const all = [L.makeNote({ id: 'loose' }), L.makeNote({ id: 'put', folder: 'f', labels: ['w'] }), L.makeNote({ id: 'bare', folder: 'f' }), L.makeNote({ id: 'old', folder: 'f', archived: true })];
  const folders = [{ id: 'f', name: 'F', parent: null }], w = [{ id: 'w', name: 'work' }];
  const see = (raw, q, e) => L.selectNotes(all, w, L.cleanSettings(raw, w, folders), q, e).shown.map(n => n.id).sort().join();
  assert.equal(see(null), 'loose');
  assert.equal(see({ view: 'folder', folder: 'f' }), 'bare,put');
  assert.equal(see({ view: 'folder', folder: 'gone' }), 'loose');
  assert.equal(see({ auto: false, selected: ['w'] }), 'put');
  assert.equal(see({ focus: false }), 'bare,loose,put');
  assert.equal(see(null, 'work', true), 'put');
  const p = L.planImport([{ name: 'b', json: JSON.parse(JSON.stringify({ app: 'focus-notes', notes: all, labels: w, folders })) }], [], []);
  assert.deepEqual([p.folders, p.notes.find(n => n.id === 'put').folder], [folders, 'f']);
});
