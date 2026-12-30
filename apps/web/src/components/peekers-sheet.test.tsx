import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import { conversationMembersQueryKey } from '@/lib/api/conversation-members';
import { peekingStore } from '@/lib/api/conversation-peeking';
import { appQueryClient } from '@/lib/api/query-client';
import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadRowMenuCatalog } from '@/lib/i18n-row-menu-catalog';
import { PEEKERS_SHEET_TEXTS } from '@/lib/interface-catalogs/peekers-sheet-texts';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';
import { closePeekersSheet, peekersSheetStore } from '@/lib/view/peekers-request';
import { loadPeekingTexts } from '@/lib/view/use-peek-spoken';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationAvatar } from './conversation-avatar';
import { LensRow } from './lens-row';
import { PeekersSheetMount } from './peekers-sheet-mount';
import { ThreadHeader } from './thread-header';

/**
 * ON VOIT QUI ÉPIE EN TOUCHANT LE REGARD (#26295) — 👀 dans l'en-tête comme
 * dans la liste principale, une modale qui dit qui (groupe) ou quand (privé),
 * à jour tant qu'elle est ouverte.
 */

const VIEWER = 'u-moi';
const T0 = new Date(2026, 11, 24, 18, 12).getTime();
const MINUTE = 60_000;
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/', width: 390, height: 844 });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadRowMenuCatalog('fr'), loadPeekingTexts(), import('./peekers-sheet')]);
});
afterEach(() => {
  act(() => closePeekersSheet());
  mounter.unmountAll();
  peekingStore.getState().clear();
  appQueryClient.removeQueries({ queryKey: conversationMembersQueryKey('c-1') });
  setSystemTime();
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const person = (id: string, displayName: string) => ({
  id: `p-${id}`,
  conversationId: 'c-1',
  userId: `u-${id}`,
  displayName,
  type: 'user',
  role: 'member',
  language: 'fr',
  isActive: true,
  isOnline: false,
  joinedAt: new Date('2026-01-01'),
  user: { id: `u-${id}`, username: id },
});

const FILET = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null } as const;

const conversation = (type: 'direct' | 'group', ring?: typeof FILET): Conversation =>
  ({
    id: 'c-1',
    type,
    title: 'Équipe Saveurs',
    status: 'active',
    visibility: 'private',
    isActive: true,
    memberCount: type === 'direct' ? 2 : 12,
    participants: type === 'direct' ? [{ ...person('awa', 'Awa'), ...(ring === undefined ? {} : { profileDecor: { avatarRing: ring } }) }] : [person('awa', 'Awa'), person('kofi', 'Kofi'), person('nadia', 'Nadia'), person('yanis', 'Yanis')],
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    lastMessageAt: new Date('2026-11-13T09:00:00.000Z'),
    unreadCount: 0,
  }) as unknown as Conversation;

type HeaderState = { readonly expanded?: boolean; readonly composing?: boolean; readonly ring?: typeof FILET };
const header = (type: 'direct' | 'group', { expanded = false, composing = false, ring }: HeaderState = {}) => (
  <>
    <ThreadHeader
      title={type === 'direct' ? 'Awa' : 'Équipe Saveurs'}
      accent="#0f766e"
      conversation={conversation(type, ring)}
      viewerId={VIEWER}
      group={type === 'group'}
      otherUnread={0}
      expanded={expanded}
      onToggleExpanded={() => undefined}
      onOpenDetails={() => undefined}
      readingMenuRows={[]}
      onSelectReadingMode={() => undefined}
      composing={composing}
    />
    <PeekersSheetMount routeKey="thread" />
  </>
);
const row = (type: 'direct' | 'group', ring?: typeof FILET) => (
  <>
    <ul>
      <LensRow conversation={conversation(type, ring)} languages={['fr']} viewerId={VIEWER} flags={{ isPinned: false, isMuted: false, isArchived: false }} unreadCount={0} onRowAction={() => undefined} />
    </ul>
    <PeekersSheetMount routeKey="thread" />
  </>
);

const peek = (...userIds: readonly string[]) => act(() => peekingStore.getState().replace('c-1', userIds));
const target = (host: ParentNode) => host.querySelector<HTMLButtonElement>('button[data-peek-target]');
const sheet = () => document.querySelector<HTMLDialogElement>('dialog[data-peekers-sheet]');
const headline = () => sheet()?.querySelector('[data-sheet-title]')?.textContent;
const people = () => [...(sheet()?.querySelectorAll('[data-peeker]') ?? [])].map((line) => line.textContent?.trim());
const spells = () => [...(sheet()?.querySelectorAll('[data-peek-spell]') ?? [])].map((line) => [...line.querySelectorAll('dd')].map((value) => value.textContent));
const open = async (host: ParentNode) => {
  await mounter.click(target(host));
  await mounter.settleUntil(() => sheet() !== null, 'la modale est montée');
};

describe('👀 dans l’en-tête d’une conversation ouverte', () => {
  test('replié, déplié ou en saisie, directe ou groupe : le signe et son bouton nommé', async () => {
    for (const type of ['direct', 'group'] as const) {
      for (const state of [{}, { expanded: true }, { composing: true }]) {
        const host = await mounter.mount(header(type, state));
        expect(host.querySelector('[data-avatar-peek]')).toBeNull();
        expect(target(host)).toBeNull();
        peek('u-awa');
        expect(host.querySelectorAll('[data-avatar-peek]')).toHaveLength(1);
        expect(target(host)?.getAttribute('aria-label')).toBe('Awa épie la conversation');
        peek();
        expect(target(host)).toBeNull();
        mounter.unmountAll();
      }
    }
  });

  test('déplié, une ligne sous le nom dit qui ; replié, non', async () => {
    const line = (host: ParentNode) => host.querySelector('[data-thread-peeking]')?.textContent;
    const host = await mounter.mount(header('group', { expanded: true }));
    expect(line(host)).toBeUndefined();
    peek('u-awa');
    expect(line(host)).toBe('Awa épie la conversation');
    peek('u-awa', 'u-kofi');
    expect(line(host)).toBe('Awa et Kofi épient la conversation');
    peek('u-awa', 'u-kofi', 'u-nadia', 'u-yanis');
    expect(line(host)).toBe('4 personnes épient');
    const folded = await mounter.mount(header('group'));
    expect(line(folded)).toBeUndefined();
  });

  test('la cible fait 44 px, centrée sur 👀, hors de tout lien et de tout bouton', async () => {
    for (const element of [header('direct'), header('group'), row('direct'), row('group')]) {
      const host = await mounter.mount(element);
      peek('u-awa');
      const button = target(host);
      const { center } = resolveAvatarAdornments({ nominal: 44 }).peek;
      expect([button?.style.width, button?.style.height]).toEqual(['44px', '44px']);
      expect(Number.parseFloat(button?.style.top ?? '')).toBeCloseTo(center.y - 22, 3);
      expect(Number.parseFloat(/inset-inline-start:\s*([-\d.]+)px/.exec(button?.getAttribute('style') ?? '')?.[1] ?? '')).toBeCloseTo(center.x - 22, 3);
      expect(button?.parentElement?.closest('a, button')).toBeNull();
      expect(button?.closest('[aria-hidden="true"]')).toBeNull();
      mounter.unmountAll();
      peek();
    }
  });
});

describe('sous un cadre, 👀 s’en écarte et sa cible le suit (#20532)', () => {
  const styleOf = (element: Element | null, key: string) => Number.parseFloat(new RegExp(`(?:^|;\\s*)${key}:\\s*([-\\d.]+)px`).exec(element?.getAttribute('style') ?? '')?.[1] ?? 'NaN');
  const centerOf = (element: Element | null) => [styleOf(element, 'inset-inline-start') + styleOf(element, 'width') / 2, styleOf(element, 'top') + styleOf(element, 'height') / 2];

  test('dans la liste comme dans l’en-tête, le bouton reste centré sur le signe et laisse le visage à son geste', async () => {
    for (const [bare, ringed] of [[row('direct'), row('direct', FILET)], [header('direct'), header('direct', { ring: FILET })]] as const) {
      const plain = await mounter.mount(bare);
      peek('u-awa');
      const [bareX = NaN, bareY = NaN] = centerOf(plain.querySelector('[data-avatar-peek]'));
      mounter.unmountAll();
      peek();
      const host = await mounter.mount(ringed);
      peek('u-awa');
      expect(host.querySelector('[data-avatar-ring="filet"]')).not.toBeNull();
      const [x = NaN, y = NaN] = centerOf(host.querySelector('[data-avatar-peek]'));
      const [targetX, targetY] = centerOf(target(host));
      expect(x).toBeGreaterThan(bareX + 3);
      expect(y).toBeLessThan(bareY - 3);
      expect(targetX).toBeCloseTo(x, 3);
      expect(targetY).toBeCloseTo(y, 3);
      /* Le coin rendu au visage commence à mi-chemin du signe et du centre : il recule avec le signe. */
      const cut = Number.parseFloat(/0 ([\d.]+)px\)$/.exec(target(host)?.style.clipPath ?? '')?.[1] ?? 'NaN');
      expect(cut).toBeCloseTo(x - 22, 3);
      mounter.unmountAll();
      peek();
    }
  });
});

