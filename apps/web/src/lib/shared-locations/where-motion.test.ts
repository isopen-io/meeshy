import { beforeAll, describe, expect, test } from 'bun:test';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';

import { whereMotionOf } from './where-motion';

/**
 * CE QUE LA MINI-CARTE D'UNE PERSONNE DIT DE SON DÉPLACEMENT (#23521, iso #23520) — seulement ce qui est SERVI : le
 * mode d'un Sang (avec sa durée, déjà rédigé par `useMotionHeadline`) passe d'abord ; sinon le déplacement que le
 * partage exact porte, frais de moins de cinq minutes et dessiné (immobile ne se dit pas sur la carte) ; sinon rien.
 */

const NOW = Date.parse('2026-12-12T10:00:00.000Z');
const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString();

beforeAll(async () => {
  await loadCirclesCatalog('fr');
});

describe('whereMotionOf', () => {
  test('le mode d’un Sang passe d’abord, tel que rédigé', () => {
    expect(whereMotionOf({ language: 'fr', headline: { mode: 'stationary', text: 'Immobile depuis 12 min' }, location: { motion: 'walking', updatedAt: at(1) }, now: NOW })).toEqual({
      served: 'stationary',
      glyph: 'stationary',
      text: 'Immobile depuis 12 min',
    });
  });

  test('sans lui, le déplacement frais du partage, avec le mot de la carte', () => {
    expect(whereMotionOf({ language: 'fr', headline: undefined, location: { motion: 'cycling', updatedAt: at(2) }, now: NOW })).toEqual({ served: 'cycling', glyph: 'cycling', text: 'À vélo' });
  });

  test('courir se dessine comme marcher, et se dit « En courant »', () => {
    expect(whereMotionOf({ language: 'fr', headline: undefined, location: { motion: 'running', updatedAt: at(0) }, now: NOW })).toEqual({ served: 'running', glyph: 'walking', text: 'En courant' });
  });

  test('un déplacement de partage vieux de cinq minutes, immobile ou absent : rien', () => {
    expect(whereMotionOf({ language: 'fr', headline: undefined, location: { motion: 'automotive', updatedAt: at(5) }, now: NOW })).toBeNull();
    expect(whereMotionOf({ language: 'fr', headline: undefined, location: { motion: 'stationary', updatedAt: at(0) }, now: NOW })).toBeNull();
    expect(whereMotionOf({ language: 'fr', headline: undefined, location: { updatedAt: at(0) }, now: NOW })).toBeNull();
  });
});
