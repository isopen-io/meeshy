import { describe, expect, test } from 'bun:test';

import { MEESHY_MOTION_REBOUND, meeshyMotionRecipe } from '@/components/kit/meeshy-motion';

import { playToggleRebound } from './call-toggle-rebound';

const recorder = () => {
  const played: { readonly keyframes: Keyframe[]; readonly options: KeyframeAnimationOptions }[] = [];
  return { played, host: { animate: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => void played.push({ keyframes, options }) } };
};

describe('le rebond d’une bascule d’appel (#21935)', () => {
  test('il anime scale et jamais transform, que le moteur de la pilule tient sur les disques', () => {
    const { played, host } = recorder();
    playToggleRebound(host, false);
    expect(played).toHaveLength(1);
    expect(played[0]?.keyframes).toEqual(MEESHY_MOTION_REBOUND.scales.map((scale) => ({ scale: String(scale) })));
    expect(played[0]?.keyframes.some((frame) => 'transform' in frame)).toBe(false);
  });

  test('sa courbe et sa durée viennent du kit', () => {
    const { played, host } = recorder();
    playToggleRebound(host, false);
    expect(played[0]?.options).toEqual({ duration: MEESHY_MOTION_REBOUND.durationMs, easing: meeshyMotionRecipe('morph', false).easing });
  });

  test('sous mouvement réduit, rien ne rebondit', () => {
    const { played, host } = recorder();
    playToggleRebound(host, true);
    expect(played).toHaveLength(0);
  });
});
