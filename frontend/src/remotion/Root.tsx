import React from 'react';
import { Composition } from 'remotion';
import { CartoonComposition } from './CartoonComposition';
import { CartoonCompositionProps, getFormatDimensions, getTotalFrames } from './types';

const defaultProps: CartoonCompositionProps = {
  format: 'short',
  channelName: 'গল্পের ঝুলি',
  hookTitle: 'চায়ের দোকানে মজার আড্ডা!',
  hookSubtitle: 'শেষ পর্যন্ত দেখুন 😂',
  backgroundTheme: 'tea-stall',
  fps: 30,
  hookDurationSec: 1.5,
  endCardDurationSec: 2.5,
  characters: [
    {
      id: 'char-1',
      name: 'রাহুল',
      role: 'lead',
      skinColor: '#F3C6A5',
      hairColor: '#1E293B',
      hairStyle: 'spiky',
      shirtColor: '#3B82F6',
      accentColor: '#F97316',
      side: 'left',
    },
    {
      id: 'char-2',
      name: 'মিনা',
      role: 'friend',
      skinColor: '#F5CBA7',
      hairColor: '#27272A',
      hairStyle: 'bob',
      shirtColor: '#10B981',
      accentColor: '#F59E0B',
      glasses: true,
      side: 'right',
    },
  ],
  shots: [
    {
      id: 'shot-1',
      index: 0,
      speaker: 'রাহুল',
      line: 'ভাই, আজকে চায়ে চিনি একটু বেশি হয়ে গেছে মনে হয়!',
      expression: 'happy',
      camera: 'wide',
      seconds: 3.0,
    },
  ],
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="CartoonVideo"
      component={CartoonComposition as React.FC<any>}
      durationInFrames={getTotalFrames(defaultProps)}
      fps={30}
      width={1080}
      height={1920}
      defaultProps={defaultProps}
      calculateMetadata={({ props }) => {
        const typed = props as unknown as CartoonCompositionProps;
        const dims = getFormatDimensions(typed.format || 'short');
        return {
          durationInFrames: getTotalFrames(typed),
          fps: typed.fps || 30,
          width: dims.width,
          height: dims.height,
        };
      }}
    />
  );
};
