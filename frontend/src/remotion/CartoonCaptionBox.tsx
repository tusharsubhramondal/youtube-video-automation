import React, { useMemo } from 'react';
import { CartoonFormat } from './types';

interface CartoonCaptionBoxProps {
  speaker: string;
  line: string;
  /** 0..1 progress within the current shot */
  progress: number;
  format: CartoonFormat;
  speakerColor?: string;
}

/**
 * Rounded cream caption box using Noto Sans Bengali with word-by-word orange highlight.
 */
export const CartoonCaptionBox: React.FC<CartoonCaptionBoxProps> = ({
  speaker,
  line,
  progress,
  format,
  speakerColor = '#EA580C',
}) => {
  const words = useMemo(() => {
    const trimmed = (line || '').trim();
    if (!trimmed) return [];
    return trimmed.split(/\s+/);
  }, [line]);

  // Weight each word's timing by character length so longer Bangla words get proportional screen time
  const activeWordIndex = useMemo(() => {
    if (words.length === 0) return -1;
    const weights = words.map((w) => Math.max(2, w.length));
    const total = weights.reduce((a, b) => a + b, 0);
    const target = Math.max(0, Math.min(0.999, progress)) * total;
    let acc = 0;
    for (let i = 0; i < weights.length; i++) {
      acc += weights[i];
      if (target < acc) return i;
    }
    return words.length - 1;
  }, [words, progress]);

  const isShort = format === 'short';

  return (
    <div
      style={{
        position: 'absolute',
        left: isShort ? 56 : 180,
        right: isShort ? 56 : 180,
        bottom: isShort ? 180 : 54,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        pointerEvents: 'none',
        zIndex: 30,
      }}
    >
      {/* Google Fonts import for Noto Sans Bengali */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@500;700;800&display=swap');
      `}</style>

      {/* Speaker Name Pill */}
      {speaker && (
        <div
          style={{
            backgroundColor: speakerColor,
            color: '#FFFFFF',
            fontFamily: "'Noto Sans Bengali', 'Nirmala UI', sans-serif",
            fontWeight: 800,
            fontSize: isShort ? 26 : 22,
            padding: '4px 20px',
            borderRadius: 999,
            border: '3px solid #1E293B',
            marginBottom: -14,
            zIndex: 2,
            boxShadow: '0 4px 10px rgba(0,0,0,0.22)',
          }}
        >
          {speaker}
        </div>
      )}

      {/* Rounded Cream Caption Box */}
      <div
        style={{
          backgroundColor: '#FFF8E7',
          border: '4px solid #1E293B',
          borderRadius: 28,
          padding: isShort ? '26px 32px 22px' : '22px 36px 18px',
          boxShadow: '0 10px 28px rgba(15, 23, 42, 0.28)',
          width: '100%',
          textAlign: 'center',
          fontFamily: "'Noto Sans Bengali', 'Nirmala UI', sans-serif",
          fontWeight: 700,
          fontSize: isShort ? 42 : 34,
          lineHeight: 1.48,
          color: '#1E1B18',
          wordBreak: 'keep-all',
        }}
      >
        {words.map((word, idx) => {
          const isCurrent = idx === activeWordIndex;
          return (
            <span
              key={`${idx}-${word}`}
              style={{
                display: 'inline-block',
                marginRight: idx < words.length - 1 ? 10 : 0,
                padding: isCurrent ? '0px 8px' : '0px 2px',
                borderRadius: 10,
                color: isCurrent ? '#FFFFFF' : '#1E1B18',
                backgroundColor: isCurrent ? '#F97316' : 'transparent',
                transform: isCurrent ? 'scale(1.06)' : 'scale(1)',
                transition: 'transform 80ms ease-out',
              }}
            >
              {word}
            </span>
          );
        })}
      </div>
    </div>
  );
};
