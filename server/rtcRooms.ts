import type { Client } from '@libsql/client';
import { randomBytes } from 'node:crypto';
import { validateTeamName, type SessionPayload } from './auth.ts';
import {
  ensureDatabaseSchema,
  getTursoClient,
  recordMatchResult,
  type DbOnlineRoom,
  type MatchParticipantResult,
} from './db.ts';

export type RtcMapId = 'highway' | 'refinery' | 'harbor' | 'arctic';
export type RtcMode = 'elimination' | 'tdm' | 'domination';
export type RtcTeam = 'alpha' | 'bravo';
export type RtcWeaponId = 'carbine' | 'shotgun' | 'marksman';
export type RtcSignalKind = 'offer' | 'answer' | 'ice' | 'relay';

export interface RtcRoomPlayer {
  userId: string;
  username: string;
  team: RtcTeam;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  weaponId: RtcWeaponId;
  hp: number;
  maxHp: number;
  alive: boolean;
  kills: number;
  deaths: number;
  headshots: number;
}

export interface RtcRoomState {
  code: string;
  hostUserId: string;
  mapId: RtcMapId;
  mode: RtcMode;
  alphaName: string;
  bravoName: string;
  status: 'lobby' | 'playing' | 'ended';
  alphaScore: number;
  bravoScore: number;
  targetScore: number;
  teamSize: number;
  isPrivate: boolean;
  players: RtcRoomPlayer[];
}

export interface RtcSignalRow {
  id: number;
  roomCode: string;
  fromUserId: string;
  toUserId: string;
  kind: RtcSignalKind;
  payload: unknown;
  createdAt: number;
}

const VALID_MAPS = new Set<RtcMapId>(['highway', 'refinery', 'harbor', 'arctic']);
const VALID_MODES = new Set<RtcMode>(['elimination', 'tdm', 'domination']);
const VALID_WEAPONS = new Set<RtcWeaponId>(['carbine', 'shotgun', 'marksman']);
const VALID_SIGNAL_KINDS = new Set<RtcSignalKind>(['offer', 'answer', 'ice', 'relay']);
const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;
const MAX_PLAYERS_PER_TEAM = 6;
const PLAYER_STALE_MS = 35_000;
const SIGNAL_TTL_MS = 60_000;
const EMPTY_ROOM_GRACE_MS = 25_000;
const MAX_SIGNAL_JSON_CHARS = 12_000;

const MODE_TARGETS: Record<RtcMode, number> = {
  elimination: 3,
  tdm: 25,
  domination: 100,
};

function normalizeMapId(value: unknown): RtcMapId {
  return VALID_MAPS.has(value as RtcMapId) ? (value as RtcMapId) : 'highway';
}

function normalizeMode(value: unknown): RtcMode {
  return VALID_MODES.has(value as RtcMode) ? (value as RtcMode) : 'tdm';
}

function normalizeWeaponId(value: unknown): RtcWeaponId {
  return VALID_WEAPONS.has(value as RtcWeaponId) ? (value as RtcWeaponId) : 'carbine';
}

function normalizeTeamSize(value: unknown, fallback = 4): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(MAX_PLAYERS_PER_TEAM, Math.round(n)));
}

export function finiteClamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function getSpawnForTeam(team: RtcTeam, slotIndex: number): { x: number; y: number; z: number; yaw: number } {
  const spread = ((slotIndex % 6) - 2.5) * 4.0;
  if (team === 'alpha') {
    // FPS camera yaw=0 faces north (-Z) toward center/Bravo
    return { x: spread, y: 0, z: 34, yaw: 0 };
  }
  // FPS camera yaw=PI faces south (+Z) toward center/Alpha
  return { x: spread, y: 0, z: -34, yaw: Math.PI };
}

function makeRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[bytes[i] % chars.length];
  return out;
}

async function getDbOrThrow(): Promise<Client> {
  const ready = await ensureDatabaseSchema();
  const db = getTursoClient();
  if (!ready || !db) {
    throw new Error('Turso database is not configured.');
  }
  return db;
}

