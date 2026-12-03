import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { createHandler } from '../lib/sync-core.js';

const KEY = 'abcd-efgh-jkmn-pqrs-tuvw-xyz2-3456';
const db = new PGlite();
const handler = createHandler({ query: async (q, p) => (await db.query(q, p)).rows, syncKey: KEY });
const call = async (body, key = KEY) => {
  const r = await handler(new Request('http://x/api/sync', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
};
const rec = (key, base, v, data = { t: v }, deleted = false) => ({ key, base, v, deleted, data: deleted ? null : data });

test('rejects missing, wrong and unset keys', async () => {
  assert.equal((await call({ since: 0 }, 'nope')).status, 401);
  assert.equal((await handler(new Request('http://x', { method: 'POST', body: '{}' }))).status, 401);
  assert.equal((await createHandler({ syncKey: undefined })(new Request('http://x', { method: 'POST' }))).status, 503);
  assert.equal((await call({ since: 0 }, 'ABCDEFGHJKMNPQRSTUVWXYZ23456')).status, 200); // typed without dashes
});
test('rejects malformed input', async () => {
  for (const b of [null, {}, { since: -1 }, { since: 0, push: [rec('x:1', 0, 'a')] }, { since: 0, push: [rec('n:1', 0, 'a'), rec('n:1', 0, 'b')] }]) {
    assert.equal((await call(b)).status, 400);
  }
});
test('accepts a push, ignores a stale one and returns the winner', async () => {
  const odd = { t: 'nul \u0000 lone \ud800 "quote" \\u0000 ünï 🎉' };
  const a = await call({ since: 0, push: [rec('n:1', 0, 'a', odd), rec('n:2', 0, 'b')] });
  assert.deepEqual(a.changes.map(c => c.key), ['n:1', 'n:2']);
  assert.deepEqual(a.changes[0].data, odd);
  const base = a.changes[0].rev;
  const ok = await call({ since: a.cursor, push: [rec('n:1', base, 'c')] });
  assert.deepEqual(ok.changes.map(c => c.v), ['c']);
  const stale = await call({ since: a.cursor, push: [rec('n:1', base, 'd'), rec('n:3', 0, 'e')] });
  assert.deepEqual(stale.changes.map(c => c.v), ['c', 'e']);
  const del = await call({ since: stale.cursor, push: [rec('n:1', ok.changes[0].rev, 'f', null, true)] });
  assert.deepEqual([del.changes[0].deleted, del.changes[0].data], [true, null]);
  assert.equal(del.epoch, a.epoch);
  // Re-imported on a device that no longer remembers the deletion.
  const back = await call({ since: del.cursor, push: [rec('n:1', 0, 'g')] });
  assert.deepEqual(back.changes.map(c => c.v), ['g']);
});
test('pages through many records, and by size', async () => {
  const start = (await call({ since: 0 })).cursor;
  for (let b = 0; b < 3; b++) await call({ since: start, push: Array.from({ length: 150 }, (_, i) => rec(`n:p${b}-${i}`, 0, 'x')) });
  let cursor = start, n = 0, pages = 0, r;
  do { r = await call({ since: cursor }); cursor = r.cursor; n += r.changes.length; pages++; } while (r.more);
  assert.deepEqual([n, pages], [450, 3]);
  const big = 'x'.repeat(2_000_000);
  for (const k of ['n:b1', 'n:b2']) await call({ since: cursor, push: [rec(k, 0, 'x', { big })] });
  r = await call({ since: cursor });
  assert.deepEqual([r.changes.length, r.more], [1, true]);
  r = await call({ since: r.cursor });
  assert.deepEqual([r.changes[0].key, r.more], ['n:b2', false]);
});
