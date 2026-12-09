// Blockwave server v2. Node 18+, no dependencies.
//  - Sign-in: signed tokens (guest accounts).
//  - Weekly tournament: scores are accepted only if the server replays the moves and gets the same score.
//  - Rewarded ads: one-time codes plus AdMob's signed callback.
// Env: BW_SECRET (required, 24+ random chars), ALLOWED_ORIGIN, PORT, TRUST_CLIENT_ADS=1 (testing only).
import http from 'node:http';
import crypto from 'node:crypto';
import { replay } from './replay.mjs';
import db, {
  getAttempts,
  setAttempts,
  saveScore,
  getTopScores,
  getProfile,
  createProfile,
  addReward
} from './db.mjs';

const PORT = process.env.PORT || 3000;
const SECRET = process.env.BW_SECRET;
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const TRUST_CLIENT_ADS = process.env.TRUST_CLIENT_ADS === '1';
if (!SECRET || SECRET.length < 24) throw new Error('Set BW_SECRET to 24+ random characters');
const KINDS = new Set(['double_coins', 'revive', 'hint', 'gems_bonus', 'spin', 'daily_double']);

// Held in memory: these reset when the server restarts.
const nonces = new Map(), seenTx = new Set(), hits = new Map();

const weekKey = () => {
  const d = new Date(), k = d.getUTCDay() || 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - k + 1)).toISOString().slice(0, 10);
};

const sign = (p) => crypto.createHmac('sha256', SECRET).update(p).digest('base64url');

const makeToken = (uid) => {
  const p = Buffer.from(JSON.stringify({ uid, exp: Date.now() + 90 * 864e5 })).toString('base64url');
  return p + '.' + sign(p);
};

function userOf(req) {
  const [p, s] = (req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (!p || !s) return null;
  const a = Buffer.from(sign(p)), b = Buffer.from(s);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url'));
    return d.exp > Date.now() ? d.uid : null;
  } catch {
    return null;
  }
}

function limited(key, max = 60) {
  if (hits.size > 5e4) hits.clear();
  const m = Math.floor(Date.now() / 6e4), e = hits.get(key);
  if (!e || e.m !== m) {
    hits.set(key, { m, n: 1 });
    return false;
  }
  return ++e.n > max;
}

// STUB: add the real coins/gems here. Right now it only prints a message.
async function grant(uid, kind) {
  console.log('grant', uid, kind);
}

let keyCache = { at: 0, keys: [] };
async function admobKeys() {
  if (Date.now() - keyCache.at > 864e5) {
    const r = await fetch('https://www.gstatic.com/admob/reward/verifier-keys.json');
    keyCache = { at: Date.now(), keys: (await r.json()).keys };
  }
  return keyCache.keys;
}

async function verifySsv(url) { // AdMob signs everything before "&signature="
  const q = url.search.slice(1), i = q.indexOf('&signature=');
  if (i < 0) return false;
  const p = new URLSearchParams(q);
  const key = (await admobKeys()).find((k) => String(k.keyId) === p.get('key_id'));
  return !!key && crypto.verify('sha256', Buffer.from(q.slice(0, i)), key.pem, Buffer.from(p.get('signature'), 'base64url'));
}

const body = (req) => new Promise((ok) => {
  let s = '';
  req.on('data', (c) => { s += c; if (s.length > 2e5) req.destroy(); });
  req.on('end', () => { try { ok(JSON.parse(s) || {}); } catch { ok({}); } });
});

const send = (res, code, o) => {
  res.writeHead(code, {
    'content-type': 'application/json',
    'access-control-allow-origin': ORIGIN,
    'access-control-allow-headers': 'authorization,content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS'
  });
  res.end(JSON.stringify(o));
};

