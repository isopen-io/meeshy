import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act, useState } from 'react';

import type { PersonSummary } from '@/lib/api/friend-requests';
import type { HttpTransport } from '@/lib/api/http';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { EXIT_ATTRIBUTE } from '@/lib/view/exit-presence';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { REORDER_FLIP_DURATION_MS } from '@/lib/view/list-reorder-flip';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommunityNewMembers } from './community-new-members';

/**
 * **LES PASTILLES DE LA CRÉATION BOUGENT AU LIEU DE SAUTER** (#18318, M1
 * « Création d'une communauté ») — la rangée des personnes choisies et chaque
 * pastille entrent en mouvement ; une pastille retirée se replie avant de
 * partir, et la rangée vidée sort en fondu. La liste des candidats entre en
 * fondu à la première lettre et, le champ vidé, sort en gardant les personnes
 * qu'elle montrait (miroir `CommunityCreateScreen`, `springFast` sur
 * `memberSearch.isEmpty`). Sous « Réduire les animations », rien ne se met en
 * scène.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

const tick = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

let originalMatchMedia: typeof window.matchMedia;
const reduceMotion = (on: boolean) => {
  window.matchMedia = ((query: string) => {
    const served = originalMatchMedia.call(window, query);
    const matches = query.includes('reduce') ? on : served.matches;
    return { matches, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false };
  }) as typeof window.matchMedia;
};

/** La fin de la sortie d'une pastille ne vient que du repli minuté d'`useExitMotion` (voir `community-members-motion.test.tsx`). */
let ownAnimate: PropertyDescriptor | undefined;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadCommunityMembershipCatalog('fr');
});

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

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const amina: PersonSummary = { id: 'u-amina', username: 'amina', displayName: 'Amina Diallo', avatar: null };
const kwame: PersonSummary = { id: 'u-kwame', username: 'kwame', displayName: 'Kwame Mensah', avatar: null };

function Host({ initial = [] }: { readonly initial?: readonly PersonSummary[] }) {
  const queryClient = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))[0];
  const deps = { source: 'fixtures' as const, transport: {} as HttpTransport, queryClient, isOnline: () => true };
  const [chosen, setChosen] = useState<ReadonlyMap<string, PersonSummary>>(() => new Map(initial.map((person) => [person.id, person])));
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
const chip = (userId: string) => document.querySelector<HTMLButtonElement>(`[data-community-new-members-chosen="${userId}"]`);
const chipsRow = () => document.querySelector<HTMLElement>('[data-community-new-members-chips]');
const candidates = () => document.querySelector<HTMLElement>('[data-community-new-members-candidates]');

async function openWith(query: string, initial: readonly PersonSummary[] = []) {
  const host = await mounter.mount(<Host initial={initial} />);
  typeInto(search(host), query);
  await mounter.settle();
  return host;
}

describe('les pastilles des personnes choisies', () => {
  test('la rangée et la pastille entrent en mouvement', async () => {
    await openWith('b');
    await mounter.click(candidate('u-bruno'));
    expect(chipsRow()?.hasAttribute('data-layer-motion')).toBe(true);
    expect(chipsRow()?.hasAttribute('data-leaving')).toBe(false);
    expect(chipItem('u-bruno')?.hasAttribute('data-layer-motion')).toBe(true);
  });

  test('retirée, une pastille se replie à sa place, inerte, puis quitte la rangée', async () => {
    await openWith('', [amina, kwame]);
    await mounter.click(chip('u-amina'));

    const leaving = chipItem('u-amina');
    expect(leaving?.hasAttribute(EXIT_ATTRIBUTE)).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    expect(chipItem('u-kwame')?.hasAttribute(EXIT_ATTRIBUTE)).toBe(false);
    expect(chipsRow()?.hasAttribute('data-leaving')).toBe(false);

    await tick(REORDER_FLIP_DURATION_MS * 2 + 50);
    expect(chipItem('u-amina')).toBeNull();
    expect(chipItem('u-kwame')).not.toBeNull();
  });

  test('la dernière retirée, la rangée sort en fondu, inerte, puis disparaît', async () => {
    await openWith('b');
    await mounter.click(candidate('u-bruno'));
    await mounter.click(chip('u-bruno'));

    expect(chipsRow()?.hasAttribute('data-leaving')).toBe(true);
    expect(chipsRow()?.hasAttribute('inert')).toBe(true);

    await tick(Math.max(LAYER_MOTION_MS, REORDER_FLIP_DURATION_MS * 2) + 50);
    expect(chipsRow()).toBeNull();
  });
});

describe('la liste des candidats', () => {
  test('elle entre en fondu à la première lettre', async () => {
    await openWith('b');
    expect(candidates()?.hasAttribute('data-layer-motion')).toBe(true);
    expect(candidates()?.hasAttribute('data-leaving')).toBe(false);
  });

  test('le champ vidé, elle sort en gardant les personnes qu’elle montrait', async () => {
    const host = await openWith('b');
    expect(candidate('u-bruno')).not.toBeNull();
    typeInto(search(host), '');
    await mounter.settle();

    expect(candidates()?.hasAttribute('data-leaving')).toBe(true);
    expect(candidates()?.hasAttribute('inert')).toBe(true);
    expect(candidate('u-bruno')).not.toBeNull();
    expect(document.querySelector('[data-community-new-members-empty]')).toBeNull();

    await tick(LAYER_MOTION_MS + 50);
    expect(candidates()).toBeNull();
  });
});

describe('sous « Réduire les animations »', () => {
  test('la pastille, la rangée et la liste partent tout de suite', async () => {
    reduceMotion(true);
    const host = await openWith('b');
    await mounter.click(candidate('u-bruno'));
    await mounter.click(chip('u-bruno'));
    expect(chipItem('u-bruno')).toBeNull();
    expect(chipsRow()).toBeNull();

    typeInto(search(host), '');
    await mounter.settle();
    expect(candidates()).toBeNull();
  });
});
