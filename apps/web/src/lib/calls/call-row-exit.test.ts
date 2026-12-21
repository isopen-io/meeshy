import { describe, expect, test } from 'bun:test';

import { meeshyMotionRecipe } from '@/components/kit/meeshy-motion';

import { playCallRowExit } from './call-row-exit';

type Played = { readonly keyframes: readonly Keyframe[]; readonly options: KeyframeAnimationOptions };

const fakeRow = () => {
  const played: Played[] = [];
  return {
    played,
    row: {
      animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
        played.push({ keyframes, options });
        return { finished: Promise.resolve() };
      },
    },
  };
};

describe('une ligne effacée du journal sort, puis s’en va', () => {
  test('elle glisse vers le bord de FIN en s’effaçant, sur la montée Meeshy', async () => {
    const { row, played } = fakeRow();
    await playCallRowExit(row, { rtl: false, reduced: false });
    expect(played[0]?.keyframes).toEqual([
      { opacity: 1, transform: 'translateX(0)' },
      { opacity: 0, transform: 'translateX(100%)' },
    ]);
    expect(played[0]?.options.easing).toBe(meeshyMotionRecipe('rise').easing);
    expect(played[0]?.options.duration).toBe(meeshyMotionRecipe('rise').durationMs);
  });

  test('en écriture de droite à gauche, le bord de fin est à gauche', async () => {
    const { row, played } = fakeRow();
    await playCallRowExit(row, { rtl: true, reduced: false });
    expect(played[0]?.keyframes[1]).toEqual({ opacity: 0, transform: 'translateX(-100%)' });
  });

  test('sous mouvement réduit, un fondu seul', async () => {
    const { row, played } = fakeRow();
    await playCallRowExit(row, { rtl: false, reduced: true });
    expect(played[0]?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(played[0]?.options.duration).toBe(meeshyMotionRecipe('rise', true).durationMs);
  });

  test('sans animation possible, la sortie se résout sur-le-champ', async () => {
    expect(await playCallRowExit(null, { rtl: false, reduced: false })).toBeUndefined();
    expect(await playCallRowExit({}, { rtl: false, reduced: false })).toBeUndefined();
  });
});
