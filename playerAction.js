import { createClientFromRequest } from 'npm:@base44/sdk@0.8.4';

const SKINS = { neon: {}, sunset: { coins: 300 }, mint: { gems: 8 }, mono: { gems: 5 } };
const POWERUPS = { hints: 40, retries: 80, double_score: 60 };
const UPGRADES = { line_boost: 150, coin_boost: 150, hint_pack: 100, revive_pack: 100 };
const QUESTS = [
  { key: 'lines', label: 'Clear 10 lines', target: 10, reward: 30 },
  { key: 'games', label: 'Finish 2 runs', target: 2, reward: 25 },
  { key: 'score', label: 'Score 300 in one run', target: 300, reward: 40 },
];
const MAXL = 400;
const goalFor = (l) => Math.min(5 + Math.ceil(l / 8), 55);
const day = () => new Date().toISOString().slice(0, 10);
const json = (o, s = 200) => Response.json(o, { status: s });

Deno.serve(async (req) => {
  const b44 = createClientFromRequest(req);
  const user = await b44.auth.me();
  if (!user) return json({ error: 'Sign in first' }, 401);
  const db = b44.asServiceRole.entities;
  const { action, ...d } = await req.json();
  let [p] = await db.PlayerProfile.filter({ user_id: user.id });
  try {
    if (action === 'init') {
      p ??= await db.PlayerProfile.create({
        user_id: user.id, email: user.email, username: (user.full_name || user.email.split('@')[0]).slice(0, 20),
        coins: 100, gems: 10, level_progress: 1, powerup_inventory: { hints: 1, retries: 1, double_score: 0 },
        upgrades: {}, skin: 'neon', owned_skins: ['neon'], daily_streak: 0, remove_ads_unlocked: false,
        best_score: 0, total_games: 0, total_lines: 0,
      });
      return json({ ok: true, profile: p });
    }
    if (!p) throw new Error('No profile');

    const patch = {};
    const active = (k) => p.upgrades?.[k] && Date.parse(p.upgrades[k]) > Date.now();
    const set = (k, v) => { p[k] = v; patch[k] = v; };
    const need = (cur, cost) => { if ((p[cur] || 0) < cost) throw new Error('Not enough ' + cur); };
    const post = async (type, cur, amt, desc) => {
      set(cur, (p[cur] || 0) + amt);
      await db.CoinTransaction.create({ user_id: user.id, type, currency: cur, amount: amt, description: desc, balance_after: p[cur] });
    };
    const quests = async () => {
      const rows = await db.DailyQuest.filter({ user_id: user.id, quest_date: day() });
      for (const q of QUESTS) if (!rows.find((r) => r.quest_key === q.key))
        rows.push(await db.DailyQuest.create({ user_id: user.id, quest_date: day(), quest_key: q.key, label: q.label, progress: 0, target: q.target, reward_coins: q.reward, claimed: false }));
      return rows;
    };
    let out = {};

    switch (action) {
      case 'rename': set('username', String(d.username || '').trim().slice(0, 20) || p.username); break;
      case 'equip': if (!p.owned_skins.includes(d.id)) throw new Error('Skin not owned'); set('skin', d.id); break;
      case 'buy': {
        const { kind, id } = d;
        if (kind === 'skin') {
          const s = SKINS[id]; if (!s || p.owned_skins.includes(id)) throw new Error('Not available');
          const cur = s.coins ? 'coins' : 'gems'; need(cur, s[cur]);
          await post('shop_purchase', cur, -s[cur], id + ' skin'); set('owned_skins', [...p.owned_skins, id]); set('skin', id);
        } else if (kind === 'powerup' && POWERUPS[id]) {
          need('coins', POWERUPS[id]); await post('shop_purchase', 'coins', -POWERUPS[id], id);
          set('powerup_inventory', { ...p.powerup_inventory, [id]: (p.powerup_inventory?.[id] || 0) + 1 });
        } else if (kind === 'upgrade' && UPGRADES[id]) {
          need('coins', UPGRADES[id]); await post('shop_purchase', 'coins', -UPGRADES[id], id);
          const base = active(id) ? Date.parse(p.upgrades[id]) : Date.now();
          set('upgrades', { ...p.upgrades, [id]: new Date(base + 3600000).toISOString() });
        } else throw new Error('Not available');
        break;
      }
      case 'use': { // hints | retries | double_score; packs make hints and revives free
        const k = d.item;
        if (!['hints', 'retries', 'double_score'].includes(k)) throw new Error('Unknown item');
        if ((k === 'hints' && active('hint_pack')) || (k === 'retries' && active('revive_pack'))) break;
        if (!(p.powerup_inventory?.[k] > 0)) throw new Error('None left');
        set('powerup_inventory', { ...p.powerup_inventory, [k]: p.powerup_inventory[k] - 1 }); break;
      }
      case 'daily': {
        const last = p.last_login_date?.slice(0, 10);
        if (last === day()) throw new Error('Already claimed today');
        const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
        const streak = last === y ? (p.daily_streak || 0) + 1 : 1;
        set('daily_streak', streak); set('last_login_date', new Date().toISOString());
        await post('daily_bonus', 'coins', 25 + Math.min(streak, 7) * 5, 'Daily bonus, day ' + streak); break;
      }
      case 'reward': { // plausibility checks only: the game runs in the browser, so this is not cheat-proof
        const level = +d.level, score = +d.score, lines = +d.lines, cleared = d.result === 'cleared';
        if (![level, score, lines].every(Number.isInteger) || level < 1 || level > MAXL || level > (p.level_progress || 1) || score < 0 || lines < 0) throw new Error('Invalid run');
        if (cleared && lines < goalFor(level)) throw new Error('Invalid run');
        if (score > 600 + lines * 700) throw new Error('Score not plausible');
        let coins = cleared ? 20 + level * 5 + Math.floor(score / 20) : Math.floor(score / 25);
        if (active('coin_boost')) coins *= 2;
        const s = await db.GameSession.create({ user_id: user.id, level, score, lines, result: cleared ? 'cleared' : 'over', coins_earned: coins, doubled: false });
        if (coins) await post('game_reward', 'coins', coins, (cleared ? 'Cleared level ' : 'Run on level ') + level);
        if (cleared) { await post('game_reward', 'gems', 1, 'Level ' + level + ' cleared'); if (level === (p.level_progress || 1)) set('level_progress', Math.min(MAXL, level + 1)); }
        set('best_score', Math.max(p.best_score || 0, score)); set('total_games', (p.total_games || 0) + 1); set('total_lines', (p.total_lines || 0) + lines);
        for (const q of await quests()) {
          const n = q.quest_key === 'lines' ? q.progress + lines : q.quest_key === 'games' ? q.progress + 1 : Math.max(q.progress, score);
          await db.DailyQuest.update(q.id, { progress: Math.min(q.target, n) });
        }
        out = { session_id: s.id, coins }; break;
      }
      case 'double': { // before launch, confirm the ad actually finished with your ad network
        const s = await db.GameSession.get(d.session_id);
        if (!s || s.user_id !== user.id || s.doubled) throw new Error('Not available');
        await db.GameSession.update(s.id, { doubled: true });
        if (s.coins_earned) await post('ad_double', 'coins', s.coins_earned, 'Doubled reward'); break;
      }
      case 'quests': out = { quests: await quests() }; break;
      case 'claim': {
        const q = await db.DailyQuest.get(d.quest_id);
        if (!q || q.user_id !== user.id || q.claimed || q.progress < q.target) throw new Error('Not claimable');
        await db.DailyQuest.update(q.id, { claimed: true });
        await post('quest_reward', 'coins', q.reward_coins, q.label); break;
      }
      default: throw new Error('Unknown action');
    }
    if (Object.keys(patch).length) await db.PlayerProfile.update(p.id, patch);
    return json({ ok: true, profile: p, ...out });
  } catch (e) { return json({ error: e.message }, 400); }
});
