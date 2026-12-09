import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('blockwave.db');

db.exec(`
CREATE TABLE IF NOT EXISTS leaderboard_scores (
    week TEXT NOT NULL,
    userId TEXT NOT NULL,
    playerName TEXT NOT NULL,
    score INTEGER NOT NULL,
    PRIMARY KEY (week, userId)
);

CREATE TABLE IF NOT EXISTS tournament_attempts (
    week TEXT NOT NULL,
    userId TEXT NOT NULL,
    attemptsUsed INTEGER NOT NULL,
    PRIMARY KEY (week, userId)
);

CREATE TABLE IF NOT EXISTS profiles (
    userId TEXT PRIMARY KEY,
    playerName TEXT NOT NULL,
    coins INTEGER NOT NULL DEFAULT 120,
    gems INTEGER NOT NULL DEFAULT 10,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS inventory (
    userId TEXT PRIMARY KEY,
    hints INTEGER NOT NULL DEFAULT 0,
    revives INTEGER NOT NULL DEFAULT 0,
    spins INTEGER NOT NULL DEFAULT 0
);
`);

export default db;

export function getAttempts(week, userId) {
  const row = db.prepare(`
    SELECT attemptsUsed
    FROM tournament_attempts
    WHERE week = ? AND userId = ?
  `).get(week, userId);

  return row ? row.attemptsUsed : 0;
}

export function setAttempts(week, userId, value) {
  db.prepare(`
    INSERT OR REPLACE INTO tournament_attempts
    (week, userId, attemptsUsed)
    VALUES (?, ?, ?)
  `).run(week, userId, value);
}

// Keeps the player's BEST score for the week
export function saveScore(week, userId, playerName, score) {
  db.prepare(`
    INSERT INTO leaderboard_scores (week, userId, playerName, score)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (week, userId) DO UPDATE SET
      playerName = excluded.playerName,
      score = MAX(score, excluded.score)
  `).run(week, userId, playerName, score);
}

export function getTopScores(week) {
  return db.prepare(`
    SELECT playerName as name, score as pts
    FROM leaderboard_scores
    WHERE week = ?
    ORDER BY score DESC
    LIMIT 10
  `).all(week);
}

export function getProfile(userId) {
  return db.prepare(`
    SELECT p.*,
      COALESCE(i.hints, 0) AS hints,
      COALESCE(i.revives, 0) AS revives,
      COALESCE(i.spins, 0) AS spins
    FROM profiles p
    LEFT JOIN inventory i ON i.userId = p.userId
    WHERE p.userId = ?
  `).get(userId);
}

export function createProfile(userId, playerName) {
  db.prepare(`
    INSERT OR IGNORE INTO profiles
    (userId, playerName)
    VALUES (?, ?)
  `).run(userId, playerName);

  return getProfile(userId);
}

export function addReward(userId, { coins = 0, gems = 0, hints = 0, revives = 0, spins = 0 }) {
  db.prepare(`
    UPDATE profiles SET coins = coins + ?, gems = gems + ?
    WHERE userId = ?
  `).run(coins, gems, userId);

  db.prepare(`
    INSERT INTO inventory (userId, hints, revives, spins)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (userId) DO UPDATE SET
      hints = hints + excluded.hints,
      revives = revives + excluded.revives,
      spins = spins + excluded.spins
  `).run(userId, hints, revives, spins);
}