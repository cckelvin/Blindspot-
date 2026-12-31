import { useEffect, useState } from 'react';
import { Copy, LogOut, RefreshCw, Trophy, User, Users, X } from 'lucide-react';
import {
  apiFetchRooms,
  apiGetLeaderboard,
  apiGetMe,
  apiHealth,
  apiLogin,
  apiRegister,
  type NetRoomState,
  type PeerLinkState,
  type PublicRoomSummary,
  type RecentMatchRecord,
  type StrikeSixNetClient,
  type UserProfile,
} from '../game/net';
import {
  DEFAULT_TEAM_SIZE,
  MAP_CONFIGS,
  MAP_ORDER,
  MAX_TEAM_SIZE,
  MIN_TEAM_SIZE,
  MODE_CONFIGS,
  MODE_ORDER,
  type GameMode,
  type MapId,
  type Team,
} from '../game/types';

const TEAM_SIZE_OPTIONS = [1, 2, 3, 4, 5, 6] as const;

type Tab = 'online' | 'account' | 'leaderboard';

interface OnlineModalProps {
  open: boolean;
  onClose: () => void;
  netClient: StrikeSixNetClient;
  user: UserProfile | null;
  token: string | null;
  room: NetRoomState | null;
  publicRooms: PublicRoomSummary[];
  defaultMapId: MapId;
  defaultMode: GameMode;
  defaultTeamSize?: number;
  onAuthenticated: (token: string, user: UserProfile) => void;
  onSignOut: () => void;
  onRoomChange: (room: NetRoomState | null) => void;
  onRoomsRefresh: (rooms: PublicRoomSummary[]) => void;
}

