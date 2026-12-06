import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { loadUnwellCatalog } from '@/lib/i18n-unwell-catalog';
import { UNWELL_MINE_QUERY_KEY, UNWELL_STATES_QUERY_KEY, clearUnwellState, receiveUnwellState } from '@/lib/unwell/unwell-live';
import { localSinceText } from '@/lib/view/local-since';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadUnwellLine } from './thread-unwell-line';

/**
 * « NE SE SENT PAS BIEN » DANS L'EN-TÊTE D'UN DIRECT (#18749) — sous le nom du Sang, tant que l'état est servi et non
 * expiré ; il s'efface à `unwell:cleared`. Jamais un message de la conversation, jamais mon propre signal.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadUnwellCatalog('fr');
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
    const since = new Date(Date.now() - 600_000).toISOString();
    receiveUnwellState(client, { userId: AWA, since, expiresAt: new Date(Date.now() + 3_600_000).toISOString() }, Date.now());
    const host = await mount(<ThreadUnwellLine userId={AWA} language="fr" client={client} />);
    await settle();
    const line = host.querySelector('[data-thread-unwell]');
    expect(line?.textContent).toBe(`Ne se sent pas bien depuis ${localSinceText('fr', since, { now: Date.now() })}`);
    expect(line?.querySelector('[data-unwell-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => clearUnwellState(client, AWA));
    await settle();
    expect(host.querySelector('[data-thread-unwell]')).toBeNull();
  });

  test('un état expiré ne s’affiche pas, même sans effacement', async () => {
    const client = new QueryClient();
    client.setQueryData(UNWELL_STATES_QUERY_KEY, { [AWA]: { userId: AWA, since: new Date(Date.now() - 13 * 3_600_000).toISOString(), expiresAt: new Date(Date.now() - 60_000).toISOString() } });
    const host = await mount(<ThreadUnwellLine userId={AWA} language="fr" client={client} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('sans état, dans un groupe, ou mon propre signal : rien', async () => {
    const client = new QueryClient();
    client.setQueryData(UNWELL_MINE_QUERY_KEY, { since: new Date().toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), servedCount: 2 });
    const none = await mount(<ThreadUnwellLine userId={AWA} language="fr" client={client} />);
    const group = await mount(<ThreadUnwellLine userId={undefined} language="fr" client={client} />);
    await settle();
    expect(none.innerHTML).toBe('');
    expect(group.innerHTML).toBe('');
  });
});
