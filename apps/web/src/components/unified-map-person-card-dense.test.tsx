import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UnifiedMapPersonCard, type PersonCardModel } from './unified-map-person-card';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const NOW = Date.parse('2026-12-07T10:00:00Z');

const model = (overrides: Partial<PersonCardModel> = {}): PersonCardModel => ({
  id: 'leo',
  name: 'Léo',
  avatar: undefined,
  presence: undefined,
  circle: 'CLOSE',
  precision: 'exact',
  updatedAt: '2026-12-07T09:58:00Z',
  expiresAt: '2026-12-07T10:42:00Z',
  motion: 'cycling',
  distance: { kind: 'exact', meters: 1_100, walkingMinutes: 14 },
  directions: 'https://www.google.com/maps/dir/?api=1&destination=48.86%2C2.33',
  actions: ['call', 'write', 'talkie', 'bring'],
  overflow: ['shareMine', 'askExtend'],
  battery: undefined,
  listening: undefined,
  ...overrides,
});

const card = (props: { readonly model?: PersonCardModel; readonly talking?: boolean } = {}) => (
  <UnifiedMapPersonCard
    language="fr"
    model={props.model ?? model()}
    now={NOW}
    talking={props.talking ?? false}
    handlers={{ onCall: () => undefined, onWrite: () => undefined, talkie: { press: () => undefined, release: () => undefined }, onBring: () => undefined, onOverflow: () => undefined, onAuthorizeLocation: () => undefined, onStep: () => undefined }}
  />
);

const open = (remainingToday: number | null) => ({ available: true, perDay: remainingToday === null ? null : 3, remainingToday, resetsAt: null });

describe('la fiche dense d’une personne (#24074)', () => {
  test('marge de 12 et espace de 8, avatar de 40', async () => {
    const node = await mount(card());
    const section = node.querySelector<HTMLElement>('[data-unified-map-card="leo"]');
    expect(section?.className).toContain('gap-2');
    expect(section?.className).toContain('p-3');
    expect(section?.innerHTML).toMatch(/width: 40px/);
  });

  test('chaque action est un disque de 36 px sous lequel son mot s’écrit en 11 px ; la cible garde 44 px de large et 56 de haut', async () => {
    const node = await mount(card());
    const actions = [...node.querySelectorAll<HTMLElement>('[data-unified-map-card-action] button')];
    expect(actions).toHaveLength(4);
    actions.forEach((button) => {
      expect(button.closest('[data-kit-action]')?.getAttribute('data-size')).toBe('36');
      expect(button.querySelector<HTMLElement>('.kit-btn')?.style.getPropertyValue('--kit-btn-d')).toBe('36px');
    });
    expect(actions.map((button) => button.textContent?.trim())).toEqual(['Appeler', 'Écrire', 'Talkie', 'Bring']);
  });

  test('⋯ est dessiné à 36 px', async () => {
    const node = await mount(card());
    expect(node.querySelector<HTMLElement>('button[aria-label="Plus d’actions"]')?.style.getPropertyValue('--kit-btn-d')).toBe('36px');
  });

  test('sans signal à dire, la rangée de signaux n’est pas montée', async () => {
    const quiet = await mount(card({ model: model({ motion: undefined, expiresAt: '2026-12-07T09:59:00Z' }) }));
    expect(quiet.querySelector('[data-unified-map-card-signals]')).toBeNull();
    unmountAll();
    const moving = await mount(card());
    expect(moving.querySelector('[data-unified-map-card-signals]')?.querySelector('[data-unified-map-card-motion]')).not.toBeNull();
  });
});

describe('les boutons de la fiche sont ceux du kit (#26591)', () => {
  test('chaque action est une K32 dense, dans une grille K32 en rangée — aucun bouton maison', async () => {
    const node = await mount(card());
    const grid = node.querySelector<HTMLElement>('[data-kit-action-grid]');
    expect(grid?.querySelectorAll('[data-kit-action-row]')).toHaveLength(1);
    expect(node.querySelectorAll('[data-kit-action][data-unified-map-card-action]')).toHaveLength(4);
    expect(node.querySelector('.map-dense-action')).toBeNull();
  });

  test('sans ma position, l’itinéraire et l’autorisation rejoignent la rangée du kit', async () => {
    const node = await mount(card({ model: model({ distance: { kind: 'unknown' } }) }));
    expect(node.querySelector('[data-kit-action][data-unified-map-card-action="directions"]')).not.toBeNull();
    expect(node.querySelector('[data-kit-action][data-unified-map-card-action="authorize"]')).not.toBeNull();
  });

  test('⋯ est un bouton de verre du kit, et ses entrées des boutons du kit', async () => {
    const node = await mount(card());
    const more = node.querySelector<HTMLElement>('button[aria-label="Plus d’actions"]');
    expect(more?.classList.contains('kit-btn')).toBe(true);
    await act(async () => more?.click());
    const entries = [...node.querySelectorAll<HTMLElement>('[data-unified-map-card-more]')];
    expect(entries.length).toBeGreaterThan(0);
    entries.forEach((entry) => expect(entry.hasAttribute('data-kit-button')).toBe(true));
  });
});

describe('le Bring de la fiche (#24076)', () => {
  test('il n’en reste qu’UN : une pastille « 1 » sur l’icône, et le compte complet dans le nom', async () => {
    const node = await mount(card({ model: model({ bringAvailability: open(1) }) }));
    const bring = node.querySelector<HTMLElement>('[data-unified-map-card-action="bring"] button');
    expect(bring?.querySelector('[data-kit-action-badge]')?.textContent).toBe('1');
    expect(bring?.getAttribute('aria-label')).toBe('Bring, Restants aujourd’hui : 1');
  });

  test('plusieurs, ou sans limite : aucune pastille, aucun compte écrit', async () => {
    const several = await mount(card({ model: model({ bringAvailability: open(2) }) }));
    const bring = several.querySelector<HTMLElement>('[data-unified-map-card-action="bring"] button');
    expect(bring?.querySelector('[data-kit-action-badge]')).toBeNull();
    expect(bring?.textContent?.trim()).toBe('Bring');
    expect(bring?.getAttribute('aria-label')).toBe('Bring, Restants aujourd’hui : 2');
    unmountAll();
    const unlimited = await mount(card({ model: model({ bringAvailability: open(null) }) }));
    expect(unlimited.querySelector('[data-kit-action-badge]')).toBeNull();
  });
});

describe('le talkie de la fiche (#24075)', () => {
  test('au repos, aucun spectre', async () => {
    const node = await mount(card());
    expect(node.querySelector('[data-talkie-field]')).toBeNull();
  });

  test('tant que je lui parle, le spectre de ma voix occupe toute la fiche, derrière son contenu', async () => {
    const node = await mount(card({ talking: true }));
    const section = node.querySelector<HTMLElement>('[data-unified-map-card="leo"]');
    const field = section?.querySelector<HTMLElement>('[data-talkie-field]');
    expect(field?.parentElement).toBe(section ?? null);
    expect(field?.getAttribute('aria-hidden')).toBe('true');
    expect(field?.querySelector('canvas')).not.toBeNull();
    expect(section?.getAttribute('data-unified-map-card-talking')).toBe('');
    expect(section?.className).toContain('isolate');
  });
});
