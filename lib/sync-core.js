// One account's sync request. `query(text, params)` resolves to an array of rows.
//
// Every stored record version gets the next number from its account's counter (rev). A device pushes a
// record with the rev it last saw (base); if another device got there first, the push is ignored and the
// device receives the newer version in `changes` and resolves it locally. Nothing is overwritten blindly.
const PAGE = 200;
const MAX_BYTES = 3_000_000; // below Vercel's 4.5 MB request/response limit
const MAX_PUSH = 200;
export const ACCOUNT_BYTES = 20_000_000;
const ROW_BYTES = 200; // rough cost of a record besides its data

// One statement, so it is atomic. Updating the counter locks the account until commit, so revs become
// visible in order and a pull can't skip one that commits late.
const PUSH = `
with inp as (
  select * from json_to_recordset($2::json) as x(key text, base bigint, v text, deleted boolean, data text, ord int)
), m as (
  update accounts set rev = rev + (select count(*) from inp) where id = $1 returning rev
)
insert into records as r (account, key, rev, v, deleted, data)
select $1, inp.key, m.rev - inp.ord, inp.v, inp.deleted, inp.data from inp cross join m
on conflict (account, key) do update set rev = excluded.rev, v = excluded.v, deleted = excluded.deleted, data = excluded.data
where r.rev = (select base from inp where inp.key = excluded.key)
  or (r.deleted and not excluded.deleted)`; // bringing back a deleted record loses nothing

const USAGE = `
select coalesce(sum(size), 0) as total, coalesce(sum(size) filter (where key in (select json_array_elements_text($2::json))), 0) as replaced
from (select key, ${ROW_BYTES} + coalesce(octet_length(data), 0) as size from records where account = $1) x`;

function validPush(push) {
  if (!Array.isArray(push) || push.length > MAX_PUSH) return false;
  const keys = new Set(push.map(p => p?.key));
  return keys.size === push.length && push.every(p =>
    typeof p.key === 'string' && /^[nlf]:.{1,400}$/.test(p.key) && !p.key.includes('\0')
    && Number.isSafeInteger(p.base) && p.base >= 0
    && typeof p.v === 'string' && /^[\w-]{1,64}$/.test(p.v)
    && typeof p.deleted === 'boolean'
    && (p.deleted || (p.data && typeof p.data === 'object')));
}

/** @returns {Promise<[number, object]>} status and body */
export async function sync(query, account, body, limit = ACCOUNT_BYTES) {
  const { since, push = [], user, folders = false } = body ?? {};
  if (!Number.isSafeInteger(since) || since < 0 || !validPush(push)) return [400, { error: 'Bad request' }];
  // The device says whose notes it holds. Someone else may have signed in since, in another tab.
  if (user !== account.id) return [409, { error: 'Signed in as someone else' }];

  if (push.length) {
    const rows = push.map((p, i) => ({
      key: p.key, base: p.base, v: p.v, deleted: p.deleted, ord: push.length - 1 - i,
      data: p.deleted ? null : JSON.stringify(p.data),
    }));
    const [use] = await query(USAGE, [account.id, JSON.stringify(rows.map(r => r.key))]);
    const added = rows.reduce((sum, r) => sum + ROW_BYTES + Buffer.byteLength(r.data ?? ''), 0) - Number(use.replaced);
    if (added > 0 && Number(use.total) + added > limit) return [413, { error: `Your account is full (${limit / 1e6} MB)` }];
    await query(PUSH, [account.id, JSON.stringify(rows)]);
  }
  // Versions from before folders, and the extension, would take a folder for a label. They don't ask for them.
  const rows = await query(`select key, rev, v, deleted, data from records where account = $1 and rev > $2 ${folders === true ? '' : "and key not like 'f:%'"} order by rev limit $3`, [account.id, since, PAGE + 1]);
  const changes = [];
  let bytes = 0;
  for (const r of rows.slice(0, PAGE)) {
    bytes += Buffer.byteLength(r.data ?? '');
    if (changes.length && bytes > MAX_BYTES) break;
    changes.push({ key: r.key, rev: Number(r.rev), v: r.v, deleted: r.deleted, data: r.data ? JSON.parse(r.data) : null });
  }
  return [200, { epoch: account.epoch, cursor: changes.at(-1)?.rev ?? since, more: changes.length < rows.length, changes }];
}
