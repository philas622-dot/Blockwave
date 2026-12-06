'use strict';
/* Blockwave: 8x8 drag-and-drop block puzzle with a points + diamonds economy. */

const SIZE = 8;
const ROW_TARGET = 6;            // a row clears when it holds EXACTLY this many blocks
const AD_SECONDS = 3;            // length of the simulated ad
const AD_DIAMONDS = 5;           // diamonds granted by a finished ad
const AD_COOLDOWN_MS = 15000;    // pause between diamond ads
const SHUFFLE_COST = 3;          // diamonds spent to re-deal the tray
const COLORS = ['#22d3ee', '#a78bfa', '#f472b6', '#a3e635', '#fbbf24'];
const SHAPES = [['1'], ['11'], ['111'], ['1111'], ['1', '1'], ['1', '1', '1'], ['11', '11'], ['111', '111', '111'],
  ['10', '11'], ['01', '11'], ['11', '10'], ['11', '01'], ['100', '100', '111'], ['111', '010']]
  .map((rows) => rows.map((r) => [...r].map(Number)));

/* ---------- Economy manager: points, diamonds, simulated ads ---------- */
class Economy {
  constructor(key = 'blockwave_economy_v1') {
    this.key = key;
    this.s = { points: 0, diamonds: 5, best: 0, lastAd: 0 };
    try { Object.assign(this.s, JSON.parse(localStorage.getItem(key)) || {}); } catch (e) {}
    this.s.points = 0; // points belong to the current run
    this.listeners = [];
  }
  onChange(fn) { this.listeners.push(fn); }
  _commit() {
    try { localStorage.setItem(this.key, JSON.stringify(this.s)); } catch (e) {}
    this.listeners.forEach((fn) => fn(this.s));
  }
  addPoints(n) { this.s.points += n; this.s.best = Math.max(this.s.best, this.s.points); this._commit(); }
  resetPoints() { this.s.points = 0; this._commit(); }
  addDiamonds(n) { this.s.diamonds += n; this._commit(); }
  spendDiamonds(n) {                     // returns false if the player cannot afford it
    if (this.s.diamonds < n) return false;
    this.s.diamonds -= n; this._commit(); return true;
  }
  adCooldownLeft() { return Math.max(0, Math.ceil((this.s.lastAd + AD_COOLDOWN_MS - Date.now()) / 1000)); }
  /* Simulated ad: resolves true when the countdown ends, false if the player closes it (abort signal). */
  simulateWatchAd({ seconds = AD_SECONDS, onTick = () => {}, signal } = {}) {
    return new Promise((resolve) => {
      let left = seconds;
      onTick(left);
      const timer = setInterval(() => { left -= 1; onTick(left); if (left <= 0) { clearInterval(timer); resolve(true); } }, 1000);
      if (signal) signal.addEventListener('abort', () => { clearInterval(timer); resolve(false); }, { once: true });
    });
  }
  grantAdDiamonds() { this.s.lastAd = Date.now(); this.addDiamonds(AD_DIAMONDS); }
}

/* ---------- Game ---------- */
const $ = (id) => document.getElementById(id);
const eco = new Economy();
const boardEl = $('board'), trayEl = $('tray');
const cellEls = [];
let grid = Array(SIZE * SIZE).fill(-1), tray = [], over = true, drag = null, adAbort = null;

for (let i = 0; i < SIZE * SIZE; i++) { const d = document.createElement('div'); d.className = 'cell'; boardEl.appendChild(d); cellEls.push(d); }

const randomPiece = () => ({ m: SHAPES[Math.random() * SHAPES.length | 0], c: Math.random() * COLORS.length | 0 });
const cellsOf = (m) => { const o = []; m.forEach((row, r) => row.forEach((v, c) => v && o.push([r, c]))); return o; };
const fits = (m, r, c) => cellsOf(m).every(([y, x]) => {
  const R = r + y, C = c + x;
  return R >= 0 && R < SIZE && C >= 0 && C < SIZE && grid[R * SIZE + C] < 0;
});
const pieceFits = (p) => { for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) if (fits(p.m, r, c)) return true; return false; };
const anyFit = () => tray.some((p) => p && pieceFits(p));
function deal() { for (let i = 0; i < 30; i++) { tray = [randomPiece(), randomPiece(), randomPiece()]; if (anyFit()) break; } }
const cellSize = () => boardEl.getBoundingClientRect().width / SIZE;

function paint(prev) {
  const pv = new Set();
  if (prev) cellsOf(prev.p.m).forEach(([y, x]) => {
    const R = prev.r + y, C = prev.c + x;
    if (R >= 0 && R < SIZE && C >= 0 && C < SIZE) pv.add(R * SIZE + C);
  });
  cellEls.forEach((d, i) => {
    const v = grid[i], showPv = pv.has(i);
    d.className = 'cell' + (v >= 0 ? ' on' : '') + (showPv ? (prev.ok ? ' pv' : ' bad') : '');
    d.style.setProperty('--c', showPv && prev.ok ? COLORS[prev.p.c] : v >= 0 ? COLORS[v] : 'transparent');
  });
}
function renderTray() {
  trayEl.innerHTML = '';
  tray.forEach((p, i) => {
    const d = document.createElement('div');
    d.className = 'piece' + (p ? '' : ' used'); d.dataset.i = i;
    if (p) {
      d.style.gridTemplateColumns = `repeat(${p.m[0].length}, auto)`;
      p.m.forEach((row) => row.forEach((v) => { const b = document.createElement('i'); if (!v) b.className = 'e'; b.style.setProperty('--c', COLORS[p.c]); d.appendChild(b); }));
    }
    trayEl.appendChild(d);
  });
}
function renderHud() {
  $('points').textContent = eco.s.points; $('best').textContent = eco.s.best; $('diamonds').textContent = eco.s.diamonds;
  const wait = eco.adCooldownLeft();
  $('adBtn').disabled = wait > 0 || !!adAbort;
  $('adBtn').textContent = wait > 0 ? `Ad ready in ${wait}s` : `Watch ad: +${AD_DIAMONDS} diamonds`;
  $('shuffleBtn').disabled = over || eco.s.diamonds < SHUFFLE_COST;
}
const say = (t) => { $('msg').textContent = t; };
eco.onChange(renderHud);
setInterval(renderHud, 1000);

