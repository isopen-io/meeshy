import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { RAIL_ME, railEntries } from '@/lib/map/unified-map-people';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UnifiedMapPersonCard, type PersonCardModel } from './unified-map-person-card';
import { UnifiedMapRail, type RailFace } from './unified-map-rail';

/**
 * **LE RAIL ET LA FICHE D'UNE PERSONNE SUR LA CARTE** (#22652, iso `UnifiedMapPeopleRail` et `UnifiedMapPersonCard`
 * d'iOS) — le rail est l'index des personnes : moi, puis du plus près au plus loin, puis les partages finis, estompés,
 * qu'on redemande. La fiche dit qui, où et depuis quand, à quelle distance de moi, ce que le lien montre, et offre
 * les actions que le lien ouvre ; le reste derrière ⋯.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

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

const faces: Readonly<Record<string, RailFace>> = {
  awa: { name: 'Awa', avatar: undefined, presence: undefined },
  leo: { name: 'Léo', avatar: undefined, presence: undefined },
  sofia: { name: 'Sofia', avatar: undefined, presence: undefined },
};

const rail = (props: { readonly expanded?: boolean; readonly calls?: string[] } = {}) => {
  const calls = props.calls ?? [];
  return (
    <UnifiedMapRail
      language="fr"
      expanded={props.expanded ?? true}
      entries={railEntries({ rail: ['awa', 'leo'], ended: ['sofia'], selected: 'leo' })}
      faceOf={(id) => faces[id] ?? { name: 'Quelqu’un', avatar: undefined, presence: undefined }}
      me={{ name: 'Moi', avatar: undefined, presence: undefined }}
      onMe={() => calls.push('me')}
      onPerson={(id) => calls.push(`person:${id}`)}
      onEnded={(id) => calls.push(`ended:${id}`)}
      onExpand={() => calls.push('expand')}
    />
  );
};

describe('le rail', () => {
  test('moi d’abord, puis les personnes dans l’ordre, la choisie marquée, puis le partage fini, estompé', async () => {
    const node = await mount(rail());
    const entries = [...node.querySelectorAll<HTMLElement>('[data-unified-map-rail-entry]')];
    expect(entries.map((entry) => entry.getAttribute('data-unified-map-rail-entry'))).toEqual([RAIL_ME, 'awa', 'leo', 'sofia']);
    expect(entries.map((entry) => entry.getAttribute('aria-label'))).toEqual(['Ma position', 'Awa', 'Léo', 'Sofia, partage terminé · redemander']);
    expect(entries[2]?.getAttribute('aria-current')).toBe('true');
    expect(entries[3]?.getAttribute('data-kind')).toBe('ended');
    expect(node.querySelector('[data-unified-map-rail]')?.getAttribute('aria-label')).toBe('Personnes sur la carte');
  });

  test('chaque entrée fait son geste : moi ouvre ma fiche, une personne la choisit, un partage fini se redemande', async () => {
    const calls: string[] = [];
    const node = await mount(rail({ calls }));
    await click(node.querySelector<HTMLElement>(`[data-unified-map-rail-entry="${RAIL_ME}"]`));
    await click(node.querySelector<HTMLElement>('[data-unified-map-rail-entry="awa"]'));
    await click(node.querySelector<HTMLElement>('[data-unified-map-rail-entry="sofia"]'));
    expect(calls).toEqual(['me', 'person:awa', 'ended:sofia']);
  });

  test('côté publications, il se replie en poignée : le premier avatar et le nombre des autres', async () => {
    const calls: string[] = [];
    const node = await mount(rail({ expanded: false, calls }));
    const handle = node.querySelector<HTMLElement>('[data-unified-map-rail-handle]');
    expect(handle?.getAttribute('aria-label')).toBe('Afficher mes amis');
    expect(handle?.textContent).toContain('+1');
    expect(node.querySelector('[data-unified-map-rail-entry]')).toBeNull();
    await click(handle);
    expect(calls).toEqual(['expand']);
  });
});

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
  actions: ['call', 'write', 'talkie', 'bring'],
  overflow: ['directions', 'shareMine', 'askExtend'],
  battery: undefined,
  listening: undefined,
  ...overrides,
});

const card = (props: { readonly model?: PersonCardModel; readonly calls?: string[] } = {}) => {
  const calls = props.calls ?? [];
  return (
    <UnifiedMapPersonCard
      language="fr"
      model={props.model ?? model()}
      now={NOW}
      handlers={{
        onCall: () => calls.push('call'),
        onWrite: () => calls.push('write'),
        talkie: { press: () => calls.push('talkie:press'), release: () => calls.push('talkie:release') },
        onBring: () => calls.push('bring'),
        onOverflow: (item) => calls.push(`more:${item}`),
        onAuthorizeLocation: () => calls.push('authorize'),
        onStep: (direction) => calls.push(`step:${direction}`),
      }}
    />
  );
};

describe('la fiche d’une personne', () => {
  test('qui, son cercle, où et depuis quand, à quelle distance de moi', async () => {
    const node = await mount(card());
    const text = node.textContent ?? '';
    expect(node.querySelector('[data-unified-map-card="leo"] h3')?.textContent).toBe('Léo');
    expect(node.querySelector('[data-unified-map-card-circle]')?.textContent).toContain('Proche');
    expect(text).toContain('Position exacte');
    expect(text).toMatch(/1,1\s?km · 14 min à pied/);
  });

  test('un partage flou ne dit qu’« à environ », jamais un chiffre plus fin', async () => {
    const node = await mount(card({ model: model({ precision: 'neighborhood', distance: { kind: 'approximate', meters: 9_000 } }) }));
    expect(node.textContent ?? '').toMatch(/à environ 9\s?km/);
  });

  test('sans ma position, la distance devient une invitation à l’autoriser', async () => {
    const calls: string[] = [];
    const node = await mount(card({ model: model({ distance: { kind: 'unknown' } }), calls }));
    await click(buttonNamed(node, 'Voir la distance : autoriser ma position'));
    expect(calls).toEqual(['authorize']);
  });

  test('ce que le lien montre : le déplacement frais, le temps restant', async () => {
    const node = await mount(card());
    expect(node.querySelector('[data-unified-map-card-motion]')?.textContent).toContain('À vélo');
    expect(node.querySelector('[data-unified-map-card-remaining]')?.textContent).toContain('encore');
  });

  test('un déplacement trop ancien ne se dit pas', async () => {
    const node = await mount(card({ model: model({ updatedAt: '2026-12-07T09:40:00Z' }) }));
    expect(node.querySelector('[data-unified-map-card-motion]')).toBeNull();
  });

  test('les actions que le lien ouvre, et rien d’autre : sans talkie, pas de bouton talkie', async () => {
    const calls: string[] = [];
    const node = await mount(card({ model: model({ circle: 'FRIEND', actions: ['call', 'write', 'bring'] }), calls }));
    expect(node.querySelector('[data-unified-map-card-action="talkie"]')).toBeNull();
    await click(node.querySelector<HTMLElement>('[data-unified-map-card-action="call"] button'));
    await click(node.querySelector<HTMLElement>('[data-unified-map-card-action="write"] button'));
    await click(node.querySelector<HTMLElement>('[data-unified-map-card-action="bring"] button'));
    expect(calls).toEqual(['call', 'write', 'bring']);
  });

  test('le talkie se tient : appuyer parle, relâcher se tait', async () => {
    const calls: string[] = [];
    const node = await mount(card({ calls }));
    const talkie = node.querySelector<HTMLElement>('[data-unified-map-card-action="talkie"] button');
    talkie?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
    talkie?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    expect(calls).toEqual(['talkie:press', 'talkie:release']);
  });

  test('⋯ déplie le reste : itinéraire, partager la mienne, prolonger', async () => {
    const calls: string[] = [];
    const node = await mount(card({ calls }));
    const more = node.querySelector<HTMLElement>('button[aria-label="Plus d’actions"]');
    expect(more?.getAttribute('aria-expanded')).toBe('false');
    await click(more);
    expect(more?.getAttribute('aria-expanded')).toBe('true');
    const items = [...node.querySelectorAll<HTMLElement>('[data-unified-map-card-more]')].map((item) => item.textContent?.trim());
    expect(items).toEqual(['Itinéraire', 'Partager la mienne', 'Demander de prolonger']);
    await click(buttonNamed(node, 'Demander de prolonger'));
    expect(calls).toEqual(['more:askExtend']);
  });

  test('↑ et ↓ passent à la personne voisine', async () => {
    const calls: string[] = [];
    const node = await mount(card({ calls }));
    const section = node.querySelector<HTMLElement>('[data-unified-map-card="leo"]');
    section?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    section?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(calls).toEqual(['step:next', 'step:previous']);
  });
});
