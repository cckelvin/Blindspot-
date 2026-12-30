import { useRef, useState } from 'react';
import { Crosshair } from 'lucide-react';
import type { StrikeSixEngine } from '../game/engine';

interface MobileControlsProps {
  engine: StrikeSixEngine | null;
  adsActive: boolean;
  crouching: boolean;
  invertY: boolean;
}

const PAD_RADIUS = 30;

export function MobileControls({
  engine,
  adsActive,
  crouching,
  invertY,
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
    setShooting(true);
    engine?.setTouchFiring(true);
  };

  const onShootUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (shootPointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    shootPointerId.current = null;
    setShooting(false);
    engine?.setTouchFiring(false);
  };

  return (
    <div className="pointer-events-none absolute inset-0 select-none">
      {/* Right-side invisible touch-look drag area behind HUD controls */}
      <div
        className="pointer-events-auto absolute top-16 right-0 bottom-14 left-[36%] z-0 touch-none"
        onPointerDown={onLookDown}
        onPointerMove={onLookMove}
        onPointerUp={onLookUp}
        onPointerCancel={onLookUp}
        aria-label="Touch aim area"
      />

      {/* Bottom-Left: Compact XY Toggle + Virtual XY Thumbstick */}
      <div
        className="pointer-events-auto absolute z-20 flex flex-col items-start gap-1.5"
        style={{
          left: 'max(0.5rem, env(safe-area-inset-left))',
          bottom: 'calc(3.25rem + env(safe-area-inset-bottom))',
        }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              toggleXyMode();
            }}
            className={`h-7 px-2 rounded border text-[10px] font-mono font-semibold leading-none transition-colors cursor-pointer touch-none whitespace-nowrap shrink-0 ${
              xyMode === 'move'
                ? 'bg-[#38bdf8] text-[#0c1a24] border-[#7dd3fc]'
                : 'bg-[#e5a93c] text-[#171410] border-[#f0c869]'
            }`}
          >
            XY:{xyMode === 'move' ? 'Move' : 'Aim'}
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              engine?.toggleInvertY();
            }}
            className={`h-7 px-1.5 rounded border text-[10px] font-mono leading-none transition-colors cursor-pointer touch-none whitespace-nowrap shrink-0 ${
              invertY
                ? 'bg-[#e5a93c] text-[#171410] border-[#f0c869]'
                : 'bg-[#12110e]/82 text-[#e6dfd1] border-white/20'
            }`}
          >
            {invertY ? 'Y-Inv' : 'Y-Std'}
          </button>
        </div>

        <div
          className="relative w-[92px] h-[92px] rounded-full border border-white/25 bg-[#12110e]/64 touch-none flex items-center justify-center"
          onPointerDown={onStickDown}
          onPointerMove={onStickMove}
          onPointerUp={onStickUp}
          onPointerCancel={onStickUp}
          aria-label={xyMode === 'move' ? 'XY movement joystick' : 'XY aim joystick'}
        >
          <div className="pointer-events-none absolute w-[64px] h-px bg-white/15" />
          <div className="pointer-events-none absolute h-[64px] w-px bg-white/15" />
          <span className="pointer-events-none absolute top-1 text-[8px] font-mono text-white/50 leading-none">
            Y+
          </span>
          <span className="pointer-events-none absolute bottom-1 text-[8px] font-mono text-white/50 leading-none">
            Y-
          </span>
          <span className="pointer-events-none absolute left-1.5 text-[8px] font-mono text-white/50 leading-none">
            X-
          </span>
          <span className="pointer-events-none absolute right-1.5 text-[8px] font-mono text-white/50 leading-none">
            X+
          </span>

          <div
            className={`pointer-events-none w-9 h-9 rounded-full border-2 ${
              xyMode === 'move'
                ? 'bg-[#38bdf8]/45 border-[#7dd3fc]'
                : 'bg-[#e5a93c]/45 border-[#f0c869]'
            }`}
            style={{
              transform: `translate(${knob.x}px, ${knob.y}px)`,
            }}
          />
        </div>
      </div>

      {/* Bottom-Right: Compact Shoot Button + Tactical Mini-Buttons */}
      <div
        className="pointer-events-auto absolute z-20 flex items-end gap-1.5"
        style={{
          right: 'max(0.5rem, env(safe-area-inset-right))',
          bottom: 'calc(3.25rem + env(safe-area-inset-bottom))',
        }}
      >
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              engine?.triggerTouchReload();
            }}
            className="w-10 h-7 rounded border border-white/25 bg-[#12110e]/80 text-[10px] font-mono font-semibold text-[#f5f2eb] active:bg-white/25 touch-none cursor-pointer whitespace-nowrap"
            aria-label="Reload"
          >
            R
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              engine?.setTouchCrouch(!crouching);
            }}
            className={`w-10 h-7 rounded border text-[10px] font-mono font-semibold touch-none cursor-pointer whitespace-nowrap ${
              crouching
                ? 'bg-[#38bdf8] text-[#0c1a24] border-[#7dd3fc]'
                : 'bg-[#12110e]/80 text-[#f5f2eb] border-white/25'
            }`}
            aria-label="Toggle crouch"
          >
            Cr
          </button>
        </div>

        <div className="flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                engine?.setTouchAds(!adsActive);
              }}
              className={`h-7 px-2 rounded border text-[10px] font-mono font-semibold touch-none cursor-pointer whitespace-nowrap shrink-0 ${
                adsActive
                  ? 'bg-[#e5a93c] text-[#171410] border-[#f0c869]'
                  : 'bg-[#12110e]/80 text-[#f5f2eb] border-white/25'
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
              className="h-7 px-2 rounded border border-white/25 bg-[#12110e]/80 text-[10px] font-mono font-semibold text-[#f5f2eb] active:bg-white/25 touch-none cursor-pointer whitespace-nowrap shrink-0"
            >
              Jump
            </button>
          </div>

          <button
            type="button"
            onPointerDown={onShootDown}
            onPointerUp={onShootUp}
            onPointerCancel={onShootUp}
            onContextMenu={(e) => e.preventDefault()}
            className={`w-[58px] h-[58px] rounded-full border-2 flex flex-col items-center justify-center gap-0.5 touch-none select-none cursor-pointer transition-transform ${
              shooting
                ? 'scale-95 bg-[#ef4444] border-[#fca5a5] text-white'
                : 'bg-[#b91c1c]/88 border-[#f87171] text-[#fff5f5]'
            }`}
            aria-label="Shoot weapon"
          >
            <Crosshair className="w-5 h-5" />
            <span className="font-display text-[10px] font-bold tracking-wider uppercase leading-none">
              Shoot
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
