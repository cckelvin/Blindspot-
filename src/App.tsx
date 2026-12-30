/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { Gamepad2, Volume2, VolumeX } from 'lucide-react';
import { MobileControls } from './components/MobileControls';
import { StrikeSixEngine } from './game/engine';
import {
  DIFFICULTY_CONFIGS,
  MATCH_TARGET_ROUNDS,
  SQUAD_SIZE,
  WEAPONS,
  WEAPON_ORDER,
  type Difficulty,
  type HudSnapshot,
  type SquadOrder,
} from './game/types';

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
  const [damageFlashVisible, setDamageFlashVisible] = useState(false);
  const [touchControlsEnabled, setTouchControlsEnabled] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(pointer: coarse)').matches ||
      window.innerWidth <= 900 ||
      'ontouchstart' in window
    );
  });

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
    if (!hud || hud.damageSeq === 0) return;
    setDamageFlashVisible(true);
    const id = window.setTimeout(() => setDamageFlashVisible(false), 320);
    return () => window.clearTimeout(id);
  }, [hud?.damageSeq]);

  const activeWeapon = hud ? WEAPONS[hud.weaponId] : WEAPONS.carbine;
  const activeAmmo = hud ? hud.ammo[hud.weaponId] : { mag: 30, reserve: 150 };
  const isScoped = !!(hud && hud.phase === 'playing' && hud.playerAlive && hud.weaponId === 'marksman' && hud.ads && !hud.reloading);

  const accuracyPct =
    hud && hud.stats.shotsFired > 0
      ? Math.round((hud.stats.shotsHit / hud.stats.shotsFired) * 100)
      : 0;

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#151412] text-[#f5f2eb]">
      {/* Isolated Full-Viewport WebGL Canvas Container */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full cursor-crosshair" />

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
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-8 md:p-12">
          {/* Subtle top-left gradient scrim for crisp legibility */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(180deg, rgba(16,14,12,0.58) 0%, rgba(16,14,12,0.08) 42%, rgba(16,14,12,0.72) 100%)',
            }}
          />

          <div className="relative flex items-start justify-between">
            <div>
              <h1
                className="font-display text-6xl md:text-8xl font-bold tracking-tight leading-none text-[#f7f3ea]"
                style={{ textWrap: 'balance' }}
              >
                Strike 6
              </h1>
              <p className="mt-2 text-sm md:text-base text-[#e6dfd1]/85 tracking-wide">
                6 vs 6 Squad Tactical FPS · Desert Outpost
              </p>
            </div>

            <button
              type="button"
              onClick={() => engineRef.current?.toggleMute()}
              className="pointer-events-auto flex items-center justify-center w-11 h-11 rounded-md border border-white/20 bg-[#141310]/75 text-[#f5f2eb] hover:bg-[#24211b] transition-colors cursor-pointer"
              aria-label={hud?.muted ? 'Unmute audio' : 'Mute audio'}
            >
              {hud?.muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </button>
          </div>

          <div className="relative flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="flex flex-col gap-3 max-w-md">
              <div className="flex items-center gap-2 text-xs text-[#e6dfd1]/80 font-mono tabular-nums">
                <span>Alpha Squad: {SQUAD_SIZE}</span>
                <span aria-hidden="true">·</span>
                <span>Bravo Squad: {SQUAD_SIZE}</span>
                <span aria-hidden="true">·</span>
                <span>First to {MATCH_TARGET_ROUNDS}</span>
              </div>

              {/* Difficulty Segmented Control */}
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
                      className={`px-4 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#e5a93c] text-[#171410]'
                          : 'text-[#d9d2c4] hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {DIFFICULTY_CONFIGS[diff].label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={!hud?.modelLoaded}
                  onClick={() => engineRef.current?.startMatch(hud?.difficulty ?? 'standard')}
                  className="pointer-events-auto px-8 py-3 rounded-md bg-[#e5a93c] text-[#171410] font-display text-xl font-bold tracking-wide hover:bg-[#f0b94f] disabled:opacity-50 disabled:cursor-wait transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {hud?.modelLoaded ? 'Play Match' : 'Loading Squads...'}
                </button>
                {hud?.modelError && (
                  <span className="text-xs text-[#f0d8a8]/80">{hud.modelError}</span>
                )}
              </div>
            </div>

            <div className="text-xs text-[#e6dfd1]/75 font-mono leading-relaxed">
              <div>WASD Move · Shift Sprint · Ctrl Crouch · Space Jump</div>
              <div>Mouse Aim &amp; Shoot · Right-Click Aim · R Reload</div>
              <div>1 / 2 / 3 Weapons · Z / X / C Squad Orders · Esc Pause</div>
            </div>
          </div>
        </div>
      )}

      {/* IN-GAME HUD */}
      {hud && hud.phase === 'playing' && (
        <div className="pointer-events-none absolute inset-0 z-20">
          {/* Top-Center Scoreboard */}
          <div className="absolute top-4 left-1/2 -translate-x-1/2 flex items-center gap-4 px-5 py-2 rounded-md bg-[#12110e]/82 border border-white/15">
            {/* Alpha Squad */}
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1" aria-label={`Alpha rounds won: ${hud.alphaRounds}`}>
                {Array.from({ length: MATCH_TARGET_ROUNDS }).map((_, i) => (
                  <span
                    key={i}
                    className={`w-2 h-2 rounded-xs ${
                      i < hud.alphaRounds ? 'bg-[#38bdf8]' : 'bg-white/20'
                    }`}
                  />
                ))}
              </div>
              <span className="font-display text-lg font-semibold text-[#7dd3fc] tracking-wide">
                Alpha
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums text-white min-w-[1.2ch] text-right">
                {hud.alphaAlive}
              </span>
            </div>

            <div className="h-6 w-px bg-white/15" />

            {/* Round & Timer */}
            <div className="flex flex-col items-center leading-tight min-w-[68px]">
              <span className="font-mono text-base font-semibold tabular-nums text-[#f7f3ea]">
                {formatTimer(hud.timeRemaining)}
              </span>
              <span className="text-[11px] text-[#cfc7b8] tabular-nums">
                Round {hud.roundNumber}
              </span>
            </div>

            <div className="h-6 w-px bg-white/15" />

            {/* Bravo Squad */}
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-lg font-semibold tabular-nums text-white min-w-[1.2ch]">
                {hud.bravoAlive}
              </span>
              <span className="font-display text-lg font-semibold text-[#f87171] tracking-wide">
                Bravo
              </span>
              <div className="flex items-center gap-1" aria-label={`Bravo rounds won: ${hud.bravoRounds}`}>
                {Array.from({ length: MATCH_TARGET_ROUNDS }).map((_, i) => (
                  <span
                    key={i}
                    className={`w-2 h-2 rounded-xs ${
                      i < hud.bravoRounds ? 'bg-[#ef4444]' : 'bg-white/20'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Top-Left: Kill Feed & Active Squad Order */}
          <div className="absolute top-4 left-4 flex flex-col gap-2 max-w-[270px]">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-md bg-[#12110e]/76 border border-white/12 text-xs text-[#e8e1d3]">
              <span className="text-[#9ccef0] font-medium">Order:</span>
              <span className="capitalize font-medium">{hud.squadOrder}</span>
              <span className="text-white/30" aria-hidden="true">·</span>
              <span className="font-mono text-[11px] text-[#e5a93c] tabular-nums">
                {hud.alphaInCover} in cover
              </span>
            </div>

            {hud.killFeed.length > 0 && (
              <div className="flex flex-col gap-1">
                {hud.killFeed.map((entry) => (
                  <div
                    key={entry.id}
                    className="feed-entry flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#12110e]/72 text-xs whitespace-nowrap"
                  >
                    <span
                      className={
                        entry.killerTeam === 'alpha' ? 'text-[#7dd3fc] font-medium' : 'text-[#fca5a5] font-medium'
                      }
                    >
                      {entry.killer}
                    </span>
                    <span className="text-[#a89f8d] font-mono text-[10px]">
                      {entry.headshot ? 'HS' : entry.weapon}
                    </span>
                    <span
                      className={
                        entry.victimTeam === 'alpha' ? 'text-[#7dd3fc]' : 'text-[#fca5a5]'
                      }
                    >
                      {entry.victim}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Top-Right: Tactical Minimap Radar + Mute & Touch XY Toggle */}
          <div className="absolute top-4 right-4 flex flex-col items-end gap-2">
            <div className="rounded-md overflow-hidden border border-white/20 bg-[#12110e]/85">
              <canvas ref={radarRef} width={132} height={156} className="block w-[132px] h-[156px]" />
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTouchControlsEnabled((v) => !v)}
                className={`pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] cursor-pointer whitespace-nowrap ${
                  touchControlsEnabled
                    ? 'bg-[#e5a93c] text-[#171410] border-[#f0c869] font-semibold'
                    : 'bg-[#12110e]/78 text-[#e6dfd1] border-white/15 hover:bg-[#24211b]'
                }`}
                aria-label="Toggle mobile XY touch controls"
              >
                <Gamepad2 className="w-3.5 h-3.5" />
                <span>{touchControlsEnabled ? 'XY On' : 'Touch'}</span>
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#12110e]/78 border border-white/15 text-[11px] text-[#e6dfd1] hover:bg-[#24211b] cursor-pointer"
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
              >
                {hud.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{hud.muted ? 'Muted' : 'Sound'}</span>
              </button>
            </div>
          </div>

          {/* Center Dynamic Crosshair & Hitmarker */}
          {hud.playerAlive && !isScoped && (
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
              <div className="relative w-0 h-0">
                <span
                  className="absolute w-2.5 h-[2px] bg-[#f7f3ea]/90 shadow"
                  style={{ right: `${hud.crosshairSpread}px`, top: '-1px' }}
                />
                <span
                  className="absolute w-2.5 h-[2px] bg-[#f7f3ea]/90 shadow"
                  style={{ left: `${hud.crosshairSpread}px`, top: '-1px' }}
                />
                <span
                  className="absolute h-2.5 w-[2px] bg-[#f7f3ea]/90 shadow"
                  style={{ bottom: `${hud.crosshairSpread}px`, left: '-1px' }}
                />
                <span
                  className="absolute h-2.5 w-[2px] bg-[#f7f3ea]/90 shadow"
                  style={{ top: `${hud.crosshairSpread}px`, left: '-1px' }}
                />
                <span className="absolute w-[3px] h-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#e5a93c]" />
              </div>
            </div>
          )}

          {hud.hitmarkerSeq > 0 && (
            <div
              key={hud.hitmarkerSeq}
              className="hitmarker-animate pointer-events-none absolute top-1/2 left-1/2"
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

          {/* Pointer-lock / aiming prompt */}
          {hud.playerAlive && !hud.pointerLocked && !touchControlsEnabled && (
            <div className="absolute top-[60%] left-1/2 -translate-x-1/2 px-3 py-1 rounded bg-[#12110e]/78 border border-white/15 text-xs text-[#e8e1d3]/90 whitespace-nowrap">
              Click canvas to lock aim (or drag mouse)
            </div>
          )}

          {/* Mobile / Touch XY Controls & Shoot Button */}
          {hud.playerAlive && touchControlsEnabled && (
            <MobileControls
              engine={engineRef.current}
              adsActive={hud.ads}
              crouching={hud.crouching}
              invertY={hud.invertY}
            />
          )}

          {/* Spectating Bar when player is eliminated */}
          {!hud.playerAlive && (
            <div className="absolute bottom-20 left-1/2 -translate-x-1/2 flex items-center gap-4 px-5 py-2.5 rounded-md bg-[#12110e]/88 border border-white/20">
              <div className="text-sm text-[#f0eae0]">
                Down · Watching{' '}
                <span className="text-[#7dd3fc] font-medium">
                  {hud.spectateName ?? 'Squad'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => engineRef.current?.skipSpectateRound()}
                className="pointer-events-auto px-3 py-1 text-xs font-medium rounded bg-[#e5a93c] text-[#171410] hover:bg-[#f0b94f] cursor-pointer whitespace-nowrap"
              >
                Finish Round
              </button>
            </div>
          )}

          {/* Bottom-Left: Health & Armor */}
          {hud.playerAlive && (
            <div className="absolute bottom-5 left-5 flex flex-col gap-1.5 min-w-[210px] px-4 py-3 rounded-md bg-[#12110e]/82 border border-white/15">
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
            </div>
          )}

          {/* Bottom-Right: Active Weapon & Ammo */}
          {hud.playerAlive && (
            <div className="absolute bottom-5 right-5 flex flex-col items-end gap-2 px-4 py-3 rounded-md bg-[#12110e]/82 border border-white/15 min-w-[210px]">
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
          )}

          {/* Bottom-Center: Compact Squad Orders Bar */}
          {hud.playerAlive && (
            <div className="absolute bottom-5 left-1/2 -translate-x-1/2 hidden md:flex items-center gap-1 p-1 rounded-md bg-[#12110e]/78 border border-white/12">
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
          )}
        </div>
      )}

      {/* PAUSE OVERLAY */}
      {hud?.phase === 'paused' && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0f0e0c]/75">
          <div className="w-[340px] max-w-[90vw] p-6 rounded-md bg-[#1a1814] border border-white/15 flex flex-col gap-5">
            <div>
              <h2 className="font-display text-4xl font-bold text-[#f7f3ea] leading-none">
                Paused
              </h2>
              <p className="mt-1 text-xs text-[#bfb6a4] font-mono tabular-nums">
                Round {hud.roundNumber} · Alpha {hud.alphaRounds} – {hud.bravoRounds} Bravo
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
                onClick={() => engineRef.current?.returnToTitle()}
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
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0f0e0c]/78">
          <div className="w-[420px] max-w-[92vw] p-7 rounded-md bg-[#1a1814] border border-white/15 flex flex-col gap-5">
            <div>
              <p className="text-xs text-[#bfb6a4] font-mono tabular-nums">
                {hud.phase === 'matchEnd'
                  ? `Final Score · Alpha ${hud.alphaRounds} – ${hud.bravoRounds} Bravo`
                  : `Round ${hud.roundSummary.roundNumber} Complete`}
              </p>
              <h2
                className={`mt-1 font-display text-5xl font-bold leading-none ${
                  hud.roundSummary.winner === 'alpha' ? 'text-[#7dd3fc]' : 'text-[#f87171]'
                }`}
              >
                {hud.phase === 'matchEnd'
                  ? hud.alphaRounds > hud.bravoRounds
                    ? 'Victory'
                    : 'Defeat'
                  : hud.roundSummary.winner === 'alpha'
                    ? 'Round Won'
                    : 'Round Lost'}
              </h2>
              <p className="mt-1.5 text-sm text-[#d9d2c4]">{hud.roundSummary.reason}</p>
            </div>

            <div className="grid grid-cols-3 gap-3 py-3 border-y border-white/12 font-mono tabular-nums">
              <div>
                <div className="text-[11px] text-[#9e9585]">Eliminations</div>
                <div className="text-2xl font-semibold text-white">{hud.stats.eliminations}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#9e9585]">Headshots</div>
                <div className="text-2xl font-semibold text-[#e5a93c]">{hud.stats.headshots}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#9e9585]">Accuracy</div>
                <div className="text-2xl font-semibold text-white">{accuracyPct}%</div>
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
                onClick={() => engineRef.current?.returnToTitle()}
                className="px-4 py-2.5 rounded border border-white/15 text-[#d9d2c4] font-medium text-sm hover:bg-white/10 cursor-pointer whitespace-nowrap"
              >
                Menu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
