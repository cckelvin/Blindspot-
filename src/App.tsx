/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { Gamepad2, Users, Volume2, VolumeX } from 'lucide-react';
import { MobileControls } from './components/MobileControls';
import { OnlineModal } from './components/OnlineModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StrikeSixEngine } from './game/engine';
import {
  apiFetchRooms,
  apiGetMe,
  apiLogout,
  StrikeSixNetClient,
  type NetRoomState,
  type PublicRoomSummary,
  type UserProfile,
} from './game/net';
import {
  DEFAULT_TEAM_SIZE,
  DIFFICULTY_CONFIGS,
  MAP_CONFIGS,
  MAP_ORDER,
  MATCH_TARGET_ROUNDS,
  MODE_CONFIGS,
  MODE_ORDER,
  WEAPONS,
  WEAPON_ORDER,
  type Difficulty,
  type GameMode,
  type HudSnapshot,
  type MapId,
  type SquadOrder,
} from './game/types';

const ORDER_SEQUENCE: SquadOrder[] = ['advance', 'hold', 'regroup'];
const TEAM_SIZE_OPTIONS = [1, 2, 3, 4, 5, 6] as const;

function buildRefineryBackdropDataUrl(): string {
  if (typeof document === 'undefined') return '';
  const c = document.createElement('canvas');
  c.width = 1280;
  c.height = 720;
  const ctx = c.getContext('2d');
  if (!ctx) return '';

  const sky = ctx.createLinearGradient(0, 0, 0, 470);
  sky.addColorStop(0, '#303b4f');
  sky.addColorStop(0.45, '#8e5a44');
  sky.addColorStop(0.85, '#df8f4d');
  sky.addColorStop(1, '#f4ba6d');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1280, 720);

  // Setting desert sun glow
  const sun = ctx.createRadialGradient(880, 320, 16, 880, 320, 260);
  sun.addColorStop(0, 'rgba(255, 240, 200, 0.92)');
  sun.addColorStop(0.35, 'rgba(247, 178, 86, 0.45)');
  sun.addColorStop(1, 'rgba(247, 178, 86, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(580, 60, 600, 520);

  // Distant canyon mesas
  ctx.fillStyle = '#5f3728';
  ctx.beginPath();
  ctx.moveTo(0, 470);
  ctx.lineTo(0, 355);
  ctx.lineTo(130, 348);
  ctx.lineTo(190, 395);
  ctx.lineTo(340, 385);
  ctx.lineTo(430, 315);
  ctx.lineTo(590, 312);
  ctx.lineTo(660, 400);
  ctx.lineTo(960, 390);
  ctx.lineTo(1060, 320);
  ctx.lineTo(1230, 326);
  ctx.lineTo(1280, 380);
  ctx.lineTo(1280, 470);
  ctx.closePath();
  ctx.fill();

  // Sun-baked refinery tarmac
  const ground = ctx.createLinearGradient(0, 455, 0, 720);
  ground.addColorStop(0, '#6d4430');
  ground.addColorStop(1, '#261e1a');
  ctx.fillStyle = ground;
  ctx.fillRect(0, 455, 1280, 265);

  // Industrial distillation towers & flare stacks
  ctx.fillStyle = '#252930';
  const towers = [
    [220, 170, 54, 295],
    [295, 220, 42, 245],
    [480, 195, 62, 270],
    [760, 250, 74, 215],
  ];
  for (const [tx, ty, tw, th] of towers) {
    ctx.fillRect(tx, ty, tw, th);
    ctx.fillStyle = '#e5a93c';
    ctx.fillRect(tx + 4, ty + 28, tw - 8, 4);
    ctx.fillRect(tx + 4, ty + 88, tw - 8, 4);
    ctx.fillStyle = '#252930';
  }

  // Spherical storage tanks
  ctx.fillStyle = '#3c4047';
  for (const sx of [640, 715, 980, 1085]) {
    ctx.beginPath();
    ctx.arc(sx, 415, 42, 0, Math.PI * 2);
    ctx.fill();
  }

  // Overhead pipe gantry & catwalk rails
  ctx.fillStyle = '#1b1d21';
  ctx.fillRect(140, 310, 980, 16);
  ctx.fillRect(160, 332, 940, 10);
  ctx.fillStyle = '#e5a93c';
  ctx.fillRect(140, 302, 980, 4);

  // Horizontal cracking vessel & safety drums silhouette
  ctx.fillStyle = '#2d323a';
  ctx.fillRect(340, 412, 160, 44);
  ctx.beginPath();
  ctx.arc(340, 434, 22, 0, Math.PI * 2);
  ctx.arc(500, 434, 22, 0, Math.PI * 2);
  ctx.fill();

  // Twin flare stack flame plumes
  for (const fx of [247, 815]) {
    const flare = ctx.createRadialGradient(fx, 152, 4, fx, 152, 44);
    flare.addColorStop(0, 'rgba(255, 240, 165, 0.96)');
    flare.addColorStop(0.5, 'rgba(249, 115, 22, 0.62)');
    flare.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = flare;
    ctx.fillRect(fx - 52, 100, 104, 104);
  }

  return c.toDataURL('image/jpeg', 0.9);
}

const REFINERY_BACKDROP_DATA_URL = buildRefineryBackdropDataUrl();