export async function pruneStaleRoomsAndSignals(db?: Client): Promise<void> {
  const client = db ?? (await getDbOrThrow());
  const now = Date.now();
  await client.execute({
    sql: `DELETE FROM rtc_signals WHERE created_at < ?`,
    args: [now - SIGNAL_TTL_MS],
  });
  await client.execute({
    sql: `DELETE FROM online_room_players WHERE last_seen_at < ?`,
    args: [now - PLAYER_STALE_MS],
  });
  await client.execute({
    sql: `DELETE FROM online_rooms
          WHERE updated_at < ?
            AND NOT EXISTS (
              SELECT 1 FROM online_room_players p WHERE p.room_code = online_rooms.room_code
            )`,
    args: [now - EMPTY_ROOM_GRACE_MS],
  });
}

async function reconcileRoomRoster(db: Client, code: string): Promise<RtcRoomState | null> {
  const now = Date.now();
  const roomRes = await db.execute({
    sql: `SELECT room_code, host_user_id, host_name, map_id, mode, alpha_name, bravo_name,
                 status, alpha_score, bravo_score, team_size
          FROM online_rooms WHERE room_code = ? LIMIT 1`,
    args: [code],
  });
  if (roomRes.rows.length === 0) return null;

  const rRow = roomRes.rows[0] as unknown as Record<string, unknown>;
  const playersRes = await db.execute({
    sql: `SELECT user_id, username, team, x, y, z, yaw, pitch, crouching, sprinting,
                 weapon_id, hp, max_hp, alive, kills, deaths, headshots, joined_at
          FROM online_room_players
          WHERE room_code = ?
          ORDER BY joined_at ASC`,
    args: [code],
  });

  if (playersRes.rows.length === 0) {
    await db.execute({ sql: `DELETE FROM online_rooms WHERE room_code = ?`, args: [code] });
    await db.execute({ sql: `DELETE FROM rtc_signals WHERE room_code = ?`, args: [code] });
    return null;
  }

  const players: RtcRoomPlayer[] = playersRes.rows.map((raw) => {
    const p = raw as unknown as Record<string, unknown>;
    return {
      userId: String(p.user_id),
      username: String(p.username),
      team: String(p.team) === 'bravo' ? 'bravo' : 'alpha',
      x: Number(p.x ?? 0),
      y: Number(p.y ?? 0),
      z: Number(p.z ?? 34),
      yaw: Number(p.yaw ?? 0),
      pitch: Number(p.pitch ?? 0),
      crouching: Number(p.crouching ?? 0) === 1,
      sprinting: Number(p.sprinting ?? 0) === 1,
      weaponId: normalizeWeaponId(p.weapon_id),
      hp: Number(p.hp ?? 100),
      maxHp: Number(p.max_hp ?? 100),
      alive: Number(p.alive ?? 1) === 1,
      kills: Number(p.kills ?? 0),
      deaths: Number(p.deaths ?? 0),
      headshots: Number(p.headshots ?? 0),
    };
  });

  let hostUserId = String(rRow.host_user_id);
  let hostName = String(rRow.host_name ?? 'Host');
  const hostStillPresent = players.find((p) => p.userId === hostUserId);
  if (!hostStillPresent) {
    hostUserId = players[0].userId;
    hostName = players[0].username;
  }

  let alphaCount = 0;
  let bravoCount = 0;
  for (const p of players) {
    if (p.team === 'alpha') alphaCount += 1;
    else bravoCount += 1;
  }

  await db.execute({
    sql: `UPDATE online_rooms
          SET host_user_id = ?,
              host_name = ?,
              player_count = ?,
              alpha_count = ?,
              bravo_count = ?,
              updated_at = ?
          WHERE room_code = ?`,
    args: [hostUserId, hostName, players.length, alphaCount, bravoCount, now, code],
  });

  const mode = normalizeMode(rRow.mode);
  const statusRaw = String(rRow.status ?? 'lobby');
  const status: RtcRoomState['status'] =
    statusRaw === 'playing' || statusRaw === 'ended' ? statusRaw : 'lobby';
  const teamSize = normalizeTeamSize(rRow.team_size ?? 4);

  return {
    code,
    hostUserId,
    mapId: normalizeMapId(rRow.map_id),
    mode,
    alphaName: String(rRow.alpha_name ?? 'Alpha'),
    bravoName: String(rRow.bravo_name ?? 'Bravo'),
    status,
    alphaScore: Number(rRow.alpha_score ?? 0),
    bravoScore: Number(rRow.bravo_score ?? 0),
    targetScore: MODE_TARGETS[mode],
    teamSize,
    isPrivate: false,
    players,
  };
}