http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return send(res, 204, {});
    const url = new URL(req.url, 'http://x');

    // ---------- No sign-in needed ----------

    // Called by Google after a player finishes a rewarded ad
    if (req.method === 'GET' && url.pathname === '/admob/ssv') {
      if (!(await verifySsv(url))) return send(res, 403, { error: 'bad_signature' });
      const tx = url.searchParams.get('transaction_id');
      const n = nonces.get(url.searchParams.get('custom_data'));
      if (n && tx && !seenTx.has(tx)) {
        seenTx.add(tx);
        n.done = true;
      }
      return send(res, 200, { ok: true });
    }

    if (limited('ip:' + req.socket.remoteAddress, 120)) return send(res, 429, { error: 'slow_down' });

    if (req.method === 'POST' && url.pathname === '/auth/guest') {
      const uid = crypto.randomUUID();
      createProfile(uid, 'Player');
      return send(res, 200, { uid, token: makeToken(uid) });
    }

    // ---------- Sign-in needed from here down ----------

    const uid = userOf(req);
    if (!uid) return send(res, 401, { error: 'sign_in' });
    if (limited('u:' + uid)) return send(res, 429, { error: 'slow_down' });
    const b = req.method === 'POST' ? await body(req) : {};

    if (req.method === 'GET' && url.pathname === '/profile') {
      const profile = getProfile(uid);
      if (!profile) return send(res, 404, { error: 'profile_not_found' });
      return send(res, 200, profile);
    }

if (req.method === 'POST' && url.pathname === '/reward') {
  addReward(uid, {
    coins: Number(b.coins || 0),
    gems: Number(b.gems || 0),
    hints: Number(b.hints || 0),
    revives: Number(b.revives || 0),
    spins: Number(b.spins || 0)
  });

  return send(res, 200, {
    ok: true,
    profile: getProfile(uid)
  });
}
    if (req.method === 'POST' && url.pathname === '/ads/start') {
      if (!KINDS.has(b.kind)) return send(res, 400, { error: 'bad_kind' });
      for (const [key, v] of nonces) if (v.exp < Date.now()) nonces.delete(key);
      const nonce = crypto.randomUUID();
      nonces.set(nonce, { userId: uid, kind: b.kind, exp: Date.now() + 10 * 6e4, done: false, claimed: false });
      return send(res, 200, { nonce });
    }

    if (req.method === 'POST' && url.pathname === '/ads/claim') {
      const n = nonces.get(b.nonce);
      if (!n || n.userId !== uid || n.exp < Date.now() || n.claimed) return send(res, 400, { error: 'invalid' });
      if (TRUST_CLIENT_ADS && b.viewed) n.done = true;
      if (!n.done) return send(res, 200, { error: 'not_ready' });
      n.claimed = true;
      await grant(uid, n.kind);
      return send(res, 200, { ok: true, kind: n.kind });
    }

    if (req.method === 'POST' && url.pathname === '/score') {
      const week = weekKey();
      const name = String(b.name || 'Player').replace(/[^\w .-]/g, '').slice(0, 20) || 'Player';
      if (b.week !== week) return send(res, 400, { error: 'wrong_week' });
      const used = getAttempts(week, uid);
      if (used >= 3) return send(res, 429, { error: 'no_attempts_left' });
      const r = replay(week, b.moves);
      if (!r || r.score !== b.score) return send(res, 400, { error: 'score_not_verified' });
      setAttempts(week, uid, used + 1);
      saveScore(week, uid, name, r.score);
      return send(res, 200, { ok: true, pts: r.score });
    }

    if (req.method === 'GET' && url.pathname === '/attempts') {
      const used = getAttempts(weekKey(), uid);
      return send(res, 200, { week: weekKey(), used, remaining: Math.max(0, 3 - used) });
    }

    if (req.method === 'GET' && url.pathname === '/top') {
      return send(res, 200, { week: weekKey(), top: getTopScores(weekKey()) });
    }

    return send(res, 404, { error: 'not_found' });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: 'server' });
  }
}).listen(PORT, () => console.log('listening on ' + PORT));