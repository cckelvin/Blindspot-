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
  map_id           TEXT NOT NULL CHECK (map_id IN ('outpost', 'harbor', 'arctic', 'highway', 'refinery')),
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
  room_code      TEXT PRIMARY KEY,
  host_user_id   TEXT NOT NULL,
  host_name      TEXT NOT NULL,
  map_id         TEXT NOT NULL CHECK (map_id IN ('outpost', 'harbor', 'arctic', 'highway', 'refinery')),
  mode           TEXT NOT NULL CHECK (mode IN ('elimination', 'tdm', 'domination')),
  alpha_name     TEXT NOT NULL DEFAULT 'Alpha',
  bravo_name     TEXT NOT NULL DEFAULT 'Bravo',
  status         TEXT NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby', 'playing', 'ended')),
  alpha_score    INTEGER NOT NULL DEFAULT 0,
  bravo_score    INTEGER NOT NULL DEFAULT 0,
  started_at     INTEGER NOT NULL DEFAULT 0,
  match_recorded INTEGER NOT NULL DEFAULT 0,
  player_count   INTEGER NOT NULL DEFAULT 1,
  alpha_count    INTEGER NOT NULL DEFAULT 1,
  bravo_count    INTEGER NOT NULL DEFAULT 0,
  team_size      INTEGER NOT NULL DEFAULT 4,
  max_players    INTEGER NOT NULL DEFAULT 12,
  updated_at     INTEGER NOT NULL,
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_online_rooms_updated
  ON online_rooms (updated_at DESC);

-- 5. Active players inside each online room (persistent across serverless instances)
CREATE TABLE IF NOT EXISTS online_room_players (
  room_code    TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  username     TEXT NOT NULL,
  team         TEXT NOT NULL CHECK (team IN ('alpha', 'bravo')),
  x            REAL NOT NULL DEFAULT 0,
  y            REAL NOT NULL DEFAULT 0,
  z            REAL NOT NULL DEFAULT 34,
  yaw          REAL NOT NULL DEFAULT 0,
  pitch        REAL NOT NULL DEFAULT 0,
  crouching    INTEGER NOT NULL DEFAULT 0,
  sprinting    INTEGER NOT NULL DEFAULT 0,
  weapon_id    TEXT NOT NULL DEFAULT 'carbine',
  hp           INTEGER NOT NULL DEFAULT 100,
  max_hp       INTEGER NOT NULL DEFAULT 100,
  alive        INTEGER NOT NULL DEFAULT 1,
  kills        INTEGER NOT NULL DEFAULT 0,
  deaths       INTEGER NOT NULL DEFAULT 0,
  headshots    INTEGER NOT NULL DEFAULT 0,
  damage_dealt INTEGER NOT NULL DEFAULT 0,
  joined_at    INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (room_code, user_id)
);

CREATE INDEX IF NOT EXISTS idx_online_room_players_seen
  ON online_room_players (last_seen_at);

-- 6. WebRTC SDP/ICE signaling & NAT-fallback relay queue
CREATE TABLE IF NOT EXISTS rtc_signals (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code    TEXT NOT NULL,
  from_user_id TEXT NOT NULL,
  to_user_id   TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('offer', 'answer', 'ice', 'relay')),
  payload_json TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rtc_signals_target
  ON rtc_signals (room_code, to_user_id, id);

CREATE INDEX IF NOT EXISTS idx_rtc_signals_created
  ON rtc_signals (created_at);

-- 7. Persistent device login sessions shared across serverless instances
CREATE TABLE IF NOT EXISTS user_sessions (
  session_id   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  expires_at   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user
  ON user_sessions (user_id);

CREATE INDEX IF NOT EXISTS idx_user_sessions_expires
  ON user_sessions (expires_at);
