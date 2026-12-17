import React from 'react';
import { getGamepadLabels, type GamepadProfile } from '../game/gamepad';
import type { WeaponId } from '../game/types';
import { WEAPON_WHEEL_SLOTS } from '../game/weapons';

interface WeaponWheelProps {
  open: boolean;
  selectedWeapon: WeaponId;
  pointerDx: number;
  pointerDy: number;
  pistolAmmo: number;
  pistolMagSize: number;
  gamepadConnected?: boolean;
  gamepadProfile?: GamepadProfile;
  pcWheelKeyLabel?: string;
  gpWheelLabel?: string;
}

export const WeaponWheel: React.FC<WeaponWheelProps> = React.memo(({
  open,
  selectedWeapon,
  pointerDx,
  pointerDy,
  pistolAmmo,
  pistolMagSize,
  gamepadConnected,
  gamepadProfile = 'xbox',
  pcWheelKeyLabel = 'Tab',
  gpWheelLabel,
}) => {
  if (!open) return null;

  const gpLabels = gamepadConnected ? getGamepadLabels(gamepadProfile) : null;
  const activeMeta =
    WEAPON_WHEEL_SLOTS.find((s) => s.id === selectedWeapon) ?? WEAPON_WHEEL_SLOTS[0];

  // Keep cursor dot riding smoothly along the central hub ring (never overlapping sector text)
  const mag = Math.hypot(pointerDx, pointerDy);
  const dotRadius = mag > 4 ? Math.min(56, mag) : 0;
  const dotX = mag > 1 ? (pointerDx / mag) * dotRadius : 0;
  const dotY = mag > 1 ? (pointerDy / mag) * dotRadius : 0;

  const leftSelected = selectedWeapon === 'unarmed';
  const rightSelected = selectedWeapon === 'pistol';
  const resolvedGpLabel =
    gpWheelLabel ??
    (gamepadProfile === 'playstation' ? 'L1' : gamepadProfile === 'switch' ? 'L' : 'LB');

  return (
    <div
      data-testid="weapon-wheel"
      className="fixed inset-0 z-30 pointer-events-none flex items-center justify-center"
      style={{ backgroundColor: 'rgba(6, 9, 14, 0.34)' }}
    >
      <div className="relative w-[336px] h-[336px] flex items-center justify-center select-none">
        {/* Radial SVG ring sectors */}
        <svg viewBox="0 0 320 320" className="w-full h-full drop-shadow-2xl">
          {/* Outer subtle frame */}
          <circle
            cx="160"
            cy="160"
            r="146"
            fill="rgba(9, 13, 19, 0.86)"
            stroke="rgba(255, 255, 255, 0.14)"
            strokeWidth="1.5"
          />

          {/* Left Semicircle Sector: Unarmed */}
          <path
            d="M 157 22 A 138 138 0 0 0 157 298 L 157 216 A 56 56 0 0 1 157 104 Z"
            fill={leftSelected ? 'rgba(245, 158, 11, 0.24)' : 'rgba(18, 25, 36, 0.92)'}
            stroke={leftSelected ? '#f59e0b' : 'rgba(255, 255, 255, 0.16)'}
            strokeWidth={leftSelected ? '3' : '1.5'}
          />

          {/* Right Semicircle Sector: Pistol 9mm */}
          <path
            d="M 163 22 A 138 138 0 0 1 163 298 L 163 216 A 56 56 0 0 0 163 104 Z"
            fill={rightSelected ? 'rgba(245, 158, 11, 0.24)' : 'rgba(18, 25, 36, 0.92)'}
            stroke={rightSelected ? '#f59e0b' : 'rgba(255, 255, 255, 0.16)'}
            strokeWidth={rightSelected ? '3' : '1.5'}
          />

          {/* Center hub */}
          <circle
            cx="160"
            cy="160"
            r="56"
            fill="rgba(8, 12, 18, 0.96)"
            stroke="rgba(245, 158, 11, 0.55)"
            strokeWidth="2"
          />

          {/* Live directional pointer dot on hub ring */}
          {mag > 4 && (
            <circle
              cx={160 + dotX}
              cy={160 + dotY}
              r="5.5"
              fill="#fbbf24"
              stroke="#080c12"
              strokeWidth="2"
            />
          )}
        </svg>

        {/* Left slot icon & label (Unarmed) */}
        <div className="absolute left-6 top-1/2 -translate-y-1/2 w-[94px] flex flex-col items-center text-center gap-1.5">
          <svg viewBox="0 0 48 48" className={`w-10 h-10 ${leftSelected ? 'text-amber-400' : 'text-[#f4f1ea]/80'}`}>
            <path
              fill="currentColor"
              d="M15 21V11a2.5 2.5 0 0 1 5 0v8h1V9a2.5 2.5 0 0 1 5 0v10h1V11a2.5 2.5 0 0 1 5 0v9h1v-5a2.5 2.5 0 0 1 5 0v13.5c0 6.8-5.1 12.5-12 12.5h-2.5c-5.8 0-10.5-4.3-11.2-10l-1.2-9.5a2.4 2.4 0 0 1 4.7-.7L15 21z"
            />
          </svg>
          <span className={`text-[11px] font-extrabold uppercase tracking-wider ${leftSelected ? 'text-amber-300' : 'text-[#f4f1ea]/80'}`}>
            Sin arma
          </span>
        </div>

        {/* Right slot icon & label (Pistol 9mm) */}
        <div className="absolute right-6 top-1/2 -translate-y-1/2 w-[94px] flex flex-col items-center text-center gap-1.5">
          <svg viewBox="0 0 64 40" className={`w-12 h-8 ${rightSelected ? 'text-amber-400' : 'text-[#f4f1ea]/85'}`}>
            <path
              fill="currentColor"
              d="M8 10h44c1.6 0 2.8 1.2 2.8 2.7v5.6c0 1.4-1.2 2.6-2.7 2.6H34l-1.4 3.4c-.4 1-1.3 1.7-2.4 1.7H27l-3.4 10.6c-.4 1.2-1.5 2-2.8 2H13.5c-1.7 0-2.9-1.6-2.4-3.2L15 21H10c-1.1 0-2-.9-2-2v-7c0-1.1.9-2 2-2zm22 10.5h3.2l1-2.5h-3.1l-1.1 2.5z"
            />
          </svg>
          <span className={`text-[11px] font-extrabold uppercase tracking-wider ${rightSelected ? 'text-amber-300' : 'text-[#f4f1ea]/85'}`}>
            Pistola 9mm
          </span>
          <span className="font-mono-num text-[10px] font-bold text-amber-200/80">
            {pistolAmmo}/{pistolMagSize}
          </span>
        </div>

        {/* Center active weapon readout */}
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-16">
          <div className="text-[10px] font-bold uppercase tracking-widest text-amber-400">
            {activeMeta.name}
          </div>
          <div className="mt-0.5 text-[10px] text-[#f4f1ea]/65 leading-tight max-w-[92px]">
            {activeMeta.id === 'pistol' ? `${pistolAmmo}/${pistolMagSize} balas` : 'Manos libres'}
          </div>
        </div>

        {/* Bottom instruction hint */}
        <div
          className="absolute -bottom-9 left-1/2 -translate-x-1/2 whitespace-nowrap px-3 py-1 rounded-sm border border-white/15 text-[10px] font-bold uppercase tracking-wider text-[#f4f1ea]/85"
          style={{ backgroundColor: 'rgba(9, 13, 19, 0.92)' }}
        >
          {gpLabels
            ? `Suelta ${resolvedGpLabel} para equipar · Stick Der elegir`
            : `Mueve el Mouse para elegir · Suelta ${pcWheelKeyLabel} para equipar`}
        </div>
      </div>
    </div>
  );
});
