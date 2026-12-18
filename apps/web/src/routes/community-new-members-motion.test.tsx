import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { PersonSummary } from '@/lib/api/friend-requests';
import type { HttpTransport } from '@/lib/api/http';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { EXIT_ATTRIBUTE } from '@/lib/view/exit-presence';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { REORDER_FLIP_DURATION_MS } from '@/lib/view/list-reorder-flip';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { tick } from '@/test-support/community-screen-harness';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommunityNewMembers } from './community-new-members';

/**
 * **LES PASTILLES DE CRÉATION BOUGENT AU LIEU DE SAUTER** (#18318, M1
 * « Création d'une communauté ») — une personne cochée entre en pastille par
 * un mouvement, une pastille retirée se replie avant de quitter la rangée, la
 * rangée vidée part en fondu, et la liste des candidats entre et sort en fondu
 * en gardant ce qu'elle montrait. Sous « Réduire les animations », rien ne se
 * met en scène.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadCommunityMembershipCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

function Host() {
  const queryClient = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))[0];
  const deps = { source: 'fixtures' as const, transport: {} as HttpTransport, queryClient, isOnline: () => true };
  const [chosen, setChosen] = useState<ReadonlyMap<string, PersonSummary>>(new Map());
  const toggle = (person: PersonSummary) =>
    setChosen((current) => {
      const next = new Map(current);
      if (next.has(person.id)) next.delete(person.id);
      else next.set(person.id, person);
      return next;
    });
  return <CommunityNewMembers deps={deps} language="fr" chosen={chosen} onToggle={toggle} />;
}

const search = (host: ParentNode) => host.querySelector<HTMLInputElement>('[data-community-new-members-search]');
const candidate = (userId: string) => document.querySelector<HTMLButtonElement>(`[data-community-new-members-candidate="${userId}"]`);
const chipItem = (userId: string) => document.querySelector<HTMLElement>(`[data-community-new-members-chip="${userId}"]`);
const chipRow = () => document.querySelector<HTMLElement>('[data-community-new-members-chips]');
const results = () => document.querySelector<HTMLElement>('[data-community-new-members-results]');

async function typed(text: string) {
  const host = await mounter.mount(<Host />);
  typeInto(search(host), text);
  await mounter.settle();
  return host;
}

let originalMatchMedia: typeof window.matchMedia;
const reduceMotion = (on: boolean) => {
  window.matchMedia = ((query: string) => {
    const served = originalMatchMedia.call(window, query);
    const matches = query.includes('reduce') ? on : served.matches;
    return { matches, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false };
  }) as typeof window.matchMedia;
};

/** La fin de la sortie ne vient que du repli minuté d'`useExitMotion` : le témoin tient l'animation. */
let ownAnimate: PropertyDescriptor | undefined;

beforeEach(() => {
  originalMatchMedia = window.matchMedia;
  reduceMotion(false);
  const proto = HTMLElement.prototype;
  ownAnimate = Object.getOwnPropertyDescriptor(proto, 'animate');
  proto.animate = (() => ({ finished: new Promise(() => undefined), cancel: () => undefined }) as unknown as Animation) as typeof proto.animate;
});

afterEach(() => {
  mounter.unmountAll();
  window.matchMedia = originalMatchMedia;
  const proto = HTMLElement.prototype;
  if (ownAnimate === undefined) Reflect.deleteProperty(proto, 'animate');
  else Object.defineProperty(proto, 'animate', ownAnimate);
});

describe('les pastilles des personnes choisies', () => {
  test('une personne cochée entre en pastille par un mouvement', async () => {
    await typed('b');
    await mounter.click(candidate('u-bruno'));
    expect(chipItem('u-bruno')?.hasAttribute('data-layer-motion')).toBe(true);
    expect(chipRow()?.hasAttribute('data-layer-motion')).toBe(true);
  });

  test('une pastille retirée se replie à sa place, inerte, puis quitte la rangée', async () => {
    await typed('b');
    await mounter.click(candidate('u-bruno'));
    await mounter.click(chipItem('u-bruno')?.querySelector<HTMLElement>('button') ?? null);

    const leaving = chipItem('u-bruno');
    expect(leaving?.hasAttribute(EXIT_ATTRIBUTE)).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);

    await tick(REORDER_FLIP_DURATION_MS * 2 + 50);
    expect(chipItem('u-bruno')).toBeNull();
  });

  test('la dernière pastille retirée, la rangée part en fondu, inerte, puis quitte le formulaire', async () => {
    await typed('b');
    await mounter.click(candidate('u-bruno'));
    await mounter.click(chipItem('u-bruno')?.querySelector<HTMLElement>('button') ?? null);

    expect(chipRow()?.hasAttribute('data-leaving')).toBe(true);
    expect(chipRow()?.hasAttribute('inert')).toBe(true);
    await tick(LAYER_MOTION_MS + 50);
    expect(chipRow()).toBeNull();
  });

  test('sous « Réduire les animations », une pastille retirée part tout de suite, et la rangée avec elle', async () => {
    reduceMotion(true);
    await typed('b');
    await mounter.click(candidate('u-bruno'));
    await mounter.click(chipItem('u-bruno')?.querySelector<HTMLElement>('button') ?? null);
    expect(chipItem('u-bruno')).toBeNull();
    expect(chipRow()).toBeNull();
  });
});

describe('la liste des candidats', () => {
  test('elle entre en fondu à la première lettre', async () => {
    await typed('b');
    expect(results()?.hasAttribute('data-layer-motion')).toBe(true);
    expect(results()?.hasAttribute('data-leaving')).toBe(false);
  });

  test('la recherche effacée, elle sort en fondu, inerte, en gardant les personnes qu’elle montrait', async () => {
    const host = await typed('b');
    typeInto(search(host), '');
    await mounter.settle();

    expect(results()?.hasAttribute('data-leaving')).toBe(true);
    expect(results()?.hasAttribute('inert')).toBe(true);
    expect(candidate('u-bruno')).not.toBeNull();
    expect(document.querySelector('[data-community-new-members-empty]')).toBeNull();

    await tick(LAYER_MOTION_MS + 50);
    expect(results()).toBeNull();
  });

  test('sous « Réduire les animations », elle part avec la dernière lettre', async () => {
    reduceMotion(true);
    const host = await typed('b');
    typeInto(search(host), '');
    await mounter.settle();
    expect(results()).toBeNull();
  });
});
