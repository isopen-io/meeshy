import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { resolveEngagementProgress } from '@meeshy/shared/utils/engagement-progress';

import type { EngagementWithGame } from '@/lib/api/engagement';
import { ENGAGEMENT_PROGRESS_FIXTURE } from '@/lib/api/engagement-fixture';
import { GAME_EXTRAS_TODAY, gameBlockWithExtrasFixture } from '@/lib/api/game-fixture';
import { flameMoment, photoMomentConcept, type PhotoMoment } from '@/lib/game-photo/moments';
import { gamePrefs } from '@/lib/game/preferences';
import { loadGameCatalog } from '@/lib/i18n-game-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConceptFiche, type FicheHost } from './progression-concept';
import type { GameActions } from './progression-game-actions';

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  await loadGameCatalog('fr');
});
afterEach(() => gamePrefs.set({ celebrations: true }));
afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const idle: GameActions = {
  mint: () => undefined,
  reroll: () => undefined,
  claimChest: () => undefined,
  buyFreeze: () => undefined,
  relight: () => undefined,
  pause: () => undefined,
  chooseGoal: () => undefined,
  closeGoalSign: () => undefined,
  pending: { mint: false, rerollId: null, chest: false, freeze: false, relight: false, pause: false, goal: false },
  errors: {},
  celebration: null,
  strikeKey: 0,
};

const NOW = new Date(`${GAME_EXTRAS_TODAY}T10:00:00.000Z`);
const playing: EngagementWithGame = { ...resolveEngagementProgress(ENGAGEMENT_PROGRESS_FIXTURE), game: gameBlockWithExtrasFixture() };

const host = (offers: readonly PhotoMoment[]): FicheHost => ({ actions: idle, online: true, photo: { offers, onStart: () => undefined, onLater: () => undefined } });

const fiche = (concept: 'flame' | 'league', offers: readonly PhotoMoment[]): HTMLElement => {
  const node = document.createElement('div');
  node.innerHTML = renderToStaticMarkup(<ConceptFiche concept={concept} progress={playing} host={host(offers)} now={NOW} />);
  return node;
};

describe('la fiche d’un concept propose la photo de SON étape, comme iOS (#25400)', () => {
  const flame = flameMoment(7);

  test('une proposition de la Flamme paraît sur la fiche Flamme, sous le héros, et pas sur la fiche Ligue', () => {
    expect(photoMomentConcept(flame.emblem)).toBe('flame');
    const page = fiche('flame', [flame]);
    const offer = page.querySelector(`[data-photo-offer="${flame.id}"]`);
    expect(offer).not.toBeNull();
    const hero = page.querySelector('[data-fiche-section="hero"]');
    expect(hero !== null && offer !== null && (hero.compareDocumentPosition(offer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(fiche('league', [flame]).querySelector('[data-photo-offer]')).toBeNull();
  });

  test('célébrations éteintes : aucune proposition', () => {
    gamePrefs.set({ celebrations: false });
    expect(fiche('flame', [flame]).querySelector('[data-photo-offer]')).toBeNull();
  });
});
