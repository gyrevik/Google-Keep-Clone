// Everything under /api/, independent of where it runs: Google sign-in, sessions, and each account's notes.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { sync } from './sync-core.js';

const SESSION_DAYS = 180;
const FULL_BYTES = 400_000_000; // no new accounts beyond this; Neon's free plan holds 500 MB

const TABLES = [
  `create table if not exists accounts (id text primary key default gen_random_uuid()::text, google_id text not null unique, email text not null,
    rev bigint not null default 0, epoch text not null default gen_random_uuid()::text, created timestamptz not null default now())`,
  `create table if not exists sessions (hash text primary key, account text not null references accounts on delete cascade, expires timestamptz not null)`,
  `create table if not exists records (account text not null references accounts on delete cascade, key text not null, rev bigint not null,
    v text not null, deleted boolean not null, data text, primary key (account, key))`,
  `create index if not exists records_rev on records (account, rev)`,
];

// Before accounts there was one shared set of notes behind SYNC_KEY. Whoever proves they have the key gets it, once.
// Into a new account it goes unchanged, epoch included, so devices that synced before just carry on.
const CLAIM = `
with m as (
  update sync_meta set claimed_by = $1 where id = 1 and claimed_by is null returning rev, epoch
), old as (select rev from accounts where id = $1
), a as (
  update accounts set rev = accounts.rev + m.rev, epoch = case when accounts.rev = 0 then m.epoch else accounts.epoch end from m where id = $1
)
insert into records (account, key, rev, v, deleted, data)
select $1, r.key, old.rev + r.rev, r.v, r.deleted, r.data from sync_records r cross join m cross join old
on conflict do nothing`;

const hash = x => createHash('sha256').update(x).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const same = (a, b) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const cleanKey = x => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