export async function listActivePublicRtcRooms(): Promise<DbOnlineRoom[]> {
  const db = await getDbOrThrow();
  await pruneStaleRoomsAndSignals(db);
  const res = await db.execute({
    sql: `SELECT r.room_code, r.host_user_id, r.host_name, r.map_id, r.mode, r.alpha_name, r.bravo_name,
                 r.status, r.team_size, r.max_players,
                 COUNT(p.user_id) AS live_count,
                 SUM(CASE WHEN p.team = 'alpha' THEN 1 ELSE 0 END) AS live_alpha,
                 SUM(CASE WHEN p.team = 'bravo' THEN 1 ELSE 0 END) AS live_bravo
          FROM online_rooms r
          JOIN online_room_players p ON p.room_code = r.room_code
          GROUP BY r.room_code
          HAVING live_count > 0
          ORDER BY r.updated_at DESC
          LIMIT 25`,
    args: [],
  });
  return res.rows.map((raw) => {
    const row = raw as unknown as Record<string, unknown>;
    const statusRaw = String(row.status ?? 'lobby');
    const teamSize = normalizeTeamSize(row.team_size ?? 4);
    return {
      code: String(row.room_code),
      hostUserId: String(row.host_user_id),
      hostUsername: String(row.host_name ?? 'Host'),
      mapId: normalizeMapId(row.map_id),
      mode: normalizeMode(row.mode),
      alphaName: String(row.alpha_name ?? 'Alpha'),
      bravoName: String(row.bravo_name ?? 'Bravo'),
      status: (statusRaw === 'playing' || statusRaw === 'ended' ? statusRaw : 'lobby') as DbOnlineRoom['status'],
      playerCount: Number(row.live_count ?? 1),
      alphaCount: Number(row.live_alpha ?? 1),
      bravoCount: Number(row.live_bravo ?? 0),
      teamSize,
      maxPlayers: Number(row.max_players ?? teamSize * 2),
    };
  });
}

async function detachUserFromOtherRooms(db: Client, userId: string, keepCode?: string): Promise<void> {
  const prevRes = await db.execute({
    sql: `SELECT room_code FROM online_room_players WHERE user_id = ?`,
    args: [userId],
  });
  for (const r of prevRes.rows) {
    const prevCode = String((r as unknown as Record<string, unknown>).room_code);
    if (keepCode && prevCode === keepCode) continue;
    await db.execute({
      sql: `DELETE FROM online_room_players WHERE room_code = ? AND user_id = ?`,
      args: [prevCode, userId],
    });
    await reconcileRoomRoster(db, prevCode);
  }
}

async function insertOrRefreshPlayerInRoom(
  db: Client,
  session: SessionPayload,
  code: string,
  preferredTeam?: RtcTeam,
): Promise<RtcRoomState> {
  const now = Date.now();
  await detachUserFromOtherRooms(db, session.userId, code);

  const existingPlayerRes = await db.execute({
    sql: `SELECT team FROM online_room_players WHERE room_code = ? AND user_id = ? LIMIT 1`,
    args: [code, session.userId],
  });

  if (existingPlayerRes.rows.length > 0) {
    await db.execute({
      sql: `UPDATE online_room_players SET username = ?, last_seen_at = ? WHERE room_code = ? AND user_id = ?`,
      args: [session.username, now, code, session.userId],
    });
  } else {
    const countsRes = await db.execute({
      sql: `SELECT
              SUM(CASE WHEN team = 'alpha' THEN 1 ELSE 0 END) AS alpha_cnt,
              SUM(CASE WHEN team = 'bravo' THEN 1 ELSE 0 END) AS bravo_cnt
            FROM online_room_players WHERE room_code = ?`,
      args: [code],
    });
    const cRow = (countsRes.rows[0] ?? {}) as unknown as Record<string, unknown>;
    const roomSizeRes = await db.execute({
      sql: `SELECT team_size FROM online_rooms WHERE room_code = ? LIMIT 1`,
      args: [code],
    });
    const perTeamCap = normalizeTeamSize(
      roomSizeRes.rows.length > 0 ? (roomSizeRes.rows[0] as unknown as Record<string, unknown>).team_size : 4,
    );

    const alphaCnt = Number(cRow.alpha_cnt ?? 0);
    const bravoCnt = Number(cRow.bravo_cnt ?? 0);
    if (alphaCnt + bravoCnt >= perTeamCap * 2) {
      throw new Error(`Room is full (${perTeamCap}v${perTeamCap} max).`);
    }

    let team: RtcTeam;
    if (preferredTeam === 'alpha' && alphaCnt < perTeamCap) {
      team = 'alpha';
    } else if (preferredTeam === 'bravo' && bravoCnt < perTeamCap) {
      team = 'bravo';
    } else {
      team = alphaCnt <= bravoCnt ? 'alpha' : 'bravo';
    }

    const spawn = getSpawnForTeam(team, team === 'alpha' ? alphaCnt : bravoCnt);
    await db.execute({
      sql: `INSERT INTO online_room_players (
              room_code, user_id, username, team, x, y, z, yaw, pitch,
              crouching, sprinting, weapon_id, hp, max_hp, alive,
              kills, deaths, headshots, damage_dealt, joined_at, last_seen_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 'carbine', 100, 100, 1, 0, 0, 0, 0, ?, ?)`,
      args: [code, session.userId, session.username, team, spawn.x, spawn.y, spawn.z, spawn.yaw, now, now],
    });
  }

  const state = await reconcileRoomRoster(db, code);
  if (!state) throw new Error(`Room ${code} could not be loaded.`);
  return state;
}

