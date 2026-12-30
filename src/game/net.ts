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
  maxPlayers: number;
  hostUsername: string;
}

export type ServerEvent =
  | { type: 'auth:ok'; userId: string; username: string; rooms: PublicRoomSummary[] }
  | { type: 'auth:error'; message: string }
  | { type: 'error'; message: string }
  | { type: 'room:list'; rooms: PublicRoomSummary[] }
  | { type: 'rooms:updated'; rooms: PublicRoomSummary[] }
  | { type: 'room:joined'; selfUserId: string; room: NetRoomState }
  | { type: 'room:state'; room: NetRoomState }
  | { type: 'room:left' }
  | { type: 'player:joined'; player: NetRoomPlayer; room: NetRoomState }
  | { type: 'player:left'; userId: string; room: NetRoomState }
  | { type: 'match:started'; room: NetRoomState }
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
  private ws: WebSocket | null = null;
  private listeners = new Set<(ev: ServerEvent) => void>();
  private token: string | null = null;
  private connected = false;
  private reconnectTimer: number | null = null;
  private manualClose = false;

  public onEvent(fn: (ev: ServerEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  public isConnected(): boolean {
    return this.connected && this.ws?.readyState === WebSocket.OPEN;
  }

  public connect(token: string): void {
    this.token = token;
    this.manualClose = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (!this.token) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.connected = true;
      if (this.token) {
        ws.send(JSON.stringify({ type: 'auth', token: this.token }));
      }
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(String(event.data)) as ServerEvent;
        for (const fn of this.listeners) fn(data);
      } catch {
        // ignore malformed packets
      }
    };

    ws.onclose = () => {
      this.connected = false;
      this.ws = null;
      if (!this.manualClose && this.token) {
        if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
        this.reconnectTimer = window.setTimeout(() => this.openSocket(), 2000);
      }
    };

    ws.onerror = () => {
      // handled in onclose
    };
  }

  public disconnect(): void {
    this.manualClose = true;
    this.token = null;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
  }

  public send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }
}
