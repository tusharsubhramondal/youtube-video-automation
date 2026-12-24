import React from 'react';
import { CartoonCharacterRig, CartoonExpression } from './types';

interface CartoonCharacterSvgProps {
  character: CartoonCharacterRig;
  expression: CartoonExpression;
  /** 0 (closed) to 1 (wide open), driven by audio volume */
  mouthOpen: number;
  /** True during periodic blink frames */
  isBlinking: boolean;
  /** True when this character is speaking in the current shot */
  isSpeaking: boolean;
  /** Continuous frame counter for idle bob & gesture animation */
  frame: number;
  /** Mirror horizontally if on right side facing left */
  flipX?: boolean;
  /** Scale multiplier */
  scale?: number;
}

/**
 * Original flat-vector SVG character rig with cleanly separated reusable parts:
 * head, eyes, brows, mouth, arms, and body.
 */
export const CartoonCharacterSvg: React.FC<CartoonCharacterSvgProps> = ({
  character,
  expression,
  mouthOpen,
  isBlinking,
  isSpeaking,
  frame,
  flipX = false,
  scale = 1,
}) => {
  const {
    skinColor,
    hairColor,
    hairStyle,
    shirtColor,
    accentColor,
    glasses,
    mustache,
  } = character;

  // Subtle idle breathing & speaking bob
  const bobSpeed = isSpeaking ? 0.28 : 0.1;
  const bobAmp = isSpeaking ? 4.5 : 2.0;
  const bodyBobY = Math.sin(frame * bobSpeed) * bobAmp;
  const headTilt = isSpeaking ? Math.sin(frame * 0.18) * 2.5 : Math.sin(frame * 0.06) * 0.8;

  // Arm gesture wave when speaking or reacting
  const armWave = isSpeaking ? Math.sin(frame * 0.35) * 14 : Math.sin(frame * 0.08) * 2;
  const outline = '#1F2937';

  // Clamp mouthOpen 0..1
  const mOpen = Math.max(0, Math.min(1, mouthOpen));

  // --- Hair Back / Top ---
  const renderHair = () => {
    switch (hairStyle) {
      case 'curly':
        return (
          <g id="hair">
            <circle cx="120" cy="64" r="34" fill={hairColor} stroke={outline} strokeWidth="4" />
            <circle cx="88" cy="78" r="24" fill={hairColor} stroke={outline} strokeWidth="4" />
            <circle cx="152" cy="78" r="24" fill={hairColor} stroke={outline} strokeWidth="4" />
            <circle cx="104" cy="54" r="26" fill={hairColor} />
            <circle cx="136" cy="54" r="26" fill={hairColor} />
          </g>
        );
      case 'bun':
        return (
          <g id="hair">
            <circle cx="120" cy="40" r="22" fill={hairColor} stroke={outline} strokeWidth="4" />
            <path
              d="M66 108 C64 56, 176 56, 174 108 C160 88, 80 88, 66 108 Z"
              fill={hairColor}
              stroke={outline}
              strokeWidth="4"
            />
          </g>
        );
      case 'spiky':
        return (
          <g id="hair">
            <path
              d="M66 106 L62 72 L86 80 L102 44 L122 72 L144 42 L158 76 L180 68 L174 106 Z"
              fill={hairColor}
              stroke={outline}
              strokeWidth="4"
              strokeLinejoin="round"
            />
          </g>
        );
      case 'bob':
        return (
          <g id="hair">
            <path
              d="M60 154 C54 62, 186 62, 180 154 L164 150 C166 96, 74 96, 76 150 Z"
              fill={hairColor}
              stroke={outline}
              strokeWidth="4"
              strokeLinejoin="round"
            />
          </g>
        );
      case 'bald':
        return (
          <g id="hair">
            <path d="M92 68 Q120 56 140 66" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" opacity="0.55" fill="none" />
          </g>
        );
      case 'short':
      default:
        return (
          <g id="hair">
            <path
              d="M66 108 C64 54, 176 54, 174 108 C156 82, 84 82, 66 108 Z"
              fill={hairColor}
              stroke={outline}
              strokeWidth="4"
              strokeLinejoin="round"
            />
          </g>
        );
    }
  };

  // --- Brows ---
  const renderBrows = () => {
    switch (expression) {
      case 'angry':
        return (
          <g id="brows" stroke={outline} strokeWidth="5" strokeLinecap="round" fill="none">
            <path d="M84 96 L108 106" />
            <path d="M156 96 L132 106" />
          </g>
        );
      case 'sad':
        return (
          <g id="brows" stroke={outline} strokeWidth="4.5" strokeLinecap="round" fill="none">
            <path d="M84 106 Q96 98 108 96" />
            <path d="M156 106 Q144 98 132 96" />
          </g>
        );
      case 'surprised':
        return (
          <g id="brows" stroke={outline} strokeWidth="4.5" strokeLinecap="round" fill="none">
            <path d="M84 94 Q96 84 108 94" />
            <path d="M132 94 Q144 84 156 94" />
          </g>
        );
      case 'thinking':
        return (
          <g id="brows" stroke={outline} strokeWidth="4.5" strokeLinecap="round" fill="none">
            <path d="M84 100 Q96 96 108 100" />
            <path d="M132 92 Q144 84 156 92" />
          </g>
        );
      case 'happy':
      case 'laughing':
        return (
          <g id="brows" stroke={outline} strokeWidth="4.5" strokeLinecap="round" fill="none">
            <path d="M84 98 Q96 90 108 98" />
            <path d="M132 98 Q144 90 156 98" />
          </g>
        );
      case 'neutral':
      default:
        return (
          <g id="brows" stroke={outline} strokeWidth="4.5" strokeLinecap="round" fill="none">
            <path d="M85 100 Q96 96 107 100" />
            <path d="M133 100 Q144 96 155 100" />
          </g>
        );
    }
  };

  // --- Eyes ---
  const renderEyes = () => {
    if (isBlinking || expression === 'laughing') {
      return (
        <g id="eyes" stroke={outline} strokeWidth="4.5" strokeLinecap="round" fill="none">
          <path d="M86 118 Q97 110 108 118" />
          <path d="M132 118 Q143 110 154 118" />
        </g>
      );
    }

    const eyeRadiusY = expression === 'surprised' ? 14 : 11;
    const pupilR = expression === 'surprised' ? 4.5 : 5.5;
    const pupilOffsetX = expression === 'thinking' ? 3 : 2;
    const pupilOffsetY = expression === 'thinking' ? -2 : 0;

    return (
      <g id="eyes">
        {/* Left Eye */}
        <ellipse cx="97" cy="118" rx="11" ry={eyeRadiusY} fill="#FFFFFF" stroke={outline} strokeWidth="3.5" />
        <circle cx={97 + pupilOffsetX} cy={118 + pupilOffsetY} r={pupilR} fill={outline} />
        <circle cx={95 + pupilOffsetX} cy={115 + pupilOffsetY} r="2" fill="#FFFFFF" />

        {/* Right Eye */}
        <ellipse cx="143" cy="118" rx="11" ry={eyeRadiusY} fill="#FFFFFF" stroke={outline} strokeWidth="3.5" />
        <circle cx={143 + pupilOffsetX} cy={118 + pupilOffsetY} r={pupilR} fill={outline} />
        <circle cx={141 + pupilOffsetX} cy={115 + pupilOffsetY} r="2" fill="#FFFFFF" />

        {/* Glasses if enabled */}
        {glasses && (
          <g stroke="#111827" strokeWidth="3.5" fill="none">
            <rect x="81" y="104" width="32" height="28" rx="8" />
            <rect x="127" y="104" width="32" height="28" rx="8" />
            <path d="M113 118 L127 118" />
          </g>
        )}
      </g>
    );
  };

  // --- Mouth (Volume-driven) ---
  const renderMouth = () => {
    // Open mouth height driven by audio volume (0..1)
    const openHeight = 4 + mOpen * 22;

    if (mOpen > 0.12) {
      // Speaking / open mouth
      return (
        <g id="mouth">
          <ellipse
            cx="120"
            cy={152 + mOpen * 3}
            rx={13 + mOpen * 5}
            ry={openHeight * 0.6}
            fill="#7F1D1D"
            stroke={outline}
            strokeWidth="3.5"
          />
          {/* Tongue */}
          {mOpen > 0.35 && (
            <ellipse
              cx="120"
              cy={152 + mOpen * 3 + openHeight * 0.25}
              rx={8 + mOpen * 2}
              ry={openHeight * 0.24}
              fill="#FB7185"
            />
          )}
          {/* Upper teeth */}
          <path
            d={`M${110 - mOpen * 3} ${150} Q120 ${153} ${130 + mOpen * 3} ${150}`}
            stroke="#FFFFFF"
            strokeWidth="3"
            strokeLinecap="round"
            fill="none"
          />
        </g>
      );
    }

    // Closed mouth shapes by expression
    switch (expression) {
      case 'happy':
      case 'laughing':
        return (
          <g id="mouth">
            <path d="M104 148 Q120 164 136 148" stroke={outline} strokeWidth="4" strokeLinecap="round" fill="none" />
          </g>
        );
      case 'surprised':
        return (
          <g id="mouth">
            <ellipse cx="120" cy="153" rx="7" ry="9" fill="#7F1D1D" stroke={outline} strokeWidth="3.5" />
          </g>
        );
      case 'sad':
      case 'angry':
        return (
          <g id="mouth">
            <path d="M106 156 Q120 144 134 156" stroke={outline} strokeWidth="4" strokeLinecap="round" fill="none" />
          </g>
        );
      case 'thinking':
        return (
          <g id="mouth">
            <path d="M110 152 Q122 150 132 154" stroke={outline} strokeWidth="4" strokeLinecap="round" fill="none" />
          </g>
        );
      case 'neutral':
      default:
        return (
          <g id="mouth">
            <path d="M108 150 Q120 156 132 150" stroke={outline} strokeWidth="4" strokeLinecap="round" fill="none" />
          </g>
        );
    }
  };

  // --- Arms ---
  const renderArms = () => {
    const isSurprisedOrHappy = expression === 'surprised' || expression === 'happy' || expression === 'laughing';
    const leftAngle = isSurprisedOrHappy ? -25 + armWave * 0.5 : armWave * 0.6;
    const rightAngle = expression === 'thinking' ? -40 : isSurprisedOrHappy ? 25 - armWave * 0.5 : -armWave;

    return (
      <g id="arms">
        {/* Left Arm */}
        <g transform={`translate(66, 200) rotate(${leftAngle})`}>
          <path
            d="M0 0 C-18 28, -22 60, -14 82"
            stroke={shirtColor}
            strokeWidth="22"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M0 0 C-18 28, -22 60, -14 82"
            stroke={outline}
            strokeWidth="4"
            strokeLinecap="round"
            fill="none"
            opacity="0.25"
          />
          <circle cx="-14" cy="86" r="11" fill={skinColor} stroke={outline} strokeWidth="3.5" />
        </g>

        {/* Right Arm */}
        <g transform={`translate(174, 200) rotate(${rightAngle})`}>
          <path
            d="M0 0 C18 28, 22 60, 14 82"
            stroke={shirtColor}
            strokeWidth="22"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="14" cy="86" r="11" fill={skinColor} stroke={outline} strokeWidth="3.5" />
        </g>
      </g>
    );
  };

  return (
    <svg
      width={240 * scale}
      height={360 * scale}
      viewBox="0 0 240 360"
      style={{
        overflow: 'visible',
        transform: flipX ? 'scaleX(-1)' : undefined,
      }}
    >
      {/* Ground shadow */}
      <ellipse cx="120" cy="345" rx="56" ry="10" fill="rgba(0,0,0,0.22)" />

      {/* Whole animated character group */}
      <g transform={`translate(0, ${bodyBobY.toFixed(2)})`}>
        {/* Arms behind/beside body */}
        {renderArms()}

        {/* Body / Shirt */}
        <g id="body">
          <path
            d="M68 192 C68 176, 172 176, 172 192 L182 318 C182 332, 58 332, 58 318 Z"
            fill={shirtColor}
            stroke={outline}
            strokeWidth="4"
            strokeLinejoin="round"
          />
          {/* Collar / Accent stripe */}
          <path
            d="M96 184 L120 206 L144 184"
            fill={accentColor}
            stroke={outline}
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          {/* Neck */}
          <rect x="106" y="162" width="28" height="28" rx="10" fill={skinColor} stroke={outline} strokeWidth="3.5" />
        </g>

        {/* Head Group (Head + Ears + Hair + Brows + Eyes + Nose + Mouth) */}
        <g id="head" transform={`rotate(${headTilt.toFixed(2)}, 120, 145)`}>
          {/* Ears */}
          <circle cx="66" cy="124" r="11" fill={skinColor} stroke={outline} strokeWidth="3.5" />
          <circle cx="174" cy="124" r="11" fill={skinColor} stroke={outline} strokeWidth="3.5" />

          {/* Face Base */}
          <rect
            x="70"
            y="68"
            width="100"
            height="106"
            rx="46"
            fill={skinColor}
            stroke={outline}
            strokeWidth="4"
          />

          {/* Cheek blush on happy/laughing */}
          {(expression === 'happy' || expression === 'laughing') && (
            <g opacity="0.35">
              <ellipse cx="86" cy="136" rx="10" ry="6" fill="#FB7185" />
              <ellipse cx="154" cy="136" rx="10" ry="6" fill="#FB7185" />
            </g>
          )}

          {/* Hair */}
          {renderHair()}

          {/* Brows */}
          {renderBrows()}

          {/* Eyes */}
          {renderEyes()}

          {/* Simple flat-vector nose */}
          <path d="M120 124 L124 134 L117 136" stroke={outline} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />

          {/* Optional Mustache */}
          {mustache && (
            <path
              d="M100 144 Q112 136 120 142 Q128 136 140 144 Q128 148 120 145 Q112 148 100 144 Z"
              fill={hairColor}
              stroke={outline}
              strokeWidth="2.5"
            />
          )}

          {/* Mouth */}
          {renderMouth()}
        </g>
      </g>
    </svg>
  );
};
