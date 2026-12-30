-- Strike 6 — Full Turso (libSQL / SQLite) Database Schema
-- Run this directly in the Turso CLI (`turso db shell <db-name> < db/schema.sql`)
-- or paste into the Turso Web Dashboard SQL console.
-- Note: server/db.ts also executes these CREATE TABLE IF NOT EXISTS statements automatically on startup.

PRAGMA foreign_keys = ON;

-- 1. Registered player accounts & lifetime combat stats
CREATE TABLE IF NOT EXISTS users (
  user_id        TEXT PRIMARY KEY,
  username       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email          TEXT UNIQUE COLLATE NOCASE,
  password_hash  TEXT NOT NULL,
  rank_title     TEXT NOT NULL DEFAULT 'Recruit',
  xp             INTEGER NOT NULL DEFAULT 0,
  kills          INTEGER NOT NULL DEFAULT 0,
  deaths         INTEGER NOT NULL DEFAULT 0,
  headshots      INTEGER NOT NULL DEFAULT 0,
  wins           INTEGER NOT NULL DEFAULT 0,
  losses         INTEGER NOT NULL DEFAULT 0,
  matches_played INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  last_login_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_leaderboard
  ON users (wins DESC, kills DESC, xp DESC);

CREATE INDEX IF NOT EXISTS idx_users_username
  ON users (username COLLATE NOCASE);

-- 2. Completed online multiplayer matches
CREATE TABLE IF NOT EXISTS matches (
  match_id         TEXT PRIMARY KEY,
  room_code        TEXT NOT NULL,
  map_id           TEXT NOT NULL CHECK (map_id IN ('outpost', 'harbor', 'arctic', 'highway')),
  mode             TEXT NOT NULL CHECK (mode IN ('elimination', 'tdm', 'domination')),
  winner_team      TEXT NOT NULL CHECK (winner_team IN ('alpha', 'bravo')),
  alpha_score      INTEGER NOT NULL DEFAULT 0,
  bravo_score      INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matches_created_at
  ON matches (created_at DESC);

-- 3. Per-player scoreboard history linked to matches & users
CREATE TABLE IF NOT EXISTS match_players (
  id           TEXT PRIMARY KEY,
  match_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  team         TEXT NOT NULL CHECK (team IN ('alpha', 'bravo')),
  kills        INTEGER NOT NULL DEFAULT 0,
  deaths       INTEGER NOT NULL DEFAULT 0,
  headshots    INTEGER NOT NULL DEFAULT 0,
  damage_dealt INTEGER NOT NULL DEFAULT 0,
  won          INTEGER NOT NULL DEFAULT 0 CHECK (won IN (0, 1)),
  joined_at    INTEGER NOT NULL,
  FOREIGN KEY (match_id) REFERENCES matches(match_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id)  REFERENCES users(user_id)    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_match_players_user
  ON match_players (user_id, joined_at DESC);

CREATE INDEX IF NOT EXISTS idx_match_players_match
  ON match_players (match_id);

-- 4. Public hosted multiplayer rooms visible anywhere
CREATE TABLE IF NOT EXISTS online_rooms (
  room_code    TEXT PRIMARY KEY,
  host_user_id TEXT NOT NULL,
  host_name    TEXT NOT NULL,
  map_id       TEXT NOT NULL CHECK (map_id IN ('outpost', 'harbor', 'arctic', 'highway')),
  mode         TEXT NOT NULL CHECK (mode IN ('elimination', 'tdm', 'domination')),
  alpha_name   TEXT NOT NULL DEFAULT 'Alpha',
  bravo_name   TEXT NOT NULL DEFAULT 'Bravo',
  status       TEXT NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby', 'playing', 'ended')),
  player_count INTEGER NOT NULL DEFAULT 1,
  alpha_count  INTEGER NOT NULL DEFAULT 1,
  bravo_count  INTEGER NOT NULL DEFAULT 0,
  max_players  INTEGER NOT NULL DEFAULT 12,
  updated_at   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_online_rooms_updated
  ON online_rooms (updated_at DESC);
