import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';

import { resolveEngagementProgress } from '@meeshy/shared/utils/engagement-progress';

import type { EngagementWithGame } from '@/lib/api/engagement';
import { ENGAGEMENT_PROGRESS_FIXTURE } from '@/lib/api/engagement-fixture';
import { gameBlockWithExtrasFixture } from '@/lib/api/game-fixture';
import { loadGameCatalog } from '@/lib/i18n-game-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProgressionBody } from './progression';

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  await loadGameCatalog('fr');
});
afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const playing: EngagementWithGame = { ...resolveEngagementProgress(ENGAGEMENT_PROGRESS_FIXTURE), game: gameBlockWithExtrasFixture() };
const css = readFileSync(fileURLToPath(new URL('../styles/game.css', import.meta.url)), 'utf8');
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

/**
 * L'ENTRÉE EN SCÈNE DU SOMMAIRE (#25400) : les cartes montent comme sur iOS (`GameMotion.release`) — le ressort du jeu,
 * un décalage de 14 points, un départ à 0,35 d'opacité, un pas de 40 ms, jusqu'à la onzième carte.
 */
describe('les cartes du sommaire entrent sur le ressort du jeu', () => {
  test('la courbe est le ressort du jeu, jamais une courbe fixe à côté', () => {
    expect(rule('[data-game-enter]')).toContain('var(--game-spring-duration) var(--game-spring)');
    expect(css).toMatch(/--game-enter-shift:\s*14px/);
    expect(css).toMatch(/--game-enter-stagger:\s*40ms/);
    const keyframes = css.slice(css.indexOf('@keyframes gameEnter'));
    expect(keyframes.slice(0, keyframes.indexOf('to'))).toContain('opacity: 0.35');
  });

  test('le pas s’arrête à la onzième carte', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<ProgressionBody progress={playing} entering />);
    const indices = [...host.querySelectorAll<HTMLElement>('[data-game-enter]')].map((node) => node.style.getPropertyValue('--game-enter-index'));
    expect(indices.length).toBeGreaterThan(11);
    expect(indices[10]).toBe('10');
    expect(indices[11]).toBe('10');
  });
});
