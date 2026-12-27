import test from 'node:test';
import assert from 'node:assert/strict';
import { makeServer, rec, KEY } from './lib/helpers.js';

const s = makeServer();
const ann = await s.signIn('ann@x.test');
const call = ann.sync;

test('signing in: cookie is protected, wrong state, nonce, audience or expiry is refused', async () => {
  assert.equal(ann.to, '/?signin=ok');
  assert.match(ann.headers.getSetCookie().find(c => c.startsWith('__Host-session')), /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(ann.query.get('redirect_uri'), 'https://x.test/api/callback');
  assert.equal(ann.me.email, 'ann@x.test');
  for (const bad of [{ state: 'nope' }, { cookie: '' }, { cookie: '__Host-login=..' }, { claims: { nonce: 'n' } }, { claims: { aud: 'other' } }, { claims: { exp: 1 } }, { claims: { iss: 'https://evil.test' } }]) {
    const r = await s.signIn('ann@x.test', bad);
    assert.deepEqual([r.to, r.cookie], ['/?signin=failed', '']);
  }
  assert.equal((await s.signIn('ann@x.test')).me.id, ann.me.id); // again: same account
  assert.equal((await makeServer({ clientId: '' }).send('login')).status, 503);
});
test('without a valid session nothing is readable', async () => {
  for (const cookie of ['', '__Host-session=x', `__Host-session=${'a'.repeat(43)}`]) {
    for (const [name, body] of [['me'], ['sync', { user: ann.me.id, since: 0 }], ['claim', { key: KEY }], ['delete-account', { user: ann.me.id }]]) {
      assert.equal((await s.send(name, body, cookie)).status, 401);
    }
  }
  assert.equal((await s.send('sync', undefined, ann.cookie)).status, 404);
  assert.equal((await s.send('constructor', undefined, ann.cookie)).status, 404);
});
test('people only ever see and change their own notes, even with the same note id', async () => {
  const t = makeServer(), a = await t.signIn('a@x.test'), b = await t.signIn('b@x.test');
  const base = (await a.sync({ since: 0, push: [rec('n:1', 0, 'secret')] })).changes[0].rev;
  assert.deepEqual((await b.sync({ since: 0 })).changes, []);
  await b.sync({ since: 0, push: [rec('n:1', base, 'mine')] });
  await b.sync({ since: 0, push: [rec('n:1', base, 'del', null, true)] });
  assert.deepEqual((await a.sync({ since: 0 })).changes.map(c => c.v), ['secret']);
  // A device holding A's notes while B is signed in.
  assert.equal((await b.call('sync', { user: a.me.id, since: 0 })).status, 409);
  assert.equal((await b.call('sync', { since: 0 })).status, 409);
  assert.equal((await b.call('delete-account', { user: a.me.id })).status, 409);
  assert.equal((await b.call('delete-account', { user: b.me.id })).status, 200);
  assert.equal((await b.call('sync', { user: b.me.id, since: 0 })).status, 401);
  assert.equal((await t.db.query('select * from records')).rows.length, 1);
  await a.call('logout', {});
  assert.equal((await a.sync({ since: 0 })).status, 401);
});
test('the notes from before accounts go to the first person with the key, unchanged', async () => {
  const old = async t => {
    await t.db.exec(`create table sync_meta (id int primary key, rev bigint not null, epoch text not null);
      create table sync_records (key text primary key, rev bigint not null, v text not null, deleted boolean not null, data text);
      insert into sync_meta values (1, 9, 'old-epoch');
      insert into sync_records values ('n:1', 4, 'a', false, '{"t":1}'), ('n:2', 9, 'b', true, null)`);
  };
  const t = makeServer(); await old(t);
  const a = await t.signIn('a@x.test'), b = await t.signIn('b@x.test');
  assert.equal((await b.call('claim', { key: 'x'.repeat(28) })).status, 403);
  assert.equal((await a.call('claim', { key: KEY.toUpperCase() })).status, 200);
  assert.equal((await a.call('claim', { key: KEY })).status, 200); // second device
  assert.equal((await b.call('claim', { key: KEY })).status, 403);
  const r = await a.sync({ since: 0 });
  assert.deepEqual([r.epoch, r.cursor, r.changes.map(c => [c.key, c.rev, c.v, c.deleted])], ['old-epoch', 9, [['n:1', 4, 'a', false], ['n:2', 9, 'b', true]]]);
  assert.deepEqual((await b.sync({ since: 0 })).changes, []);
  assert.equal((await a.sync({ since: 9, push: [rec('n:3', 0, 'c')] })).changes[0].rev, 10);

  const u = makeServer(); await old(u); // into an account already in use
  const c = await u.signIn('c@x.test');
  await c.sync({ since: 0, push: [rec('n:1', 0, 'newer'), rec('n:9', 0, 'z')] });
  await c.call('claim', { key: KEY });
  const m = await c.sync({ since: 0 });
  assert.notEqual(m.epoch, 'old-epoch');
  assert.deepEqual(m.changes.map(x => [x.key, x.v, x.rev]), [['n:1', 'newer', 1], ['n:9', 'z', 2], ['n:2', 'b', 11]]);
  assert.equal((await ann.call('claim', { key: KEY })).status, 404); // a site that never had them
  assert.equal((await (await makeServer({ syncKey: '' }).signIn('d@x.test')).call('claim', { key: '' })).status, 403);
});
test('a full account takes no more, but can shrink', async () => {
  const t = await makeServer({ limit: 5000 }).signIn('a@x.test');
  const big = (n, base = 0) => rec('n:1', base, `v${n}`, { t: 'x'.repeat(n) });
  const r = await t.sync({ since: 0, push: [big(4000)] });
  assert.equal(r.status, 200);
  assert.equal((await t.sync({ since: 0, push: [rec('n:2', 0, 'a', { t: 'x'.repeat(1000) })] })).status, 413);
  assert.equal((await t.sync({ since: 0, push: [big(100, r.cursor), rec('n:2', 0, 'a', { t: 'x'.repeat(1000) })] })).status, 200);
});
test('rejects malformed input', async () => {
  for (const b of [{ since: -1 }, { since: 'x' }, { since: 0, push: [rec('x:1', 0, 'a')] }, { since: 0, push: [rec('n:1', 0, 'a'), rec('n:1', 0, 'b')] }]) {
    assert.equal((await call(b)).status, 400);
  }
  assert.equal((await ann.call('sync', null)).status, 400);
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

test('folders go only to devices that ask for them', async () => {
  const t = makeServer(), a = await t.signIn('a@x.test');
  await a.sync({ since: 0, folders: true, push: [rec('n:1', 0, 'n'), rec('f:1', 0, 'f')] });
  assert.deepEqual((await a.sync({ since: 0, folders: true })).changes.map(c => c.key).sort(), ['f:1', 'n:1']);
  assert.deepEqual((await a.sync({ since: 0 })).changes.map(c => c.key), ['n:1']);
});
