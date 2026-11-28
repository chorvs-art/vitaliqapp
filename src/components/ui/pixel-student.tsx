import { memo } from 'react';
import { View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { pixelPalette } from '@/constants/theme';

/**
 * Pixel-art student shown next to the readiness score (from the supplied Today mockup).
 * One character per cell: see PALETTE. "." is transparent.
 */
const PALETTE: Record<string, string> = pixelPalette;

const ROWS = [
  '....kkkkkkkk......',
  '...kkkkkkkkkk.rr..',
  '..kkkkkkkkkkkkrkk.',
  '..kkkkkkkkkkkkkkkk',
  '..kkksssssskkkkkkk',
  '..kksssssssskkkkk.',
  '..kkseksseskkkk...',
  '..kksssssssskkk...',
  '...ksspsssspkk....',
  '....ssssssss......',
  '.....sssssss......',
  '....wwrrrrwwm.....',
  '...wwwwrrwwwwmm...',
  '..wwwwwrrwwwwwmmm.',
  '..wwsswrrwwsswmmm.',
  '..ssswwwwwwwsswmm.',
  '..sss.bbbbbb.sss..',
  '.....bbbbbbbb.....',
  '....bbbbbbbbbb....',
  '....bbbbbbbbbb....',
  '.....ss....ss.....',
  '.....ss....ss.....',
  '....kkk...kkk.....',
];

const COLS = ROWS[0].length;

function PixelStudentBase({ pixel = 5 }: { pixel?: number }) {
  return (
    <View aria-hidden>
      <Svg width={COLS * pixel} height={ROWS.length * pixel} viewBox={`0 0 ${COLS} ${ROWS.length}`}>
        {ROWS.flatMap((row, y) =>
          [...row].map((cell, x) =>
            cell === '.' ? null : (
              <Rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} fill={PALETTE[cell]} />
            ),
          ),
        )}
      </Svg>
    </View>
  );
}

export const PixelStudent = memo(PixelStudentBase);
