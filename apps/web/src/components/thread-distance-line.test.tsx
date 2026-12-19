import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { BLOOD_DISTANCE_QUERY_KEY, clearBloodDistance, receiveBloodDistance } from '@/lib/blood-distance/distance-states';
import { loadDistanceCatalog } from '@/lib/i18n-distance-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadDistanceLine } from './thread-distance-line';

/**
 * LA DISTANCE D'UN SANG DANS L'EN-TÊTE D'UN DIRECT (#18752) — « à 3,2 km » sous le nom du Sang, tant que l'état est
 * servi et non expiré, et « Awa est à 3,2 kilomètres » pour un lecteur d'écran ; elle s'efface à
 * `blood-distance:cleared`. Jamais un message de la conversation.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadDistanceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
const plain = (text: string | null | undefined): string => (text ?? '').replace(/[  ]/g, ' ');

const served = (meters: number, bucket: 'near' | 'meters' | 'km', expiresInMs = 600_000) => ({
  userId: AWA,
  distance: { meters, bucket },
  measuredAt: new Date(Date.now() - 60_000).toISOString(),
  expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
});

describe('la ligne de distance de l’en-tête', () => {
  test('un état servi se dit sous le nom, muet pour les yeux, en toutes lettres pour l’oreille, puis s’efface', async () => {
    const client = new QueryClient();
    receiveBloodDistance(client, served(3200, 'km'), Date.now());
    const host = await mount(<ThreadDistanceLine userId={AWA} name="Awa" language="fr" client={client} />);
    await settle();
    const line = host.querySelector('[data-thread-distance="km"]');
    expect(plain(line?.querySelector('[aria-hidden="true"]:not(svg)')?.textContent)).toBe('à 3,2 km');
    expect(plain(line?.querySelector('.sr-only')?.textContent)).toBe('Awa est à 3,2 kilomètres');
    expect(line?.querySelector('[data-distance-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => clearBloodDistance(client, AWA));
    await settle();
    expect(host.querySelector('[data-thread-distance]')).toBeNull();
  });

  test('« tout près », sans chiffre', async () => {
    const client = new QueryClient();
    receiveBloodDistance(client, served(0, 'near'), Date.now());
    const host = await mount(<ThreadDistanceLine userId={AWA} name="Awa" language="fr" client={client} />);
    await settle();
    expect(host.querySelector('[data-thread-distance="near"] .sr-only')?.textContent).toBe('Awa est tout près');
  });

  test('un état expiré ne s’affiche pas, même sans effacement', async () => {
    const client = new QueryClient();
    client.setQueryData(BLOOD_DISTANCE_QUERY_KEY, { [AWA]: served(400, 'meters', -60_000) });
    const host = await mount(<ThreadDistanceLine userId={AWA} name="Awa" language="fr" client={client} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('sans état, ou dans un groupe : rien', async () => {
    const host = await mount(<ThreadDistanceLine userId={undefined} name="Groupe" language="fr" client={new QueryClient()} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });
});
