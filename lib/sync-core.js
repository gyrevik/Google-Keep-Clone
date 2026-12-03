// The sync endpoint, independent of where it runs. `query(text, params)` resolves to an array of rows.
//
// Every stored record version gets the next number from one counter (rev). A device pushes a record
// with the rev it last saw (base); if another device got there first, the push is ignored and the
// device receives the newer version in `changes` and resolves it locally. Nothing is overwritten blindly.
import { createHash, timingSafeEqual } from 'node:crypto';

const PAGE = 200;
const MAX_BYTES = 3_000_000; // below Vercel's 4.5 MB request/response limit
const MAX_PUSH = 200;

const normalize = key => String(key ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const digest = x => createHash('sha256').update(x).digest();

const SCHEMA = [
  `create table if not exists sync_meta (id int primary key, rev bigint not null, epoch text not null)`,
  `create table if not exists sync_records (key text primary key, rev bigint not null, v text not null, deleted boolean not null, data text)`,
  `create index if not exists sync_records_rev on sync_records (rev)`,
  `insert into sync_meta values (1, 0, gen_random_uuid()::text) on conflict do nothing`,
];

// One statement, so it is atomic. Updating the counter locks it until commit, so revs become
// visible in order and a pull can't skip one that commits late.
const PUSH = `
with inp as (
  select * from json_to_recordset($1::json) as x(key text, base bigint, v text, deleted boolean, data text, ord int)
), m as (
  update sync_meta set rev = rev + (select count(*) from inp) where id = 1 returning rev
)
insert into sync_records as r (key, rev, v, deleted, data)
select inp.key, m.rev - inp.ord, inp.v, inp.deleted, inp.data from inp cross join m
on conflict (key) do update set rev = excluded.rev, v = excluded.v, deleted = excluded.deleted, data = excluded.data
where r.rev = (select base from inp where inp.key = excluded.key)
  or (r.deleted and not excluded.deleted)`; // bringing back a deleted record loses nothing;

function validPush(push) {
  if (!Array.isArray(push) || push.length > MAX_PUSH) return false;
  const keys = new Set(push.map(p => p?.key));
  return keys.size === push.length && push.every(p =>
    typeof p.key === 'string' && /^[nl]:.{1,400}$/.test(p.key) && !p.key.includes('\0')
    && Number.isSafeInteger(p.base) && p.base >= 0
    && typeof p.v === 'string' && /^[\w-]{1,64}$/.test(p.v)
    && typeof p.deleted === 'boolean'
    && (p.deleted || (p.data && typeof p.data === 'object')));
}

const reply = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export function createHandler({ query, syncKey }) {
  let ready;
  const migrate = async () => { for (const sql of SCHEMA) await query(sql, []); };
  const ensure = () => (ready ??= migrate().catch(migrate).catch(e => { ready = undefined; throw e; }));

  return async request => {
    const secret = normalize(syncKey);
    if (secret.length < 24) return reply(503, { error: 'The server has no SYNC_KEY' });
    const given = normalize(/^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1]);
    if (!timingSafeEqual(digest(given), digest(secret))) return reply(401, { error: 'Wrong sync key' });

    let body;
    try { body = await request.json(); } catch { return reply(400, { error: 'Bad request' }); }
    const { since, push = [] } = body ?? {};
    if (!Number.isSafeInteger(since) || since < 0 || !validPush(push)) return reply(400, { error: 'Bad request' });

    try {
      await ensure();
      if (push.length) {
        const rows = push.map((p, i) => ({
          key: p.key, base: p.base, v: p.v, deleted: p.deleted, ord: push.length - 1 - i,
          data: p.deleted ? null : JSON.stringify(p.data),
        }));
        await query(PUSH, [JSON.stringify(rows)]);
      }
      const [{ epoch }] = await query('select epoch from sync_meta where id = 1', []);
      const rows = await query('select key, rev, v, deleted, data from sync_records where rev > $1 order by rev limit $2', [since, PAGE + 1]);
      const changes = [];
      let bytes = 0;
      for (const r of rows.slice(0, PAGE)) {
        bytes += Buffer.byteLength(r.data ?? '');
        if (changes.length && bytes > MAX_BYTES) break;
        changes.push({ key: r.key, rev: Number(r.rev), v: r.v, deleted: r.deleted, data: r.data ? JSON.parse(r.data) : null });
      }
      return reply(200, { epoch, cursor: changes.at(-1)?.rev ?? since, more: changes.length < rows.length, changes });
    } catch (e) {
      console.error(e);
      return reply(500, { error: 'The sync database failed' });
    }
  };
}
