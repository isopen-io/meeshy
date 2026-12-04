import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { CALL_AVAILABILITY_MINE_QUERY_KEY, CALL_AVAILABILITY_STATES_QUERY_KEY, clearCallAvailabilityState, receiveCallAvailabilityState } from '@/lib/call-availability/call-availability-live';
import { untilClockText } from '@/lib/call-availability/call-availability-view';
import { loadCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadCallAvailabilityLine } from './thread-call-availability-line';

/**
 * « DISPO POUR UN APPEL » DANS L'EN-TÊTE D'UN DIRECT (#18743) — sous le nom de l'Ami, tant que l'état est servi et que sa
 * fin n'est pas passée ; il s'efface à `call-availability:cleared`. Jamais un message de la conversation, jamais mon
 * propre statut.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCallAvailabilityCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

describe('la ligne de l’en-tête', () => {
  test('un état servi se dit sous le nom, avec son glyphe muet, puis s’efface', async () => {
    const client = new QueryClient();
    const until = new Date(Date.now() + 3_600_000).toISOString();
    receiveCallAvailabilityState(client, { userId: AWA, since: new Date(Date.now() - 60_000).toISOString(), until }, Date.now());
    const host = await mount(<ThreadCallAvailabilityLine userId={AWA} language="fr" client={client} />);
    await settle();
    const line = host.querySelector('[data-thread-call-availability]');
    expect(line?.textContent).toBe(`Dispo pour un appel jusqu’à ${untilClockText('fr', until)}`);
    expect(line?.querySelector('[data-call-availability-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => clearCallAvailabilityState(client, AWA));
    await settle();
    expect(host.querySelector('[data-thread-call-availability]')).toBeNull();
  });

  test('un état dont la fin est passée ne s’affiche pas, même sans effacement', async () => {
    const client = new QueryClient();
    client.setQueryData(CALL_AVAILABILITY_STATES_QUERY_KEY, { [AWA]: { userId: AWA, since: new Date(Date.now() - 3_600_000).toISOString(), until: new Date(Date.now() - 60_000).toISOString() } });
    const host = await mount(<ThreadCallAvailabilityLine userId={AWA} language="fr" client={client} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('sans état, dans un groupe, ou mon propre statut : rien', async () => {
    const client = new QueryClient();
    client.setQueryData(CALL_AVAILABILITY_MINE_QUERY_KEY, { since: new Date().toISOString(), until: new Date(Date.now() + 3_600_000).toISOString() });
    const none = await mount(<ThreadCallAvailabilityLine userId={AWA} language="fr" client={client} />);
    const group = await mount(<ThreadCallAvailabilityLine userId={undefined} language="fr" client={client} />);
    await settle();
    expect(none.innerHTML).toBe('');
    expect(group.innerHTML).toBe('');
  });
});
