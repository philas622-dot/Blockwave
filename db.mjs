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

export function saveScore(week, userId, playerName, score) {
  db.prepare(`
    INSERT OR REPLACE INTO leaderboard_scores
    (week, userId, playerName, score)
    VALUES (?, ?, ?, ?)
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