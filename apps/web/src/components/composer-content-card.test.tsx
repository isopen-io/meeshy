import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import { postQueryKey } from '@/lib/api/publication-detail';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ComposerContentCard } from './composer-content-card';

/**
 * **LA CARTE DYNAMIQUE DU COMPOSER (#21307, parapluie #21305).** Dès qu'un
 * lien de contenu Meeshy est tapé ou collé — dans le champ d'une conversation
 * comme sur la scène du studio —, sa carte paraît ; sans lien, rien.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const POST_ID = '66f0c0ffee0000000000c0de';

const SHARED: FeedPost = {
  id: POST_ID,
  type: 'POST',
  createdAt: '2026-11-17T09:00:00.000Z',
  content: 'Le marché du samedi',
  originalLanguage: 'fr',
  author: { id: 'u-kofi', username: 'kofi', displayName: 'Kofi Mensah', avatar: null },
};

const render = (text: string, excludePostId?: string): string => {
  const client = new QueryClient();
  client.setQueryData(postQueryKey(POST_ID), SHARED);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ComposerContentCard text={text} {...(excludePostId === undefined ? {} : { excludePostId })} />
    </QueryClientProvider>,
  );
};

describe('ComposerContentCard', () => {
  test('un lien de publication collé montre sa carte', () => {
    const html = render(`Regarde https://meeshy.me/post/${POST_ID}`);
    expect(html).toContain('data-composer-content-card');
    expect(html).toContain('data-content-card="card"');
    expect(html).toContain('Kofi Mensah');
  });

  test('un texte sans lien de contenu ne monte rien', () => {
    expect(render('Bonjour https://example.com')).toBe('');
  });

  test('la publication qu’on modifie ne se cite pas elle-même', () => {
    expect(render(`https://meeshy.me/post/${POST_ID}`, POST_ID)).toBe('');
  });
});