describe('la liste', () => {
  test('toucher 👀 ouvre la modale, hors du parcours de tabulation', async () => {
    const host = await mounter.mount(row('group'));
    peek('u-awa');
    expect(target(host)?.tabIndex).toBe(-1);
    await open(host);
    expect(headline()).toBe('1 personne épie en ce moment');
  });

  test('au clavier, les flèches de la rangée mènent à 👀', async () => {
    const host = await mounter.mount(row('group'));
    peek('u-awa');
    const line = host.querySelector<HTMLElement>('li');
    const button = target(host);
    const step = (from: Element, key: string) => act(() => { from.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
    act(() => line?.querySelector<HTMLElement>('[data-row-primary]')?.focus());
    for (let hops = 0; hops < 6 && document.activeElement !== button; hops += 1) {
      const from = document.activeElement;
      if (from !== null) step(from, 'ArrowLeft');
    }
    expect(document.activeElement).toBe(button);
  });

  test('ailleurs, 👀 reste un simple signe', async () => {
    const host = await mounter.mount(<ConversationAvatar conversationId="c-1" initials="EL" color="#6366f1" size={44} />);
    peek('u-awa');
    expect(host.querySelector('[data-avatar-peek]')).not.toBeNull();
    expect(host.querySelector('button')).toBeNull();
  });
});

describe('la modale d’un groupe', () => {
  test('le nombre, puis chacun ; elle suit en direct, jusqu’à plus personne', async () => {
    const host = await mounter.mount(header('group'));
    peek('u-awa', 'u-kofi', 'u-nadia', 'u-yanis');
    await open(host);
    expect(headline()).toBe('4 personnes épient en ce moment');
    expect(sheet()?.querySelector('[data-peek-count]')?.textContent).toBe('4');
    expect(people()).toEqual(['AWAwa', 'KOKofi', 'NANadia', 'YAYanis']);
    expect(spells()).toEqual([]);
    peek('u-kofi');
    expect(headline()).toBe('1 personne épie en ce moment');
    expect(people()).toEqual(['KOKofi']);
    peek();
    expect(headline()).toBe('Personne n’épie en ce moment');
    expect(people()).toEqual([]);
  });

  test('un épieur que rien ne nomme reste compté', async () => {
    const host = await mounter.mount(header('group'));
    peek('u-awa', 'u-inconnu');
    await open(host);
    expect(people()).toEqual(['AWAwa', 'QUQuelqu’un']);
  });

  test('un épieur absent de la conversation servie prend son nom dans la liste des membres', async () => {
    const page = { members: [{ id: 'p-zoe', userId: 'u-zoe', username: 'zoe', displayName: 'Zoé', avatar: undefined, role: 'member' }], nextCursor: null, totalCount: 12 };
    appQueryClient.setQueryData(conversationMembersQueryKey('c-1'), { pages: [page], pageParams: [null] });
    const host = await mounter.mount(header('group'));
    peek('u-zoe');
    await open(host);
    expect(people()).toEqual(['ZOZoé']);
  });
});

describe('la modale d’une conversation privée', () => {
  test('en cours, puis arrêtée ; chaque épiage, le plus récent d’abord', async () => {
    setSystemTime(T0 - 21 * MINUTE);
    const host = await mounter.mount(header('direct'));
    peek('u-awa');
    setSystemTime(T0 - 20 * MINUTE);
    peek();
    setSystemTime(T0);
    peek('u-awa');
    await open(host);
    expect(headline()).toContain('Awa épie en ce moment');
    expect(spells()).toEqual([
      ['18:12', 'En cours'],
      ['17:51', '17:52'],
    ]);
    setSystemTime(T0 + 2 * MINUTE);
    peek();
    expect(sheet()).not.toBeNull();
    expect(headline()).toContain('Awa n’épie plus');
    expect(spells()).toEqual([
      ['18:12', '18:14'],
      ['17:51', '17:52'],
    ]);
    expect(sheet()?.querySelector('[data-peek-note]')?.textContent).toContain('cet appareil seulement');
  });

  test('fermée, elle rend le focus à 👀, ou à l’avatar si 👀 est parti', async () => {
    const host = await mounter.mount(header('direct'));
    peek('u-awa');
    await open(host);
    await mounter.click(sheet()?.querySelector<HTMLElement>('[data-sheet-close]') ?? null);
    expect(sheet()).toBeNull();
    expect(peekersSheetStore.getState().request).toBeNull();
    expect(document.activeElement).toBe(target(host));
    await open(host);
    peek();
    await mounter.click(sheet()?.querySelector<HTMLElement>('[data-sheet-close]') ?? null);
    expect(document.activeElement).toBe(host.querySelector('[data-thread-avatar-door] a'));
  });
});

test('la modale parle les sept langues, sans gabarit oublié', () => {
  expect(Object.keys(PEEKERS_SHEET_TEXTS).sort()).toEqual([...SUPPORTED_INTERFACE_LANGUAGES].sort());
  for (const own of Object.values(PEEKERS_SHEET_TEXTS)) {
    expect(own.group.other).toContain('{count}');
    expect(own.now).toContain('{first}');
    expect(own.over).toContain('{first}');
  }
  expect(new Set(Object.values(PEEKERS_SHEET_TEXTS).map((own) => own.nobody)).size).toBe(7);
});
