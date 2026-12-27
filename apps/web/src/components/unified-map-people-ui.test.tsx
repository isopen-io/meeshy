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
  directions: 'https://www.google.com/maps/dir/?api=1&destination=48.86%2C2.33',
  actions: ['call', 'write', 'talkie', 'bring'],
  overflow: ['shareMine', 'askExtend'],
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

const visibleText = (root: HTMLElement | null | undefined): string => {
  const copy = root?.cloneNode(true) as HTMLElement | undefined;
  copy?.querySelectorAll('.sr-only').forEach((hidden) => hidden.remove());
  return copy?.textContent ?? '';
};

const accessibleName = (root: HTMLElement | null | undefined): string =>
  (root?.getAttribute('aria-labelledby') ?? '')
    .split(' ')
    .map((id) => root?.ownerDocument.getElementById(id)?.textContent ?? '')
    .join(', ');

describe('la fiche d’une personne', () => {
  test('l’avatar de la fiche porte le cercle, que la fiche n’écrit plus', async () => {
    const node = await mount(card({ model: model({ circle: 'BLOOD' }) }));
    expect(node.querySelector('[data-avatar-circle="BLOOD"]')).not.toBeNull();
  });

  test('sous le nom, l’âge seul de la position : ni précision, ni badge de cercle', async () => {
    const node = await mount(card());
    const section = node.querySelector<HTMLElement>('[data-unified-map-card="leo"]');
    expect(section?.querySelector('h3')?.textContent).toBe('Léo');
    expect(section?.querySelector('[data-unified-map-card-age]')?.textContent).toBe('il y a 2 min');
    expect(section?.querySelector('[data-unified-map-card-circle]')).toBeNull();
    expect(visibleText(section)).not.toContain('Position exacte');
    expect(visibleText(section)).not.toContain('Proche');
  });

  test('sous la minute : « à l’instant »', async () => {
    const node = await mount(card({ model: model({ updatedAt: '2026-12-07T09:59:40Z' }) }));
    expect(node.querySelector('[data-unified-map-card-age]')?.textContent).toBe('à l’instant');
  });

  test('le nom accessible de la fiche garde le cercle, la précision et la batterie servie', async () => {
    const battery = { level: 18, tone: 'low', charging: false, spoken: 'Batterie à 18 %' } as const;
    const node = await mount(card({ model: model({ battery }) }));
    expect(accessibleName(node.querySelector<HTMLElement>('[data-unified-map-card="leo"]'))).toBe('Léo, Proche, Position exacte, Batterie à 18 %');
  });

  test('la batterie vit sur l’avatar seul : aucune pastille de pourcentage', async () => {
    const battery = { level: 18, tone: 'low', charging: false, spoken: 'Batterie à 18 %' } as const;
    const node = await mount(card({ model: model({ battery }) }));
    expect(node.querySelector('[data-unified-map-card-battery]')).toBeNull();
    expect(visibleText(node.querySelector<HTMLElement>('[data-unified-map-card="leo"]'))).not.toMatch(/18\s?%/);
  });

  test('sans batterie servie, le nom accessible n’en dit rien', async () => {
    const node = await mount(card());
    expect(accessibleName(node.querySelector<HTMLElement>('[data-unified-map-card="leo"]'))).toBe('Léo, Proche, Position exacte');
  });

  test('la distance est le lien d’itinéraire : le chiffre seul, nommé « Itinéraire »', async () => {
    const node = await mount(card());
    const link = node.querySelector<HTMLAnchorElement>('a[data-unified-map-card-distance]');
    expect(link?.textContent?.replace(/\s/g, ' ')).toBe('1,1 km');
    expect(link?.getAttribute('href')).toBe('https://www.google.com/maps/dir/?api=1&destination=48.86%2C2.33');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.getAttribute('aria-label')?.replace(/\s/g, ' ')).toBe('Itinéraire, 1,1 km');
    expect(link?.className).toContain('min-h-[44px]');
  });

  test('un partage flou s’écrit « ≈ », et se dit « à environ » : jamais un chiffre plus fin', async () => {
    const node = await mount(card({ model: model({ precision: 'neighborhood', distance: { kind: 'approximate', meters: 9_000 } }) }));
    const link = node.querySelector<HTMLAnchorElement>('a[data-unified-map-card-distance]');
    expect(link?.textContent?.replace(/\s/g, ' ')).toBe('≈ 9 km');
    expect(link?.getAttribute('aria-label')?.replace(/\s/g, ' ')).toBe('Itinéraire, à environ 9 km');
  });

  test('sans ma position, l’itinéraire reste : une action du kit, nommée, qui ouvre l’app de cartes', async () => {
    const opened: string[] = [];
    const open = window.open;
    window.open = ((url?: string | URL) => {
      opened.push(String(url));
      return null;
    }) as typeof window.open;
    const node = await mount(card({ model: model({ distance: { kind: 'unknown' } }) }));
    const button = node.querySelector<HTMLButtonElement>('[data-unified-map-card-directions] button');
    expect(button?.textContent).toBe('Itinéraire');
    await click(button);
    window.open = open;
    expect(opened).toHaveLength(1);
    expect(opened[0]).toContain('destination=');
    expect(node.querySelector('[data-unified-map-card-distance]')).toBeNull();
  });

  test('sans ma position, la distance devient une invitation à l’autoriser', async () => {
    const calls: string[] = [];
    const node = await mount(card({ model: model({ distance: { kind: 'unknown' } }), calls }));
    await click(node.querySelector<HTMLButtonElement>('button[aria-label="Voir la distance : autoriser ma position"]'));
    expect(calls).toEqual(['authorize']);
  });

  test('cette invitation tient en un glyphe et un mot ; la phrase entière reste son nom (#24048)', async () => {
    const node = await mount(card({ model: model({ distance: { kind: 'unknown' } }) }));
    const button = node.querySelector<HTMLButtonElement>('[data-unified-map-card-authorize] button');
    expect(button?.textContent).toBe('Distance');
    expect(button?.querySelector('svg')).not.toBeNull();
    expect(button?.getAttribute('aria-label')).toBe('Voir la distance : autoriser ma position');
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

  test('⋯ déplie le reste : partager la mienne, prolonger — l’itinéraire est le lien de la distance', async () => {
    const calls: string[] = [];
    const node = await mount(card({ calls }));
    const more = node.querySelector<HTMLElement>('button[aria-label="Plus d’actions"]');
    expect(more?.getAttribute('aria-expanded')).toBe('false');
    expect(more?.getAttribute('style')).toContain('var(--color-ios-ink)');
    await click(more);
    expect(more?.getAttribute('aria-expanded')).toBe('true');
    const items = [...node.querySelectorAll<HTMLElement>('[data-unified-map-card-more]')].map((item) => item.textContent?.trim());
    expect(items).toEqual(['Partager la mienne', 'Demander de prolonger']);
    await click(buttonNamed(node, 'Demander de prolonger'));
    expect(calls).toEqual(['more:askExtend']);
  });

  test('sans rien derrière ⋯, pas de ⋯', async () => {
    const node = await mount(card({ model: model({ overflow: [] }) }));
    expect(node.querySelector('button[aria-label="Plus d’actions"]')).toBeNull();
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
