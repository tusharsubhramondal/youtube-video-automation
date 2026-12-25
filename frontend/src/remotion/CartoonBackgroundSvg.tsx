import React from 'react';
import { CartoonBackgroundTheme } from './types';

interface CartoonBackgroundSvgProps {
  theme: CartoonBackgroundTheme;
  width: number;
  height: number;
  frame: number;
}

/**
 * Layered flat-vector SVG background with explicit layers:
 * sky, buildings, shops, road, props.
 */
export const CartoonBackgroundSvg: React.FC<CartoonBackgroundSvgProps> = ({
  theme,
  width,
  height,
  frame,
}) => {
  const cloudShift = (frame * 0.35) % 400;

  const palettes: Record<
    CartoonBackgroundTheme,
    {
      skyTop: string;
      skyBottom: string;
      sunColor: string;
      bldg1: string;
      bldg2: string;
      bldg3: string;
      shopAwning: string;
      shopBody: string;
      road: string;
      sidewalk: string;
    }
  > = {
    'tea-stall': {
      skyTop: '#7DD3FC',
      skyBottom: '#FEF3C7',
      sunColor: '#FDE047',
      bldg1: '#FDBA74',
      bldg2: '#FCA5A5',
      bldg3: '#93C5FD',
      shopAwning: '#EA580C',
      shopBody: '#FEF08A',
      road: '#475569',
      sidewalk: '#CBD5E1',
    },
    neighborhood: {
      skyTop: '#60A5FA',
      skyBottom: '#DBEAFE',
      sunColor: '#FACC15',
      bldg1: '#A7F3D0',
      bldg2: '#FDE68A',
      bldg3: '#C4B5FD',
      shopAwning: '#0D9488',
      shopBody: '#F8FAFC',
      road: '#334155',
      sidewalk: '#E2E8F0',
    },
    'living-room': {
      skyTop: '#FEF3C7',
      skyBottom: '#FDE68A',
      sunColor: '#F59E0B',
      bldg1: '#FDBA74',
      bldg2: '#FED7AA',
      bldg3: '#FCD34D',
      shopAwning: '#B45309',
      shopBody: '#FFFBEB',
      road: '#92400E',
      sidewalk: '#D97706',
    },
    campus: {
      skyTop: '#38BDF8',
      skyBottom: '#E0F2FE',
      sunColor: '#FDE047',
      bldg1: '#FCA5A5',
      bldg2: '#FDBA74',
      bldg3: '#E2E8F0',
      shopAwning: '#2563EB',
      shopBody: '#F1F5F9',
      road: '#475569',
      sidewalk: '#CBD5E1',
    },
    park: {
      skyTop: '#38BDF8',
      skyBottom: '#BAE6FD',
      sunColor: '#FDE047',
      bldg1: '#86EFAC',
      bldg2: '#6EE7B7',
      bldg3: '#A7F3D0',
      shopAwning: '#16A34A',
      shopBody: '#DCFCE7',
      road: '#64748B',
      sidewalk: '#86EFAC',
    },
    'haunted-house': {
      skyTop: '#020617',
      skyBottom: '#1E1B4B',
      sunColor: '#E2E8F0',
      bldg1: '#1E293B',
      bldg2: '#0F172A',
      bldg3: '#312E81',
      shopAwning: '#4C1D95',
      shopBody: '#1E1B4B',
      road: '#0F172A',
      sidewalk: '#334155',
    },
    'dark-forest': {
      skyTop: '#090D16',
      skyBottom: '#132A2E',
      sunColor: '#CBD5E1',
      bldg1: '#0F2922',
      bldg2: '#064E3B',
      bldg3: '#1E293B',
      shopAwning: '#065F46',
      shopBody: '#0F172A',
      road: '#1E293B',
      sidewalk: '#064E3B',
    },
  };

  const p = palettes[theme] || palettes['tea-stall'];

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 1920 1080"
      preserveAspectRatio="xMidYMid slice"
      style={{ position: 'absolute', inset: 0 }}
    >
      <defs>
        <linearGradient id={`sky-grad-${theme}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={p.skyTop} />
          <stop offset="100%" stopColor={p.skyBottom} />
        </linearGradient>
      </defs>

      {/* LAYER 1: SKY */}
      <g id="layer-sky">
        <rect x="0" y="0" width="1920" height="820" fill={`url(#sky-grad-${theme})`} />
        <circle cx="1520" cy="180" r="78" fill={p.sunColor} opacity="0.92" />
        <g transform={`translate(${cloudShift - 180}, 0)`} opacity="0.88">
          <ellipse cx="320" cy="160" rx="95" ry="38" fill="#FFFFFF" />
          <ellipse cx="370" cy="145" rx="65" ry="34" fill="#FFFFFF" />
          <ellipse cx="960" cy="210" rx="115" ry="42" fill="#FFFFFF" />
          <ellipse cx="1020" cy="192" rx="72" ry="36" fill="#FFFFFF" />
          <ellipse cx="1640" cy="140" rx="85" ry="34" fill="#FFFFFF" />
        </g>
      </g>

      {/* LAYER 2: BUILDINGS */}
      <g id="layer-buildings" stroke="#1E293B" strokeWidth="4" strokeLinejoin="round">
        {theme === 'living-room' ? (
          <>
            {/* Interior Wall & Window */}
            <rect x="0" y="0" width="1920" height="760" fill={p.bldg2} stroke="none" />
            <rect x="680" y="130" width="560" height="340" rx="18" fill="#BAE6FD" />
            <line x1="960" y1="130" x2="960" y2="470" stroke="#1E293B" strokeWidth="6" />
            <line x1="680" y1="300" x2="1240" y2="300" stroke="#1E293B" strokeWidth="6" />
          </>
        ) : (
          <>
            <rect x="60" y="260" width="320" height="500" rx="10" fill={p.bldg1} />
            <rect x="110" y="310" width="75" height="90" rx="6" fill="#E0F2FE" />
            <rect x="235" y="310" width="75" height="90" rx="6" fill="#E0F2FE" />
            <rect x="110" y="450" width="75" height="90" rx="6" fill="#E0F2FE" />
            <rect x="235" y="450" width="75" height="90" rx="6" fill="#E0F2FE" />

            <rect x="420" y="180" width="360" height="580" rx="10" fill={p.bldg3} />
            <rect x="480" y="240" width="85" height="95" rx="6" fill="#FEF9C3" />
            <rect x="625" y="240" width="85" height="95" rx="6" fill="#FEF9C3" />
            <rect x="480" y="380" width="85" height="95" rx="6" fill="#E0F2FE" />
            <rect x="625" y="380" width="85" height="95" rx="6" fill="#E0F2FE" />

            <rect x="1280" y="220" width="390" height="540" rx="10" fill={p.bldg2} />
            <rect x="1340" y="280" width="90" height="100" rx="6" fill="#E0F2FE" />
            <rect x="1500" y="280" width="90" height="100" rx="6" fill="#E0F2FE" />
          </>
        )}
      </g>

      {/* LAYER 3: SHOPS / TEA STALL */}
      <g id="layer-shops" stroke="#1E293B" strokeWidth="4" strokeLinejoin="round">
        {theme !== 'living-room' && (
          <>
            <rect x="780" y="430" width="460" height="330" rx="8" fill={p.shopBody} />
            {/* Awning */}
            <path d="M750 430 L1270 430 L1295 495 L725 495 Z" fill={p.shopAwning} />
            {/* Signboard */}
            <rect x="850" y="365" width="320" height="58" rx="10" fill="#FFFBEB" />
            <text
              x="1010"
              y="404"
              textAnchor="middle"
              fontSize="28"
              fontWeight="700"
              fill={theme === 'haunted-house' || theme === 'dark-forest' ? '#F8FAFC' : '#1E293B'}
              stroke="none"
              fontFamily="Noto Sans Bengali, sans-serif"
            >
              {theme === 'tea-stall'
                ? 'আড্ডা চা ঘর'
                : theme === 'campus'
                ? 'ক্যাম্পাস ক্যাফে'
                : theme === 'haunted-house'
                ? 'পুরোনো বাড়ি'
                : theme === 'dark-forest'
                ? 'ভুতুড়ে জঙ্গল'
                : 'পাড়ার দোকান'}
            </text>
            {/* Shop counter */}
            <rect x="820" y="560" width="380" height="190" rx="6" fill="#D97706" />
          </>
        )}
      </g>

      {/* LAYER 4: ROAD & SIDEWALK */}
      <g id="layer-road">
        <rect x="0" y="750" width="1920" height="90" fill={p.sidewalk} stroke="#1E293B" strokeWidth="4" />
        <rect x="0" y="840" width="1920" height="240" fill={p.road} />
        <g stroke="#FACC15" strokeWidth="10" strokeDasharray="70 50" strokeLinecap="round" opacity="0.8">
          <line x1="60" y1="960" x2="1860" y2="960" />
        </g>
      </g>

      {/* LAYER 5: PROPS (Trees, Bench, Lamp, Cups) */}
      <g id="layer-props" stroke="#1E293B" strokeWidth="4" strokeLinejoin="round">
        {/* Tree Left */}
        <rect x="190" y="590" width="36" height="165" fill="#92400E" />
        <circle cx="208" cy="545" r="78" fill="#22C55E" />
        <circle cx="155" cy="575" r="56" fill="#16A34A" />
        <circle cx="260" cy="575" r="56" fill="#16A34A" />

        {/* Bench */}
        <rect x="480" y="680" width="220" height="24" rx="6" fill="#B45309" />
        <rect x="505" y="704" width="18" height="48" fill="#78350F" />
        <rect x="655" y="704" width="18" height="48" fill="#78350F" />

        {/* Street Lamp Right */}
        <rect x="1710" y="390" width="16" height="360" fill="#334155" />
        <circle cx="1718" cy="380" r="24" fill="#FEF08A" />
      </g>
    </svg>
  );
};
