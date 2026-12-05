import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { communityPostsQueryKey } from '@/lib/api/community-posts';
import { POST_IMAGE_FR, POST_TEXT_RANK2 } from '@/lib/api/fixtures-feed';
import type { FeedPage } from '@/lib/api/feed-pages';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';

import CommunityPostsPanel, { CommunityPostsEmpty, CommunityPostsFailure } from './community-posts';
import { CommunityDetailPages, CommunityDetailTabs } from './community-tabs';

/**
 * LES PUBLICATIONS D'UNE COMMUNAUTÉ DESSINÉES (#6379) — deux onglets nommés et
 * reliés à leur panneau, la même carte que le Flux depuis le cache, et les
 * états vide et d'échec dits dans la langue du lecteur.
 */

const noop = () => undefined;
const scroller = { current: null };

const seed = (communityId: string, page: FeedPage) =>
  appQueryClient.setQueryData(communityPostsQueryKey(communityId), { pages: [page], pageParams: [undefined] });

describe('les onglets du détail d’une communauté', () => {
  beforeAll(async () => {
    await Promise.all([loadInterfaceCatalog('fr'), loadCommunityMembershipCatalog('fr'), loadCommunityMembershipCatalog('ar')]);
  });

  test('deux onglets nommés, un seul choisi et un seul arrêt de tabulation', () => {
    const html = renderToStaticMarkup(<CommunityDetailTabs language="fr" selected="channels" onSelect={noop} />);
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-label="Contenu de la communauté"');
    expect(html).toContain('>Conversations<');
    expect(html).toContain('>Publications<');
    expect(html.match(/aria-selected="true"/g)?.length).toBe(1);
    expect(html.match(/tabindex="0"/g)?.length).toBe(1);
    expect(html).toContain('aria-controls="community-panel-posts"');
  });

  test('l’onglet choisi est celui que l’écran dit', () => {
    const html = renderToStaticMarkup(<CommunityDetailTabs language="ar" selected="posts" onSelect={noop} />);
    expect(html).toMatch(/data-community-tab="posts"[^>]*>المنشورات</);
    expect(html).toMatch(/aria-selected="true"[^>]*data-community-tab="posts"/);
  });

  test('les onglets sont le segmenté du kit, au pouce amorti, pas un segmenté réécrit', () => {
    const html = renderToStaticMarkup(<CommunityDetailTabs language="fr" selected="channels" onSelect={noop} />);
    expect(html).toContain('class="kit-seg');
    expect(html).toContain('data-tone="theme"');
    expect(html.match(/class="kit-seg__face"/g)?.length).toBe(2);
  });

  test('le panneau change par les pages du kit, nommé par son onglet', () => {
    const html = renderToStaticMarkup(
      <CommunityDetailPages language="fr" selected="posts">
        {(tab) => <p>{tab}</p>}
      </CommunityDetailPages>,
    );
    expect(html).toContain('kit-seg-pages');
    expect(html).toContain('id="community-panel-posts"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-label="Publications"');
  });
});