export async function createRtcRoom(
  session: SessionPayload,
  params: { mapId?: unknown; mode?: unknown; alphaName?: unknown; bravoName?: unknown; teamSize?: unknown },
): Promise<RtcRoomState> {
  const db = await getDbOrThrow();
  await pruneStaleRoomsAndSignals(db);

  const mapId = normalizeMapId(params.mapId);
  const mode = normalizeMode(params.mode);
  const alphaName = validateTeamName(params.alphaName, 'Alpha');
  const bravoName = validateTeamName(params.bravoName, 'Bravo');
  const teamSize = normalizeTeamSize(params.teamSize, 4);
  const now = Date.now();

  let code = makeRoomCode();
  for (let i = 0; i < 8; i++) {
    const check = await db.execute({
      sql: `SELECT room_code FROM online_rooms WHERE room_code = ? LIMIT 1`,
      args: [code],
    });
    if (check.rows.length === 0) break;
    code = makeRoomCode();
  }

  await db.execute({
    sql: `INSERT INTO online_rooms (
            room_code, host_user_id, host_name, map_id, mode, alpha_name, bravo_name,
            status, alpha_score, bravo_score, started_at, match_recorded,
            player_count, alpha_count, bravo_count, team_size, max_players, updated_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'lobby', 0, 0, 0, 0, 1, 1, 0, ?, ?, ?, ?)`,
    args: [code, session.userId, session.username, mapId, mode, alphaName, bravoName, teamSize, teamSize * 2, now, now],
  });

  return insertOrRefreshPlayerInRoom(db, session, code, 'alpha');
}

export async function joinRtcRoom(session: SessionPayload, rawCode: unknown): Promise<RtcRoomState> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!ROOM_CODE_RE.test(code)) {
    throw new Error('Enter a valid 4–8 character room code.');
  }
  const db = await getDbOrThrow();
  await pruneStaleRoomsAndSignals(db);

  const exists = await db.execute({
    sql: `SELECT room_code FROM online_rooms WHERE room_code = ? LIMIT 1`,
    args: [code],
  });
  if (exists.rows.length === 0) {
    throw new Error(`Room ${code} was not found or has closed.`);
  }
  return insertOrRefreshPlayerInRoom(db, session, code);
}

export async function quickMatchRtcRoom(
  session: SessionPayload,
  params: { mapId?: unknown; mode?: unknown; teamSize?: unknown },
): Promise<RtcRoomState> {
  const db = await getDbOrThrow();
  await pruneStaleRoomsAndSignals(db);

  const mapId = normalizeMapId(params.mapId);
  const mode = normalizeMode(params.mode);
  const teamSize = normalizeTeamSize(params.teamSize, 4);

  const openRes = await db.execute({
    sql: `SELECT r.room_code, r.map_id, r.mode, r.max_players, COUNT(p.user_id) AS cnt
          FROM online_rooms r
          JOIN online_room_players p ON p.room_code = r.room_code
          WHERE r.status != 'ended'
          GROUP BY r.room_code
          HAVING cnt > 0 AND cnt < r.max_players
          ORDER BY (CASE WHEN r.map_id = ? AND r.mode = ? THEN 0 ELSE 1 END), cnt DESC, r.updated_at DESC
          LIMIT 1`,
    args: [mapId, mode],
  });

  if (openRes.rows.length > 0) {
    const code = String((openRes.rows[0] as unknown as Record<string, unknown>).room_code);
    return insertOrRefreshPlayerInRoom(db, session, code);
  }

  return createRtcRoom(session, { mapId, mode, teamSize });
}

