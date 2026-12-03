// Serves ./public to this computer only (127.0.0.1).
// "--sync" also runs the sync endpoint on a throwaway in-memory database, for testing.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT) || 4747; // Notes are stored per address: changing this makes the app look empty.
const root = fileURLToPath(new URL('./public', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const { headers: [{ headers: extra }] } = JSON.parse(await readFile(new URL('./vercel.json', import.meta.url), 'utf8'));
const security = Object.fromEntries(extra.map(x => [x.key, x.value]));

let sync;
if (process.argv.includes('--sync')) {
  const { PGlite } = await import('@electric-sql/pglite');
  const { createHandler } = await import('./lib/sync-core.js');
  const db = new PGlite();
  sync = createHandler({ query: async (q, p) => (await db.query(q, p)).rows, syncKey: process.env.SYNC_KEY });
}

createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (sync && path === '/api/sync' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const r = await sync(new Request('http://localhost/api/sync', { method: 'POST', body: Buffer.concat(chunks), headers: { authorization: req.headers.authorization ?? '' } }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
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
