import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act, useState } from 'react';

import type { PersonSummary } from '@/lib/api/friend-requests';
import type { HttpTransport } from '@/lib/api/http';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommunityNewMembers } from './community-new-members';

/**
 * **LES PASTILLES DE LA CRÉATION BOUGENT AU LIEU DE SAUTER** (#18318, M1
 * « Création d'une communauté ») — une personne cochée entre en pastille, une
 * pastille retirée fond sur place, inerte, avant de quitter la rangée ; la
 * liste des candidats paraît et part en fondu, en gardant ce qu'elle montrait
 * au lieu de dire « aucun résultat » pendant sa sortie. Sous « Réduire les
 * animations », rien ne se met en scène.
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
    const matches = query.includes('reduce') ? on : false;
    return { matches, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false };
  }) as typeof window.matchMedia;
};

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadCommunityMembershipCatalog('fr');
});

beforeEach(() => {
  originalMatchMedia = window.matchMedia;
  reduceMotion(false);
});

afterEach(() => {
  mounter.unmountAll();
  window.matchMedia = originalMatchMedia;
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
const chips = () => document.querySelector<HTMLElement>('[data-community-new-members-chips]');
const candidates = () => document.querySelector<HTMLElement>('[data-community-new-members-candidates]');

async function chooseBruno() {
  const host = await mounter.mount(<Host />);
  typeInto(search(host), 'b');
  await mounter.settle();
  await mounter.click(candidate('u-bruno'));
  return host;
}

describe('la pastille d’une personne choisie', () => {
  test('cochée, elle entre en mouvement', async () => {
    await chooseBruno();
    expect(chipItem('u-bruno')?.hasAttribute('data-layer-motion')).toBe(true);
    expect(chipItem('u-bruno')?.hasAttribute('data-leaving')).toBe(false);
  });

  test('retirée, elle fond sur place, inerte, puis quitte la rangée', async () => {
    await chooseBruno();
    await mounter.click(chipItem('u-bruno')?.querySelector<HTMLElement>('button') ?? null);
    expect(chipItem('u-bruno')?.hasAttribute('data-leaving')).toBe(true);
    expect(chipItem('u-bruno')?.hasAttribute('inert')).toBe(true);
    expect(chips()).not.toBeNull();

    await tick(LAYER_MOTION_MS + 50);
    expect(chipItem('u-bruno')).toBeNull();
    expect(chips()).toBeNull();
  });

  test('recochée pendant sa sortie, elle reste, sans doublon', async () => {
    await chooseBruno();
    await mounter.click(chipItem('u-bruno')?.querySelector<HTMLElement>('button') ?? null);
    await mounter.click(candidate('u-bruno'));
    expect(document.querySelectorAll('[data-community-new-members-chip="u-bruno"]').length).toBe(1);
    expect(chipItem('u-bruno')?.hasAttribute('data-leaving')).toBe(false);
    await tick(LAYER_MOTION_MS + 50);
    expect(chipItem('u-bruno')).not.toBeNull();
  });

  test('sous « Réduire les animations », elle part tout de suite', async () => {
    reduceMotion(true);
    await chooseBruno();
    await mounter.click(chipItem('u-bruno')?.querySelector<HTMLElement>('button') ?? null);
    expect(chipItem('u-bruno')).toBeNull();
    expect(chips()).toBeNull();
  });
});

describe('la liste des candidats', () => {
  test('elle paraît en mouvement, et la recherche effacée la garde telle quelle le temps de son fondu', async () => {
    const host = await mounter.mount(<Host />);
    typeInto(search(host), 'b');
    await mounter.settle();
    expect(candidates()?.hasAttribute('data-layer-motion')).toBe(true);

    typeInto(search(host), '');
    await mounter.settle();
    expect(candidates()?.hasAttribute('data-leaving')).toBe(true);
    expect(candidates()?.hasAttribute('inert')).toBe(true);
    expect(candidate('u-bruno')).not.toBeNull();
    expect(document.querySelector('[data-community-new-members-empty]')).toBeNull();

    await tick(LAYER_MOTION_MS + 50);
    expect(candidates()).toBeNull();
  });

  test('sous « Réduire les animations », elle part avec la dernière lettre', async () => {
    reduceMotion(true);
    const host = await mounter.mount(<Host />);
    typeInto(search(host), 'b');
    await mounter.settle();
    typeInto(search(host), '');
    await mounter.settle();
    expect(candidates()).toBeNull();
  });
});
