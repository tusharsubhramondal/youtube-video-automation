import React from 'react';
import { CartoonEffects } from './types';

interface CartoonAtmosphereSvgProps {
  effects?: CartoonEffects;
  width: number;
  height: number;
  frame: number;
}

/**
 * Animated atmospheric overlays:
 * - darkNight: deep midnight tint, twinkling stars, moon
 * - fog (কুয়াশা): drifting translucent mist layers
 * - smoke (ধোঁয়া): rising soft smoke wisps
 * - fire (আগুন): flickering flames & rising glowing embers
 */
export const CartoonAtmosphereSvg: React.FC<CartoonAtmosphereSvgProps> = ({
  effects,
  width,
  height,
  frame,
}) => {
  if (!effects) return null;
  const { fog, smoke, darkNight, fire } = effects;
  if (!fog && !smoke && !darkNight && !fire) return null;

  const fogDrift1 = Math.sin(frame * 0.025) * 90;
  const fogDrift2 = Math.cos(frame * 0.018) * 110;
  const fireFlicker = 0.88 + Math.sin(frame * 0.45) * 0.12;

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 1920 1080"
      preserveAspectRatio="xMidYMid slice"
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 15 }}
    >
      <defs>
        <radialGradient id="fire-glow" cx="50%" cy="85%" r="45%">
          <stop offset="0%" stopColor="#FB923C" stopOpacity="0.45" />
          <stop offset="55%" stopColor="#EA580C" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#EA580C" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fog-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0" />
          <stop offset="60%" stopColor="#E2E8F0" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#CBD5E1" stopOpacity="0.52" />
        </linearGradient>
      </defs>

      {/* DARK NIGHT (গভীর রাত) */}
      {darkNight && (
        <g id="fx-dark-night">
          <rect x="0" y="0" width="1920" height="1080" fill="#020617" opacity="0.54" />
          {/* Twinkling Stars */}
          {[
            [220, 120],
            [440, 85],
            [680, 150],
            [890, 70],
            [1150, 130],
            [1380, 90],
            [1680, 160],
            [310, 220],
            [1540, 230],
          ].map(([sx, sy], i) => {
            const tw = 0.4 + Math.abs(Math.sin(frame * 0.08 + i * 1.3)) * 0.6;
            return <circle key={i} cx={sx} cy={sy} r={3 + (i % 2)} fill="#F8FAFC" opacity={tw} />;
          })}
          {/* Moon */}
          <circle cx="1580" cy="170" r="64" fill="#F1F5F9" opacity="0.88" />
          <circle cx="1605" cy="155" r="56" fill="#020617" opacity="0.72" />
        </g>
      )}

      {/* SMOKE (ধোঁয়া) */}
      {smoke && (
        <g id="fx-smoke" opacity="0.45">
          {[0, 1, 2, 3, 4].map((i) => {
            const cycle = ((frame * 2.2 + i * 55) % 280) / 280; // 0..1
            const y = 860 - cycle * 520;
            const x = 340 + i * 280 + Math.sin(frame * 0.05 + i) * 35;
            const r = 45 + cycle * 95;
            const op = (1 - cycle) * 0.65;
            return (
              <ellipse
                key={i}
                cx={x}
                cy={y}
                rx={r * 1.35}
                ry={r * 0.75}
                fill="#94A3B8"
                opacity={op}
              />
            );
          })}
        </g>
      )}

      {/* FOG / KUASA (কুয়াশা) */}
      {fog && (
        <g id="fx-fog">
          <rect x="0" y="380" width="1920" height="700" fill="url(#fog-grad)" />
          <g transform={`translate(${fogDrift1}, 0)`} opacity="0.34">
            <ellipse cx="360" cy="760" rx="460" ry="95" fill="#F1F5F9" />
            <ellipse cx="1050" cy="820" rx="540" ry="110" fill="#E2E8F0" />
            <ellipse cx="1660" cy="750" rx="420" ry="90" fill="#F1F5F9" />
          </g>
          <g transform={`translate(${fogDrift2}, 0)`} opacity="0.28">
            <ellipse cx="580" cy="910" rx="520" ry="105" fill="#CBD5E1" />
            <ellipse cx="1360" cy="930" rx="560" ry="115" fill="#E2E8F0" />
          </g>
        </g>
      )}

      {/* FIRE (আগুন) */}
      {fire && (
        <g id="fx-fire">
          <rect x="0" y="0" width="1920" height="1080" fill="url(#fire-glow)" opacity={fireFlicker} />
          {/* Campfire / Flames at bottom corners */}
          {[220, 1700].map((fx, idx) => (
            <g
              key={idx}
              transform={`translate(${fx}, 960) scale(${fireFlicker}, ${1 + (1 - fireFlicker) * 0.8})`}
            >
              <path
                d="M-55 20 C-60 -60, -10 -120, 0 -170 C18 -115, 62 -55, 55 20 Z"
                fill="#EA580C"
                opacity="0.9"
              />
              <path
                d="M-36 20 C-38 -40, -6 -85, 0 -125 C12 -80, 40 -35, 36 20 Z"
                fill="#F97316"
              />
              <path
                d="M-18 20 C-18 -20, -2 -52, 0 -78 C8 -48, 22 -18, 18 20 Z"
                fill="#FDE047"
              />
            </g>
          ))}
          {/* Rising glowing embers */}
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
            const cyc = ((frame * 3.5 + i * 37) % 240) / 240;
            const ex = (i % 2 === 0 ? 220 : 1700) + Math.sin(frame * 0.1 + i * 2) * 55;
            const ey = 920 - cyc * 460;
            return (
              <circle
                key={i}
                cx={ex}
                cy={ey}
                r={4 + (i % 3)}
                fill={i % 2 === 0 ? '#FDE047' : '#FB923C'}
                opacity={1 - cyc}
              />
            );
          })}
        </g>
      )}
    </svg>
  );
};
