export type CartoonFormat = 'short' | 'long';

export type CartoonExpression =
  | 'neutral'
  | 'happy'
  | 'surprised'
  | 'angry'
  | 'sad'
  | 'thinking'
  | 'laughing';

export type CartoonCamera = 'wide' | 'medium' | 'close';

export type CartoonSfxType = 'none' | 'pop' | 'whoosh' | 'boing' | 'chime' | 'sting';

export type CartoonBackgroundTheme =
  | 'tea-stall'
  | 'neighborhood'
  | 'living-room'
  | 'campus'
  | 'park';

export type CartoonHairStyle = 'short' | 'curly' | 'bun' | 'spiky' | 'bob' | 'bald';

export interface CartoonCharacterRig {
  id: string;
  name: string;
  role: 'lead' | 'friend' | 'elder' | 'kid';
  skinColor: string;
  hairColor: string;
  hairStyle: CartoonHairStyle;
  shirtColor: string;
  accentColor: string;
  glasses?: boolean;
  mustache?: boolean;
  side: 'left' | 'right';
  voiceStyle?: string;
}

export interface CartoonShot {
  id: string;
  index: number;
  speaker: string;
  line: string;
  expression: CartoonExpression;
  camera: CartoonCamera;
  seconds: number;
  audioUrl?: string;
  sfx?: CartoonSfxType;
  sfxUrl?: string;
  /** Per-frame RMS amplitude (0..1) at 30fps for deterministic lip-sync */
  volumeEnvelope?: number[];
}

export interface CartoonCompositionProps {
  format: CartoonFormat;
  channelName: string;
  hookTitle: string;
  hookSubtitle?: string;
  endCardText?: string;
  backgroundTheme: CartoonBackgroundTheme;
  characters: CartoonCharacterRig[];
  shots: CartoonShot[];
  fps: number;
  hookDurationSec: number;
  endCardDurationSec: number;
  assetBaseUrl?: string;
}

export function getFormatDimensions(format: CartoonFormat): { width: number; height: number } {
  return format === 'long' ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
}

export function getTotalFrames(props: CartoonCompositionProps): number {
  const fps = props.fps || 30;
  const hookFrames = Math.round((props.hookDurationSec ?? 1.5) * fps);
  const endFrames = Math.round((props.endCardDurationSec ?? 2.5) * fps);
  const shotsFrames = (props.shots || []).reduce(
    (sum, s) => sum + Math.max(15, Math.round((s.seconds || 2.5) * fps)),
    0
  );
  return Math.max(fps, hookFrames + shotsFrames + endFrames);
}
