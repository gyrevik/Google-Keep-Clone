// Serves ./public to this computer only (127.0.0.1).
// "--sync" also runs accounts and sync on a throwaway in-memory database, with a pretend Google
// that signs you in as any address you type. For testing only; none of this is deployed.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT) || 4747; // Notes are stored per address: changing this makes the app look empty.
const root = fileURLToPath(new URL('./public', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const { headers: [{ headers: extra }] } = JSON.parse(await readFile(new URL('./vercel.json', import.meta.url), 'utf8'));
const security = Object.fromEntries(extra.map(x => [x.key, x.value]));

let api;
const pretend = new Map(); // code -> { email, nonce }
if (process.argv.includes('--sync')) {
  const { PGlite } = await import('@electric-sql/pglite');
  const { createServer: createApi } = await import('./lib/server.js');
  const db = new PGlite();
  api = createApi({
    query: async (q, p) => (await db.query(q, p)).rows, syncKey: process.env.SYNC_KEY, clientId: 'local', clientSecret: 'local',
    google: {
      authUrl: `http://localhost:${PORT}/pretend-google`,
      exchange: async ({ code }) => {
        const { email, nonce } = pretend.get(code);
        const claims = { iss: 'https://accounts.google.com', aud: 'local', sub: `local:${email}`, email, nonce, exp: Date.now() / 1000 + 60 };
        return { id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x` };
      },
    },
  });
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const path = decodeURIComponent(url.pathname);
    if (api && path === '/pretend-google') {
      const q = url.searchParams, email = q.get('email');
      if (!email) {
        const kept = ['redirect_uri', 'state', 'nonce'].map(k => `<input type="hidden" name="${k}" value="${q.get(k).replace(/[^\w:/.-]/g, '')}">`).join('');
        return res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<form>${kept}Pretend Google: sign in as <input name="email" type="email" required autofocus> <button>OK</button></form>`);
      }
      const code = crypto.randomUUID();
      pretend.set(code, { email, nonce: q.get('nonce') });
      return res.writeHead(302, { Location: `/api/callback?code=${code}&state=${q.get('state')}` }).end();
    }
    if (api && path.startsWith('/api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const r = await api(new Request(url, { method: req.method, body: chunks.length ? Buffer.concat(chunks) : undefined, headers: { cookie: req.headers.cookie ?? '' } }));
      res.writeHead(r.status, { ...Object.fromEntries(r.headers), 'set-cookie': r.headers.getSetCookie() });
      return res.end(await r.text());
    }
    const file = join(root, path === '/' ? 'index.html' : path);
    if (!file.startsWith(root + sep)) throw new Error('outside public');
    const body = await readFile(file);
    const type = types[extname(file)] ?? 'application/octet-stream';
    res.writeHead(200, { ...security, 'Content-Type': type === 'image/png' ? type : `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Focus Notes is probably already running.` : e);
  process.exit(1);
}).listen(PORT, '127.0.0.1', () => console.log(`Focus Notes: http://localhost:${PORT}`));
