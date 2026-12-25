import React, { useMemo } from 'react';
import {
  AbsoluteFill,
  Audio,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  CartoonCharacterRig,
  CartoonCompositionProps,
  CartoonShot,
  getFormatDimensions,
} from './types';
import { CartoonBackgroundSvg } from './CartoonBackgroundSvg';
import { CartoonAtmosphereSvg } from './CartoonAtmosphereSvg';
import { CartoonCharacterSvg } from './CartoonCharacterSvg';
import { CartoonCaptionBox } from './CartoonCaptionBox';

function resolveMediaUrl(url: string | undefined, assetBaseUrl?: string): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url;
  }
  if (assetBaseUrl) {
    return `${assetBaseUrl.replace(/\/$/, '')}${url.startsWith('/') ? '' : '/'}${url}`;
  }
  return url;
}

const HookCard: React.FC<{
  hookTitle: string;
  hookSubtitle?: string;
  channelName: string;
  format: 'short' | 'long';
}> = ({ hookTitle, hookSubtitle, channelName, format }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 12, stiffness: 160 } });
  const isShort = format === 'short';

  return (
    <AbsoluteFill
      style={{
        background: 'linear-gradient(135deg, #0F172A 0%, #1E293B 55%, #7C2D12 100%)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: isShort ? 64 : 120,
      }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@600;800&display=swap');
      `}</style>
      <div
        style={{
          transform: `scale(${interpolate(pop, [0, 1], [0.82, 1])})`,
          opacity: interpolate(pop, [0, 1], [0, 1]),
          backgroundColor: '#FFF8E7',
          border: '6px solid #1E293B',
          borderRadius: 36,
          padding: isShort ? '54px 44px' : '48px 72px',
          maxWidth: isShort ? 920 : 1280,
          textAlign: 'center',
          boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
          fontFamily: "'Noto Sans Bengali', 'Nirmala UI', sans-serif",
        }}
      >
        {channelName && (
          <div
            style={{
              display: 'inline-block',
              backgroundColor: '#F97316',
              color: '#FFFFFF',
              fontWeight: 800,
              fontSize: isShort ? 28 : 24,
              padding: '8px 26px',
              borderRadius: 999,
              border: '3px solid #1E293B',
              marginBottom: 24,
            }}
          >
            {channelName}
          </div>
        )}
        <div
          style={{
            fontSize: isShort ? 62 : 58,
            fontWeight: 800,
            lineHeight: 1.32,
            color: '#1E1B18',
          }}
        >
          {hookTitle}
        </div>
        {hookSubtitle && (
          <div
            style={{
              marginTop: 18,
              fontSize: isShort ? 34 : 30,
              fontWeight: 600,
              color: '#EA580C',
            }}
          >
            {hookSubtitle}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

const EndCard: React.FC<{
  channelName: string;
  endCardText?: string;
  characters: CartoonCharacterRig[];
  format: 'short' | 'long';
}> = ({ channelName, endCardText, characters, format }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = spring({ frame, fps, config: { damping: 14, stiffness: 120 } });
  const isShort = format === 'short';

  return (
    <AbsoluteFill
      style={{
        background: 'linear-gradient(180deg, #1E293B 0%, #0F172A 100%)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 48,
      }}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@600;800&display=swap');
      `}</style>
      <div
        style={{
          transform: `scale(${interpolate(pop, [0, 1], [0.88, 1])})`,
          textAlign: 'center',
          fontFamily: "'Noto Sans Bengali', 'Nirmala UI', sans-serif",
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'center', gap: 28, marginBottom: 24 }}>
          {characters.slice(0, 2).map((char, idx) => (
            <CartoonCharacterSvg
              key={char.id}
              character={char}
              expression="happy"
              mouthOpen={0}
              isBlinking={frame % 70 < 4}
              isSpeaking={false}
              frame={frame + idx * 15}
              flipX={idx === 1}
              scale={isShort ? 0.9 : 0.78}
            />
          ))}
        </div>
        <div
          style={{
            backgroundColor: '#FFF8E7',
            border: '5px solid #F97316',
            borderRadius: 30,
            padding: isShort ? '32px 44px' : '28px 56px',
            boxShadow: '0 18px 40px rgba(0,0,0,0.4)',
          }}
        >
          {channelName && (
            <div style={{ fontSize: isShort ? 52 : 46, fontWeight: 800, color: '#EA580C' }}>
              {channelName}
            </div>
          )}
          <div style={{ fontSize: isShort ? 32 : 28, fontWeight: 700, color: '#1E293B', marginTop: 10 }}>
            {endCardText || 'ভিডিওটি ভালো লাগলে লাইক, কমেন্ট ও সাবস্ক্রাইব করুন!'}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

const ShotScene: React.FC<{
  shot: CartoonShot;
  durationInFrames: number;
  characters: CartoonCharacterRig[];
  backgroundTheme: CartoonCompositionProps['backgroundTheme'];
  customBackgroundUrl?: string;
  effects?: CartoonCompositionProps['effects'];
  genre?: CartoonCompositionProps['genre'];
  format: 'short' | 'long';
  assetBaseUrl?: string;
}> = ({
  shot,
  durationInFrames,
  characters,
  backgroundTheme,
  customBackgroundUrl,
  effects,
  genre = 'comedy',
  format,
  assetBaseUrl,
}) => {
  const localFrame = useCurrentFrame();
  const { width, height } = getFormatDimensions(format);
  const isShort = format === 'short';

  const progress = Math.min(1, localFrame / Math.max(1, durationInFrames));

  // Find active speaker rig (fallback to first character)
  const speakerNorm = (shot.speaker || '').trim().toLowerCase();
  const activeCharIndex = Math.max(
    0,
    characters.findIndex((c) => c.name.trim().toLowerCase() === speakerNorm)
  );
  const activeChar = characters[activeCharIndex] || characters[0];

  // Ensure active speaker is always included on stage (even when cast has > 3 characters)
  const visibleCharacters = useMemo(() => {
    if (characters.length <= 3) return characters;
    const picked = [activeChar];
    for (const c of characters) {
      if (picked.length >= 3) break;
      if (c.id !== activeChar?.id) picked.push(c);
    }
    return picked;
  }, [characters, activeChar]);
  const visibleActiveIndex = Math.max(
    0,
    visibleCharacters.findIndex((c) => c.id === activeChar?.id)
  );

  // Camera zoom & pan based on shot.camera ('wide' | 'medium' | 'close') + slow zoom
  const baseCameraZoom =
    shot.camera === 'close' ? 1.55 : shot.camera === 'medium' ? 1.24 : 1.0;
  const slowZoom = interpolate(localFrame, [0, durationInFrames], [1.0, 1.06]);
  const totalZoom = baseCameraZoom * slowZoom;

  // Pan horizontally toward the active speaker on medium/close shots
  const speakerSide = activeChar?.side === 'right' ? 1 : -1;
  const panX =
    shot.camera === 'wide'
      ? 0
      : shot.camera === 'medium'
      ? -speakerSide * (isShort ? 90 : 140)
      : -speakerSide * (isShort ? 145 : 230);
  const panY =
    shot.camera === 'close' ? (isShort ? 130 : 95) : shot.camera === 'medium' ? (isShort ? 60 : 40) : 0;

  // Audio-driven mouth open/close (from precomputed RMS envelope, or gentle fallback wave if no audio)
  const envelope = shot.volumeEnvelope;
  const rawMouth =
    envelope && envelope.length > 0
      ? envelope[Math.min(envelope.length - 1, localFrame)] ?? 0
      : shot.audioUrl
      ? (Math.sin(localFrame * 0.75) * 0.5 + 0.5) * 0.75
      : 0;

  // Periodic natural blink every ~95 frames (3.1s at 30fps)
  const isBlinking = (localFrame + shot.index * 17) % 95 < 4;

  const voiceSrc = resolveMediaUrl(shot.audioUrl, assetBaseUrl);
  const sfxSrc = resolveMediaUrl(shot.sfxUrl, assetBaseUrl);
  const effectiveTheme = shot.backgroundTheme || backgroundTheme;
  const effectiveCustomBg = shot.customBackgroundUrl || customBackgroundUrl;
  const customBgSrc = resolveMediaUrl(effectiveCustomBg, assetBaseUrl);

  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: '#0F172A' }}>
      {voiceSrc && <Audio src={voiceSrc} />}
      {sfxSrc && <Audio src={sfxSrc} volume={0.45} />}

      {/* Camera-transformed stage (Background + Characters) */}
      <div
        style={{
          width,
          height,
          position: 'relative',
          transform: `translate(${panX}px, ${panY}px) scale(${totalZoom.toFixed(4)})`,
          transformOrigin: 'center center',
        }}
      >
        {/* Layered SVG Background or Custom Background Image */}
        {customBgSrc ? (
          <img
            src={customBgSrc}
            alt="Custom Background"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
          />
        ) : (
          <CartoonBackgroundSvg
            theme={effectiveTheme}
            width={width}
            height={height}
            frame={localFrame + shot.index * 30}
          />
        )}

        {/* Characters Stage */}
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: isShort ? 360 : 120,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'flex-end',
            gap: isShort ? 40 : 180,
          }}
        >
          {visibleCharacters.map((char, idx) => {
            const isSpeaking = idx === visibleActiveIndex;
            const charScale = isShort ? 1.55 : 1.45;
            return (
              <div
                key={char.id}
                style={{
                  transform: `scale(${isSpeaking ? 1.03 : 0.96})`,
                  filter: isSpeaking ? 'none' : 'brightness(0.92)',
                }}
              >
                <CartoonCharacterSvg
                  character={char}
                  expression={isSpeaking ? shot.expression : 'neutral'}
                  mouthOpen={isSpeaking ? rawMouth : 0}
                  isBlinking={isBlinking}
                  isSpeaking={isSpeaking}
                  frame={localFrame + idx * 11}
                  flipX={char.side === 'right'}
                  scale={charScale}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Atmospheric Effects (Fog, Smoke, Dark Night, Fire) */}
      <CartoonAtmosphereSvg
        effects={effects}
        width={width}
        height={height}
        frame={localFrame + shot.index * 30}
      />

      {/* Horror / Mystery atmospheric vignette */}
      {(genre === 'horror' || genre === 'mystery') && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              genre === 'horror'
                ? 'radial-gradient(circle, transparent 42%, rgba(2, 6, 23, 0.72) 100%)'
                : 'radial-gradient(circle, transparent 50%, rgba(15, 23, 42, 0.55) 100%)',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Rounded Cream Box Captions with Noto Sans Bengali + Orange Word Highlight */}
      <CartoonCaptionBox
        speaker={shot.speaker}
        line={shot.line}
        progress={progress}
        format={format}
        speakerColor={activeChar?.accentColor || '#EA580C'}
      />

      {/* Subtle Channel Watermark Top-Right */}
      <div
        style={{
          position: 'absolute',
          top: isShort ? 48 : 28,
          right: isShort ? 40 : 40,
          backgroundColor: 'rgba(15, 23, 42, 0.55)',
          color: '#FFF8E7',
          padding: '6px 18px',
          borderRadius: 999,
          fontSize: isShort ? 24 : 20,
          fontWeight: 700,
          fontFamily: "'Noto Sans Bengali', sans-serif",
          border: '2px solid rgba(255,248,231,0.3)',
        }}
      >
        {shot.camera.toUpperCase()}
      </div>
    </AbsoluteFill>
  );
};

export const CartoonComposition: React.FC<CartoonCompositionProps> = (props) => {
  const {
    format,
    genre = 'comedy',
    channelName,
    hookTitle,
    hookSubtitle,
    endCardText,
    backgroundTheme,
    customBackgroundUrl,
    effects,
    characters,
    shots,
    fps = 30,
    hookDurationSec = 1.5,
    endCardDurationSec = 2.5,
    assetBaseUrl,
  } = props;

  const hookFrames = Math.max(15, Math.round(hookDurationSec * fps));
  const endFrames = Math.max(15, Math.round(endCardDurationSec * fps));

  const timeline = useMemo(() => {
    let cursor = hookFrames;
    return (shots || []).map((shot) => {
      const dur = Math.max(15, Math.round((shot.seconds || 2.5) * fps));
      const from = cursor;
      cursor += dur;
      return { shot, from, dur };
    });
  }, [shots, hookFrames, fps]);

  const endFrom =
    timeline.length > 0
      ? timeline[timeline.length - 1].from + timeline[timeline.length - 1].dur
      : hookFrames;

  return (
    <AbsoluteFill style={{ backgroundColor: '#0F172A' }}>
      {/* 1.5s Hook Card */}
      <Sequence from={0} durationInFrames={hookFrames}>
        <HookCard
          hookTitle={hookTitle}
          hookSubtitle={hookSubtitle}
          channelName={channelName}
          format={format}
        />
      </Sequence>

      {/* Dialogue & Reaction Shots */}
      {timeline.map(({ shot, from, dur }) => (
        <Sequence key={shot.id} from={from} durationInFrames={dur}>
          <ShotScene
            shot={shot}
            durationInFrames={dur}
            characters={characters}
            backgroundTheme={backgroundTheme}
            customBackgroundUrl={customBackgroundUrl}
            effects={effects}
            genre={genre}
            format={format}
            assetBaseUrl={assetBaseUrl}
          />
        </Sequence>
      ))}

      {/* End Card */}
      <Sequence from={endFrom} durationInFrames={endFrames}>
        <EndCard
          channelName={channelName}
          endCardText={endCardText}
          characters={characters}
          format={format}
        />
      </Sequence>
    </AbsoluteFill>
  );
};
