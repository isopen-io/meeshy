import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { loadStepsCatalog } from '@/lib/i18n-steps-catalog';
import { STEPS_STATES_QUERY_KEY, clearStepsState, receiveStepsState } from '@/lib/steps/steps-live';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadStepsLine } from './thread-steps-line';

/**
 * MES SANGS ET LEURS PAS DU JOUR DANS L'EN-TÊTE D'UN DIRECT (#18750) — « 6 400 pas · 4,2 km aujourd'hui » sous le nom du
 * Sang, tant que l'état est servi, non expiré et du jour de l'émetteur ; un lecteur d'écran entend « Awa a fait 6 400
 * pas aujourd'hui, 4,2 kilomètres ». Il s'efface à `activity:cleared`. Jamais dans un groupe.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadStepsCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const AWA = 'b'.repeat(24);
const NBSP = /[  ]/g;
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));

const served = (overrides: Record<string, unknown> = {}) => ({
  userId: AWA,
  day: '2026-12-04',
  steps: 6400,
  distanceMeters: 4200,
  updatedAt: new Date(Date.now() - 600_000).toISOString(),
  expiresAt: new Date(Date.now() + 6 * 3_600_000).toISOString(),
  ...overrides,
});

describe('la ligne de l’en-tête', () => {
  test('un état servi se dit sous le nom, glyphe et texte muets, forme lue pour le lecteur d’écran, puis s’efface', async () => {
    const client = new QueryClient();
    receiveStepsState(client, served(), Date.now());
    const host = await mount(<ThreadStepsLine userId={AWA} name="Awa" language="fr" client={client} />);
    await settle();
    const line = host.querySelector('[data-thread-steps]');
    expect(line?.querySelector('[aria-hidden="true"]:not(svg)')?.textContent?.replace(NBSP, ' ')).toBe('6 400 pas · 4,2 km aujourd’hui');
    expect(line?.querySelector('.sr-only')?.textContent?.replace(NBSP, ' ')).toBe('Awa a fait 6 400 pas aujourd’hui, 4,2 kilomètres');
    expect(line?.querySelector('[data-steps-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => clearStepsState(client, AWA));
    await settle();
    expect(host.querySelector('[data-thread-steps]')).toBeNull();
  });

  test('passé le minuit local de l’émetteur (fin de service moins la grâce), rien, même encore servi', async () => {
    const client = new QueryClient();
    client.setQueryData(STEPS_STATES_QUERY_KEY, { [AWA]: served({ expiresAt: new Date(Date.now() + 3_600_000).toISOString() }) });
    const host = await mount(<ThreadStepsLine userId={AWA} name="Awa" language="fr" client={client} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('sans état, ou dans un groupe : rien', async () => {
    const client = new QueryClient();
    const none = await mount(<ThreadStepsLine userId={AWA} name="Awa" language="fr" client={client} />);
    const group = await mount(<ThreadStepsLine userId={undefined} name="Groupe" language="fr" client={client} />);
    await settle();
    expect(none.innerHTML).toBe('');
    expect(group.innerHTML).toBe('');
  });
});