export async function leaveRtcRoom(session: SessionPayload, rawCode?: unknown): Promise<void> {
  const db = await getDbOrThrow();
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (code) {
    await db.execute({
      sql: `DELETE FROM online_room_players WHERE room_code = ? AND user_id = ?`,
      args: [code, session.userId],
    });
    await reconcileRoomRoster(db, code);
  } else {
    await detachUserFromOtherRooms(db, session.userId);
  }
}

export async function switchTeamRtcRoom(
  session: SessionPayload,
  rawCode: unknown,
  desiredTeam: unknown,
): Promise<RtcRoomState> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!ROOM_CODE_RE.test(code)) throw new Error('Invalid room code.');
  const db = await getDbOrThrow();

  const roomRes = await db.execute({
    sql: `SELECT status, team_size FROM online_rooms WHERE room_code = ? LIMIT 1`,
    args: [code],
  });
  if (roomRes.rows.length === 0) throw new Error('Room not found.');
  const rStateRow = roomRes.rows[0] as unknown as Record<string, unknown>;
  if (String(rStateRow.status) !== 'lobby') {
    throw new Error('Teams can only be switched before match start.');
  }
  const perTeamCap = normalizeTeamSize(rStateRow.team_size ?? 4);

  const selfRes = await db.execute({
    sql: `SELECT team FROM online_room_players WHERE room_code = ? AND user_id = ? LIMIT 1`,
    args: [code, session.userId],
  });
  if (selfRes.rows.length === 0) throw new Error('You are not in this room.');

  const currentTeam: RtcTeam =
    String((selfRes.rows[0] as unknown as Record<string, unknown>).team) === 'bravo' ? 'bravo' : 'alpha';
  const target: RtcTeam =
    desiredTeam === 'alpha' ? 'alpha' : desiredTeam === 'bravo' ? 'bravo' : currentTeam === 'alpha' ? 'bravo' : 'alpha';

  if (target !== currentTeam) {
    const countsRes = await db.execute({
      sql: `SELECT SUM(CASE WHEN team = ? THEN 1 ELSE 0 END) AS target_cnt FROM online_room_players WHERE room_code = ?`,
      args: [target, code],
    });
    const targetCnt = Number(((countsRes.rows[0] ?? {}) as unknown as Record<string, unknown>).target_cnt ?? 0);
    if (targetCnt >= perTeamCap) {
      throw new Error('Selected team is full.');
    }
    await db.execute({
      sql: `UPDATE online_room_players SET team = ?, last_seen_at = ? WHERE room_code = ? AND user_id = ?`,
      args: [target, Date.now(), code, session.userId],
    });
  }

  const state = await reconcileRoomRoster(db, code);
  if (!state) throw new Error('Room closed.');
  return state;
}

export async function configRtcRoom(
  session: SessionPayload,
  rawCode: unknown,
  params: { mapId?: unknown; mode?: unknown; alphaName?: unknown; bravoName?: unknown; teamSize?: unknown },
): Promise<RtcRoomState> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!ROOM_CODE_RE.test(code)) throw new Error('Invalid room code.');
  const db = await getDbOrThrow();

  const roomRes = await db.execute({
    sql: `SELECT host_user_id, map_id, mode, alpha_name, bravo_name, team_size, status FROM online_rooms WHERE room_code = ? LIMIT 1`,
    args: [code],
  });
  if (roomRes.rows.length === 0) throw new Error('Room not found.');
  const row = roomRes.rows[0] as unknown as Record<string, unknown>;
  if (String(row.host_user_id) !== session.userId) {
    throw new Error('Only the room host can update settings.');
  }
  if (String(row.status) !== 'lobby') {
    throw new Error('Room settings can only be changed in lobby.');
  }

  const mapId = params.mapId !== undefined ? normalizeMapId(params.mapId) : normalizeMapId(row.map_id);
  const mode = params.mode !== undefined ? normalizeMode(params.mode) : normalizeMode(row.mode);
  const teamSize =
    params.teamSize !== undefined
      ? normalizeTeamSize(params.teamSize, normalizeTeamSize(row.team_size ?? 4))
      : normalizeTeamSize(row.team_size ?? 4);
  const alphaName =
    typeof params.alphaName === 'string'
      ? validateTeamName(params.alphaName, String(row.alpha_name ?? 'Alpha'))
      : String(row.alpha_name ?? 'Alpha');
  const bravoName =
    typeof params.bravoName === 'string'
      ? validateTeamName(params.bravoName, String(row.bravo_name ?? 'Bravo'))
      : String(row.bravo_name ?? 'Bravo');

  await db.execute({
    sql: `UPDATE online_rooms
          SET map_id = ?, mode = ?, alpha_name = ?, bravo_name = ?, team_size = ?, max_players = ?, updated_at = ?
          WHERE room_code = ?`,
    args: [mapId, mode, alphaName, bravoName, teamSize, teamSize * 2, Date.now(), code],
  });

  const state = await reconcileRoomRoster(db, code);
  if (!state) throw new Error('Room not found.');
  return state;
}

