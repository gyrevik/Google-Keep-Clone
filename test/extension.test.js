import test from 'node:test';
import assert from 'node:assert/strict';
import { makeServer } from './lib/helpers.js';
import { makeNote } from '../public/logic.js';
import { linkNote, pull, saveLink, NO_STATE } from '../extension/core.js';

const server = async () => {
  const { sync } = await makeServer().signIn('a@x.test');
  return async body => {
    const r = await sync(body);
    assert.equal(r.status, 200);
    return r;
  };
};
const page = { url: 'https://example.com/a?b=1#c', title: 'Example' };

test('a saved link has exactly the fields the app expects', () => {
  const n = linkNote(page, ['x']);
  assert.deepEqual(n, makeNote(n));
  assert.equal(linkNote({ url: 'https://a.com/', title: 'a.com' }, []).title, '');
  assert.equal(linkNote({ url: 'https://a.com/', title: 'a' }, []).title, 'a');
});
test('creates the label once, reuses it by name, and survives a new database', async () => {
  let send = await server();
  let state = await saveLink(send, undefined, page, 'Links');
  state = await saveLink(send, state, page, ' links ');
  let all = (await send({ since: 0 })).changes;
  const labels = all.filter(c => c.key.startsWith('l:')), notes = all.filter(c => c.key.startsWith('n:'));
  assert.deepEqual([labels.length, notes.length], [1, 2]);
  assert.ok(notes.every(n => n.data.labels[0] === labels[0].data.id && n.data.text === page.url));

  await send({ since: 0, push: [{ key: labels[0].key, base: labels[0].rev, v: 'del', deleted: true, data: null }] });
  state = await pull(send, state);
  assert.deepEqual(state.labels, {}); // a deleted label is not reused

  send = await server();
  state = await saveLink(send, state, page, 'Links');
  all = (await send({ since: 0 })).changes;
  assert.equal(all.length, 2);
  await saveLink(send, NO_STATE, page, '');
  assert.deepEqual((await send({ since: 0 })).changes.at(-1).data.labels, []);
});
