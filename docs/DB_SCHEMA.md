# BlockWave Database Schema

## leaderboard_scores

week TEXT NOT NULL
userId TEXT NOT NULL
playerName TEXT NOT NULL
score INTEGER NOT NULL

PRIMARY KEY:
(week, userId)

## tournament_attempts

week TEXT NOT NULL
userId TEXT NOT NULL
attemptsUsed INTEGER NOT NULL

PRIMARY KEY:
(week, userId)

## Future Tables

profiles
cloud_saves
purchases
season_progress