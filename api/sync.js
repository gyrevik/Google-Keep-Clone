// Vercel Function: POST /api/sync
import { neon } from '@neondatabase/serverless';
import { createHandler } from '../lib/sync-core.js';

let handler;
export function POST(request) {
  if (!handler) {
    if (!process.env.DATABASE_URL) return Response.json({ error: 'The server has no database' }, { status: 503 });
    const sql = neon(process.env.DATABASE_URL);
    handler = createHandler({ query: (text, params) => sql.query(text, params), syncKey: process.env.SYNC_KEY });
  }
  return handler(request);
}
