import { useRef, useState } from 'react';
import { Bomb, Crosshair, Plus, RotateCw } from 'lucide-react';
import type { StrikeSixEngine } from '../game/engine';

interface MobileControlsProps {
  engine: StrikeSixEngine | null;
  adsActive: boolean;
  crouching: boolean;
  invertY: boolean;
  grenades: number;
  medkits: number;
  hp: number;
  maxHp: number;
}

const PAD_RADIUS = 38;

export function MobileControls({
  engine,
  adsActive,
  crouching,
  invertY,
  grenades,
  medkits,
  hp,
  maxHp,
}: MobileControlsProps) {
  const [xyMode, setXyMode] = useState<'move' | 'aim'>('move');
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [shooting, setShooting] = useState(false);

  const stickPointerId = useRef<number | null>(null);
  const stickCenter = useRef({ x: 0, y: 0 });
  const lastStickPos = useRef({ x: 0, y: 0 });

  const lookPointerId = useRef<number | null>(null);
  const lastLookPos = useRef({ x: 0, y: 0 });

  const shootPointerId = useRef<number | null>(null);
  const lastShootPos = useRef({ x: 0, y: 0 });

  const onStickDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointerId.current !== null) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    stickPointerId.current = e.pointerId;
    stickCenter.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    lastStickPos.current = { x: e.clientX, y: e.clientY };
    updateStick(e.clientX, e.clientY);
  };

  const updateStick = (clientX: number, clientY: number) => {
    const rawDx = clientX - stickCenter.current.x;
    const rawDy = clientY - stickCenter.current.y;
    const dist = Math.hypot(rawDx, rawDy);
    const clamped = Math.min(PAD_RADIUS, dist);
    const angle = Math.atan2(rawDy, rawDx);
    const nx = dist > 0.01 ? (Math.cos(angle) * clamped) / PAD_RADIUS : 0;
    const ny = dist > 0.01 ? (Math.sin(angle) * clamped) / PAD_RADIUS : 0;

    setKnob({ x: nx * PAD_RADIUS, y: ny * PAD_RADIUS });

    if (xyMode === 'move') {
      engine?.setTouchMove(nx, -ny);
    } else {
      const ddx = clientX - lastStickPos.current.x;
      const ddy = clientY - lastStickPos.current.y;
      lastStickPos.current = { x: clientX, y: clientY };
      engine?.addTouchAimDelta(ddx * 1.15, ddy * 1.15);
    }
  };

  const onStickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    updateStick(e.clientX, e.clientY);
  };

  const onStickUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    stickPointerId.current = null;
    setKnob({ x: 0, y: 0 });
    if (xyMode === 'move') {
      engine?.setTouchMove(0, 0);
    }
  };

  const toggleXyMode = () => {
    const next = xyMode === 'move' ? 'aim' : 'move';
    setXyMode(next);
    setKnob({ x: 0, y: 0 });
    engine?.setTouchMove(0, 0);
  };

  const onLookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== null) return;
    if (e.pointerId === stickPointerId.current || e.pointerId === shootPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    lookPointerId.current = e.pointerId;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
  };

  const onLookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    const dx = e.clientX - lastLookPos.current.x;
    const dy = e.clientY - lastLookPos.current.y;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
    engine?.addTouchAimDelta(dx, dy);
  };

  const onLookUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId) return;
    lookPointerId.current = null;
  };

  const onShootDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (shootPointerId.current !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    shootPointerId.current = e.pointerId;
    lastShootPos.current = { x: e.clientX, y: e.clientY };
    setShooting(true);
    engine?.setTouchFiring(true);
  };

  const onShootMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (shootPointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    const dx = e.clientX - lastShootPos.current.x;
    const dy = e.clientY - lastShootPos.current.y;
    lastShootPos.current = { x: e.clientX, y: e.clientY };
    // Let dragging while holding shoot smoothly rotate aim if no second finger is driving the right look zone
    if (lookPointerId.current === null && (dx !== 0 || dy !== 0)) {
      engine?.addTouchAimDelta(dx, dy);
    }
  };

  const onShootUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (shootPointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    shootPointerId.current = null;
    setShooting(false);
    engine?.setTouchFiring(false);
  };

  const canHeal = medkits > 0 && hp < maxHp;

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* Full right-half touch-look zone supporting simultaneous multi-touch aim while holding shoot */}
      <div
        className="pointer-events-auto absolute top-14 right-0 bottom-12 left-[28%] z-0 touch-none"
        onPointerDown={onLookDown}
        onPointerMove={onLookMove}
        onPointerUp={onLookUp}
        onPointerCancel={onLookUp}
        onLostPointerCapture={onLookUp}
        aria-label="Touch aim area"
      />

      {/* Bottom-Left: Bigger XY Toggle + Larger Left Shoot + Enlarged Virtual XY Thumbstick + Crouch */}
      <div
        className="pointer-events-auto absolute z-20 flex flex-col items-start gap-2"
        style={{
          left: 'max(0.6rem, env(safe-area-inset-left))',
          bottom: 'calc(3.4rem + env(safe-area-inset-bottom))',
        }}
      >
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              toggleXyMode();
            }}
            className={`h-10 px-3.5 rounded-md border-2 text-xs font-mono font-bold leading-none transition-colors cursor-pointer touch-none whitespace-nowrap shrink-0 ${
              xyMode === 'move'
                ? 'bg-[#38bdf8] text-[#0c1a24] border-[#bae6fd]'
                : 'bg-[#e5a93c] text-[#171410] border-[#fde68a]'
            }`}
            aria-label="Toggle XY movement or aim mode"
          >
            XY · {xyMode === 'move' ? 'Move' : 'Aim'}
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              engine?.toggleInvertY();
            }}
            className={`h-8 px-2 rounded border text-[10px] font-mono leading-none transition-colors cursor-pointer touch-none whitespace-nowrap shrink-0 ${
              invertY
                ? 'bg-[#e5a93c] text-[#171410] border-[#f0c869]'
                : 'bg-[#12110e]/82 text-[#e6dfd1] border-white/25'
            }`}
          >
            {invertY ? 'Y-Inv' : 'Y-Std'}
          </button>
        </div>

        <div className="flex items-end gap-2">
          <div className="flex flex-col items-center gap-2">
            {/* Left fire trigger — hold with left thumb and drag right screen to aim & shoot */}
            <button
              type="button"
              onPointerDown={onShootDown}
              onPointerMove={onShootMove}
              onPointerUp={onShootUp}
              onPointerCancel={onShootUp}
              onLostPointerCapture={onShootUp}
              onContextMenu={(e) => e.preventDefault()}
              className={`w-14 h-14 rounded-full border-2 flex items-center justify-center touch-none select-none cursor-pointer transition-transform ${
                shooting
                  ? 'scale-95 bg-[#ef4444] border-[#fca5a5] text-white'
                  : 'bg-[#b91c1c]/80 border-[#f87171]/80 text-[#fff5f5]'
              }`}
              aria-label="Left shoot button"
            >
              <Crosshair className="w-6 h-6" />
            </button>

            <div
              className="relative w-[114px] h-[114px] rounded-full border-2 border-white/30 bg-[#12110e]/68 touch-none flex items-center justify-center"
              onPointerDown={onStickDown}
              onPointerMove={onStickMove}
              onPointerUp={onStickUp}
              onPointerCancel={onStickUp}
              onLostPointerCapture={onStickUp}
              aria-label={xyMode === 'move' ? 'XY movement joystick' : 'XY aim joystick'}
            >
              <div className="pointer-events-none absolute w-[78px] h-px bg-white/15" />
              <div className="pointer-events-none absolute h-[78px] w-px bg-white/15" />
              <span className="pointer-events-none absolute top-1.5 text-[9px] font-mono text-white/55 leading-none">
                Y+
              </span>
              <span className="pointer-events-none absolute bottom-1.5 text-[9px] font-mono text-white/55 leading-none">
                Y-
              </span>
              <span className="pointer-events-none absolute left-1.5 text-[9px] font-mono text-white/55 leading-none">
                X-
              </span>
              <span className="pointer-events-none absolute right-1.5 text-[9px] font-mono text-white/55 leading-none">
                X+
              </span>

              <div
                className={`pointer-events-none w-11 h-11 rounded-full border-2 ${
                  xyMode === 'move'
                    ? 'bg-[#38bdf8]/48 border-[#7dd3fc]'
                    : 'bg-[#e5a93c]/48 border-[#f0c869]'
                }`}
                style={{
                  transform: `translate(${knob.x}px, ${knob.y}px)`,
                }}
              />
            </div>
          </div>

          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              engine?.setTouchCrouch(!crouching);
            }}
            className={`w-10 h-10 rounded-full border text-[11px] font-mono font-bold touch-none cursor-pointer whitespace-nowrap flex items-center justify-center ${
              crouching
                ? 'bg-[#38bdf8] text-[#0c1a24] border-[#7dd3fc]'
                : 'bg-[#12110e]/82 text-[#f5f2eb] border-white/25'
            }`}
            aria-label="Toggle crouch"
          >
            Cr
          </button>
        </div>
      </div>

      {/* Bottom-Right: Grenade, Medkit, Larger Shoot Shifted Left, Aim, Jump & Reload */}
      <div
        className="pointer-events-auto absolute z-20 flex flex-col items-end gap-2"
        style={{
          right: 'max(0.75rem, env(safe-area-inset-right))',
          bottom: 'calc(3.4rem + env(safe-area-inset-bottom))',
        }}
      >
        {/* Tactical Utilities Row: Grenade & Medkit */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={grenades <= 0}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              engine?.triggerThrowGrenade();
            }}
            className={`relative w-11 h-11 rounded-full border flex items-center justify-center touch-none cursor-pointer ${
              grenades > 0
                ? 'bg-[#12110e]/84 border-[#e5a93c]/70 text-[#fde68a] active:bg-white/20'
                : 'bg-[#12110e]/50 border-white/15 text-white/35 cursor-not-allowed'
            }`}
            aria-label="Throw frag grenade"
          >
            <Bomb className="w-4 h-4" />
            <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[#e5a93c] text-[#171410] text-[9px] font-mono font-bold flex items-center justify-center">
              {grenades}
            </span>
          </button>

          <button
            type="button"
            disabled={!canHeal}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              engine?.triggerUseMedkit();
            }}
            className={`relative w-11 h-11 rounded-full border flex items-center justify-center touch-none cursor-pointer ${
              canHeal
                ? 'bg-[#12110e]/84 border-[#34d399]/75 text-[#6ee7b7] active:bg-white/20'
                : 'bg-[#12110e]/50 border-white/15 text-white/35 cursor-not-allowed'
            }`}
            aria-label="Use medkit"
          >
            <Plus className="w-5 h-5 stroke-[2.6]" />
            <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-[#34d399] text-[#0b1b15] text-[9px] font-mono font-bold flex items-center justify-center">
              {medkits}
            </span>
          </button>
        </div>

        {/* Combat Actions: Enlarged Shoot positioned further left + Aim/Jump/Reload */}
        <div className="flex items-end gap-2">
          <button
            type="button"
            onPointerDown={onShootDown}
            onPointerMove={onShootMove}
            onPointerUp={onShootUp}
            onPointerCancel={onShootUp}
            onLostPointerCapture={onShootUp}
            onContextMenu={(e) => e.preventDefault()}
            className={`w-[96px] h-[96px] rounded-full border-2 flex flex-col items-center justify-center gap-0.5 touch-none select-none cursor-pointer transition-transform ${
              shooting
                ? 'scale-95 bg-[#ef4444] border-[#fca5a5] text-white'
                : 'bg-[#b91c1c]/88 border-[#f87171] text-[#fff5f5]'
            }`}
            aria-label="Shoot weapon"
          >
            <Crosshair className="w-8 h-8" />
            <span className="font-display text-xs font-bold tracking-wider uppercase leading-none">
              Shoot
            </span>
          </button>

          <div className="flex flex-col items-end gap-1.5">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  engine?.setTouchAds(!adsActive);
                }}
                className={`h-8 px-2 rounded-md border text-[11px] font-mono font-semibold touch-none cursor-pointer whitespace-nowrap shrink-0 ${
                  adsActive
                    ? 'bg-[#e5a93c] text-[#171410] border-[#f0c869]'
                    : 'bg-[#12110e]/82 text-[#f5f2eb] border-white/25'
                }`}
              >
                Aim
              </button>
              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  engine?.triggerTouchJump();
                }}
                className="h-8 px-2 rounded-md border border-white/25 bg-[#12110e]/82 text-[11px] font-mono font-semibold text-[#f5f2eb] active:bg-white/25 touch-none cursor-pointer whitespace-nowrap shrink-0"
              >
                Jump
              </button>
            </div>
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                engine?.triggerTouchReload();
              }}
              className="w-11 h-11 rounded-full border border-white/25 bg-[#12110e]/84 text-[#f5f2eb] active:bg-white/25 touch-none cursor-pointer flex items-center justify-center"
              aria-label="Reload weapon"
            >
              <RotateCw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
