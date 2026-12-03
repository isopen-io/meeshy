import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { loadMotionCatalog } from '@/lib/i18n-motion-catalog';
import { MOTION_STATES_QUERY_KEY, clearMotionState, receiveMotionState } from '@/lib/motion/motion-states';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadMotionLine } from './thread-motion-line';

/**
 * LE MODE DE DÉPLACEMENT DANS L'EN-TÊTE D'UN DIRECT (#18742) — « En voiture depuis 12 min » sous le nom du Sang, tant
 * que l'état est servi et non expiré ; il s'efface à `motion:cleared`. Jamais un message de la conversation.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadMotionCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

describe('la ligne du mode de déplacement de l’en-tête', () => {
  test('un état servi se dit sous le nom, avec son glyphe muet, puis s’efface', async () => {
    const client = new QueryClient();
    const since = new Date(Date.now() - 12 * 60_000 - 5_000).toISOString();
    receiveMotionState(client, { userId: AWA, mode: 'automotive', since, expiresAt: new Date(Date.now() + 600_000).toISOString() }, Date.now());
    const host = await mount(<ThreadMotionLine userId={AWA} language="fr" client={client} />);
    await settle();
    const line = host.querySelector('[data-thread-motion="automotive"]');
    expect(line?.textContent).toBe('En voiture depuis 12 min');
    expect(line?.querySelector('[data-motion-glyph="automotive"]')?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => clearMotionState(client, AWA));
    await settle();
    expect(host.querySelector('[data-thread-motion]')).toBeNull();
  });

  test('un état expiré ne s’affiche pas, même sans effacement', async () => {
    const client = new QueryClient();
    client.setQueryData(MOTION_STATES_QUERY_KEY, { [AWA]: { userId: AWA, mode: 'walking', since: new Date(Date.now() - 40 * 60_000).toISOString(), expiresAt: new Date(Date.now() - 60_000).toISOString() } });
    const host = await mount(<ThreadMotionLine userId={AWA} language="fr" client={client} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('sans état, ou dans un groupe : rien', async () => {
    const host = await mount(<ThreadMotionLine userId={undefined} language="fr" client={new QueryClient()} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });
});
