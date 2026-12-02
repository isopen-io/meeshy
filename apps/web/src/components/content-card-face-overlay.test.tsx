import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { contrastRatio, mixHex } from '@meeshy/shared/utils/author-ink';

import type { FeedPost } from '@/lib/api/feed-pages';
import { contentCardModelOf } from '@/lib/feed/content-card';
import type { PostToggleKind } from '@/lib/feed/interactions';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ContentCardStatsBand } from './content-card-face-overlay';

/**
 * **LA SURIMPRESSION DE LA FACE (#21165).** Mon état se lit au LISERÉ
 * (`data-on`), jamais à la couleur du chiffre ; le j'aime et le favori sont
 * des commandes dont l'appui ne remonte pas jusqu'à la bulle ; les vues ne
 * sont une commande que sur ma publication. Et les voiles tiennent 4,5:1 sous
 * le blanc, même sur un pixel blanc.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { readonly root: Root; readonly host: HTMLElement }[] = [];

afterEach(() => {
  mounted.splice(0).forEach(({ root, host }) => {
    act(() => root.unmount());
    host.remove();
  });
});

const post = (overrides: Partial<FeedPost> = {}): FeedPost => ({
  id: '674b1f0e9c3a2d0012ab34cd',
  type: 'POST',
  createdAt: '2026-11-30T10:00:00.000Z',
  content: 'On ne traduit pas une langue, on traduit un monde.',
  originalLanguage: 'fr',
  author: { id: 'u-amani', username: 'amani', displayName: 'Amani Diallo' },
  viewCount: 1234,
  likeCount: 56,
  bookmarkCount: 12,
  ...overrides,
});

const modelOf = (overrides: Partial<FeedPost> = {}) =>
  contentCardModelOf(post(overrides), { preferredLanguages: ['fr'], now: new Date('2026-11-30T12:00:00.000Z'), linkType: null, language: 'fr' });

const mount = (params: { readonly overrides?: Partial<FeedPost>; readonly onViewers?: () => void }) => {
  const toggled: PostToggleKind[] = [];
  const bubbled: string[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => {
    root.render(
      <div onClick={() => bubbled.push('bulle')}>
        <ContentCardStatsBand
          model={modelOf(params.overrides)}
          language="fr"
          actions={{ onToggle: (kind) => toggled.push(kind), ...(params.onViewers === undefined ? {} : { onViewers: params.onViewers }) }}
        />
      </div>,
    );
  });
  const stat = (name: string) => host.querySelector<HTMLElement>(`[data-content-card-stat="${name}"]`);
  return { host, stat, toggled, bubbled };
};

describe('le liseré de mon état', () => {
  test('repos : aucun liseré, ni sur les vues, ni sur le j’aime, ni sur le favori', () => {
    const { stat } = mount({});
    ['views', 'likes', 'favorites'].forEach((name) => expect(stat(name)?.hasAttribute('data-on')).toBe(false));
  });

  test('vue, aimée, en favori : le liseré sur chacun, et le chiffre reste le chiffre', () => {
    const { stat } = mount({ overrides: { isViewedByMe: true, isLikedByMe: true, isBookmarkedByMe: true } });
    ['views', 'likes', 'favorites'].forEach((name) => expect(stat(name)?.hasAttribute('data-on')).toBe(true));
    expect(stat('likes')?.querySelector('[data-content-card-count]')?.textContent).toBe('56');
    expect(stat('likes')?.querySelector('[data-content-card-count]')?.getAttribute('style')).toBeNull();
  });

  test('le favori ne porte plus de jaune : le même glyphe plein, cerné quand il est posé', () => {
    const off = mount({}).stat('favorites')?.querySelector('svg')?.innerHTML;
    const on = mount({ overrides: { isBookmarkedByMe: true } }).stat('favorites')?.querySelector('svg')?.innerHTML;
    expect(on).toBe(off);
  });
});

describe('les commandes', () => {
  test('j’aime et favori basculent, sans remonter jusqu’à la bulle, et s’annoncent avec leur chiffre', () => {
    const { stat, toggled, bubbled } = mount({});
    act(() => stat('likes')?.click());
    act(() => stat('favorites')?.click());
    expect(toggled).toEqual(['like', 'bookmark']);
    expect(bubbled).toEqual([]);
    expect(stat('likes')?.getAttribute('aria-label')).toBe('J’aime, 56');
    expect(stat('favorites')?.getAttribute('aria-label')).toBe('Favori, 12');
  });

  test('un appui relance l’impulsion du glyphe', () => {
    const { stat } = mount({});
    expect(stat('likes')?.querySelector('[data-pulse]')).toBeNull();
    act(() => stat('likes')?.click());
    expect(stat('likes')?.querySelector('[data-pulse]')).not.toBeNull();
  });

  test('les vues d’un autre ne se basculent pas ; sur ma publication, elles ouvrent les spectateurs', () => {
    expect(mount({}).stat('views')?.tagName).toBe('SPAN');
    const opened: string[] = [];
    const { stat, bubbled } = mount({ onViewers: () => opened.push('spectateurs') });
    act(() => stat('views')?.click());
    expect(stat('views')?.tagName).toBe('BUTTON');
    expect(opened).toEqual(['spectateurs']);
    expect(bubbled).toEqual([]);
  });
});

describe('les voiles tiennent le contraste du blanc', () => {
  const sheet = readFileSync(fileURLToPath(new URL('../styles/content-card.css', import.meta.url)), 'utf8');
  const opacityOf = (edge: 'top' | 'bottom'): number => {
    const rule = sheet.match(new RegExp(`\\.content-card-veil\\[data-edge='${edge}'\\]\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    return Number(rule.match(/opacity:\s*([\d.]+)/)?.[1] ?? 'NaN');
  };

  test('sur un pixel blanc sous le voile, le blanc de l’auteur et des compteurs tient 4,5:1', () => {
    (['top', 'bottom'] as const).forEach((edge) => {
      const worst = mixHex('#FFFFFF', '#000000', opacityOf(edge));
      expect(contrastRatio('#FFFFFF', worst)).toBeGreaterThanOrEqual(4.5);
    });
  });
});
