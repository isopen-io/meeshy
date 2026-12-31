import { describe, expect, test } from 'bun:test';

import type { EphemeralDeadline } from '@meeshy/shared/utils/ephemeral-deadline';

import type { PlacedMessage } from '@/lib/grouping';
import { messagesOf } from '@/lib/api/fixtures';
import { sameFocalRowProps, type FocalRowProps } from './focal-row';

/**
 * UNE RANGÉE MONTÉE NE RE-REND PAS PENDANT UN DÉFILEMENT (#5789). L'hôte
 * recalcule l'échéance éphémère de chaque rangée à chaque rendu : un objet neuf
 * qui dit la même chose ne doit rien peindre.
 */
const placeOf = (): PlacedMessage => {
  const [message] = messagesOf('c-amina');
  if (message === undefined) throw new Error('le corpus ne sert aucun message');
  return { message, head: true, tail: true, opensDay: null };
};
const BASE: FocalRowProps = {
  mode: 'script',
  place: placeOf(),
  languages: ['fr'],
  viewerId: 'u-viewer',
  ephemeralDeadline: { state: 'none' },
  onJumpToMessage: () => undefined,
};

describe('sameFocalRowProps', () => {
  const cases: readonly (readonly [EphemeralDeadline, EphemeralDeadline, boolean])[] = [
    [{ state: 'none' }, { state: 'none' }, true],
    [{ state: 'scheduled', expiresAtMs: 10 }, { state: 'scheduled', expiresAtMs: 10 }, true],
    [{ state: 'scheduled', expiresAtMs: 10 }, { state: 'scheduled', expiresAtMs: 20 }, false],
    [{ state: 'awaiting-reception', durationSeconds: 30 }, { state: 'scheduled', expiresAtMs: 30 }, false],
    [{ state: 'awaiting-reception', durationSeconds: 30 }, { state: 'awaiting-reception', durationSeconds: 30 }, true],
    [{ state: 'none' }, { state: 'scheduled', expiresAtMs: 10 }, false],
  ];
  cases.forEach(([before, after, kept]) => {
    test(`l’échéance ${JSON.stringify(before)} puis ${JSON.stringify(after)} : rangée ${kept ? 'gardée' : 'rendue'}`, () => {
      expect(sameFocalRowProps({ ...BASE, ephemeralDeadline: before }, { ...BASE, ephemeralDeadline: after })).toBe(kept);
    });
  });

  test('toute autre prop se compare par référence, y compris une prop qui apparaît ou disparaît', () => {
    expect(sameFocalRowProps(BASE, { ...BASE })).toBe(true);
    expect(sameFocalRowProps(BASE, { ...BASE, elected: true })).toBe(false);
    expect(sameFocalRowProps({ ...BASE, elected: true }, BASE)).toBe(false);
    expect(sameFocalRowProps(BASE, { ...BASE, place: placeOf() })).toBe(false);
  });
});
