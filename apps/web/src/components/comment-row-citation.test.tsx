import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PostComment } from '@/lib/api/publication-comments';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentRow } from './comment-row';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

const comment = (patch: Partial<PostComment> = {}): PostComment => ({
  id: 'c-lieu',
  content: 'On se retrouve ici',
  createdAt: '2026-09-19T11:58:00.000Z',
  author: { id: 'u1', displayName: 'Noa Berger', username: 'noa' },
  originalLanguage: 'fr',
  ...patch,
});

const mount = async (value: PostComment): Promise<HTMLDivElement> => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      <ul>
        <CommentRow comment={value} language="fr" preferredLanguages={['fr']} locale="fr-FR" now={new Date('2026-09-19T12:00:00.000Z')} />
      </ul>,
    ),
  );
  return container;
};

describe('un commentaire posté avec un lieu le montre', () => {
  test('le lieu hissé par la passerelle se rend sous le texte, et ouvre la carte', async () => {
    const el = await mount(comment({ location: { latitude: 48.8584, longitude: 2.2945, name: 'Tour Eiffel' } }));
    const card = el.querySelector<HTMLAnchorElement>('[data-comment-row] a[data-location-card]');
    expect(card?.textContent).toContain('Tour Eiffel');
    expect(card?.getAttribute('href')).toContain('48.8584');
  });

  test('le lieu resté dans les métadonnées se rend aussi', async () => {
    const el = await mount(comment({ metadata: { location: { latitude: 45.76, longitude: 4.83, name: 'Lyon' } } }));
    expect(el.querySelector('[data-location-card]')?.textContent).toContain('Lyon');
  });

  test('un lieu invalide ne rend rien', async () => {
    const el = await mount(comment({ location: { latitude: 120, longitude: 2 } }));
    expect(el.querySelector('[data-location-card]')).toBeNull();
  });
});

describe('une réponse dit à quel média du post elle répond', () => {
  test('le média cité se montre en vignette, avec son genre, au-dessus du texte', async () => {
    const el = await mount(
      comment({
        quotedPostMedia: { postMediaId: 'pm-1', kind: 'image' },
        quotedMedia: { id: 'pm-1', mimeType: 'image/jpeg', fileUrl: 'https://gate.meeshy.me/api/v1/attachments/file/lac.jpeg', thumbnailUrl: 'https://gate.meeshy.me/api/v1/attachments/file/lac-thumb.jpeg' },
      }),
    );
    const quote = el.querySelector<HTMLElement>('[data-comment-quoted-media]');
    expect(quote?.getAttribute('data-comment-quoted-media')).toBe('image');
    expect(quote?.querySelector('img')?.getAttribute('src')).toContain('lac-thumb.jpeg');
    expect(quote?.textContent).toContain('Photo');
    const text = el.querySelector('[data-comment-row] p');
    expect(quote !== null && text !== null && (quote.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });

  test('quand seule l’ancre reste, le genre se dit sans vignette', async () => {
    const el = await mount(comment({ metadata: { quotedPostMedia: { postMediaId: 'pm-2', kind: 'video' } } }));
    const quote = el.querySelector<HTMLElement>('[data-comment-quoted-media]');
    expect(quote?.textContent).toContain('Vidéo');
    expect(quote?.querySelector('img')).toBeNull();
  });

  test('un commentaire qui ne cite rien n’en montre rien', async () => {
    const el = await mount(comment());
    expect(el.querySelector('[data-comment-quoted-media]')).toBeNull();
  });
});