function newGame() {
  grid = Array(SIZE * SIZE).fill(-1); over = false; eco.resetPoints(); deal();
  $('end').hidden = true; $('start').hidden = true;
  paint(); renderTray(); renderHud(); say('Drag a piece onto the board. A row clears when it holds exactly 6 blocks.');
}

/* Place a piece, then clear every row holding exactly ROW_TARGET blocks (1 point each). */
function place(i, r, c) {
  const p = tray[i];
  cellsOf(p.m).forEach(([y, x]) => { grid[(r + y) * SIZE + c + x] = p.c; });
  tray[i] = null;
  const rows = [];
  for (let y = 0; y < SIZE; y++) {
    let n = 0;
    for (let x = 0; x < SIZE; x++) if (grid[y * SIZE + x] >= 0) n++;
    if (n === ROW_TARGET) rows.push(y);
  }
  rows.forEach((y) => { for (let x = 0; x < SIZE; x++) grid[y * SIZE + x] = -1; });
  if (rows.length) { eco.addPoints(rows.length); say(`Row cleared: +${rows.length} point${rows.length > 1 ? 's' : ''}`); }
  if (tray.every((t) => !t)) deal();
  paint(); renderTray();
  if (!anyFit()) gameOver();
}
function gameOver() { over = true; $('finalPoints').textContent = eco.s.points; $('end').hidden = false; renderHud(); }

/* ---------- Drag and drop (mouse, touch and pen via pointer events) ---------- */
trayEl.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.piece');
  if (!el || over || drag || adAbort) return;
  const i = +el.dataset.i, p = tray[i];
  if (!p) return;
  const cs = cellSize(), g = document.createElement('div');
  g.className = 'ghost'; g.style.gridTemplateColumns = `repeat(${p.m[0].length}, ${cs - 4}px)`;
  p.m.forEach((row) => row.forEach((v) => { const b = document.createElement('i'); if (!v) b.className = 'e'; b.style.cssText = `--c:${COLORS[p.c]};width:${cs - 4}px;height:${cs - 4}px`; g.appendChild(b); }));
  document.body.appendChild(g); el.classList.add('lift');
  drag = { i, p, g, el, cs, r: -9, c: -9, ok: false };
  e.preventDefault(); moveDrag(e);
});
function moveDrag(e) {
  if (!drag) return;
  const { g, p, cs } = drag, w = p.m[0].length * cs, h = p.m.length * cs;
  const x = e.clientX - w / 2, y = e.clientY - h / 2 - (e.pointerType === 'touch' ? cs * 1.8 : 0); // lift above the finger
  g.style.transform = `translate(${x}px, ${y}px)`;
  const b = boardEl.getBoundingClientRect();
  drag.c = Math.round((x - b.left) / cs); drag.r = Math.round((y - b.top) / cs);
  drag.ok = fits(p.m, drag.r, drag.c);
  paint({ p, r: drag.r, c: drag.c, ok: drag.ok });
}
function endDrag() {
  if (!drag) return;
  const d = drag; drag = null; d.g.remove(); d.el.classList.remove('lift');
  if (d.ok) place(d.i, d.r, d.c); else paint();
}
window.addEventListener('pointermove', moveDrag);
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

/* ---------- Simulated ads ---------- */
async function runAd(title) {
  $('adTitle').textContent = title; $('ad').hidden = false;
  adAbort = new AbortController(); renderHud();
  const ok = await eco.simulateWatchAd({ signal: adAbort.signal, onTick: (s) => { $('adLeft').textContent = s > 0 ? `Reward in ${s}s` : 'Done'; } });
  $('ad').hidden = true; adAbort = null; renderHud();
  return ok;
}
$('adClose').addEventListener('click', () => adAbort && adAbort.abort());
$('adBtn').addEventListener('click', async () => {
  if (eco.adCooldownLeft() > 0 || adAbort) return;
  if (await runAd('Ad for diamonds')) { eco.grantAdDiamonds(); say(`+${AD_DIAMONDS} diamonds`); } else say('Ad closed, no reward.');
});
$('reviveBtn').addEventListener('click', async () => {
  if (adAbort) return;
  if (await runAd('Ad to revive')) {
    for (let r = 3; r < 6; r++) for (let c = 0; c < SIZE; c++) grid[r * SIZE + c] = -1; // clear 3 middle rows
    over = false; deal(); $('end').hidden = true; paint(); renderTray(); renderHud(); say('Revived. Keep going.');
  }
});
$('shuffleBtn').addEventListener('click', () => {
  if (over) return;
  if (!eco.spendDiamonds(SHUFFLE_COST)) return say('Not enough diamonds.');
  deal(); renderTray(); say('Pieces shuffled.');
  if (!anyFit()) gameOver();
});

/* ---------- Launcher ---------- */
$('playBtn').addEventListener('click', newGame);
$('againBtn').addEventListener('click', newGame);
$('newBtn').addEventListener('click', newGame);
paint(); renderTray(); renderHud();
