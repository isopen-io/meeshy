import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StoryUnavailable } from './story-unavailable';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

describe('StoryUnavailable — « Story introuvable » et hors ligne', () => {
  test('le corps n’offre qu’une action, « Réessayer » : la croix du coin reste la seule sortie', async () => {
    const calls: string[] = [];
    const host = await mounter.mount(<StoryUnavailable language="fr" online onRetry={() => calls.push('retry')} />);
    const actions = [...host.querySelectorAll('button, a')].map((el) => el.textContent);
    expect(actions).toEqual(['Réessayer']);
    await mounter.click(host.querySelector('button'));
    expect(calls).toEqual(['retry']);
  });

  test('pendant le nouvel essai, « Réessayer » est occupé et ne relance rien', async () => {
    const calls: string[] = [];
    const host = await mounter.mount(<StoryUnavailable language="fr" online onRetry={() => calls.push('retry')} retrying />);
    const button = host.querySelector<HTMLButtonElement>('button');
    expect(button?.getAttribute('aria-busy')).toBe('true');
    await mounter.click(button);
    expect(calls).toEqual([]);
  });

  test('hors ligne, le titre le dit', async () => {
    const host = await mounter.mount(<StoryUnavailable language="fr" online={false} onRetry={() => undefined} />);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Hors ligne');
  });
});
