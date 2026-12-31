import { randomBytes } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { validateTeamName, verifySessionToken, type SessionPayload } from './auth.ts';
import {
  deleteOnlineRoom,
  recordMatchResult,
  upsertOnlineRoom,
  type MatchParticipantResult,
} from './db.ts';

export type MapId = 'highway' | 'refinery' | 'harbor' | 'arctic';
export type GameMode = 'elimination' | 'tdm' | 'domination';
export type Team = 'alpha' | 'bravo';
export type WeaponId = 'carbine' | 'shotgun' | 'marksman';

const VALID_MAPS = new Set<MapId>(['highway', 'refinery', 'harbor', 'arctic']);
const VALID_MODES = new Set<GameMode>(['elimination', 'tdm', 'domination']);
const VALID_WEAPONS = new Set<WeaponId>(['carbine', 'shotgun', 'marksman']);
const ROOM_CODE_RE = /^[A-Z0-9]{4,8}$/;
const MAX_PLAYERS_PER_TEAM = 6;
const MAX_MESSAGE_BYTES = 16 * 1024;

const WEAPON_DAMAGE_CAPS: Record<WeaponId, number> = {
  carbine: 75,
  shotgun: 220,
  marksman: 200,
};

const MODE_TARGETS: Record<GameMode, number> = {
  elimination: 3,
  tdm: 25,
  domination: 100,
};

interface PlayerState {
  userId: string;
  username: string;
  team: Team;
  ws: WebSocket;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  weaponId: WeaponId;
  hp: number;
  maxHp: number;
  alive: boolean;
  kills: number;
  deaths: number;
  headshots: number;
  damageDealt: number;
  joinedAt: number;
  lastMoveAt: number;
}

interface RoomState {
  code: string;
  hostUserId: string;
  mapId: MapId;
  mode: GameMode;
  alphaName: string;
  bravoName: string;
  teamSize: number;
  status: 'lobby' | 'playing' | 'ended';
  alphaScore: number;
  bravoScore: number;
  startedAt: number;
  players: Map<string, PlayerState>;
  isPrivate: boolean;
  createdAt: number;
  matchRecorded: boolean;
}

export interface PublicRoomSummary {
  code: string;
  hostUserId: string;
  mapId: MapId;
  mode: GameMode;
  alphaName: string;
  bravoName: string;
  status: 'lobby' | 'playing' | 'ended';
  playerCount: number;
  alphaCount: number;
  bravoCount: number;
  teamSize?: number;
  maxPlayers: number;
  hostUsername: string;
}

const rooms = new Map<string, RoomState>();
const authedSockets = new Set<WebSocket>();

function clampTeamSize(v: unknown, fallback = 4): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(MAX_PLAYERS_PER_TEAM, Math.round(n)));
}

function syncRoomToDb(room: RoomState): void {
  if (room.isPrivate) return;
  const { alpha, bravo } = countTeams(room);
  const host = room.players.get(room.hostUserId);
  void upsertOnlineRoom({
    code: room.code,
    hostUserId: room.hostUserId,
    hostUsername: host?.username ?? 'Host',
    mapId: room.mapId,
    mode: room.mode,
    alphaName: room.alphaName,
    bravoName: room.bravoName,
    status: room.status,
    playerCount: room.players.size,
    alphaCount: alpha,
    bravoCount: bravo,
    teamSize: room.teamSize,
    maxPlayers: room.teamSize * 2,
  });
}

function broadcastRoomList(): void {
  const payload = JSON.stringify({ type: 'rooms:updated', rooms: listPublicRooms() });
  for (const sock of authedSockets) {
    if (sock.readyState === WebSocket.OPEN) sock.send(payload);
  }
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[bytes[i] % chars.length];
    }
    if (!rooms.has(code)) return code;
  }
  return randomBytes(3).toString('hex').toUpperCase();
}

