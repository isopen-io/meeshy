import { describe, expect, test } from 'bun:test';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import { DECORATIVE_EFFECTS } from './effects';
import { effectPlaybackPlanOf } from './effects-playback';

describe('DECORATIVE_EFFECTS — les dix bits décoratifs, SITE UNIQUE (#6175)', () => {
  test('dix entrées, six d’entrée et quatre permanentes (EffectsPickerView.swift:65-96)', () => {
    expect(DECORATIVE_EFFECTS).toHaveLength(10);
    expect(DECORATIVE_EFFECTS.filter((e) => e.kind === 'entrance')).toHaveLength(6);
    expect(DECORATIVE_EFFECTS.filter((e) => e.kind === 'persistent')).toHaveLength(4);
  });

  test('aucun bit de cycle de vie (EPHEMERAL/BLURRED/VIEW_ONCE) parmi les dix', () => {
    const lifecycle = [MESSAGE_EFFECT_FLAGS.EPHEMERAL, MESSAGE_EFFECT_FLAGS.BLURRED, MESSAGE_EFFECT_FLAGS.VIEW_ONCE];
    for (const effect of DECORATIVE_EFFECTS) expect(lifecycle).not.toContain(effect.flag);
  });

  test('chaque effet porte le nom et la famille que la LECTURE lui donne : ce qu’on arme est ce qui se joue', () => {
    for (const effect of DECORATIVE_EFFECTS) {
      const plan = effectPlaybackPlanOf(effect.flag, false);
      const played = effect.kind === 'entrance' ? plan.appearance : plan.persistent;
      expect({ id: effect.id, played }).toEqual({ id: effect.id, played: [effect.id] as typeof played });
    }
  });
});
