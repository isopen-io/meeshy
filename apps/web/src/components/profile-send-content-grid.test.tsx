import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, useMemo, useRef } from 'react';

import type { FeedPost } from '@/lib/api/feed-pages';
import { createFeedAutoplayStore } from '@/lib/feed/use-feed-autoplay';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { simulateLayout } from '@/test-support/simulated-layout';

import { ProfileSendContentGrid } from './profile-send-content-grid';

/**
 * LA GRILLE VIRTUALISÉE (#20245, revue) — avec une mise en page simulée,
 * seules les rangées du cadre (plus la réserve) se montent : un auteur à
 * beaucoup de contenus ne paie plus le rendu de toute la grille.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();

let restoreLayout: (() => void) | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  /* La grille lit `translateCircles` : comme la feuille (`profile-send-content-sheet.test.tsx`),
     le catalogue « Mes cercles » se charge avant la première montée — en production,
     la rangée `ProfileSendContentRow` (`useCirclesCatalog`) le garantit. */
  await loadCirclesCatalog('fr');
  restoreLayout = simulateLayout({ height: 800, width: 390 });
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  restoreLayout?.();
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
});

const ME = '64b0000000000000000000a1';
const now = new Date().toISOString();
const posts = (count: number): FeedPost[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `p${index}`,
    type: 'POST',
    createdAt: now,
    author: { id: ME, username: 'moi', displayName: 'Moi' },
    content: `Texte ${index}`,
  }));

function GridHost({ shown }: { readonly shown: readonly FeedPost[] }) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const store = useMemo(() => createFeedAutoplayStore(), []);
  return (
    <div ref={scroller} data-send-content-scroller="" style={{ height: 800, overflowY: 'auto' }}>
      <ProfileSendContentGrid
        posts={shown}
        kind="publication"
        selectedId={null}
        language="fr"
        readerLanguages={['fr']}
        now={new Date(now)}
        store={store}
        registerScene={() => undefined}
        onSelect={() => undefined}
        scrollContainer={scroller}
      />
    </div>
  );
}

const cardIds = (host: HTMLElement): string[] =>
  [...host.querySelectorAll('[data-send-content-card]')].map((card) => card.getAttribute('data-send-content-card') ?? '');

describe('« Lui envoyer un contenu » : la grille virtualisée', () => {
  test('au repos, seules les rangées du cadre plus la réserve se montent, sur une cale de la hauteur totale', async () => {
    const host = await mount(<GridHost shown={posts(90)} />);
    await settle();
    const grid = host.querySelector<HTMLElement>('[data-send-content-grid]');
    expect(grid?.getAttribute('data-send-content-count')).toBe('90');
    expect(parseFloat(grid?.style.height ?? '')).toBeCloseTo(30 * ((390 - 16) / 3 / (4 / 5)) + 29 * 8, 0);
    expect(cardIds(host)).toHaveLength(21);
    expect(cardIds(host)).toContain('p0');
    expect(cardIds(host)).not.toContain('p21');
  });

  test('en bas du défilement, la fenêtre monte les dernières rangées et démonte les premières', async () => {
    const host = await mount(<GridHost shown={posts(90)} />);
    await settle();
    const scroller = host.querySelector<HTMLElement>('[data-send-content-scroller]');
    expect(scroller).not.toBeNull();
    await act(async () => {
      if (scroller === null) return;
      scroller.scrollTop = 4_000;
      scroller.dispatchEvent(new Event('scroll'));
    });
    await settle();
    expect(cardIds(host)).not.toContain('p0');
    expect(cardIds(host)).toContain('p89');
    expect(cardIds(host).length).toBeLessThan(90);
  });
});
