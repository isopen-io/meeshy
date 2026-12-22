import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { resolveEngagementProgress } from '@meeshy/shared/utils/engagement-progress';

import { GameDetailHost } from '@/components/game-detail-sheet';
import type { EngagementWithGame } from '@/lib/api/engagement';
import { ENGAGEMENT_PROGRESS_FIXTURE } from '@/lib/api/engagement-fixture';
import { GAME_EXTRAS_TODAY } from '@/lib/api/game-fixture';
import { loadGameCatalog, translateGame } from '@/lib/i18n-game-catalog';
import { detailStore } from '@/lib/view/detail-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BadgesBody } from './progression-badges';
import { ConceptFiche } from './progression-concept';
import type { GameActions } from './progression-game-actions';
import { AxisRow } from './progression-parts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const GUIDE_HREF = '/me/progression/regles?section=badges';

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression/concept/badges' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadGameCatalog('fr');
});
afterEach(() => {
  act(() => detailStore.close());
  mounter.unmountAll();
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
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
const progress: EngagementWithGame = resolveEngagementProgress(ENGAGEMENT_PROGRESS_FIXTURE);

const dom = (html: string): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host;
};

const badgesFiche = (): HTMLElement => dom(renderToStaticMarkup(<ConceptFiche concept="badges" progress={progress} host={{ actions: idle, online: true }} now={NOW} />));

describe('la fiche des Badges montre l’étagère des médailles gagnées, comme iOS', () => {
  test('une rangée par médaille gagnée, aucune pour un axe sans médaille', () => {
    const shelf = badgesFiche().querySelector('[data-badge-shelf]');
    if (shelf === null) throw new Error('étagère absente de la fiche');
    const earned = progress.axes.filter((axis) => axis.reachedCount > 0);
    expect(earned.length).toBeGreaterThan(0);
    expect(earned.length).toBeLessThan(progress.axes.length);
    expect(shelf.querySelectorAll('[data-axis-row]')).toHaveLength(earned.length);
    for (const axis of progress.axes) {
      expect(shelf.querySelector(`[data-axis-row="${axis.axisKey}"]`) !== null).toBe(axis.reachedCount > 0);
    }
  });

  test('une famille sans médaille gagnée n’a pas de carte', () => {
    const shelf = badgesFiche().querySelector('[data-badge-shelf]');
    const earnedFamilies = new Set(progress.axes.filter((axis) => axis.reachedCount > 0).map((axis) => axis.family));
    const shown = [...(shelf?.querySelectorAll('[data-badge-family]') ?? [])].map((node) => node.getAttribute('data-badge-family'));
    expect(new Set(shown)).toEqual(earnedFamilies);
  });

  test('l’étagère se suit de la porte « Comprendre les médailles », une rangée du jeu', () => {
    const door = badgesFiche().querySelector<HTMLAnchorElement>('[data-badge-shelf] ~ a[data-badge-guide-link]');
    expect(door?.getAttribute('data-progression-row')).toBe('badges-guide');
    expect(door?.getAttribute('href')).toBe(GUIDE_HREF);
  });
});

describe('« Comprendre les médailles » est la même rangée partout', () => {
  test('sur la page Badges', () => {
    const door = dom(renderToStaticMarkup(<BadgesBody progress={progress} />)).querySelector('a[data-badge-guide-link]');
    expect(door?.getAttribute('data-progression-row')).toBe('badges-guide');
    expect(door?.querySelector('[data-row-glyph="question"]')).not.toBeNull();
  });

  test('dans la modale d’un badge, et la toucher ferme la modale', async () => {
    const axis = progress.axes.find((candidate) => candidate.axisKey === 'content.story');
    if (axis === undefined) throw new Error('axe absent');
    const host = await mounter.mount(
      <>
        <ul>
          <AxisRow axis={axis} />
        </ul>
        <GameDetailHost progress={progress} />
      </>,
    );
    await mounter.click(host.querySelector<HTMLButtonElement>('button[data-detail]'));
    const door = document.querySelector<HTMLAnchorElement>('dialog[data-game-detail] a[data-badge-guide-link]');
    expect(door?.getAttribute('data-progression-row')).toBe('badges-guide');
    expect(door?.querySelector('[data-row-glyph="question"]')).not.toBeNull();
    await mounter.click(door);
    expect(document.querySelector('dialog[data-game-detail]')).toBeNull();
  });
});

describe('« Voir la fiche » est une rangée, l’action de l’élément reste le seul bouton plein', () => {
  test('la modale d’un badge ouverte hors de sa fiche', async () => {
    const axis = progress.axes.find((candidate) => candidate.axisKey === 'content.story');
    if (axis === undefined) throw new Error('axe absent');
    const host = await mounter.mount(
      <>
        <ul>
          <AxisRow axis={axis} />
        </ul>
        <GameDetailHost progress={progress} />
      </>,
    );
    await mounter.click(host.querySelector<HTMLButtonElement>('button[data-detail]'));
    const fiche = document.querySelector<HTMLAnchorElement>('dialog[data-game-detail] a[data-detail-fiche]');
    if (fiche === null) throw new Error('« Voir la fiche » absent');
    expect(fiche.getAttribute('data-progression-row')).toBe('detail-fiche');
    expect(fiche.textContent).toContain(translateGame('fr', 'game.detail.see_fiche'));
    expect(fiche.getAttribute('data-detail-fiche')).toBe('badges');
    expect(fiche.textContent).toContain(translateGame('fr', 'game.concept.badges.name'));
    expect(fiche.getAttribute('style') ?? '').not.toContain('background-color: var(--color-ios-brand)');
    expect(document.querySelectorAll('dialog[data-game-detail] [style*="background-color: var(--color-ios-brand)"]')).toHaveLength(0);
    await mounter.click(fiche);
    expect(document.querySelector('dialog[data-game-detail]')).toBeNull();
  });
});