export async function startMatchRtcRoom(session: SessionPayload, rawCode: unknown): Promise<RtcRoomState> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!ROOM_CODE_RE.test(code)) throw new Error('Invalid room code.');
  const db = await getDbOrThrow();

  const roomRes = await db.execute({
    sql: `SELECT host_user_id FROM online_rooms WHERE room_code = ? LIMIT 1`,
    args: [code],
  });
  if (roomRes.rows.length === 0) throw new Error('Room not found.');
  if (String((roomRes.rows[0] as unknown as Record<string, unknown>).host_user_id) !== session.userId) {
    throw new Error('Only the host can start the match.');
  }

  const now = Date.now();
  await db.execute({
    sql: `UPDATE online_rooms
          SET status = 'playing', alpha_score = 0, bravo_score = 0, started_at = ?, match_recorded = 0, updated_at = ?
          WHERE room_code = ?`,
    args: [now, now, code],
  });

  const playersRes = await db.execute({
    sql: `SELECT user_id, team FROM online_room_players WHERE room_code = ? ORDER BY joined_at ASC`,
    args: [code],
  });
  let aIdx = 0;
  let bIdx = 0;
  for (const r of playersRes.rows) {
    const pr = r as unknown as Record<string, unknown>;
    const team: RtcTeam = String(pr.team) === 'bravo' ? 'bravo' : 'alpha';
    const sp = getSpawnForTeam(team, team === 'alpha' ? aIdx++ : bIdx++);
    await db.execute({
      sql: `UPDATE online_room_players
            SET x = ?, y = ?, z = ?, yaw = ?, pitch = 0, hp = 100, alive = 1,
                kills = 0, deaths = 0, headshots = 0, damage_dealt = 0, last_seen_at = ?
            WHERE room_code = ? AND user_id = ?`,
      args: [sp.x, sp.y, sp.z, sp.yaw, now, code, String(pr.user_id)],
    });
  }

  const state = await reconcileRoomRoster(db, code);
  if (!state) throw new Error('Room not found.');
  return state;
}

