// Headless copy of the weekly-tournament rules. The server replays a player's moves with the same seed
// and accepts a score only if it matches. Keep this file in sync with the game's rules.
const N = 10;
const SHP = [['1'], ['11'], ['111'], ['1111'], ['11111'], ['1', '1'], ['1', '1', '1'], ['1', '1', '1', '1'], ['1', '1', '1', '1', '1'], ['11', '11'], ['111', '111', '111'], ['10', '11'], ['01', '11'], ['11', '10'], ['11', '01'], ['100', '100', '111'], ['001', '001', '111'], ['111', '010'], ['110', '011'], ['011', '110']]
  .map((r) => { const m = r.map((x) => [...x].map(Number)); return { m, n: m.flat().filter(Boolean).length }; });
const mul = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const seed = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const cellsOf = (m) => { const o = []; m.forEach((row, r) => row.forEach((v, c) => v && o.push([r, c]))); return o; };

export function replay(week, moves) {
  if (!Array.isArray(moves) || moves.length > 600) return null;
  const rng = mul(seed('W' + week)), g = Array(N * N).fill(-1);
  let tray = [], score = 0, combo = 0, lines = 0;
  const fits = (m, r, c) => cellsOf(m).every(([y, x]) => { const R = r + y, C = c + x; return R >= 0 && R < N && C >= 0 && C < N && g[R * N + C] < 0; });
  const fitsAny = (p) => { for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (fits(p.m, r, c)) return true; return false; };
  const pick = () => { let r = rng() * SHP.length, i = 0; for (; i < SHP.length - 1; i++) { r -= 1; if (r < 0) break; } return { m: SHP[i].m, n: SHP[i].n, c: Math.floor(rng() * 5) }; };
  const deal = () => { for (let i = 0; i < 30; i++) { tray = [pick(), pick(), pick()]; if (tray.some((p) => p && fitsAny(p))) break; } };
  deal();
  for (const mv of moves) {
    if (!Array.isArray(mv) || mv.length !== 3 || !mv.every(Number.isInteger)) return null;
    const [i, r, c] = mv, p = tray[i];
    if (!p || !fits(p.m, r, c)) return null;
    cellsOf(p.m).forEach(([y, x]) => { g[(r + y) * N + c + x] = p.c; });
    tray[i] = null; score += p.n;
    const kill = new Set(); let k = 0;
    for (let a = 0; a < N; a++) {
      let row = true, col = true;
      for (let b = 0; b < N; b++) { if (g[a * N + b] < 0) row = false; if (g[b * N + a] < 0) col = false; }
      if (row) { k++; for (let b = 0; b < N; b++) kill.add(a * N + b); }
      if (col) { k++; for (let b = 0; b < N; b++) kill.add(b * N + a); }
    }
    if (k) { kill.forEach((j) => { g[j] = -1; }); combo++; lines += k; score += Math.round(100 * k * k * (1 + .25 * (combo - 1))); } else combo = 0;
    if (tray.every((x) => !x)) deal();
  }
  return { score, lines };
}