function finiteClamp(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(room: RoomState, payload: Record<string, unknown>, excludeUserId?: string): void {
  const raw = JSON.stringify(payload);
  for (const [uid, player] of room.players) {
    if (excludeUserId && uid === excludeUserId) continue;
    if (player.ws.readyState === WebSocket.OPEN) {
      player.ws.send(raw);
    }
  }
}

function countTeams(room: RoomState): { alpha: number; bravo: number } {
  let alpha = 0;
  let bravo = 0;
  for (const p of room.players.values()) {
    if (p.team === 'alpha') alpha += 1;
    else bravo += 1;
  }
  return { alpha, bravo };
}

function serializeRoom(room: RoomState) {
  return {
    code: room.code,
    hostUserId: room.hostUserId,
    mapId: room.mapId,
    mode: room.mode,
    alphaName: room.alphaName,
    bravoName: room.bravoName,
    status: room.status,
    alphaScore: room.alphaScore,
    bravoScore: room.bravoScore,
    targetScore: MODE_TARGETS[room.mode],
    teamSize: room.teamSize,
    isPrivate: room.isPrivate,
    players: Array.from(room.players.values()).map((p) => ({
      userId: p.userId,
      username: p.username,
      team: p.team,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      pitch: p.pitch,
      crouching: p.crouching,
      sprinting: p.sprinting,
      weaponId: p.weaponId,
      hp: p.hp,
      maxHp: p.maxHp,
      alive: p.alive,
      kills: p.kills,
      deaths: p.deaths,
      headshots: p.headshots,
    })),
  };
}

export function listPublicRooms(): PublicRoomSummary[] {
  const list: PublicRoomSummary[] = [];
  for (const room of rooms.values()) {
    if (room.isPrivate) continue;
    if (room.players.size === 0) continue;
    const { alpha, bravo } = countTeams(room);
    const host = room.players.get(room.hostUserId);
    list.push({
      code: room.code,
      hostUserId: room.hostUserId,
      mapId: room.mapId,
      mode: room.mode,
      alphaName: room.alphaName,
      bravoName: room.bravoName,
      status: room.status,
      playerCount: room.players.size,
      alphaCount: alpha,
      bravoCount: bravo,
      teamSize: room.teamSize,
      maxPlayers: room.teamSize * 2,
      hostUsername: host?.username ?? 'Host',
    });
  }
  list.sort((a, b) => b.playerCount - a.playerCount);
  return list.slice(0, 20);
}

function removePlayerFromRoom(userId: string, activeRoomRef: { room: RoomState | null }): void {
  const room = activeRoomRef.room;
  if (!room) return;
  activeRoomRef.room = null;

  const existed = room.players.delete(userId);
  if (!existed) return;

  if (room.players.size === 0) {
    rooms.delete(room.code);
    void deleteOnlineRoom(room.code);
    broadcastRoomList();
    return;
  }

  if (room.hostUserId === userId) {
    const nextHost = room.players.keys().next().value as string | undefined;
    if (nextHost) room.hostUserId = nextHost;
  }

  syncRoomToDb(room);
  broadcastRoomList();
  broadcast(room, {
    type: 'player:left',
    userId,
    room: serializeRoom(room),
  });
}

async function finishRoomMatch(room: RoomState, winnerTeam: Team, reason: string): Promise<void> {
  if (room.matchRecorded) return;
  room.matchRecorded = true;
  room.status = 'ended';

  const durationSeconds = room.startedAt > 0 ? Math.max(1, Math.floor((Date.now() - room.startedAt) / 1000)) : 1;

  const participants: MatchParticipantResult[] = Array.from(room.players.values()).map((p) => ({
    userId: p.userId,
    team: p.team,
    kills: p.kills,
    deaths: p.deaths,
    headshots: p.headshots,
    damageDealt: p.damageDealt,
    joinedAt: p.joinedAt,
  }));

  broadcast(room, {
    type: 'match:ended',
    winnerTeam,
    reason,
    alphaScore: room.alphaScore,
    bravoScore: room.bravoScore,
    room: serializeRoom(room),
  });

  await recordMatchResult({
    roomCode: room.code,
    mapId: room.mapId,
    mode: room.mode,
    winnerTeam,
    alphaScore: room.alphaScore,
    bravoScore: room.bravoScore,
    durationSeconds,
    participants,
  });
}

function getSpawnForTeam(team: Team, slotIndex: number): { x: number; y: number; z: number; yaw: number } {
  const spread = ((slotIndex % 6) - 2.5) * 4.0;
  if (team === 'alpha') {
    return { x: spread, y: 0, z: 34, yaw: 0 };
  }
  return { x: spread, y: 0, z: -34, yaw: Math.PI };
}

function createOrJoinRoom(
  ws: WebSocket,
  session: SessionPayload,
  room: RoomState,
  activeRoomRef: { room: RoomState | null },
  preferredTeam?: Team,
): void {
  // Clean up any previous room membership for this socket
  if (activeRoomRef.room && activeRoomRef.room.code !== room.code) {
    removePlayerFromRoom(session.userId, activeRoomRef);
  }

  // Idempotent guard: replace existing connection for same userId in same room (reconnect handling)
  const existing = room.players.get(session.userId);
  if (existing && existing.ws !== ws) {
    existing.ws = ws;
    activeRoomRef.room = room;
    sendJson(ws, { type: 'room:joined', selfUserId: session.userId, room: serializeRoom(room) });
    return;
  }

  const { alpha, bravo } = countTeams(room);
  if (alpha + bravo >= room.teamSize * 2) {
    sendJson(ws, { type: 'error', message: `Room is full (${room.teamSize}v${room.teamSize} max).` });
    return;
  }

  let team: Team;
  if (preferredTeam === 'alpha' && alpha < room.teamSize) {
    team = 'alpha';
  } else if (preferredTeam === 'bravo' && bravo < room.teamSize) {
    team = 'bravo';
  } else {
    team = alpha <= bravo ? 'alpha' : 'bravo';
  }

  const spawn = getSpawnForTeam(team, team === 'alpha' ? alpha : bravo);
  const player: PlayerState = {
    userId: session.userId,
    username: session.username,
    team,
    ws,
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    yaw: spawn.yaw,
    pitch: 0,
    crouching: false,
    sprinting: false,
    weaponId: 'carbine',
    hp: 100,
    maxHp: 100,
    alive: true,
    kills: 0,
    deaths: 0,
    headshots: 0,
    damageDealt: 0,
    joinedAt: Date.now(),
    lastMoveAt: 0,
  };

  room.players.set(session.userId, player);
  activeRoomRef.room = room;
  syncRoomToDb(room);
  broadcastRoomList();

  sendJson(ws, { type: 'room:joined', selfUserId: session.userId, room: serializeRoom(room) });
  broadcast(
    room,
    {
      type: 'player:joined',
      player: {
        userId: player.userId,
        username: player.username,
        team: player.team,
        x: player.x,
        y: player.y,
        z: player.z,
        yaw: player.yaw,
        pitch: player.pitch,
        crouching: player.crouching,
        sprinting: player.sprinting,
        weaponId: player.weaponId,
        hp: player.hp,
        maxHp: player.maxHp,
        alive: player.alive,
      },
      room: serializeRoom(room),
    },
    session.userId,
  );
}

export function attachMultiplayerServer(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_MESSAGE_BYTES,
  });

  // Periodic heartbeat to clear dead mobile/browser sockets
  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const sock = client as WebSocket & { isAlive?: boolean };
      if (sock.isAlive === false) {
        sock.terminate();
        continue;
      }
      sock.isAlive = false;
      sock.ping();
    }
  }, 25_000);

  wss.on('close', () => clearInterval(heartbeat));

  wss.on('connection', (rawWs) => {
    const ws = rawWs as WebSocket & { isAlive?: boolean };
    ws.isAlive = true;
    let session: SessionPayload | null = null;
    const activeRoomRef: { room: RoomState | null } = { room: null };

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const authTimeout = setTimeout(() => {
      if (!session && ws.readyState === WebSocket.OPEN) {
        sendJson(ws, { type: 'error', message: 'Authentication timed out.' });
        ws.close(4001, 'Auth timeout');
      }
    }, 10_000);

    ws.on('message', async (data) => {
      let msg: Record<string, unknown>;
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const parsed = JSON.parse(text) as unknown;
        if (!parsed || typeof parsed !== 'object') return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      const type = msg.type;
      if (typeof type !== 'string') return;

      // Authenticate first before accepting any lobby/gameplay message
      if (type === 'auth') {
        const verified = await verifySessionToken(typeof msg.token === 'string' ? msg.token : null);
        if (!verified) {
          sendJson(ws, { type: 'auth:error', message: 'Invalid or expired session token.' });
          return;
        }
        session = verified;
        authedSockets.add(ws);
        clearTimeout(authTimeout);
        sendJson(ws, {
          type: 'auth:ok',
          userId: verified.userId,
          username: verified.username,
          rooms: listPublicRooms(),
        });
        return;
      }

      if (!session) {
        sendJson(ws, { type: 'error', message: 'Please sign in before joining online matches.' });
        return;
      }

      if (type === 'room:list') {
        sendJson(ws, { type: 'room:list', rooms: listPublicRooms() });
        return;
      }

      if (type === 'room:create') {
        const mapId: MapId = VALID_MAPS.has(msg.mapId as MapId) ? (msg.mapId as MapId) : 'highway';
        const mode: GameMode = VALID_MODES.has(msg.mode as GameMode) ? (msg.mode as GameMode) : 'tdm';
        const alphaName = validateTeamName(msg.alphaName, 'Alpha');
        const bravoName = validateTeamName(msg.bravoName, 'Bravo');
        const teamSize = clampTeamSize(msg.teamSize, 4);
        const isPrivate = false; // rooms are always public so anybody anywhere can see & join
        const code = generateRoomCode();
        const room: RoomState = {
          code,
          hostUserId: session.userId,
          mapId,
          mode,
          alphaName,
          bravoName,
          teamSize,
          status: 'lobby',
          alphaScore: 0,
          bravoScore: 0,
          startedAt: 0,
          players: new Map(),
          isPrivate,
          createdAt: Date.now(),
          matchRecorded: false,
        };
        rooms.set(code, room);
        createOrJoinRoom(ws, session, room, activeRoomRef, 'alpha');
        return;
      }

      if (type === 'room:join') {
        const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase() : '';
        if (!ROOM_CODE_RE.test(code)) {
          sendJson(ws, { type: 'error', message: 'Enter a valid 4–8 character room code.' });
          return;
        }
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, { type: 'error', message: `Room ${code} was not found.` });
          return;
        }
        createOrJoinRoom(ws, session, room, activeRoomRef);
        return;
      }

      if (type === 'room:quick') {
        const mapId: MapId = VALID_MAPS.has(msg.mapId as MapId) ? (msg.mapId as MapId) : 'highway';
        const mode: GameMode = VALID_MODES.has(msg.mode as GameMode) ? (msg.mode as GameMode) : 'tdm';
        const teamSize = clampTeamSize(msg.teamSize, 4);
        let bestRoom: RoomState | null = null;
        for (const r of rooms.values()) {
          if (r.isPrivate || r.status === 'ended') continue;
          if (r.players.size >= r.teamSize * 2) continue;
          if (r.mapId === mapId && r.mode === mode) {
            bestRoom = r;
            break;
          }
          if (!bestRoom) bestRoom = r;
        }
        if (!bestRoom) {
          const code = generateRoomCode();
          bestRoom = {
            code,
            hostUserId: session.userId,
            mapId,
            mode,
            alphaName: 'Alpha',
            bravoName: 'Bravo',
            teamSize,
            status: 'lobby',
            alphaScore: 0,
            bravoScore: 0,
            startedAt: 0,
            players: new Map(),
            isPrivate: false,
            createdAt: Date.now(),
            matchRecorded: false,
          };
          rooms.set(code, bestRoom);
        }
        createOrJoinRoom(ws, session, bestRoom, activeRoomRef);
        return;
      }

      if (type === 'room:leave') {
        removePlayerFromRoom(session.userId, activeRoomRef);
        sendJson(ws, { type: 'room:left' });
        return;
      }

      const room = activeRoomRef.room;
      if (!room) return;
      const self = room.players.get(session.userId);
      if (!self) return;

      if (type === 'room:switchTeam' && room.status === 'lobby') {
        const target: Team = msg.team === 'alpha' ? 'alpha' : msg.team === 'bravo' ? 'bravo' : self.team === 'alpha' ? 'bravo' : 'alpha';
        const { alpha, bravo } = countTeams(room);
        if (target === 'alpha' && self.team !== 'alpha' && alpha < room.teamSize) {
          self.team = 'alpha';
        } else if (target === 'bravo' && self.team !== 'bravo' && bravo < room.teamSize) {
          self.team = 'bravo';
        }
        broadcast(room, { type: 'room:state', room: serializeRoom(room) });
        return;
      }

      if (type === 'room:config' && room.hostUserId === session.userId && room.status === 'lobby') {
        if (VALID_MAPS.has(msg.mapId as MapId)) room.mapId = msg.mapId as MapId;
        if (VALID_MODES.has(msg.mode as GameMode)) room.mode = msg.mode as GameMode;
        if (msg.teamSize !== undefined) room.teamSize = clampTeamSize(msg.teamSize, room.teamSize);
        if (typeof msg.alphaName === 'string') room.alphaName = validateTeamName(msg.alphaName, room.alphaName);
        if (typeof msg.bravoName === 'string') room.bravoName = validateTeamName(msg.bravoName, room.bravoName);
        syncRoomToDb(room);
        broadcastRoomList();
        broadcast(room, { type: 'room:state', room: serializeRoom(room) });
        return;
      }

      if (type === 'match:start' && room.hostUserId === session.userId) {
        room.status = 'playing';
        room.alphaScore = 0;
        room.bravoScore = 0;
        room.matchRecorded = false;
        room.startedAt = Date.now();
        syncRoomToDb(room);
        broadcastRoomList();
        let aIdx = 0;
        let bIdx = 0;
        for (const p of room.players.values()) {
          const sp = getSpawnForTeam(p.team, p.team === 'alpha' ? aIdx++ : bIdx++);
          p.x = sp.x;
          p.y = sp.y;
          p.z = sp.z;
          p.yaw = sp.yaw;
          p.pitch = 0;
          p.hp = 100;
          p.alive = true;
          p.kills = 0;
          p.deaths = 0;
          p.headshots = 0;
          p.damageDealt = 0;
        }
        broadcast(room, { type: 'match:started', room: serializeRoom(room) });
        return;
      }

      if (type === 'player:move' && room.status === 'playing') {
        const now = Date.now();
        if (now - self.lastMoveAt < 30) return; // cap at ~33Hz per player
        self.lastMoveAt = now;
        self.x = finiteClamp(msg.x, -900, 900, self.x);
        self.y = finiteClamp(msg.y, -2, 16, self.y);
        self.z = finiteClamp(msg.z, -900, 900, self.z);
        self.yaw = finiteClamp(msg.yaw, -Math.PI * 4, Math.PI * 4, self.yaw);
        self.pitch = finiteClamp(msg.pitch, -1.5, 1.5, self.pitch);
        self.crouching = Boolean(msg.crouching);
        self.sprinting = Boolean(msg.sprinting);
        if (VALID_WEAPONS.has(msg.weaponId as WeaponId)) {
          self.weaponId = msg.weaponId as WeaponId;
        }
        broadcast(
          room,
          {
            type: 'player:moved',
            userId: self.userId,
            x: self.x,
            y: self.y,
            z: self.z,
            yaw: self.yaw,
            pitch: self.pitch,
            crouching: self.crouching,
            sprinting: self.sprinting,
            weaponId: self.weaponId,
          },
          self.userId,
        );
        return;
      }

      if (type === 'player:fire' && room.status === 'playing') {
        const weaponId: WeaponId = VALID_WEAPONS.has(msg.weaponId as WeaponId) ? (msg.weaponId as WeaponId) : self.weaponId;
        broadcast(
          room,
          {
            type: 'player:fired',
            userId: self.userId,
            weaponId,
            ox: finiteClamp(msg.ox, -900, 900, self.x),
            oy: finiteClamp(msg.oy, 0, 16, self.y + 1.5),
            oz: finiteClamp(msg.oz, -900, 900, self.z),
            tx: finiteClamp(msg.tx, -1100, 1100, self.x),
            ty: finiteClamp(msg.ty, -10, 80, self.y + 1.5),
            tz: finiteClamp(msg.tz, -1100, 1100, self.z),
          },
          self.userId,
        );
        return;
      }

      if (type === 'player:hit' && room.status === 'playing') {
        const targetUserId = typeof msg.targetUserId === 'string' ? msg.targetUserId : '';
        const target = room.players.get(targetUserId);
        if (!target || !target.alive || !self.alive || target.team === self.team) return;

        const weaponId: WeaponId = VALID_WEAPONS.has(msg.weaponId as WeaponId) ? (msg.weaponId as WeaponId) : self.weaponId;
        const maxCap = WEAPON_DAMAGE_CAPS[weaponId];
        const damage = Math.round(finiteClamp(msg.damage, 1, maxCap, 20));
        const headshot = Boolean(msg.headshot);

        self.damageDealt += damage;
        target.hp = Math.max(0, target.hp - damage);

        let killed = false;
        if (target.hp <= 0) {
          target.alive = false;
          target.deaths += 1;
          self.kills += 1;
          if (headshot) self.headshots += 1;
          killed = true;

          if (room.mode === 'tdm') {
            if (self.team === 'alpha') room.alphaScore += 1;
            else room.bravoScore += 1;
          }
        }

        broadcast(room, {
          type: 'player:damaged',
          attackerUserId: self.userId,
          attackerName: self.username,
          attackerTeam: self.team,
          targetUserId: target.userId,
          targetName: target.username,
          targetTeam: target.team,
          weaponId,
          damage,
          headshot,
          targetHp: target.hp,
          killed,
          alphaScore: room.alphaScore,
          bravoScore: room.bravoScore,
        });

        if (killed && room.mode === 'tdm' && (room.alphaScore >= MODE_TARGETS.tdm || room.bravoScore >= MODE_TARGETS.tdm)) {
          const winner: Team = room.alphaScore >= MODE_TARGETS.tdm ? 'alpha' : 'bravo';
          void finishRoomMatch(room, winner, `${winner === 'alpha' ? 'Alpha' : 'Bravo'} reached ${MODE_TARGETS.tdm} eliminations.`);
        }
        return;
      }

      if (type === 'player:respawn' && room.status === 'playing' && room.mode !== 'elimination') {
        const sp = getSpawnForTeam(self.team, Math.floor(Math.random() * 6));
        self.alive = true;
        self.hp = 100;
        self.x = sp.x;
        self.y = sp.y;
        self.z = sp.z;
        self.yaw = sp.yaw;
        broadcast(room, {
          type: 'player:respawned',
          userId: self.userId,
          x: self.x,
          y: self.y,
          z: self.z,
          yaw: self.yaw,
          hp: self.hp,
        });
        return;
      }

      if (type === 'match:reportEnd' && room.hostUserId === session.userId && room.status === 'playing') {
        const winner: Team = msg.winnerTeam === 'bravo' ? 'bravo' : 'alpha';
        const reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 120) : 'Match complete.';
        room.alphaScore = Math.round(finiteClamp(msg.alphaScore, 0, 999, room.alphaScore));
        room.bravoScore = Math.round(finiteClamp(msg.bravoScore, 0, 999, room.bravoScore));
        void finishRoomMatch(room, winner, reason);
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      authedSockets.delete(ws);
      if (session) {
        removePlayerFromRoom(session.userId, activeRoomRef);
      }
    });
  });

  return wss;
}
