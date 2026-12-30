import { createClient, type Client } from '@libsql/client';
import { randomUUID } from 'node:crypto';

let clientInstance: Client | null = null;
let lastResolvedUrl = '';
let lastResolvedToken = '';
let initPromise: Promise<boolean> | null = null;

export interface PublicUserProfile {
  user_id: string;
  username: string;
  rank_title: string;
  xp: number;
  kills: number;
  deaths: number;
  headshots: number;
  wins: number;
  losses: number;
  matches_played: number;
  created_at: number;
}

export interface ResolvedTursoConfig {
  url: string;
  authToken?: string;
  source: string;
}

/**
 * Resolves Turso credentials from standard or Vercel-prefixed environment variables.
 * Never returns or logs secret values in API responses.
 */
export function resolveTursoConfig(): ResolvedTursoConfig | null {
  const env = process.env;
  const directPairs: Array<[string, string[]]> = [
    ['TURSO_DATABASE_URL', ['TURSO_AUTH_TOKEN', 'TURSO_DB_AUTH_TOKEN', 'LIBSQL_AUTH_TOKEN']],
    ['TURSO_DB_URL', ['TURSO_DB_AUTH_TOKEN', 'TURSO_AUTH_TOKEN', 'LIBSQL_AUTH_TOKEN']],
    ['LIBSQL_URL', ['LIBSQL_AUTH_TOKEN', 'TURSO_AUTH_TOKEN', 'TURSO_DB_AUTH_TOKEN']],
    ['TURSO_URL', ['TURSO_AUTH_TOKEN', 'TURSO_DB_AUTH_TOKEN', 'LIBSQL_AUTH_TOKEN']],
  ];

  for (const [urlKey, tokenKeys] of directPairs) {
    const rawUrl = env[urlKey]?.trim();
    if (rawUrl) {
      let authToken: string | undefined;
      for (const tk of tokenKeys) {
        const val = env[tk]?.trim();
        if (val) {
          authToken = val;
          break;
        }
      }
      return { url: rawUrl, authToken, source: urlKey };
    }
  }

  // Support custom Vercel Marketplace integration prefixes (e.g. STORAGE_TURSO_DATABASE_URL)
  for (const [key, value] of Object.entries(env)) {
    const trimmedUrl = value?.trim();
    if (!trimmedUrl) continue;
    const match = key.match(/^(.+?)_(TURSO_DATABASE_URL|TURSO_DB_URL|LIBSQL_URL|TURSO_URL)$/);
    if (!match) continue;
    const prefix = match[1];
    const tokenCandidates = [
      `${prefix}_TURSO_AUTH_TOKEN`,
      `${prefix}_TURSO_DB_AUTH_TOKEN`,
      `${prefix}_LIBSQL_AUTH_TOKEN`,
      'TURSO_AUTH_TOKEN',
      'TURSO_DB_AUTH_TOKEN',
      'LIBSQL_AUTH_TOKEN',
    ];
    let authToken: string | undefined;
    for (const tk of tokenCandidates) {
      const val = env[tk]?.trim();
      if (val) {
        authToken = val;
        break;
      }
    }
    return { url: trimmedUrl, authToken, source: key };
  }

  return null;
}

export function isTursoConfigured(): boolean {
  return resolveTursoConfig() !== null;
}

