// Xert FTP Strongman: a tiny local server (Node 18+, no dependencies).
//
//   npm start            then open http://localhost:8080
//
// It serves index.html and:
//   POST /api/token  a Xert access token made from the developer key in .env (XERT_CLIENT_ID, XERT_CLIENT_SECRET), for
//                    the engine, so the secret never reaches the browser. Without it the page asks for the key instead.
//   POST /api/save   "Save to Xert": signs the rider in with their username and password through the app client in .env
//                    (XERT_APP_CLIENT_ID, XERT_APP_CLIENT_SECRET: Xert gives a password login only to a client with a
//                    secret), uploads the ride's FIT file with the test's marks, and answers where the upload stands.
//                    The password is used for that one sign-in and is never stored or logged.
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
const APP_ID = process.env.XERT_APP_CLIENT_ID, APP_SECRET = process.env.XERT_APP_CLIENT_SECRET;
const basic = (id, secret) => 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64');

// Only these files are served: never .env or anything else in the folder.
const FILES = { '/': 'index.html', '/index.html': 'index.html' };

let cached = null; // { token, until }
async function token() {
  if (cached && Date.now() < cached.until) return cached.token;
  const res = await fetch(`${XERT}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basic(ID, SECRET) },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  if (!res.ok) throw new Error(`Xert answered ${res.status}: check XERT_CLIENT_ID and XERT_CLIENT_SECRET in .env`);
  const j = await res.json();
  cached = { token: j.access_token, until: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 120) * 1000 };
  return cached.token;
}

const body = (req, limit = 20e6) => new Promise((ok, no) => {
  const parts = []; let size = 0;
  req.on('data', (c) => { size += c.length; if (size > limit) { no(new Error('The ride is too large.')); req.destroy(); } else parts.push(c); });
  req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no);
});
const json = (res, status, obj) => res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(obj));

// Save to Xert: password sign-in (the rider's token lives only for this request), then POST /oauth/v2/upload.
async function save(req, res) {
  if (!APP_ID || !APP_SECRET) return json(res, 404, { error: 'no_app', message: 'Saving to Xert needs XERT_APP_CLIENT_ID and XERT_APP_CLIENT_SECRET in .env.' });
  const { username, password, fit, marks, apply, signature } = JSON.parse((await body(req)).toString('utf8'));
  if (!username || !password || !fit) return json(res, 400, { message: 'Send your username, password and the ride.' });
  const login = await fetch(`${XERT}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: basic(APP_ID, APP_SECRET) },
    body: new URLSearchParams({ grant_type: 'password', username, password }),
  });
  const lj = await login.json().catch(() => ({}));
  if (!login.ok || !lj.access_token) {
    const wrong = lj.error === 'invalid_grant';
    return json(res, wrong ? 401 : 502, { message: wrong ? 'That username and password were not accepted.' : `Xert refused the sign-in (${lj.error_description || lj.error || login.status}).` });
  }
  const auth = { Authorization: `Bearer ${lj.access_token}` };
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(fit, 'base64')], { type: 'application/octet-stream' }), `ftp-strongman-${Date.now()}.fit`);
  if (Array.isArray(marks) && marks.length) {
    form.append('wmsig', 'true');
    form.append('wmsig_marks', JSON.stringify(marks));
    form.append('wmsig_apply', apply ? 'true' : 'false');
    if (signature) form.append('wmsig_signature', JSON.stringify(signature));
  }
  const up = await fetch(`${XERT}/oauth/v2/upload`, { method: 'POST', headers: auth, body: form });
  const uj = await up.json().catch(() => ({}));
  if (!up.ok || !uj.activity) return json(res, up.status === 403 ? 403 : 502, { message: uj.message || `Xert refused the upload (${up.status}).` });
  // Wait a little for the analysis, so the link opens on a finished ride
  let act = uj.activity;
  for (let k = 0; k < 10 && act.status === 'processing'; k++) {
    await new Promise((r) => setTimeout(r, 1500));
    const st = await fetch(`${XERT}/oauth/v2/upload/${encodeURIComponent(act.path)}`, { headers: auth }).then((r) => r.json()).catch(() => null);
    if (st?.activity) act = st.activity;
  }
  json(res, 200, { status: act.status, url: act.url, path: act.path, message: act.message });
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
    if (path === '/api/save') {
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      return await save(req, res);
    }
    const file = FILES[path];
    if (!file) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }).end(await readFile(join(here, file)));
  } catch (e) {
    console.error(e.message);
    if (!res.headersSent) json(res, 502, { error: 'server_error', message: e.message });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Xert FTP Strongman: http://localhost:${PORT}`);
  console.log(ID && SECRET ? `Using the developer key ${ID} from .env (${XERT}).` : 'No key in .env: the page will ask for one.');
  console.log(APP_ID && APP_SECRET ? `Save to Xert: on, with the app client ${APP_ID}.` : 'Save to Xert: off (no XERT_APP_CLIENT_ID / XERT_APP_CLIENT_SECRET in .env).');
});
