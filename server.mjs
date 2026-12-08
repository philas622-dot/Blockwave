// Blockwave server v2. Node 18+, no dependencies.
//  - Sign-in: signed tokens (guest accounts now; swap in Apple/Google/email later by issuing the same token).
//  - Weekly tournament: scores are accepted only if the server REPLAYS the player's moves and gets the same score.
//  - Rewarded ads: one-time codes plus the ad network's signed callback.
// Env: BW_SECRET (required, 24+ random chars), ALLOWED_ORIGIN (your game's origin), PORT, TRUST_CLIENT_ADS=1 (weak, optional).
import http from 'node:http';
import crypto from 'node:crypto';
import { replay } from './replay.mjs';
import db, {
  getAttempts,
  setAttempts,
  saveScore,
  getTopScores
} from './db.mjs';

const PORT = process.env.PORT || 3000;
const SECRET = process.env.BW_SECRET;
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const TRUST_CLIENT_ADS = process.env.TRUST_CLIENT_ADS === '1';
if (!SECRET || SECRET.length < 24) throw new Error('Set BW_SECRET to 24+ random characters');
const KINDS = new Set(['double_coins', 'revive', 'hint', 'gems_bonus', 'spin', 'daily_double']);

// In-memory stores. Replace with your database before launch (they reset on restart).
const nonces = new Map(), seenTx = new Set(), boards = new Map(), attempts = new Map(), hits = new Map();

const weekKey = () => { const d = new Date(), k = d.getUTCDay() || 7; return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - k + 1)).toISOString().slice(0, 10); };
const sign = (p) => crypto.createHmac('sha256', SECRET).update(p).digest('base64url');
const makeToken = (uid) => { const p = Buffer.from(JSON.stringify({ uid, exp: Date.now() + 90 * 864e5 })).toString('base64url'); return p + '.' + sign(p); };
function userOf(req) {
  const [p, s] = (req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (!p || !s) return null;
  const a = Buffer.from(sign(p)), b = Buffer.from(s);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const d = JSON.parse(Buffer.from(p, 'base64url')); return d.exp > Date.now() ? d.uid : null; } catch { return null; }
}
function limited(key, max = 60) {
  if (hits.size > 5e4) hits.clear();
  const m = Math.floor(Date.now() / 6e4), e = hits.get(key);
  if (!e || e.m !== m) { hits.set(key, { m, n: 1 }); return false; }
  return ++e.n > max;
}
// STUB: apply a verified ad reward in your own economy code.
async function grant(uid, kind) { console.log('grant', uid, kind); }

let keyCache = { at: 0, keys: [] };
async function admobKeys() {
  if (Date.now() - keyCache.at > 864e5) keyCache = { at: Date.now(), keys: (await (await fetch('https://www.gstatic.com/admob/reward/verifier-keys.json')).json()).keys };
  return keyCache.keys;
}
async function verifySsv(url) { // AdMob signs everything before "&signature="
  const q = url.search.slice(1), i = q.indexOf('&signature=');
  if (i < 0) return false;
  const p = new URLSearchParams(q), key = (await admobKeys()).find((k) => String(k.keyId) === p.get('key_id'));
  return !!key && crypto.verify('sha256', Buffer.from(q.slice(0, i)), key.pem, Buffer.from(p.get('signature'), 'base64url'));
}

const body = (req) => new Promise((ok) => { let s = ''; req.on('data', (c) => { s += c; if (s.length > 2e5) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch { ok({}); } }); });
const send = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': ORIGIN, 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' }); res.end(JSON.stringify(o)); };

http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return send(res, 204, {});
    const url = new URL(req.url, 'http://x'), ip = req.socket.remoteAddress;
    if (limited('ip:' + ip, 120)) return send(res, 429, { error: 'slow_down' });

    if (req.method === 'POST' && url.pathname === '/auth/guest') { // limit guest creation per IP
      if (limited('guest:' + ip, 5)) return send(res, 429, { error: 'slow_down' });
      const uid = crypto.randomUUID();
      return send(res, 200, { uid, token: makeToken(uid) });
    }
    if (req.method === 'GET' && url.pathname === '/ads/ssv') { // your ad network's reward callback URL
      if (!(await verifySsv(url))) return send(res, 403, { error: 'bad_signature' });
      const tx = url.searchParams.get('transaction_id'), n = nonces.get(url.searchParams.get('custom_data'));
      if (tx && !seenTx.has(tx) && n) { seenTx.add(tx); n.done = true; }
      return send(res, 200, { ok: true });
    }

    const uid = userOf(req);
    if (!uid) return send(res, 401, { error: 'sign_in' });
    if (limited('u:' + uid)) return send(res, 429, { error: 'slow_down' });
    const b = req.method === 'POST' ? await body(req) : {};

    if (req.method === 'POST' && url.pathname === '/ads/nonce') {
      if (!KINDS.has(b.kind)) return send(res, 400, { error: 'bad_kind' });
      const nonce = crypto.randomBytes(16).toString('hex');
      nonces.set(nonce, { userId: uid, kind: b.kind, exp: Date.now() + 10 * 6e4, done: false, claimed: false });
      return send(res, 200, { nonce });
    }
    if (req.method === 'POST' && url.pathname === '/ads/claim') {
      const n = nonces.get(b.nonce);
      if (!n || n.userId !== uid || n.exp < Date.now() || n.claimed) return send(res, 400, { error: 'invalid' });
      if (TRUST_CLIENT_ADS && b.viewed) n.done = true;
      if (!n.done) return send(res, 200, { error: 'not_ready' });
      n.claimed = true; await grant(uid, n.kind);
      return send(res, 200, { ok: true, kind: n.kind });
    }
    if (req.method === 'POST' && url.pathname === '/score') { // weekly tournament: verified by replay
      const week = weekKey(), ak = uid + week, name = String(b.name || 'Player').replace(/[^\w .-]/g, '').slice(0, 20) || 'Player';
      if (b.week !== week) return send(res, 400, { error: 'wrong_week' });
      if (getAttempts(week, uid) >= 3) return send(res, 429, { error: 'no_attempts_left' });
      const r = replay(week, b.moves);
      if (!r || r.score !== b.score) return send(res, 400, { error: 'score_not_verified' });
      setAttempts(
  week,
  uid,
  getAttempts(week, uid) + 1
);saveScore(
  week,
  uid,
  name,
  r.score
);

return send(res, 200, { ok: true, pts: r.score });
    }
if (req.method === 'GET' && url.pathname === '/attempts') {
  const used = getAttempts(weekKey(), uid);

  return send(res, 200, {
    week: weekKey(),
    used,
    remaining: Math.max(0, 3 - used)
  });
}
    if (req.method === 'GET' && url.pathname === '/top') {
      return send(res, 200, {
  week: weekKey(),
  top: getTopScores(weekKey())
});
}
    send(res, 404, { error: 'not_found' });
  } catch (e) { console.error(e); send(res, 500, { error: 'server' }); }
}).listen(PORT, () => console.log('listening on ' + PORT));
