import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, mergeDuplicateLabels } from '../public/merge.js';
import { makeNote } from '../public/logic.js';

const note = (text, x = {}) => makeNote({ id: '1', text, ...x });
const entry = x => ({ key: 'n:1', rev: 5, v: 'mine', sent: null, dirty: true, deleted: false, ...x });
const remote = (data, x = {}) => ({ key: 'n:1', rev: 9, v: 'theirs', deleted: !data, data, ...x });

test('unchanged or unknown records take the server version', () => {
  assert.equal(decide(undefined, undefined, remote(note('a'))), 'remote');
  assert.equal(decide(entry({ dirty: false }), note('a'), remote(note('b'))), 'remote');
  assert.equal(decide(entry({ dirty: false }), note('a'), remote(null)), 'remote');
});
test('our own push coming back never makes a copy', () => {
  assert.equal(decide(entry(), note('a'), remote(note('a'), { v: 'mine' })), 'clean');
  assert.equal(decide(entry({ sent: 'earlier' }), note('abc'), remote(note('a'), { v: 'earlier' })), 'rebase');
  assert.equal(decide(entry({ deleted: true }), undefined, remote(null, { v: 'mine' })), 'clean');
});
test('both edited the words: keep both; only flags differ: ours', () => {
  assert.equal(decide(entry(), note('a'), remote(note('b'))), 'copy');
  assert.equal(decide(entry(), note('a', { pinned: true }), remote(note('a'))), 'rebase');
  assert.equal(decide(undefined, note('a'), remote(note('a', { hidden: true }))), 'remote');
  assert.equal(decide(undefined, note('a'), remote(note('b'))), 'copy');
});
test('an edit beats a delete, on either side', () => {
  assert.equal(decide(entry(), note('a'), remote(null)), 'rebase');
  assert.equal(decide(entry({ deleted: true }), undefined, remote(note('b'))), 'remote');
});
test('duplicate labels merge to the same id everywhere', () => {
  const labels = [{ id: 'b', name: 'Work' }, { id: 'a', name: 'work' }, { id: 'c', name: 'x' }];
  const m = mergeDuplicateLabels([note('t', { labels: ['a', 'b', 'c'] })], labels);
  assert.deepEqual([m.delLabels, m.notes[0].labels], [['b'], ['a', 'c']]);
  assert.equal(mergeDuplicateLabels([], labels.slice(1)), null);
});