export function getTursoClient(): Client | null {
  const cfg = resolveTursoConfig();
  if (!cfg) return null;
  if (!clientInstance || lastResolvedUrl !== cfg.url || lastResolvedToken !== (cfg.authToken ?? '')) {
    clientInstance = createClient({
      url: cfg.url,
      authToken: cfg.authToken,
    });
    lastResolvedUrl = cfg.url;
    lastResolvedToken = cfg.authToken ?? '';
    initPromise = null;
  }
  return clientInstance;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_leaderboard ON users (wins DESC, kills DESC, xp DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_users_username ON users (username COLLATE NOCASE)`,
  `CREATE TABLE IF NOT EXISTS matches (
    match_id         TEXT PRIMARY KEY,
    room_code        TEXT NOT NULL,
    map_id           TEXT NOT NULL CHECK (map_id IN ('outpost', 'harbor', 'arctic')),
    mode             TEXT NOT NULL CHECK (mode IN ('elimination', 'tdm', 'domination')),
    winner_team      TEXT NOT NULL CHECK (winner_team IN ('alpha', 'bravo')),
    alpha_score      INTEGER NOT NULL DEFAULT 0,
    bravo_score      INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    created_at       INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_matches_created_at ON matches (created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS match_players (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_match_players_user ON match_players (user_id, joined_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_match_players_match ON match_players (match_id)`,
];

export async function ensureDatabaseSchema(): Promise<boolean> {
  const client = getTursoClient();
  if (!client) return false;
  if (!initPromise) {
    initPromise = (async () => {
      try {
        await client.execute('PRAGMA foreign_keys = ON');
        for (const stmt of SCHEMA_STATEMENTS) {
          await client.execute(stmt);
        }
        return true;
      } catch (err) {
        console.error('[turso] schema init failed:', err instanceof Error ? err.message : 'unknown');
        initPromise = null;
        return false;
      }
    })();
  }
  return initPromise;
}

export function computeRankTitle(xp: number): string {
  if (xp >= 12000) return 'Commander';
  if (xp >= 7000) return 'Major';
  if (xp >= 4000) return 'Captain';
  if (xp >= 2200) return 'Lieutenant';
  if (xp >= 1000) return 'Sergeant';
  if (xp >= 400) return 'Corporal';
  if (xp >= 100) return 'Specialist';
  return 'Recruit';
}

export function toPublicProfile(row: Record<string, unknown>): PublicUserProfile {
  return {
    user_id: String(row.user_id),
    username: String(row.username),
    rank_title: String(row.rank_title ?? 'Recruit'),
    xp: Number(row.xp ?? 0),
    kills: Number(row.kills ?? 0),
    deaths: Number(row.deaths ?? 0),
    headshots: Number(row.headshots ?? 0),
    wins: Number(row.wins ?? 0),
    losses: Number(row.losses ?? 0),
    matches_played: Number(row.matches_played ?? 0),
    created_at: Number(row.created_at ?? 0),
  };
}

export interface MatchParticipantResult {
  userId: string;
  team: 'alpha' | 'bravo';
  kills: number;
  deaths: number;
  headshots: number;
  damageDealt: number;
  joinedAt: number;
}

export async function recordMatchResult(params: {
  roomCode: string;
  mapId: 'outpost' | 'harbor' | 'arctic';
  mode: 'elimination' | 'tdm' | 'domination';
  winnerTeam: 'alpha' | 'bravo';
  alphaScore: number;
  bravoScore: number;
  durationSeconds: number;
  participants: MatchParticipantResult[];
}): Promise<void> {
  const ready = await ensureDatabaseSchema();
  const client = getTursoClient();
  if (!ready || !client) return;

  const matchId = randomUUID();
  const now = Date.now();

  try {
    await client.execute({
      sql: `INSERT INTO matches (
        match_id, room_code, map_id, mode, winner_team, alpha_score, bravo_score, duration_seconds, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        matchId,
        params.roomCode,
        params.mapId,
        params.mode,
        params.winnerTeam,
        Math.max(0, Math.floor(params.alphaScore)),
        Math.max(0, Math.floor(params.bravoScore)),
        Math.max(0, Math.floor(params.durationSeconds)),
        now,
      ],
    });

    for (const p of params.participants) {
      const won = p.team === params.winnerTeam ? 1 : 0;
      const kills = Math.max(0, Math.floor(p.kills));
      const deaths = Math.max(0, Math.floor(p.deaths));
      const headshots = Math.max(0, Math.floor(p.headshots));
      const damage = Math.max(0, Math.floor(p.damageDealt));
      const xpGain = kills * 25 + headshots * 15 + (won ? 100 : 35);

      await client.execute({
        sql: `INSERT INTO match_players (
          id, match_id, user_id, team, kills, deaths, headshots, damage_dealt, won, joined_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [randomUUID(), matchId, p.userId, p.team, kills, deaths, headshots, damage, won, p.joinedAt],
      });

      const currentRes = await client.execute({
        sql: `SELECT xp FROM users WHERE user_id = ?`,
        args: [p.userId],
      });
      const currentXp = currentRes.rows.length > 0 ? Number(currentRes.rows[0].xp ?? 0) : 0;
      const nextXp = currentXp + xpGain;
      const nextRank = computeRankTitle(nextXp);

      await client.execute({
        sql: `UPDATE users
              SET xp = ?,
                  rank_title = ?,
                  kills = kills + ?,
                  deaths = deaths + ?,
                  headshots = headshots + ?,
                  wins = wins + ?,
                  losses = losses + ?,
                  matches_played = matches_played + 1
              WHERE user_id = ?`,
        args: [nextXp, nextRank, kills, deaths, headshots, won, won ? 0 : 1, p.userId],
      });
    }
  } catch (err) {
    console.error('[turso] recordMatchResult failed:', err instanceof Error ? err.message : 'unknown');
  }
}
