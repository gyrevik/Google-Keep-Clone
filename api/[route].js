// Vercel Function for every /api/ address
import { neon } from '@neondatabase/serverless';
import { createServer } from '../lib/server.js';

let server;
function handle(request) {
  if (!server) {
    const { DATABASE_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SYNC_KEY } = process.env;
    if (!DATABASE_URL) return Response.json({ error: 'The server has no database' }, { status: 503 });
    const sql = neon(DATABASE_URL);
    server = createServer({ query: (text, params) => sql.query(text, params), clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, syncKey: SYNC_KEY });
  }
  return server(request);
}
export { handle as GET, handle as POST };
