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