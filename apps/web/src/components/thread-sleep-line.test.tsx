import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { loadSleepCatalog } from '@/lib/i18n-sleep-catalog';
import { SLEEP_STATES_QUERY_KEY, clearSleepState, receiveSleepState } from '@/lib/sleep/sleep-live';
import { sleepClockText } from '@/lib/sleep/sleep-view';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadSleepLine } from './thread-sleep-line';

/**
 * LE SOMMEIL DANS L'EN-TÊTE D'UN DIRECT (#18740) — « Dort depuis … » sous le nom du Proche, tant que l'état est servi
 * et non expiré ; il s'efface à `sleep:cleared`. Jamais un message de la conversation.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadSleepCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

describe('la ligne du sommeil de l’en-tête', () => {
  test('un état servi se dit sous le nom, avec son glyphe muet, puis s’efface', async () => {
    const client = new QueryClient();
    const since = new Date(Date.now() - 3_600_000).toISOString();
    receiveSleepState(client, { userId: AWA, state: 'asleep', since, source: 'inferred', expiresAt: new Date(Date.now() + 3_600_000).toISOString() }, Date.now());
    const host = await mount(<ThreadSleepLine userId={AWA} language="fr" client={client} />);
    await settle();
    const line = host.querySelector('[data-thread-sleep="asleep"]');
    expect(line?.textContent).toBe(`Dort depuis ${sleepClockText('fr', since)}`);
    expect(line?.querySelector('[data-sleep-glyph="asleep"]')?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => clearSleepState(client, AWA));
    await settle();
    expect(host.querySelector('[data-thread-sleep]')).toBeNull();
  });

  test('un état expiré ne s’affiche pas, même sans effacement', async () => {
    const client = new QueryClient();
    client.setQueryData(SLEEP_STATES_QUERY_KEY, { [AWA]: { userId: AWA, state: 'awake', since: new Date(Date.now() - 13 * 3_600_000).toISOString(), source: 'manual', expiresAt: new Date(Date.now() - 60_000).toISOString() } });
    const host = await mount(<ThreadSleepLine userId={AWA} language="fr" client={client} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('sans état, ou dans un groupe : rien', async () => {
    const host = await mount(<ThreadSleepLine userId={undefined} language="fr" client={new QueryClient()} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });
});
