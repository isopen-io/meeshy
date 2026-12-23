import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadStepsCatalog } from '@/lib/i18n-steps-catalog';
import { loadUnwellCatalog } from '@/lib/i18n-unwell-catalog';
import type { CardOverflow } from '@/lib/map/unified-map-people';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UnifiedMapPersonCard, type PersonCardModel } from './unified-map-person-card';

/**
 * LA PLAQUE DIT CE QUE VIT LA PERSONNE (#25271, iso `UnifiedMapPersonCard.vitalsLine` d'iOS #25267) : sous « où ·
 * quand », une ligne de glyphes et de valeurs courtes — le malaise d'abord, en couleur d'alerte, puis la dispo pour un
 * appel, les pas du jour et la dernière présence — que le lecteur d'écran entend en phrases entières. Son avatar est
 * l'avatar complet (humeur, anneau de story qui ouvre la story), et son ⋯ demande « Tu vas bien ? » et « Dispo pour
 * un appel ? ».
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadCirclesCatalog('fr'), loadUnwellCatalog('fr'), loadCallAvailabilityCatalog('fr'), loadStepsCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const NOW = Date.parse('2026-12-21T15:00:00Z');

const lively = {
  unwell: { since: '2026-12-21T14:10:00Z', expiresAt: '2026-12-21T20:00:00Z' },
  callAvailability: { until: '2026-12-21T18:30:00Z' },
  activity: { steps: 6_400, expiresAt: '2026-12-22T23:59:00Z' },
  presence: 'offline' as const,
  lastActiveAt: '2026-12-21T14:48:00Z',
};

const model = (overrides: Partial<PersonCardModel> = {}): PersonCardModel => ({
  id: 'awa',
  name: 'Awa',
  avatar: undefined,
  presence: 'offline',
  circle: 'BLOOD',
  precision: 'exact',
  updatedAt: '2026-12-21T14:58:00Z',
  expiresAt: '2026-12-21T16:00:00Z',
  motion: undefined,
  distance: { kind: 'unknown' },
  directions: 'https://www.google.com/maps/dir/?api=1&destination=48.86%2C2.33',
  actions: ['call', 'write'],
  overflow: ['askWellbeing', 'askCall'],
  battery: undefined,
  listening: undefined,
  vitals: lively,
  ...overrides,
});

const card = ({ person = model(), onOverflow = () => undefined }: { readonly person?: PersonCardModel; readonly onOverflow?: (item: CardOverflow) => void } = {}) => (
  <UnifiedMapPersonCard
    language="fr"
    model={person}
    now={NOW}
    handlers={{ onCall: () => undefined, onWrite: () => undefined, talkie: undefined, onBring: () => undefined, onOverflow, onAuthorizeLocation: () => undefined, onStep: () => undefined }}
  />
);

const vitalKinds = (node: HTMLElement): readonly (string | null)[] => [...node.querySelectorAll('[data-unified-map-card-vital]')].map((item) => item.getAttribute('data-unified-map-card-vital'));

describe('la ligne de ce que vit la personne', () => {
  test('sous un Sang, le malaise d’abord, puis la dispo, les pas, la dernière présence', async () => {
    const node = await mount(card());
    expect(vitalKinds(node)).toEqual(['unwell', 'callAvailable', 'steps', 'lastSeen']);
    const line = node.querySelector<HTMLElement>('[data-unified-map-card-vitals]');
    expect(line?.textContent?.replace(/\s/g, ' ')).toContain('6 400 pas');
    expect(line?.textContent).toContain('il y a 12 min');
  });

  test('le malaise est en couleur d’alerte, la dispo en couleur d’accord', async () => {
    const node = await mount(card());
    expect(node.querySelector<HTMLElement>('[data-unified-map-card-vital="unwell"]')?.style.color).toBe('var(--color-warn)');
    expect(node.querySelector<HTMLElement>('[data-unified-map-card-vital="callAvailable"]')?.style.color).toBe('var(--color-ok)');
  });

  test('sous un Ami, ni malaise ni pas : ce que le cercle ferme est absent', async () => {
    const node = await mount(card({ person: model({ circle: 'FRIEND' }) }));
    expect(vitalKinds(node)).toEqual(['callAvailable', 'lastSeen']);
  });

  test('en ligne, pas de « vu il y a » : le point vert le dit déjà', async () => {
    const node = await mount(card({ person: model({ presence: 'online', vitals: { ...lively, presence: 'online' } }) }));
    expect(vitalKinds(node)).not.toContain('lastSeen');
  });

  test('rien de servi : la ligne n’est pas montée', async () => {
    const node = await mount(card({ person: model({ vitals: {} }) }));
    expect(node.querySelector('[data-unified-map-card-vitals]')).toBeNull();
  });

  test('le lecteur d’écran entend les phrases entières, et pas les valeurs courtes', async () => {
    const node = await mount(card());
    const section = node.querySelector<HTMLElement>('[data-unified-map-card="awa"]');
    const said = (section?.getAttribute('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => node.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ')
      .replace(/\s/g, ' ');
    expect(said).toContain('Ne se sent pas bien depuis');
    expect(said).toContain('Dispo pour un appel jusqu’à');
    expect(said).toContain('6 400 pas aujourd’hui');
    expect(said).toContain('Vu il y a 12 minutes');
    expect(node.querySelector('[data-unified-map-card-vitals]')?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('l’avatar de la plaque est l’avatar complet', () => {
  test('son humeur se peint', async () => {
    const node = await mount(card({ person: model({ mood: '🌞' }) }));
    expect(node.querySelector('[data-mood] [data-drawn-glyph]')?.getAttribute('data-drawn-glyph')).toBe('🌞');
  });

  test('une story non vue : l’anneau, et l’avatar l’ouvre', async () => {
    const node = await mount(card({ person: model({ storyRing: { entryStoryId: 'st-1', unseen: true } }) }));
    expect(node.querySelector('[data-story-ring="unseen"]')).not.toBeNull();
    const link = node.querySelector<HTMLAnchorElement>('a[aria-label="Voir la story de Awa"]');
    expect(link?.getAttribute('href')).toContain('st-1');
    expect(link?.closest('[aria-hidden="true"]')).toBeNull();
  });
});

describe('« Tu vas bien ? » et « Dispo pour un appel ? » derrière ⋯', () => {
  test('les deux entrées se nomment et remettent leur geste à l’hôte', async () => {
    const asked: CardOverflow[] = [];
    const node = await mount(card({ onOverflow: (item) => asked.push(item) }));
    await click(node.querySelector<HTMLButtonElement>('button[aria-label="Plus d’actions"]'));
    const entries = [...node.querySelectorAll<HTMLButtonElement>('[data-unified-map-card-more]')];
    expect(entries.map((entry) => entry.textContent)).toEqual(['Tu vas bien ?', 'Dispo pour un appel ?']);
    for (const entry of entries) await click(entry);
    expect(asked).toEqual(['askWellbeing', 'askCall']);
  });
});