export function OnlineModal({
  open,
  onClose,
  netClient,
  user,
  token,
  room,
  publicRooms,
  defaultMapId,
  defaultMode,
  defaultTeamSize = DEFAULT_TEAM_SIZE,
  onAuthenticated,
  onSignOut,
  onRoomChange,
  onRoomsRefresh,
}: OnlineModalProps) {
  const [tab, setTab] = useState<Tab>(user ? 'online' : 'account');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [tursoReady, setTursoReady] = useState<boolean | null>(null);

  // Auth form fields
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Profile / Leaderboard
  const [recentMatches, setRecentMatches] = useState<RecentMatchRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<UserProfile[]>([]);
  const [lbBusy, setLbBusy] = useState(false);

  // Room controls
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [roomMap, setRoomMap] = useState<MapId>(defaultMapId);
  const [roomMode, setRoomMode] = useState<GameMode>(defaultMode);
  const [roomTeamSize, setRoomTeamSize] = useState<number>(() =>
    Math.max(MIN_TEAM_SIZE, Math.min(MAX_TEAM_SIZE, Math.round(defaultTeamSize || DEFAULT_TEAM_SIZE))),
  );
  const [alphaNameInput, setAlphaNameInput] = useState('Alpha');
  const [bravoNameInput, setBravoNameInput] = useState('Bravo');
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [roomBusy, setRoomBusy] = useState(false);
  const [peerStates, setPeerStates] = useState<Record<string, PeerLinkState>>({});
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRoomMap(defaultMapId);
    setRoomMode(defaultMode);
    setRoomTeamSize(
      Math.max(MIN_TEAM_SIZE, Math.min(MAX_TEAM_SIZE, Math.round(defaultTeamSize || DEFAULT_TEAM_SIZE))),
    );
    setPeerStates(netClient.getPeerStates());
    void apiHealth()
      .then((h) => setTursoReady(h.tursoConfigured))
      .catch(() => {});
  }, [open, defaultMapId, defaultMode, defaultTeamSize, netClient]);

  useEffect(() => {
    if (!open || !user || tab !== 'account') return;
    void apiGetMe(token)
      .then((res) => setRecentMatches(res.recentMatches))
      .catch(() => {
        // leave empty on transient error
      });
  }, [open, user, token, tab]);

  useEffect(() => {
    if (!open || tab !== 'leaderboard') return;
    setLbBusy(true);
    void apiGetLeaderboard()
      .then((res) => {
        setTursoReady(res.tursoConfigured);
        setLeaderboard(res.players);
      })
      .catch(() => {})
      .finally(() => setLbBusy(false));
  }, [open, tab]);

  useEffect(() => {
    if (!open || tab !== 'online' || room) return;
    const poll = () => {
      void apiFetchRooms().then((list) => onRoomsRefresh(list));
      if (netClient.isConnected()) {
        netClient.send({ type: 'room:list' });
      }
    };
    poll();
    const id = window.setInterval(poll, 5000);
    return () => window.clearInterval(id);
  }, [open, tab, room, netClient, onRoomsRefresh]);

  useEffect(() => {
    if (room) {
      setAlphaNameInput(room.alphaName || 'Alpha');
      setBravoNameInput(room.bravoName || 'Bravo');
    }
  }, [room?.code, room?.alphaName, room?.bravoName]);

  useEffect(() => {
    if (!open) return;
    return netClient.onEvent((ev) => {
      if (ev.type === 'error' || ev.type === 'auth:error') {
        setLobbyError(ev.message);
        setRoomBusy(false);
      } else if (ev.type === 'auth:expired') {
        setTab('account');
        setAuthError('Session expired. Sign in again to keep playing online.');
        setRoomBusy(false);
      } else if (ev.type === 'rtc:peers') {
        setPeerStates(ev.peerStates);
      } else if (
        ev.type === 'room:joined' ||
        ev.type === 'room:state' ||
        ev.type === 'player:joined' ||
        ev.type === 'player:left' ||
        ev.type === 'match:started' ||
        ev.type === 'room:left'
      ) {
        setLobbyError(null);
        setRoomBusy(false);
        setPeerStates(netClient.getPeerStates());
      }
    });
  }, [open, netClient]);

  if (!open) return null;

  const copyText = (value: string, label: string) => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(label);
      window.setTimeout(() => setCopied(null), 1500);
    });
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const result =
        authMode === 'register'
          ? await apiRegister({
              username: username.trim(),
              email: email.trim() || undefined,
              password,
            })
          : await apiLogin({
              username: username.trim(),
              password,
            });
      setPassword('');
      onAuthenticated(result.token, result.user);
      setTab('online');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const refreshRooms = async () => {
    setLobbyError(null);
    if (netClient.isConnected()) {
      netClient.send({ type: 'room:list' });
    }
    try {
      const list = await apiFetchRooms();
      onRoomsRefresh(list);
    } catch {
      // ignore
    }
  };

  const handleQuickMatch = () => {
    setLobbyError(null);
    setRoomBusy(true);
    netClient.send({ type: 'room:quick', mapId: roomMap, mode: roomMode, teamSize: roomTeamSize });
  };

  const handleCreateRoom = () => {
    setLobbyError(null);
    setRoomBusy(true);
    netClient.send({
      type: 'room:create',
      mapId: roomMap,
      mode: roomMode,
      alphaName: alphaNameInput.trim() || 'Alpha',
      bravoName: bravoNameInput.trim() || 'Bravo',
      teamSize: roomTeamSize,
      isPrivate: false,
    });
  };

  const handleJoinRoom = (code?: string) => {
    const target = (code ?? roomCodeInput).trim().toUpperCase();
    if (!target) {
      setLobbyError('Enter a room code first.');
      return;
    }
    setLobbyError(null);
    setRoomBusy(true);
    netClient.send({ type: 'room:join', code: target });
  };

  const handleLeaveRoom = () => {
    setRoomBusy(false);
    netClient.send({ type: 'room:leave' });
    onRoomChange(null);
  };

  const handleSwitchTeam = (team: Team) => {
    netClient.send({ type: 'room:switchTeam', team });
  };

  const handleHostConfig = (
    nextMap: MapId,
    nextMode: GameMode,
    nextAlphaName?: string,
    nextBravoName?: string,
    nextTeamSize?: number,
  ) => {
    const clampedSize = Math.max(
      MIN_TEAM_SIZE,
      Math.min(MAX_TEAM_SIZE, Math.round(nextTeamSize ?? room?.teamSize ?? roomTeamSize)),
    );
    setRoomMap(nextMap);
    setRoomMode(nextMode);
    setRoomTeamSize(clampedSize);
    netClient.send({
      type: 'room:config',
      mapId: nextMap,
      mode: nextMode,
      alphaName: nextAlphaName ?? alphaNameInput,
      bravoName: nextBravoName ?? bravoNameInput,
      teamSize: clampedSize,
    });
  };

  const handleStartMatch = () => {
    setRoomBusy(true);
    netClient.send({ type: 'match:start' });
  };

  const isHost = Boolean(room && user && room.hostUserId === user.user_id);
  const remotePeers = room?.players.filter((p) => !user || p.userId !== user.user_id) ?? [];
  const p2pConnectedCount = remotePeers.filter((p) => peerStates[p.userId] === 'p2p').length;
  const alphaPlayers = room?.players.filter((p) => p.team === 'alpha') ?? [];
  const bravoPlayers = room?.players.filter((p) => p.team === 'bravo') ?? [];
  const targetPerTeam = Math.max(
    MIN_TEAM_SIZE,
    Math.min(
      MAX_TEAM_SIZE,
      Math.max(room?.teamSize ?? DEFAULT_TEAM_SIZE, alphaPlayers.length, bravoPlayers.length),
    ),
  );
  const alphaNpcFill = Math.max(0, targetPerTeam - alphaPlayers.length);
  const bravoNpcFill = Math.max(0, targetPerTeam - bravoPlayers.length);

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#0e0d0b]/82">
      <div className="w-full max-w-[600px] max-h-[90vh] overflow-y-auto rounded-md bg-[#1a1814] border border-white/15 flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-white/12">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="font-display text-2xl sm:text-3xl font-bold leading-none text-[#f7f3ea]">
              Online &amp; Account
            </h2>
            {user && (
              <span className="hidden sm:inline-block px-2 py-0.5 rounded bg-[#38bdf8]/15 border border-[#38bdf8]/35 text-[11px] font-mono text-[#7dd3fc] truncate max-w-[140px]">
                {user.username}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded border border-white/15 text-[#d9d2c4] hover:bg-white/10 cursor-pointer shrink-0"
            aria-label="Close online menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-4 sm:px-5 pt-3 border-b border-white/10">
          {(
            [
              { id: 'online', label: 'Play Online', Icon: Users },
              { id: 'account', label: user ? 'Profile' : 'Sign In', Icon: User },
              { id: 'leaderboard', label: 'Leaderboard', Icon: Trophy },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-[#e5a93c] text-[#f7f3ea]'
                    : 'border-transparent text-[#a89f8d] hover:text-[#e6dfd1]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Database Setup Notice (only if Turso env vars are missing) */}
        {tursoReady === false && (
          <div className="mx-4 sm:mx-5 mt-3 px-3 py-2 rounded bg-[#e5a93c]/12 border border-[#e5a93c]/35 text-[11px] text-[#f0d8a8] leading-relaxed">
            Turso DB is waiting for credentials. Add <span className="font-mono">TURSO_DATABASE_URL</span> and{' '}
            <span className="font-mono">TURSO_AUTH_TOKEN</span> in Vercel Environment Variables (or Settings &rarr; Secrets) to enable accounts and online stats.
          </div>
        )}

        {/* Tab Body */}
        <div className="p-4 sm:p-5 flex flex-col gap-4">
          {/* === ACCOUNT TAB === */}
          {tab === 'account' && !user && (
            <form onSubmit={handleAuthSubmit} className="flex flex-col gap-3">
              <div className="inline-flex w-fit items-center gap-1 p-1 rounded bg-[#12110e] border border-white/12">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setAuthError(null);
                  }}
                  className={`px-3 py-1 text-xs rounded cursor-pointer ${
                    authMode === 'register'
                      ? 'bg-[#e5a93c] text-[#171410] font-semibold'
                      : 'text-[#c9c2b4] hover:text-white'
                  }`}
                >
                  Create Account
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setAuthError(null);
                  }}
                  className={`px-3 py-1 text-xs rounded cursor-pointer ${
                    authMode === 'login'
                      ? 'bg-[#e5a93c] text-[#171410] font-semibold'
                      : 'text-[#c9c2b4] hover:text-white'
                  }`}
                >
                  Sign In
                </button>
              </div>

              <label className="flex flex-col gap-1 text-xs text-[#cfc7b8]">
                <span>{authMode === 'register' ? 'Username (3–20 chars)' : 'Username or Email'}</span>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={authMode === 'register' ? 'Ghost_Six' : 'Username or email'}
                  className="px-3 py-2 rounded bg-[#12110e] border border-white/15 text-sm text-[#f7f3ea] focus:outline-none focus:border-[#e5a93c]"
                  autoComplete="username"
                />
              </label>

              {authMode === 'register' && (
                <label className="flex flex-col gap-1 text-xs text-[#cfc7b8]">
                  <span>Email (optional)</span>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="player@example.com"
                    className="px-3 py-2 rounded bg-[#12110e] border border-white/15 text-sm text-[#f7f3ea] focus:outline-none focus:border-[#e5a93c]"
                    autoComplete="email"
                  />
                </label>
              )}

              <label className="flex flex-col gap-1 text-xs text-[#cfc7b8]">
                <span>Password (min 8 chars)</span>
                <input
                  type="password"
                  required
                  minLength={authMode === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="px-3 py-2 rounded bg-[#12110e] border border-white/15 text-sm text-[#f7f3ea] focus:outline-none focus:border-[#e5a93c]"
                  autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                />
              </label>

              {authError && (
                <div className="px-3 py-2 rounded bg-[#ef4444]/15 border border-[#ef4444]/40 text-xs text-[#fca5a5]">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="mt-1 py-2.5 rounded bg-[#e5a93c] text-[#171410] font-semibold text-sm hover:bg-[#f0b94f] disabled:opacity-50 cursor-pointer"
              >
                {authBusy ? 'Please wait...' : authMode === 'register' ? 'Register & Play Online' : 'Sign In'}
              </button>
            </form>
          )}

          {tab === 'account' && user && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3 p-3.5 rounded bg-[#12110e] border border-white/12">
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-2xl font-bold text-[#f7f3ea]">{user.username}</span>
                    <span className="px-2 py-0.5 rounded bg-[#e5a93c]/20 text-[10px] font-mono text-[#e5a93c] uppercase">
                      {user.rank_title}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(user.user_id, 'id')}
                    className="flex items-center gap-1 text-[10px] font-mono text-[#a89f8d] hover:text-[#f7f3ea] cursor-pointer w-fit"
                  >
                    <span className="truncate max-w-[230px]">ID: {user.user_id}</span>
                    <Copy className="w-3 h-3 shrink-0" />
                    {copied === 'id' && <span className="text-[#7dd3fc]">Copied</span>}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onSignOut}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-white/15 text-xs text-[#e6dfd1] hover:bg-white/10 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>

              <div className="grid grid-cols-4 gap-2 font-mono tabular-nums">
                <div className="p-2.5 rounded bg-[#12110e] border border-white/10">
                  <div className="text-[10px] text-[#9e9585]">Wins</div>
                  <div className="text-lg font-semibold text-[#7dd3fc]">{user.wins}</div>
                </div>
                <div className="p-2.5 rounded bg-[#12110e] border border-white/10">
                  <div className="text-[10px] text-[#9e9585]">Kills</div>
                  <div className="text-lg font-semibold text-white">{user.kills}</div>
                </div>
                <div className="p-2.5 rounded bg-[#12110e] border border-white/10">
                  <div className="text-[10px] text-[#9e9585]">K/D</div>
                  <div className="text-lg font-semibold text-white">
                    {user.deaths > 0 ? (user.kills / user.deaths).toFixed(2) : user.kills.toFixed(2)}
                  </div>
                </div>
                <div className="p-2.5 rounded bg-[#12110e] border border-white/10">
                  <div className="text-[10px] text-[#9e9585]">XP</div>
                  <div className="text-lg font-semibold text-[#e5a93c]">{user.xp}</div>
                </div>
              </div>

              {recentMatches.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-xs font-mono text-[#a89f8d] uppercase">Recent Matches</h3>
                  <div className="flex flex-col gap-1 max-h-[160px] overflow-y-auto">
                    {recentMatches.map((m) => (
                      <div
                        key={m.match_id}
                        className="flex items-center justify-between px-3 py-1.5 rounded bg-[#12110e] border border-white/10 text-xs font-mono tabular-nums"
                      >
                        <span className={m.won ? 'text-[#7dd3fc] font-semibold' : 'text-[#fca5a5]'}>
                          {m.won ? 'WIN' : 'LOSS'}
                        </span>
                        <span className="text-[#cfc7b8] capitalize">{m.map_id} · {m.mode}</span>
                        <span className="text-white">{m.kills}K / {m.deaths}D</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* === PLAY ONLINE TAB === */}
          {tab === 'online' && !user && (
            <div className="flex flex-col items-start gap-3 p-4 rounded bg-[#12110e] border border-white/12">
              <p className="text-sm text-[#e6dfd1]">
                Sign in or create a free account to host rooms, join live squad matches, and save your stats to the global leaderboard.
              </p>
              <button
                type="button"
                onClick={() => setTab('account')}
                className="px-4 py-2 rounded bg-[#e5a93c] text-[#171410] font-semibold text-sm hover:bg-[#f0b94f] cursor-pointer"
              >
                Sign In / Register
              </button>
            </div>
          )}

          {tab === 'online' && user && !room && (
            <div className="flex flex-col gap-4">
              {/* Map & Mode selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-mono text-[#a89f8d] uppercase">Map</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded bg-[#12110e] border border-white/12">
                    {MAP_ORDER.map((mId) => (
                      <button
                        key={mId}
                        type="button"
                        onClick={() => setRoomMap(mId)}
                        className={`py-1.5 px-1.5 text-xs rounded cursor-pointer whitespace-nowrap truncate ${
                          roomMap === mId
                            ? 'bg-[#38bdf8] text-[#0c1a24] font-semibold'
                            : 'text-[#c9c2b4] hover:bg-white/10'
                        }`}
                      >
                        {MAP_CONFIGS[mId].shortLabel}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-mono text-[#a89f8d] uppercase">Mode</span>
                  <div className="flex gap-1 p-1 rounded bg-[#12110e] border border-white/12">
                    {MODE_ORDER.map((modeId) => (
                      <button
                        key={modeId}
                        type="button"
                        onClick={() => setRoomMode(modeId)}
                        className={`flex-1 py-1.5 text-xs rounded cursor-pointer whitespace-nowrap ${
                          roomMode === modeId
                            ? 'bg-[#e5a93c] text-[#171410] font-semibold'
                            : 'text-[#c9c2b4] hover:bg-white/10'
                        }`}
                      >
                        {MODE_CONFIGS[modeId].shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono text-[#a89f8d] uppercase">
                    Players Per Team (1–6 · NPC fill)
                  </span>
                  <span className="text-[11px] font-mono text-[#e5a93c] tabular-nums">
                    {roomTeamSize}v{roomTeamSize}
                  </span>
                </div>
                <div className="grid grid-cols-6 gap-1 p-1 rounded bg-[#12110e] border border-white/12">
                  {TEAM_SIZE_OPTIONS.map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setRoomTeamSize(count)}
                      className={`py-1.5 text-xs font-mono tabular-nums rounded cursor-pointer ${
                        roomTeamSize === count
                          ? 'bg-[#e5a93c] text-[#171410] font-bold'
                          : 'text-[#c9c2b4] hover:bg-white/10'
                      }`}
                    >
                      {count}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[10px] font-mono text-[#7dd3fc] uppercase">
                  <span>Team 1 Name</span>
                  <input
                    type="text"
                    maxLength={18}
                    value={alphaNameInput}
                    onChange={(e) => setAlphaNameInput(e.target.value)}
                    placeholder="Alpha"
                    className="px-2.5 py-1.5 rounded bg-[#12110e] border border-[#38bdf8]/35 text-xs font-sans text-[#f7f3ea] focus:outline-none focus:border-[#38bdf8]"
                  />
                </label>
                <label className="flex flex-col gap-1 text-[10px] font-mono text-[#fca5a5] uppercase">
                  <span>Team 2 Name</span>
                  <input
                    type="text"
                    maxLength={18}
                    value={bravoNameInput}
                    onChange={(e) => setBravoNameInput(e.target.value)}
                    placeholder="Bravo"
                    className="px-2.5 py-1.5 rounded bg-[#12110e] border border-[#ef4444]/35 text-xs font-sans text-[#f7f3ea] focus:outline-none focus:border-[#ef4444]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={roomBusy}
                  onClick={handleQuickMatch}
                  className="flex-1 min-w-[130px] py-2.5 rounded bg-[#e5a93c] text-[#171410] font-semibold text-sm hover:bg-[#f0b94f] disabled:opacity-50 cursor-pointer"
                >
                  {roomBusy ? 'Connecting...' : 'Quick Match'}
                </button>
                <button
                  type="button"
                  disabled={roomBusy}
                  onClick={handleCreateRoom}
                  className="flex-1 min-w-[130px] py-2.5 rounded bg-[#38bdf8] text-[#0c1a24] font-semibold text-sm hover:bg-[#7dd3fc] disabled:opacity-50 cursor-pointer"
                >
                  {roomBusy ? 'Creating...' : 'Create Public Room'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={8}
                  value={roomCodeInput}
                  onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                  placeholder="Enter room code (e.g. X4K9T2)"
                  className="flex-1 px-3 py-2 rounded bg-[#12110e] border border-white/15 text-xs font-mono text-[#f7f3ea] uppercase focus:outline-none focus:border-[#e5a93c]"
                />
                <button
                  type="button"
                  disabled={roomBusy}
                  onClick={() => handleJoinRoom()}
                  className="px-4 py-2 rounded bg-white/12 text-xs font-semibold text-[#f7f3ea] hover:bg-white/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  Join Code
                </button>
              </div>

              {lobbyError && (
                <div className="px-3 py-2 rounded bg-[#ef4444]/15 border border-[#ef4444]/40 text-xs text-[#fca5a5]">
                  {lobbyError}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono text-[#a89f8d] uppercase">Open Rooms</span>
                  <button
                    type="button"
                    onClick={refreshRooms}
                    className="flex items-center gap-1 text-[11px] text-[#cfc7b8] hover:text-white cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" /> Refresh
                  </button>
                </div>
                {publicRooms.length === 0 ? (
                  <div className="p-3 rounded bg-[#12110e] border border-white/10 text-xs text-[#9e9585]">
                    No open rooms right now. Create one or hit Quick Match—AI soldiers fill open squad slots.
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5 max-h-[150px] overflow-y-auto">
                    {publicRooms.map((r) => (
                      <div
                        key={r.code}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-[#12110e] border border-white/12 text-xs"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono font-semibold text-[#e5a93c]">{r.code}</span>
                          <span className="text-[#a89f8d]">
                            {' '}· {MAP_CONFIGS[r.mapId].shortLabel} · {MODE_CONFIGS[r.mode].shortLabel} · {r.teamSize ?? Math.max(1, Math.round(r.maxPlayers / 2))}v{r.teamSize ?? Math.max(1, Math.round(r.maxPlayers / 2))}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[#cfc7b8] tabular-nums">{r.playerCount}/{r.maxPlayers}</span>
                          <button
                            type="button"
                            onClick={() => handleJoinRoom(r.code)}
                            className="px-2.5 py-1 rounded bg-[#38bdf8] text-[#0c1a24] font-semibold cursor-pointer"
                          >
                            Join
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'online' && user && room && (
            <div className="flex flex-col gap-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded bg-[#12110e] border border-white/15">
                <div>
                  <div className="text-[10px] font-mono text-[#a89f8d] uppercase">Room Code</div>
                  <button
                    type="button"
                    onClick={() => copyText(room.code, 'room')}
                    className="flex items-center gap-2 font-mono text-2xl font-bold text-[#e5a93c] tracking-wider cursor-pointer"
                  >
                    <span>{room.code}</span>
                    <Copy className="w-4 h-4 text-[#cfc7b8]" />
                    {copied === 'room' && <span className="text-[11px] font-sans text-[#7dd3fc]">Copied</span>}
                  </button>
                </div>
                <div className="text-right text-xs font-mono text-[#cfc7b8]">
                  <div>{MAP_CONFIGS[room.mapId].label}</div>
                  <div className="text-[#e5a93c]">
                    {MODE_CONFIGS[room.mode].label} · {targetPerTeam}v{targetPerTeam}
                  </div>
                  <div className="text-[10px] text-[#7dd3fc]">
                    {remotePeers.length === 0
                      ? 'WebRTC ready — share code to invite'
                      : `WebRTC P2P: ${p2pConnectedCount}/${remotePeers.length} direct`}
                  </div>
                </div>
              </div>

              {isHost && room.status === 'lobby' && (
                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={room.mapId}
                      onChange={(e) => handleHostConfig(e.target.value as MapId, room.mode)}
                      className="px-2.5 py-1.5 rounded bg-[#12110e] border border-white/15 text-xs text-[#f7f3ea]"
                    >
                      {MAP_ORDER.map((mId) => (
                        <option key={mId} value={mId}>{MAP_CONFIGS[mId].label}</option>
                      ))}
                    </select>
                    <select
                      value={room.mode}
                      onChange={(e) => handleHostConfig(room.mapId, e.target.value as GameMode)}
                      className="px-2.5 py-1.5 rounded bg-[#12110e] border border-white/15 text-xs text-[#f7f3ea]"
                    >
                      {MODE_ORDER.map((modeId) => (
                        <option key={modeId} value={modeId}>{MODE_CONFIGS[modeId].label}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#12110e] border border-white/15">
                    <span className="text-[11px] font-mono text-[#a89f8d] uppercase">
                      Team Size
                    </span>
                    <div className="flex items-center gap-1">
                      {TEAM_SIZE_OPTIONS.map((count) => {
                        const active = targetPerTeam === count;
                        const minAllowed = Math.max(alphaPlayers.length, bravoPlayers.length);
                        const disabled = count < minAllowed;
                        return (
                          <button
                            key={count}
                            type="button"
                            disabled={disabled}
                            onClick={() =>
                              handleHostConfig(room.mapId, room.mode, alphaNameInput, bravoNameInput, count)
                            }
                            className={`w-7 py-1 text-xs font-mono tabular-nums rounded cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                              active
                                ? 'bg-[#e5a93c] text-[#171410] font-bold'
                                : 'text-[#c9c2b4] hover:bg-white/10'
                            }`}
                          >
                            {count}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      maxLength={18}
                      value={alphaNameInput}
                      onChange={(e) => setAlphaNameInput(e.target.value)}
                      onBlur={() => handleHostConfig(room.mapId, room.mode, alphaNameInput, bravoNameInput)}
                      placeholder="Team 1 name"
                      className="px-2.5 py-1.5 rounded bg-[#12110e] border border-[#38bdf8]/40 text-xs text-[#7dd3fc] focus:outline-none focus:border-[#38bdf8]"
                    />
                    <input
                      type="text"
                      maxLength={18}
                      value={bravoNameInput}
                      onChange={(e) => setBravoNameInput(e.target.value)}
                      onBlur={() => handleHostConfig(room.mapId, room.mode, alphaNameInput, bravoNameInput)}
                      placeholder="Team 2 name"
                      className="px-2.5 py-1.5 rounded bg-[#12110e] border border-[#ef4444]/40 text-xs text-[#fca5a5] focus:outline-none focus:border-[#ef4444]"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded bg-[#12110e] border border-[#38bdf8]/35 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-[#7dd3fc]">
                    <span className="truncate">{room.alphaName} ({alphaPlayers.length}/{targetPerTeam})</span>
                    {room.status === 'lobby' && (
                      <button
                        type="button"
                        onClick={() => handleSwitchTeam('alpha')}
                        className="text-[10px] font-mono underline cursor-pointer shrink-0"
                      >
                        Join
                      </button>
                    )}
                  </div>
                  {alphaPlayers.map((p) => {
                    const isSelf = Boolean(user && p.userId === user.user_id);
                    const link = !isSelf ? peerStates[p.userId] : undefined;
                    return (
                      <div key={p.userId} className="flex items-center justify-between gap-2 text-xs text-[#f7f3ea]">
                        <span className="truncate">
                          {p.username} {p.userId === room.hostUserId ? '★' : ''}
                        </span>
                        {!isSelf && link && (
                          <span
                            className={`text-[10px] font-mono shrink-0 ${
                              link === 'p2p'
                                ? 'text-[#4ade80]'
                                : link === 'connecting'
                                  ? 'text-[#7dd3fc]'
                                  : 'text-[#e5a93c]'
                            }`}
                          >
                            {link === 'p2p' ? 'P2P' : link === 'connecting' ? 'Linking' : 'Relay'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                  {alphaNpcFill > 0 && (
                    <div className="text-[10px] font-mono text-[#9e9585]">
                      +{alphaNpcFill} NPC fill ({targetPerTeam} per team)
                    </div>
                  )}
                </div>

                <div className="p-2.5 rounded bg-[#12110e] border border-[#ef4444]/35 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-[#fca5a5]">
                    <span className="truncate">{room.bravoName} ({bravoPlayers.length}/{targetPerTeam})</span>
                    {room.status === 'lobby' && (
                      <button
                        type="button"
                        onClick={() => handleSwitchTeam('bravo')}
                        className="text-[10px] font-mono underline cursor-pointer shrink-0"
                      >
                        Join
                      </button>
                    )}
                  </div>
                  {bravoPlayers.map((p) => {
                    const isSelf = Boolean(user && p.userId === user.user_id);
                    const link = !isSelf ? peerStates[p.userId] : undefined;
                    return (
                      <div key={p.userId} className="flex items-center justify-between gap-2 text-xs text-[#f7f3ea]">
                        <span className="truncate">
                          {p.username} {p.userId === room.hostUserId ? '★' : ''}
                        </span>
                        {!isSelf && link && (
                          <span
                            className={`text-[10px] font-mono shrink-0 ${
                              link === 'p2p'
                                ? 'text-[#4ade80]'
                                : link === 'connecting'
                                  ? 'text-[#7dd3fc]'
                                  : 'text-[#e5a93c]'
                            }`}
                          >
                            {link === 'p2p' ? 'P2P' : link === 'connecting' ? 'Linking' : 'Relay'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                  {bravoNpcFill > 0 && (
                    <div className="text-[10px] font-mono text-[#9e9585]">
                      +{bravoNpcFill} NPC fill ({targetPerTeam} per team)
                    </div>
                  )}
                </div>
              </div>

              {lobbyError && (
                <div className="px-3 py-2 rounded bg-[#ef4444]/15 border border-[#ef4444]/40 text-xs text-[#fca5a5]">
                  {lobbyError}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                {isHost ? (
                  <button
                    type="button"
                    disabled={roomBusy}
                    onClick={handleStartMatch}
                    className="flex-1 py-2.5 rounded bg-[#e5a93c] text-[#171410] font-semibold text-sm hover:bg-[#f0b94f] disabled:opacity-50 cursor-pointer"
                  >
                    {room.status === 'playing' ? 'Restart Match' : 'Start Online Match'}
                  </button>
                ) : (
                  <div className="flex-1 py-2.5 px-3 rounded bg-[#12110e] border border-white/12 text-xs text-center text-[#cfc7b8]">
                    Waiting for host to start...
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleLeaveRoom}
                  className="px-4 py-2.5 rounded border border-white/15 text-xs font-medium text-[#e6dfd1] hover:bg-white/10 cursor-pointer"
                >
                  Leave
                </button>
              </div>
            </div>
          )}

          {/* === LEADERBOARD TAB === */}
          {tab === 'leaderboard' && (
            <div className="flex flex-col gap-2">
              {lbBusy ? (
                <div className="p-4 text-xs text-[#a89f8d]">Loading rankings...</div>
              ) : leaderboard.length === 0 ? (
                <div className="p-4 rounded bg-[#12110e] border border-white/10 text-xs text-[#a89f8d]">
                  No ranked matches recorded yet. Register an account and play an online match to claim #1.
                </div>
              ) : (
                <div className="flex flex-col gap-1 max-h-[280px] overflow-y-auto font-mono text-xs tabular-nums">
                  <div className="grid grid-cols-12 px-2.5 py-1 text-[10px] text-[#9e9585] uppercase">
                    <span className="col-span-1">#</span>
                    <span className="col-span-5">Player</span>
                    <span className="col-span-2 text-right">Wins</span>
                    <span className="col-span-2 text-right">Kills</span>
                    <span className="col-span-2 text-right">XP</span>
                  </div>
                  {leaderboard.map((p, idx) => (
                    <div
                      key={p.user_id}
                      className={`grid grid-cols-12 items-center px-2.5 py-2 rounded border ${
                        user && p.user_id === user.user_id
                          ? 'bg-[#e5a93c]/12 border-[#e5a93c]/40'
                          : 'bg-[#12110e] border-white/10'
                      }`}
                    >
                      <span className="col-span-1 text-[#a89f8d]">{idx + 1}</span>
                      <span className="col-span-5 truncate font-sans text-[#f7f3ea] font-medium">
                        {p.username}
                        <span className="ml-1.5 text-[10px] font-mono text-[#a89f8d]">{p.rank_title}</span>
                      </span>
                      <span className="col-span-2 text-right text-[#7dd3fc]">{p.wins}</span>
                      <span className="col-span-2 text-right text-white">{p.kills}</span>
                      <span className="col-span-2 text-right text-[#e5a93c]">{p.xp}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
