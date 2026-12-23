import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { resolveEngagementProgress } from '@meeshy/shared/utils/engagement-progress';

import type { EngagementWithGame } from '@/lib/api/engagement';
import { ENGAGEMENT_PROGRESS_FIXTURE } from '@/lib/api/engagement-fixture';
import { GAME_EXTRAS_TODAY } from '@/lib/api/game-fixture';
import { loadGameCatalog } from '@/lib/i18n-game-catalog';
import { conceptView } from '@/lib/view/progression-concepts';
import { ConceptFiche } from '@/routes/progression-concept';
import type { GameActions } from '@/routes/progression-game-actions';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConceptCard, ConceptFacts } from './progression-concept';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadGameCatalog('fr');
});
afterEach(unmountAll);
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const NOW = new Date(`${GAME_EXTRAS_TODAY}T10:00:00.000Z`);
const progress: EngagementWithGame = resolveEngagementProgress(ENGAGEMENT_PROGRESS_FIXTURE);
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

describe('une valeur qui change défile, comme GameValueRoll d’iOS (#25400)', () => {
  test('une ligne « Où j’en suis » défile à son changement, pas au premier rendu', async () => {
    const host = await mount(<ConceptFacts facts={[{ label: 'Gels', value: '1' }]} />);
    expect(host.querySelector('.kit-count-roll')).toBeNull();
    await rerender(host, <ConceptFacts facts={[{ label: 'Gels', value: '2' }]} />);
    expect(host.querySelector('.kit-count-roll')?.textContent).toBe('2');
  });

  test('la valeur d’une carte du sommaire défile à son changement', async () => {
    const view = conceptView('badges', progress, NOW);
    const host = await mount(<ConceptCard concept={view} view={progress} />);
    expect(host.querySelector('.kit-count-roll')).toBeNull();
    await rerender(host, <ConceptCard concept={{ ...view, value: `${view.value}!` }} view={progress} />);
    expect(host.querySelector('[data-concept-value] .kit-count-roll')?.textContent).toBe(`${view.value}!`);
  });

  test('la valeur du héros d’une fiche défile à son changement', async () => {
    const host = await mount(<ConceptFiche concept="badges" progress={progress} host={{ actions: idle, online: true }} now={NOW} />);
    expect(host.querySelector('[data-fiche-head] .kit-count-roll')).toBeNull();
    await rerender(host, <ConceptFiche concept="badges" progress={{ ...progress, badgesEarned: progress.badgesEarned + 1 }} host={{ actions: idle, online: true }} now={NOW} />);
    expect(host.querySelector('[data-fiche-head] .kit-count-roll')).not.toBeNull();
  });
});
