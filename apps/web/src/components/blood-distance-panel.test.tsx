import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { clearBloodDistance, receiveBloodDistance } from '@/lib/blood-distance/distance-states';
import { loadDistanceCatalog } from '@/lib/i18n-distance-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationDistanceSection, ProfileDistanceRow } from './blood-distance-panel';

/**
 * LA DISTANCE D'UN SANG DANS LA FICHE ET LE PROFIL (#18752) — « à 3,2 km » tant que l'état est servi et non expiré,
 * « Awa est à 3,2 kilomètres » pour un lecteur d'écran ; rien sans état. Aucun interrupteur : la distance se coupe par
 * les réglages de la position du Sang.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadDistanceCatalog('fr'), loadDistanceCatalog('en')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
const plain = (text: string | null | undefined): string => (text ?? '').replace(/[  ]/g, ' ');

const serve = (client: QueryClient, meters: number, bucket: 'near' | 'meters' | 'km'): void =>
  receiveBloodDistance(client, { userId: AWA, distance: { meters, bucket }, measuredAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString() }, Date.now());

describe('la section « Distance » de la fiche', () => {
  test('un état servi : le titre, le texte court, et le libellé complet du groupe', async () => {
    const client = new QueryClient();
    serve(client, 400, 'meters');
    const host = await mount(<ConversationDistanceSection userId={AWA} name="Awa" language="fr" client={client} />);
    await settle();
    const detail = host.querySelector('[data-distance-detail="meters"]');
    expect(plain(detail?.getAttribute('aria-label'))).toBe('Awa est à 400 mètres');
    expect(plain(detail?.textContent)).toBe('à 400 m');
    expect(host.textContent).toContain('Distance');
    expect(host.querySelector('input,button[role="switch"],[role="switch"]')).toBeNull();
  });

  test('sans état : rien, et l’effacement retire la section', async () => {
    const client = new QueryClient();
    const empty = await mount(<ConversationDistanceSection userId={AWA} name="Awa" language="fr" client={client} />);
    await settle();
    expect(empty.innerHTML).toBe('');
    serve(client, 3200, 'km');
    const host = await mount(<ConversationDistanceSection userId={AWA} name="Awa" language="fr" client={client} />);
    await settle();
    expect(host.querySelector('[data-distance-detail="km"]')).not.toBeNull();
    await act(async () => clearBloodDistance(client, AWA));
    await settle();
    expect(host.querySelector('[data-distance-detail]')).toBeNull();
  });
});

describe('la rangée « Distance » du profil', () => {
  test('dans la langue du lecteur, au nom affiché', async () => {
    const client = new QueryClient();
    serve(client, 12_000, 'km');
    const host = await mount(<ProfileDistanceRow language="en" person={{ id: AWA, username: 'awa', displayName: 'Awa D.' }} client={client} />);
    await settle();
    const detail = host.querySelector('[data-profile-distance] [data-distance-detail="km"]');
    expect(plain(detail?.getAttribute('aria-label'))).toBe('Awa D. is 12 kilometers away');
    expect(plain(detail?.textContent)).toBe('12 km away');
  });

  test('« tout près »', async () => {
    const client = new QueryClient();
    serve(client, 0, 'near');
    const host = await mount(<ProfileDistanceRow language="fr" person={{ id: AWA, username: 'awa' }} client={client} />);
    await settle();
    expect(host.querySelector('[data-distance-detail="near"]')?.getAttribute('aria-label')).toBe('awa est tout près');
  });

  test('sans état : rien', async () => {
    const host = await mount(<ProfileDistanceRow language="fr" person={{ id: AWA, username: 'awa' }} client={new QueryClient()} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });
});
