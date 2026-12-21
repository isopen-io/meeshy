import { act, lazy, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { RowFailureNote, type RowFailure } from './community-members-parts';
import { CommunityMembershipAction, type MembershipFailure } from './community-membership';
import { CommunityPostsSuspense } from './community-tabs';

/**
 * **LES MESSAGES D'ÉTAT DU DÉTAIL ET DES MEMBRES BOUGENT AU LIEU DE SAUTER**
 * (#18318, M1 « Détail : messages d'état et onglets ») — l'échec d'une
 * adhésion ou d'un départ, et celui d'un geste sur un membre, entrent en
 * fondu et, retirés, restent montés et inertes le temps de leur sortie au lieu
 * de disparaître d'un coup en faisant remonter tout ce qui est dessous. Sous
 * « Réduire les animations », ils partent tout de suite. Et le premier passage
 * sur Publications montre un squelette pendant que l'onglet se charge, jamais
 * une zone vide.
 */

const noop = () => undefined;
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;
let originalMatchMedia: typeof window.matchMedia;

const reduceMotion = (on: boolean) => {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('reduce') ? on : false,
    media: query,
    onchange: null,
    addEventListener: noop,
    removeEventListener: noop,
    addListener: noop,
    removeListener: noop,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
};

const mount = async (node: ReactNode): Promise<{ readonly host: HTMLDivElement; readonly rerender: (next: ReactNode) => Promise<void> }> => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => root.render(node));
  return {
    host: container,
    rerender: async (next) => {
      await act(async () => root.render(next));
    },
  };
};

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadCommunityMembershipCatalog('fr')]);
});

beforeEach(() => {
  originalMatchMedia = window.matchMedia;
  reduceMotion(false);
});

afterEach(() => {
  window.matchMedia = originalMatchMedia;
  const current = mounted;
  mounted = null;
  if (current === null) return;
  act(() => current.root.unmount());
  current.container.remove();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const membership = (failure: MembershipFailure | null, action: 'join' | 'leave' = 'join') => (
  <CommunityMembershipAction language="fr" action={action} pending={null} online failure={failure} community={{ isPrivate: true }} onLeave={noop} />
);

const membershipNote = (host: ParentNode) => host.querySelector<HTMLElement>('[data-community-membership-failure]');

describe('l’échec d’une adhésion ou d’un départ, sous la rangée de tuiles', () => {
  test('il entre en mouvement', async () => {
    const { host } = await mount(membership('join'));
    const note = membershipNote(host);
    expect(note?.hasAttribute('data-layer-motion')).toBe(true);
    expect(note?.hasAttribute('data-leaving')).toBe(false);
  });

  test('retiré, il reste monté, inerte, le temps de son fondu, puis part', async () => {
    const { host, rerender } = await mount(membership('refused'));
    await rerender(membership(null));
    const leaving = membershipNote(host);
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    expect(leaving?.textContent).not.toBe('');

    await wait(LAYER_MOTION_MS + 50);
    expect(membershipNote(host)).toBeNull();
  });

  test('sous « Quitter », un départ refusé puis réessayé part aussi en fondu', async () => {
    const { host, rerender } = await mount(membership('leave', 'leave'));
    await rerender(membership(null, 'leave'));
    expect(membershipNote(host)?.hasAttribute('data-leaving')).toBe(true);
    expect(host.querySelector('[data-community-leave]')).not.toBeNull();
  });

  test('sous « Réduire les animations », il part tout de suite', async () => {
    reduceMotion(true);
    const { host, rerender } = await mount(membership('join'));
    await rerender(membership(null));
    expect(membershipNote(host)).toBeNull();
  });
});

const band = (action: 'join' | 'leave' | 'none') => (
  <CommunityMembershipAction language="fr" action={action} pending={null} online failure={null} community={{ isPrivate: true }} onLeave={noop} />
);

const leaveBand = (host: ParentNode) => host.querySelector<HTMLElement>('[data-community-leave]');

describe('« Quitter la communauté », quand on rejoint puis quand on part', () => {
  test('rejoindre fait entrer la bande en fondu', async () => {
    const { host, rerender } = await mount(band('join'));
    expect(leaveBand(host)).toBeNull();
    await rerender(band('leave'));
    const entered = leaveBand(host);
    expect(entered?.hasAttribute('data-layer-motion')).toBe(true);
    expect(entered?.hasAttribute('data-leaving')).toBe(false);
    expect(entered?.hasAttribute('inert')).toBe(false);
  });

  test('parti, la bande reste montée, inerte, le temps de son fondu, puis part', async () => {
    const { host, rerender } = await mount(band('leave'));
    await rerender(band('join'));
    const leaving = leaveBand(host);
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    expect(leaving?.textContent).toContain('Quitter');

    await wait(LAYER_MOTION_MS + 50);
    expect(leaveBand(host)).toBeNull();
  });

  test('une communauté qui ne propose plus de geste laisse aussi la bande partir en fondu', async () => {
    const { host, rerender } = await mount(band('leave'));
    await rerender(band('none'));
    expect(leaveBand(host)?.hasAttribute('data-leaving')).toBe(true);
  });

  test('sous « Réduire les animations », la bande part tout de suite', async () => {
    reduceMotion(true);
    const { host, rerender } = await mount(band('leave'));
    await rerender(band('join'));
    expect(leaveBand(host)).toBeNull();
  });
});

const rowFailure: RowFailure = { text: 'Ce geste n’a pas abouti.', urgent: true };
const rowNote = (host: ParentNode) => host.querySelector<HTMLElement>('[data-community-members-failure]');

describe('l’échec d’un geste sur un membre, sous sa ligne', () => {
  test('il entre en mouvement, et retiré il reste monté, inerte, le temps de son fondu', async () => {
    const { host, rerender } = await mount(<RowFailureNote failure={rowFailure} />);
    expect(rowNote(host)?.hasAttribute('data-layer-motion')).toBe(true);

    await rerender(<RowFailureNote failure={null} />);
    const leaving = rowNote(host);
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    expect(leaving?.textContent).toBe(rowFailure.text);

    await wait(LAYER_MOTION_MS + 50);
    expect(rowNote(host)).toBeNull();
  });

  test('sous « Réduire les animations », il part tout de suite', async () => {
    reduceMotion(true);
    const { host, rerender } = await mount(<RowFailureNote failure={rowFailure} />);
    await rerender(<RowFailureNote failure={undefined} />);
    expect(rowNote(host)).toBeNull();
  });
});

describe('le premier passage sur Publications', () => {
  test('pendant que l’onglet se charge, un squelette tient sa place, jamais une zone vide', () => {
    const Pending = lazy(() => new Promise<{ default: () => null }>(() => undefined));
    const html = renderToStaticMarkup(
      <CommunityPostsSuspense language="fr">
        <Pending />
      </CommunityPostsSuspense>,
    );
    expect(html).toContain('data-community-posts-loading');
    expect(html).toContain('data-kit-skeleton');
  });
});
