import { useRef, useState } from 'react';
import { Crosshair } from 'lucide-react';
import type { StrikeSixEngine } from '../game/engine';

interface MobileControlsProps {
  engine: StrikeSixEngine | null;
  adsActive: boolean;
  crouching: boolean;
  invertY: boolean;
}

const PAD_RADIUS = 44;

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

  const onStickDown = (e: React.PointerEvent<HTMLDivElement>) => {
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
      // +X = right, -Y screen = forward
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

  // Full right-side drag-to-aim touch zone
  const onLookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== null) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    lookPointerId.current = e.pointerId;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
  };

  const onLookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId) return;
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
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setShooting(true);
    engine?.setTouchFiring(true);
  };

  const onShootUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setShooting(false);
    engine?.setTouchFiring(false);
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-30">
      {/* Right-side invisible touch-look drag area */}
      <div
        className="pointer-events-auto absolute top-24 right-0 bottom-24 left-[42%] touch-none"
        onPointerDown={onLookDown}
        onPointerMove={onLookMove}
        onPointerUp={onLookUp}
        onPointerCancel={onLookUp}
        aria-label="Touch aim area"
      />

      {/* Bottom-Left: XY Control Toggle + Virtual XY Thumbstick */}
      <div className="pointer-events-auto fixed bottom-24 left-4 flex flex-col items-start gap-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleXyMode}
            className={`min-h-[38px] px-3 py-1.5 rounded-md border text-xs font-mono font-semibold transition-colors cursor-pointer touch-none whitespace-nowrap ${
              xyMode === 'move'
                ? 'bg-[#38bdf8] text-[#0c1a24] border-[#7dd3fc]'
                : 'bg-[#e5a93c] text-[#171410] border-[#f0c869]'
            }`}
          >
            XY: {xyMode === 'move' ? 'Move' : 'Aim'}
          </button>
          <button
            type="button"
            onClick={() => engine?.toggleInvertY()}
            className={`min-h-[38px] px-2.5 py-1.5 rounded-md border text-xs font-mono transition-colors cursor-pointer touch-none whitespace-nowrap ${
              invertY
                ? 'bg-[#e5a93c]/90 text-[#171410] border-[#f0c869]'
                : 'bg-[#12110e]/82 text-[#e6dfd1] border-white/20'
            }`}
          >
            {invertY ? 'Y-Inv' : 'Y-Std'}
          </button>
        </div>

        <div
          className="relative w-[124px] h-[124px] rounded-full border border-white/25 bg-[#12110e]/68 touch-none flex items-center justify-center"
          onPointerDown={onStickDown}
          onPointerMove={onStickMove}
          onPointerUp={onStickUp}
          onPointerCancel={onStickUp}
          aria-label={xyMode === 'move' ? 'XY movement joystick' : 'XY aim joystick'}
        >
          {/* Subtle X / Y guide crosshairs */}
          <div className="pointer-events-none absolute w-[88px] h-px bg-white/15" />
          <div className="pointer-events-none absolute h-[88px] w-px bg-white/15" />
          <span className="pointer-events-none absolute top-1.5 text-[10px] font-mono text-white/55">
            Y+
          </span>
          <span className="pointer-events-none absolute bottom-1.5 text-[10px] font-mono text-white/55">
            Y-
          </span>
          <span className="pointer-events-none absolute left-2 text-[10px] font-mono text-white/55">
            X-
          </span>
          <span className="pointer-events-none absolute right-2 text-[10px] font-mono text-white/55">
            X+
          </span>

          {/* Thumb Nub */}
          <div
            className={`pointer-events-none w-12 h-12 rounded-full border-2 shadow-lg transition-colors ${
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

      {/* Bottom-Right: Dedicated Shooting Button + Tactical Action Buttons */}
      <div className="pointer-events-auto fixed bottom-24 right-4 flex items-end gap-3">
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => engine?.triggerTouchReload()}
            className="min-w-[54px] min-h-[44px] px-3 rounded-md border border-white/25 bg-[#12110e]/80 text-xs font-mono font-semibold text-[#f5f2eb] active:bg-white/25 touch-none cursor-pointer"
          >
            R
          </button>
          <button
            type="button"
            onClick={() => engine?.setTouchCrouch(!crouching)}
            className={`min-w-[54px] min-h-[44px] px-2.5 rounded-md border text-[11px] font-mono font-semibold touch-none cursor-pointer ${
              crouching
                ? 'bg-[#38bdf8] text-[#0c1a24] border-[#7dd3fc]'
                : 'bg-[#12110e]/80 text-[#f5f2eb] border-white/25'
            }`}
          >
            Crouch
          </button>
        </div>

        <div className="flex flex-col items-center gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => engine?.setTouchAds(!adsActive)}
              className={`min-w-[56px] min-h-[44px] px-2.5 rounded-md border text-xs font-mono font-semibold touch-none cursor-pointer ${
                adsActive
                  ? 'bg-[#e5a93c] text-[#171410] border-[#f0c869]'
                  : 'bg-[#12110e]/80 text-[#f5f2eb] border-white/25'
              }`}
            >
              Aim
            </button>
            <button
              type="button"
              onClick={() => engine?.triggerTouchJump()}
              className="min-w-[56px] min-h-[44px] px-2.5 rounded-md border border-white/25 bg-[#12110e]/80 text-xs font-mono font-semibold text-[#f5f2eb] active:bg-white/25 touch-none cursor-pointer"
            >
              Jump
            </button>
          </div>

          {/* Primary Shooting Button */}
          <button
            type="button"
            onPointerDown={onShootDown}
            onPointerUp={onShootUp}
            onPointerCancel={onShootUp}
            onContextMenu={(e) => e.preventDefault()}
            className={`w-[84px] h-[84px] rounded-full border-2 flex flex-col items-center justify-center gap-0.5 touch-none select-none cursor-pointer transition-transform ${
              shooting
                ? 'scale-95 bg-[#ef4444] border-[#fca5a5] text-white'
                : 'bg-[#b91c1c]/88 border-[#f87171] text-[#fff5f5]'
            }`}
            aria-label="Shoot weapon"
          >
            <Crosshair className="w-7 h-7" />
            <span className="font-display text-sm font-bold tracking-wider uppercase leading-none">
              Shoot
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
