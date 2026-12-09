// Xert FTP Strongman: a tiny local server (Node 18+, no dependencies).
//
//   npm start            then open http://localhost:8080
//
// It serves index.html and answers POST /api/token with a Xert access token made from the developer key in .env
// (XERT_CLIENT_ID, XERT_CLIENT_SECRET), so the secret never reaches the browser. Without a .env the page still works:
// it asks for the key in its settings dialog instead.
//
// It listens on localhost only: Web Bluetooth needs a secure context (localhost counts), and Xert's API allows browser
// calls (CORS) from localhost. Don't put it on the internet with your key in it: anyone who could reach it would get
// a token for your Xert account.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// .env: KEY=value lines; the real environment wins
try {
  for (const line of (await readFile(join(here, '.env'), 'utf8')).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trimStart().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch {}

const PORT = Number(process.env.PORT || 8080);
const XERT = (process.env.XERT_BASE || 'https://www.xertonline.com').replace(/\/$/, '');
const ID = process.env.XERT_CLIENT_ID, SECRET = process.env.XERT_CLIENT_SECRET;

// Only these files are served: never .env or anything else in the folder.
const FILES = { '/': 'index.html', '/index.html': 'index.html' };

let cached = null; // { token, until }
async function token() {
  if (cached && Date.now() < cached.until) return cached.token;
  const res = await fetch(`${XERT}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + Buffer.from(`${ID}:${SECRET}`).toString('base64') },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  if (!res.ok) throw new Error(`Xert answered ${res.status}: check XERT_CLIENT_ID and XERT_CLIENT_SECRET in .env`);
  const j = await res.json();
  cached = { token: j.access_token, until: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 120) * 1000 };
  return cached.token;
}

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (path === '/api/token') {
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      if (!ID || !SECRET) { res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"no_key"}'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ access_token: await token(), xert: XERT }));
      return;
    }
    const file = FILES[path];
    if (!file) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }).end(await readFile(join(here, file)));
  } catch (e) {
    console.error(e.message);
    res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.message }));
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Xert FTP Strongman: http://localhost:${PORT}`);
  console.log(ID && SECRET ? `Using the developer key ${ID} from .env (${XERT}).` : 'No key in .env: the page will ask for one.');
});
