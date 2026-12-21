import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { resolveEngagementProgress } from '@meeshy/shared/utils/engagement-progress';
import { PROGRESSION_CONCEPTS, type ProgressionConcept } from '@meeshy/shared/utils/progression-layout';

import type { EngagementWithGame } from '@/lib/api/engagement';
import { ENGAGEMENT_PROGRESS_FIXTURE } from '@/lib/api/engagement-fixture';
import { GAME_EXTRAS_TODAY, gameBlockWithExtrasFixture } from '@/lib/api/game-fixture';
import { ROW_GLYPH } from '@/lib/game/progression-nav';
import { loadGameCatalog } from '@/lib/i18n-game-catalog';
import { conceptView } from '@/lib/view/progression-concepts';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProgressionBody } from './progression';
import { ConceptFiche } from './progression-concept';
import type { GameActions } from './progression-game-actions';

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  await loadGameCatalog('fr');
});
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

const dom = (html: string): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host;
};

const hub = (): HTMLElement => dom(renderToStaticMarkup(<ProgressionBody progress={playing} now={NOW} />));
const fiche = (concept: ProgressionConcept): HTMLElement =>
  dom(renderToStaticMarkup(<ConceptFiche concept={concept} progress={playing} host={{ actions: idle, online: true }} now={NOW} />));

const glyphOf = (row: Element | null): string | null => row?.querySelector('[data-row-glyph]')?.getAttribute('data-row-glyph') ?? null;

describe('chaque rangée de Progression a son pictogramme, comme iOS (#25400)', () => {
  test('la première page : la Chronique, les règles et les réglages se distinguent au premier regard', () => {
    const page = hub();
    expect(glyphOf(page.querySelector('[data-progression-row="carnet"]'))).toBe('book');
    expect(glyphOf(page.querySelector('[data-rules-door]'))).toBe('question');
    expect(glyphOf(page.querySelector('[data-progression-row="reglages"]'))).toBe('gear');
  });

  test('la porte « Comment ça marche » a UNE forme : la rangée pleine, sur la première page comme sur une fiche', () => {
    for (const page of [hub(), fiche('flame')]) {
      const door = page.querySelector<HTMLAnchorElement>('a[data-rules-door]');
      expect(door?.hasAttribute('data-progression-row')).toBe(true);
      expect(door?.className ?? '').not.toContain('self-start');
      expect(glyphOf(door)).toBe('question');
      expect(door?.style.minHeight).toBe('44px');
    }
  });

  test('« Aller plus loin » : chaque sous-page prend le pictogramme de sa table', () => {
    for (const concept of PROGRESSION_CONCEPTS) {
      for (const more of conceptView(concept, playing, NOW).more) {
        const row = fiche(concept).querySelector(`[data-fiche-section="more"] [data-progression-row="${more.to}"]`);
        expect({ concept, glyph: glyphOf(row) }).toEqual({ concept, glyph: ROW_GLYPH[more.to] });
      }
    }
    expect(new Set(Object.values(ROW_GLYPH)).size).toBe(Object.keys(ROW_GLYPH).length);
  });
});

describe('une fiche n’a qu’une hiérarchie de section, comme iOS (#25400)', () => {
  test('chaque section titrée porte son titre HORS de la carte, puis la carte', () => {
    for (const concept of PROGRESSION_CONCEPTS) {
      const page = fiche(concept);
      for (const id of ['where', 'what', 'earn', 'use']) {
        const section = page.querySelector(`section[data-fiche-section="${id}"]`);
        if (section === null) continue;
        const [title, card] = [...section.children];
        expect({ concept, id, title: title?.tagName, card: card?.hasAttribute('data-fiche-card') }).toEqual({ concept, id, title: 'H2', card: true });
        expect(card?.querySelector('h2')).toBeNull();
      }
    }
  });
});
