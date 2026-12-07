# BlockWave Database Plan

Current Storage

boards = Map()
attempts = Map()

Problems

- Lost on server restart
- No persistence
- No player history

Phase 1

Persist:
- leaderboard scores
- tournament attempts

Phase 2

Persist:
- player profiles
- cloud saves

Phase 3

Persist:
- purchases
- season progress

Target

SQLite