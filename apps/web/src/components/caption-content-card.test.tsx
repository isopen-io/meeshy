import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToReadableStream } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedPost } from '@/lib/api/feed-pages';
import { postQueryKey } from '@/lib/api/publication-detail';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StoryBottomBar } from '@/routes/story-chrome';
import StoryCaptionWithCard from './caption-content-card';

/**
 * **DANS UNE STORY, LA CARTE REMPLACE SON LIEN (#21307, parapluie #21305).**
 * La légende d'une story qui porte le lien d'un contenu Meeshy montre la
 * carte de ce contenu, et l'adresse quitte le texte lu. La carte prend ses
 * gestes : la toucher n'avance pas la story.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const POST_ID = '66f0c0ffee0000000000c0de';
const STORY_ID = '66f0c0ffee0000000000beef';

const SHARED: FeedPost = {
  id: POST_ID,
  type: 'REEL',
  createdAt: '2026-11-17T09:00:00.000Z',
  content: 'La danse du soir',
  originalLanguage: 'fr',
  author: { id: 'u-kofi', username: 'kofi', displayName: 'Kofi Mensah', avatar: null },
  viewCount: 40,
};

const render = async (text: string): Promise<string> => {
  const client = new QueryClient();
  client.setQueryData(postQueryKey(POST_ID), SHARED);
  const stream = await renderToReadableStream(
    <QueryClientProvider client={client}>
      {/https?:\/\//.test(text) ? (
        <StoryCaptionWithCard caption={{ text, language: 'fr' }} trackingLinks={undefined} storyId={STORY_ID} style={{}} />
      ) : (
        <StoryBottomBar hidden={false} language="fr" showsCaption content={{ text, language: 'fr' }} mediaCaption={null} rail={null} storyId={STORY_ID} />
      )}
    </QueryClientProvider>,
  );
  await stream.allReady;
  return new Response(stream).text();
};

describe('la légende d’une story et la carte de son lien', async () => {
  test('le lien d’un réel devient sa carte, et l’adresse quitte la légende', async () => {
    const html = await render(`Regardez ça https://meeshy.me/reel/${POST_ID}`);
    expect(html).toContain('data-content-card="card"');
    expect(html).toContain('Regardez ça');
    expect(html).not.toContain(`https://meeshy.me/reel/${POST_ID}`);
    expect(html).toMatch(/data-story-content-card="[^"]*" data-claims-gesture=""/);
  });

  test('seule la carte prend le geste : son cadre ne s’étire pas sur la largeur du pied, le tap à côté avance la story', async () => {
    const html = await render(`Regardez ça https://meeshy.me/reel/${POST_ID}`);
    expect(html).toMatch(/data-story-content-card="[^"]*" data-claims-gesture="" class="[^"]*\bself-start\b/);
  });

  test('la story ne se cite pas elle-même', async () => {
    expect(await render(`Ma story https://meeshy.me/story/${STORY_ID}`)).not.toContain('data-content-card');
  });

  test('une légende sans lien reste telle quelle, sans carte', async () => {
    const html = await render('Bonne soirée');
    expect(html).toContain('Bonne soirée');
    expect(html).not.toContain('data-story-content-card');
  });
});
