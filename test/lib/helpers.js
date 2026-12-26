import { PGlite } from '@electric-sql/pglite';
import { createServer } from '../../lib/server.js';

export const KEY = 'abcd-efgh-jkmn-pqrs-tuvw-xyz2-3456';
export function makeServer(options = {}) {
  const db = new PGlite();
  const google = { authUrl: 'https://google.test/auth', next: null, exchange: async p => { google.params = p; return { id_token: `x.${Buffer.from(JSON.stringify(google.next)).toString('base64url')}.x` }; } };
  const server = createServer({ query: async (q, p) => (await db.query(q, p)).rows, clientId: 'cid', clientSecret: 'sec', syncKey: KEY, google, ...options });
  const cookiesOf = r => r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  const send = (name, body, cookie = '') => server(new Request(`https://x.test/api/${name}`, body === undefined ? { headers: { cookie } } : { method: 'POST', body: JSON.stringify(body), headers: { cookie } }));
  /** Goes through the whole sign-in; `change` tampers with the identity or the callback address. */
  async function signIn(email, change = {}) {
    const start = await send('login');
    const q = new URL(start.headers.get('location')).searchParams;
    google.next = { iss: 'https://accounts.google.com', aud: 'cid', sub: `g-${email}`, email, nonce: q.get('nonce'), exp: Date.now() / 1000 + 60, ...change.claims };
    const r = await send(`callback?code=c&state=${change.state ?? q.get('state')}`, undefined, change.cookie ?? cookiesOf(start));
    const cookie = /__Host-session=[^;]+/.exec(cookiesOf(r))?.[0] ?? '';
    const me = cookie ? await (await send('me', undefined, cookie)).json() : null;
    const call = async (name, body) => { const x = await send(name, body, cookie); return { status: x.status, ...(await x.json()) }; };
    return { to: r.headers.get('location'), cookie, me, call, sync: body => call('sync', { user: me.id, ...body }), headers: r.headers, query: q };
  }
  return { db, send, signIn, google };
}
export const rec = (key, base, v, data = { t: v }, deleted = false) => ({ key, base, v, deleted, data: deleted ? null : data });