export async function pushRtcSignal(
  session: SessionPayload,
  params: {
    code: unknown;
    toUserId: unknown;
    kind: unknown;
    payload: unknown;
  },
): Promise<{ signalId: number }> {
  const code = typeof params.code === 'string' ? params.code.trim().toUpperCase() : '';
  if (!ROOM_CODE_RE.test(code)) throw new Error('Invalid room code.');
  const kind = VALID_SIGNAL_KINDS.has(params.kind as RtcSignalKind) ? (params.kind as RtcSignalKind) : null;
  if (!kind) throw new Error('Invalid signal kind.');
  const toUserId = typeof params.toUserId === 'string' ? params.toUserId.trim() : '';
  if (!toUserId || toUserId.length > 80) throw new Error('Invalid target user.');

  const payloadJson = JSON.stringify(params.payload ?? {});
  if (!payloadJson || payloadJson.length > MAX_SIGNAL_JSON_CHARS) {
    throw new Error('Signal payload exceeds size limit.');
  }

  const db = await getDbOrThrow();

  // Verify sender belongs to room
  const memberRes = await db.execute({
    sql: `SELECT user_id FROM online_room_players WHERE room_code = ? AND user_id = ? LIMIT 1`,
    args: [code, session.userId],
  });
  if (memberRes.rows.length === 0) {
    throw new Error('Not a member of this room.');
  }

  // Enforce room isolation: targeted peer must also belong to this room
  if (toUserId !== '*') {
    const targetRes = await db.execute({
      sql: `SELECT user_id FROM online_room_players WHERE room_code = ? AND user_id = ? LIMIT 1`,
      args: [code, toUserId],
    });
    if (targetRes.rows.length === 0) {
      return { signalId: 0 };
    }
  }

  const now = Date.now();
  await db.execute({
    sql: `UPDATE online_room_players SET last_seen_at = ? WHERE room_code = ? AND user_id = ?`,
    args: [now, code, session.userId],
  });

  const ins = await db.execute({
    sql: `INSERT INTO rtc_signals (room_code, from_user_id, to_user_id, kind, payload_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [code, session.userId, toUserId, kind, payloadJson, now],
  });

  return { signalId: Number(ins.lastInsertRowid ?? 0) };
}

export async function syncPlayerAndPollRoom(
  session: SessionPayload,
  params: {
    code: unknown;
    afterSignalId?: unknown;
    selfState?: Record<string, unknown> | null;
    hostScores?: { alphaScore?: unknown; bravoScore?: unknown } | null;
  },
): Promise<{ room: RtcRoomState | null; signals: RtcSignalRow[] }> {
  const code = typeof params.code === 'string' ? params.code.trim().toUpperCase() : '';
  if (!ROOM_CODE_RE.test(code)) throw new Error('Invalid room code.');
  const db = await getDbOrThrow();
  await pruneStaleRoomsAndSignals(db);

  const now = Date.now();
  const memberRes = await db.execute({
    sql: `SELECT x, y, z, yaw, pitch, crouching, sprinting, weapon_id, hp, alive
          FROM online_room_players
          WHERE room_code = ? AND user_id = ? LIMIT 1`,
    args: [code, session.userId],
  });
  if (memberRes.rows.length === 0) {
    const fallbackRoom = await reconcileRoomRoster(db, code);
    return { room: fallbackRoom, signals: [] };
  }

  const cur = memberRes.rows[0] as unknown as Record<string, unknown>;
  const s = params.selfState;
  if (s && typeof s === 'object') {
    const x = finiteClamp(s.x, -900, 900, Number(cur.x ?? 0));
    const y = finiteClamp(s.y, -2, 16, Number(cur.y ?? 0));
    const z = finiteClamp(s.z, -900, 900, Number(cur.z ?? 0));
    const yaw = finiteClamp(s.yaw, -Math.PI * 4, Math.PI * 4, Number(cur.yaw ?? 0));
    const pitch = finiteClamp(s.pitch, -1.5, 1.5, Number(cur.pitch ?? 0));
    const crouching = s.crouching ? 1 : 0;
    const sprinting = s.sprinting ? 1 : 0;
    const weaponId = s.weaponId !== undefined ? normalizeWeaponId(s.weaponId) : normalizeWeaponId(cur.weapon_id);
    const hp = Math.round(finiteClamp(s.hp, 0, 100, Number(cur.hp ?? 100)));
    const alive = s.alive === false ? 0 : 1;

    await db.execute({
      sql: `UPDATE online_room_players
            SET x = ?, y = ?, z = ?, yaw = ?, pitch = ?, crouching = ?, sprinting = ?,
                weapon_id = ?, hp = ?, alive = ?, last_seen_at = ?
            WHERE room_code = ? AND user_id = ?`,
      args: [x, y, z, yaw, pitch, crouching, sprinting, weaponId, hp, alive, now, code, session.userId],
    });
  } else {
    await db.execute({
      sql: `UPDATE online_room_players SET last_seen_at = ? WHERE room_code = ? AND user_id = ?`,
      args: [now, code, session.userId],
    });
  }

  if (params.hostScores && typeof params.hostScores === 'object') {
    const aScore = Math.round(finiteClamp(params.hostScores.alphaScore, 0, 999, 0));
    const bScore = Math.round(finiteClamp(params.hostScores.bravoScore, 0, 999, 0));
    await db.execute({
      sql: `UPDATE online_rooms
            SET alpha_score = ?, bravo_score = ?, updated_at = ?
            WHERE room_code = ? AND host_user_id = ? AND status = 'playing'`,
      args: [aScore, bScore, now, code, session.userId],
    });
  }

  const afterId =
    typeof params.afterSignalId === 'number' && Number.isFinite(params.afterSignalId)
      ? Math.max(0, Math.floor(params.afterSignalId))
      : 0;

  const sigRes = await db.execute({
    sql: `SELECT id, room_code, from_user_id, to_user_id, kind, payload_json, created_at
          FROM rtc_signals
          WHERE room_code = ?
            AND id > ?
            AND from_user_id != ?
            AND (to_user_id = ? OR to_user_id = '*')
          ORDER BY id ASC
          LIMIT 60`,
    args: [code, afterId, session.userId, session.userId],
  });

  const signals: RtcSignalRow[] = [];
  for (const raw of sigRes.rows) {
    const r = raw as unknown as Record<string, unknown>;
    try {
      signals.push({
        id: Number(r.id),
        roomCode: String(r.room_code),
        fromUserId: String(r.from_user_id),
        toUserId: String(r.to_user_id),
        kind: String(r.kind) as RtcSignalKind,
        payload: JSON.parse(String(r.payload_json ?? '{}')),
        createdAt: Number(r.created_at ?? 0),
      });
    } catch {
      // ignore corrupted signal entry
    }
  }

  const room = await reconcileRoomRoster(db, code);
  return { room, signals };
}

export async function recordEndRtcRoom(
  session: SessionPayload,
  params: {
    code: unknown;
    winnerTeam: unknown;
    alphaScore: unknown;
    bravoScore: unknown;
    participants?: unknown;
  },
): Promise<RtcRoomState | null> {
  const code = typeof params.code === 'string' ? params.code.trim().toUpperCase() : '';
  if (!ROOM_CODE_RE.test(code)) throw new Error('Invalid room code.');
  const db = await getDbOrThrow();

  const roomRes = await db.execute({
    sql: `SELECT host_user_id, map_id, mode, started_at, match_recorded
          FROM online_rooms WHERE room_code = ? LIMIT 1`,
    args: [code],
  });
  if (roomRes.rows.length === 0) return null;
  const rRow = roomRes.rows[0] as unknown as Record<string, unknown>;
  if (String(rRow.host_user_id) !== session.userId) {
    throw new Error('Only the room host can finalize match results.');
  }

  const winnerTeam: RtcTeam = params.winnerTeam === 'bravo' ? 'bravo' : 'alpha';
  const alphaScore = Math.round(finiteClamp(params.alphaScore, 0, 999, 0));
  const bravoScore = Math.round(finiteClamp(params.bravoScore, 0, 999, 0));
  const now = Date.now();

  const upd = await db.execute({
    sql: `UPDATE online_rooms
          SET status = 'ended', alpha_score = ?, bravo_score = ?, match_recorded = 1, updated_at = ?
          WHERE room_code = ? AND host_user_id = ? AND match_recorded = 0`,
    args: [alphaScore, bravoScore, now, code, session.userId],
  });

  if (upd.rowsAffected > 0) {
    const playersRes = await db.execute({
      sql: `SELECT user_id, team, kills, deaths, headshots, damage_dealt, joined_at
            FROM online_room_players WHERE room_code = ?`,
      args: [code],
    });
    const rawParticipants = Array.isArray(params.participants) ? params.participants : [];
    const byId = new Map<string, Record<string, unknown>>();
    for (const item of rawParticipants) {
      if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).userId === 'string') {
        byId.set(String((item as Record<string, unknown>).userId), item as Record<string, unknown>);
      }
    }

    const participants: MatchParticipantResult[] = playersRes.rows.map((raw) => {
      const pr = raw as unknown as Record<string, unknown>;
      const uid = String(pr.user_id);
      const override = byId.get(uid);
      return {
        userId: uid,
        team: String(pr.team) === 'bravo' ? 'bravo' : 'alpha',
        kills: Math.round(finiteClamp(override?.kills ?? pr.kills, 0, 200, 0)),
        deaths: Math.round(finiteClamp(override?.deaths ?? pr.deaths, 0, 200, 0)),
        headshots: Math.round(finiteClamp(override?.headshots ?? pr.headshots, 0, 200, 0)),
        damageDealt: Math.round(finiteClamp(override?.damageDealt ?? pr.damage_dealt, 0, 50000, 0)),
        joinedAt: Number(pr.joined_at ?? now),
      };
    });

    const startedAt = Number(rRow.started_at ?? 0);
    const durationSeconds = startedAt > 0 ? Math.max(1, Math.floor((now - startedAt) / 1000)) : 1;

    await recordMatchResult({
      roomCode: code,
      mapId: normalizeMapId(rRow.map_id),
      mode: normalizeMode(rRow.mode),
      winnerTeam,
      alphaScore,
      bravoScore,
      durationSeconds,
      participants,
    });
  }

  return reconcileRoomRoster(db, code);
}
