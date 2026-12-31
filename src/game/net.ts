import type { GameMode, MapId, Team, WeaponId } from './types';

export interface UserProfile {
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

export interface RecentMatchRecord {
  match_id: string;
  room_code: string;
  map_id: string;
  mode: string;
  winner_team: string;
  alpha_score: number;
  bravo_score: number;
  duration_seconds: number;
  created_at: number;
  team: string;
  kills: number;
  deaths: number;
  headshots: number;
  won: boolean;
}

export interface NetRoomPlayer {
  userId: string;
  username: string;
  team: Team;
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
  damageDealt?: number;
}

export interface NetRoomState {
  code: string;
  hostUserId: string;
  mapId: MapId;
  mode: GameMode;
  alphaName: string;
  bravoName: string;
  status: 'lobby' | 'playing' | 'ended';
  alphaScore: number;
  bravoScore: number;
  targetScore: number;
  teamSize?: number;
  isPrivate: boolean;
  players: NetRoomPlayer[];
}

export interface PublicRoomSummary {
  code: string;
  hostUserId?: string;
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

export type PeerLinkState = 'p2p' | 'connecting' | 'relay';

export type ServerEvent =
  | { type: 'auth:ok'; userId: string; username: string; rooms: PublicRoomSummary[] }
  | { type: 'auth:error'; message: string }
  | { type: 'auth:expired' }
  | { type: 'error'; message: string }
  | { type: 'room:list'; rooms: PublicRoomSummary[] }
  | { type: 'rooms:updated'; rooms: PublicRoomSummary[] }
  | { type: 'room:joined'; selfUserId: string; room: NetRoomState }
  | { type: 'room:state'; room: NetRoomState }
  | { type: 'room:left' }
  | { type: 'player:joined'; player: NetRoomPlayer; room: NetRoomState }
  | { type: 'player:left'; userId: string; room: NetRoomState }
  | { type: 'match:started'; room: NetRoomState }
  | { type: 'rtc:peers'; peerStates: Record<string, PeerLinkState> }
  | {
      type: 'match:ended';
      winnerTeam: Team;
      reason: string;
      alphaScore: number;
      bravoScore: number;
      room: NetRoomState;
    }
  | {
      type: 'player:moved';
      userId: string;
      x: number;
      y: number;
      z: number;
      yaw: number;
      pitch: number;
      crouching: boolean;
      sprinting: boolean;
      weaponId: WeaponId;
    }
  | {
      type: 'player:fired';
      userId: string;
      weaponId: WeaponId;
      ox: number;
      oy: number;
      oz: number;
      tx: number;
      ty: number;
      tz: number;
    }
  | {
      type: 'player:damaged';
      attackerUserId: string;
      attackerName: string;
      attackerTeam: Team;
      targetUserId: string;
      targetName: string;
      targetTeam: Team;
      weaponId: WeaponId;
      damage: number;
      headshot: boolean;
      targetHp: number;
      killed: boolean;
      alphaScore: number;
      bravoScore: number;
    }
  | { type: 'player:respawned'; userId: string; x: number; y: number; z: number; yaw: number; hp: number };

interface RtcSignalRecord {
  id: number;
  roomCode: string;
  fromUserId: string;
  toUserId: string;
  kind: 'offer' | 'answer' | 'ice' | 'relay';
  payload: Record<string, unknown>;
  createdAt: number;
}

interface PeerLink {
  peerId: string;
  pc: RTCPeerConnection;
  reliable: RTCDataChannel | null;
  fast: RTCDataChannel | null;
  state: PeerLinkState;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  queuedIce: RTCIceCandidateInit[];
  pendingLocalIce: RTCIceCandidateInit[];
  iceFlushTimer: number | null;
  iceRestarts: number;
  fallbackTimer: number | null;
}

const RTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const WEAPON_DAMAGE_CAPS: Record<WeaponId, number> = {
  carbine: 75,
  shotgun: 220,
  marksman: 200,
};

const VALID_WEAPONS = new Set<WeaponId>(['carbine', 'shotgun', 'marksman']);

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

async function safeParseJson<T>(res: Response): Promise<T | null> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    return null;
  }
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

// API helpers (Bearer token kept strictly in JS memory, never localStorage)
export async function apiHealth(): Promise<{ ok: boolean; tursoConfigured: boolean; onlineRooms: number }> {
  const res = await fetch('/api/health', { cache: 'no-store' });
  const data = await safeParseJson<{ ok?: boolean; tursoConfigured?: boolean; onlineRooms?: number }>(res);
  if (!res.ok || !data) throw new Error('API endpoint unavailable.');
  return {
    ok: Boolean(data.ok),
    tursoConfigured: Boolean(data.tursoConfigured),
    onlineRooms: Number(data.onlineRooms ?? 0),
  };
}

export async function apiRegister(params: {
  username: string;
  email?: string;
  password: string;
}): Promise<{ token: string; user: UserProfile }> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'strike6' },
    body: JSON.stringify(params),
    cache: 'no-store',
  });
  const data = await safeParseJson<{ token?: string; user?: UserProfile; error?: string }>(res);
  if (!data) {
    throw new Error('Registration API returned an invalid response. Check Vercel serverless /api deployment.');
  }
  if (!res.ok || !data.token || !data.user) {
    throw new Error(data.error || 'Registration failed.');
  }
  return { token: data.token, user: data.user };
}