describe('l’onglet Publications', () => {
  beforeAll(async () => {
    await Promise.all([loadInterfaceCatalog('fr'), loadCommunityMembershipCatalog('fr'), loadCommunityMembershipCatalog('en')]);
  });

  test('le cache se peint aussitôt, avec la carte du Flux', () => {
    seed('c-cache', { posts: [POST_IMAGE_FR, POST_TEXT_RANK2], pagination: { limit: 20, hasMore: false, nextCursor: null } });
    const html = renderToStaticMarkup(<CommunityPostsPanel language="fr" communityId="c-cache" online scroller={scroller} />);
    expect(html).toContain(`data-feed-card-id="${POST_IMAGE_FR.id}"`);
    expect(html).toContain(`data-feed-card-id="${POST_TEXT_RANK2.id}"`);
    expect(html).not.toContain('data-community-posts-loading');
  });

  test('un cache vide dessine le chargement, jamais l’état vide', () => {
    const html = renderToStaticMarkup(<CommunityPostsPanel language="fr" communityId="c-cold" online scroller={scroller} />);
    expect(html).toContain('data-community-posts-loading');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('data-community-posts-empty');
  });

  test('hors ligne sur un cache vide, le panneau le dit au lieu de tourner sans fin', () => {
    const html = renderToStaticMarkup(<CommunityPostsPanel language="fr" communityId="c-offline" online={false} scroller={scroller} />);
    expect(html).toContain('data-community-posts-error');
    expect(html).toContain('Hors ligne');
    expect(html).not.toContain('aria-busy="true"');
  });

  test('hors ligne, un cache plein se peint toujours', () => {
    seed('c-offline-cache', { posts: [POST_IMAGE_FR], pagination: { limit: 20, hasMore: false, nextCursor: null } });
    const html = renderToStaticMarkup(<CommunityPostsPanel language="fr" communityId="c-offline-cache" online={false} scroller={scroller} />);
    expect(html).toContain(`data-feed-card-id="${POST_IMAGE_FR.id}"`);
    expect(html).not.toContain('data-community-posts-error');
  });

  test('une communauté sans publication le dit', () => {
    seed('c-empty', { posts: [], pagination: { limit: 20, hasMore: false, nextCursor: null } });
    const html = renderToStaticMarkup(<CommunityPostsPanel language="fr" communityId="c-empty" online scroller={scroller} />);
    expect(html).toContain('data-community-posts-empty');
    expect(html).toContain('Aucune publication pour l’instant');
  });

  test('un membre trouve « Créer une publication » sur l’état vide, qui ouvre le studio DANS la communauté (#21454)', () => {
    seed('c-empty-member', { posts: [], pagination: { limit: 20, hasMore: false, nextCursor: null } });
    const html = renderToStaticMarkup(<CommunityPostsPanel language="fr" communityId="c-empty-member" online scroller={scroller} canPublish />);
    expect(html).toContain('data-community-posts-create');
    expect(html).toContain('Créer une publication');
    expect(html).toContain('href="/posts/new?community=c-empty-member"');
  });

  test('un membre trouve aussi l’action au-dessus d’une liste servie (#21454)', () => {
    seed('c-list-member', { posts: [POST_IMAGE_FR], pagination: { limit: 20, hasMore: false, nextCursor: null } });
    const html = renderToStaticMarkup(<CommunityPostsPanel language="en" communityId="c-list-member" online scroller={scroller} canPublish />);
    expect(html).toContain('data-community-posts-create');
    expect(html).toContain('Create a post');
    expect(html.indexOf('data-community-posts-create')).toBeLessThan(html.indexOf(`data-feed-card-id="${POST_IMAGE_FR.id}"`));
  });

  test('qui ne peut pas publier ne voit aucune action (#21454)', () => {
    seed('c-visitor', { posts: [], pagination: { limit: 20, hasMore: false, nextCursor: null } });
    const html = renderToStaticMarkup(<CommunityPostsPanel language="fr" communityId="c-visitor" online scroller={scroller} canPublish={false} />);
    expect(html).toContain('data-community-posts-empty');
    expect(html).not.toContain('data-community-posts-create');
  });

  test('un échec se dit, offre « Réessayer », et distingue le hors-ligne', () => {
    const online = renderToStaticMarkup(<CommunityPostsFailure language="en" online onRetry={noop} />);
    expect(online).toContain('role="alert"');
    expect(online).toContain('Couldn’t load the posts');
    expect(online).toContain('Try again');
    const offline = renderToStaticMarkup(<CommunityPostsFailure language="fr" online={false} onRetry={noop} />);
    expect(offline).toContain('Hors ligne');
  });

  test('l’état vide est lisible sans icône', () => {
    const html = renderToStaticMarkup(<CommunityPostsEmpty language="en" />);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('No posts yet');
  });
});