const cookie = (name, value, seconds) => `__Host-${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (request, name) => new RegExp(`(?:^|;\\s*)__Host-${name}=([^;]*)`).exec(request.headers.get('cookie') ?? '')?.[1] ?? '';

const reply = (status, body, cookies = []) => {
  const r = Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  for (const c of cookies) r.headers.append('Set-Cookie', c);
  return r;
};
const redirect = (to, cookies = []) => {
  const r = new Response(null, { status: 302, headers: { Location: String(to), 'Cache-Control': 'no-store' } });
  for (const c of cookies) r.headers.append('Set-Cookie', c);
  return r;
};

/** Google's endpoints. Tests and the local server pass their own. */
export const GOOGLE = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  exchange: async params => {
    const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams(params) });
    if (!r.ok) throw new Error(`Google refused the code (${r.status})`);
    return r.json();
  },
};

export function createServer({ query: rawQuery, clientId, clientSecret, syncKey, google = GOOGLE, limit }) {
  const query = async (text, params = []) => {
    try { return await rawQuery(text, params); } catch (e) {
      if (e.code !== '42P01') throw e; // no such table: a new database
      for (const sql of TABLES) await rawQuery(sql, []);
      return rawQuery(text, params);
    }
  };

  async function getAccount(request) {
    const token = readCookie(request, 'session');
    if (!token) return null;
    const [a] = await query('select a.id, a.email, a.epoch from sessions s join accounts a on a.id = s.account where s.hash = $1 and s.expires > now()', [hash(token)]);
    return a ?? null;
  }

  function login(request) {
    if (!clientId || !clientSecret) return reply(503, { error: 'Sign-in is not set up on this server' });
    const [state, nonce, verifier] = [random(), random(), random()];
    const to = new URL(google.authUrl);
    to.search = new URLSearchParams({
      client_id: clientId, redirect_uri: `${new URL(request.url).origin}/api/callback`, response_type: 'code', scope: 'openid email',
      state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account',
    });
    return redirect(to, [cookie('login', [state, nonce, verifier].join('.'), 600)]);
  }

  async function callback(request) {
    const url = new URL(request.url);
    const clear = cookie('login', '', 0);
    const fail = why => redirect(`/?signin=${why}`, [clear]);
    const [state, nonce, verifier] = readCookie(request, 'login').split('.');
    if (!state || !verifier || !same(state, url.searchParams.get('state') ?? '')) return fail('failed');
    const code = url.searchParams.get('code');
    if (!code) return fail('cancelled');
    let who;
    try {
      const { id_token } = await google.exchange({
        client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: `${url.origin}/api/callback`,
      });
      // Received straight from Google over TLS, so the signature needs no separate check.
      who = JSON.parse(Buffer.from(id_token.split('.')[1], 'base64url').toString());
      if (who.aud !== clientId || who.nonce !== nonce || !(who.exp * 1000 > Date.now()) || !who.sub || !who.email
        || !['https://accounts.google.com', 'accounts.google.com'].includes(who.iss)) throw new Error('Unexpected identity token');
    } catch (e) {
      console.error(e);
      return fail('failed');
    }
    let [a] = await query('update accounts set email = $2 where google_id = $1 returning id', [who.sub, who.email]);
    if (!a) {
      const [{ size }] = await query('select pg_database_size(current_database()) as size');
      if (Number(size) > FULL_BYTES) return fail('full');
      [a] = await query('insert into accounts (google_id, email) values ($1, $2) on conflict (google_id) do update set email = excluded.email returning id', [who.sub, who.email]);
    }
    const token = random();
    await query('delete from sessions where expires < now()');
    await query(`insert into sessions values ($1, $2, now() + interval '${SESSION_DAYS} days')`, [hash(token), a.id]);
    return redirect('/?signin=ok', [clear, cookie('session', token, SESSION_DAYS * 86400)]);
  }

  async function claim(account, body) {
    const secret = cleanKey(syncKey);
    if (secret.length < 24 || !same(cleanKey(body?.key), secret)) return reply(403, { error: 'Wrong sync key' });
    try {
      await query('alter table sync_meta add column if not exists claimed_by text');
    } catch (e) {
      if (e.code === '42P01') return reply(404, { error: 'Nothing to move' });
      throw e;
    }
    await query(CLAIM, [account.id]);
    const [m] = await query('select claimed_by from sync_meta where id = 1');
    return m?.claimed_by === account.id ? reply(200, {}) : reply(403, { error: 'Those notes already belong to another account' });
  }

  const routes = {
    'GET login': login,
    'GET callback': callback,
    'GET me': async request => {
      const a = await getAccount(request);
      return a ? reply(200, { id: a.id, email: a.email }) : reply(401, { error: 'Not signed in' });
    },
    'POST logout': async request => {
      await query('delete from sessions where hash = $1', [hash(readCookie(request, 'session'))]);
      return reply(200, {}, [cookie('session', '', 0)]);
    },
    'POST sync': async (request, account, body) => reply(...await sync(query, account, body, limit)),
    'POST claim': (request, account, body) => claim(account, body),
    'POST delete-account': async (request, account, body) => {
      if (body?.user !== account.id) return reply(409, { error: 'Signed in as someone else' });
      await query('delete from accounts where id = $1', [account.id]);
      return reply(200, {}, [cookie('session', '', 0)]);
    },
  };

  return async request => {
    const name = new URL(request.url).pathname.replace(/^\/api\//, '');
    const route = Object.hasOwn(routes, `${request.method} ${name}`) && routes[`${request.method} ${name}`];
    if (!route) return reply(404, { error: 'Not found' });
    try {
      if (route.length < 2) return await route(request);
      const account = await getAccount(request);
      if (!account) return reply(401, { error: 'Not signed in' });
      let body;
      try { body = await request.json(); } catch { return reply(400, { error: 'Bad request' }); }
      return await route(request, account, body);
    } catch (e) {
      console.error(e);
      return reply(500, { error: 'The database failed' });
    }
  };
}