export async function apiLogin(params: {
  username: string;
  password: string;
}): Promise<{ token: string; user: UserProfile }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'strike6' },
    body: JSON.stringify(params),
    cache: 'no-store',
  });
  const data = await safeParseJson<{ token?: string; user?: UserProfile; error?: string }>(res);
  if (!data) {
    throw new Error('Sign-in API returned an invalid response. Check Vercel serverless /api deployment.');
  }
  if (!res.ok || !data.token || !data.user) {
    throw new Error(data.error || 'Sign in failed.');
  }
  return { token: data.token, user: data.user };
}

export async function apiLogout(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'strike6' },
    cache: 'no-store',
  }).catch(() => {});
}

export async function apiGetMe(
  token?: string | null,
): Promise<{ token: string | null; user: UserProfile; recentMatches: RecentMatchRecord[] }> {
  const headers: Record<string, string> = { 'X-Requested-With': 'strike6' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch('/api/auth/me', {
    credentials: 'include',
    headers,
    cache: 'no-store',
  });
  const data = await safeParseJson<{
    token?: string;
    user?: UserProfile;
    recentMatches?: RecentMatchRecord[];
    error?: string;
  }>(res);
  if (!data || !res.ok || !data.user) {
    throw new Error(data?.error || 'Session expired.');
  }
  return {
    token: data.token ?? token ?? null,
    user: data.user,
    recentMatches: data.recentMatches ?? [],
  };
}

export async function apiFetchRooms(): Promise<PublicRoomSummary[]> {
  const res = await fetch('/api/rooms', { cache: 'no-store' });
  const data = await safeParseJson<{ rooms?: PublicRoomSummary[] }>(res);
  return data?.rooms ?? [];
}

export async function apiGetLeaderboard(): Promise<{
  tursoConfigured: boolean;
  players: UserProfile[];
}> {
  const res = await fetch('/api/leaderboard', { cache: 'no-store' });
  const data = await safeParseJson<{ tursoConfigured?: boolean; players?: UserProfile[]; error?: string }>(res);
  if (!data || !res.ok) throw new Error(data?.error || 'Failed to load leaderboard.');
  return { tursoConfigured: Boolean(data.tursoConfigured), players: data.players ?? [] };
}

export class StrikeSixNetClient {
  private listeners = new Set<(ev: ServerEvent) => void>();
  private token: string | null = null;
  private selfUserId: string | null = null;
  private currentRoom: NetRoomState | null = null;
  private peers = new Map<string, PeerLink>();
  private lastSignalId = 0;
  private pollTimer: number | null = null;
  private pollInFlight = false;
  private selfStateDirty = false;
  private latestSelfState: Record<string, unknown> | null = null;
  private hostScoresDirty = false;
  private matchEndEmitted = false;
  private lastMoveSendMs = 0;

  public onEvent(fn: (ev: ServerEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(ev: ServerEvent): void {
    for (const fn of this.listeners) {
      fn(ev);
    }
  }

  public isConnected(): boolean {
    return Boolean(this.token || this.selfUserId);
  }

  public getPeerStates(): Record<string, PeerLinkState> {
    const out: Record<string, PeerLinkState> = {};
    for (const [id, link] of this.peers) {
      out[id] = link.state;
    }
    return out;
  }

  public connect(token: string | null, selfUserId?: string): void {
    this.token = token;
    if (selfUserId) this.selfUserId = selfUserId;
  }

  public disconnect(): void {
    if (this.currentRoom && this.isConnected()) {
      const code = this.currentRoom.code;
      void this.postRtc({ op: 'room:leave', code }).catch(() => {});
    }
    this.token = null;
    this.selfUserId = null;
    this.resetRoomSession(false);
  }

  private resetRoomSession(emitLeft: boolean): void {
    if (this.pollTimer !== null) {
      window.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
    this.currentRoom = null;
    this.lastSignalId = 0;
    this.latestSelfState = null;
    this.selfStateDirty = false;
    this.hostScoresDirty = false;
    this.matchEndEmitted = false;
    if (emitLeft) {
      this.emit({ type: 'room:left' });
    }
  }

  private async postRtc<T extends Record<string, unknown>>(
    payload: Record<string, unknown>,
    retried = false,
  ): Promise<T> {
    if (!this.token && !this.selfUserId) {
      throw new Error('Sign in before playing online.');
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'strike6',
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    const res = await fetch('/api/rtc', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(payload),
      cache: 'no-store',
    });
    if (res.status === 401 && !retried) {
      try {
        const me = await apiGetMe(this.token);
        if (me.token) {
          this.token = me.token;
          this.selfUserId = me.user.user_id;
          return this.postRtc<T>(payload, true);
        }
      } catch {
        this.token = null;
        this.selfUserId = null;
        this.emit({ type: 'auth:expired' });
      }
    }
    const data = await safeParseJson<T & { error?: string }>(res);
    if (!data) {
      throw new Error('Online server returned an invalid response.');
    }
    if (!res.ok) {
      throw new Error(data.error || 'Online request failed.');
    }
    return data;
  }

  public send(payload: Record<string, unknown>): void {
    const type = typeof payload.type === 'string' ? payload.type : '';
    if (!type) return;

    if (type === 'room:list') {
      void apiFetchRooms()
        .then((rooms) => this.emit({ type: 'room:list', rooms }))
        .catch(() => {});
      return;
    }

    if (type === 'room:create') {
      void this.handleRoomJoinAction('room:create', payload);
      return;
    }

    if (type === 'room:join') {
      void this.handleRoomJoinAction('room:join', payload);
      return;
    }

    if (type === 'room:quick') {
      void this.handleRoomJoinAction('room:quick', payload);
      return;
    }

    if (type === 'room:leave') {
      const code = this.currentRoom?.code;
      this.resetRoomSession(true);
      if (code && this.isConnected()) {
        void this.postRtc({ op: 'room:leave', code }).catch(() => {});
      }
      return;
    }

    const room = this.currentRoom;
    if (!room) {
      if (!this.isConnected()) {
        this.emit({ type: 'error', message: 'Please sign in first.' });
      }
      return;
    }

    if (type === 'room:switchTeam') {
      void this.postRtc<{ room: NetRoomState }>({
        op: 'room:switchTeam',
        code: room.code,
        team: payload.team,
      })
        .then((res) => this.applyRoomSnapshot(res.room))
        .catch((err) => this.emit({ type: 'error', message: err instanceof Error ? err.message : 'Switch failed.' }));
      return;
    }

    if (type === 'room:config') {
      void this.postRtc<{ room: NetRoomState }>({
        op: 'room:config',
        code: room.code,
        mapId: payload.mapId,
        mode: payload.mode,
        alphaName: payload.alphaName,
        bravoName: payload.bravoName,
        teamSize: payload.teamSize,
      })
        .then((res) => {
          this.applyRoomSnapshot(res.room);
          this.broadcastRoomMessage({ rtcMsg: 'room_sync', room: res.room }, true);
        })
        .catch((err) => this.emit({ type: 'error', message: err instanceof Error ? err.message : 'Config update failed.' }));
      return;
    }

    if (type === 'match:start') {
      void this.postRtc<{ room: NetRoomState }>({
        op: 'match:start',
        code: room.code,
      })
        .then((res) => {
          this.matchEndEmitted = false;
          this.currentRoom = res.room;
          this.syncPeersForRoom(res.room);
          this.broadcastRoomMessage({ rtcMsg: 'match_started', room: res.room }, true);
          this.emit({ type: 'match:started', room: res.room });
        })
        .catch((err) => this.emit({ type: 'error', message: err instanceof Error ? err.message : 'Could not start match.' }));
      return;
    }

    if (type === 'player:move') {
      const now = performance.now();
      if (now - this.lastMoveSendMs < 35) return;
      this.lastMoveSendMs = now;

      const x = clampNum(payload.x, -900, 900, 0);
      const y = clampNum(payload.y, -2, 16, 0);
      const z = clampNum(payload.z, -900, 900, 0);
      const yaw = clampNum(payload.yaw, -Math.PI * 4, Math.PI * 4, 0);
      const pitch = clampNum(payload.pitch, -1.5, 1.5, 0);
      const crouching = Boolean(payload.crouching);
      const sprinting = Boolean(payload.sprinting);
      const weaponId: WeaponId = VALID_WEAPONS.has(payload.weaponId as WeaponId)
        ? (payload.weaponId as WeaponId)
        : 'carbine';

      this.latestSelfState = {
        ...this.latestSelfState,
        x,
        y,
        z,
        yaw,
        pitch,
        crouching,
        sprinting,
        weaponId,
        alive: true,
      };
      this.selfStateDirty = true;

      this.broadcastFastP2P({
        rtcMsg: 'move',
        x,
        y,
        z,
        yaw,
        pitch,
        crouching,
        sprinting,
        weaponId,
      });
      return;
    }

    if (type === 'player:fire') {
      const weaponId: WeaponId = VALID_WEAPONS.has(payload.weaponId as WeaponId)
        ? (payload.weaponId as WeaponId)
        : 'carbine';
      this.broadcastRoomMessage(
        {
          rtcMsg: 'fire',
          weaponId,
          ox: clampNum(payload.ox, -900, 900, 0),
          oy: clampNum(payload.oy, 0, 16, 1.5),
          oz: clampNum(payload.oz, -900, 900, 0),
          tx: clampNum(payload.tx, -1100, 1100, 0),
          ty: clampNum(payload.ty, -10, 80, 1.5),
          tz: clampNum(payload.tz, -1100, 1100, 0),
        },
        false,
      );
      return;
    }

    if (type === 'player:hit') {
      if (!this.selfUserId) return;
      const targetUserId = typeof payload.targetUserId === 'string' ? payload.targetUserId : '';
      const weaponId: WeaponId = VALID_WEAPONS.has(payload.weaponId as WeaponId)
        ? (payload.weaponId as WeaponId)
        : 'carbine';
      const maxCap = WEAPON_DAMAGE_CAPS[weaponId];
      const damage = Math.round(clampNum(payload.damage, 1, maxCap, 20));
      const headshot = Boolean(payload.headshot);

      if (room.hostUserId === this.selfUserId) {
        this.resolveAuthoritativeHit(this.selfUserId, targetUserId, weaponId, damage, headshot);
      } else {
        this.sendToPeerOrRelay(room.hostUserId, {
          rtcMsg: 'hit_req',
          targetUserId,
          weaponId,
          damage,
          headshot,
        });
      }
      return;
    }

    if (type === 'player:respawn') {
      if (!this.selfUserId) return;
      const selfPlayer = room.players.find((p) => p.userId === this.selfUserId);
      if (!selfPlayer) return;
      const team = selfPlayer.team;
      const x = ((Math.floor(Math.random() * 6) % 6) - 2.5) * 4.0;
      const z = team === 'alpha' ? 34 : -34;
      const yaw = team === 'alpha' ? 0 : Math.PI;

      selfPlayer.alive = true;
      selfPlayer.hp = 100;
      selfPlayer.x = x;
      selfPlayer.y = 0;
      selfPlayer.z = z;
      selfPlayer.yaw = yaw;
      this.latestSelfState = {
        ...this.latestSelfState,
        x,
        y: 0,
        z,
        yaw,
        hp: 100,
        alive: true,
      };
      this.selfStateDirty = true;

      const msg = {
        rtcMsg: 'respawn',
        userId: this.selfUserId,
        x,
        y: 0,
        z,
        yaw,
        hp: 100,
      };
      this.broadcastRoomMessage(msg, true);
      this.emit({ type: 'player:respawned', userId: this.selfUserId, x, y: 0, z, yaw, hp: 100 });
      return;
    }

    if (type === 'match:reportEnd') {
      if (!this.selfUserId || room.hostUserId !== this.selfUserId || this.matchEndEmitted) return;
      this.matchEndEmitted = true;
      const winnerTeam: Team = payload.winnerTeam === 'bravo' ? 'bravo' : 'alpha';
      const reason = typeof payload.reason === 'string' ? payload.reason.slice(0, 120) : 'Match complete.';
      const alphaScore = Math.round(clampNum(payload.alphaScore, 0, 999, room.alphaScore));
      const bravoScore = Math.round(clampNum(payload.bravoScore, 0, 999, room.bravoScore));

      room.status = 'ended';
      room.alphaScore = alphaScore;
      room.bravoScore = bravoScore;

      this.broadcastRoomMessage(
        {
          rtcMsg: 'match_ended',
          winnerTeam,
          reason,
          alphaScore,
          bravoScore,
          room,
        },
        true,
      );

      void this.postRtc({
        op: 'match:record',
        code: room.code,
        winnerTeam,
        alphaScore,
        bravoScore,
        participants: room.players.map((p) => ({
          userId: p.userId,
          kills: p.kills,
          deaths: p.deaths,
          headshots: p.headshots,
          damageDealt: p.damageDealt ?? 0,
        })),
      }).catch(() => {});
    }
  }

  private async handleRoomJoinAction(
    op: 'room:create' | 'room:join' | 'room:quick',
    payload: Record<string, unknown>,
  ): Promise<void> {
    try {
      this.resetRoomSession(false);
      const res = await this.postRtc<{ selfUserId: string; room: NetRoomState }>({
        op,
        code: payload.code,
        mapId: payload.mapId,
        mode: payload.mode,
        alphaName: payload.alphaName,
        bravoName: payload.bravoName,
        teamSize: payload.teamSize,
      });
      this.selfUserId = res.selfUserId;
      this.currentRoom = res.room;
      this.matchEndEmitted = false;
      this.syncPeersForRoom(res.room);
      this.emit({ type: 'room:joined', selfUserId: res.selfUserId, room: res.room });
      this.schedulePoll(350);
    } catch (err) {
      this.emit({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to join online room.',
      });
    }
  }

  private resolveAuthoritativeHit(
    attackerUserId: string,
    targetUserId: string,
    weaponId: WeaponId,
    damage: number,
    headshot: boolean,
  ): void {
    const room = this.currentRoom;
    if (!room || room.status !== 'playing') return;
    const attacker = room.players.find((p) => p.userId === attackerUserId);
    const target = room.players.find((p) => p.userId === targetUserId);
    if (!attacker || !target || !attacker.alive || !target.alive || attacker.team === target.team) return;

    const clampedDmg = Math.round(clampNum(damage, 1, WEAPON_DAMAGE_CAPS[weaponId], 20));
    attacker.damageDealt = (attacker.damageDealt ?? 0) + clampedDmg;
    target.hp = Math.max(0, target.hp - clampedDmg);

    let killed = false;
    if (target.hp <= 0) {
      target.alive = false;
      target.deaths += 1;
      attacker.kills += 1;
      if (headshot) attacker.headshots += 1;
      killed = true;
      if (room.mode === 'tdm') {
        if (attacker.team === 'alpha') room.alphaScore += 1;
        else room.bravoScore += 1;
        this.hostScoresDirty = true;
      }
    }

    const evt: Extract<ServerEvent, { type: 'player:damaged' }> = {
      type: 'player:damaged',
      attackerUserId: attacker.userId,
      attackerName: attacker.username,
      attackerTeam: attacker.team,
      targetUserId: target.userId,
      targetName: target.username,
      targetTeam: target.team,
      weaponId,
      damage: clampedDmg,
      headshot,
      targetHp: target.hp,
      killed,
      alphaScore: room.alphaScore,
      bravoScore: room.bravoScore,
    };

    this.broadcastRoomMessage({ rtcMsg: 'damaged', ...evt }, true);
    this.emit(evt);

    if (
      killed &&
      room.mode === 'tdm' &&
      !this.matchEndEmitted &&
      (room.alphaScore >= room.targetScore || room.bravoScore >= room.targetScore)
    ) {
      const winnerTeam: Team = room.alphaScore >= room.targetScore ? 'alpha' : 'bravo';
      const reason = `${winnerTeam === 'alpha' ? room.alphaName : room.bravoName} reached ${room.targetScore} eliminations.`;
      this.matchEndEmitted = true;
      room.status = 'ended';
      this.broadcastRoomMessage(
        {
          rtcMsg: 'match_ended',
          winnerTeam,
          reason,
          alphaScore: room.alphaScore,
          bravoScore: room.bravoScore,
          room,
        },
        true,
      );
      this.emit({
        type: 'match:ended',
        winnerTeam,
        reason,
        alphaScore: room.alphaScore,
        bravoScore: room.bravoScore,
        room,
      });
      void this.postRtc({
        op: 'match:record',
        code: room.code,
        winnerTeam,
        alphaScore: room.alphaScore,
        bravoScore: room.bravoScore,
        participants: room.players.map((p) => ({
          userId: p.userId,
          kills: p.kills,
          deaths: p.deaths,
          headshots: p.headshots,
          damageDealt: p.damageDealt ?? 0,
        })),
      }).catch(() => {});
    }
  }

  private schedulePoll(delayMs: number): void {
    if (this.pollTimer !== null) window.clearTimeout(this.pollTimer);
    if (!this.isConnected() || !this.currentRoom) return;
    this.pollTimer = window.setTimeout(() => void this.runPollCycle(), delayMs);
  }

  private computeNextPollDelay(): number {
    const room = this.currentRoom;
    if (!room) return 2500;
    const links = Array.from(this.peers.values());
    const hasRelayFallback = links.some((l) => l.state === 'relay');
    const hasConnecting = links.some((l) => l.state === 'connecting');
    if (room.status === 'playing') {
      if (hasRelayFallback) return 320;
      if (hasConnecting) return 600;
      return 2400;
    }
    return hasConnecting || room.players.length > 1 ? 650 : 1200;
  }

  private async runPollCycle(): Promise<void> {
    if (!this.isConnected() || !this.currentRoom) return;
    if (this.pollInFlight) {
      this.schedulePoll(this.computeNextPollDelay());
      return;
    }
    this.pollInFlight = true;
    const room = this.currentRoom;

    try {
      const hasRelayFallback = Array.from(this.peers.values()).some((l) => l.state !== 'p2p');
      const sendSelf =
        (room.status === 'playing' && (this.selfStateDirty || hasRelayFallback) && this.latestSelfState) || null;
      if (sendSelf) this.selfStateDirty = false;

      const sendScores =
        room.hostUserId === this.selfUserId && room.status === 'playing' && this.hostScoresDirty
          ? { alphaScore: room.alphaScore, bravoScore: room.bravoScore }
          : null;
      if (sendScores) this.hostScoresDirty = false;

      const res = await this.postRtc<{ room: NetRoomState | null; signals: RtcSignalRecord[] }>({
        op: 'player:sync',
        code: room.code,
        afterSignalId: this.lastSignalId,
        selfState: sendSelf,
        hostScores: sendScores,
      });

      if (!this.currentRoom || this.currentRoom.code !== room.code) return;

      if (!res.room) {
        this.resetRoomSession(true);
        return;
      }

      this.applyRoomSnapshot(res.room);

      for (const sig of res.signals) {
        if (sig.id > this.lastSignalId) this.lastSignalId = sig.id;
        await this.handleIncomingSignal(sig);
      }
    } catch {
      // transient network hiccup; retry on next poll
    } finally {
      this.pollInFlight = false;
      if (this.currentRoom && this.isConnected()) {
        this.schedulePoll(this.computeNextPollDelay());
      }
    }
  }

  private applyRoomSnapshot(next: NetRoomState): void {
    const prev = this.currentRoom;
    const prevPlayers = new Map((prev?.players ?? []).map((p) => [p.userId, p]));
    const nextPlayers = new Map(next.players.map((p) => [p.userId, p]));

    // Preserve local authoritative HP/kills during active play if host
    if (prev && prev.status === 'playing' && next.status === 'playing') {
      next.alphaScore = Math.max(next.alphaScore, prev.alphaScore);
      next.bravoScore = Math.max(next.bravoScore, prev.bravoScore);
    }

    this.currentRoom = next;
    this.syncPeersForRoom(next);

    // Emit player:joined / player:left diffs
    for (const p of next.players) {
      if (!prevPlayers.has(p.userId)) {
        this.emit({ type: 'player:joined', player: p, room: next });
      } else if (next.status === 'playing' && p.userId !== this.selfUserId) {
        // Fallback movement sync for peers not yet on direct P2P DataChannel
        const link = this.peers.get(p.userId);
        if (!link || link.state !== 'p2p') {
          this.emit({
            type: 'player:moved',
            userId: p.userId,
            x: p.x,
            y: p.y,
            z: p.z,
            yaw: p.yaw,
            pitch: p.pitch,
            crouching: p.crouching,
            sprinting: p.sprinting,
            weaponId: p.weaponId,
          });
        }
      }
    }

    for (const oldPlayer of prevPlayers.values()) {
      if (!nextPlayers.has(oldPlayer.userId)) {
        this.emit({ type: 'player:left', userId: oldPlayer.userId, room: next });
      }
    }

    if (prev && prev.status !== 'playing' && next.status === 'playing') {
      this.matchEndEmitted = false;
      this.emit({ type: 'match:started', room: next });
    } else if (prev && prev.status === 'playing' && next.status === 'ended' && !this.matchEndEmitted) {
      this.matchEndEmitted = true;
      const winnerTeam: Team = next.alphaScore >= next.bravoScore ? 'alpha' : 'bravo';
      this.emit({
        type: 'match:ended',
        winnerTeam,
        reason: 'Match finished.',
        alphaScore: next.alphaScore,
        bravoScore: next.bravoScore,
        room: next,
      });
    } else {
      this.emit({ type: 'room:state', room: next });
    }
  }

  private syncPeersForRoom(room: NetRoomState): void {
    if (!this.selfUserId) return;
    const activeIds = new Set(room.players.map((p) => p.userId).filter((id) => id !== this.selfUserId));

    // Close peers that left
    let changed = false;
    for (const peerId of Array.from(this.peers.keys())) {
      if (!activeIds.has(peerId)) {
        this.closePeer(peerId);
        changed = true;
      }
    }

    // Create connections for new peers
    for (const peerId of activeIds) {
      if (!this.peers.has(peerId)) {
        this.createPeerLink(peerId);
        changed = true;
      }
    }

    if (changed) {
      this.emit({ type: 'rtc:peers', peerStates: this.getPeerStates() });
    }
  }

  private createPeerLink(peerId: string): PeerLink {
    const selfId = this.selfUserId!;
    const polite = selfId > peerId; // deterministic lexicographical glare avoidance
    const pc = new RTCPeerConnection({ iceServers: RTC_ICE_SERVERS });

    const link: PeerLink = {
      peerId,
      pc,
      reliable: null,
      fast: null,
      state: 'connecting',
      polite,
      makingOffer: false,
      ignoreOffer: false,
      queuedIce: [],
      pendingLocalIce: [],
      iceFlushTimer: null,
      iceRestarts: 0,
      fallbackTimer: window.setTimeout(() => {
        if (link.state === 'connecting') {
          link.state = 'relay';
          this.emit({ type: 'rtc:peers', peerStates: this.getPeerStates() });
        }
      }, 6500),
    };

    const bindChannel = (ch: RTCDataChannel, isFast: boolean) => {
      if (isFast) link.fast = ch;
      else link.reliable = ch;

      ch.onopen = () => {
        if (link.fallbackTimer !== null) {
          window.clearTimeout(link.fallbackTimer);
          link.fallbackTimer = null;
        }
        if (link.state !== 'p2p') {
          link.state = 'p2p';
          this.emit({ type: 'rtc:peers', peerStates: this.getPeerStates() });
        }
      };

      ch.onclose = () => {
        const otherOpen =
          (link.reliable && link.reliable.readyState === 'open') ||
          (link.fast && link.fast.readyState === 'open');
        if (!otherOpen && link.state === 'p2p') {
          link.state = 'relay';
          this.emit({ type: 'rtc:peers', peerStates: this.getPeerStates() });
        }
      };

      ch.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as Record<string, unknown>;
          if (data && typeof data === 'object') {
            this.handlePeerPacket(peerId, data);
          }
        } catch {
          // ignore malformed packet
        }
      };
    };

    if (!polite) {
      // Initiator creates both channels
      const reliable = pc.createDataChannel('reliable', { ordered: true });
      const fast = pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 });
      bindChannel(reliable, false);
      bindChannel(fast, true);
    } else {
      pc.ondatachannel = (ev) => {
        const isFast = ev.channel.label === 'fast';
        bindChannel(ev.channel, isFast);
      };
    }

    pc.onnegotiationneeded = async () => {
      if (link.polite) return;
      try {
        link.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) {
          await this.sendSignal(peerId, 'offer', { sdp: pc.localDescription.toJSON() });
        }
      } catch {
        // ignore aborted negotiation
      } finally {
        link.makingOffer = false;
      }
    };

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      link.pendingLocalIce.push(ev.candidate.toJSON());
      if (link.iceFlushTimer === null) {
        link.iceFlushTimer = window.setTimeout(() => {
          link.iceFlushTimer = null;
          const batch = link.pendingLocalIce.splice(0, 20);
          if (batch.length > 0) {
            void this.sendSignal(peerId, 'ice', { candidates: batch });
          }
        }, 90);
      }
    };

    pc.oniceconnectionstatechange = () => {
      const s = pc.iceConnectionState;
      if (s === 'connected' || s === 'completed') {
        link.iceRestarts = 0;
        if (link.reliable?.readyState === 'open' || link.fast?.readyState === 'open') {
          link.state = 'p2p';
          this.emit({ type: 'rtc:peers', peerStates: this.getPeerStates() });
        }
      } else if (s === 'failed' || s === 'disconnected') {
        if (!link.polite && link.iceRestarts < 3 && this.currentRoom) {
          link.iceRestarts += 1;
          link.state = 'relay';
          this.emit({ type: 'rtc:peers', peerStates: this.getPeerStates() });
          try {
            pc.restartIce();
          } catch {
            // rely on HTTP relay fallback
          }
        } else if (link.state !== 'relay') {
          link.state = 'relay';
          this.emit({ type: 'rtc:peers', peerStates: this.getPeerStates() });
        }
      }
    };

    this.peers.set(peerId, link);
    return link;
  }

  private closePeer(peerId: string): void {
    const link = this.peers.get(peerId);
    if (!link) return;
    if (link.fallbackTimer !== null) window.clearTimeout(link.fallbackTimer);
    if (link.iceFlushTimer !== null) window.clearTimeout(link.iceFlushTimer);
    try {
      link.fast?.close();
    } catch {}
    try {
      link.reliable?.close();
    } catch {}
    try {
      link.pc.close();
    } catch {}
    this.peers.delete(peerId);
  }

  private async sendSignal(
    toUserId: string,
    kind: 'offer' | 'answer' | 'ice' | 'relay',
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (!this.currentRoom || !this.isConnected()) return;
    try {
      await this.postRtc({
        op: 'rtc:signal',
        code: this.currentRoom.code,
        toUserId,
        kind,
        payload,
      });
    } catch {
      // ignore signal failure if peer left
    }
  }

  private async handleIncomingSignal(sig: RtcSignalRecord): Promise<void> {
    if (sig.kind === 'relay') {
      this.handlePeerPacket(sig.fromUserId, sig.payload);
      return;
    }

    let link = this.peers.get(sig.fromUserId);
    if (!link) {
      if (!this.currentRoom?.players.some((p) => p.userId === sig.fromUserId)) return;
      link = this.createPeerLink(sig.fromUserId);
    }

    const pc = link.pc;

    if (sig.kind === 'offer' || sig.kind === 'answer') {
      const sdp = sig.payload.sdp as RTCSessionDescriptionInit | undefined;
      if (!sdp || typeof sdp.type !== 'string') return;
      try {
        const offerCollision =
          sdp.type === 'offer' && (link.makingOffer || pc.signalingState !== 'stable');
        link.ignoreOffer = !link.polite && offerCollision;
        if (link.ignoreOffer) return;

        await pc.setRemoteDescription(sdp);
        while (link.queuedIce.length > 0) {
          const cand = link.queuedIce.shift()!;
          await pc.addIceCandidate(cand).catch(() => {});
        }
        if (sdp.type === 'offer') {
          await pc.setLocalDescription();
          if (pc.localDescription) {
            await this.sendSignal(sig.fromUserId, 'answer', { sdp: pc.localDescription.toJSON() });
          }
        }
      } catch {
        // ignore transient signaling race; fallback poll / ICE restart recovers
      }
      return;
    }

    if (sig.kind === 'ice') {
      const list = Array.isArray(sig.payload.candidates)
        ? (sig.payload.candidates as RTCIceCandidateInit[])
        : [];
      for (const cand of list) {
        if (!cand || typeof cand !== 'object') continue;
        if (link.ignoreOffer) continue;
        if (pc.remoteDescription) {
          await pc.addIceCandidate(cand).catch(() => {});
        } else {
          link.queuedIce.push(cand);
        }
      }
    }
  }

  private broadcastFastP2P(msg: Record<string, unknown>): void {
    const raw = JSON.stringify(msg);
    for (const link of this.peers.values()) {
      const ch = link.fast?.readyState === 'open' ? link.fast : link.reliable?.readyState === 'open' ? link.reliable : null;
      if (ch) {
        try {
          ch.send(raw);
        } catch {
          // ignore buffer overflow
        }
      }
    }
  }

  private broadcastRoomMessage(msg: Record<string, unknown>, importantRelay: boolean): void {
    const raw = JSON.stringify(msg);
    let anyNeedsRelay = false;
    for (const link of this.peers.values()) {
      if (link.reliable?.readyState === 'open') {
        try {
          link.reliable.send(raw);
          continue;
        } catch {
          anyNeedsRelay = true;
        }
      } else {
        anyNeedsRelay = true;
      }
    }
    if (importantRelay && anyNeedsRelay && this.peers.size > 0) {
      void this.sendSignal('*', 'relay', msg);
    }
  }

  private sendToPeerOrRelay(peerId: string, msg: Record<string, unknown>): void {
    const link = this.peers.get(peerId);
    if (link?.reliable?.readyState === 'open') {
      try {
        link.reliable.send(JSON.stringify(msg));
        return;
      } catch {
        // fall through to HTTP relay
      }
    }
    void this.sendSignal(peerId, 'relay', msg);
  }

  private handlePeerPacket(senderUserId: string, data: Record<string, unknown>): void {
    const kind = data.rtcMsg;
    if (typeof kind !== 'string') return;
    const room = this.currentRoom;
    if (!room) return;

    if (kind === 'move') {
      if (senderUserId === this.selfUserId) return;
      const weaponId: WeaponId = VALID_WEAPONS.has(data.weaponId as WeaponId)
        ? (data.weaponId as WeaponId)
        : 'carbine';
      this.emit({
        type: 'player:moved',
        userId: senderUserId,
        x: clampNum(data.x, -900, 900, 0),
        y: clampNum(data.y, -2, 16, 0),
        z: clampNum(data.z, -900, 900, 0),
        yaw: clampNum(data.yaw, -Math.PI * 4, Math.PI * 4, 0),
        pitch: clampNum(data.pitch, -1.5, 1.5, 0),
        crouching: Boolean(data.crouching),
        sprinting: Boolean(data.sprinting),
        weaponId,
      });
      return;
    }

    if (kind === 'fire') {
      if (senderUserId === this.selfUserId) return;
      const weaponId: WeaponId = VALID_WEAPONS.has(data.weaponId as WeaponId)
        ? (data.weaponId as WeaponId)
        : 'carbine';
      this.emit({
        type: 'player:fired',
        userId: senderUserId,
        weaponId,
        ox: clampNum(data.ox, -900, 900, 0),
        oy: clampNum(data.oy, 0, 16, 1.5),
        oz: clampNum(data.oz, -900, 900, 0),
        tx: clampNum(data.tx, -1100, 1100, 0),
        ty: clampNum(data.ty, -10, 80, 1.5),
        tz: clampNum(data.tz, -1100, 1100, 0),
      });
      return;
    }

    if (kind === 'hit_req') {
      // Only current host resolves hit requests authoritatively
      if (room.hostUserId !== this.selfUserId) return;
      const targetUserId = typeof data.targetUserId === 'string' ? data.targetUserId : '';
      const weaponId: WeaponId = VALID_WEAPONS.has(data.weaponId as WeaponId)
        ? (data.weaponId as WeaponId)
        : 'carbine';
      const damage = clampNum(data.damage, 1, WEAPON_DAMAGE_CAPS[weaponId], 20);
      const headshot = Boolean(data.headshot);
      this.resolveAuthoritativeHit(senderUserId, targetUserId, weaponId, damage, headshot);
      return;
    }

    if (kind === 'damaged') {
      // Accept damage state from authoritative host (or when relay-forwarded)
      if (senderUserId !== room.hostUserId && senderUserId !== this.selfUserId) return;
      const targetUserId = typeof data.targetUserId === 'string' ? data.targetUserId : '';
      const attackerUserId = typeof data.attackerUserId === 'string' ? data.attackerUserId : '';
      const alphaScore = Math.round(clampNum(data.alphaScore, 0, 999, room.alphaScore));
      const bravoScore = Math.round(clampNum(data.bravoScore, 0, 999, room.bravoScore));
      const targetHp = Math.round(clampNum(data.targetHp, 0, 100, 100));
      const killed = Boolean(data.killed);

      room.alphaScore = alphaScore;
      room.bravoScore = bravoScore;
      const tgt = room.players.find((p) => p.userId === targetUserId);
      if (tgt) {
        tgt.hp = targetHp;
        tgt.alive = !killed;
      }

      this.emit({
        type: 'player:damaged',
        attackerUserId,
        attackerName: typeof data.attackerName === 'string' ? data.attackerName.slice(0, 24) : 'Player',
        attackerTeam: data.attackerTeam === 'bravo' ? 'bravo' : 'alpha',
        targetUserId,
        targetName: typeof data.targetName === 'string' ? data.targetName.slice(0, 24) : 'Player',
        targetTeam: data.targetTeam === 'bravo' ? 'bravo' : 'alpha',
        weaponId: VALID_WEAPONS.has(data.weaponId as WeaponId) ? (data.weaponId as WeaponId) : 'carbine',
        damage: Math.round(clampNum(data.damage, 1, 220, 20)),
        headshot: Boolean(data.headshot),
        targetHp,
        killed,
        alphaScore,
        bravoScore,
      });
      return;
    }

    if (kind === 'respawn') {
      if (senderUserId === this.selfUserId) return;
      const x = clampNum(data.x, -900, 900, 0);
      const y = clampNum(data.y, -2, 16, 0);
      const z = clampNum(data.z, -900, 900, 0);
      const yaw = clampNum(data.yaw, -Math.PI * 4, Math.PI * 4, 0);
      const hp = Math.round(clampNum(data.hp, 1, 100, 100));
      const p = room.players.find((pl) => pl.userId === senderUserId);
      if (p) {
        p.alive = true;
        p.hp = hp;
        p.x = x;
        p.y = y;
        p.z = z;
        p.yaw = yaw;
      }
      this.emit({ type: 'player:respawned', userId: senderUserId, x, y, z, yaw, hp });
      return;
    }

    if (kind === 'room_sync' && senderUserId === room.hostUserId && data.room && typeof data.room === 'object') {
      this.applyRoomSnapshot(data.room as NetRoomState);
      return;
    }

    if (kind === 'match_started' && senderUserId === room.hostUserId && data.room && typeof data.room === 'object') {
      this.matchEndEmitted = false;
      const nextRoom = data.room as NetRoomState;
      this.currentRoom = nextRoom;
      this.syncPeersForRoom(nextRoom);
      this.emit({ type: 'match:started', room: nextRoom });
      return;
    }

    if (kind === 'match_ended' && senderUserId === room.hostUserId && !this.matchEndEmitted) {
      this.matchEndEmitted = true;
      const winnerTeam: Team = data.winnerTeam === 'bravo' ? 'bravo' : 'alpha';
      const reason = typeof data.reason === 'string' ? data.reason.slice(0, 120) : 'Match complete.';
      const alphaScore = Math.round(clampNum(data.alphaScore, 0, 999, room.alphaScore));
      const bravoScore = Math.round(clampNum(data.bravoScore, 0, 999, room.bravoScore));
      room.status = 'ended';
      room.alphaScore = alphaScore;
      room.bravoScore = bravoScore;
      this.emit({
        type: 'match:ended',
        winnerTeam,
        reason,
        alphaScore,
        bravoScore,
        room,
      });
    }
  }
}