const MAP_STOCK_BACKDROPS: Record<MapId, { src: string; alt: string }> = {
  highway: {
    src: '/src/assets/images/map_highway_stock_1798736261902.jpg',
    alt: 'Chill City urban expressway stock backdrop',
  },
  refinery: {
    src: REFINERY_BACKDROP_DATA_URL,
    alt: 'Mesa Refinery desert industrial compound stock backdrop',
  },
  harbor: {
    src: '/src/assets/images/map_harbor_stock_1798736265918.jpg',
    alt: 'Harbor Yard coastal dock stock backdrop',
  },
  arctic: {
    src: '/src/assets/images/map_arctic_stock_1798736264282.jpg',
    alt: 'Arctic Relay alpine station stock backdrop',
  },
};

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const radarRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<StrikeSixEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [showSplash, setShowSplash] = useState(true);
  const [damageFlashVisible, setDamageFlashVisible] = useState(false);
  const [touchControlsEnabled, setTouchControlsEnabled] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(pointer: coarse)').matches ||
      window.innerWidth <= 900 ||
      'ontouchstart' in window
    );
  });

  // Online Multiplayer & Turso Account State (session token held strictly in JS memory)
  const netClientRef = useRef<StrikeSixNetClient | null>(null);
  if (!netClientRef.current) {
    netClientRef.current = new StrikeSixNetClient();
  }
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authUser, setAuthUser] = useState<UserProfile | null>(null);
  const [activeRoom, setActiveRoom] = useState<NetRoomState | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);

  const authUserRef = useRef<UserProfile | null>(null);
  authUserRef.current = authUser;

  useEffect(() => {
    const client = netClientRef.current!;
    const unsub = client.onEvent((ev) => {
      if (ev.type === 'auth:ok') {
        setPublicRooms(ev.rooms);
      } else if (ev.type === 'auth:expired') {
        setAuthToken(null);
        setAuthUser(null);
        setActiveRoom(null);
      } else if (ev.type === 'room:list' || ev.type === 'rooms:updated') {
        setPublicRooms(ev.rooms);
      } else if (
        ev.type === 'room:joined' ||
        ev.type === 'room:state' ||
        ev.type === 'player:joined' ||
        ev.type === 'player:left'
      ) {
        setActiveRoom(ev.room);
      } else if (ev.type === 'room:left') {
        setActiveRoom(null);
      } else if (ev.type === 'match:started') {
        setActiveRoom(ev.room);
        setOnlineOpen(false);
        const uid = authUserRef.current?.user_id;
        if (uid && engineRef.current) {
          engineRef.current.startOnlineMatch(client, ev.room, uid);
        }
      } else if (ev.type === 'match:ended') {
        setActiveRoom(ev.room);
      }
    });

    // Silently restore persistent account login on page load until user clicks Sign Out
    void apiGetMe()
      .then((res) => {
        setAuthUser(res.user);
        setAuthToken(res.token ?? null);
        client.connect(res.token ?? null, res.user.user_id);
      })
      .catch(() => {
        // not signed in yet
      });

    void apiFetchRooms().then((list) => setPublicRooms(list)).catch(() => {});

    return () => {
      unsub();
      client.disconnect();
    };
  }, []);

  const handleAuthenticated = (token: string, user: UserProfile) => {
    setAuthToken(token);
    setAuthUser(user);
    netClientRef.current?.connect(token, user.user_id);
  };

  const handleSignOut = () => {
    void apiLogout();
    netClientRef.current?.disconnect();
    setAuthToken(null);
    setAuthUser(null);
    setActiveRoom(null);
    engineRef.current?.leaveOnlineMatch();
  };

  const handleReturnToTitle = () => {
    if (activeRoom) {
      netClientRef.current?.send({ type: 'room:leave' });
      setActiveRoom(null);
      engineRef.current?.leaveOnlineMatch();
    } else {
      engineRef.current?.returnToTitle();
    }
    if (authToken) {
      void apiGetMe(authToken)
        .then((res) => setAuthUser(res.user))
        .catch(() => {});
    }
  };

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const engine = new StrikeSixEngine(el, (snapshot) => {
      setHud(snapshot);
    });
    engineRef.current = engine;
    if (radarRef.current) {
      engine.setRadarCanvas(radarRef.current);
    }
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (engineRef.current) {
      engineRef.current.setRadarCanvas(radarRef.current);
    }
  }, [hud?.phase]);

  useEffect(() => {
    const id = window.setTimeout(() => setShowSplash(false), 4000);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!hud || hud.damageSeq === 0) return;
    setDamageFlashVisible(true);
    const id = window.setTimeout(() => setDamageFlashVisible(false), 320);
    return () => window.clearTimeout(id);
  }, [hud?.damageSeq]);

  const cycleSquadOrder = () => {
    const current = hud?.squadOrder ?? 'advance';
    const idx = ORDER_SEQUENCE.indexOf(current);
    const next = ORDER_SEQUENCE[(idx + 1) % ORDER_SEQUENCE.length];
    engineRef.current?.setSquadOrder(next);
  };

  const activeWeapon = hud ? WEAPONS[hud.weaponId] : WEAPONS.carbine;
  const activeAmmo = hud ? hud.ammo[hud.weaponId] : { mag: 30, reserve: 150 };
  const activeMap = hud ? MAP_CONFIGS[hud.mapId] : MAP_CONFIGS.highway;
  const activeMode = hud ? MODE_CONFIGS[hud.mode] : MODE_CONFIGS.elimination;
  const teamSize = hud?.teamSize ?? DEFAULT_TEAM_SIZE;
  const showBackdrop = !hud || hud.phase === 'title' || hud.mapLoading;
  const backdropAsset = MAP_STOCK_BACKDROPS[activeMap.id];
  const isScoped = !!(
    hud &&
    hud.phase === 'playing' &&
    hud.playerAlive &&
    hud.weaponId === 'marksman' &&
    hud.ads &&
    !hud.reloading
  );

  const accuracyPct =
    hud && hud.stats.shotsFired > 0
      ? Math.round((hud.stats.shotsHit / hud.stats.shotsFired) * 100)
      : 0;

  return (
    <div className="relative w-full h-full overflow-hidden overscroll-none touch-manipulation bg-[#151412] text-[#f5f2eb] select-none">
      {/* Isolated Full-Viewport WebGL Canvas Container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full cursor-crosshair" />

      {/* Map Stock Image Backdrop (3D arena stays unloaded until match starts) */}
      {showBackdrop && (
        <div
          className="pointer-events-none absolute inset-0 z-[15] overflow-hidden bg-gradient-to-br from-[#1b1915] via-[#26231d] to-[#11100d]"
          aria-hidden="true"
        >
          <img
            src={backdropAsset.src}
            alt={backdropAsset.alt}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center opacity-90"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 42%, rgba(16,14,12,0.18) 0%, rgba(16,14,12,0.72) 100%)',
            }}
          />
          {hud?.mapLoading && (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <div className="w-full max-w-[320px] px-5 py-4 rounded border border-white/20 bg-[#12110e]/90 flex flex-col gap-2.5">
                <div className="flex items-center justify-between text-xs font-mono uppercase tracking-wider text-[#e5a93c]">
                  <span>Deploying Arena</span>
                  <span>{activeMap.shortLabel}</span>
                </div>
                <div className="font-display text-2xl font-bold text-[#f7f3ea] leading-none">
                  {activeMap.label}
                </div>
                <div className="h-1 w-full bg-white/12 overflow-hidden rounded-xs">
                  <div className="h-full w-3/4 bg-[#e5a93c]" />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4-Second Launch Splash Screen (Preloads troops, weapons & account while animating) */}
      {showSplash && (
        <div
          className="fixed inset-0 z-40 flex flex-col items-center justify-between p-6 sm:p-10 bg-[#0d0c0a]/92"
          style={{
            paddingTop: 'max(1.75rem, env(safe-area-inset-top))',
            paddingBottom: 'max(1.75rem, env(safe-area-inset-bottom))',
          }}
        >
          <div className="w-full max-w-xl flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.24em] text-[#bfb6a4]">
            <span>Tactical Operations</span>
            <span className="tabular-nums">4.0s</span>
          </div>

          <div className="flex flex-col items-center text-center max-w-2xl px-2">
            <div className="splash-kicker-anim px-3 py-1 border border-[#e5a93c]/45 bg-[#e5a93c]/12 text-[11px] sm:text-xs font-mono font-semibold uppercase tracking-[0.45em] text-[#e5a93c]">
              WARFARE
            </div>
            <h1 className="splash-title-anim mt-4 font-display text-6xl sm:text-7xl md:text-8xl font-bold uppercase tracking-tight leading-none text-[#f7f3ea]">
              Blindspot Airing
            </h1>
            <div className="splash-rule-anim mt-4 w-36 h-[2px] bg-[#e5a93c]" />
            <p className="splash-credit-anim mt-4 text-xs sm:text-sm font-mono uppercase tracking-[0.3em] text-[#d9d2c4]">
              Produced by cckelvin
            </p>
          </div>

          <div className="w-full max-w-md flex flex-col gap-2">
            <div className="flex items-center justify-between text-[11px] font-mono text-[#cfc7b8]">
              <span>
                {hud?.modelLoaded
                  ? 'Troops & weapons loaded · Ready'
                  : 'Preloading troops & weapon rigs...'}
              </span>
              <span className="text-[#e5a93c] uppercase">
                {hud?.modelLoaded ? 'Ready' : 'Loading'}
              </span>
            </div>
            <div className="h-1.5 w-full bg-white/12 overflow-hidden rounded-xs">
              <div className="splash-bar-anim h-full w-full bg-[#e5a93c]" />
            </div>
          </div>
        </div>
      )}

      {/* SR-25 High-Power Scope Overlay */}
      {isScoped && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div
            className="w-[74vh] h-[74vh] max-w-[78vw] max-h-[78vw] rounded-full border-2 border-[#f5f2eb]/35"
            style={{ boxShadow: '0 0 0 120vmax rgba(10, 10, 12, 0.88)' }}
          />
          <div className="absolute w-[74vh] max-w-[78vw] h-px bg-[#f5f2eb]/45" />
          <div className="absolute h-[74vh] max-h-[78vw] w-px bg-[#f5f2eb]/45" />
          <div className="absolute w-1.5 h-1.5 rounded-full bg-[#ef4444]" />
        </div>
      )}

      {/* Directional Damage Edge Vignette */}
      {hud?.phase === 'playing' && damageFlashVisible && (
        <div
          className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-200"
          style={{
            boxShadow: 'inset 0 0 110px 30px rgba(220, 38, 38, 0.45)',
          }}
        />
      )}

      {/* TITLE OVERLAY (Live 3D arena orbiting behind) */}
      {(!hud || hud.phase === 'title') && (
        <div
          className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-5 sm:p-8 md:p-12"
          style={{
            paddingTop: 'max(1.25rem, env(safe-area-inset-top))',
            paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
            paddingLeft: 'max(1.25rem, env(safe-area-inset-left))',
            paddingRight: 'max(1.25rem, env(safe-area-inset-right))',
          }}
        >
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(180deg, rgba(16,14,12,0.58) 0%, rgba(16,14,12,0.08) 42%, rgba(16,14,12,0.72) 100%)',
            }}
          />

          <div className="relative flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1
                className="font-display text-5xl sm:text-6xl md:text-8xl font-bold tracking-tight leading-none text-[#f7f3ea]"
                style={{ textWrap: 'balance' }}
              >
                Blindspot Airing
              </h1>
              <p className="mt-1.5 text-xs sm:text-sm md:text-base text-[#e6dfd1]/85 tracking-wide">
                {activeMap.id === 'highway'
                  ? `12-Team Highway Warzone (${teamSize} per team) · ${activeMap.label}`
                  : `${teamSize} vs ${teamSize} Squad Tactical FPS · ${activeMap.label}`}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setOnlineOpen(true)}
                className="pointer-events-auto flex items-center gap-1.5 h-10 sm:h-11 px-3 sm:px-3.5 rounded-md border border-[#38bdf8]/45 bg-[#141310]/82 text-xs sm:text-sm font-medium text-[#7dd3fc] hover:bg-[#1e262e] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>{authUser ? authUser.username : 'Online'}</span>
              </button>
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                className="pointer-events-auto flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 rounded-md border border-white/20 bg-[#141310]/75 text-[#f5f2eb] hover:bg-[#24211b] transition-colors cursor-pointer"
                aria-label={hud?.muted ? 'Unmute audio' : 'Mute audio'}
              >
                {hud?.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
            </div>
          </div>

          <div className="relative flex flex-col md:flex-row md:items-end justify-between gap-4 md:gap-6">
            <div className="flex flex-col gap-2 sm:gap-2.5 max-w-md">
              <div className="flex items-center gap-2 text-[11px] sm:text-xs text-[#e6dfd1]/80 font-mono tabular-nums">
                {activeMap.id === 'highway' ? (
                  <>
                    <span>12 Teams</span>
                    <span aria-hidden="true">·</span>
                    <span>{12 * teamSize} Soldiers</span>
                  </>
                ) : (
                  <>
                    <span>Alpha: {teamSize}</span>
                    <span aria-hidden="true">·</span>
                    <span>Bravo: {teamSize}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{activeMode.shortLabel}</span>
              </div>

              {/* Map Picker */}
              <div
                className="pointer-events-auto inline-flex flex-wrap w-fit items-center gap-1 p-1 rounded-md bg-[#141310]/85 border border-white/15"
                role="group"
                aria-label="Map"
              >
                {MAP_ORDER.map((mId: MapId) => {
                  const active = (hud?.mapId ?? 'highway') === mId;
                  return (
                    <button
                      key={mId}
                      type="button"
                      onClick={() => engineRef.current?.setMap(mId)}
                      className={`px-2.5 sm:px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#38bdf8] text-[#0c1a24] font-semibold'
                          : 'text-[#d9d2c4] hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {MAP_CONFIGS[mId].shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* Mode Picker */}
              <div
                className="pointer-events-auto inline-flex w-fit items-center gap-1 p-1 rounded-md bg-[#141310]/85 border border-white/15"
                role="group"
                aria-label="Game Mode"
              >
                {MODE_ORDER.map((modeId: GameMode) => {
                  const active = (hud?.mode ?? 'elimination') === modeId;
                  return (
                    <button
                      key={modeId}
                      type="button"
                      onClick={() => engineRef.current?.setMode(modeId)}
                      className={`px-2.5 sm:px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#e5a93c] text-[#171410] font-semibold'
                          : 'text-[#d9d2c4] hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {MODE_CONFIGS[modeId].shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* Difficulty & Players Per Team Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className="pointer-events-auto inline-flex w-fit items-center gap-1 p-1 rounded-md bg-[#141310]/85 border border-white/15"
                  role="group"
                  aria-label="Difficulty"
                >
                  {(['standard', 'veteran', 'elite'] as Difficulty[]).map((diff) => {
                    const active = (hud?.difficulty ?? 'standard') === diff;
                    return (
                      <button
                        key={diff}
                        type="button"
                        onClick={() => engineRef.current?.setDifficulty(diff)}
                        className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-white/90 text-[#171410] font-semibold'
                            : 'text-[#d9d2c4] hover:text-white hover:bg-white/10'
                        }`}
                      >
                        {DIFFICULTY_CONFIGS[diff].label}
                      </button>
                    );
                  })}
                </div>

                <div
                  className="pointer-events-auto inline-flex w-fit items-center gap-1 p-1 rounded-md bg-[#141310]/85 border border-white/15"
                  role="group"
                  aria-label="Players per team"
                >
                  <span className="px-1.5 text-[10px] font-mono uppercase text-[#bfb6a4]">Team</span>
                  {TEAM_SIZE_OPTIONS.map((count) => {
                    const active = teamSize === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        onClick={() => engineRef.current?.setTeamSize(count)}
                        className={`w-7 py-1.5 text-xs font-mono tabular-nums rounded transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#e5a93c] text-[#171410] font-bold'
                            : 'text-[#d9d2c4] hover:text-white hover:bg-white/10'
                        }`}
                      >
                        {count}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                <button
                  type="button"
                  disabled={!hud?.modelLoaded || hud?.mapLoading}
                  onClick={() => engineRef.current?.startMatch(hud?.difficulty ?? 'standard')}
                  className="pointer-events-auto px-6 sm:px-8 py-2.5 sm:py-3 rounded-md bg-[#e5a93c] text-[#171410] font-display text-lg sm:text-xl font-bold tracking-wide hover:bg-[#f0b94f] disabled:opacity-50 disabled:cursor-wait transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {hud?.mapLoading
                    ? 'Deploying Map...'
                    : hud?.modelLoaded
                      ? 'Play Match'
                      : 'Loading Troops...'}
                </button>
                <button
                  type="button"
                  disabled={!hud?.modelLoaded || hud?.mapLoading}
                  onClick={() => setOnlineOpen(true)}
                  className="pointer-events-auto px-4 sm:px-5 py-2.5 sm:py-3 rounded-md bg-[#38bdf8]/18 border border-[#38bdf8]/50 text-[#7dd3fc] font-display text-lg sm:text-xl font-bold tracking-wide hover:bg-[#38bdf8]/28 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Play Online
                </button>
                {hud?.modelError && (
                  <span className="text-xs text-[#f0d8a8]/80">{hud.modelError}</span>
                )}
              </div>
              <p className="text-[11px] text-[#e6dfd1]/70">
                {activeMap.subtitle} · {activeMode.description}
              </p>
            </div>

            <div className="hidden md:block text-xs text-[#e6dfd1]/75 font-mono leading-relaxed">
              <div>WASD Move · Shift Sprint · Ctrl Crouch · Space Jump</div>
              <div>Mouse Aim &amp; Shoot · Right-Click Aim · R Reload · G Frag · H Heal</div>
              <div>1 / 2 / 3 Weapons · Z / X / C Squad Orders · Esc Pause</div>
            </div>
          </div>
        </div>
      )}

      {/* IN-GAME HUD */}
      {hud && hud.phase === 'playing' && (
        <div className="pointer-events-none absolute inset-0 z-20">
          {/* Mobile / Touch Controls & Right-Side Look Zone (sits behind top/bottom HUD bars) */}
          {hud.playerAlive && touchControlsEnabled && (
            <MobileControls
              engine={engineRef.current}
              adsActive={hud.ads}
              crouching={hud.crouching}
              invertY={hud.invertY}
              grenades={hud.grenades}
              medkits={hud.medkits}
              hp={hud.hp}
              maxHp={hud.maxHp}
            />
          )}

          {/* Unified Responsive Top Row — Zero Overlap at 360px+ */}
          <div
            className="absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-1.5 sm:gap-3"
            style={{
              paddingTop: 'max(0.4rem, env(safe-area-inset-top))',
              paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
              paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
            }}
          >
            {/* Top-Left: Compact Order Cycle Button + Killfeed */}
            <div className="flex flex-col items-start gap-1 min-w-0 max-w-[132px] sm:max-w-[230px] md:max-w-[270px]">
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  cycleSquadOrder();
                }}
                className="pointer-events-auto flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded bg-[#12110e]/82 border border-white/15 text-[10px] sm:text-xs text-[#e8e1d3] hover:bg-[#24211b] active:bg-[#2f2b23] touch-none cursor-pointer whitespace-nowrap shrink-0"
                aria-label="Cycle squad order"
              >
                <span className="capitalize font-semibold text-[#9ccef0]">{hud.squadOrder}</span>
                <span className="text-white/30" aria-hidden="true">·</span>
                <span className="font-mono text-[#e5a93c] tabular-nums">
                  <span className="sm:hidden">{hud.alphaInCover}c</span>
                  <span className="hidden sm:inline">{hud.alphaInCover} in cover</span>
                </span>
              </button>

              {hud.killFeed.length > 0 && (
                <div className="flex flex-col gap-0.5 sm:gap-1 max-w-full overflow-hidden">
                  {hud.killFeed.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className={`feed-entry items-center gap-1 px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded bg-[#12110e]/72 text-[10px] sm:text-xs whitespace-nowrap overflow-hidden text-ellipsis ${
                        idx >= 2 ? 'hidden sm:flex' : 'flex'
                      }`}
                    >
                      <span
                        className="truncate font-medium"
                        style={{ color: entry.killerColor ?? (entry.killerTeam === 'alpha' ? '#7dd3fc' : '#fca5a5') }}
                      >
                        {entry.killer}
                      </span>
                      <span className="text-[#a89f8d] font-mono text-[9px] sm:text-[10px] shrink-0">
                        {entry.headshot ? 'HS' : entry.weapon}
                      </span>
                      <span
                        className="truncate"
                        style={{ color: entry.victimColor ?? (entry.victimTeam === 'alpha' ? '#7dd3fc' : '#fca5a5') }}
                      >
                        {entry.victim}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Top-Center: Compact Mode-Aware Scoreboard */}
            <div className="flex flex-col items-center gap-1 shrink-0">
              <div className="flex items-center gap-2 sm:gap-3.5 md:gap-4 px-2.5 sm:px-4 md:px-5 py-1 sm:py-1.5 md:py-2 rounded-md bg-[#12110e]/82 border border-white/15">
                <div className="flex items-center gap-1 sm:gap-2">
                  {hud.mode === 'elimination' && (
                    <div
                      className="hidden sm:flex items-center gap-1"
                      aria-label={`Alpha rounds won: ${hud.alphaRounds}`}
                    >
                      {Array.from({ length: MATCH_TARGET_ROUNDS }).map((_, i) => (
                        <span
                          key={i}
                          className={`w-1.5 h-1.5 md:w-2 md:h-2 rounded-xs ${
                            i < hud.alphaRounds ? 'bg-[#38bdf8]' : 'bg-white/20'
                          }`}
                        />
                      ))}
                    </div>
                  )}
                  <span className="hidden md:inline font-display text-lg font-semibold text-[#7dd3fc] tracking-wide truncate max-w-[110px]">
                    {hud.teamNames.alpha}
                  </span>
                  {hud.mode === 'elimination' && (
                    <span className="sm:hidden text-[10px] font-mono text-[#7dd3fc] tabular-nums">
                      {hud.alphaRounds}
                    </span>
                  )}
                  <span className="font-mono text-sm sm:text-base md:text-lg font-semibold tabular-nums text-[#7dd3fc] md:text-white min-w-[1.2ch] text-right">
                    {hud.mode === 'elimination' ? hud.alphaAlive : hud.alphaScore}
                  </span>
                </div>

                <div className="h-5 sm:h-6 w-px bg-white/15" />

                <div className="flex flex-col items-center leading-none min-w-[42px] sm:min-w-[58px] md:min-w-[68px]">
                  <span className="font-mono text-xs sm:text-sm md:text-base font-semibold tabular-nums text-[#f7f3ea]">
                    {formatTimer(hud.timeRemaining)}
                  </span>
                  <span className="text-[9px] sm:text-[10px] md:text-[11px] text-[#cfc7b8] tabular-nums mt-0.5 uppercase">
                    {hud.mode === 'elimination' ? `R${hud.roundNumber}` : activeMode.shortLabel}
                  </span>
                </div>

                <div className="h-5 sm:h-6 w-px bg-white/15" />

                <div className="flex items-center gap-1 sm:gap-2">
                  <span className="font-mono text-sm sm:text-base md:text-lg font-semibold tabular-nums text-[#f87171] md:text-white min-w-[1.2ch]">
                    {hud.mode === 'elimination' ? hud.bravoAlive : hud.bravoScore}
                  </span>
                  {hud.mode === 'elimination' && (
                    <span className="sm:hidden text-[10px] font-mono text-[#f87171] tabular-nums">
                      {hud.bravoRounds}
                    </span>
                  )}
                  <span className="hidden md:inline font-display text-lg font-semibold text-[#f87171] tracking-wide truncate max-w-[110px]">
                    {hud.teamNames.bravo}
                  </span>
                  {hud.mode === 'elimination' && (
                    <div
                      className="hidden sm:flex items-center gap-1"
                      aria-label={`Bravo rounds won: ${hud.bravoRounds}`}
                    >
                      {Array.from({ length: MATCH_TARGET_ROUNDS }).map((_, i) => (
                        <span
                          key={i}
                          className={`w-1.5 h-1.5 md:w-2 md:h-2 rounded-xs ${
                            i < hud.bravoRounds ? 'bg-[#ef4444]' : 'bg-white/20'
                          }`}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {hud.teamCount > 2 && hud.squads.length > 0 && (
                <div
                  className="flex flex-wrap items-center justify-center gap-1 px-2 py-0.5 rounded bg-[#12110e]/74 border border-white/10"
                  aria-label={`${hud.teamsAlive} of ${hud.teamCount} teams alive`}
                >
                  {hud.squads.map((sq) => (
                    <span
                      key={sq.id}
                      title={`${sq.name}: ${sq.alive} alive`}
                      className="inline-flex items-center gap-0.5 text-[9px] sm:text-[10px] font-mono tabular-nums"
                      style={{ opacity: sq.alive > 0 ? 1 : 0.28 }}
                    >
                      <span
                        className="w-2 h-2 rounded-xs shrink-0"
                        style={{ backgroundColor: sq.colorCss }}
                      />
                      <span className="hidden sm:inline text-[#e6dfd1]">{sq.alive}</span>
                    </span>
                  ))}
                </div>
              )}

              {hud.mode === 'domination' && (
                <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#12110e]/82 border border-white/15">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      hud.captureOwner === 'alpha'
                        ? 'bg-[#38bdf8]'
                        : hud.captureOwner === 'bravo'
                          ? 'bg-[#ef4444]'
                          : 'bg-[#e5a93c]'
                    }`}
                  />
                  <div className="w-16 sm:w-24 h-1.5 rounded-xs bg-white/15 overflow-hidden relative">
                    <div
                      className="h-full absolute top-0 left-1/2 transition-all duration-100"
                      style={{
                        width: `${Math.abs(hud.captureProgress) * 50}%`,
                        transform: hud.captureProgress < 0 ? 'translateX(0)' : 'translateX(-100%)',
                        backgroundColor: hud.captureProgress >= 0 ? '#38bdf8' : '#ef4444',
                      }}
                    />
                  </div>
                  <span className="text-[9px] font-mono text-[#e6dfd1] uppercase">
                    {hud.captureOwner ? hud.captureOwner : 'Zone'}
                  </span>
                </div>
              )}
            </div>

            {/* Top-Right: Compact Controls + Scaled Radar */}
            <div className="flex flex-col items-end gap-1 sm:gap-1.5 shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setTouchControlsEnabled((v) => !v)}
                  className={`pointer-events-auto flex items-center justify-center gap-1 w-7 h-7 sm:w-auto sm:h-7 sm:px-2 rounded border text-[11px] cursor-pointer whitespace-nowrap shrink-0 ${
                    touchControlsEnabled
                      ? 'bg-[#e5a93c] text-[#171410] border-[#f0c869] font-semibold'
                      : 'bg-[#12110e]/82 text-[#e6dfd1] border-white/15 hover:bg-[#24211b]'
                  }`}
                  aria-label="Toggle mobile XY touch controls"
                >
                  <Gamepad2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{touchControlsEnabled ? 'XY On' : 'Touch'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleMute()}
                  className="pointer-events-auto flex items-center justify-center gap-1 w-7 h-7 sm:w-auto sm:h-7 sm:px-2 rounded bg-[#12110e]/82 border border-white/15 text-[11px] text-[#e6dfd1] hover:bg-[#24211b] cursor-pointer shrink-0"
                  aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                >
                  {hud.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  <span className="hidden sm:inline">{hud.muted ? 'Muted' : 'Sound'}</span>
                </button>
              </div>

              <div className="rounded-full overflow-hidden border-2 border-white/25 bg-[#12110e]/85">
                <canvas
                  ref={radarRef}
                  width={136}
                  height={136}
                  className="block w-[66px] h-[66px] sm:w-[96px] sm:h-[96px] md:w-[132px] md:h-[132px]"
                />
              </div>
            </div>
          </div>

          {/* Center Dynamic Crosshair & Red Dot Lock-On */}
          {hud.playerAlive && !isScoped && (
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10">
              <div className="relative w-0 h-0">
                <span
                  className={`absolute w-2.5 h-[2px] shadow transition-colors ${
                    hud.aimLocked ? 'bg-[#f87171]' : 'bg-[#f7f3ea]/90'
                  }`}
                  style={{ right: `${hud.crosshairSpread}px`, top: '-1px' }}
                />
                <span
                  className={`absolute w-2.5 h-[2px] shadow transition-colors ${
                    hud.aimLocked ? 'bg-[#f87171]' : 'bg-[#f7f3ea]/90'
                  }`}
                  style={{ left: `${hud.crosshairSpread}px`, top: '-1px' }}
                />
                <span
                  className={`absolute h-2.5 w-[2px] shadow transition-colors ${
                    hud.aimLocked ? 'bg-[#f87171]' : 'bg-[#f7f3ea]/90'
                  }`}
                  style={{ bottom: `${hud.crosshairSpread}px`, left: '-1px' }}
                />
                <span
                  className={`absolute h-2.5 w-[2px] shadow transition-colors ${
                    hud.aimLocked ? 'bg-[#f87171]' : 'bg-[#f7f3ea]/90'
                  }`}
                  style={{ top: `${hud.crosshairSpread}px`, left: '-1px' }}
                />
                <span
                  className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-75 ${
                    hud.aimLocked
                      ? 'w-[7px] h-[7px] bg-[#ef4444] ring-2 ring-[#ef4444]/45'
                      : 'w-[4px] h-[4px] bg-[#ef4444]/90'
                  }`}
                />
              </div>
            </div>
          )}

          {hud.hitmarkerSeq > 0 && (
            <div
              key={hud.hitmarkerSeq}
              className="hitmarker-animate pointer-events-none absolute top-1/2 left-1/2 z-10"
            >
              <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
                <path
                  d="M6 6L11 11M22 6L17 11M6 22L11 17M22 22L17 17"
                  stroke={
                    hud.hitmarkerKill
                      ? '#ef4444'
                      : hud.hitmarkerHeadshot
                        ? '#facc15'
                        : '#ffffff'
                  }
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          )}

          {/* Pointer-lock / aiming prompt (desktop only) */}
          {hud.playerAlive && !hud.pointerLocked && !touchControlsEnabled && (
            <div className="absolute top-[60%] left-1/2 -translate-x-1/2 z-10 px-3 py-1 rounded bg-[#12110e]/78 border border-white/15 text-xs text-[#e8e1d3]/90 whitespace-nowrap">
              Click canvas to lock aim (or drag mouse)
            </div>
          )}

          {/* Spectating / Respawning Bar when player is eliminated */}
          {!hud.playerAlive && (
            <div
              className="absolute left-1/2 -translate-x-1/2 z-30 flex items-center gap-3 px-3.5 sm:px-5 py-2 rounded-md bg-[#12110e]/88 border border-white/20 max-w-[92vw]"
              style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
            >
              {hud.mode !== 'elimination' && hud.respawnTimer > 0 ? (
                <div className="text-xs sm:text-sm text-[#f0eae0] font-mono tabular-nums whitespace-nowrap">
                  Respawning in <span className="text-[#e5a93c] font-bold">{Math.ceil(hud.respawnTimer)}s</span>
                </div>
              ) : (
                <>
                  <div className="text-xs sm:text-sm text-[#f0eae0] truncate">
                    Down ·{' '}
                    <span className="text-[#7dd3fc] font-medium">
                      {hud.spectateName ?? 'Squad'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.skipSpectateRound()}
                    className="pointer-events-auto px-2.5 sm:px-3 py-1 text-xs font-medium rounded bg-[#e5a93c] text-[#171410] hover:bg-[#f0b94f] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Finish Round
                  </button>
                </>
              )}
            </div>
          )}

          {/* Slim Unified Bottom Bar (Mobile or when Touch Controls are ON) */}
          {hud.playerAlive && (
            <div
              className={`${
                touchControlsEnabled ? 'flex' : 'flex md:hidden'
              } absolute inset-x-0 bottom-0 z-30 items-center justify-between gap-2`}
              style={{
                paddingBottom: 'max(0.35rem, env(safe-area-inset-bottom))',
                paddingLeft: 'max(0.5rem, env(safe-area-inset-left))',
                paddingRight: 'max(0.5rem, env(safe-area-inset-right))',
              }}
            >
              {/* Compact HP / Armor */}
              <div className="flex flex-col gap-0.5 px-2 py-1 rounded bg-[#12110e]/84 border border-white/15 w-[96px] sm:w-[126px] shrink-0">
                <div className="flex items-baseline justify-between leading-none">
                  <span className="text-[9px] font-mono text-[#c7bfb0]">HP</span>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums ${
                      hud.hp <= 30 ? 'text-[#f87171]' : 'text-[#f7f3ea]'
                    }`}
                  >
                    {hud.hp}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-xs bg-white/12 overflow-hidden">
                  <div
                    className="h-full origin-left transition-transform duration-100"
                    style={{
                      transform: `scaleX(${Math.max(0, hud.hp / hud.maxHp)})`,
                      backgroundColor: hud.hp <= 30 ? '#ef4444' : '#e5a93c',
                    }}
                  />
                </div>
                <div className="h-1 w-full rounded-xs bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[#38bdf8] origin-left transition-transform duration-100"
                    style={{ transform: `scaleX(${Math.max(0, hud.armor / hud.maxArmor)})` }}
                  />
                </div>
              </div>

              {/* Compact Weapon Slot Switcher */}
              <div className="flex items-center gap-1 p-0.5 rounded bg-[#12110e]/84 border border-white/15 shrink-0">
                {WEAPON_ORDER.map((wId) => {
                  const spec = WEAPONS[wId];
                  const active = hud.weaponId === wId;
                  return (
                    <button
                      key={wId}
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        engineRef.current?.selectWeapon(wId);
                      }}
                      className={`pointer-events-auto h-7 min-w-[28px] px-1.5 sm:px-2 text-[10px] font-mono rounded transition-colors touch-none cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#e5a93c] text-[#171410] font-semibold'
                          : 'text-[#c9c2b4] hover:bg-white/15 active:bg-white/25'
                      }`}
                      aria-label={`Select ${spec.name}`}
                    >
                      <span className="sm:hidden">{spec.slot}</span>
                      <span className="hidden sm:inline">{spec.slot} {spec.shortName}</span>
                    </button>
                  );
                })}
              </div>

              {/* Compact Ammo */}
              <div className="flex flex-col items-end gap-0.5 px-2 py-1 rounded bg-[#12110e]/84 border border-white/15 w-[86px] sm:w-[116px] shrink-0">
                <div className="flex items-baseline gap-1 font-mono tabular-nums leading-none">
                  <span className="text-xs sm:text-sm font-bold text-[#f7f3ea]">
                    {activeAmmo.mag}
                  </span>
                  <span className="text-[10px] text-[#9c9484]">/{activeAmmo.reserve}</span>
                </div>
                {hud.reloading ? (
                  <div className="w-full h-1 rounded-xs bg-white/12 overflow-hidden">
                    <div
                      className="h-full bg-[#e5a93c] origin-left"
                      style={{ transform: `scaleX(${hud.reloadProgress})` }}
                    />
                  </div>
                ) : (
                  <span className="text-[9px] text-[#c7bfb0] truncate max-w-full leading-none">
                    {activeWeapon.shortName}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Spacious Desktop Bottom Cards (hidden on mobile & when Touch Controls are ON) */}
          {hud.playerAlive && !touchControlsEnabled && (
            <>
              <div className="hidden md:flex absolute bottom-5 left-5 z-30 flex-col gap-1.5 min-w-[210px] px-4 py-3 rounded-md bg-[#12110e]/82 border border-white/15">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-[#c7bfb0]">Health</span>
                  <span
                    className={`font-display text-3xl font-bold leading-none tabular-nums ${
                      hud.hp <= 30 ? 'text-[#f87171]' : 'text-[#f7f3ea]'
                    }`}
                  >
                    {hud.hp}
                  </span>
                </div>
                <div className="h-2 w-full rounded-xs bg-white/12 overflow-hidden">
                  <div
                    className="h-full transition-transform duration-100 origin-left"
                    style={{
                      transform: `scaleX(${Math.max(0, hud.hp / hud.maxHp)})`,
                      backgroundColor: hud.hp <= 30 ? '#ef4444' : '#e5a93c',
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#9ccef0] pt-0.5">
                  <span>Armor</span>
                  <span className="font-mono tabular-nums">{hud.armor}</span>
                </div>
                <div className="h-1 w-full rounded-xs bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[#38bdf8] transition-transform duration-100 origin-left"
                    style={{ transform: `scaleX(${Math.max(0, hud.armor / hud.maxArmor)})` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 text-[11px] font-mono">
                  <button
                    type="button"
                    disabled={hud.grenades <= 0}
                    onClick={() => engineRef.current?.triggerThrowGrenade()}
                    className="pointer-events-auto px-2 py-0.5 rounded bg-white/10 text-[#fde68a] hover:bg-white/20 disabled:opacity-40 cursor-pointer"
                  >
                    G Frag ({hud.grenades})
                  </button>
                  <button
                    type="button"
                    disabled={hud.medkits <= 0 || hud.hp >= hud.maxHp}
                    onClick={() => engineRef.current?.triggerUseMedkit()}
                    className="pointer-events-auto px-2 py-0.5 rounded bg-white/10 text-[#6ee7b7] hover:bg-white/20 disabled:opacity-40 cursor-pointer"
                  >
                    H Heal ({hud.medkits})
                  </button>
                </div>
              </div>

              <div className="hidden md:flex absolute bottom-5 left-1/2 -translate-x-1/2 z-30 items-center gap-1 p-1 rounded-md bg-[#12110e]/78 border border-white/12">
                {([
                  { id: 'advance', key: 'Z', label: 'Advance' },
                  { id: 'hold', key: 'X', label: 'Hold' },
                  { id: 'regroup', key: 'C', label: 'Regroup' },
                ] as Array<{ id: SquadOrder; key: string; label: string }>).map((o) => {
                  const active = hud.squadOrder === o.id;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => engineRef.current?.setSquadOrder(o.id)}
                      className={`pointer-events-auto px-3 py-1 text-xs rounded transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#38bdf8] text-[#0c1a24] font-semibold'
                          : 'text-[#d9d2c4] hover:bg-white/10'
                      }`}
                    >
                      {o.key} {o.label}
                    </button>
                  );
                })}
              </div>

              <div className="hidden md:flex absolute bottom-5 right-5 z-30 flex-col items-end gap-2 px-4 py-3 rounded-md bg-[#12110e]/82 border border-white/15 min-w-[210px]">
                <div className="flex items-baseline gap-2 w-full justify-between">
                  <span className="text-xs text-[#c7bfb0]">{activeWeapon.name}</span>
                  <div className="font-mono tabular-nums flex items-baseline gap-1">
                    <span className="text-2xl font-semibold text-[#f7f3ea] leading-none">
                      {activeAmmo.mag}
                    </span>
                    <span className="text-xs text-[#9c9484]">/ {activeAmmo.reserve}</span>
                  </div>
                </div>

                {hud.reloading && (
                  <div className="w-full h-1 rounded-xs bg-white/12 overflow-hidden">
                    <div
                      className="h-full bg-[#e5a93c] origin-left"
                      style={{ transform: `scaleX(${hud.reloadProgress})` }}
                    />
                  </div>
                )}

                <div className="flex items-center gap-1.5 w-full justify-end">
                  {WEAPON_ORDER.map((wId) => {
                    const spec = WEAPONS[wId];
                    const active = hud.weaponId === wId;
                    return (
                      <button
                        key={wId}
                        type="button"
                        onClick={() => engineRef.current?.selectWeapon(wId)}
                        className={`pointer-events-auto px-2 py-0.5 text-[11px] font-mono rounded transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[#e5a93c] text-[#171410] font-semibold'
                            : 'bg-white/10 text-[#c9c2b4] hover:bg-white/20'
                        }`}
                      >
                        {spec.slot} {spec.shortName}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* PAUSE OVERLAY */}
      {hud?.phase === 'paused' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-[#0f0e0c]/75">
          <div className="w-[340px] max-w-[92vw] p-5 sm:p-6 rounded-md bg-[#1a1814] border border-white/15 flex flex-col gap-4 sm:gap-5">
            <div>
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#f7f3ea] leading-none">
                Paused
              </h2>
              <p className="mt-1 text-xs text-[#bfb6a4] font-mono tabular-nums">
                {activeMap.shortLabel} · {activeMode.shortLabel} ·{' '}
                {hud.mode === 'elimination'
                  ? `R${hud.roundNumber} (${hud.alphaRounds}–${hud.bravoRounds})`
                  : `${hud.alphaScore}–${hud.bravoScore}`}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => engineRef.current?.resumeGame()}
                className="w-full py-2.5 rounded bg-[#e5a93c] text-[#171410] font-semibold text-sm hover:bg-[#f0b94f] cursor-pointer"
              >
                Resume Match
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.startMatch(hud.difficulty)}
                className="w-full py-2.5 rounded bg-white/10 text-[#f5f2eb] font-medium text-sm hover:bg-white/18 cursor-pointer"
              >
                Restart Match
              </button>
              <button
                type="button"
                onClick={handleReturnToTitle}
                className="w-full py-2.5 rounded border border-white/15 text-[#d9d2c4] font-medium text-sm hover:bg-white/8 cursor-pointer"
              >
                Main Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ROUND END / MATCH END OVERLAY */}
      {hud && (hud.phase === 'roundEnd' || hud.phase === 'matchEnd') && hud.roundSummary && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-[#0f0e0c]/78">
          <div className="w-[420px] max-w-[92vw] p-5 sm:p-7 rounded-md bg-[#1a1814] border border-white/15 flex flex-col gap-4 sm:gap-5">
            <div>
              <p className="text-xs text-[#bfb6a4] font-mono tabular-nums">
                {activeMap.shortLabel} · {activeMode.shortLabel} ·{' '}
                {hud.phase === 'matchEnd'
                  ? hud.mode === 'elimination'
                    ? `${hud.teamNames.alpha} ${hud.alphaRounds} – ${hud.bravoRounds} ${hud.teamNames.bravo}`
                    : `${hud.teamNames.alpha} ${hud.alphaScore} – ${hud.bravoScore} ${hud.teamNames.bravo}`
                  : `Round ${hud.roundSummary.roundNumber} Complete`}
              </p>
              <h2
                className={`mt-1 font-display text-4xl sm:text-5xl font-bold leading-none ${
                  hud.roundSummary.winner === 'alpha' ? 'text-[#7dd3fc]' : 'text-[#f87171]'
                }`}
              >
                {hud.phase === 'matchEnd'
                  ? hud.roundSummary.winner === 'alpha'
                    ? 'Victory'
                    : 'Defeat'
                  : hud.roundSummary.winner === 'alpha'
                    ? 'Round Won'
                    : 'Round Lost'}
              </h2>
              <p className="mt-1.5 text-xs sm:text-sm text-[#d9d2c4]">{hud.roundSummary.reason}</p>
            </div>

            <div className="grid grid-cols-3 gap-3 py-3 border-y border-white/12 font-mono tabular-nums">
              <div>
                <div className="text-[10px] sm:text-[11px] text-[#9e9585]">Eliminations</div>
                <div className="text-xl sm:text-2xl font-semibold text-white">{hud.stats.eliminations}</div>
              </div>
              <div>
                <div className="text-[10px] sm:text-[11px] text-[#9e9585]">Headshots</div>
                <div className="text-xl sm:text-2xl font-semibold text-[#e5a93c]">{hud.stats.headshots}</div>
              </div>
              <div>
                <div className="text-[10px] sm:text-[11px] text-[#9e9585]">Accuracy</div>
                <div className="text-xl sm:text-2xl font-semibold text-white">{accuracyPct}%</div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => engineRef.current?.nextRound()}
                className="flex-1 py-2.5 rounded bg-[#e5a93c] text-[#171410] font-semibold text-sm hover:bg-[#f0b94f] cursor-pointer"
              >
                {hud.phase === 'matchEnd' ? 'Play Again' : 'Next Round'}
              </button>
              <button
                type="button"
                onClick={handleReturnToTitle}
                className="px-4 py-2.5 rounded border border-white/15 text-[#d9d2c4] font-medium text-sm hover:bg-white/10 cursor-pointer whitespace-nowrap"
              >
                Menu
              </button>
            </div>
          </div>
        </div>
      )}

      <OnlineModal
        open={onlineOpen}
        onClose={() => setOnlineOpen(false)}
        netClient={netClientRef.current!}
        user={authUser}
        token={authToken}
        room={activeRoom}
        publicRooms={publicRooms}
        defaultMapId={hud?.mapId ?? 'highway'}
        defaultMode={hud?.mode ?? 'tdm'}
        defaultTeamSize={teamSize}
        onAuthenticated={handleAuthenticated}
        onSignOut={handleSignOut}
        onRoomChange={setActiveRoom}
        onRoomsRefresh={setPublicRooms}
      />
    </div>
  );
}
